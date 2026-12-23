//! Garder la clé de publication (14h-3).
//!
//! - [`StoredKey`] : la clé et son auteur, mis en octets pour le **coffre-fort** de l'appareil
//!   (trousseau de l'ordinateur, Keystore d'Android). Ces octets ne quittent jamais le backend.
//!   Il y en a une pour les APK et, si l'auteur le demande, une pour Google Play (14l-3).
//! - [`seal`] / [`open`] : la **copie de secours** (fichier `.forgecle`), chiffrée par un mot de
//!   passe que l'auteur choisit. Sans elle, une clé perdue (téléphone changé, ordinateur réinstallé)
//!   ne peut plus publier de mise à jour : Android refuse une autre signature.
//!
//! Chiffrement : PBKDF2-HMAC-SHA256 (600 000 tours, sel au hasard) donne la clé d'AES-256-GCM, qui
//! chiffre et authentifie (un fichier modifié ou un mauvais mot de passe sont refusés, sans indice).

use crate::{ApkError, SigningKey, UploadKey};
use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM, NONCE_LEN};
use ring::pbkdf2;
use ring::rand::{SecureRandom, SystemRandom};
use std::num::NonZeroU32;

/// Le début d'un fichier de copie de secours (lisible : on reconnaît le fichier en l'ouvrant).
pub const BACKUP_MAGIC: &[u8] = b"FORGE CLE DE PUBLICATION\n";
pub const BACKUP_EXTENSION: &str = ".forgecle";
const BACKUP_VERSION: u8 = 1;
/// Recommandation OWASP (2023) pour PBKDF2-HMAC-SHA256.
pub const PBKDF2_ROUNDS: u32 = 600_000;
const MIN_ROUNDS: u32 = 100_000;
const MAX_ROUNDS: u32 = 10_000_000;
const SALT_LEN: usize = 16;
pub const MIN_PASSWORD_CHARS: usize = 10;
pub const MAX_PASSWORD_CHARS: usize = 200;

const STORED_VERSION: u8 = 1;
const MAX_PART: usize = 16 * 1024;

/// Une clé de l'auteur : la clé de publication (APK) ou la clé d'envoi (Google Play, 14l-3).
pub trait AuthorKey: Sized {
    /// Les quatre premiers octets de la clé gardée : jamais l'une prise pour l'autre.
    const MAGIC: &'static [u8; 4];
    fn from_parts(pkcs8: &[u8], certificate: &[u8]) -> Result<Self, ApkError>;
    fn pkcs8(&self) -> &[u8];
    fn certificate(&self) -> &[u8];
}

macro_rules! author_key {
    ($key:ty, $magic:literal) => {
        impl AuthorKey for $key {
            const MAGIC: &'static [u8; 4] = $magic;
            fn from_parts(pkcs8: &[u8], certificate: &[u8]) -> Result<Self, ApkError> {
                <$key>::from_parts(pkcs8, certificate)
            }
            fn pkcs8(&self) -> &[u8] {
                <$key>::pkcs8(self)
            }
            fn certificate(&self) -> &[u8] {
                <$key>::certificate(self)
            }
        }
    };
}
author_key!(SigningKey, b"FCLE");
author_key!(UploadKey, b"FCLG");

/// Une clé de l'auteur et ce qu'on montre d'elle (l'auteur, la date de création).
pub struct StoredKey<K = SigningKey> {
    pub owner: String,
    /// Création (secondes depuis 1970).
    pub created: i64,
    pub key: K,
}

fn part(out: &mut Vec<u8>, bytes: &[u8]) {
    out.extend_from_slice(&(bytes.len() as u32).to_be_bytes());
    out.extend_from_slice(bytes);
}

fn take<'a>(b: &mut &'a [u8], n: usize) -> Result<&'a [u8], ApkError> {
    if b.len() < n {
        return Err(ApkError::Key("clé gardée tronquée".into()));
    }
    let (head, rest) = b.split_at(n);
    *b = rest;
    Ok(head)
}

