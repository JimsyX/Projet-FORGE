//! « Mettre à jour le jeu » (16-2, ADR-169) : prendre la dernière version construite d'un jeu web, et l'envoyer au jeu
//! installé sur ce téléphone.
//!
//! La page n'a pas accès à Internet. Ce module ne lui ouvre qu'une porte, en lecture :
//! - la fiche du jeu (`jeu.json`) nomme un dépôt GitHub, une publication et un fichier ; toi seul acceptes d'y aller
//!   (« net.download », pour ce dépôt-là, une fois) ;
//! - le fichier n'est donné que si sa taille et son empreinte sont celles que GitHub annonce ;
//! - pour un dépôt privé, la clé de lecture reste dans le coffre-fort : elle ne part que vers api.github.com, et
//!   aucune commande ne la renvoie.
//!
//! L'envoi au jeu installé est une remise de fichier d'Android : le jeu demande lui-même s'il accepte.

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::sync::{Mutex, OnceLock};

use crate::ai::Http;
use crate::control::{Actor, Control, Refusal};
use crate::secrets::Vault;

/// La clé de lecture des jeux rangés dans un dépôt privé.
pub const TOKEN_REF: &str = "secret://forge/jeux/github";
const API: &str = "https://api.github.com";
/// Comme `WEB_APP_LIMITS` (`@eco/web-app`).
pub const MAX_BYTES: u64 = 150 * 1024 * 1024;

/// Où sont les versions construites du jeu.
#[derive(Debug, Clone, Deserialize)]
pub struct Source {
    pub github: String,
    pub tag: String,
    pub file: String,
}

impl Source {
    fn check(&self) -> Result<(), Refusal> {
        static REPO: OnceLock<Regex> = OnceLock::new();
        static NAME: OnceLock<Regex> = OnceLock::new();
        let repo = REPO.get_or_init(|| {
            Regex::new(r"^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$")
                .expect("motif")
        });
        let name =
            NAME.get_or_init(|| Regex::new(r"^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$").expect("motif"));
        if repo.is_match(&self.github) && name.is_match(&self.tag) && name.is_match(&self.file) {
            Ok(())
        } else {
            Err(Refusal::Invalid(
                "l'adresse des mises à jour de ce jeu n'est pas valable".into(),
            ))
        }
    }

    /// Ce que montre la demande d'autorisation, et ce pour quoi elle vaut.
    fn target(&self) -> String {
        format!("github.com/{}", self.github)
    }
}

/// La dernière version, telle que GitHub l'annonce.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "lowercase")]
pub enum Latest {
    Found {
        /// Son empreinte (SHA-256).
        digest: String,
        bytes: u64,
    },
    /// GitHub ne montre pas ce dépôt : il est privé, et la clé manque ou ne va pas.
    Closed { key: bool },
}

struct Asset {
    url: String,
    digest: String,
    bytes: u64,
}

/// La version que l'on vient de regarder : la seule que l'on peut prendre ensuite.
#[derive(Default)]
pub struct Updates {
    asset: Mutex<Option<Asset>>,
}

impl Updates {
    pub fn look(
        &self,
        control: &Control,
        vault: &dyn Vault,
        http: &dyn Http,
        actor: &Actor,
        token: &str,
        source: &Source,
    ) -> Result<Latest, Refusal> {
        source.check()?;
        control.consume(actor, token, "net.download", &source.target())?;
        let key = vault.read(TOKEN_REF).map_err(Refusal::Internal)?;
        let url = format!("{API}/repos/{}/releases/tags/{}", source.github, source.tag);
        let reply = http
            .send("GET", &url, None, key.as_deref())
            .map_err(offline)?;
        if matches!(reply.status, 401 | 403 | 404) {
            return Ok(Latest::Closed { key: key.is_some() });
        }
        if reply.status != 200 {
            return Err(Refusal::Internal(format!(
                "GitHub ne répond pas comme prévu ({})",
                reply.status
            )));
        }
        let release: Value = serde_json::from_str(&reply.text)
            .map_err(|_| Refusal::Internal("réponse de GitHub illisible".into()))?;
        let found = release["assets"]
            .as_array()
            .and_then(|all| all.iter().find(|a| a["name"] == source.file.as_str()))
            .ok_or_else(|| {
                Refusal::Invalid(format!(
                    "« {} » n'est pas dans la dernière version publiée",
                    source.file
                ))
            })?;
        let digest = found["digest"]
            .as_str()
            .and_then(|d| d.strip_prefix("sha256:"))
            .filter(|d| d.len() == 64 && d.bytes().all(|b| b.is_ascii_hexdigit()));
        let (Some(id), Some(bytes), Some(digest)) =
            (found["id"].as_u64(), found["size"].as_u64(), digest)
        else {
            return Err(Refusal::Internal(
                "GitHub n'annonce ni la taille ni l'empreinte du jeu".into(),
            ));
        };
        if bytes > MAX_BYTES {
            return Err(Refusal::Invalid("jeu trop lourd (150 Mo au plus)".into()));
        }
        let digest = digest.to_ascii_lowercase();
        *self.slot()? = Some(Asset {
            url: format!("{API}/repos/{}/releases/assets/{id}", source.github),
            digest: digest.clone(),
            bytes,
        });
        Ok(Latest::Found { digest, bytes })
    }

