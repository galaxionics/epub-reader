use std::collections::HashSet;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::scanner::{is_supported_book_path, normalize_existing_path};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ShellIntegrationStatus {
    pub supported: bool,
    pub registered: bool,
    pub points_to_current_exe: bool,
    pub current_exe_path: String,
    pub registered_command: Option<String>,
}

/// Extract existing `.pdf` / `.epub` file paths from process CLI arguments.
/// Skips argv[0], ignores flags (`-...`), resolves relative paths against `cwd` when provided,
/// normalizes paths, and deduplicates while preserving order.
pub fn extract_book_paths_from_args<I, S>(args: I, cwd: Option<&str>) -> Vec<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let base_dir = cwd
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from);

    let mut out = Vec::new();
    let mut seen = HashSet::new();

    for raw_arg in args.into_iter().skip(1) {
        let trimmed = raw_arg
            .as_ref()
            .trim()
            .trim_matches('"')
            .trim();
        if trimmed.is_empty() || trimmed.starts_with('-') {
            continue;
        }

        let candidate = PathBuf::from(trimmed);
        let resolved = if candidate.is_absolute() {
            candidate
        } else if let Some(ref dir) = base_dir {
            dir.join(&candidate)
        } else {
            candidate
        };

        if !is_supported_book_path(&resolved) || !resolved.is_file() {
            continue;
        }

        if let Ok(normalized) = normalize_existing_path(&resolved) {
            let dedup_key = if cfg!(windows) {
                normalized.to_ascii_lowercase()
            } else {
                normalized.clone()
            };
            if seen.insert(dedup_key) {
                out.push(normalized);
            }
        }
    }

    out
}

pub fn format_shell_open_command(exe_path: &Path) -> String {
    format!("\"{}\" \"%1\"", exe_path.display())
}

pub fn format_shell_icon_value(exe_path: &Path) -> String {
    format!("\"{}\",0", exe_path.display())
}

fn current_exe_normalized() -> AppResult<PathBuf> {
    let exe = std::env::current_exe()
        .map_err(|e| AppError::IoError(format!("Failed to locate current executable: {e}")))?;
    Ok(crate::scanner::strip_verbatim_prefix(&exe))
}

#[cfg(windows)]
mod windows_impl {
    use std::ffi::c_void;
    use std::os::windows::process::CommandExt;
    use std::path::Path;
    use std::process::Command;

    use super::{
        current_exe_normalized, format_shell_icon_value, format_shell_open_command,
        ShellIntegrationStatus,
    };
    use crate::error::{AppError, AppResult};

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const SHCNE_ASSOCCHANGED: i32 = 0x0800_0000;
    const SHCNF_IDLIST: u32 = 0x0000;

    const CONTEXT_MENU_LABEL: &str = "Open with EPUB Reader";
    const APP_FRIENDLY_NAME: &str = "EPUB Reader";
    const PDF_SHELL_KEY: &str =
        r"HKCU\Software\Classes\SystemFileAssociations\.pdf\shell\EPUBReader";
    const PDF_SHELL_CMD_KEY: &str =
        r"HKCU\Software\Classes\SystemFileAssociations\.pdf\shell\EPUBReader\command";
    const EPUB_SHELL_KEY: &str =
        r"HKCU\Software\Classes\SystemFileAssociations\.epub\shell\EPUBReader";
    const EPUB_SHELL_CMD_KEY: &str =
        r"HKCU\Software\Classes\SystemFileAssociations\.epub\shell\EPUBReader\command";

    #[link(name = "shell32")]
    extern "system" {
        fn SHChangeNotify(
            w_event_id: i32,
            u_flags: u32,
            dw_item1: *const c_void,
            dw_item2: *const c_void,
        );
    }

    fn notify_shell_assoc_changed() {
        // SAFETY: SHChangeNotify with SHCNE_ASSOCCHANGED and null pointers is the documented
        // Win32 call to tell File Explorer to refresh file associations and context menus.
        unsafe {
            SHChangeNotify(
                SHCNE_ASSOCCHANGED,
                SHCNF_IDLIST,
                std::ptr::null(),
                std::ptr::null(),
            );
        }
    }

