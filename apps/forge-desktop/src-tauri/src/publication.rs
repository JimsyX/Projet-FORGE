//! Publier un jeu en application Android (14h-3), sur l'ordinateur comme sur le téléphone.
//!
//! En clair :
//! - **la clé de publication** (la signature de l'auteur) est créée seulement quand tu le demandes,
//!   puis gardée dans le coffre-fort de l'appareil ; elle n'en sort jamais en clair, l'interface ne
//!   voit que son empreinte ;
//! - **la copie de secours** est un fichier chiffré par ton mot de passe : avec elle, tu peux
//!   reprendre ta clé sur un autre appareil et continuer à publier les mises à jour ;
//! - **publier** range le jeu dans le lecteur Android (livré avec Forge, sans Internet), le signe et
//!   te propose d'enregistrer l'APK ;
//! - **Google Play** (14l-3) demande une deuxième clé, d'une autre famille (RSA) : elle aussi est créée
//!   quand tu le demandes, gardée dans le coffre-fort et jointe à la copie de secours. Forge fait le
//!   fichier (AAB) ; c'est toujours toi qui l'envoies à Google.
//!
//! Chaque étape est demandée dans une fenêtre du système (permission « app.publish » : toi seulement,
//! jamais une IA ni un module) et inscrite au journal de Forge Control.

use crate::control::{Actor, Refusal, Request};
use crate::secrets::{read_long, set_long};
use crate::{internal, Backend, CmdResult};
use forge_apk::backup::{self, AuthorKey, StoredKey};
use forge_apk::{
    app_id_for, google_app_id_for, publish_game, publish_google, version_code, GameApp, Screen,
    SigningKey, UploadKey,
};
use serde::Serialize;
use serde_json::json;
use sha2::{Digest, Sha256};

/// Où la clé est rangée dans le coffre-fort (une seule clé par appareil, pour Forge).
pub const KEY_REF: &str = "secret://forge/publication/cle";
/// La clé d'envoi pour Google Play, à côté de la première.
pub const GOOGLE_KEY_REF: &str = "secret://forge/publication/cle-google";
/// Le lecteur modèle, rangé dans l'interface de Forge par la construction officielle (CI Android).
pub const TEMPLATE_ASSET: &str = "lecteur/lecteur-modele.apk";
/// Ce que le fichier Google Play a en plus du lecteur modèle (voir `forge_apk::google`).
pub const GOOGLE_ASSET: &str = "lecteur/lecteur-google.bin";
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
    /// La clé d'envoi pour Google Play, s'il y en a une.
    pub google: Option<GoogleKeyStatus>,
}

/// Ce que l'interface sait de la clé d'envoi pour Google Play.
#[derive(Debug, Serialize, PartialEq)]
pub struct GoogleKeyStatus {
    pub created: i64,
    /// Empreinte SHA-256 du certificat : celle que montre la Play Console de Google.
    pub fingerprint: String,
}

