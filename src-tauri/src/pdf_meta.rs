use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use flate2::read::ZlibDecoder;
use quick_xml::events::Event;
use quick_xml::Reader;

use crate::error::{AppError, AppResult};

const MAX_FULL_SCAN_BYTES: u64 = 48 * 1024 * 1024;
const PARTIAL_WINDOW_BYTES: usize = 512 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExtractedPdfMeta {
    pub title: String,
    pub author: String,
}

/// Validate that a file starts with a standard `%PDF-` header within its first 1024 bytes.
pub fn validate_pdf_file(pdf_path: &Path) -> AppResult<()> {
    let mut file = File::open(pdf_path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            AppError::FileNotFound(pdf_path.display().to_string())
        } else {
            AppError::IoError(format!("Failed to open {}: {e}", pdf_path.display()))
        }
    })?;

    let mut header = [0u8; 1024];
    let n = file.read(&mut header)?;
    if !header[..n].windows(5).any(|w| w == b"%PDF-") {
        return Err(AppError::InvalidPdf(format!(
            "Missing %PDF- header in {}",
            pdf_path.display()
        )));
    }
    Ok(())
}

fn read_head_tail_window(file: &mut File, len: u64) -> AppResult<Vec<u8>> {
    if len <= (PARTIAL_WINDOW_BYTES * 2) as u64 {
        let mut buf = Vec::with_capacity(len as usize);
        file.seek(SeekFrom::Start(0))?;
        file.read_to_end(&mut buf)?;
        return Ok(buf);
    }

    let mut head = vec![0u8; PARTIAL_WINDOW_BYTES];
    file.seek(SeekFrom::Start(0))?;
    let head_n = file.read(&mut head)?;
    head.truncate(head_n);

    let mut tail = vec![0u8; PARTIAL_WINDOW_BYTES];
    let tail_start = len.saturating_sub(PARTIAL_WINDOW_BYTES as u64);
    file.seek(SeekFrom::Start(tail_start))?;
    let tail_n = file.read(&mut tail)?;
    tail.truncate(tail_n);

    head.extend_from_slice(&tail);
    Ok(head)
}

fn scan_pdf_bytes_for_metadata(data: &[u8]) -> (Option<String>, Option<String>) {
    let (xmp_title, xmp_author) = extract_xmp_metadata(data);
    let (mut info_title, mut info_author) = extract_pdf_info_dict_fields(data);

    // Modern PDF 1.5+ producers (e.g. MiKTeX-dvipdfmx / XeTeX) often store the /Info
    // dictionary inside a FlateDecode-compressed /ObjStm object stream.
    if info_title.is_none() || info_author.is_none() {
        let (stm_title, stm_author) = extract_info_from_object_streams(data);
        if info_title.is_none() {
            info_title = stm_title;
        }
        if info_author.is_none() {
            info_author = stm_author;
        }
    }

    (
        xmp_title.or(info_title).filter(|s| !s.is_empty()),
        xmp_author.or(info_author).filter(|s| !s.is_empty()),
    )
}

