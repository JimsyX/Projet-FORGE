//! La clé d'envoi pour Google Play : une clé RSA de 2048 bits et son certificat (14l-3).
//!
//! En clair : Google Play demande une clé RSA, alors que la clé de publication de Forge est d'une autre
//! famille (ECDSA). Cette deuxième clé prouve à Google que le fichier envoyé vient bien de l'auteur ;
//! Google signe ensuite lui-même l'application que les joueurs installent. Perdue, elle se remplace :
//! c'est une demande à faire à Google, dans la Play Console.
//!
//! La brique `rsa` sert **seulement à créer** la clé (tirer deux grands nombres premiers au hasard) : `ring`
//! ne sait pas le faire. Signer passe toujours par `ring`, comme le reste de Forge. Il faut `rsa` 0.10 ou
//! plus : les versions d'avant avaient un défaut connu (RUSTSEC-2023-0071, « Marvin » : le temps mis à
//! signer ou à déchiffrer pouvait trahir la clé).

use crate::key::{contains, hex, owner_name, self_signed, sequence, tlv};
use crate::ApkError;
use ring::rand::{SecureRandom, SystemRandom};
use ring::signature::{
    RsaKeyPair, UnparsedPublicKey, RSA_PKCS1_2048_8192_SHA256, RSA_PKCS1_SHA256,
};
use rsa::pkcs8::EncodePrivateKey;
use rsa::rand_core::{TryCryptoRng, TryRng};
use std::convert::Infallible;

/// Le minimum de Google Play, et la taille que propose l'outil officiel d'Android (Android Studio).
pub const UPLOAD_KEY_BITS: usize = 2048;

/// AlgorithmIdentifier sha256WithRSAEncryption (1.2.840.113549.1.1.11), avec son NULL.
const RSA_SHA256: [u8; 15] = [
    0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b, 0x05, 0x00,
];
/// AlgorithmIdentifier rsaEncryption (1.2.840.113549.1.1.1), avec son NULL.
pub(crate) const RSA_ENCRYPTION: [u8; 15] = [
    0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
];

/// Le hasard du système (celui de `ring`), donné à la brique `rsa`.
struct SystemChance(SystemRandom);

impl TryRng for SystemChance {
    type Error = Infallible;
    fn try_next_u32(&mut self) -> Result<u32, Infallible> {
        let mut b = [0; 4];
        self.try_fill_bytes(&mut b)?;
        Ok(u32::from_le_bytes(b))
    }
    fn try_next_u64(&mut self) -> Result<u64, Infallible> {
        let mut b = [0; 8];
        self.try_fill_bytes(&mut b)?;
        Ok(u64::from_le_bytes(b))
    }
    fn try_fill_bytes(&mut self, out: &mut [u8]) -> Result<(), Infallible> {
        // Sans hasard, aucune clé : jamais de valeur devinable à la place.
        self.0.fill(out).expect("hasard du système");
        Ok(())
    }
}
impl TryCryptoRng for SystemChance {}

pub struct UploadKey {
    pkcs8: Vec<u8>,
    certificate: Vec<u8>,
    pair: RsaKeyPair,
}

impl std::fmt::Debug for UploadKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Jamais la clé privée : seulement l'empreinte publique.
        write!(
            f,
            "UploadKey {{ certificat: {} }}",
            self.certificate_sha256()
        )
    }
}

impl Drop for UploadKey {
    fn drop(&mut self) {
        self.pkcs8.iter_mut().for_each(|b| *b = 0);
    }
}

fn pair_of(pkcs8: &[u8], unreadable: &str) -> Result<RsaKeyPair, ApkError> {
    RsaKeyPair::from_pkcs8(pkcs8).map_err(|_| ApkError::Key(unreadable.into()))
}

fn sign_with(pair: &RsaKeyPair, message: &[u8]) -> Result<Vec<u8>, ApkError> {
    let mut signature = vec![0; pair.public().modulus_len()];
    pair.sign(
        &RSA_PKCS1_SHA256,
        &SystemRandom::new(),
        message,
        &mut signature,
    )
    .map_err(|_| ApkError::Key("la signature a échoué".into()))?;
    Ok(signature)
}

/// La clé publique (SubjectPublicKeyInfo, DER).
fn public_key_info(pair: &RsaKeyPair) -> Vec<u8> {
    let bits = [&[0u8][..], pair.public().as_ref()].concat();
    sequence(&[&RSA_ENCRYPTION, &tlv(0x03, &bits)])
}

