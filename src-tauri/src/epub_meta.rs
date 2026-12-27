use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};

use quick_xml::events::{BytesStart, Event};
use quick_xml::Reader;
use zip::ZipArchive;

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExtractedEpubMeta {
    pub title: String,
    pub author: String,
    pub cover_path: Option<String>,
}

#[derive(Debug, Clone)]
struct ManifestItem {
    id: String,
    href: String,
    media_type: String,
    properties: String,
}

/// Extract OPF metadata (title, author) and cache the cover image into
/// `covers_dir/<book_id>.<ext>` without copying or mutating the original `.epub`.
pub fn extract_metadata_and_cover(
    epub_path: &Path,
    book_id: &str,
    covers_dir: &Path,
) -> AppResult<ExtractedEpubMeta> {
    let file = File::open(epub_path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            AppError::FileNotFound(epub_path.display().to_string())
        } else {
            AppError::IoError(format!("Failed to open {}: {e}", epub_path.display()))
        }
    })?;

    let mut archive = ZipArchive::new(file).map_err(|e| {
        AppError::InvalidEpub(format!("Not a valid ZIP/EPUB archive ({}): {e}", epub_path.display()))
    })?;

    let container_xml = read_zip_entry_string(&mut archive, "META-INF/container.xml")?
        .ok_or_else(|| {
            AppError::InvalidEpub(format!(
                "Missing META-INF/container.xml in {}",
                epub_path.display()
            ))
        })?;

    let opf_raw_path = parse_container_opf_path(&container_xml).ok_or_else(|| {
        AppError::InvalidEpub(format!(
            "Could not locate OPF rootfile in {}",
            epub_path.display()
        ))
    })?;

    let opf_normalized = normalize_zip_path(&opf_raw_path);
    let opf_xml = read_zip_entry_string(&mut archive, &opf_normalized)?
        .ok_or_else(|| {
            AppError::InvalidEpub(format!(
                "OPF file '{opf_normalized}' not found in {}",
                epub_path.display()
            ))
        })?;

    let fallback_title = epub_path
        .file_stem()
        .and_then(|s| s.to_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Untitled Book")
        .to_string();

    let parsed = parse_opf(&opf_xml, &fallback_title)?;

    let cover_path = match select_cover_item(&parsed.manifest, parsed.epub2_cover_id.as_deref()) {
        Some(item) => {
            let resolved_raw = resolve_relative_zip_path(&opf_normalized, &item.href);
            match read_zip_entry_bytes(&mut archive, &resolved_raw)? {
                Some(bytes) if !bytes.is_empty() => {
                    let ext = infer_cover_extension(&item.media_type, &resolved_raw);
                    let cached = write_cover_cache(covers_dir, book_id, &ext, &bytes)?;
                    Some(cached.to_string_lossy().into_owned())
                }
                _ => None,
            }
        }
        None => None,
    };

    Ok(ExtractedEpubMeta {
        title: parsed.title,
        author: parsed.author,
        cover_path,
    })
}

/// Light structural validation that a file is a readable EPUB (contains valid ZIP + container + OPF).
pub fn validate_epub_file(epub_path: &Path) -> AppResult<()> {
    let file = File::open(epub_path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            AppError::FileNotFound(epub_path.display().to_string())
        } else {
            AppError::IoError(format!("Failed to open {}: {e}", epub_path.display()))
        }
    })?;

    let mut archive = ZipArchive::new(file).map_err(|e| {
        AppError::InvalidEpub(format!("Not a valid ZIP/EPUB archive ({}): {e}", epub_path.display()))
    })?;

    let container_xml = read_zip_entry_string(&mut archive, "META-INF/container.xml")?
        .ok_or_else(|| {
            AppError::InvalidEpub(format!(
                "Missing META-INF/container.xml in {}",
                epub_path.display()
            ))
        })?;

    let opf_raw_path = parse_container_opf_path(&container_xml).ok_or_else(|| {
        AppError::InvalidEpub(format!(
            "Could not locate OPF rootfile in {}",
            epub_path.display()
        ))
    })?;

    let opf_normalized = normalize_zip_path(&opf_raw_path);
    if read_zip_entry_bytes(&mut archive, &opf_normalized)?.is_none() {
        return Err(AppError::InvalidEpub(format!(
            "OPF file '{opf_normalized}' not found in {}",
            epub_path.display()
        )));
    }
    Ok(())
}

