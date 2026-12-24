//! QR codes in image files and clipboard images (IOS-043). Pure Rust, used
//! on every OS: `image` decodes PNG, JPEG or BMP to greyscale, `rqrr` finds
//! and decodes every grid, and `rxing` reads the dense codes photographed off
//! a screen that `rqrr` misses. The result is text; the host parses it with
//! `parse_payment_uri` like any typed URI.

use std::collections::HashSet;
use std::io::Cursor;
use std::panic::{AssertUnwindSafe, catch_unwind};

use image::{GrayImage, ImageFormat, ImageReader};
use rxing::common::HybridBinarizer;
use rxing::multi::MultipleBarcodeReader;
use rxing::qrcode::cpp_port::QrReader;
use rxing::{
    BarcodeFormat, BinaryBitmap, DecodeHints, Luma8LuminanceSource, RXingResultMetadataType,
};

use crate::DesktopError;

/// Largest input accepted, in bytes.
pub const MAX_IMAGE_BYTES: usize = 32 * 1024 * 1024;
/// Largest decoded image accepted, in pixels (about 40 MP).
pub const MAX_PIXELS: u64 = 40_000_000;
/// Widest image `rxing` reads in one piece, in pixels, unless it is under four times as wide as it
/// is tall.
const MAX_SLICE_WIDTH: u32 = 8192;

/// Every QR code in `image`, in reading order (top to bottom, then left to
/// right by each code's top-left corner). Codes that are found but do not
/// decode are skipped; `NoQrCode` when none decodes. An image that makes
/// the image decoder or rqrr panic is `ImageUnreadable`. Keep it off
/// `dw-engine` threads, whose panic hook poisons the engine even for a
/// panic caught here.
pub fn decode(image: &[u8]) -> Result<Vec<String>, DesktopError> {
    if image.len() > MAX_IMAGE_BYTES {
        return Err(DesktopError::ImageUnreadable(format!(
            "{} bytes; at most {MAX_IMAGE_BYTES}",
            image.len()
        )));
    }
    let reader = ImageReader::new(Cursor::new(image))
        .with_guessed_format()
        .map_err(|e| DesktopError::ImageUnreadable(e.to_string()))?;
    match reader.format() {
        Some(ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::Bmp) => {}
        Some(other) => {
            return Err(DesktopError::ImageUnreadable(format!(
                "{other:?} images are not supported; use PNG, JPEG or BMP"
            )));
        }
        None => return Err(DesktopError::ImageUnreadable("unknown image format".into())),
    }
    let luma = catch_unwind(AssertUnwindSafe(|| {
        #[cfg(test)]
        if PANIC_IN_PROBE.get() {
            panic!("test: the image probe panicked");
        }
        let (width, height) = reader
            .into_dimensions()
            .map_err(|e| DesktopError::ImageUnreadable(e.to_string()))?;
        if u64::from(width) * u64::from(height) > MAX_PIXELS {
            return Err(DesktopError::ImageUnreadable(format!(
                "{width}×{height} pixels; at most {MAX_PIXELS}"
            )));
        }
        #[cfg(test)]
        if PANIC_IN_DECODE.get() {
            panic!("test: the image decode panicked");
        }
        ImageReader::new(Cursor::new(image))
            .with_guessed_format()
            .map_err(|e| DesktopError::ImageUnreadable(e.to_string()))?
            .decode()
            .map_err(|e| DesktopError::ImageUnreadable(e.to_string()))
            .map(|image| image.into_luma8())
    }))
    .map_err(|_| DesktopError::ImageUnreadable("its QR codes could not be read".into()))??;

    let (w, h) = (luma.width() as usize, luma.height() as usize);
    // rqrr asserts on some crafted images (#209): a refusal, not a crash.
    let mut found: Vec<((i32, i32), String)> = catch_unwind(AssertUnwindSafe(|| {
        let pixel = |x, y| luma.get_pixel(x as u32, y as u32)[0];
        let scan = |remove_specks: bool| -> (bool, Vec<_>) {
            let mut prepared = rqrr::PreparedImage::prepare_from_greyscale(w, h, |x, y| {
                let center = pixel(x, y);
                if !remove_specks || x == 0 || y == 0 || x + 1 == w || y + 1 == h {
                    return center;
                }
                let left = pixel(x - 1, y);
                let right = pixel(x + 1, y);
                let above = pixel(x, y - 1);
                let below = pixel(x, y + 1);
                center.clamp(
                    left.min(right).min(above).min(below),
                    left.max(right).max(above).max(below),
                )
            });
            let grids = prepared.detect_grids();
            let detected = !grids.is_empty();
            let decoded = grids
                .into_iter()
                .filter_map(|grid| {
                    let corner = grid.bounds[0];
                    grid.decode()
                        .ok()
                        .map(|(_, text)| ((corner.y, corner.x), text))
                })
                .collect();
            (detected, decoded)
        };
        let (detected, found) = scan(false);
        if detected && found.is_empty() {
            // A single bright or dark pixel can add two timing-line transitions.
            scan(true).1
        } else {
            found
        }
    }))
    .map_err(|_| DesktopError::ImageUnreadable("its QR codes could not be read".into()))?;
    if found.is_empty() {
        found = catch_unwind(AssertUnwindSafe(|| decode_with_rxing(luma)))
            .map_err(|_| DesktopError::ImageUnreadable("its QR codes could not be read".into()))?;
    }
    if found.is_empty() {
        return Err(DesktopError::NoQrCode);
    }
    found.sort_by_key(|(corner, _)| *corner);
    Ok(found.into_iter().map(|(_, text)| text).collect())
}

