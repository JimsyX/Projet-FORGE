//! Téléchargement du code de Forge (phase 12b, voir docs/DOGFOODING.md).
//!
//! La page n'a aucun accès à Internet (CSP fermée). Ce module lui ouvre une seule porte, qui ne
//! mène qu'au dépôt public de Forge, en lecture :
//! - seulement après une autorisation « net.download » de Forge Control (fenêtre du système),
//!   consommée ici par le backend, qui ouvre une fenêtre de 10 minutes ;
//! - seulement trois formes d'adresse : le commit d'une branche, l'arbre complet d'un commit
//!   précis, et un fichier à un commit précis ;
//! - seulement GET, sans jeton, réponse limitée (celle du client HTTP de l'IA, 2 Mo).
//!
//! Le contenu reçu est ensuite vérifié par la page avec les empreintes Git de l'arbre.

use regex::Regex;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use crate::ai::{Http, NOT_TEXT};
use crate::control::{Actor, Control, Refusal};

/// Le dépôt public de Forge.
pub const REPO: &str = "JimsyX/Projet-FORGE";
/// Durée de la fenêtre ouverte par une autorisation.
pub const WINDOW: Duration = Duration::from_secs(10 * 60);

/// Ce que la page reçoit. `binary` : le fichier n'est pas du texte ; elle l'ignore, et le dit.
#[derive(Debug, serde::Serialize)]
pub struct SourceReply {
    pub status: u16,
    pub text: String,
    pub binary: bool,
}

/// Vérifie qu'une adresse est l'une des trois formes permises, sur le dépôt de Forge.
pub fn allowed_url(url: &str) -> Result<(), String> {
    static API: OnceLock<Regex> = OnceLock::new();
    static RAW: OnceLock<Regex> = OnceLock::new();
    if url.len() > 2048 {
        return Err("adresse trop longue".into());
    }
    let api = API.get_or_init(|| {
        Regex::new(&format!(
            r"^https://api\.github\.com/repos/{}/(commits/[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*|git/trees/[0-9a-f]{{40}}\?recursive=1)$",
            regex::escape(REPO)
        ))
        .expect("expression valide")
    });
    // Un fichier : commit précis (40 caractères), puis des segments sans « . » ni « .. » seuls.
    let raw = RAW.get_or_init(|| {
        Regex::new(&format!(
            r"^https://raw\.githubusercontent\.com/{}/[0-9a-f]{{40}}(/[A-Za-z0-9_~+%-][A-Za-z0-9._~+%-]*)+$",
            regex::escape(REPO)
        ))
        .expect("expression valide")
    });
    let lower = url.to_ascii_lowercase();
    // Points, barres et caractères nuls encodés : refusés (ils permettraient de sortir du dépôt).
    if ["%2e", "%2f", "%5c", "%00"]
        .iter()
        .any(|e| lower.contains(e))
    {
        return Err("caractère encodé interdit dans l'adresse".into());
    }
    if api.is_match(url) || raw.is_match(url) {
        Ok(())
    } else {
        Err("adresse hors du dépôt de Forge ou de forme non permise".into())
    }
}

/// Fenêtre de téléchargement ouverte par une autorisation de Forge Control.
#[derive(Default)]
pub struct Downloads {
    until: Mutex<Option<Instant>>,
}

impl Downloads {
    /// Consomme l'autorisation « net.download » et ouvre la fenêtre.
    pub fn open(&self, control: &Control, actor: &Actor, token: &str) -> Result<(), Refusal> {
        control.consume_kind(actor, token, "net.download")?;
        self.open_until(Instant::now() + WINDOW)
    }

    fn open_until(&self, until: Instant) -> Result<(), Refusal> {
        *self
            .until
            .lock()
            .map_err(|_| Refusal::Internal("téléchargement indisponible".into()))? = Some(until);
        Ok(())
    }

    /// Ferme la fenêtre (fin de l'import).
    pub fn close(&self) {
        if let Ok(mut u) = self.until.lock() {
            *u = None;
        }
    }

    fn is_open(&self, now: Instant) -> bool {
        matches!(self.until.lock().ok().and_then(|u| *u), Some(t) if now < t)
    }

    /// Télécharge une adresse permise, pendant la fenêtre seulement.
    pub fn get(&self, http: &dyn Http, url: &str) -> Result<SourceReply, Refusal> {
        self.get_at(http, url, Instant::now())
    }