    /// Télécharge la version que l'on vient de regarder, une seule fois.
    pub fn get(&self, vault: &dyn Vault, http: &dyn Http) -> Result<Vec<u8>, Refusal> {
        let asset = self
            .slot()?
            .take()
            .ok_or_else(|| Refusal::Expired("regarde d'abord s'il y a une mise à jour".into()))?;
        let key = vault.read(TOKEN_REF).map_err(Refusal::Internal)?;
        let bytes = http
            .download(&asset.url, key.as_deref(), asset.bytes)
            .map_err(offline)?;
        let digest: String = Sha256::digest(&bytes)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        if bytes.len() as u64 != asset.bytes || digest != asset.digest {
            return Err(Refusal::Invalid(
                "le fichier reçu n'est pas celui que GitHub annonce : rien n'a changé".into(),
            ));
        }
        Ok(bytes)
    }

    fn slot(&self) -> Result<std::sync::MutexGuard<'_, Option<Asset>>, Refusal> {
        self.asset
            .lock()
            .map_err(|_| Refusal::Internal("mise à jour indisponible".into()))
    }
}

fn offline(e: String) -> Refusal {
    Refusal::Internal(format!("téléchargement impossible : {e}"))
}

/// Le nom d'une application Android (« com.studio.jeu »).
pub fn check_app(id: &str) -> Result<(), Refusal> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r"^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$").expect("motif")
    });
    (id.len() <= 200 && re.is_match(id))
        .then_some(())
        .ok_or_else(|| Refusal::Invalid("nom d'application non valable".into()))
}

/// Ce que le jeu installé a répondu.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Sent {
    /// Il a pris la mise à jour et se rouvre avec elle.
    Done,
    /// Tu as refusé dans le jeu, ou il n'a pas pu l'installer.
    Refused,
    /// Le jeu n'est pas installé, ou sa version ne sait pas encore recevoir.
    Absent,
}

#[cfg(target_os = "android")]
pub fn send(app: &tauri::AppHandle, id: &str, zip: &[u8]) -> Result<Sent, Refusal> {
    use crate::internal;
    use tauri::Manager;
    let folder = app
        .path()
        .app_cache_dir()
        .map_err(internal)?
        .join("jeu-envoye");
    std::fs::create_dir_all(&folder).map_err(internal)?;
    let file = folder.join("jeu.zip");
    std::fs::write(&file, zip).map_err(internal)?;
    let sent = crate::web_game::send(app, id, &file);
    let _ = std::fs::remove_file(&file);
    sent
}

