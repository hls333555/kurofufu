use super::TRAY_PNG;

/// Build the transparent portrait once at the platform's tray resolution.
pub(super) fn render(size: u32) -> Vec<u8> {
    let mut portrait = image::load_from_memory(TRAY_PNG)
        .expect("bundled tray portrait")
        .into_rgba8();
    // Filter premultiplied pixels to avoid colour fringes around the hair.
    for p in portrait.pixels_mut() {
        let alpha = u16::from(p[3]);
        for c in &mut p.0[..3] {
            *c = ((u16::from(*c) * alpha + 127) / 255) as u8;
        }
    }
    let portrait = image::imageops::resize(&portrait, size, size, image::imageops::Lanczos3);
    // A small local contrast boost keeps the eyes legible at tray size.
    let sigma = if size <= 18 { 0.68 } else { 0.48 };
    let mut portrait = image::imageops::unsharpen(&portrait, sigma, 5);
    for p in portrait.pixels_mut() {
        let alpha = u16::from(p[3]).max(1);
        for c in &mut p.0[..3] {
            *c = ((u16::from(*c) * 255 + alpha / 2) / alpha).min(255) as u8;
        }
    }

    portrait.into_raw()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_portrait_stays_transparent_at_tray_sizes() {
        assert!(TRAY_PNG == include_bytes!("../../icons/tray-icon-macos.png"));
        for size in [16, 20, 24, 32, 40, 48] {
            let icon = image::RgbaImage::from_raw(size, size, render(size)).unwrap();
            for (x, y) in [
                (0, 0),
                (size / 2, 0),
                (size - 1, 0),
                (0, size - 1),
                (size - 1, size - 1),
            ] {
                assert!(icon.get_pixel(x, y)[3] < 30);
            }
            assert!(icon.get_pixel(size / 2, size / 2)[3] > 235);
        }
    }
}
