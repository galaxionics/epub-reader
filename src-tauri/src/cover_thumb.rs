use std::io::Cursor;
use std::path::Path;
use std::sync::Mutex;

use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, GenericImageView, ImageFormat};

use crate::db::{now_millis, Database};
use crate::scanner;

pub const MAX_COVER_WIDTH: u32 = 480;
pub const MAX_COVER_HEIGHT: u32 = 720;
const SKIP_REENCODE_MAX_BYTES: usize = 180 * 1024;
const LEGACY_OPTIMIZE_MIN_BYTES: u64 = 250 * 1024;
const JPEG_QUALITY: u8 = 86;

/// Returns `true` if the decoded image actually contains any translucent/transparent pixels.
fn has_non_opaque_alpha(img: &DynamicImage) -> bool {
    if !img.color().has_alpha() {
        return false;
    }
    let rgba = img.to_rgba8();
    rgba.pixels().any(|p| p.0[3] < 250)
}

/// Downscales oversized raster cover images to fit within `480×720` (crisp 2x HiDPI bookshelf
/// thumbnail) so decoding 100+ covers in WebView2 uses minimal GPU/RAM.
///
/// - SVGs and small already-bounded covers (`<= 480×720` and `<= 180 KiB`) return `None` so callers
///   preserve the original bytes losslessly.
/// - Undecodable or unsupported formats (e.g. AVIF or synthetic test fixtures) return `None`.
pub fn encode_optimized_cover(bytes: &[u8], ext_hint: &str) -> Option<(Vec<u8>, &'static str)> {
    if bytes.is_empty() {
        return None;
    }
    let ext_lower = ext_hint.trim().to_ascii_lowercase();
    if ext_lower == "svg" {
        return None;
    }
    let probe = bytes.get(..256).unwrap_or(bytes);
    if let Ok(text) = std::str::from_utf8(probe) {
        let trimmed = text.trim_start();
        if trimmed.starts_with("<svg") || trimmed.contains("<svg ") {
            return None;
        }
    }

    let decoded = image::load_from_memory(bytes).ok()?;
    let (w, h) = decoded.dimensions();
    if w == 0 || h == 0 {
        return None;
    }

    if w <= MAX_COVER_WIDTH && h <= MAX_COVER_HEIGHT && bytes.len() <= SKIP_REENCODE_MAX_BYTES {
        return None;
    }

    let resized = if w > MAX_COVER_WIDTH || h > MAX_COVER_HEIGHT {
        decoded.resize(MAX_COVER_WIDTH, MAX_COVER_HEIGHT, FilterType::Lanczos3)
    } else {
        decoded
    };

    let mut out = Vec::with_capacity(64 * 1024);
    if has_non_opaque_alpha(&resized) {
        let mut cursor = Cursor::new(&mut out);
        resized.write_to(&mut cursor, ImageFormat::Png).ok()?;
        if out.is_empty() || (w <= MAX_COVER_WIDTH && h <= MAX_COVER_HEIGHT && out.len() >= bytes.len()) {
            return None;
        }
        Some((out, "png"))
    } else {
        let rgb = resized.to_rgb8();
        let mut encoder = JpegEncoder::new_with_quality(&mut out, JPEG_QUALITY);
        encoder.encode_image(&rgb).ok()?;
        if out.is_empty() || (w <= MAX_COVER_WIDTH && h <= MAX_COVER_HEIGHT && out.len() >= bytes.len()) {
            return None;
        }
        Some((out, "jpg"))
    }
}