type GoogleKey = StoredKey<UploadKey>;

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
    if !text.len().is_multiple_of(2) {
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

/// Une clé gardée, s'il y en a une (lue dans le coffre, jamais renvoyée à l'interface).
fn load_key<K: AuthorKey>(b: &Backend, reference: &str) -> CmdResult<Option<StoredKey<K>>> {
    let Some(text) = read_long(b.vault.as_ref(), reference).map_err(internal)? else {
        return Ok(None);
    };
    let mut bytes =
        unhex(text.trim()).ok_or_else(|| Refusal::Internal("clé gardée illisible".into()))?;
    let key = StoredKey::decode(&bytes);
    bytes.iter_mut().for_each(|x| *x = 0);
    key.map(Some).map_err(|e| Refusal::Internal(e.to_string()))
}

fn load(b: &Backend) -> CmdResult<Option<StoredKey>> {
    load_key(b, KEY_REF)
}

fn load_google(b: &Backend) -> CmdResult<Option<GoogleKey>> {
    load_key(b, GOOGLE_KEY_REF)
}

fn save<K: AuthorKey>(b: &Backend, reference: &str, key: &StoredKey<K>) -> CmdResult<()> {
    let mut bytes = key.encode();
    let text = hex(&bytes);
    bytes.iter_mut().for_each(|x| *x = 0);
    set_long(b.vault.as_ref(), reference, &text).map_err(Refusal::Invalid)
}

fn status_of(key: Option<&StoredKey>, google: Option<&GoogleKey>) -> KeyStatus {
    KeyStatus {
        exists: key.is_some(),
        owner: key.map(|k| k.owner.clone()),
        created: key.map(|k| k.created),
        fingerprint: key.map(|k| k.key.certificate_sha256()),
        google: google.map(|k| GoogleKeyStatus {
            created: k.created,
            fingerprint: k.key.certificate_sha256(),
        }),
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
    Ok(status_of(load(b)?.as_ref(), load_google(b)?.as_ref()))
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
    save(b, KEY_REF, &key)?;
    let fingerprint = key.key.certificate_sha256();
    b.control.append(
        "publish.key.created",
        &actor.label(),
        Some(KIND),
        Some("clé de publication"),
        Some(&format!("empreinte {fingerprint}")),
    )?;
    Ok(status_of(Some(&key), None))
}

const GOOGLE_TARGET: &str = "clé d'envoi Google Play";

/// Crée la clé d'envoi pour Google Play, au nom de l'auteur de la clé de publication (qu'il faut déjà
/// avoir : elle donne aux jeux leur identifiant). Une clé existante n'est **jamais** remplacée.
pub fn google_key_create_op(b: &Backend, actor: &Actor, now: i64) -> CmdResult<KeyStatus> {
    let main =
        load(b)?.ok_or_else(|| Refusal::Invalid("crée d'abord ta clé de publication".into()))?;
    if load_google(b)?.is_some() {
        return Err(Refusal::Invalid(
            "une clé Google Play existe déjà sur cet appareil : Forge ne la remplace jamais".into(),
        ));
    }
    ask(
        b,
        actor,
        GOOGLE_TARGET,
        format!("Créer ta clé d'envoi pour Google Play, au nom de « {} ». Elle prouvera à Google que tes jeux viennent de toi et restera dans le coffre-fort de cet appareil. Refais ensuite ta copie de secours.", main.owner),
        json!({ "auteur": main.owner }),
    )?;
    let google = GoogleKey {
        owner: main.owner.clone(),
        created: now,
        key: UploadKey::create(&main.owner, now).map_err(key_error)?,
    };
    save(b, GOOGLE_KEY_REF, &google)?;
    b.control.append(
        "publish.key.created",
        &actor.label(),
        Some(KIND),
        Some(GOOGLE_TARGET),
        Some(&format!("empreinte {}", google.key.certificate_sha256())),
    )?;
    Ok(status_of(Some(&main), Some(&google)))
}

/// Les empreintes (publiques) des clés, pour la fenêtre d'accord et le journal.
fn fingerprints(key: &StoredKey, google: Option<&GoogleKey>) -> String {
    let main = key.key.certificate_sha256();
    match google {
        None => main,
        Some(g) => format!("{main} · Google Play {}", g.key.certificate_sha256()),
    }
}

/// La copie de secours chiffrée (fichier `.forgecle`), à enregistrer par l'auteur.
pub fn key_backup_op(b: &Backend, actor: &Actor, password: &str) -> CmdResult<Vec<u8>> {
    backup::check_password(password).map_err(key_error)?;
    let key =
        load(b)?.ok_or_else(|| Refusal::Invalid("aucune clé de publication à copier".into()))?;
    let google = load_google(b)?;
    let fingerprint = fingerprints(&key, google.as_ref());
    let what = if google.is_some() {
        "de tes deux clés (APK et Google Play), chiffrée"
    } else {
        "de ta clé de publication, chiffrée"
    };
    ask(
        b,
        actor,
        "clé de publication",
        format!("Enregistrer une copie de secours {what} par ton mot de passe. Range-la en lieu sûr (une clé USB, ton cloud) : sans elle, une clé perdue ne peut plus publier de mise à jour."),
        json!({ "empreinte": fingerprint }),
    )?;
    let mut plain = backup::encode_keys(&key, google.as_ref());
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

/// Reprend les clés d'une copie de secours : celles qui manquent à cet appareil. Si une **autre** clé est
/// déjà là, rien ne change.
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
    let restored = backup::decode_keys(&plain).map_err(key_error);
    plain.iter_mut().for_each(|x| *x = 0);
    let (main, google) = restored?;
    let (current, current_google) = (load(b)?, load_google(b)?);
    let print = |k: &GoogleKey| k.key.certificate_sha256();
    if current
        .as_ref()
        .is_some_and(|c| c.key.certificate_sha256() != main.key.certificate_sha256())
    {
        return Err(Refusal::Invalid(
            "une autre clé de publication est déjà sur cet appareil : Forge ne la remplace jamais"
                .into(),
        ));
    }
    if let (Some(c), Some(g)) = (&current_google, &google) {
        if print(c) != print(g) {
            return Err(Refusal::Invalid(
                "une autre clé Google Play est déjà sur cet appareil : Forge ne la remplace jamais"
                    .into(),
            ));
        }
    }
    let add_main = current.is_none();
    let add_google = google.as_ref().filter(|_| current_google.is_none());
    if add_main || add_google.is_some() {
        let fingerprint = fingerprints(&main, google.as_ref());
        let what = match (add_main, add_google.is_some()) {
            (true, false) => "la clé de publication",
            (true, true) => "les deux clés (APK et Google Play)",
            _ => "la clé d'envoi Google Play",
        };
        ask(
            b,
            actor,
            "clé de publication",
            format!("Reprendre {what} de « {} » depuis sa copie de secours, dans le coffre-fort de cet appareil.", main.owner),
            json!({ "auteur": main.owner, "empreinte": fingerprint }),
        )?;
        if add_main {
            save(b, KEY_REF, &main)?;
        }
        if let Some(google) = add_google {
            save(b, GOOGLE_KEY_REF, google)?;
        }
        b.control.append(
            "publish.key.restored",
            &actor.label(),
            Some(KIND),
            Some("clé de publication"),
            Some(&format!("empreinte {fingerprint}")),
        )?;
    }
    key_status_op(b)
}

/// Ce qu'on publie.
pub struct Publication<'a> {
    pub project_id: &'a str,
    pub name: &'a str,
    pub version: &'a str,
    pub game: &'a [u8],
    /// Un jeu web (15-2), et comment il veut l'écran ; `None` : un jeu de Forge.
    pub web: Option<Screen>,
    /// L'icône du jeu (PNG carré, faite avec sa photo), s'il en a une.
    pub icon: Option<&'a [u8]>,
}

/// Où va le jeu publié.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Place {
    /// Un APK, à installer soi-même ou à partager.
    Apk,
    /// Un fichier (AAB) à envoyer à Google Play.
    GooglePlay,
}