struct ParsedOpf {
    title: String,
    author: String,
    epub2_cover_id: Option<String>,
    manifest: Vec<ManifestItem>,
}

fn parse_container_opf_path(xml: &str) -> Option<String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut buf = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) | Ok(Event::Empty(ref e)) => {
                if local_name_eq(e.name().as_ref(), b"rootfile") {
                    if let Some(full_path) = get_attr(e, b"full-path") {
                        let trimmed = full_path.trim();
                        if !trimmed.is_empty() {
                            return Some(trimmed.to_string());
                        }
                    }
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }

    None
}

fn parse_opf(xml: &str, fallback_title: &str) -> AppResult<ParsedOpf> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);
    let mut buf = Vec::new();

    let mut in_metadata = false;
    let mut in_manifest = false;
    let mut capture_tag: Option<&'static str> = None;
    let mut capture_buf = String::new();

    let mut titles: Vec<String> = Vec::new();
    let mut creators: Vec<String> = Vec::new();
    let mut epub2_cover_id: Option<String> = None;
    let mut manifest: Vec<ManifestItem> = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let name = e.name();
                let raw = name.as_ref();
                if local_name_eq(raw, b"metadata") {
                    in_metadata = true;
                } else if local_name_eq(raw, b"manifest") {
                    in_manifest = true;
                } else if in_metadata {
                    if local_name_eq(raw, b"title") {
                        capture_tag = Some("title");
                        capture_buf.clear();
                    } else if local_name_eq(raw, b"creator") {
                        capture_tag = Some("creator");
                        capture_buf.clear();
                    } else if local_name_eq(raw, b"meta") {
                        if let Some(cover_id) = extract_epub2_cover_meta(e) {
                            if epub2_cover_id.is_none() {
                                epub2_cover_id = Some(cover_id);
                            }
                        }
                    }
                } else if in_manifest && local_name_eq(raw, b"item") {
                    if let Some(item) = extract_manifest_item(e) {
                        manifest.push(item);
                    }
                }
            }
            Ok(Event::Empty(ref e)) => {
                let name = e.name();
                let raw = name.as_ref();
                if in_metadata && local_name_eq(raw, b"meta") {
                    if let Some(cover_id) = extract_epub2_cover_meta(e) {
                        if epub2_cover_id.is_none() {
                            epub2_cover_id = Some(cover_id);
                        }
                    }
                } else if in_manifest && local_name_eq(raw, b"item") {
                    if let Some(item) = extract_manifest_item(e) {
                        manifest.push(item);
                    }
                }
            }
            Ok(Event::Text(ref e)) => {
                if capture_tag.is_some() {
                    if let Ok(text) = e.unescape() {
                        capture_buf.push_str(&text);
                    }
                }
            }
            Ok(Event::CData(ref e)) => {
                if capture_tag.is_some() {
                    if let Ok(text) = std::str::from_utf8(e.as_ref()) {
                        capture_buf.push_str(text);
                    }
                }
            }
            Ok(Event::End(ref e)) => {
                let name = e.name();
                let raw = name.as_ref();
                if local_name_eq(raw, b"metadata") {
                    in_metadata = false;
                } else if local_name_eq(raw, b"manifest") {
                    in_manifest = false;
                } else if let Some(tag) = capture_tag {
                    if (tag == "title" && local_name_eq(raw, b"title"))
                        || (tag == "creator" && local_name_eq(raw, b"creator"))
                    {
                        let cleaned = collapse_whitespace(&capture_buf);
                        if !cleaned.is_empty() {
                            if tag == "title" {
                                titles.push(cleaned);
                            } else {
                                creators.push(cleaned);
                            }
                        }
                        capture_tag = None;
                        capture_buf.clear();
                    }
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(AppError::InvalidEpub(format!("Failed to parse OPF XML: {e}")));
            }
            _ => {}
        }
        buf.clear();
    }

    let title = titles
        .into_iter()
        .next()
        .unwrap_or_else(|| fallback_title.to_string());
    let author = creators.join(", ");

    Ok(ParsedOpf {
        title,
        author,
        epub2_cover_id,
        manifest,
    })
}