/// Dense codes (version 16 and up) photographed off a bright screen. This is
/// `rxing`'s port of ZXing-C++'s detector, which follows the code's shape with
/// every alignment pattern; its classic `QRCodeReader` uses one, and fails on
/// the slight curve a phone's lens gives the code.
///
/// Its search for finder patterns adds up a row's bars again for every candidate on the row, so
/// the time grows with the square of the width: a very wide image is read in `slices`.
fn decode_with_rxing(luma: GrayImage) -> Vec<((i32, i32), String)> {
    let (width, height) = luma.dimensions();
    let slices = slices(width, height);
    if slices.len() == 1 {
        return decode_slice_with_rxing(luma)
            .into_iter()
            .map(|code| (code.corner, code.text))
            .collect();
    }
    let mut found: Vec<RxingCode> = Vec::new();
    for (left, width) in slices {
        let slice = image::imageops::crop_imm(&luma, left, 0, width, height).to_image();
        for mut code in decode_slice_with_rxing(slice) {
            code.corner.1 += left as i32;
            code.center.1 += left as f32;
            // Two slices read a code in their overlap at the same place, give or take a pixel; the
            // centers of two codes are at least 21 pixels apart.
            let known = found.iter().any(|other| {
                other.text == code.text
                    && (other.center.0 - code.center.0).abs() < 10.0
                    && (other.center.1 - code.center.1).abs() < 10.0
            });
            if !known {
                found.push(code);
            }
        }
    }
    found
        .into_iter()
        .map(|code| (code.corner, code.text))
        .collect()
}

/// A code `rxing` read, its places as (y, x).
struct RxingCode {
    corner: (i32, i32),
    center: (f32, f32),
    text: String,
}

/// The left edge and width of each part of a `width` × `height` image that `rxing` reads: the
/// whole image, unless it is over `MAX_SLICE_WIDTH` and four times as wide as it is tall. Slices
/// overlap by at least twice the height, more than a readable code is wide, so each code is whole
/// in one of them. An image under 40 pixels high stays whole: `rxing` has one threshold for all of
/// it, and few rows to search.
fn slices(width: u32, height: u32) -> Vec<(u32, u32)> {
    let slice = height.saturating_mul(4).max(MAX_SLICE_WIDTH);
    if width <= slice || height < 40 {
        return vec![(0, width)];
    }
    // On the binarizer's 8 px blocks, for the thresholds of the whole image.
    let step = (slice - 2 * height) / 8 * 8;
    (0..width - 2 * height)
        .step_by(step as usize)
        .map(|left| (left, slice.min(width - left)))
        .collect()
}