fn take_part<'a>(b: &mut &'a [u8]) -> Result<&'a [u8], ApkError> {
    let len = u32::from_be_bytes(take(b, 4)?.try_into().expect("4 octets")) as usize;
    if len > MAX_PART {
        return Err(ApkError::Key("clé gardée illisible".into()));
    }
    take(b, len)
}

impl<K: AuthorKey> StoredKey<K> {
    /// Les octets à ranger dans le coffre (à effacer après usage : ils contiennent la clé privée).
    pub fn encode(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(4096);
        out.extend_from_slice(K::MAGIC);
        out.push(STORED_VERSION);
        out.extend_from_slice(&self.created.to_be_bytes());
        part(&mut out, self.owner.as_bytes());
        part(&mut out, self.key.pkcs8());
        part(&mut out, self.key.certificate());
        out
    }

    /// Relit une clé gardée ; la clé privée et le certificat doivent aller ensemble.
    pub fn decode(mut bytes: &[u8]) -> Result<Self, ApkError> {
        let key = Self::take(&mut bytes)?;
        nothing_left(bytes)?;
        Ok(key)
    }

    fn take(b: &mut &[u8]) -> Result<Self, ApkError> {
        if take(b, 4)? != K::MAGIC || take(b, 1)? != [STORED_VERSION] {
            return Err(ApkError::Key(
                "ce n'est pas une clé de publication de Forge".into(),
            ));
        }
        let created = i64::from_be_bytes(take(b, 8)?.try_into().expect("8 octets"));
        let owner = String::from_utf8(take_part(b)?.to_vec())
            .map_err(|_| ApkError::Key("nom de l'auteur illisible".into()))?;
        let pkcs8 = take_part(b)?;
        let certificate = take_part(b)?;
        Ok(Self {
            owner,
            created,
            key: K::from_parts(pkcs8, certificate)?,
        })
    }
}

fn nothing_left(b: &[u8]) -> Result<(), ApkError> {
    if b.is_empty() {
        Ok(())
    } else {
        Err(ApkError::Key("clé gardée illisible".into()))
    }
}

/// Le contenu d'une copie de secours, avant chiffrement : la clé de publication, puis la clé Google Play
/// s'il y en a une. Sans elle, c'est exactement la copie d'avant (14h-3).
pub fn encode_keys(main: &StoredKey, google: Option<&StoredKey<UploadKey>>) -> Vec<u8> {
    let mut out = main.encode();
    if let Some(google) = google {
        let mut more = google.encode();
        out.extend_from_slice(&more);
        more.iter_mut().for_each(|b| *b = 0);
    }
    out
}

/// Relit ce contenu.
pub fn decode_keys(
    mut bytes: &[u8],
) -> Result<(StoredKey, Option<StoredKey<UploadKey>>), ApkError> {
    let main = StoredKey::take(&mut bytes)?;
    let google = if bytes.is_empty() {
        None
    } else {
        Some(StoredKey::take(&mut bytes)?)
    };
    nothing_left(bytes)?;
    Ok((main, google))
}

/// Vérifie un mot de passe de copie de secours (10 caractères au moins).
pub fn check_password(password: &str) -> Result<(), ApkError> {
    let n = password.chars().count();
    if n < MIN_PASSWORD_CHARS {
        return Err(ApkError::Key(format!(
            "mot de passe trop court ({MIN_PASSWORD_CHARS} caractères au moins)"
        )));
    }
    if n > MAX_PASSWORD_CHARS {
        return Err(ApkError::Key("mot de passe trop long".into()));
    }
    Ok(())
}

fn derive(password: &str, salt: &[u8], rounds: u32) -> LessSafeKey {
    let mut secret = [0u8; 32];
    pbkdf2::derive(
        pbkdf2::PBKDF2_HMAC_SHA256,
        NonZeroU32::new(rounds).expect("tours > 0"),
        salt,
        password.as_bytes(),
        &mut secret,
    );
    let key =
        LessSafeKey::new(UnboundKey::new(&AES_256_GCM, &secret).expect("clé AES de 32 octets"));
    secret.iter_mut().for_each(|b| *b = 0);
    key
}

