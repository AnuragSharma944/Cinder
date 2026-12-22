//! Looks at a picture and reports its main ("accent") color and how light it is.
//! Used to tint game cards with each game's own color, and to spot dark logos
//! that need to be shown in white on top of artwork.

use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ImageStats {
    pub accent: String, // "#rrggbb"
    pub luminance: f32, // 0 (dark) .. 1 (light), over visible pixels only
}

/// Only pictures from Steam and SteamGridDB are fetched.
fn allowed(url: &str) -> bool {
    match reqwest::Url::parse(url) {
        Ok(u) => {
            u.scheme() == "https"
                && u.host_str()
                    .map(|h| {
                        h.ends_with("steamstatic.com")
                            || h.ends_with("steamgriddb.com")
                            || h.ends_with("akamaihd.net")
                            || h.ends_with("igdb.com")
                            || h.ends_with("rawg.io")
                            || h.ends_with("googleusercontent.com")
                    })
                    .unwrap_or(false)
        }
        Err(_) => false,
    }
}

pub async fn fetch_bytes(url: &str) -> Result<Vec<u8>, String> {
    if !allowed(url) {
        return Err("That picture address is not allowed.".into());
    }
    let client = reqwest::Client::builder()
        .user_agent("Cinder/0.1")
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client.get(url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Picture request returned {}", resp.status()));
    }
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    Ok(bytes.to_vec())
}

pub fn analyze(bytes: &[u8]) -> Option<ImageStats> {
    let img = image::load_from_memory(bytes).ok()?;
    let small = img
        .resize_exact(32, 32, image::imageops::FilterType::Triangle)
        .to_rgba8();

    let (mut r, mut g, mut b, mut wsum) = (0f64, 0f64, 0f64, 0f64);
    let (mut lum, mut count) = (0f64, 0f64);
    for p in small.pixels() {
        let [pr, pg, pb, pa] = p.0;
        if pa < 128 {
            continue;
        }
        let (rf, gf, bf) = (pr as f64 / 255.0, pg as f64 / 255.0, pb as f64 / 255.0);
        let max = rf.max(gf).max(bf);
        let min = rf.min(gf).min(bf);
        let sat = if max == 0.0 { 0.0 } else { (max - min) / max };
        // Favor colorful, mid-brightness pixels: they define a picture's accent.
        let w = (sat + 0.05) * (0.2 + 4.0 * max * (1.0 - max));
        r += rf * w;
        g += gf * w;
        b += bf * w;
        wsum += w;
        lum += 0.2126 * rf + 0.7152 * gf + 0.0722 * bf;
        count += 1.0;
    }
    if wsum <= 0.0 || count <= 0.0 {
        return None;
    }
    let to_byte = |v: f64| ((v / wsum) * 255.0).round().clamp(0.0, 255.0) as u8;
    Some(ImageStats {
        accent: format!("#{:02x}{:02x}{:02x}", to_byte(r), to_byte(g), to_byte(b)),
        luminance: (lum / count) as f32,
    })
}

/// How empty a picture looks, 0 (full) .. 1 (mostly blank). The middle of the
/// frame counts most, so wide banners with a big empty center score badly.
pub fn emptiness(bytes: &[u8]) -> Option<f32> {
    let img = image::load_from_memory(bytes).ok()?;
    let g = img
        .resize_exact(64, 36, image::imageops::FilterType::Triangle)
        .to_luma8();
    let (w, h) = (64usize, 36usize);
    let px = |x: usize, y: usize| g.get_pixel(x as u32, y as u32).0[0] as i32;
    let (mut flat_mid, mut all_mid, mut flat_all, mut all_all) = (0u32, 0u32, 0u32, 0u32);
    for y in 0..h - 1 {
        for x in 0..w - 1 {
            let d = (px(x, y) - px(x + 1, y)).abs() + (px(x, y) - px(x, y + 1)).abs();
            let flat = d < 8;
            all_all += 1;
            if flat {
                flat_all += 1;
            }
            if x >= w / 4 && x < w * 3 / 4 {
                all_mid += 1;
                if flat {
                    flat_mid += 1;
                }
            }
        }
    }
    if all_mid == 0 || all_all == 0 {
        return None;
    }
    Some(0.7 * flat_mid as f32 / all_mid as f32 + 0.3 * flat_all as f32 / all_all as f32)
}