fn decode_slice_with_rxing(luma: GrayImage) -> Vec<RxingCode> {
    let (w, h) = (luma.width(), luma.height());
    let raw = luma.into_raw();
    let Ok(src) = Luma8LuminanceSource::new(raw, w, h) else {
        return Vec::new();
    };
    let mut bitmap = BinaryBitmap::new(HybridBinarizer::new(src));
    let hints = DecodeHints {
        PossibleFormats: Some(HashSet::from([BarcodeFormat::QR_CODE])),
        TryHarder: Some(true),
        ..Default::default()
    };
    let Ok(results) = QrReader.decode_multiple_with_hints(&mut bitmap, &hints) else {
        return Vec::new();
    };
    results
        .into_iter()
        // One part of a message split over several codes, which rqrr refuses too: a payment link
        // cut inside its amount would read as a smaller one.
        .filter(|result| {
            !result
                .getRXingResultMetadata()
                .contains_key(&RXingResultMetadataType::STRUCTURED_APPEND_SEQUENCE)
        })
        .map(|result| {
            let points = result.getRXingResultPoints();
            let corner = points
                .iter()
                .map(|p| (p.y.round() as i32, p.x.round() as i32))
                .min()
                .unwrap_or((0, 0));
            let mean = |of: fn(&rxing::Point) -> f32| {
                points.iter().map(of).sum::<f32>() / points.len().max(1) as f32
            };
            RxingCode {
                corner,
                center: (mean(|p| p.y), mean(|p| p.x)),
                text: result.getText().to_owned(),
            }
        })
        .collect()
}