fn extract_epub2_cover_meta(e: &BytesStart<'_>) -> Option<String> {
    let name = get_attr(e, b"name")?;
    if name.trim().eq_ignore_ascii_case("cover") {
        let content = get_attr(e, b"content")?;
        let trimmed = content.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    None
}

fn extract_manifest_item(e: &BytesStart<'_>) -> Option<ManifestItem> {
    let href = get_attr(e, b"href")?;
    let trimmed_href = href.trim();
    if trimmed_href.is_empty() {
        return None;
    }
    Some(ManifestItem {
        id: get_attr(e, b"id").unwrap_or_default().trim().to_string(),
        href: trimmed_href.to_string(),
        media_type: get_attr(e, b"media-type")
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase(),
        properties: get_attr(e, b"properties")
            .unwrap_or_default()
            .trim()
            .to_string(),
    })
}

fn select_cover_item<'a>(
    manifest: &'a [ManifestItem],
    epub2_cover_id: Option<&str>,
) -> Option<&'a ManifestItem> {
    // 1. EPUB 3: properties="cover-image"
    if let Some(item) = manifest.iter().find(|item| {
        item.properties
            .split_whitespace()
            .any(|p| p.eq_ignore_ascii_case("cover-image"))
            && (item.media_type.starts_with("image/") || item.media_type.is_empty())
    }) {
        return Some(item);
    }

    // 2. EPUB 2: <meta name="cover" content="item-id"/>
    if let Some(cover_id) = epub2_cover_id {
        if let Some(item) = manifest
            .iter()
            .find(|item| item.id == cover_id && item.media_type.starts_with("image/"))
        {
            return Some(item);
        }
        // Tolerate non-standard EPUB 2 where content holds an href instead of id
        if let Some(item) = manifest
            .iter()
            .find(|item| item.href == cover_id && item.media_type.starts_with("image/"))
        {
            return Some(item);
        }
    }

    // 3. Fallback heuristic: image item with id "cover" or "cover-image"
    manifest.iter().find(|item| {
        item.media_type.starts_with("image/")
            && (item.id.eq_ignore_ascii_case("cover")
                || item.id.eq_ignore_ascii_case("cover-image")
                || item.id.eq_ignore_ascii_case("cover_image"))
    })
}

fn local_name_eq(full_name: &[u8], expected_local: &[u8]) -> bool {
    let local = match full_name.iter().rposition(|&b| b == b':') {
        Some(idx) => &full_name[idx + 1..],
        None => full_name,
    };
    local.eq_ignore_ascii_case(expected_local)
}

fn get_attr(e: &BytesStart<'_>, target: &[u8]) -> Option<String> {
    for attr in e.attributes().flatten() {
        if local_name_eq(attr.key.as_ref(), target) {
            if let Ok(val) = attr.unescape_value() {
                return Some(val.into_owned());
            }
        }
    }
    None
}

fn collapse_whitespace(input: &str) -> String {
    input.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn normalize_zip_path(raw: &str) -> String {
    let stripped = raw
        .split(['#', '?'])
        .next()
        .unwrap_or("")
        .replace('\\', "/");

    let mut segments: Vec<&str> = Vec::new();
    for seg in stripped.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                segments.pop();
            }
            other => segments.push(other),
        }
    }
    segments.join("/")
}

pub fn resolve_relative_zip_path(opf_path: &str, href: &str) -> String {
    let clean_href = href
        .split(['#', '?'])
        .next()
        .unwrap_or("")
        .replace('\\', "/");

    if let Some(abs) = clean_href.strip_prefix('/') {
        return normalize_zip_path(abs);
    }

    let opf_dir = match opf_path.rsplit_once('/') {
        Some((dir, _)) => dir,
        None => "",
    };

    if opf_dir.is_empty() {
        normalize_zip_path(&clean_href)
    } else {
        normalize_zip_path(&format!("{opf_dir}/{clean_href}"))
    }
}

