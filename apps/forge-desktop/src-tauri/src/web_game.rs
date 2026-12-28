//! Jeux web (15-1e) : le code d'un jeu venu d'ailleurs s'ouvre dans une fenêtre à part.
//!
//! En clair : Tauri offre son pont (les commandes de Forge) à la fenêtre de Forge, et sous Windows et
//! Android à tous les cadres qu'elle contient. Le jeu n'y entre donc jamais. Sa fenêtre à lui :
//!
//! - n'a droit à **aucune commande** : `capabilities/main.json` ne connaît que la fenêtre « main » ;
//! - ne reçoit que **deux pages** : la sienne (`jeu.html`) et la boîte fermée où tourne le jeu
//!   (`boite.html`) ; ni celles de Forge, ni une autre adresse ;
//! - prend le jeu et range sa progression dans l'armoire de l'appareil (IndexedDB), sans passer par ici.
//!
//! Sur Android, c'est un écran séparé, avec un simple navigateur sans pont du tout (`GameActivity.kt`).

use crate::{control::Refusal, CmdResult};
use tauri::{plugin::TauriPlugin, AppHandle, Runtime};

/// Le nom de sa fenêtre. Aucune capacité ne doit jamais le citer (vérifié plus bas).
pub const LABEL: &str = "jeu-web";

/// Les pages que cette fenêtre peut ouvrir, et qui a le droit de les montrer dans un cadre.
const PAGES: [(&str, &str); 2] = [
    ("/jeu.html", "frame-ancestors 'none'"),
    ("/boite.html", "frame-ancestors 'self'"),
];

/// Chaque page porte sa règle de sécurité : sans elle, elle n'est pas donnée.
#[cfg(not(target_os = "ios"))]
fn is_locked(page: &[u8]) -> bool {
    const RULE: &[u8] = b"http-equiv=\"Content-Security-Policy\"";
    page.windows(RULE.len()).any(|part| part == RULE)
}

/// La règle de cette page, si la fenêtre du jeu a le droit de l'ouvrir.
pub fn page_rule(path: &str) -> Option<&'static str> {
    PAGES
        .iter()
        .find(|(p, _)| *p == path)
        .map(|(_, rule)| *rule)
}

/// Le numéro du projet part dans une adresse : rien d'autre que des lettres, des chiffres, « - » et « _ ».
pub fn check_project(id: &str) -> Result<(), Refusal> {
    let ok = !id.is_empty()
        && id.len() <= 100
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    ok.then_some(())
        .ok_or_else(|| Refusal::Invalid("numéro de projet non valable".into()))
}

/// Le nom du jeu, pour le titre de sa fenêtre.
pub fn window_title(name: &str) -> String {
    let clean: String = name
        .chars()
        .filter(|c| !c.is_control())
        .take(80)
        .collect::<String>()
        .trim()
        .into();
    if clean.is_empty() {
        "Jeu".into()
    } else {
        clean
    }
}

/// Gèle `Object.prototype` partout, sauf dans la fenêtre d'un jeu (ADR-028, ADR-146).
///
/// C'est le réglage `freezePrototype` de Tauri, qui, lui, vaut pour toutes les fenêtres : sous Windows, il
/// atteindrait aussi la boîte, et beaucoup de jeux ne démarreraient plus (`x.toString = …` y est interdit).
pub fn frozen_prototype<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("forge-prototype")
        .js_init_script(format!(
            "if (window.__TAURI_INTERNALS__?.metadata?.currentWindow?.label !== '{LABEL}') Object.freeze(Object.prototype);"
        ))
        .build()
}

#[cfg(desktop)]
mod window {
    use super::*;
    use crate::internal;
    use std::{
        borrow::Cow,
        sync::atomic::{AtomicBool, Ordering},
        sync::Arc,
        time::Duration,
    };
    use tauri::{
        http::{header, HeaderValue, Response, StatusCode},
        webview::NewWindowResponse,
        Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
    };

    /// Le temps laissé au jeu pour garder sa partie quand on ferme sa fenêtre.
    const LEAVE: Duration = Duration::from_millis(800);