fn header(rounds: u32, salt: &[u8]) -> Vec<u8> {
    let mut h = BACKUP_MAGIC.to_vec();
    h.push(BACKUP_VERSION);
    h.extend_from_slice(&rounds.to_be_bytes());
    h.extend_from_slice(salt);
    h
}

/// Chiffre des clés gardées (`plain`, voir [`encode_keys`]) en fichier de copie de secours.
pub fn seal(plain: &[u8], password: &str) -> Result<Vec<u8>, ApkError> {
    seal_with(plain, password, PBKDF2_ROUNDS)
}

fn seal_with(plain: &[u8], password: &str, rounds: u32) -> Result<Vec<u8>, ApkError> {
    check_password(password)?;
    let rng = SystemRandom::new();
    let mut salt = [0u8; SALT_LEN];
    let mut nonce = [0u8; NONCE_LEN];
    rng.fill(&mut salt)
        .and_then(|()| rng.fill(&mut nonce))
        .map_err(|_| ApkError::Key("hasard du système indisponible".into()))?;
    let head = header(rounds, &salt);
    let mut data = plain.to_vec();
    derive(password, &salt, rounds)
        .seal_in_place_append_tag(
            Nonce::assume_unique_for_key(nonce),
            Aad::from(&head),
            &mut data,
        )
        .map_err(|_| ApkError::Key("chiffrement impossible".into()))?;
    let mut out = head;
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&data);
    Ok(out)
}