/// Zero-copy read-only metadata extraction for PDF files (supports Chinese UTF-16BE BOM,
/// UTF-8 XMP metadata streams, and standard PDFDocEncoding strings).
/// Always scans the head+tail 512 KiB windows first; only falls back to full-file scanning
/// (up to 48 MiB) when neither title nor author was found in the boundary windows.
pub fn extract_pdf_metadata(pdf_path: &Path) -> AppResult<ExtractedPdfMeta> {
    validate_pdf_file(pdf_path)?;

    let fallback_title = pdf_path
        .file_stem()
        .and_then(|s| s.to_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Untitled PDF")
        .to_string();

    let mut file = File::open(pdf_path)?;
    let len = file.metadata()?.len();

    let window_data = read_head_tail_window(&mut file, len)?;
    let (mut best_title, mut best_author) = scan_pdf_bytes_for_metadata(&window_data);

    if best_title.is_none()
        && best_author.is_none()
        && len > (PARTIAL_WINDOW_BYTES * 2) as u64
        && len <= MAX_FULL_SCAN_BYTES
    {
        let mut full_data = Vec::with_capacity(len as usize);
        file.seek(SeekFrom::Start(0))?;
        file.read_to_end(&mut full_data)?;
        let (full_title, full_author) = scan_pdf_bytes_for_metadata(&full_data);
        best_title = full_title;
        best_author = full_author;
    }

    let title = best_title.unwrap_or(fallback_title);
    let author = best_author.unwrap_or_default();

    Ok(ExtractedPdfMeta { title, author })
}

/// Extract (/Title, /Author) strictly from PDF document `/Info`-shaped `<< ... >>`
/// dictionaries, ignoring Outline/Bookmark dictionaries that also carry `/Title`
/// alongside `/Parent` or `/Dest`.
fn extract_pdf_info_dict_fields(data: &[u8]) -> (Option<String>, Option<String>) {
    let mut best_title: Option<String> = None;
    let mut best_author: Option<String> = None;

    let mut pos = 0usize;
    while pos + 2 < data.len() {
        let Some(rel_start) = find_subslice(&data[pos..], b"<<") else {
            break;
        };
        let dict_start = pos + rel_start;
        // Find matching `>>` within a bounded dictionary window (handling nested `<< >>` and hex `<...>`)
        let dict_end = find_dict_end(data, dict_start);
        pos = dict_start + 2;

        let Some(end) = dict_end else {
            continue;
        };
        let dict = &data[dict_start..end];

        // Skip Outline/Bookmark/Link dictionaries (they contain /Parent, /Dest, /A, /First, /Next)
        let is_outline_or_annot = contains_pdf_key(dict, b"/Parent")
            || contains_pdf_key(dict, b"/Dest")
            || contains_pdf_key(dict, b"/First")
            || contains_pdf_key(dict, b"/Next")
            || contains_pdf_key(dict, b"/Prev")
            || contains_pdf_key(dict, b"/Type");
        if is_outline_or_annot {
            continue;
        }

        let has_info_marker = contains_pdf_key(dict, b"/Author")
            || contains_pdf_key(dict, b"/Creator")
            || contains_pdf_key(dict, b"/Producer")
            || contains_pdf_key(dict, b"/CreationDate")
            || contains_pdf_key(dict, b"/ModDate")
            || contains_pdf_key(dict, b"/Subject")
            || contains_pdf_key(dict, b"/Keywords");

        if !has_info_marker {
            continue;
        }

        if let Some(t) = extract_pdf_info_field(dict, b"/Title") {
            best_title = Some(t);
        }
        if let Some(a) = extract_pdf_info_field(dict, b"/Author") {
            best_author = Some(a);
        }
        pos = end;
    }

    (best_title, best_author)
}

fn find_dict_end(data: &[u8], start: usize) -> Option<usize> {
    let limit = (start + 16 * 1024).min(data.len());
    let mut i = start;
    let mut depth = 0usize;
    let mut in_paren = 0usize;
    let mut escaped = false;

    while i < limit {
        let b = data[i];
        if in_paren > 0 {
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'(' {
                in_paren += 1;
            } else if b == b')' {
                in_paren -= 1;
            }
            i += 1;
            continue;
        }
        if b == b'(' {
            in_paren = 1;
            i += 1;
            continue;
        }
        if b == b'<' && i + 1 < limit && data[i + 1] == b'<' {
            depth += 1;
            i += 2;
            continue;
        }
        if b == b'>' && i + 1 < limit && data[i + 1] == b'>' {
            if depth == 0 {
                return None;
            }
            depth -= 1;
            i += 2;
            if depth == 0 {
                return Some(i);
            }
            continue;
        }
        i += 1;
    }
    None
}

fn contains_pdf_key(dict: &[u8], key: &[u8]) -> bool {
    let mut offset = 0usize;
    while offset < dict.len() {
        let Some(rel) = find_subslice(&dict[offset..], key) else {
            return false;
        };
        let end = offset + rel + key.len();
        if end >= dict.len() || !is_pdf_name_char(dict[end]) {
            return true;
        }
        offset = end;
    }
    false
}

fn extract_info_from_object_streams(data: &[u8]) -> (Option<String>, Option<String>) {
    let mut title: Option<String> = None;
    let mut author: Option<String> = None;

    let mut search_from = 0usize;
    let needle = b"/ObjStm";
    let mut inspected = 0usize;

    while search_from < data.len() && inspected < 512 {
        let Some(rel) = find_subslice(&data[search_from..], needle) else {
            break;
        };
        let pos = search_from + rel;
        search_from = pos + needle.len();
        inspected += 1;

        // Locate the `stream` keyword shortly after the `/ObjStm` dictionary header
        let window_end = (pos + 512).min(data.len());
        let Some(stream_rel) = find_subslice(&data[pos..window_end], b"stream") else {
            continue;
        };
        let mut stream_start = pos + stream_rel + b"stream".len();
        if stream_start < data.len() && data[stream_start] == b'\r' {
            stream_start += 1;
        }
        if stream_start < data.len() && data[stream_start] == b'\n' {
            stream_start += 1;
        } else {
            continue;
        }

        let end_window = (stream_start + 512 * 1024).min(data.len());
        let Some(end_rel) = find_subslice(&data[stream_start..end_window], b"endstream") else {
            continue;
        };
        let compressed = &data[stream_start..stream_start + end_rel];

        let mut decoder = ZlibDecoder::new(compressed);
        let mut decompressed = Vec::new();
        // Cap decompression at 2 MiB per object stream for safety
        if decoder
            .by_ref()
            .take(2 * 1024 * 1024)
            .read_to_end(&mut decompressed)
            .is_err()
        {
            continue;
        }

        let (dict_title, dict_author) = extract_pdf_info_dict_fields(&decompressed);
        if title.is_none() {
            title = dict_title;
        }
        if author.is_none() {
            author = dict_author;
        }
        if title.is_some() && author.is_some() {
            break;
        }
    }

    (title, author)
}

fn extract_xmp_metadata(data: &[u8]) -> (Option<String>, Option<String>) {
    let start_tag = b"<x:xmpmeta";
    let end_tag = b"</x:xmpmeta>";

    let Some(start) = find_subslice(data, start_tag) else {
        return (None, None);
    };
    let rest = &data[start..];
    let Some(rel_end) = find_subslice(rest, end_tag) else {
        return (None, None);
    };
    let xml_bytes = &rest[..rel_end + end_tag.len()];
    let Ok(xml) = std::str::from_utf8(xml_bytes) else {
        return (None, None);
    };

    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);
    let mut buf = Vec::new();

    let mut in_title = false;
    let mut in_creator = false;
    let mut capture_li = false;
    let mut text_buf = String::new();

    let mut title: Option<String> = None;
    let mut creators: Vec<String> = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let raw = e.name();
                let name = raw.as_ref();
                if local_name_eq(name, b"title") {
                    in_title = true;
                } else if local_name_eq(name, b"creator") {
                    in_creator = true;
                } else if (in_title || in_creator) && local_name_eq(name, b"li") {
                    capture_li = true;
                    text_buf.clear();
                }
            }
            Ok(Event::Text(ref e)) => {
                if capture_li {
                    if let Ok(t) = e.unescape() {
                        text_buf.push_str(&t);
                    }
                }
            }
            Ok(Event::CData(ref e)) => {
                if capture_li {
                    if let Ok(t) = std::str::from_utf8(e.as_ref()) {
                        text_buf.push_str(t);
                    }
                }
            }
            Ok(Event::End(ref e)) => {
                let raw = e.name();
                let name = raw.as_ref();
                if local_name_eq(name, b"li") && capture_li {
                    let cleaned = collapse_whitespace(&text_buf);
                    if !cleaned.is_empty() {
                        if in_title && title.is_none() {
                            title = Some(cleaned);
                        } else if in_creator {
                            creators.push(cleaned);
                        }
                    }
                    capture_li = false;
                    text_buf.clear();
                } else if local_name_eq(name, b"title") {
                    in_title = false;
                } else if local_name_eq(name, b"creator") {
                    in_creator = false;
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }

    let author = if creators.is_empty() {
        None
    } else {
        Some(creators.join(", "))
    };
    (title, author)
}

