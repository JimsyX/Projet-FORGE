//! Publier un jeu en application Android (14h-3), sur l'ordinateur comme sur le téléphone.
//!
//! En clair :
//! - **la clé de publication** (la signature de l'auteur) est créée seulement quand tu le demandes,
//!   puis gardée dans le coffre-fort de l'appareil ; elle n'en sort jamais en clair, l'interface ne
//!   voit que son empreinte ;
//! - **la copie de secours** est un fichier chiffré par ton mot de passe : avec elle, tu peux
//!   reprendre ta clé sur un autre appareil et continuer à publier les mises à jour ;
//! - **publier** range le jeu dans le lecteur Android (livré avec Forge, sans Internet), le signe et
//!   te propose d'enregistrer l'APK.
//!
//! Chaque étape est demandée dans une fenêtre du système (permission « app.publish » : toi seulement,
//! jamais une IA ni un module) et inscrite au journal de Forge Control.

use crate::control::{Actor, Refusal, Request};
use crate::{internal, Backend, CmdResult};
use forge_apk::backup::{self, StoredKey};
use forge_apk::{app_id_for, publish_game, version_code, GameApp, SigningKey};
use serde::Serialize;
use serde_json::json;
use sha2::{Digest, Sha256};

/// Où la clé est rangée dans le coffre-fort (une seule clé par appareil, pour Forge).
pub const KEY_REF: &str = "secret://forge/publication/cle";
/// Le lecteur modèle, rangé dans l'interface de Forge par la construction officielle (CI Android).
pub const TEMPLATE_ASSET: &str = "lecteur/lecteur-modele.apk";
pub const MAX_BACKUP_BYTES: usize = 64 * 1024;
const KIND: &str = "app.publish";

/// Ce que l'interface sait de la clé : jamais la clé elle-même.
#[derive(Debug, Serialize, PartialEq)]
pub struct KeyStatus {
    pub exists: bool,
    pub owner: Option<String>,
    /// Création (secondes depuis 1970).
    pub created: Option<i64>,
    /// Empreinte SHA-256 du certificat (publique).
    pub fingerprint: Option<String>,
}

/// Ce que l'interface apprend d'une publication.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Published {
    pub app_id: String,
    pub version_code: u32,
    pub bytes: usize,
    pub sha256: String,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn unhex(text: &str) -> Option<Vec<u8>> {
    if text.len() % 2 != 0 {
        return None;
    }
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(text.get(i..i + 2)?, 16).ok())
        .collect()
}

fn key_error(e: forge_apk::ApkError) -> Refusal {
    Refusal::Invalid(e.to_string())
}

/// La clé gardée, s'il y en a une (lue dans le coffre, jamais renvoyée à l'interface).
fn load(b: &Backend) -> CmdResult<Option<StoredKey>> {
    let Some(text) = b.vault.read(KEY_REF).map_err(internal)? else {
        return Ok(None);
    };
    let bytes =
        unhex(text.trim()).ok_or_else(|| Refusal::Internal("clé gardée illisible".into()))?;
    StoredKey::decode(&bytes)
        .map(Some)
        .map_err(|e| Refusal::Internal(e.to_string()))
}

fn save(b: &Backend, key: &StoredKey) -> CmdResult<()> {
    let mut bytes = key.encode();
    let text = hex(&bytes);
    bytes.iter_mut().for_each(|x| *x = 0);
    b.vault.set(KEY_REF, &text).map_err(Refusal::Invalid)
}

fn status_of(key: Option<&StoredKey>) -> KeyStatus {
    match key {
        None => KeyStatus {
            exists: false,
            owner: None,
            created: None,
            fingerprint: None,
        },
        Some(k) => KeyStatus {
            exists: true,
            owner: Some(k.owner.clone()),
            created: Some(k.created),
            fingerprint: Some(k.key.certificate_sha256()),
        },
    }
}

fn ask(
    b: &Backend,
    actor: &Actor,
    target: &str,
    reason: String,
    details: serde_json::Value,
) -> CmdResult<()> {
    b.control.run(
        actor,
        &Request {
            kind: KIND.into(),
            target: target.into(),
            reason,
            details: Some(details),
        },
    )
}