/// Déchiffre une copie de secours ; un mauvais mot de passe et un fichier modifié donnent la même
/// réponse (aucun indice).
pub fn open(file: &[u8], password: &str) -> Result<Vec<u8>, ApkError> {
    let not_backup = || ApkError::Key("ce fichier n'est pas une copie de clé de Forge".into());
    let rest = file.strip_prefix(BACKUP_MAGIC).ok_or_else(not_backup)?;
    if rest.first() != Some(&BACKUP_VERSION)
        || rest.len() < 1 + 4 + SALT_LEN + NONCE_LEN + 16
        || file.len() > 64 * 1024
    {
        return Err(not_backup());
    }
    let rounds = u32::from_be_bytes(rest[1..5].try_into().expect("4 octets"));
    if !(MIN_ROUNDS..=MAX_ROUNDS).contains(&rounds) {
        return Err(not_backup());
    }
    let salt = &rest[5..5 + SALT_LEN];
    let nonce: [u8; NONCE_LEN] = rest[5 + SALT_LEN..5 + SALT_LEN + NONCE_LEN]
        .try_into()
        .expect("12 octets");
    let head = header(rounds, salt);
    let mut data = rest[5 + SALT_LEN + NONCE_LEN..].to_vec();
    let plain = derive(password, salt, rounds)
        .open_in_place(
            Nonce::assume_unique_for_key(nonce),
            Aad::from(&head),
            &mut data,
        )
        .map_err(|_| ApkError::Key("mot de passe incorrect ou fichier abîmé".into()))?;
    let out = plain.to_vec();
    data.iter_mut().for_each(|b| *b = 0);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_797_770_096;

    fn stored() -> StoredKey {
        StoredKey {
            owner: "Camille Aurore".into(),
            created: NOW,
            key: SigningKey::create("Camille Aurore", NOW).unwrap(),
        }
    }

    #[test]
    fn cle_gardee_relue() {
        let s = stored();
        let bytes = s.encode();
        let back = StoredKey::<SigningKey>::decode(&bytes).unwrap();
        assert_eq!(back.owner, "Camille Aurore");
        assert_eq!(back.created, NOW);
        assert_eq!(back.key.certificate_sha256(), s.key.certificate_sha256());
        // Tronquée, allongée, autre format : refusée.
        assert!(StoredKey::<SigningKey>::decode(&bytes[..bytes.len() - 1]).is_err());
        let mut longer = bytes.clone();
        longer.push(0);
        assert!(StoredKey::<SigningKey>::decode(&longer).is_err());
        assert!(StoredKey::<SigningKey>::decode(b"FCLE\x02").is_err());
        // Une clé privée qui ne va pas avec le certificat : refusée.
        let other = stored();
        let mut m = b"FCLE".to_vec();
        m.push(STORED_VERSION);
        m.extend_from_slice(&NOW.to_be_bytes());
        part(&mut m, b"Camille");
        part(&mut m, s.key.pkcs8());
        part(&mut m, other.key.certificate());
        assert!(StoredKey::<SigningKey>::decode(&m).is_err());
    }

    #[test]
    fn deux_cles_dans_une_copie() {
        let main = stored();
        let key = crate::upload_key::tests::key();
        let google = StoredKey {
            owner: main.owner.clone(),
            created: NOW + 60,
            key: UploadKey::from_parts(key.pkcs8(), key.certificate()).unwrap(),
        };
        // Sans clé Google Play : la même copie qu'avant.
        assert_eq!(encode_keys(&main, None), main.encode());
        assert!(decode_keys(&main.encode()).unwrap().1.is_none());
        let both = encode_keys(&main, Some(&google));
        let (a, b) = decode_keys(&both).unwrap();
        let b = b.unwrap();
        assert_eq!(a.key.certificate_sha256(), main.key.certificate_sha256());
        assert_eq!(b.key.certificate_sha256(), key.certificate_sha256());
        assert_eq!(b.created, NOW + 60);
        // Jamais l'une prise pour l'autre, rien en trop, rien de tronqué.
        assert!(StoredKey::<SigningKey>::decode(&google.encode()).is_err());
        assert!(StoredKey::<UploadKey>::decode(&main.encode()).is_err());
        assert!(decode_keys(&google.encode()).is_err());
        assert!(decode_keys(&both[..both.len() - 1]).is_err());
        assert!(decode_keys(&[&both[..], &[0]].concat()).is_err());
    }

    #[test]
    fn copie_de_secours() {
        let plain = stored().encode();
        // Moins de tours pour l'essai (le vrai fichier en a 600 000).
        let file = seal_with(&plain, "un long mot de passe", MIN_ROUNDS).unwrap();
        assert!(file.starts_with(BACKUP_MAGIC));
        assert!(
            !file
                .windows(plain.len().min(32))
                .any(|w| w == &plain[..plain.len().min(32)]),
            "la clé n'apparaît pas en clair"
        );
        assert_eq!(open(&file, "un long mot de passe").unwrap(), plain);
        // Mauvais mot de passe, fichier modifié : la même réponse.
        let wrong = open(&file, "un autre mot de passe")
            .unwrap_err()
            .to_string();
        let mut tampered = file.clone();
        let last = tampered.len() - 1;
        tampered[last] ^= 1;
        assert_eq!(
            open(&tampered, "un long mot de passe")
                .unwrap_err()
                .to_string(),
            wrong
        );
        // L'en-tête (tours, sel) est protégé aussi.
        let mut salted = file.clone();
        salted[BACKUP_MAGIC.len() + 5] ^= 1;
        assert_eq!(
            open(&salted, "un long mot de passe")
                .unwrap_err()
                .to_string(),
            wrong
        );
        assert!(open(b"autre chose", "un long mot de passe")
            .unwrap_err()
            .to_string()
            .contains("pas une copie"));
        // Deux copies du même contenu ne se ressemblent pas (sel et nonce au hasard).
        assert_ne!(
            seal_with(&plain, "un long mot de passe", MIN_ROUNDS).unwrap(),
            file
        );
        // Mot de passe trop court.
        assert!(seal(&plain, "court")
            .unwrap_err()
            .to_string()
            .contains("trop court"));
    }
}