    fn run_reg(args: &[&str]) -> AppResult<std::process::Output> {
        Command::new("reg")
            .args(args)
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| AppError::IoError(format!("Failed to execute reg.exe: {e}")))
    }

    fn reg_add_default(key: &str, value: &str) -> AppResult<()> {
        let output = run_reg(&["add", key, "/ve", "/t", "REG_SZ", "/d", value, "/f"])?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(AppError::IoError(format!(
                "Registry write failed for {key}: {}",
                stderr.trim()
            )));
        }
        Ok(())
    }

    fn reg_add_value(key: &str, name: &str, value: &str) -> AppResult<()> {
        let output = run_reg(&["add", key, "/v", name, "/t", "REG_SZ", "/d", value, "/f"])?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(AppError::IoError(format!(
                "Registry write failed for {key}\\{name}: {}",
                stderr.trim()
            )));
        }
        Ok(())
    }

    fn reg_add_empty_key(key: &str) -> AppResult<()> {
        let output = run_reg(&["add", key, "/f"])?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(AppError::IoError(format!(
                "Registry key creation failed for {key}: {}",
                stderr.trim()
            )));
        }
        Ok(())
    }

    fn reg_delete_tree(key: &str) {
        let _ = run_reg(&["delete", key, "/f"]);
    }

    fn reg_query_default(key: &str) -> Option<String> {
        let output = run_reg(&["query", key, "/ve"]).ok()?;
        if !output.status.success() {
            return None;
        }
        let stdout = String::from_utf8_lossy(&output.stdout);
        for line in stdout.lines() {
            if let Some(idx) = line.find("REG_SZ") {
                let value = line[idx + "REG_SZ".len()..].trim();
                if !value.is_empty() {
                    return Some(value.to_string());
                }
            }
        }
        None
    }

    fn exe_file_name(exe_path: &Path) -> String {
        exe_path
            .file_name()
            .and_then(|n| n.to_str())
            .filter(|n| !n.is_empty())
            .unwrap_or("epub-reader.exe")
            .to_string()
    }

    pub fn get_status() -> AppResult<ShellIntegrationStatus> {
        let exe_path = current_exe_normalized()?;
        let expected_cmd = format_shell_open_command(&exe_path);
        let registered_command = reg_query_default(PDF_SHELL_CMD_KEY);
        let registered = registered_command.is_some();
        let points_to_current_exe = registered_command
            .as_deref()
            .map(|cmd| cmd.eq_ignore_ascii_case(&expected_cmd))
            .unwrap_or(false);

        Ok(ShellIntegrationStatus {
            supported: true,
            registered,
            points_to_current_exe,
            current_exe_path: exe_path.to_string_lossy().into_owned(),
            registered_command,
        })
    }

    pub fn register() -> AppResult<ShellIntegrationStatus> {
        let exe_path = current_exe_normalized()?;
        let cmd = format_shell_open_command(&exe_path);
        let icon = format_shell_icon_value(&exe_path);
        let exe_name = exe_file_name(&exe_path);

        // 1. Direct right-click context menu entry for .pdf and .epub
        reg_add_default(PDF_SHELL_KEY, CONTEXT_MENU_LABEL)?;
        reg_add_value(PDF_SHELL_KEY, "Icon", &icon)?;
        reg_add_default(PDF_SHELL_CMD_KEY, &cmd)?;

        reg_add_default(EPUB_SHELL_KEY, CONTEXT_MENU_LABEL)?;
        reg_add_value(EPUB_SHELL_KEY, "Icon", &icon)?;
        reg_add_default(EPUB_SHELL_CMD_KEY, &cmd)?;

        // 2. Register in Windows "Open with" (打开方式) Applications list for .pdf and .epub
        let app_key = format!(r"HKCU\Software\Classes\Applications\{exe_name}");
        let app_supported_key = format!(r"{app_key}\SupportedTypes");
        let app_open_cmd_key = format!(r"{app_key}\shell\open\command");
        reg_add_value(&app_key, "FriendlyAppName", APP_FRIENDLY_NAME)?;
        reg_add_value(&app_supported_key, ".pdf", "")?;
        reg_add_value(&app_supported_key, ".epub", "")?;
        reg_add_default(&app_open_cmd_key, &cmd)?;

        let pdf_open_with = format!(r"HKCU\Software\Classes\.pdf\OpenWithList\{exe_name}");
        let epub_open_with = format!(r"HKCU\Software\Classes\.epub\OpenWithList\{exe_name}");
        reg_add_empty_key(&pdf_open_with)?;
        reg_add_empty_key(&epub_open_with)?;

        notify_shell_assoc_changed();
        get_status()
    }

    pub fn unregister() -> AppResult<ShellIntegrationStatus> {
        let exe_path = current_exe_normalized()?;
        let exe_name = exe_file_name(&exe_path);

        reg_delete_tree(PDF_SHELL_KEY);
        reg_delete_tree(EPUB_SHELL_KEY);
        reg_delete_tree(&format!(r"HKCU\Software\Classes\Applications\{exe_name}"));
        reg_delete_tree(&format!(
            r"HKCU\Software\Classes\.pdf\OpenWithList\{exe_name}"
        ));
        reg_delete_tree(&format!(
            r"HKCU\Software\Classes\.epub\OpenWithList\{exe_name}"
        ));

        notify_shell_assoc_changed();
        get_status()
    }
}