pub fn key_status_op(b: &Backend) -> CmdResult<KeyStatus> {
    Ok(status_of(load(b)?.as_ref()))
}

/// Crée la clé de publication, au nom de `owner`. Une clé existante n'est **jamais** remplacée.
pub fn key_create_op(b: &Backend, actor: &Actor, owner: &str, now: i64) -> CmdResult<KeyStatus> {
    let owner = owner.trim();
    if owner.is_empty() || owner.chars().count() > forge_apk::MAX_OWNER_CHARS {
        return Err(Refusal::Invalid(format!(
            "le nom de l'auteur doit faire de 1 à {} caractères",
            forge_apk::MAX_OWNER_CHARS
        )));
    }
    if load(b)?.is_some() {
        return Err(Refusal::Invalid(
            "une clé de publication existe déjà sur cet appareil : Forge ne la remplace jamais (une autre clé ne pourrait plus mettre à jour tes jeux)".into(),
        ));
    }
    ask(
        b,
        actor,
        "clé de publication",
        format!("Créer ta clé de publication, au nom de « {owner} ». Elle signera tes jeux publiés en APK et restera dans le coffre-fort de cet appareil. Garde ensuite une copie de secours."),
        json!({ "auteur": owner }),
    )?;
    let key = StoredKey {
        owner: owner.to_string(),
        created: now,
        key: SigningKey::create(owner, now).map_err(key_error)?,
    };
    save(b, &key)?;
    let fingerprint = key.key.certificate_sha256();
    b.control.append(
        "publish.key.created",
        &actor.label(),
        Some(KIND),
        Some("clé de publication"),
        Some(&format!("empreinte {fingerprint}")),
    )?;
    Ok(status_of(Some(&key)))
}

/// La copie de secours chiffrée (fichier `.forgecle`), à enregistrer par l'auteur.
pub fn key_backup_op(b: &Backend, actor: &Actor, password: &str) -> CmdResult<Vec<u8>> {
    backup::check_password(password).map_err(key_error)?;
    let key =
        load(b)?.ok_or_else(|| Refusal::Invalid("aucune clé de publication à copier".into()))?;
    let fingerprint = key.key.certificate_sha256();
    ask(
        b,
        actor,
        "clé de publication",
        "Enregistrer une copie de secours de ta clé de publication, chiffrée par ton mot de passe. Range-la en lieu sûr (une clé USB, ton cloud) : sans elle, une clé perdue ne peut plus publier de mise à jour.".into(),
        json!({ "empreinte": fingerprint }),
    )?;
    let mut plain = key.encode();
    let file = backup::seal(&plain, password).map_err(key_error);
    plain.iter_mut().for_each(|x| *x = 0);
    let file = file?;
    b.control.append(
        "publish.key.backup",
        &actor.label(),
        Some(KIND),
        Some("clé de publication"),
        Some(&format!("empreinte {fingerprint}")),
    )?;
    Ok(file)
}

/// Reprend la clé depuis une copie de secours. Si une **autre** clé est déjà là, rien ne change.
pub fn key_restore_op(
    b: &Backend,
    actor: &Actor,
    file: &[u8],
    password: &str,
) -> CmdResult<KeyStatus> {
    if file.len() > MAX_BACKUP_BYTES {
        return Err(Refusal::Invalid(
            "ce fichier n'est pas une copie de clé de Forge".into(),
        ));
    }
    let mut plain = backup::open(file, password).map_err(key_error)?;
    let restored = StoredKey::decode(&plain).map_err(key_error);
    plain.iter_mut().for_each(|x| *x = 0);
    let restored = restored?;
    let fingerprint = restored.key.certificate_sha256();
    if let Some(current) = load(b)? {
        if current.key.certificate_sha256() == fingerprint {
            return Ok(status_of(Some(&current)));
        }
        return Err(Refusal::Invalid(
            "une autre clé de publication est déjà sur cet appareil : Forge ne la remplace jamais"
                .into(),
        ));
    }
    ask(
        b,
        actor,
        "clé de publication",
        format!("Reprendre la clé de publication de « {} » depuis sa copie de secours, dans le coffre-fort de cet appareil.", restored.owner),
        json!({ "auteur": restored.owner, "empreinte": fingerprint }),
    )?;
    save(b, &restored)?;
    b.control.append(
        "publish.key.restored",
        &actor.label(),
        Some(KIND),
        Some("clé de publication"),
        Some(&format!("empreinte {fingerprint}")),
    )?;
    Ok(status_of(Some(&restored)))
}