pub fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn find_zip_entry_name(archive: &ZipArchive<File>, target: &str) -> Option<String> {
    let normalized = normalize_zip_path(target);
    let decoded = normalize_zip_path(&percent_decode(target));

    let candidates = if decoded == normalized {
        vec![decoded.clone()]
    } else {
        vec![decoded.clone(), normalized.clone()]
    };

    // Pass 1: exact match (preferring percent-decoded path)
    for cand in &candidates {
        if archive.index_for_name(cand).is_some() {
            return Some(cand.clone());
        }
    }

    // Pass 2: case-insensitive / normalized separator fallback
    for i in 0..archive.len() {
        if let Some(name) = archive.name_for_index(i) {
            let entry_norm = normalize_zip_path(name);
            let entry_dec = normalize_zip_path(&percent_decode(name));
            for cand in &candidates {
                if entry_norm.eq_ignore_ascii_case(cand) || entry_dec.eq_ignore_ascii_case(cand) {
                    return Some(name.to_string());
                }
            }
        }
    }

    None
}

fn read_zip_entry_bytes(archive: &mut ZipArchive<File>, target: &str) -> AppResult<Option<Vec<u8>>> {
    let Some(entry_name) = find_zip_entry_name(archive, target) else {
        return Ok(None);
    };
    let mut entry = archive.by_name(&entry_name).map_err(|e| {
        AppError::InvalidEpub(format!("Failed to read zip entry '{entry_name}': {e}"))
    })?;
    let mut buf = Vec::with_capacity(entry.size().min(16 * 1024 * 1024) as usize);
    entry.read_to_end(&mut buf)?;
    Ok(Some(buf))
}

fn read_zip_entry_string(archive: &mut ZipArchive<File>, target: &str) -> AppResult<Option<String>> {
    let Some(bytes) = read_zip_entry_bytes(archive, target)? else {
        return Ok(None);
    };
    let text = String::from_utf8_lossy(&bytes).into_owned();
    Ok(Some(text))
}

fn infer_cover_extension(media_type: &str, resolved_path: &str) -> String {
    match media_type {
        "image/jpeg" | "image/jpg" => "jpg".to_string(),
        "image/png" => "png".to_string(),
        "image/webp" => "webp".to_string(),
        "image/gif" => "gif".to_string(),
        "image/svg+xml" => "svg".to_string(),
        "image/avif" => "avif".to_string(),
        _ => Path::new(resolved_path)
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .filter(|e| !e.is_empty() && e.chars().all(|c| c.is_ascii_alphanumeric()))
            .unwrap_or_else(|| "img".to_string()),
    }
}

fn write_cover_cache(
    covers_dir: &Path,
    book_id: &str,
    ext: &str,
    bytes: &[u8],
) -> AppResult<PathBuf> {
    std::fs::create_dir_all(covers_dir)?;
    if let Some((optimized, out_ext)) = crate::cover_thumb::encode_optimized_cover(bytes, ext) {
        let out_path = covers_dir.join(format!("{book_id}.{out_ext}"));
        std::fs::write(&out_path, &optimized)?;
        return Ok(out_path);
    }
    let out_path = covers_dir.join(format!("{book_id}.{ext}"));
    std::fs::write(&out_path, bytes)?;
    Ok(out_path)
}

#[cfg(test)]
pub(crate) mod test_helpers {
    use std::io::Write;
    use std::path::Path;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    pub fn build_epub(path: &Path, entries: &[(&str, &[u8])]) {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        let file = std::fs::File::create(path).unwrap();
        let mut writer = ZipWriter::new(file);
        let opts = SimpleFileOptions::default();
        for (name, data) in entries {
            writer.start_file(*name, opts).unwrap();
            writer.write_all(data).unwrap();
        }
        writer.finish().unwrap();
    }

