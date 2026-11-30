use ::windows::core::PCWSTR;
use ::windows::Win32::Foundation::SIZE;
use ::windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
use ::windows::Win32::UI::Shell::{
    IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_ICONONLY,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{codecs::png::PngEncoder, ImageEncoder};
use std::{ffi::OsStr, mem, os::windows::ffi::OsStrExt, path::Path, ptr};
use windows_sys::Win32::Foundation::HWND;
use windows_sys::Win32::Graphics::Gdi::{
    CreateCompatibleDC, DeleteDC, DeleteObject, GetDIBits, GetObjectW, BITMAP, BITMAPINFO,
    BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP,
};
use windows_sys::Win32::UI::Controls::Dialogs::{
    CommDlgExtendedError, GetOpenFileNameW, OFN_FILEMUSTEXIST, OFN_HIDEREADONLY,
    OFN_NOCHANGEDIR, OFN_NODEREFERENCELINKS, OFN_PATHMUSTEXIST, OPENFILENAMEW,
};
use windows_sys::Win32::UI::Shell::ShellExecuteW;
use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

fn wide(path: &OsStr) -> Vec<u16> {
    path.encode_wide().chain(std::iter::once(0)).collect()
}

fn is_application(path: &Path) -> bool {
    path.is_absolute() && path.is_file()
        && path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("exe") || ext.eq_ignore_ascii_case("lnk"))
}

pub(super) fn choose_app(owner: isize, title: &str) -> Result<Option<String>, String> {
    let title = wide(OsStr::new(title));
    let filter = wide(OsStr::new("*.exe;*.lnk\0*.exe;*.lnk\0"));
    let start_menu = std::env::var_os("ProgramData").map(|root| {
        let folder = Path::new(&root).join(r"Microsoft\Windows\Start Menu\Programs");
        wide(folder.as_os_str())
    });
    let mut path = vec![0u16; 32768];
    let mut dialog: OPENFILENAMEW = unsafe { mem::zeroed() };
    dialog.lStructSize = mem::size_of::<OPENFILENAMEW>() as u32;
    dialog.hwndOwner = owner as HWND;
    dialog.lpstrTitle = title.as_ptr();
    dialog.lpstrFilter = filter.as_ptr();
    dialog.nFilterIndex = 1;
    dialog.lpstrInitialDir = start_menu.as_ref().map_or(ptr::null(), |folder| folder.as_ptr());
    dialog.lpstrFile = path.as_mut_ptr();
    dialog.nMaxFile = path.len() as u32;
    dialog.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR
        | OFN_NODEREFERENCELINKS | OFN_HIDEREADONLY;
    if unsafe { GetOpenFileNameW(&mut dialog) } == 0 {
        let error = unsafe { CommDlgExtendedError() };
        return if error == 0 { Ok(None) } else { Err(format!("Application picker failed ({error:#x})")) };
    }

    let end = path.iter().position(|&c| c == 0).ok_or("Invalid application path")?;
    let path = String::from_utf16(&path[..end]).map_err(|err| err.to_string())?;
    if !is_application(Path::new(&path)) {
        return Err("Select a Windows executable or application shortcut".into());
    }
    Ok(Some(path))
}

fn with_com<T>(action: impl FnOnce() -> T) -> Result<T, String> {
    unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }.ok().map_err(|err| err.to_string())?;
    let result = action();
    unsafe { CoUninitialize() };
    Ok(result)
}

pub(super) fn open_app(path: &str) -> Result<(), String> {
    let path = Path::new(path);
    if !is_application(path) {
        return Err("Application is no longer available".into());
    }
    let directory = path.parent().filter(|_| path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("exe")))
        .map(|dir| wide(dir.as_os_str()));
    let path = wide(path.as_os_str());
    let result = with_com(|| unsafe {
        ShellExecuteW(ptr::null_mut(), ptr::null(), path.as_ptr(), ptr::null(),
            directory.as_ref().map_or(ptr::null(), |dir| dir.as_ptr()), SW_SHOWNORMAL) as isize
    })?;
    if result > 32 { Ok(()) } else { Err(format!("Application launch failed ({result})")) }
}

pub(super) fn application_icon(path: &str) -> Option<String> {
    let path = Path::new(path);
    if !is_application(path) {
        return None;
    }
    let path = wide(path.as_os_str());
    let (pixels, width, height) = with_com(|| unsafe {
        let factory: IShellItemImageFactory = SHCreateItemFromParsingName(PCWSTR(path.as_ptr()), None).ok()?;
        let bitmap = factory.GetImage(SIZE { cx: 128, cy: 128 }, SIIGBF_ICONONLY).ok()?;
        let bitmap = bitmap.0 as HBITMAP;
        let pixels = read_icon_bitmap(bitmap);
        DeleteObject(bitmap);
        pixels
    }).ok()??;
    let mut png = Vec::new();
    PngEncoder::new(&mut png).write_image(&pixels, width, height, image::ExtendedColorType::Rgba8).ok()?;
    Some(STANDARD.encode(png))
}

unsafe fn read_icon_bitmap(bitmap: HBITMAP) -> Option<(Vec<u8>, u32, u32)> {
    let mut properties: BITMAP = mem::zeroed();
    if GetObjectW(bitmap, mem::size_of::<BITMAP>() as i32, (&mut properties as *mut BITMAP).cast()) == 0 {
        return None;
    }
    let (width, height) = (properties.bmWidth, properties.bmHeight);
    if !(1..=1024).contains(&width) || !(1..=1024).contains(&height) {
        return None;
    }
    let mut info: BITMAPINFO = mem::zeroed();
    info.bmiHeader.biSize = mem::size_of::<BITMAPINFOHEADER>() as u32;
    info.bmiHeader.biWidth = width;
    info.bmiHeader.biHeight = -height;
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    info.bmiHeader.biCompression = BI_RGB;
    let mut pixels = vec![0u8; (width * height * 4) as usize];
    let dc = CreateCompatibleDC(ptr::null_mut());
    if dc.is_null() {
        return None;
    }
    let rows = GetDIBits(dc, bitmap, 0, height as u32, pixels.as_mut_ptr().cast(), &mut info, DIB_RGB_COLORS);
    DeleteDC(dc);
    if rows != height {
        return None;
    }
    // Shell images use premultiplied BGRA, while the PNG expects straight RGBA.
    let has_alpha = properties.bmBitsPixel == 32 && pixels.chunks_exact(4).any(|pixel| pixel[3] != 0);
    for pixel in pixels.chunks_exact_mut(4) {
        pixel.swap(0, 2);
        if !has_alpha {
            pixel[3] = 255;
        } else if (1..255).contains(&pixel[3]) {
            let alpha = u16::from(pixel[3]);
            for channel in &mut pixel[..3] {
                *channel = ((u16::from(*channel) * 255 + alpha / 2) / alpha).min(255) as u8;
            }
        }
    }
    Some((pixels, width as u32, height as u32))
}