    /// Une des deux pages du jeu : sa règle à elle remplace celle de Forge. `false` pour toute autre page.
    fn give_page(path: &str, response: &mut Response<Cow<'static, [u8]>>) -> bool {
        let Some(rule) = page_rule(path).filter(|_| is_locked(response.body())) else {
            return false;
        };
        response.headers_mut().insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static(rule),
        );
        true
    }

    /// La fenêtre de Forge, sous Linux.
    ///
    /// WebKitGTK n'a qu'un guichet pour toutes les fenêtres d'une application : c'est celui de la première,
    /// donc de celle-ci, qui donne aussi les deux pages du jeu. La fenêtre du jeu ne va quand même nulle part
    /// ailleurs : `on_navigation` y vaut pour tous les cadres, et ses pages ne laissent rien charger d'autre.
    #[cfg(target_os = "linux")]
    pub fn open_forge(app: &tauri::App) -> tauri::Result<WebviewWindow> {
        let config = app.config().app.windows[0].clone();
        WebviewWindowBuilder::from_config(app, &config)?
            .on_web_resource_request(|request, response| {
                give_page(request.uri().path(), response);
            })
            .build()
    }

    /// Écrit la réponse dans l'armoire que la fenêtre de Forge peut lire (même adresse).
    const TRY_BRIDGE: &str = "if (window === top) window.__TAURI_INTERNALS__.invoke('storage_keys', { prefix: '' }).then(() => 'ouvert', (e) => 'fermé : ' + e).then((text) => localStorage.setItem('essai-pont', text))";

    /// Ferme la fenêtre du jeu : cachée tout de suite, détruite quand la partie est gardée.
    fn leave(window: WebviewWindow) {
        let _ = window.hide();
        let _ = window.eval("window.ecoFermer && window.ecoFermer()");
        std::thread::spawn(move || {
            std::thread::sleep(LEAVE);
            let _ = window.destroy();
        });
    }

    pub fn open(app: &AppHandle, project: &str, name: &str) -> CmdResult<()> {
        let query = format!("projet={project}");
        if let Some(window) = app.get_webview_window(LABEL) {
            let same = window.url().is_ok_and(|u| u.query() == Some(&query));
            if same && window.is_visible().unwrap_or(false) {
                let _ = window.unminimize();
                return window.set_focus().map_err(internal);
            }
            // Un autre jeu, ou le même en train de se fermer : sa partie d'abord.
            leave(window);
            let mut waited = Duration::ZERO;
            while app.get_webview_window(LABEL).is_some() {
                if waited > LEAVE * 4 {
                    return Err(Refusal::Internal(
                        "l’autre jeu ne se ferme pas : ferme sa fenêtre, puis recommence".into(),
                    ));
                }
                std::thread::sleep(Duration::from_millis(50));
                waited += Duration::from_millis(50);
            }
        }

        let home = app
            .get_webview_window("main")
            .and_then(|w| w.url().ok())
            .ok_or_else(|| Refusal::Internal("fenêtre de Forge introuvable".into()))?;
        let builder = WebviewWindowBuilder::new(
            app,
            LABEL,
            WebviewUrl::App(format!("jeu.html?{query}").into()),
        )
        .title(window_title(name))
        .inner_size(1280.0, 760.0)
        .min_inner_size(320.0, 320.0)
        .background_color(tauri::window::Color(0, 0, 0, 255))
        // Ses deux pages portent leur propre règle, plus stricte que celle de Forge ; le reste est refusé.
        .on_web_resource_request(|request, response| {
            if !give_page(request.uri().path(), response) {
                response.headers_mut().clear();
                *response.status_mut() = StatusCode::FORBIDDEN;
                *response.body_mut() = Cow::Borrowed(&[]);
            }
        })
        .on_navigation(move |url| {
            url.as_str() == "about:blank"
                || (url.scheme() == home.scheme()
                    && url.host() == home.host()
                    && url.port() == home.port()
                    && page_rule(url.path()).is_some())
        })
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false);
        // Le test de fumée demande une commande de Forge depuis cette fenêtre : elle doit être refusée.
        let builder = if std::env::var_os("FORGE_SMOKE").is_some() {
            builder.initialization_script(TRY_BRIDGE)
        } else {
            builder
        };
        let window = builder.build().map_err(internal)?;

        let closing = Arc::new(AtomicBool::new(false));
        let game = window.clone();
        window.on_window_event(move |event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                if !closing.swap(true, Ordering::SeqCst) {
                    leave(game.clone());
                }
            }
        });
        Ok(())
    }
}

#[cfg(desktop)]
pub use window::open;
#[cfg(target_os = "linux")]
pub use window::open_forge;

#[cfg(target_os = "android")]
mod screen {
    use super::*;
    use crate::internal;
    use serde::Serialize;
    use tauri::{
        plugin::{Builder, PluginHandle},
        Manager, Wry,
    };

    /// L'écran du jeu (`GamePlugin.kt`, `GameActivity.kt`).
    struct Screen(PluginHandle<Wry>);

    /// Greffon interne, sans permission : la page web ne peut pas l'appeler, seul le backend le fait.
    pub fn plugin() -> TauriPlugin<Wry> {
        Builder::new("forge-jeu-web")
            .setup(|app, api| {
                let handle = api.register_android_plugin("app.ecosysteme.forge", "GamePlugin")?;
                app.manage(Screen(handle));
                Ok(())
            })
            .build()
    }

    #[derive(Serialize)]
    struct Page {
        path: &'static str,
        rule: &'static str,
        text: String,
    }

