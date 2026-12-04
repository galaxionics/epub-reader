use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{PhysicalPosition, PhysicalSize, WebviewWindow};

const MIN_WINDOW_WIDTH: u32 = 720;
const MIN_WINDOW_HEIGHT: u32 = 520;
const MAX_WINDOW_WIDTH: u32 = 7680;
const MAX_WINDOW_HEIGHT: u32 = 4320;
const MIN_VISIBLE_OVERLAP: i32 = 80;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WindowState {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MonitorRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

pub fn window_state_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("window_state.json")
}

pub fn load_window_state(path: &Path) -> Option<WindowState> {
    let raw = std::fs::read_to_string(path).ok()?;
    let parsed: WindowState = serde_json::from_str(&raw).ok()?;
    if parsed.width < MIN_WINDOW_WIDTH
        || parsed.height < MIN_WINDOW_HEIGHT
        || parsed.width > MAX_WINDOW_WIDTH
        || parsed.height > MAX_WINDOW_HEIGHT
    {
        return None;
    }
    Some(parsed)
}

pub fn save_window_state(path: &Path, state: &WindowState) -> std::io::Result<()> {
    if state.width < MIN_WINDOW_WIDTH || state.height < MIN_WINDOW_HEIGHT {
        return Ok(());
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_string_pretty(state)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, json)?;
    std::fs::rename(&tmp, path)
}

/// Checks whether a saved window rectangle still has a reasonable visible intersection
/// with at least one connected monitor (guards against disconnected external monitors).
pub fn is_window_visible_on_monitors(state: &WindowState, monitors: &[MonitorRect]) -> bool {
    if monitors.is_empty() {
        return true;
    }
    let w_left = state.x;
    let w_top = state.y;
    let w_right = state.x.saturating_add(state.width as i32);
    let w_bottom = state.y.saturating_add(state.height as i32);

    monitors.iter().any(|m| {
        let m_left = m.x;
        let m_top = m.y;
        let m_right = m.x.saturating_add(m.width as i32);
        let m_bottom = m.y.saturating_add(m.height as i32);

        let overlap_w = (w_right.min(m_right) - w_left.max(m_left)).max(0);
        let overlap_h = (w_bottom.min(m_bottom) - w_top.max(m_top)).max(0);
        overlap_w >= MIN_VISIBLE_OVERLAP && overlap_h >= MIN_VISIBLE_OVERLAP
    })
}

pub fn restore_window_state(window: &WebviewWindow, path: &Path) {
    let Some(state) = load_window_state(path) else {
        return;
    };

    let monitors: Vec<MonitorRect> = window
        .available_monitors()
        .unwrap_or_default()
        .into_iter()
        .map(|m| {
            let pos = m.position();
            let size = m.size();
            MonitorRect {
                x: pos.x,
                y: pos.y,
                width: size.width,
                height: size.height,
            }
        })
        .collect();

    let _ = window.set_size(PhysicalSize::new(state.width, state.height));
    if is_window_visible_on_monitors(&state, &monitors) {
        let _ = window.set_position(PhysicalPosition::new(state.x, state.y));
    }
    if state.maximized {
        let _ = window.maximize();
    }
}

pub fn capture_window_state(
    window: &WebviewWindow,
    last_normal: Option<&WindowState>,
) -> Option<WindowState> {
    if window.is_minimized().unwrap_or(false) {
        return last_normal.cloned();
    }
    let maximized = window.is_maximized().unwrap_or(false);
    if maximized {
        if let Some(prev) = last_normal {
            return Some(WindowState {
                maximized: true,
                ..prev.clone()
            });
        }
    }
    let pos = window.outer_position().ok()?;
    let size = window.inner_size().ok()?;
    if size.width < MIN_WINDOW_WIDTH || size.height < MIN_WINDOW_HEIGHT {
        return last_normal.cloned();
    }
    Some(WindowState {
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
        maximized,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn saves_and_reloads_valid_window_state_and_rejects_tiny_bounds() {
        let root = std::env::temp_dir().join(format!("epub_winstate_{}", Uuid::new_v4()));
        let path = window_state_path(&root);
        let state = WindowState {
            x: 120,
            y: 80,
            width: 1440,
            height: 920,
            maximized: true,
        };
        save_window_state(&path, &state).unwrap();
        let loaded = load_window_state(&path).unwrap();
        assert_eq!(loaded, state);

        // Corrupt/tiny dimensions should be ignored safely
        std::fs::write(
            &path,
            r#"{"x":0,"y":0,"width":200,"height":100,"maximized":false}"#,
        )
        .unwrap();
        assert!(load_window_state(&path).is_none());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn validates_monitor_visibility_for_disconnected_displays() {
        let primary = [MonitorRect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
        }];
        let on_screen = WindowState {
            x: 200,
            y: 120,
            width: 1200,
            height: 820,
            maximized: false,
        };
        assert!(is_window_visible_on_monitors(&on_screen, &primary));

        let off_screen = WindowState {
            x: 2600,
            y: 100,
            width: 1200,
            height: 820,
            maximized: false,
        };
        assert!(!is_window_visible_on_monitors(&off_screen, &primary));
    }
}
