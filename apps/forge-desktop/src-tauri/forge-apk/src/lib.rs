//! # forge-apk : assembler et signer un APK Android (phase 14h)
//!
//! En clair : un APK est une boîte ZIP. Pour qu'Android l'installe, elle doit être **alignée** et
//! **signée** par son auteur. Forge le fait lui-même, en Rust, sans Android Studio ni outil extérieur :
//! sur l'ordinateur comme **sur le téléphone** (le Rust de Forge tourne aussi sur Android).
//!
//! - [`sign_apk`] : relit l'APK (strictement), retire une ancienne signature, réaligne, signe (v2).
//! - [`verify_apk`] : vérifie la signature et le contenu ; Forge vérifie toujours ce qu'il vient de
//!   signer avant de le donner.
//! - [`SigningKey`] : la clé de publication (créée seulement à la demande de l'auteur).
//! - [`publish_game`] : le lecteur modèle + un jeu → l'APK du jeu, signé (voir [`publish`]).
//! - [`publish_google`] : le même jeu, rangé et signé comme Google Play le demande (voir [`google`]).
//!
//! Sécurité : rien n'est exécuté ; la clé privée n'est jamais affichée ni écrite dans un journal ;
//! aucune connexion réseau.

pub mod backup;
pub mod google;
pub mod icon;
mod jar;
mod key;
mod proto;
pub mod publish;
mod res;
mod upload_key;
mod v2;
pub mod zip;

pub use backup::{AuthorKey, StoredKey};
pub use google::{google_app_id_for, publish_google};
pub use key::{SigningKey, MAX_OWNER_CHARS, VALIDITY_YEARS};
pub use publish::{app_id_for, publish_game, version_code, GameApp, Screen};
pub use upload_key::{UploadKey, UPLOAD_KEY_BITS};
pub use v2::Signer;
pub use zip::{Entry, Item, MAX_APK_BYTES};

/// Pourquoi un APK est refusé, en français.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ApkError {
    /// Fichier illisible ou dangereux.
    Bad(String),
    TooBig,
    /// Pas de signature (ou d'un type que Forge ne lit pas).
    NotSigned(String),
    /// Signature fausse : l'APK a été modifié.
    Tampered(String),
    /// Problème de clé.
    Key(String),
}

impl ApkError {
    pub(crate) fn bad(reason: impl Into<String>) -> Self {
        Self::Bad(reason.into())
    }
}

impl std::fmt::Display for ApkError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Bad(r) => write!(f, "APK refusé : {r}"),
            Self::TooBig => write!(
                f,
                "APK trop lourd ({} Mo au plus)",
                MAX_APK_BYTES / (1024 * 1024)
            ),
            Self::NotSigned(r) => write!(f, "APK non signé : {r}"),
            Self::Tampered(r) => write!(f, "signature refusée : {r}"),
            Self::Key(r) => write!(f, "clé de publication : {r}"),
        }
    }
}

impl std::error::Error for ApkError {}

/// Une ancienne signature v1 (fichiers `META-INF/…`) : elle deviendrait fausse, elle est retirée.
fn old_signature(name: &str) -> bool {
    let upper = name.to_ascii_uppercase();
    upper.strip_prefix("META-INF/").is_some_and(|rest| {
        !rest.contains('/')
            && (rest == "MANIFEST.MF"
                || [".SF", ".RSA", ".DSA", ".EC"]
                    .iter()
                    .any(|ext| rest.ends_with(ext)))
    })
}

/// Relit un APK : ses fichiers (avec leurs octets), sans le bloc de signature s'il y en a un.
pub fn read_apk(apk: &[u8]) -> Result<Vec<Item<'_>>, ApkError> {
    let layout = zip::layout(apk)?;
    let data_end = match v2::block(apk, layout.central_directory)? {
        Some((start, _)) => start,
        None => layout.central_directory,
    };
    Ok(zip::read(apk, data_end)?.1)
}

/// Assemble et signe : `items` (dans cet ordre), alignés, puis signés par `key` ; le résultat est
/// vérifié avant d'être rendu.
pub fn sign_items(items: &[Item<'_>], key: &SigningKey) -> Result<Vec<u8>, ApkError> {
    let kept: Vec<Item<'_>> = items
        .iter()
        .filter(|i| !old_signature(&i.entry.name))
        .cloned()
        .collect();
    if !kept.iter().any(|i| i.entry.name == "AndroidManifest.xml") {
        return Err(ApkError::bad("AndroidManifest.xml manquant"));
    }
    let (unsigned, layout) = zip::write(&kept)?;
    let signed = v2::sign(&unsigned, layout.central_directory, layout.end_record, key)?;
    // Forge vérifie toujours ce qu'il vient de signer.
    let signers = verify_apk(&signed)?;
    if signers.first().map(|s| s.certificate_sha256.as_str())
        != Some(key.certificate_sha256().as_str())
    {
        return Err(ApkError::Tampered(
            "la vérification ne retrouve pas la clé utilisée".into(),
        ));
    }
    Ok(signed)
}

/// Signe un APK existant (son ancienne signature, s'il en a une, est remplacée).
pub fn sign_apk(apk: &[u8], key: &SigningKey) -> Result<Vec<u8>, ApkError> {
    sign_items(&read_apk(apk)?, key)
}

/// Vérifie la signature v2 d'un APK et la cohérence de son contenu ; renvoie ses auteurs.
pub fn verify_apk(apk: &[u8]) -> Result<Vec<Signer>, ApkError> {
    let layout = zip::layout(apk)?;
    let signers = v2::verify(apk, layout.central_directory, layout.end_record)?;
    read_apk(apk)?;
    Ok(signers)
}

#[cfg(test)]
mod tests {
    use super::old_signature;

    #[test]
    fn anciennes_signatures_v1() {
        for name in [
            "META-INF/MANIFEST.MF",
            "META-INF/CERT.SF",
            "META-INF/CERT.RSA",
            "meta-inf/forge.ec",
            "META-INF/X.DSA",
        ] {
            assert!(old_signature(name), "{name}");
        }
        for name in [
            "META-INF/services/x.SF",
            "META-INF/androidx.core_core.version",
            "assets/MANIFEST.MF",
            "META-INF/LICENSE",
        ] {
            assert!(!old_signature(name), "{name}");
        }
    }
}