pub fn tiny(bytes: &[u8]) -> Option<Vec<f32>> {
    let img = image::load_from_memory(bytes).ok()?;
    let small = img
        .resize_exact(16, 16, image::imageops::FilterType::Triangle)
        .to_rgba8();
    let mut out = Vec::with_capacity(16 * 16 * 3);
    for p in small.pixels() {
        let [r, g, b, a] = p.0;
        let al = a as f32 / 255.0;
        for c in [r, g, b] {
            out.push((c as f32 * al + 128.0 * (1.0 - al)) / 255.0);
        }
    }
    Some(out)
}

/// Difference between two precomputed `tiny()` signatures (0 = identical).
pub fn sig_diff(a: &[f32], b: &[f32]) -> f32 {
    let n = a.len().min(b.len());
    if n == 0 {
        return 1.0;
    }
    a.iter().zip(b.iter()).map(|(p, q)| (p - q).abs()).sum::<f32>() / n as f32
}

/// How different two pictures look, 0 (identical) .. 1. Works across sizes,
/// so a 32px Steam icon can be matched with a sharp 512px version of it.
pub fn difference(a: &[u8], b: &[u8]) -> Option<f32> {
    let (x, y) = (tiny(a)?, tiny(b)?);
    Some(sig_diff(&x, &y))
}

/// Returns a crisp PNG data URL (keeps 256x256 intact; upscales smaller icons smoothly with light sharpening).
pub fn upscale_data_url(bytes: &[u8]) -> Option<String> {
    use base64::Engine;
    let img = image::load_from_memory(bytes).ok()?;
    let (w, h) = (img.width(), img.height());
    let out = if w >= 128 || h >= 128 {
        if w > 256 || h > 256 {
            img.resize(256, 256, image::imageops::FilterType::Lanczos3)
        } else {
            img
        }
    } else {
        img.resize_exact(256, 256, image::imageops::FilterType::Lanczos3)
            .unsharpen(0.8, 4)
    };
    let mut cur = std::io::Cursor::new(Vec::new());
    out.write_to(&mut cur, image::ImageFormat::Png).ok()?;
    Some(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(cur.into_inner())
    ))
}

const MAX_PICTURE_BYTES: u64 = 15 * 1024 * 1024;

/// Reads a picture the user chose (PNG, JPG, WebP), checks it really is a picture, shrinks it
/// to at most 1600px, and returns it as a data: address the cropper can show.
pub fn load_picture(path: &std::path::Path) -> Result<String, String> {
    use base64::Engine;
    let len = std::fs::metadata(path).map_err(|e| e.to_string())?.len();
    if len > MAX_PICTURE_BYTES {
        return Err("That picture is larger than 15 MB.".into());
    }
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let img = image::load_from_memory(&bytes)
        .map_err(|_| "That file is not a picture Cinder can read. Use PNG, JPG, or WebP.".to_string())?;
    let small = img.thumbnail(1600, 1600);
    let mut cur = std::io::Cursor::new(Vec::new());
    small
        .write_to(&mut cur, image::ImageFormat::Png)
        .map_err(|_| "Could not prepare the picture.".to_string())?;
    Ok(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(cur.into_inner())
    ))
}

/// Checks a PNG sent from the cropper: correct prefix, valid base64, really decodes as a picture.
pub fn decode_png_data_url(s: &str) -> Result<Vec<u8>, String> {
    use base64::Engine;
    let b64 = s
        .strip_prefix("data:image/png;base64,")
        .ok_or_else(|| "Expected a PNG picture.".to_string())?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(b64)
        .map_err(|_| "The picture data is damaged.".to_string())?;
    if bytes.len() > 6 * 1024 * 1024 {
        return Err("The picture is too large.".into());
    }
    image::load_from_memory(&bytes).map_err(|_| "That is not a valid picture.".to_string())?;
    Ok(bytes)
}

#[cfg(test)]
mod picture_tests {
    use super::*;

    fn png_bytes() -> Vec<u8> {
        let img = image::DynamicImage::new_rgb8(4, 4);
        let mut cur = std::io::Cursor::new(Vec::new());
        img.write_to(&mut cur, image::ImageFormat::Png).unwrap();
        cur.into_inner()
    }

    #[test]
    fn a_real_png_is_accepted_and_junk_is_rejected() {
        use base64::Engine;
        let good = format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(png_bytes())
        );
        assert!(decode_png_data_url(&good).is_ok());
        assert!(decode_png_data_url("data:image/png;base64,@@@@").is_err());
        let not_a_picture = format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(b"hello world")
        );
        assert!(decode_png_data_url(&not_a_picture).is_err());
        assert!(decode_png_data_url("data:text/html;base64,AAAA").is_err());
    }
}