fn extract_pdf_info_field(data: &[u8], key: &[u8]) -> Option<String> {
    // Search backwards first so incremental updates win, and skip non-string indirect refs
    let mut pos = data.len();
    while pos >= key.len() {
        let Some(idx) = rfind_subslice(&data[..pos], key) else {
            break;
        };
        let after_key = idx + key.len();
        // Ensure key isn't a prefix of a longer PDF name (e.g. /TitleSomething)
        if after_key < data.len() && is_pdf_name_char(data[after_key]) {
            pos = idx;
            continue;
        }
        let mut cursor = after_key;
        while cursor < data.len() && data[cursor].is_ascii_whitespace() {
            cursor += 1;
        }
        if cursor < data.len() {
            let decoded = match data[cursor] {
                b'(' => parse_pdf_literal_string(&data[cursor..]).map(|b| decode_pdf_text_bytes(&b)),
                b'<' if cursor + 1 < data.len() && data[cursor + 1] != b'<' => {
                    parse_pdf_hex_string(&data[cursor..]).map(|b| decode_pdf_text_bytes(&b))
                }
                _ => None,
            };
            if let Some(text) = decoded {
                let cleaned = collapse_whitespace(&text);
                if !cleaned.is_empty() {
                    return Some(cleaned);
                }
            }
        }
        pos = idx;
    }
    None
}