/// Ce qu'on publie.
pub struct Publication<'a> {
    pub project_id: &'a str,
    pub name: &'a str,
    pub version: &'a str,
    pub game: &'a [u8],
}

/// Fait l'APK du jeu (lecteur modèle + jeu, signé par la clé de l'auteur) ; l'APK est vérifié.
pub fn publish_op(
    b: &Backend,
    actor: &Actor,
    template: Option<&[u8]>,
    p: &Publication<'_>,
) -> CmdResult<(Vec<u8>, Published)> {
    if p.project_id.is_empty()
        || p.project_id.len() > 100
        || p.project_id.chars().any(char::is_control)
    {
        return Err(Refusal::Invalid("projet inconnu".into()));
    }
    let code = version_code(p.version).map_err(key_error)?;
    let template = template.ok_or_else(|| {
        Refusal::Invalid("le lecteur Android n'est pas dans cette version de Forge (il est ajouté par la construction officielle de l'application)".into())
    })?;
    let key =
        load(b)?.ok_or_else(|| Refusal::Invalid("crée d'abord ta clé de publication".into()))?;
    let app_id = app_id_for(&key.key.certificate_sha256(), p.project_id);
    ask(
        b,
        actor,
        &app_id,
        format!("Publier « {} » (version {}) en application Android, signée avec ta clé de publication.", p.name, p.version),
        json!({ "jeu": p.name, "version": p.version, "identifiant": app_id, "taille": format!("{} ko", p.game.len().div_ceil(1024)) }),
    )?;
    let apk = publish_game(
        template,
        &GameApp {
            app_id: &app_id,
            name: p.name,
            version: p.version,
            game: p.game,
        },
        &key.key,
    )
    .map_err(key_error)?;
    let sha256 = hex(&Sha256::digest(&apk));
    b.control.append(
        "publish.apk",
        &actor.label(),
        Some(KIND),
        Some(&app_id),
        Some(&format!(
            "« {} » {} · {} octets · sha256 {sha256}",
            p.name,
            p.version,
            apk.len()
        )),
    )?;
    let bytes = apk.len();
    Ok((
        apk,
        Published {
            app_id,
            version_code: code,
            bytes,
            sha256,
        },
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::control::tests::{agent, human, setup};
    use crate::secrets::MemoryVault;
    use std::sync::Arc;

    const NOW: i64 = 1_797_770_096;

    /// Le message d'un refus attendu.
    fn msg<T: std::fmt::Debug>(r: CmdResult<T>) -> String {
        format!("{:?}", r.unwrap_err())
    }

    fn backend(answers: &[bool]) -> (Backend, Arc<crate::control::tests::Scripted>) {
        let (control, approver, _, store) = setup(answers);
        (
            Backend {
                store,
                control: Arc::new(control),
                vault: Arc::new(MemoryVault::default()),
                http: Arc::new(crate::ai::UreqHttp::new()),
                engines: crate::ai::LocalEngines::from_env(),
                downloads: crate::forge_source::Downloads::default(),
            },
            approver,
        )
    }

    #[test]
    fn la_cle_est_creee_sur_demande_et_jamais_remplacee() {
        let (b, approver) = backend(&[true, true]);
        assert_eq!(key_status_op(&b).unwrap(), status_of(None));
        let s = key_create_op(&b, &human(), "  Camille Aurore ", NOW).unwrap();
        assert!(s.exists);
        assert_eq!(s.owner.as_deref(), Some("Camille Aurore"));
        assert_eq!(s.fingerprint.as_ref().unwrap().len(), 64);
        assert_eq!(
            approver.asked.lock().unwrap().len(),
            1,
            "demandée dans une fenêtre"
        );
        // Le coffre contient la clé, mais l'état n'en montre que l'empreinte.
        let text = b.vault.read(KEY_REF).unwrap().unwrap();
        assert!(!serde_json::to_string(&s).unwrap().contains(&text[..40]));
        // Une deuxième clé : refusée, sans même demander.
        assert!(matches!(
            key_create_op(&b, &human(), "Autre", NOW),
            Err(Refusal::Invalid(_))
        ));
        assert_eq!(approver.asked.lock().unwrap().len(), 1);
        assert_eq!(key_status_op(&b).unwrap(), s);
    }

    #[test]
    fn une_ia_ne_cree_ni_ne_publie() {
        let (b, approver) = backend(&[true]);
        assert!(matches!(
            key_create_op(&b, &agent(), "IA", NOW),
            Err(Refusal::Denied(_))
        ));
        assert!(!b.vault.exists(KEY_REF).unwrap());
        key_create_op(&b, &human(), "Camille", NOW).unwrap();
        let p = Publication {
            project_id: "prj_1",
            name: "Aurore",
            version: "1.0.0",
            game: b"PK\x03\x04",
        };
        assert!(matches!(
            publish_op(&b, &agent(), Some(b"apk"), &p),
            Err(Refusal::Denied(_))
        ));
        assert!(matches!(
            key_backup_op(&b, &agent(), "un long mot de passe"),
            Err(Refusal::Denied(_))
        ));
        assert_eq!(
            approver.asked.lock().unwrap().len(),
            1,
            "aucune fenêtre pour une IA"
        );
    }

    #[test]
    fn refus_de_l_humain_rien_n_est_cree() {
        let (b, _) = backend(&[false]);
        assert!(matches!(
            key_create_op(&b, &human(), "Camille", NOW),
            Err(Refusal::Rejected(_))
        ));
        assert!(!b.vault.exists(KEY_REF).unwrap());
    }

    #[test]
    fn copie_de_secours_puis_reprise_sur_un_autre_appareil() {
        let (b, _) = backend(&[true, true]);
        let created = key_create_op(&b, &human(), "Camille", NOW).unwrap();
        assert!(key_backup_op(&b, &human(), "court").is_err());
        let file = key_backup_op(&b, &human(), "un long mot de passe").unwrap();
        assert!(file.starts_with(backup::BACKUP_MAGIC));
        // Un autre appareil : la clé revient, avec la même empreinte.
        let (other, _) = backend(&[true]);
        assert!(msg(key_restore_op(
            &other,
            &human(),
            &file,
            "mauvais mot de passe"
        ))
        .contains("mot de passe incorrect"));
        let restored = key_restore_op(&other, &human(), &file, "un long mot de passe").unwrap();
        assert_eq!(restored, created);
        // Déjà là : rien à faire. Une autre clé déjà là : refusée.
        assert_eq!(
            key_restore_op(&other, &human(), &file, "un long mot de passe").unwrap(),
            created
        );
        let (third, _) = backend(&[true, true]);
        key_create_op(&third, &human(), "Quelqu'un d'autre", NOW).unwrap();
        assert!(msg(key_restore_op(
            &third,
            &human(),
            &file,
            "un long mot de passe"
        ))
        .contains("ne la remplace jamais"));
    }

    #[test]
    fn publier_demande_une_cle_et_le_lecteur() {
        let (b, approver) = backend(&[true]);
        let p = Publication {
            project_id: "prj_1",
            name: "Aurore",
            version: "1.0.0",
            game: b"PK\x03\x04",
        };
        assert!(msg(publish_op(&b, &human(), None, &p)).contains("lecteur Android"));
        assert!(msg(publish_op(&b, &human(), Some(b"apk"), &p)).contains("clé de publication"));
        assert!(msg(publish_op(
            &b,
            &human(),
            Some(b"apk"),
            &Publication {
                version: "1.0",
                ..p
            }
        ))
        .contains("x.y.z"));
        assert!(approver.asked.lock().unwrap().is_empty());
    }

    #[test]
    fn hexadecimal() {
        assert_eq!(
            unhex(&hex(&[0, 1, 0xab, 0xff])).unwrap(),
            vec![0, 1, 0xab, 0xff]
        );
        assert!(unhex("abc").is_none());
        assert!(unhex("zz").is_none());
    }
}