impl UploadKey {
    /// Crée une **nouvelle** clé (au hasard du système) et son certificat au nom de `owner`.
    /// Prend une fraction de seconde sur un ordinateur, quelques secondes sur un petit téléphone.
    pub fn create(owner: &str, now: i64) -> Result<Self, ApkError> {
        let owner = owner_name(owner)?;
        // Ces deux valeurs s'effacent toutes seules de la mémoire à la fin.
        let private = rsa::PrivateKey::new(&mut SystemChance(SystemRandom::new()), UPLOAD_KEY_BITS)
            .map_err(|_| ApkError::Key("le système n'a pas pu créer la clé".into()))?;
        let document = private
            .to_pkcs8_der()
            .map_err(|_| ApkError::Key("clé créée illisible".into()))?;
        let pair = pair_of(document.as_bytes(), "clé créée illisible")?;
        let certificate = self_signed(&owner, now, &RSA_SHA256, &public_key_info(&pair), |tbs| {
            sign_with(&pair, tbs)
        })?;
        Ok(Self {
            pkcs8: document.as_bytes().to_vec(),
            certificate,
            pair,
        })
    }

    /// Reprend une clé gardée (coffre-fort) : la clé privée PKCS#8 et son certificat, qui doivent aller
    /// ensemble.
    pub fn from_parts(pkcs8: &[u8], certificate: &[u8]) -> Result<Self, ApkError> {
        let pair = pair_of(pkcs8, "clé Google Play gardée illisible")?;
        if !contains(certificate, &public_key_info(&pair)) {
            return Err(ApkError::Key(
                "le certificat ne correspond pas à cette clé".into(),
            ));
        }
        Ok(Self {
            pkcs8: pkcs8.to_vec(),
            certificate: certificate.to_vec(),
            pair,
        })
    }

    /// La clé privée (PKCS#8), **seulement** pour la ranger dans le coffre-fort.
    pub fn pkcs8(&self) -> &[u8] {
        &self.pkcs8
    }

    /// Le certificat (public, DER).
    pub fn certificate(&self) -> &[u8] {
        &self.certificate
    }

    /// L'empreinte SHA-256 du certificat, en hexadécimal : publique, c'est celle que montre Google.
    pub fn certificate_sha256(&self) -> String {
        hex(ring::digest::digest(&ring::digest::SHA256, &self.certificate).as_ref())
    }

    pub(crate) fn sign(&self, message: &[u8]) -> Result<Vec<u8>, ApkError> {
        sign_with(&self.pair, message)
    }

    pub(crate) fn verify(&self, message: &[u8], signature: &[u8]) -> Result<(), ApkError> {
        UnparsedPublicKey::new(&RSA_PKCS1_2048_8192_SHA256, self.pair.public().as_ref())
            .verify(message, signature)
            .map_err(|_| ApkError::Tampered("signature invalide".into()))
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::sync::OnceLock;

    pub(crate) const NOW: i64 = 1_797_770_096;

    /// Une clé jetable, la même pour tous les essais (en créer une prend du temps).
    pub(crate) fn key() -> &'static UploadKey {
        static KEY: OnceLock<UploadKey> = OnceLock::new();
        KEY.get_or_init(|| UploadKey::create("Essai (clé jetable)", NOW).unwrap())
    }

    #[test]
    fn cle_rsa_creee_relue_et_utilisable() {
        let key = key();
        assert_eq!(key.pair.public().modulus_len() * 8, UPLOAD_KEY_BITS);
        let again = UploadKey::from_parts(key.pkcs8(), key.certificate()).unwrap();
        assert_eq!(again.certificate_sha256(), key.certificate_sha256());
        let signature = again.sign(b"un jeu").unwrap();
        key.verify(b"un jeu", &signature).unwrap();
        assert!(key.verify(b"un autre jeu", &signature).is_err());
        // Le certificat est signé par la clé elle-même (sa fin : la signature de ce qui précède).
        let certificate = key.certificate();
        let signature = &certificate[certificate.len() - UPLOAD_KEY_BITS / 8..];
        let tbs_length = 4 + u16::from_be_bytes([certificate[6], certificate[7]]) as usize;
        key.verify(&certificate[4..4 + tbs_length], signature)
            .unwrap();
        // Rien de secret dans ce qu'on peut afficher.
        assert_eq!(
            format!("{key:?}"),
            format!("UploadKey {{ certificat: {} }}", key.certificate_sha256())
        );
    }

    #[test]
    fn refuse_une_cle_qui_ne_va_pas() {
        let key = key();
        let other = crate::SigningKey::create("Essai", NOW).unwrap();
        assert!(UploadKey::from_parts(key.pkcs8(), other.certificate()).is_err());
        assert!(UploadKey::from_parts(other.pkcs8(), other.certificate()).is_err());
        assert!(UploadKey::from_parts(b"", key.certificate()).is_err());
        assert!(UploadKey::create("", NOW).is_err());
    }
}