fn parse_pdf_literal_string(slice: &[u8]) -> Option<Vec<u8>> {
    if slice.first() != Some(&b'(') {
        return None;
    }
    let mut out = Vec::new();
    let mut depth = 0usize;
    let mut i = 1usize;
    while i < slice.len() {
        let b = slice[i];
        if b == b'\\' {
            i += 1;
            if i >= slice.len() {
                break;
            }
            match slice[i] {
                b'n' => out.push(b'\n'),
                b'r' => out.push(b'\r'),
                b't' => out.push(b'\t'),
                b'b' => out.push(0x08),
                b'f' => out.push(0x0C),
                b'(' | b')' | b'\\' => out.push(slice[i]),
                b'\r' => {
                    if i + 1 < slice.len() && slice[i + 1] == b'\n' {
                        i += 1;
                    }
                }
                b'\n' => {}
                c @ b'0'..=b'7' => {
                    let mut val = (c - b'0') as u16;
                    for _ in 0..2 {
                        if i + 1 < slice.len() && (b'0'..=b'7').contains(&slice[i + 1]) {
                            i += 1;
                            val = (val << 3) | ((slice[i] - b'0') as u16);
                        } else {
                            break;
                        }
                    }
                    out.push((val & 0xFF) as u8);
                }
                other => out.push(other),
            }
        } else if b == b'(' {
            depth += 1;
            out.push(b);
        } else if b == b')' {
            if depth == 0 {
                return Some(out);
            }
            depth -= 1;
            out.push(b);
        } else {
            out.push(b);
        }
        i += 1;
    }
    None
}

fn parse_pdf_hex_string(slice: &[u8]) -> Option<Vec<u8>> {
    if slice.first() != Some(&b'<') {
        return None;
    }
    let mut nibbles = Vec::new();
    let mut i = 1usize;
    while i < slice.len() {
        let b = slice[i];
        if b == b'>' {
            if nibbles.len() % 2 == 1 {
                nibbles.push(0);
            }
            let mut bytes = Vec::with_capacity(nibbles.len() / 2);
            for chunk in nibbles.chunks_exact(2) {
                bytes.push((chunk[0] << 4) | chunk[1]);
            }
            return Some(bytes);
        }
        if b.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        let val = match b {
            b'0'..=b'9' => b - b'0',
            b'a'..=b'f' => b - b'a' + 10,
            b'A'..=b'F' => b - b'A' + 10,
            _ => return None,
        };
        nibbles.push(val);
        i += 1;
    }
    None
}

/// Decode PDF string bytes supporting:
/// - UTF-16BE with BOM (`0xFE 0xFF`) — standard for Chinese LaTeX/Word/Acrobat PDFs
/// - UTF-16LE with BOM (`0xFF 0xFE`)
/// - UTF-8 (with or without BOM `0xEF 0xBB 0xBF`)
/// - Fallback Latin-1 / PDFDocEncoding
pub fn decode_pdf_text_bytes(bytes: &[u8]) -> String {
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let units: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_be_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16_lossy(&units);
    }
    if bytes.starts_with(&[0xFF, 0xFE]) {
        let units: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16_lossy(&units);
    }
    if let Some(rest) = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8_lossy(rest).into_owned();
    }
    if let Ok(utf8) = std::str::from_utf8(bytes) {
        return utf8.to_string();
    }
    bytes.iter().map(|&b| b as char).collect()
}

fn is_pdf_name_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.'
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || needle.len() > haystack.len() {
        return None;
    }
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn rfind_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || needle.len() > haystack.len() {
        return None;
    }
    haystack.windows(needle.len()).rposition(|w| w == needle)
}

fn local_name_eq(full_name: &[u8], expected: &[u8]) -> bool {
    let local = match full_name.iter().rposition(|&b| b == b':') {
        Some(idx) => &full_name[idx + 1..],
        None => full_name,
    };
    local.eq_ignore_ascii_case(expected)
}