#[cfg(not(windows))]
mod windows_impl {
    use super::{current_exe_normalized, ShellIntegrationStatus};
    use crate::error::AppResult;

    pub fn get_status() -> AppResult<ShellIntegrationStatus> {
        let exe_path = current_exe_normalized()?;
        Ok(ShellIntegrationStatus {
            supported: false,
            registered: false,
            points_to_current_exe: false,
            current_exe_path: exe_path.to_string_lossy().into_owned(),
            registered_command: None,
        })
    }

    pub fn register() -> AppResult<ShellIntegrationStatus> {
        get_status()
    }

    pub fn unregister() -> AppResult<ShellIntegrationStatus> {
        get_status()
    }
}

pub fn get_shell_integration_status() -> AppResult<ShellIntegrationStatus> {
    windows_impl::get_status()
}

pub fn set_shell_integration(enabled: bool) -> AppResult<ShellIntegrationStatus> {
    if enabled {
        windows_impl::register()
    } else {
        windows_impl::unregister()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use uuid::Uuid;

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("epub-reader-assoc-test-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn extracts_valid_pdf_and_epub_args_and_deduplicates() {
        let dir = temp_dir();
        let pdf_path = dir.join("sample.pdf");
        let epub_path = dir.join("book.epub");
        let txt_path = dir.join("notes.txt");
        fs::write(&pdf_path, b"%PDF-1.7\n").unwrap();
        fs::write(&epub_path, b"PK\x03\x04").unwrap();
        fs::write(&txt_path, b"hello").unwrap();

        let args = vec![
            "epub-reader.exe".to_string(),
            "--some-flag".to_string(),
            format!("\"{}\"", pdf_path.display()),
            txt_path.to_string_lossy().into_owned(),
            "book.epub".to_string(),
            pdf_path.to_string_lossy().into_owned(),
            dir.join("missing.pdf").to_string_lossy().into_owned(),
        ];

        let extracted = extract_book_paths_from_args(&args, Some(&dir.to_string_lossy()));
        assert_eq!(extracted.len(), 2);
        assert!(extracted[0].to_ascii_lowercase().ends_with("sample.pdf"));
        assert!(extracted[1].to_ascii_lowercase().ends_with("book.epub"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn formats_windows_shell_command_and_icon() {
        let exe = Path::new(r"C:\Program Files\EPUB Reader\epub-reader.exe");
        assert_eq!(
            format_shell_open_command(exe),
            r#""C:\Program Files\EPUB Reader\epub-reader.exe" "%1""#
        );
        assert_eq!(
            format_shell_icon_value(exe),
            r#""C:\Program Files\EPUB Reader\epub-reader.exe",0"#
        );
    }
}