    fn get_at(&self, http: &dyn Http, url: &str, now: Instant) -> Result<SourceReply, Refusal> {
        if !self.is_open(now) {
            return Err(Refusal::Expired(
                "téléchargement non autorisé : demande d'abord l'accord (Forge Control)".into(),
            ));
        }
        allowed_url(url).map_err(Refusal::Invalid)?;
        match http.send("GET", url, None, None) {
            Ok(reply) => Ok(SourceReply {
                status: reply.status,
                text: reply.text,
                binary: false,
            }),
            // Un modèle 3D ou une image rangés parmi les sources n'arrêtent pas la copie des autres fichiers.
            Err(e) if e == NOT_TEXT => Ok(SourceReply {
                status: 200,
                text: String::new(),
                binary: true,
            }),
            Err(e) => Err(Refusal::Internal(e)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::HttpReply;
    use std::sync::atomic::{AtomicUsize, Ordering};

    const SHA: &str = "0123456789abcdef0123456789abcdef01234567";

    struct CountingHttp(AtomicUsize);
    impl Http for CountingHttp {
        fn send(
            &self,
            method: &str,
            url: &str,
            body: Option<&str>,
            bearer: Option<&str>,
        ) -> Result<HttpReply, String> {
            assert_eq!(method, "GET");
            assert!(body.is_none() && bearer.is_none(), "ni corps ni jeton");
            self.0.fetch_add(1, Ordering::SeqCst);
            Ok(HttpReply {
                status: 200,
                text: format!("ok {url}"),
            })
        }
    }

    /// Un serveur qui rend toujours la même erreur.
    struct Failing(&'static str);
    impl Http for Failing {
        fn send(
            &self,
            _: &str,
            _: &str,
            _: Option<&str>,
            _: Option<&str>,
        ) -> Result<HttpReply, String> {
            Err(self.0.to_string())
        }
    }

    #[test]
    fn un_fichier_binaire_est_dit_et_une_vraie_panne_reste_une_erreur() {
        let d = Downloads::default();
        let now = Instant::now();
        d.open_until(now + WINDOW).unwrap();
        let url = format!("https://raw.githubusercontent.com/{REPO}/{SHA}/engine/mannequin.glb");
        let reply = d.get_at(&Failing(NOT_TEXT), &url, now).unwrap();
        assert!(reply.binary && reply.text.is_empty());
        assert!(matches!(
            d.get_at(&Failing("réseau coupé"), &url, now),
            Err(Refusal::Internal(_))
        ));
    }

    #[test]
    fn adresses_permises() {
        for url in [
            format!("https://api.github.com/repos/{REPO}/commits/main"),
            format!("https://api.github.com/repos/{REPO}/commits/forge/lab-1"),
            format!("https://api.github.com/repos/{REPO}/git/trees/{SHA}?recursive=1"),
            format!("https://raw.githubusercontent.com/{REPO}/{SHA}/apps/forge-web/src/views/Projects.tsx"),
            format!("https://raw.githubusercontent.com/{REPO}/{SHA}/docs/ROADMAP.md"),
            format!("https://raw.githubusercontent.com/{REPO}/{SHA}/studio/code/src/a%20b.ts"),
        ] {
            assert_eq!(allowed_url(&url), Ok(()), "{url}");
        }
    }

    #[test]
    fn adresses_refusees() {
        for url in [
            "https://example.com/".to_string(),
            format!("http://api.github.com/repos/{REPO}/commits/main"),
            "https://api.github.com/repos/autre/depot/commits/main".to_string(),
            format!("https://api.github.com/repos/{REPO}-x/commits/main"),
            format!("https://api.github.com/repos/{REPO}/pulls"),
            format!("https://api.github.com/repos/{REPO}/git/trees/main?recursive=1"),
            format!("https://api.github.com/repos/{REPO}/commits/main?x=1"),
            format!("https://raw.githubusercontent.com/{REPO}/main/README.md"),
            format!("https://raw.githubusercontent.com/{REPO}/{SHA}/../../autre/depot/x"),
            format!("https://raw.githubusercontent.com/{REPO}/{SHA}/a/./b"),
            format!("https://raw.githubusercontent.com/{REPO}/{SHA}/%2e%2e/x"),
            format!("https://raw.githubusercontent.com/{REPO}/{SHA}/a%2Fb"),
            format!("https://raw.githubusercontent.com/{REPO}/{SHA}/a b"),
            format!("https://raw.githubusercontent.com/{REPO}/{SHA}/x#frag"),
            format!("https://raw.githubusercontent.com/{REPO}/{SHA}@evil.com/x"),
            format!("https://raw.githubusercontent.com/{REPO}/{SHA}"),
            format!("https://raw.githubusercontent.com.evil.com/{REPO}/{SHA}/x"),
        ] {
            assert!(allowed_url(&url).is_err(), "{url} devrait être refusée");
        }
    }

    #[test]
    fn rien_sans_fenetre_ouverte_puis_fenetre_limitee() {
        let http = CountingHttp(AtomicUsize::new(0));
        let d = Downloads::default();
        let url = format!("https://api.github.com/repos/{REPO}/commits/main");
        assert!(matches!(d.get(&http, &url), Err(Refusal::Expired(_))));
        let t0 = Instant::now();
        d.open_until(t0 + WINDOW).unwrap();
        assert_eq!(d.get_at(&http, &url, t0).unwrap().status, 200);
        assert!(matches!(
            d.get_at(&http, "https://example.com/", t0),
            Err(Refusal::Invalid(_))
        ));
        assert!(matches!(
            d.get_at(&http, &url, t0 + WINDOW),
            Err(Refusal::Expired(_))
        ));
        d.close();
        assert!(matches!(
            d.get_at(&http, &url, t0),
            Err(Refusal::Expired(_))
        ));
        assert_eq!(
            http.0.load(Ordering::SeqCst),
            1,
            "une seule requête réellement envoyée"
        );
    }
}