/// Background startup task that quietly downscales oversized legacy cached cover files (> 250 KiB)
/// inside `covers_dir` without touching original `.epub` or `.pdf` files.
pub fn optimize_legacy_covers(covers_dir: &Path, db: &Mutex<Database>) -> usize {
    let books = match db.lock().ok().and_then(|g| g.list_books().ok()) {
        Some(list) => list,
        None => return 0,
    };

    let mut optimized_count = 0usize;
    for book in books {
        let Some(old_cover_str) = book.cover_path.as_deref() else {
            continue;
        };
        let old_path = Path::new(old_cover_str);
        if !old_path.is_file() || !scanner::is_path_within(old_path, covers_dir) {
            continue;
        }
        let Ok(meta) = std::fs::metadata(old_path) else {
            continue;
        };
        if meta.len() < LEGACY_OPTIMIZE_MIN_BYTES {
            continue;
        }
        let ext = old_path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("jpg");
        let Ok(raw_bytes) = std::fs::read(old_path) else {
            continue;
        };
        let Some((encoded, out_ext)) = encode_optimized_cover(&raw_bytes, ext) else {
            continue;
        };
        if encoded.len() as u64 >= meta.len() {
            continue;
        }

        let new_name = format!("{}-opt-{}.{out_ext}", book.id, now_millis());
        let new_path = covers_dir.join(&new_name);
        let tmp_path = covers_dir.join(format!("{new_name}.tmp"));
        if std::fs::write(&tmp_path, &encoded).is_err() {
            let _ = std::fs::remove_file(&tmp_path);
            continue;
        }
        if std::fs::rename(&tmp_path, &new_path).is_err() {
            let _ = std::fs::remove_file(&tmp_path);
            continue;
        }

        let new_path_str = new_path.to_string_lossy().into_owned();
        let updated = db
            .lock()
            .ok()
            .and_then(|g| g.set_book_cover_path(&book.id, &new_path_str).ok())
            .is_some();

        if updated {
            if old_path != new_path {
                let _ = std::fs::remove_file(old_path);
            }
            optimized_count += 1;
        } else {
            let _ = std::fs::remove_file(&new_path);
        }
    }

    optimized_count
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageBuffer, Rgb, Rgba};

    #[test]
    fn downscales_large_opaque_cover_to_bounded_jpeg() {
        let img: ImageBuffer<Rgb<u8>, Vec<u8>> = ImageBuffer::from_fn(1200, 1800, |x, y| {
            Rgb([(x % 255) as u8, (y % 255) as u8, ((x + y) % 255) as u8])
        });
        let mut raw_png = Vec::new();
        DynamicImage::ImageRgb8(img)
            .write_to(&mut Cursor::new(&mut raw_png), ImageFormat::Png)
            .unwrap();

        let (optimized, ext) = encode_optimized_cover(&raw_png, "png").expect("should downscale");
        assert_eq!(ext, "jpg");
        assert!(optimized.len() < raw_png.len());

        let decoded = image::load_from_memory(&optimized).unwrap();
        assert!(decoded.width() <= MAX_COVER_WIDTH);
        assert!(decoded.height() <= MAX_COVER_HEIGHT);
    }

    #[test]
    fn preserves_alpha_as_png_when_downscaling_transparent_cover() {
        let img: ImageBuffer<Rgba<u8>, Vec<u8>> = ImageBuffer::from_fn(960, 1200, |x, y| {
            let alpha = if x < 100 { 0 } else { 255 };
            Rgba([(x % 255) as u8, (y % 255) as u8, 128, alpha])
        });
        let mut raw_png = Vec::new();
        DynamicImage::ImageRgba8(img)
            .write_to(&mut Cursor::new(&mut raw_png), ImageFormat::Png)
            .unwrap();

        let (optimized, ext) = encode_optimized_cover(&raw_png, "png").expect("should downscale");
        assert_eq!(ext, "png");
        let decoded = image::load_from_memory(&optimized).unwrap();
        assert!(decoded.width() <= MAX_COVER_WIDTH);
        assert!(decoded.height() <= MAX_COVER_HEIGHT);
    }

    #[test]
    fn passes_through_small_covers_and_svg_without_reencoding() {
        assert!(encode_optimized_cover(b"<svg xmlns='http://www.w3.org/2000/svg'></svg>", "svg").is_none());
        assert!(encode_optimized_cover(b"\xFF\xD8\xFF\xE0FAKEJPG", "jpg").is_none());

        let small: ImageBuffer<Rgb<u8>, Vec<u8>> = ImageBuffer::from_pixel(200, 300, Rgb([20, 40, 80]));
        let mut raw = Vec::new();
        DynamicImage::ImageRgb8(small)
            .write_to(&mut Cursor::new(&mut raw), ImageFormat::Jpeg)
            .unwrap();
        assert!(encode_optimized_cover(&raw, "jpg").is_none());
    }
}
