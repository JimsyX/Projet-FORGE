//! Ce qui change sous Windows (WebView2).

use std::path::PathBuf;

use tao::{
    event_loop::EventLoopProxy,
    platform::windows::IconExtWindows,
    window::{Icon, Window},
};
use webview2_com::ContainsFullScreenElementChangedEventHandler;
use windows::{
    core::{w, BOOL, HSTRING, PCWSTR},
    Win32::{
        Foundation::HWND,
        System::LibraryLoader::{FindResourceW, LoadResource, LockResource, SizeofResource},
        UI::{
            Shell::ShellExecuteW,
            WindowsAndMessaging::{
                MessageBoxW, IDYES, MB_ICONINFORMATION, MB_ICONWARNING, MB_YESNO, MESSAGEBOX_STYLE,
                SW_SHOWNORMAL,
            },
        },
    },
};
use wry::{WebContext, WebView, WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows};

use crate::{
    pack::{Game, PackError},
    Ask,
};

/// Les ressources que Forge ajoute à l'exécutable : le jeu, et l'icône que montre Windows.
const RAW_DATA: PCWSTR = PCWSTR(10 as *const u16);
const GAME_RESOURCE: u16 = 1;
const ICON_RESOURCE: u16 = 1;

pub fn pack() -> Result<Vec<u8>, PackError> {
    // Une ressource vit aussi longtemps que le programme : elle est lue sans la libérer.
    unsafe {
        let found = FindResourceW(None, PCWSTR(GAME_RESOURCE as usize as *const u16), RAW_DATA);
        if found.is_invalid() {
            return Err(PackError::Empty);
        }
        let size = SizeofResource(None, found) as usize;
        let start = LoadResource(None, found)
            .map(|r| LockResource(r))
            .map_err(|_| PackError::Damaged)?;
        if start.is_null() || size == 0 {
            return Err(PackError::Damaged);
        }
        Ok(std::slice::from_raw_parts(start.cast::<u8>(), size).to_vec())
    }
}

fn ask(title: &str, text: &str, style: MESSAGEBOX_STYLE) -> bool {
    unsafe {
        MessageBoxW(
            None::<HWND>,
            &HSTRING::from(text),
            &HSTRING::from(title),
            style,
        ) == IDYES
    }
}

pub fn tell(title: &str, text: &str) {
    ask(title, text, MB_ICONINFORMATION);
}

/// Le plus souvent, il manque « WebView2 », le navigateur que Windows prête aux applications.
pub fn cannot_open(problem: &str) {
    if wry::webview_version().is_ok() {
        ask("Le jeu ne peut pas s’ouvrir", problem, MB_ICONWARNING);
        return;
    }
    let text = "Ce jeu a besoin de « WebView2 », un composant gratuit de Microsoft (déjà présent dans Windows 11).\n\nOuvrir la page de Microsoft pour l’installer ? Relance ensuite le jeu.";
    if ask(
        "Il manque un composant de Windows",
        text,
        MB_ICONWARNING | MB_YESNO,
    ) {
        unsafe {
            ShellExecuteW(
                None,
                w!("open"),
                w!("https://developer.microsoft.com/microsoft-edge/webview2/"),
                None,
                None,
                SW_SHOWNORMAL,
            )
        };
    }
}

pub fn icon(_game: &Game) -> Option<Icon> {
    Icon::from_resource(ICON_RESOURCE, None).ok()
}

/// `%LOCALAPPDATA%\Jeux Forge`. (Sans dossier choisi, WebView2 écrirait à côté du jeu.)
pub fn data_folder() -> Option<PathBuf> {
    let local = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())?;
    Some(local.join("Jeux Forge"))
}

pub fn prepare(_context: &mut WebContext) {}

pub fn build(
    builder: WebViewBuilder,
    window: &Window,
    ask: EventLoopProxy<Ask>,
) -> Result<WebView, Box<dyn std::error::Error>> {
    let view = builder
        // Une adresse « https » : WebGPU n'est donné qu'aux pages sûres.
        .with_https_scheme(true)
        .with_browser_accelerator_keys(false)
        .with_default_context_menus(false)
        .build(window)?;
    // WebView2 dit que la page veut tout l'écran ; c'est à la fenêtre de le prendre.
    let follow = ContainsFullScreenElementChangedEventHandler::create(Box::new(move |page, _| {
        if let Some(page) = page {
            let mut on = BOOL::default();
            unsafe { page.ContainsFullScreenElement(&mut on)? };
            let _ = ask.send_event(Ask::Fullscreen(on.as_bool()));
        }
        Ok(())
    }));
    unsafe {
        view.controller()
            .CoreWebView2()?
            .add_ContainsFullScreenElementChanged(&follow, &mut 0)?
    };
    Ok(view)
}