    #[derive(Serialize)]
    struct Opening<'a> {
        /// L'adresse de Forge sur cet appareil : la même, pour la même armoire.
        origin: String,
        project: &'a str,
        name: String,
        pages: Vec<Page>,
    }

    pub fn open(app: &AppHandle, project: &str, name: &str) -> CmdResult<()> {
        let home = app
            .get_webview_window("main")
            .and_then(|w| w.url().ok())
            .ok_or_else(|| Refusal::Internal("page de Forge introuvable".into()))?;
        let assets = app.asset_resolver();
        let pages = PAGES
            .iter()
            .map(|(path, rule)| {
                let asset = assets
                    .get((*path).into())
                    .filter(|a| is_locked(&a.bytes))
                    .ok_or_else(|| Refusal::Internal(format!("page absente : {path}")))?;
                Ok(Page {
                    path,
                    rule,
                    text: String::from_utf8(asset.bytes).map_err(internal)?,
                })
            })
            .collect::<CmdResult<Vec<_>>>()?;
        let opening = Opening {
            origin: format!(
                "{}://{}",
                home.scheme(),
                home.host_str().unwrap_or("tauri.localhost")
            ),
            project,
            name: window_title(name),
            pages,
        };
        app.state::<Screen>()
            .0
            .run_mobile_plugin::<()>("open", opening)
            .map_err(internal)
    }

    #[derive(Serialize)]
    struct Parcel<'a> {
        app: &'a str,
        path: String,
    }

    #[derive(serde::Deserialize)]
    struct Answer {
        state: crate::game_update::Sent,
    }

    /// Remet ce `.zip` à un jeu installé, et attend sa réponse (16-2).
    pub fn send(
        app: &AppHandle,
        id: &str,
        zip: &std::path::Path,
    ) -> CmdResult<crate::game_update::Sent> {
        let parcel = Parcel {
            app: id,
            path: zip.to_string_lossy().into_owned(),
        };
        app.state::<Screen>()
            .0
            .run_mobile_plugin::<Answer>("send", parcel)
            .map(|answer| answer.state)
            .map_err(internal)
    }
}

#[cfg(target_os = "android")]
pub use screen::{open, plugin, send};

#[cfg(target_os = "ios")]
pub fn open(_app: &AppHandle, _project: &str, _name: &str) -> CmdResult<()> {
    Err(Refusal::Invalid(
        "les jeux web ne s’ouvrent pas encore dans Forge sur iPhone et iPad".into(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deux_pages_et_rien_d_autre() {
        assert!(page_rule("/jeu.html").is_some());
        assert!(page_rule("/boite.html").is_some());
        for other in [
            "/",
            "/index.html",
            "/assets/index.js",
            "/JEU.html",
            "/x/jeu.html",
            "/jeu.html/",
            "//boite.html",
            "",
        ] {
            assert!(page_rule(other).is_none(), "{other}");
        }
        // Personne ne met la page du jeu dans un cadre ; la boîte, seulement elle.
        assert_eq!(page_rule("/jeu.html"), Some("frame-ancestors 'none'"));
    }

    #[test]
    fn numero_de_projet_et_titre() {
        for ok in ["prj_m1abc-2", "a", "A9"] {
            assert!(check_project(ok).is_ok(), "{ok}");
        }
        for bad in [
            "",
            "a b",
            "a&b=c",
            "../x",
            "é",
            "a#b",
            "a?b",
            &"x".repeat(101),
        ] {
            assert!(check_project(bad).is_err(), "{bad}");
        }
        assert_eq!(window_title("  Bastion\nZéro \u{7}"), "BastionZéro");
        assert_eq!(window_title(" \n"), "Jeu");
        assert_eq!(window_title(&"é".repeat(200)).chars().count(), 80);
    }

    /// La fenêtre d'un jeu n'a aucun droit : une capacité qui la citerait, ou qui citerait toutes les
    /// fenêtres, lui ouvrirait les commandes de Forge.
    #[test]
    fn aucune_capacite_pour_la_fenetre_d_un_jeu() {
        let folder = concat!(env!("CARGO_MANIFEST_DIR"), "/capabilities");
        let mut seen = 0;
        for file in std::fs::read_dir(folder).unwrap() {
            let text = std::fs::read_to_string(file.unwrap().path()).unwrap();
            let capability: serde_json::Value = serde_json::from_str(&text).unwrap();
            assert_eq!(capability["windows"], serde_json::json!(["main"]));
            assert!(capability.get("webviews").is_none());
            assert!(capability.get("remote").is_none());
            seen += 1;
        }
        assert_eq!(seen, 1);
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        // Des capacités écrites dans la configuration échapperaient à cette vérification.
        assert!(config["app"]["security"].get("capabilities").is_none());
    }
}
