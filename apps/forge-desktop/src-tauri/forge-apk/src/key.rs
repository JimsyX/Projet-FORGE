//! La clé de publication : une clé ECDSA P-256 et son certificat X.509 « auto-signé ».
//!
//! En clair : c'est la **signature de l'auteur** d'une application. Android vérifie qu'une mise à
//! jour porte la même signature que la version installée. La partie privée ne quitte jamais le
//! backend : elle n'est ni affichée, ni écrite dans un journal ([`SigningKey`] masque son contenu).
//! Seule l'**empreinte** du certificat (publique) peut être montrée.

use crate::ApkError;
use ring::rand::{SecureRandom, SystemRandom};
use ring::signature::{
    EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_ASN1, ECDSA_P256_SHA256_ASN1_SIGNING,
};

/// Durée de validité du certificat (Google Play demande au moins jusqu'en 2033).
pub const VALIDITY_YEARS: i64 = 30;
pub const MAX_OWNER_CHARS: usize = 64;

/// En-tête DER d'une clé publique P-256 (SubjectPublicKeyInfo), suivi du point de 65 octets.
const SPKI_P256_PREFIX: [u8; 26] = [
    0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a,
    0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
];
/// AlgorithmIdentifier ecdsa-with-SHA256 (1.2.840.10045.4.3.2).
const ECDSA_SHA256: [u8; 12] = [
    0x30, 0x0a, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02,
];

pub struct SigningKey {
    pkcs8: Vec<u8>,
    certificate: Vec<u8>,
    pair: EcdsaKeyPair,
}

impl std::fmt::Debug for SigningKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Jamais la clé privée : seulement l'empreinte publique.
        write!(
            f,
            "SigningKey {{ certificat: {} }}",
            self.certificate_sha256()
        )
    }
}

impl Drop for SigningKey {
    fn drop(&mut self) {
        self.pkcs8.iter_mut().for_each(|b| *b = 0);
    }
}

impl SigningKey {
    /// Crée une **nouvelle** clé (au hasard du système) et son certificat au nom de `owner`.
    /// `now` : l'heure (secondes depuis 1970), début de validité du certificat.
    pub fn create(owner: &str, now: i64) -> Result<Self, ApkError> {
        let owner = owner_name(owner)?;
        let rng = SystemRandom::new();
        let pkcs8 = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, &rng)
            .map_err(|_| ApkError::Key("le système n'a pas pu créer la clé".into()))?;
        let pair = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, pkcs8.as_ref(), &rng)
            .map_err(|_| ApkError::Key("clé créée illisible".into()))?;
        let public_key = public_key_info(pair.public_key().as_ref());
        let certificate = self_signed(&owner, now, &ECDSA_SHA256, &public_key, |tbs| {
            pair.sign(&rng, tbs)
                .map(|s| s.as_ref().to_vec())
                .map_err(|_| ApkError::Key("le certificat n'a pas pu être signé".into()))
        })?;
        Ok(Self {
            pkcs8: pkcs8.as_ref().to_vec(),
            certificate,
            pair,
        })
    }

    /// Reprend une clé gardée (coffre-fort) : la clé privée PKCS#8 et son certificat, qui doivent aller
    /// ensemble.
    pub fn from_parts(pkcs8: &[u8], certificate: &[u8]) -> Result<Self, ApkError> {
        let rng = SystemRandom::new();
        let pair = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, pkcs8, &rng)
            .map_err(|_| ApkError::Key("clé gardée illisible".into()))?;
        let key = Self {
            pkcs8: pkcs8.to_vec(),
            certificate: certificate.to_vec(),
            pair,
        };
        if !contains(certificate, &key.public_key_info()) {
            return Err(ApkError::Key(
                "le certificat ne correspond pas à cette clé".into(),
            ));
        }
        Ok(key)
    }

    /// La clé privée (PKCS#8), **seulement** pour la ranger dans le coffre-fort.
    pub fn pkcs8(&self) -> &[u8] {
        &self.pkcs8
    }

    /// Le certificat (public, DER).
    pub fn certificate(&self) -> &[u8] {
        &self.certificate
    }

    /// L'empreinte SHA-256 du certificat, en hexadécimal : publique, elle identifie l'auteur.
    pub fn certificate_sha256(&self) -> String {
        hex(ring::digest::digest(&ring::digest::SHA256, &self.certificate).as_ref())
    }

    /// La clé publique (SubjectPublicKeyInfo, DER).
    pub fn public_key_info(&self) -> Vec<u8> {
        public_key_info(self.pair.public_key().as_ref())
    }

    pub(crate) fn sign(&self, message: &[u8]) -> Result<Vec<u8>, ApkError> {
        let rng = SystemRandom::new();
        self.pair
            .sign(&rng, message)
            .map(|s| s.as_ref().to_vec())
            .map_err(|_| ApkError::Key("la signature a échoué".into()))
    }
}