#[cfg(test)]
thread_local! {
    /// Tests: this thread's image decodes panic.
    static PANIC_IN_DECODE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    /// Tests: this thread's image dimension probes panic.
    static PANIC_IN_PROBE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{GrayImage, Luma};
    use qrcode::QrCode;

    const PAYMENT_URI: &str = "dash:XpESxaUmonkq8RaLLp46Brx2K39ggQe226";
    const SCALE: u32 = 8;
    const QUIET: u32 = 4;

    /// `texts` as QR codes side by side (8 px modules, 4-module quiet zone),
    /// encoded as `format`.
    fn render(texts: &[&str], format: ImageFormat) -> Vec<u8> {
        encode(&render_codes(texts), format)
    }

    fn render_codes(texts: &[&str]) -> GrayImage {
        let codes = texts.iter().map(|t| QrCode::new(t.as_bytes()).unwrap());
        draw_codes(&codes.collect::<Vec<_>>())
    }

    fn draw_codes(codes: &[QrCode]) -> GrayImage {
        let (scale, quiet) = (SCALE, QUIET);
        let sizes: Vec<u32> = codes.iter().map(|c| c.width() as u32).collect();
        let width: u32 = sizes.iter().map(|s| (s + 2 * quiet) * scale).sum();
        let height = sizes.iter().map(|s| (s + 2 * quiet) * scale).max().unwrap();
        let mut img = GrayImage::from_pixel(width, height, Luma([255]));
        let mut x0 = 0;
        for (code, size) in codes.iter().zip(&sizes) {
            let colors = code.to_colors();
            for (i, c) in colors.iter().enumerate() {
                if *c == qrcode::Color::Dark {
                    let (mx, my) = (i as u32 % size, i as u32 / size);
                    for dy in 0..scale {
                        for dx in 0..scale {
                            img.put_pixel(
                                x0 + (mx + quiet) * scale + dx,
                                (my + quiet) * scale + dy,
                                Luma([0]),
                            );
                        }
                    }
                }
            }
            x0 += (size + 2 * quiet) * scale;
        }
        img
    }

    fn encode(img: &GrayImage, format: ImageFormat) -> Vec<u8> {
        let mut out = Cursor::new(Vec::new());
        img.write_to(&mut out, format).unwrap();
        out.into_inner()
    }

    #[test]
    fn a_speck_on_the_timing_line_keeps_the_payment_readable() {
        let mut img = render_codes(&[PAYMENT_URI]);
        let x = (QUIET + 10) * SCALE + SCALE / 2;
        let y = (QUIET + 6) * SCALE + SCALE / 2 - 1;
        assert_eq!(img.get_pixel(x, y)[0], 0);
        img.put_pixel(x, y, Luma([255]));
        assert_eq!(
            decode(&encode(&img, ImageFormat::Png)).unwrap(),
            [PAYMENT_URI]
        );
    }

    #[test]
    fn a_mirrored_payment_qr_decodes() {
        let img = image::imageops::flip_horizontal(&render_codes(&[PAYMENT_URI]));
        assert_eq!(
            decode(&encode(&img, ImageFormat::Png)).unwrap(),
            [PAYMENT_URI]
        );
    }

    #[test]
    fn test_IOS_043_decodes_png_jpeg_and_bmp() {
        let uri = "dash:XpESxaUmonkq8RaLLp46Brx2K39ggQe226?amount=1.5&label=caf%C3%A9";
        for format in [ImageFormat::Png, ImageFormat::Jpeg, ImageFormat::Bmp] {
            assert_eq!(
                decode(&render(&[uri], format)).unwrap(),
                vec![uri],
                "{format:?}"
            );
        }
    }

    #[test]
    fn test_IOS_043_several_codes_come_in_reading_order() {
        let png = render(&["dash:first", "dash:second"], ImageFormat::Png);
        assert_eq!(decode(&png).unwrap(), vec!["dash:first", "dash:second"]);
    }

    #[test]
    fn test_IOS_043_no_code_and_bad_images_are_typed() {
        let blank = {
            let img = GrayImage::from_pixel(64, 64, Luma([255]));
            let mut out = Cursor::new(Vec::new());
            img.write_to(&mut out, ImageFormat::Png).unwrap();
            out.into_inner()
        };
        assert_eq!(decode(&blank), Err(DesktopError::NoQrCode));
        assert!(matches!(
            decode(b"not an image"),
            Err(DesktopError::ImageUnreadable(_))
        ));
        assert!(matches!(decode(&[]), Err(DesktopError::ImageUnreadable(_))));
        // A GIF header: recognised but not one of ours.
        assert!(matches!(
            decode(b"GIF89a\x01\x00\x01\x00\x00\x00\x00;"),
            Err(DesktopError::ImageUnreadable(_))
        ));
        // A PNG header that claims 100 000 × 100 000 pixels.
        let mut huge = b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR".to_vec();
        huge.extend_from_slice(&100_000u32.to_be_bytes());
        huge.extend_from_slice(&100_000u32.to_be_bytes());
        huge.extend_from_slice(&[8, 0, 0, 0, 0, 0, 0, 0, 0]);
        assert!(matches!(
            decode(&huge),
            Err(DesktopError::ImageUnreadable(_))
        ));
        assert!(matches!(
            decode(&vec![0u8; MAX_IMAGE_BYTES + 1]),
            Err(DesktopError::ImageUnreadable(_))
        ));
    }

    /// #209: a BMP the nightly fuzzer found, on which rqrr 0.9.3 panics
    /// (geometry.rs, "x <= i32::MAX"), is refused, not a crash.
    #[test]
    fn an_image_rqrr_panics_on_is_refused() {
        let bmp = include_bytes!("../../../../testdata/qr/rqrr_geometry_panic.bmp");
        assert!(matches!(decode(bmp), Err(DesktopError::ImageUnreadable(_))));
    }

    /// A BMP the nightly fuzzer found (H-02): its capstones give rqrr 0.11.0's
    /// search for the alignment pattern a size estimate that sent the spiral
    /// around for about 25 s a scan, almost all of it off the image. The
    /// vendored rqrr skips the steps that cannot match.
    #[test]
    fn an_image_that_stalls_the_alignment_search_returns_quickly() {
        let bmp = include_bytes!("../../../../testdata/qr/rqrr_alignment_search_timeout.bmp");
        assert_eq!(decode_within_10_s(bmp), Err(DesktopError::NoQrCode));
    }

    /// One dark region over most of the picture beside thousands of small ones, as in a grainy
    /// photo: rqrr 0.11.0 forgot and repainted the large one hundreds of times, 16 s in a release
    /// build. The vendored rqrr keeps it.
    #[test]
    fn a_large_region_among_many_small_ones_is_not_repainted_each_time() {
        let png = include_bytes!("../../../../testdata/qr/rqrr_region_repaint_timeout.png");
        assert_eq!(decode_within_10_s(png), Err(DesktopError::NoQrCode));
    }

    fn decode_within_10_s(image: &'static [u8]) -> Result<Vec<String>, DesktopError> {
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let _ = tx.send(decode(image));
        });
        rx.recv_timeout(std::time::Duration::from_secs(10))
            .expect("the scan ends within 10 s")
    }

    /// A 65366 × 116 JPEG the nightly fuzzer found (H-02): for each of its many finder candidates,
    /// `rxing` added up all the bars before it on the row. In slices those sums stay short.
    #[test]
    fn a_very_wide_image_is_read_in_slices() {
        let jpg = include_bytes!("../../../../testdata/qr/rxing_wide_image_timeout.jpg");
        let (width, height) = image::load_from_memory(jpg)
            .unwrap()
            .into_luma8()
            .dimensions();
        assert_eq!((width, height), (65366, 116));
        assert!(slices(width, height).iter().all(|(_, w)| *w <= 8192));
        assert_eq!(decode(jpg), Err(DesktopError::NoQrCode));
    }

    #[test]
    fn slices_overlap_by_more_than_a_code_and_leave_photos_whole() {
        for (w, h) in [
            (4032, 3024),
            (8192, 100),
            (12_000, 3000),
            (3000, 13_000),
            (1_000_000, 39),
        ] {
            assert_eq!(slices(w, h), [(0, w)], "{w}x{h}");
        }
        for (w, h) in [
            (8193, 40),
            (8200, 2049),
            (12_001, 3000),
            (12_649, 3162),
            (65_366, 244),
            (1_000_000, 40),
        ] {
            let slices = slices(w, h);
            assert!(slices.len() > 1, "{w}x{h}");
            assert_eq!(slices[0].0, 0);
            for pair in slices.windows(2) {
                assert!(pair[0].0 + pair[0].1 >= pair[1].0 + 2 * h, "{w}x{h}");
            }
            let (left, width) = slices[slices.len() - 1];
            assert_eq!(left + width, w);
            assert!(slices.iter().all(|(_, s)| *s <= (4 * h).max(8192)));
        }
    }

    /// A code in the overlap of two slices, whose top corners are level: the slices disagree on
    /// which one is higher.
    #[test]
    fn a_code_two_slices_read_a_little_differently_is_read_once() {
        let png = include_bytes!("../../../../testdata/qr/wide_image_code_in_slice_overlap.png");
        assert_eq!(decode(png).unwrap().len(), 1);
    }

    /// Codes in a very wide image: at its left edge, across the first slice's end, in an overlap
    /// (read once), and past column 65535, where `rxing` alone loses count.
    #[test]
    fn codes_in_a_very_wide_image_are_each_read_once() {
        let code = |text: &str| render_codes(&[text]);
        let height = code("dash:1").height();
        let mut img = GrayImage::from_pixel(70_000, height, Luma([255]));
        let step = i64::from(slices(70_000, height)[1].0);
        for (text, left) in [
            ("dash:1", 0),
            ("dash:2", step + 40),
            ("dash:3", 8192 - 100),
            ("dash:4", 67_000),
        ] {
            image::imageops::overlay(&mut img, &code(text), left, 0);
        }
        let mut found = decode_with_rxing(img);
        found.sort_by_key(|((_, x), _)| *x);
        let texts: Vec<_> = found.iter().map(|(_, text)| text.as_str()).collect();
        assert_eq!(texts, ["dash:1", "dash:2", "dash:3", "dash:4"]);
    }

    /// A payment QR in a 12 MP phone photo (4032 × 3024, JPEG) still decodes.
    #[test]
    fn a_payment_qr_in_a_phone_photo_decodes() {
        let code = render_codes(&[PAYMENT_URI]);
        let code = image::imageops::resize(
            &code,
            code.width() * 3 / 2,
            code.height() * 3 / 2,
            image::imageops::FilterType::Triangle,
        );
        let mut photo = GrayImage::from_pixel(4032, 3024, Luma([170]));
        image::imageops::overlay(&mut photo, &code, 1700, 1100);
        assert_eq!(
            decode(&encode(&photo, ImageFormat::Jpeg)).unwrap(),
            [PAYMENT_URI]
        );
    }

    /// A panic in the `image` decode, as in rqrr's, is a refusal.
    #[test]
    fn an_image_decode_that_panics_is_refused() {
        let png = render(&["dash:first"], ImageFormat::Png);
        PANIC_IN_DECODE.set(true);
        let decoded = decode(&png);
        PANIC_IN_DECODE.set(false);
        assert!(matches!(decoded, Err(DesktopError::ImageUnreadable(_))));
        assert_eq!(decode(&png).unwrap(), vec!["dash:first"]);
    }

    /// A version 16 sign-in code photographed off a dark page on a bright
    /// screen: bloom greys the black modules, the lens curves the code's edges
    /// by about a module, and the phone is held at a slight angle.
    #[test]
    fn a_dense_code_photographed_off_a_screen_decodes() {
        let uri = "dashpay://connect?v=2&n=m&r=PtYgjmUhBel31iEl2hpChYgCfrL1spNxnyVmihA_2O76UMFxFkM_R5Kjp1vRt-1fjORS_6ilI8ihN5KXSc7Tvo_hBKqFYY_kv5ZJr3J1TWDtkwtDDb-xHKas1VOqg6YYZYn9ZhyiA4uoRgnatmUdjAWtGSU8po-799NksnRH9ucAUsdMlHUvTCQCyEZDz_TddJ8HyS5SUkCnD8zRA9a9SkpXz9w3QlY7Zkuvqdt7s8Stqcbnr3yBdGBLEPH1qhT61qtc4xatws8phP9nhFyJfm5di4PzJ59FHz5r1pY4OjE2jBMptUsGr7CmY-uCu3ZR1zTOlUcR64&cb=https%3A%2F%2Fyap.pr%2Fconnect%2F%3Fr%3Db0ca923732881584d8c4fa2815d2802827283e0a";
        let code = QrCode::with_error_correction_level(uri.as_bytes(), qrcode::EcLevel::M).unwrap();
        let n = code.width() as i32;
        assert_eq!(n, 81);
        let colors = code.to_colors();
        let dark = |mx: f32, my: f32| {
            let (mx, my) = (mx.floor() as i32, my.floor() as i32);
            (0..n).contains(&mx)
                && (0..n).contains(&my)
                && colors[(my * n + mx) as usize] == qrcode::Color::Dark
        };
        for (w, h, side) in [
            (471, 1024, 220.0_f32),
            (736, 1600, 344.0),
            (920, 2000, 430.0),
        ] {
            let (left, top) = ((w as f32 - side) / 2.0, h as f32 * 0.3);
            let frame = GrayImage::from_fn(w, h, |x, y| {
                let (u, v) = ((x as f32 - left) / side, (y as f32 - top) / side);
                let bow = 0.08 * ((u - 0.5).powi(2) + (v - 0.5).powi(2));
                let across = (u - 0.03 * v - 0.5) * (1.0 + 0.06 * v) * (1.0 - bow) + 0.5;
                let down = v * (1.0 + 0.06 * v) / 1.06 - (v - 0.5) * bow;
                let (mx, my) = (across * n as f32, down * n as f32);
                let tile = -5.0..n as f32 + 5.0;
                Luma([if !(tile.contains(&mx) && tile.contains(&my)) {
                    24
                } else if dark(mx, my) {
                    70
                } else {
                    240
                }])
            });
            let photo = image::imageops::blur(&frame, side / 400.0);
            assert_eq!(
                decode(&encode(&photo, ImageFormat::Jpeg)).unwrap(),
                [uri],
                "{w}x{h}"
            );
        }
    }

    /// One of two codes that share a payment link holds only its half: not a code to pay.
    #[test]
    fn a_part_of_a_split_code_is_not_read_as_a_whole_one() {
        use qrcode::bits::{Bits, ExtendedMode};
        use qrcode::types::Mode;
        let half = b"dash:yNPbcFfabtNmmxKdGwhHomdYfVs6gikbPf?amount=1";
        let draw = |split: bool| {
            let mut bits = Bits::new(qrcode::Version::Normal(5));
            if split {
                bits.push_mode_indicator(ExtendedMode::StructuredAppend)
                    .unwrap();
                // Mode indicators as plain nibbles: the second of two, and a parity byte.
                for nibble in [Mode::Numeric, Mode::Numeric, Mode::Byte, Mode::Byte] {
                    bits.push_mode_indicator(ExtendedMode::Data(nibble))
                        .unwrap();
                }
            }
            bits.push_byte_data(half).unwrap();
            bits.push_terminator(qrcode::EcLevel::M).unwrap();
            let code = QrCode::with_bits(bits, qrcode::EcLevel::M).unwrap();
            encode(&draw_codes(&[code]), ImageFormat::Png)
        };
        assert_eq!(
            decode(&draw(false)).unwrap(),
            [std::str::from_utf8(half).unwrap()]
        );
        assert!(matches!(decode(&draw(true)), Err(DesktopError::NoQrCode)));
    }

    /// A panic while the decoder reads the image's dimensions is a refusal.
    #[test]
    fn an_image_probe_that_panics_is_refused() {
        let png = render(&["dash:first"], ImageFormat::Png);
        PANIC_IN_PROBE.set(true);
        let decoded = decode(&png);
        PANIC_IN_PROBE.set(false);
        assert!(matches!(decoded, Err(DesktopError::ImageUnreadable(_))));
        assert_eq!(decode(&png).unwrap(), vec!["dash:first"]);
    }
}