#[cfg(not(target_os = "android"))]
pub fn send(_app: &tauri::AppHandle, _id: &str, _zip: &[u8]) -> Result<Sent, Refusal> {
    Err(Refusal::Invalid(
        "un jeu ne se met à jour ainsi que depuis Forge pour Android".into(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::HttpReply;
    use crate::control::{
        tests::{human, setup},
        Request,
    };
    use crate::secrets::MemoryVault;

    const ZIP: &[u8] = b"PK les fichiers du jeu";

    fn digest(bytes: &[u8]) -> String {
        Sha256::digest(bytes)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect()
    }

    /// GitHub simulé : un dépôt privé, ouvert avec la bonne clé.
    struct GitHub {
        zip: Vec<u8>,
        calls: Mutex<Vec<String>>,
    }
    impl GitHub {
        fn new(zip: &[u8]) -> Self {
            Self {
                zip: zip.into(),
                calls: Mutex::default(),
            }
        }
    }
    impl Http for GitHub {
        fn send(
            &self,
            method: &str,
            url: &str,
            body: Option<&str>,
            bearer: Option<&str>,
        ) -> Result<HttpReply, String> {
            assert_eq!((method, body), ("GET", None));
            self.calls.lock().unwrap().push(url.into());
            if bearer != Some("cle-de-lecture") {
                return Ok(HttpReply {
                    status: 404,
                    text: "{}".into(),
                });
            }
            Ok(HttpReply {
                status: 200,
                text: format!(
                    r#"{{"assets":[{{"id":1,"name":"Jeu.apk","size":9,"digest":"sha256:{0}"}},{{"id":7,"name":"jeu.zip","size":{1},"digest":"sha256:{2}"}}]}}"#,
                    digest(b"apk"),
                    ZIP.len(),
                    digest(ZIP)
                ),
            })
        }
        fn download(&self, url: &str, bearer: Option<&str>, max: u64) -> Result<Vec<u8>, String> {
            assert_eq!((bearer, max), (Some("cle-de-lecture"), ZIP.len() as u64));
            self.calls.lock().unwrap().push(url.into());
            Ok(self.zip.clone())
        }
    }

    fn source() -> Source {
        Source {
            github: "Studio/Mon-Jeu".into(),
            tag: "derniere".into(),
            file: "jeu.zip".into(),
        }
    }

    fn grant(control: &Control, target: &str) -> String {
        control
            .authorize(
                &human(),
                &Request {
                    kind: "net.download".into(),
                    target: target.into(),
                    reason: "Mettre le jeu à jour".into(),
                    details: None,
                },
            )
            .unwrap()
            .token
    }

    #[test]
    fn regarde_puis_telecharge_ce_qui_est_annonce() {
        let (control, ..) = setup(&[true]);
        let vault = MemoryVault::default();
        vault.set(TOKEN_REF, "cle-de-lecture").unwrap();
        let (http, updates) = (GitHub::new(ZIP), Updates::default());
        assert!(matches!(
            updates.get(&vault, &http),
            Err(Refusal::Expired(_))
        ));
        let token = grant(&control, "github.com/Studio/Mon-Jeu");
        let latest = updates
            .look(&control, &vault, &http, &human(), &token, &source())
            .unwrap();
        assert_eq!(
            latest,
            Latest::Found {
                digest: digest(ZIP),
                bytes: ZIP.len() as u64
            }
        );
        assert_eq!(updates.get(&vault, &http).unwrap(), ZIP);
        // Une seule fois, et l'autorisation aussi.
        assert!(updates.get(&vault, &http).is_err());
        assert!(updates
            .look(&control, &vault, &http, &human(), &token, &source())
            .is_err());
        assert_eq!(
            *http.calls.lock().unwrap(),
            [
                "https://api.github.com/repos/Studio/Mon-Jeu/releases/tags/derniere",
                "https://api.github.com/repos/Studio/Mon-Jeu/releases/assets/7"
            ]
        );
    }

    #[test]
    fn un_depot_prive_demande_une_cle() {
        let (control, ..) = setup(&[true, true]);
        let vault = MemoryVault::default();
        let (http, updates) = (GitHub::new(ZIP), Updates::default());
        for key in [false, true] {
            if key {
                vault.set(TOKEN_REF, "cle-perimee").unwrap();
            }
            let token = grant(&control, "github.com/Studio/Mon-Jeu");
            let latest = updates.look(&control, &vault, &http, &human(), &token, &source());
            assert_eq!(latest.unwrap(), Latest::Closed { key });
        }
    }

    #[test]
    fn un_fichier_change_en_route_est_refuse() {
        let (control, ..) = setup(&[true]);
        let vault = MemoryVault::default();
        vault.set(TOKEN_REF, "cle-de-lecture").unwrap();
        let (http, updates) = (GitHub::new(b"PK d'autres fichiers !!"), Updates::default());
        let token = grant(&control, "github.com/Studio/Mon-Jeu");
        updates
            .look(&control, &vault, &http, &human(), &token, &source())
            .unwrap();
        assert!(matches!(
            updates.get(&vault, &http),
            Err(Refusal::Invalid(_))
        ));
    }

    #[test]
    fn l_autorisation_ne_vaut_que_pour_ce_depot_et_les_adresses_bizarres_sont_refusees() {
        let (control, ..) = setup(&[true]);
        let vault = MemoryVault::default();
        let (http, updates) = (GitHub::new(ZIP), Updates::default());
        let token = grant(&control, "github.com/Studio/Autre");
        assert!(updates
            .look(&control, &vault, &http, &human(), &token, &source())
            .is_err());
        for (github, tag, file) in [
            ("Studio", "derniere", "jeu.zip"),
            ("Studio/..", "derniere", "jeu.zip"),
            ("Studio/Jeu/x", "derniere", "jeu.zip"),
            ("Studio/Jeu", "../../user", "jeu.zip"),
            ("Studio/Jeu", "a?b", "jeu.zip"),
            ("Studio/Jeu", "derniere", "a/b.zip"),
        ] {
            let source = Source {
                github: github.into(),
                tag: tag.into(),
                file: file.into(),
            };
            assert!(source.check().is_err(), "{github} {tag} {file}");
        }
        assert!(http.calls.lock().unwrap().is_empty());
    }

    #[test]
    fn nom_d_application() {
        assert!(check_app("com.bastionzero.zombies").is_ok());
        for bad in ["", "jeu", "com.jeu/.Ecran", "com..jeu", "com.jeu x"] {
            assert!(check_app(bad).is_err(), "{bad}");
        }
    }
}