    pub const CONTAINER_OEBPS: &[u8] = br#"<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>"#;
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::test_helpers::{build_epub, CONTAINER_OEBPS};
    use uuid::Uuid;

    fn temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("epub_reader_test_{label}_{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn parses_epub2_metadata_and_cover() {
        let root = temp_dir("epub2");
        let epub = root.join("sample_epub2.epub");
        let covers = root.join("covers");
        let fake_jpg = b"\xFF\xD8\xFF\xE0FAKEJPG";

        let opf = br#"<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Designing Data-Intensive Applications</dc:title>
    <dc:creator>Martin Kleppmann</dc:creator>
    <meta name="cover" content="cover-img"/>
  </metadata>
  <manifest>
    <item id="cover-img" href="images/cover.jpg" media-type="image/jpeg"/>
    <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
</package>"#;

        build_epub(
            &epub,
            &[
                ("META-INF/container.xml", CONTAINER_OEBPS),
                ("OEBPS/content.opf", opf),
                ("OEBPS/images/cover.jpg", fake_jpg),
            ],
        );

        let meta = extract_metadata_and_cover(&epub, "book-epub2", &covers).unwrap();
        assert_eq!(meta.title, "Designing Data-Intensive Applications");
        assert_eq!(meta.author, "Martin Kleppmann");
        let cover_path = PathBuf::from(meta.cover_path.expect("cover should be extracted"));
        assert!(cover_path.ends_with("book-epub2.jpg"));
        assert_eq!(std::fs::read(&cover_path).unwrap(), fake_jpg);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn parses_epub3_cover_with_relative_and_percent_encoded_path() {
        let root = temp_dir("epub3");
        let epub = root.join("sample_epub3.epub");
        let covers = root.join("covers");
        let fake_png = b"\x89PNG\r\n\x1a\nFAKEPNG";

        let container = br#"<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="EPUB/opf/package.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>"#;

        let opf = br#"<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>  Programming   Rust  </dc:title>
    <dc:creator>Jim Blandy</dc:creator>
    <dc:creator>Jason Orendorff</dc:creator>
  </metadata>
  <manifest>
    <item id="img1" href="../assets/My%20Cover%20Art.png" media-type="image/png" properties="cover-image"/>
  </manifest>
</package>"#;

        build_epub(
            &epub,
            &[
                ("META-INF/container.xml", container),
                ("EPUB/opf/package.opf", opf),
                ("EPUB/assets/My Cover Art.png", fake_png),
            ],
        );

        let meta = extract_metadata_and_cover(&epub, "book-epub3", &covers).unwrap();
        assert_eq!(meta.title, "Programming Rust");
        assert_eq!(meta.author, "Jim Blandy, Jason Orendorff");
        let cover_path = PathBuf::from(meta.cover_path.expect("cover should be extracted"));
        assert!(cover_path.ends_with("book-epub3.png"));
        assert_eq!(std::fs::read(&cover_path).unwrap(), fake_png);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn handles_missing_cover_and_missing_title_gracefully() {
        let root = temp_dir("nocover");
        let epub = root.join("Fallback Novel Title.epub");
        let covers = root.join("covers");

        let opf = br#"<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:creator>Jane Doe</dc:creator>
  </metadata>
  <manifest/>
</package>"#;

        build_epub(
            &epub,
            &[
                ("META-INF/container.xml", CONTAINER_OEBPS),
                ("OEBPS/content.opf", opf),
            ],
        );

        let meta = extract_metadata_and_cover(&epub, "book-nocover", &covers).unwrap();
        assert_eq!(meta.title, "Fallback Novel Title");
        assert_eq!(meta.author, "Jane Doe");
        assert_eq!(meta.cover_path, None);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_invalid_epub() {
        let root = temp_dir("invalid");
        let bad = root.join("broken.epub");
        let covers = root.join("covers");
        std::fs::write(&bad, b"this is not a zip file").unwrap();

        let err = extract_metadata_and_cover(&bad, "bad", &covers).unwrap_err();
        assert_eq!(err.code(), "INVALID_EPUB");

        let _ = std::fs::remove_dir_all(&root);
    }
}