fn collapse_whitespace(input: &str) -> String {
    input
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn decodes_utf16be_chinese_pdf_info_hex_and_literal() {
        let root = std::env::temp_dir().join(format!("pdf_meta_test_{}", Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let pdf = root.join("chinese_demo.pdf");

        // "神经网络与深度学习" in UTF-16BE hex with FEFF BOM
        // Include an Outline bookmark dictionary BEFORE/AFTER to prove we ignore bookmark /Title!
        let bytes = b"%PDF-1.7\n1 0 obj\n<< /Title <FEFF795E7ECF7F517EDC4E0E6DF15EA65B664E60> /Author <FEFF90B195219E4F> /Creator (LaTeX) >>\nendobj\n2 0 obj\n<< /Title (3.1.1 Chapter Bookmark) /Parent 1 0 R /Dest [3 0 R /XYZ 0 0 null] >>\nendobj\n%%EOF";
        std::fs::write(&pdf, bytes).unwrap();

        let meta = extract_pdf_metadata(&pdf).unwrap();
        assert_eq!(meta.title, "神经网络与深度学习");
        assert_eq!(meta.author, "邱锡鹏");

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn extracts_xmp_utf8_chinese_metadata() {
        let root = std::env::temp_dir().join(format!("pdf_xmp_test_{}", Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let pdf = root.join("xmp_demo.pdf");

        let content = concat!(
            "%PDF-1.7\n",
            "<x:xmpmeta xmlns:x=\"adobe:ns:meta/\">",
            "<rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\">",
            "<rdf:Description xmlns:dc=\"http://purl.org/dc/elements/1.1/\">",
            "<dc:title><rdf:Alt><rdf:li xml:lang=\"x-default\">深度学习入门</rdf:li></rdf:Alt></dc:title>",
            "<dc:creator><rdf:Seq><rdf:li>张三</rdf:li><rdf:li>李四</rdf:li></rdf:Seq></dc:creator>",
            "</rdf:Description></rdf:RDF></x:xmpmeta>\n%%EOF"
        );
        std::fs::write(&pdf, content.as_bytes()).unwrap();

        let meta = extract_pdf_metadata(&pdf).unwrap();
        assert_eq!(meta.title, "深度学习入门");
        assert_eq!(meta.author, "张三, 李四");

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn falls_back_to_filename_and_rejects_non_pdf() {
        let root = std::env::temp_dir().join(format!("pdf_fallback_test_{}", Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();

        let bare = root.join("机器学习笔记.pdf");
        std::fs::write(&bare, b"%PDF-1.4\n%%EOF").unwrap();
        let meta = extract_pdf_metadata(&bare).unwrap();
        assert_eq!(meta.title, "机器学习笔记");
        assert_eq!(meta.author, "");

        let bad = root.join("not_a_pdf.pdf");
        std::fs::write(&bad, b"hello world").unwrap();
        let err = extract_pdf_metadata(&bad).unwrap_err();
        assert_eq!(err.code(), "INVALID_PDF");

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn large_pdf_fast_head_tail_window_and_interior_fallback() {
        let root = std::env::temp_dir().join(format!("pdf_large_window_{}", Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();

        // 1. Metadata in tail window (> 1 MiB) -> fast head+tail path succeeds
        let tail_pdf = root.join("tail_meta.pdf");
        let mut tail_bytes = Vec::with_capacity(1_300_000);
        tail_bytes.extend_from_slice(b"%PDF-1.7\n");
        tail_bytes.resize(1_250_000, b' ');
        tail_bytes.extend_from_slice(b"\n<< /Title (Tail Fast Title) /Author (Ada) >>\n%%EOF");
        std::fs::write(&tail_pdf, &tail_bytes).unwrap();
        let tail_meta = extract_pdf_metadata(&tail_pdf).unwrap();
        assert_eq!(tail_meta.title, "Tail Fast Title");
        assert_eq!(tail_meta.author, "Ada");

        // 2. Metadata only in middle (> 512 KiB from start and > 512 KiB from end) -> fallback path
        let mid_pdf = root.join("mid_meta.pdf");
        let mut mid_bytes = Vec::with_capacity(1_300_000);
        mid_bytes.extend_from_slice(b"%PDF-1.7\n");
        mid_bytes.resize(650_000, b' ');
        mid_bytes.extend_from_slice(b"\n<< /Title (Interior Fallback Title) /Author (Grace) >>\n");
        mid_bytes.resize(1_300_000, b' ');
        mid_bytes.extend_from_slice(b"\n%%EOF");
        std::fs::write(&mid_pdf, &mid_bytes).unwrap();
        let mid_meta = extract_pdf_metadata(&mid_pdf).unwrap();
        assert_eq!(mid_meta.title, "Interior Fallback Title");
        assert_eq!(mid_meta.author, "Grace");

        let _ = std::fs::remove_dir_all(&root);
    }
}