pub(crate) fn public_key_info(point: &[u8]) -> Vec<u8> {
    let mut out = SPKI_P256_PREFIX.to_vec();
    out.extend_from_slice(point);
    out
}

/// Vérifie une signature ECDSA P-256 / SHA-256 avec une clé publique (SubjectPublicKeyInfo).
pub(crate) fn verify(spki: &[u8], message: &[u8], signature: &[u8]) -> Result<(), ApkError> {
    let point = spki
        .strip_prefix(&SPKI_P256_PREFIX[..])
        .filter(|p| p.len() == 65)
        .ok_or_else(|| {
            ApkError::NotSigned(
                "clé publique d'un type non pris en charge (seulement ECDSA P-256)".into(),
            )
        })?;
    ring::signature::UnparsedPublicKey::new(&ECDSA_P256_SHA256_ASN1, point)
        .verify(message, signature)
        .map_err(|_| ApkError::Tampered("signature invalide".into()))
}

pub(crate) fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    !needle.is_empty() && haystack.windows(needle.len()).any(|w| w == needle)
}

pub(crate) fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub(crate) fn owner_name(owner: &str) -> Result<String, ApkError> {
    let owner = owner.trim();
    if owner.is_empty()
        || owner.chars().count() > MAX_OWNER_CHARS
        || owner.chars().any(|c| c.is_control())
    {
        return Err(ApkError::Key(format!(
            "le nom de l'auteur doit faire de 1 à {MAX_OWNER_CHARS} caractères"
        )));
    }
    Ok(owner.to_string())
}

// --- DER (le format binaire des certificats), écrit à la main : seulement ce qu'il faut. ---

pub(crate) fn tlv(tag: u8, content: &[u8]) -> Vec<u8> {
    let mut out = vec![tag];
    let len = content.len();
    if len < 0x80 {
        out.push(len as u8);
    } else {
        let bytes: Vec<u8> = len
            .to_be_bytes()
            .into_iter()
            .skip_while(|&b| b == 0)
            .collect();
        out.push(0x80 | bytes.len() as u8);
        out.extend_from_slice(&bytes);
    }
    out.extend_from_slice(content);
    out
}

pub(crate) fn sequence(parts: &[&[u8]]) -> Vec<u8> {
    tlv(0x30, &parts.concat())
}

/// Un nom « CN=<owner>, O=Forge ».
fn name(owner: &str) -> Vec<u8> {
    let attribute = |oid: &[u8], value: &str| {
        tlv(
            0x31,
            &sequence(&[&tlv(0x06, oid), &tlv(0x0c, value.as_bytes())]),
        )
    };
    sequence(&[
        &attribute(&[0x55, 0x04, 0x03], owner),
        &attribute(&[0x55, 0x04, 0x0a], "Forge"),
    ])
}