/// Les fichiers du lecteur Android livrés avec Forge (absents d'une version de développement).
#[derive(Clone, Copy, Default)]
pub struct Reader<'a> {
    pub template: Option<&'a [u8]>,
    pub google: Option<&'a [u8]>,
}

/// Fait le fichier du jeu (lecteur modèle + jeu, signé par la clé de l'auteur) ; il est vérifié.
pub fn publish_op(
    b: &Backend,
    actor: &Actor,
    place: Place,
    reader: Reader<'_>,
    p: &Publication<'_>,
) -> CmdResult<(Vec<u8>, Published)> {
    if p.project_id.is_empty()
        || p.project_id.len() > 100
        || p.project_id.chars().any(char::is_control)
    {
        return Err(Refusal::Invalid("projet inconnu".into()));
    }
    let code = version_code(p.version).map_err(key_error)?;
    let missing = || {
        Refusal::Invalid("le lecteur Android n'est pas dans cette version de Forge (il est ajouté par la construction officielle de l'application)".into())
    };
    let template = reader.template.ok_or_else(missing)?;
    let key =
        load(b)?.ok_or_else(|| Refusal::Invalid("crée d'abord ta clé de publication".into()))?;
    let print = key.key.certificate_sha256();
    let app = |app_id| GameApp {
        app_id,
        name: p.name,
        version: p.version,
        game: p.game,
        web: p.web,
        icon: p.icon,
    };
    let details = |app_id: &str| json!({ "jeu": p.name, "version": p.version, "identifiant": app_id, "taille": format!("{} ko", p.game.len().div_ceil(1024)) });
    let (app_id, file, event) = match place {
        Place::Apk => {
            let app_id = app_id_for(&print, p.project_id);
            ask(
                b,
                actor,
                &app_id,
                format!("Publier « {} » (version {}) en application Android, signée avec ta clé de publication.", p.name, p.version),
                details(&app_id),
            )?;
            let file = publish_game(template, &app(&app_id), &key.key).map_err(key_error)?;
            (app_id, file, "publish.apk")
        }
        Place::GooglePlay => {
            let part = reader.google.ok_or_else(missing)?;
            let google = load_google(b)?
                .ok_or_else(|| Refusal::Invalid("crée d'abord ta clé Google Play".into()))?;
            let app_id = google_app_id_for(&print, p.project_id);
            ask(
                b,
                actor,
                &app_id,
                format!("Préparer le fichier Google Play de « {} » (version {}), signé avec ta clé d'envoi. Rien n'est envoyé à Google : c'est toi qui le feras.", p.name, p.version),
                details(&app_id),
            )?;
            let file =
                publish_google(template, part, &app(&app_id), &google.key).map_err(key_error)?;
            (app_id, file, "publish.google")
        }
    };
    let sha256 = hex(&Sha256::digest(&file));
    let bytes = file.len();
    b.control.append(
        event,
        &actor.label(),
        Some(KIND),
        Some(&app_id),
        Some(&format!(
            "« {} » {} · {bytes} octets · sha256 {sha256}",
            p.name, p.version
        )),
    )?;
    Ok((
        file,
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

    /// Des fichiers de lecteur présents (mais faux : ces essais s'arrêtent avant de s'en servir).
    const READER: Reader<'static> = Reader {
        template: Some(b"apk"),
        google: Some(b"google"),
    };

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
                streams: crate::ai::Streams::default(),
                downloads: crate::forge_source::Downloads::default(),
                phone: None,
                updates: crate::game_update::Updates::default(),
                parcel: Default::default(),
            },
            approver,
        )
    }

    #[test]
    fn la_cle_est_creee_sur_demande_et_jamais_remplacee() {
        let (b, approver) = backend(&[true, true]);
        assert_eq!(key_status_op(&b).unwrap(), status_of(None, None));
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
            web: None,
            icon: None,
        };
        assert!(matches!(
            publish_op(&b, &agent(), Place::Apk, READER, &p),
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
            web: None,
            icon: None,
        };
        assert!(
            msg(publish_op(&b, &human(), Place::Apk, Reader::default(), &p))
                .contains("lecteur Android")
        );
        assert!(
            msg(publish_op(&b, &human(), Place::Apk, READER, &p)).contains("clé de publication")
        );
        assert!(msg(publish_op(
            &b,
            &human(),
            Place::Apk,
            READER,
            &Publication {
                version: "1.0",
                ..p
            }
        ))
        .contains("x.y.z"));
        assert!(approver.asked.lock().unwrap().is_empty());
    }

    #[test]
    fn cle_google_play_sur_demande_apres_la_premiere() {
        let (b, approver) = backend(&[true, false, true, true]);
        assert!(msg(google_key_create_op(&b, &human(), NOW)).contains("clé de publication"));
        let first = key_create_op(&b, &human(), "Camille Aurore", NOW).unwrap();
        assert_eq!(first.google, None);
        // Une IA ne la crée pas ; un refus de l'humain non plus.
        assert!(matches!(
            google_key_create_op(&b, &agent(), NOW),
            Err(Refusal::Denied(_))
        ));
        assert!(matches!(
            google_key_create_op(&b, &human(), NOW),
            Err(Refusal::Rejected(_))
        ));
        assert_eq!(key_status_op(&b).unwrap(), first);
        let p = Publication {
            project_id: "prj_1",
            name: "Aurore",
            version: "1.0.0",
            game: b"PK\x03\x04",
            web: None,
            icon: None,
        };
        let publish = |b: &Backend| msg(publish_op(b, &human(), Place::GooglePlay, READER, &p));
        assert!(publish(&b).contains("clé Google Play"));
        let both = google_key_create_op(&b, &human(), NOW + 60).unwrap();
        let google = both.google.as_ref().unwrap();
        assert_eq!((google.created, google.fingerprint.len()), (NOW + 60, 64));
        assert_eq!(
            both.fingerprint, first.fingerprint,
            "la première ne change pas"
        );
        assert_ne!(both.fingerprint.as_ref(), Some(&google.fingerprint));
        assert_eq!(key_status_op(&b).unwrap(), both);
        // Une deuxième fois : refusée, sans même demander.
        let asked = approver.asked.lock().unwrap().len();
        assert!(msg(google_key_create_op(&b, &human(), NOW)).contains("ne la remplace jamais"));
        assert_eq!(approver.asked.lock().unwrap().len(), asked);
        // Le lecteur d'essai n'en est pas un : le fichier est refusé, jamais « réparé ».
        assert!(publish(&b).len() > 10);
        let without = Reader {
            google: None,
            ..READER
        };
        let refused = publish_op(&b, &human(), Place::GooglePlay, without, &p);
        assert!(msg(refused).contains("lecteur Android"));
    }

    #[test]
    fn copie_de_secours_des_deux_cles() {
        const PASSWORD: &str = "un long mot de passe";
        let (b, _) = backend(&[true; 4]);
        key_create_op(&b, &human(), "Camille", NOW).unwrap();
        let before = key_backup_op(&b, &human(), PASSWORD).unwrap();
        let both = google_key_create_op(&b, &human(), NOW).unwrap();
        let after = key_backup_op(&b, &human(), PASSWORD).unwrap();
        // Un appareil neuf reprend les deux d'un coup.
        let (other, asked) = backend(&[true]);
        assert_eq!(
            key_restore_op(&other, &human(), &after, PASSWORD).unwrap(),
            both
        );
        assert_eq!(asked.asked.lock().unwrap().len(), 1);
        // Une ancienne copie ne retire rien à un appareil qui a les deux.
        assert_eq!(
            key_restore_op(&other, &human(), &before, PASSWORD).unwrap(),
            both
        );
        // Un appareil qui n'a que la première reçoit la clé Google Play manquante.
        let (third, _) = backend(&[true, true]);
        let one = key_restore_op(&third, &human(), &before, PASSWORD).unwrap();
        assert_eq!(one.google, None);
        assert_eq!(
            key_restore_op(&third, &human(), &after, PASSWORD).unwrap(),
            both
        );
        // Une autre clé Google Play déjà là : refusé, rien ne change.
        let (fourth, _) = backend(&[true, true]);
        key_restore_op(&fourth, &human(), &before, PASSWORD).unwrap();
        let mine = google_key_create_op(&fourth, &human(), NOW).unwrap();
        assert!(msg(key_restore_op(&fourth, &human(), &after, PASSWORD))
            .contains("autre clé Google Play"));
        assert_eq!(key_status_op(&fourth).unwrap(), mine);
    }

    #[test]
    fn les_cles_tiennent_dans_le_coffre_de_windows() {
        let (mut b, _) = backend(&[true, true]);
        b.vault = Arc::new(crate::secrets::tests::LikeWindows::default());
        let owner = "É".repeat(forge_apk::MAX_OWNER_CHARS);
        key_create_op(&b, &human(), &owner, NOW).unwrap();
        let both = google_key_create_op(&b, &human(), NOW).unwrap();
        assert_eq!(key_status_op(&b).unwrap(), both);
        assert_eq!(both.owner, Some(owner));
        // Un morceau perdu : une erreur claire, et surtout pas une nouvelle clé à la place.
        b.vault.delete(&format!("{GOOGLE_KEY_REF}.2")).unwrap();
        assert!(msg(key_status_op(&b)).contains("incomplet"));
        assert!(msg(google_key_create_op(&b, &human(), NOW)).contains("incomplet"));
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