/// Jour civil (année, mois, jour) d'un nombre de jours depuis 1970 (algorithme de H. Hinnant).
fn civil(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

/// Date ASN.1 : UTCTime jusqu'en 2049, GeneralizedTime ensuite (règle des certificats X.509).
fn time(year: i64, month: u32, day: u32, seconds_of_day: i64) -> Vec<u8> {
    let (h, mi, s) = (
        seconds_of_day / 3600,
        seconds_of_day % 3600 / 60,
        seconds_of_day % 60,
    );
    if (1950..2050).contains(&year) {
        tlv(
            0x17,
            format!("{:02}{month:02}{day:02}{h:02}{mi:02}{s:02}Z", year % 100).as_bytes(),
        )
    } else {
        tlv(
            0x18,
            format!("{year:04}{month:02}{day:02}{h:02}{mi:02}{s:02}Z").as_bytes(),
        )
    }
}

pub(crate) fn validity(now: i64) -> Vec<u8> {
    let (days, secs) = (now.div_euclid(86_400), now.rem_euclid(86_400));
    let (y, m, d) = civil(days);
    // 29 février + 30 ans → 28 février.
    let end_day = if m == 2 && d == 29 { 28 } else { d };
    sequence(&[
        &time(y, m, d, secs),
        &time(y + VALIDITY_YEARS, m, end_day, secs),
    ])
}

/// Le certificat X.509 « auto-signé » d'une clé : au nom de `owner`, valable [`VALIDITY_YEARS`] ans.
/// `algorithm` : comment il est signé (AlgorithmIdentifier) ; `public_key` : la clé publique (DER).
pub(crate) fn self_signed(
    owner: &str,
    now: i64,
    algorithm: &[u8],
    public_key: &[u8],
    sign: impl FnOnce(&[u8]) -> Result<Vec<u8>, ApkError>,
) -> Result<Vec<u8>, ApkError> {
    let mut serial = [0u8; 16];
    SystemRandom::new()
        .fill(&mut serial)
        .map_err(|_| ApkError::Key("hasard du système indisponible".into()))?;
    // Numéro de série positif et non nul.
    serial[0] &= 0x7f;
    serial[0] |= 0x01;
    let subject = name(owner);
    let tbs = sequence(&[
        &tlv(0xa0, &tlv(0x02, &[2])), // version 3
        &tlv(0x02, &serial),
        algorithm,
        &subject,
        &validity(now),
        &subject,
        public_key,
    ]);
    let mut bits = vec![0u8];
    bits.extend_from_slice(&sign(&tbs)?);
    Ok(sequence(&[&tbs, algorithm, &tlv(0x03, &bits)]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calendrier() {
        assert_eq!(civil(0), (1970, 1, 1));
        assert_eq!(civil(19_723), (2024, 1, 1));
        assert_eq!(civil(19_782), (2024, 2, 29));
        assert_eq!(civil(-1), (1969, 12, 31));
    }

    #[test]
    fn dates_du_certificat() {
        // 20/12/2026 12:34:56 → jusqu'au 20/12/2056 (UTCTime, avant 2050 : GeneralizedTime après).
        let v = validity(1_797_770_096);
        assert_eq!(&v[2..4], &[0x17, 13]);
        assert_eq!(&v[4..17], b"261220123456Z");
        assert_eq!(&v[17..19], &[0x18, 15]);
        assert_eq!(&v[19..], b"20561220123456Z");
        // 29/02/2024 → 28/02/2054.
        let leap = validity(19_782 * 86_400);
        assert!(contains(&leap, b"20540228000000Z"));
    }

    #[test]
    fn longueurs_der() {
        assert_eq!(tlv(0x04, &[1, 2]), vec![0x04, 2, 1, 2]);
        let long = tlv(0x04, &[0; 200]);
        assert_eq!(&long[..3], &[0x04, 0x81, 200]);
        let longer = tlv(0x04, &[0; 300]);
        assert_eq!(&longer[..4], &[0x04, 0x82, 0x01, 0x2c]);
    }
}
