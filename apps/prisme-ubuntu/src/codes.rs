//! Les calculs de sécurité, les mêmes que Shield sur Android (`Codes.java`) : une copie de secours faite sur
//! l'un s'ouvre sur l'autre. Aucun algorithme maison.

use aes_gcm::{
    aead::{Aead, KeyInit, Payload},
    Aes256Gcm, Nonce,
};
use hmac::{Hmac, Mac};
use sha1::Sha1;
use sha2::{Digest, Sha256};

const ALPHABET: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP: u64 = 30;
const MAGIC: &[u8; 8] = b"PRISME01";
const ROUNDS: u32 = 600_000;

pub fn random<const N: usize>() -> [u8; N] {
    let mut b = [0; N];
    getrandom::fill(&mut b).expect("le hasard du système répond toujours");
    b
}

pub fn base32(data: &[u8]) -> String {
    let (mut out, mut bits, mut left) = (String::new(), 0u32, 0);
    for b in data {
        bits = (bits << 8) | u32::from(*b);
        left += 8;
        while left >= 5 {
            left -= 5;
            out.push(ALPHABET[(bits >> left) as usize & 31] as char);
        }
        bits &= (1 << left) - 1;
    }
    if left > 0 {
        out.push(ALPHABET[(bits << (5 - left)) as usize & 31] as char);
    }
    out
}

/// Le code à six chiffres d'un moment donné (RFC 6238).
pub fn code(secret: &[u8], step: u64) -> String {
    let mut mac =
        <Hmac<Sha1> as KeyInit>::new_from_slice(secret).expect("toute longueur de clé convient");
    mac.update(&step.to_be_bytes());
    let h = mac.finalize().into_bytes();
    let at = (h[19] & 15) as usize;
    let n = u32::from_be_bytes([h[at], h[at + 1], h[at + 2], h[at + 3]]) & 0x7fff_ffff;
    format!("{:06}", n % 1_000_000)
}

/// Le moment auquel ce code correspond. Un code déjà utilisé (`last`) ne sert pas deux fois.
pub fn matching(secret: &[u8], typed: &str, seconds: u64, last: u64) -> Option<u64> {
    let clean: String = typed.chars().filter(|c| !c.is_whitespace()).collect();
    let now = seconds / STEP;
    (now.saturating_sub(1)..=now + 1)
        .find(|step| *step > last && same(&code(secret, *step), &clean))
}

/// Un code de secours : 50 bits au hasard, écrits « ABCDE-FGHIJ ».
pub fn recovery() -> String {
    let s = base32(&random::<7>());
    format!("{}-{}", &s[..5], &s[5..10])
}

/// On ne garde que l'empreinte d'un code de secours.
pub fn print(id: &str, recovery: &str) -> String {
    let clean: String = recovery
        .to_uppercase()
        .chars()
        .filter(|c| matches!(c, 'A'..='Z' | '2'..='7'))
        .collect();
    base32(&Sha256::digest(format!("{id}:{clean}")))
}

pub fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |d, (x, y)| d | (x ^ y)) == 0
}

/// Ce qui ne va pas dans le code que tu choisis.
pub fn weak(code: &str) -> Option<&'static str> {
    let d = code.as_bytes();
    if !(6..=12).contains(&d.len()) || !d.iter().all(u8::is_ascii_digit) {
        return Some("Ton code Shield : entre 6 et 12 chiffres.");
    }
    // 000000, 123456, 987654 : les premiers qu'on essaie.
    let step = i16::from(d[1]) - i16::from(d[0]);
    let regular = d
        .windows(2)
        .all(|w| i16::from(w[1]) - i16::from(w[0]) == step);
    (regular && step.abs() <= 1).then_some("Ce code est trop facile à deviner.")
}

/// L'empreinte de ton code : lente exprès, et différente pour chaque compte.
pub fn pin(code: &str, salt: &[u8]) -> String {
    base32(&pbkdf2::pbkdf2_hmac_array::<Sha256, 32>(
        code.as_bytes(),
        salt,
        100_000,
    ))
}

pub fn encrypt(key: &[u8; 32], plain: &[u8], aad: &[u8]) -> Vec<u8> {
    let iv = random::<12>();
    let body = Aes256Gcm::new(key.into())
        .encrypt(&Nonce::from(iv), Payload { msg: plain, aad })
        .expect("le chiffrement d'un petit fichier ne peut pas échouer");
    [&iv[..], &body].concat()
}

pub fn decrypt(key: &[u8; 32], sealed: &[u8], aad: &[u8]) -> Option<Vec<u8>> {
    let (iv, msg) = sealed.split_first_chunk::<12>()?;
    Aes256Gcm::new(key.into())
        .decrypt(&Nonce::from(*iv), Payload { msg, aad })
        .ok()
}

fn key(phrase: &str, salt: &[u8]) -> [u8; 32] {
    pbkdf2::pbkdf2_hmac_array::<Sha256, 32>(phrase.as_bytes(), salt, ROUNDS)
}

pub fn is_sealed(file: &[u8]) -> bool {
    file.starts_with(MAGIC)
}

/// Ferme une copie de secours avec ta phrase de passe (PBKDF2, puis AES-256-GCM).
pub fn seal(plain: &[u8], phrase: &str) -> Vec<u8> {
    let salt = random::<16>();
    [
        &MAGIC[..],
        &salt,
        &encrypt(&key(phrase, &salt), plain, MAGIC),
    ]
    .concat()
}

pub fn unseal(file: &[u8], phrase: &str) -> Result<Vec<u8>, String> {
    let (salt, body) = file
        .strip_prefix(MAGIC)
        .and_then(|rest| rest.split_first_chunk::<16>())
        .ok_or("Ce fichier n’est pas une copie de secours de Prisme.")?;
    decrypt(&key(phrase, salt), body, MAGIC)
        .ok_or("Phrase de passe incorrecte, ou fichier abîmé.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_official_examples_come_out() {
        // RFC 6238, annexe B (les six derniers chiffres), et RFC 4648.
        let secret = b"12345678901234567890";
        for (at, wanted) in [
            (59, "287082"),
            (1_111_111_109, "081804"),
            (2_000_000_000, "279037"),
        ] {
            assert_eq!(code(secret, at / 30), wanted);
        }
        assert_eq!(base32(b"foobar"), "MZXW6YTBOI");
        assert_eq!(base32(b"fo"), "MZXQ");
    }

    #[test]
    fn a_code_works_once_and_not_for_long() {
        let secret = random::<20>();
        let typed = code(&secret, 100);
        assert_eq!(matching(&secret, &format!(" {typed}"), 3000, 0), Some(100));
        assert_eq!(matching(&secret, &typed, 3000, 100), None);
        assert_eq!(matching(&secret, &typed, 3000 + 90, 0), None);
        assert_eq!(matching(&secret, "", 3000, 0), None);
    }

    /// La même empreinte que dans `Codes.java`.
    #[test]
    fn a_chosen_code_has_the_same_print_everywhere() {
        assert_eq!(
            pin("271828", b"0123456789abcdef"),
            "V3Q6CNMPHXZXZ2QU4WVVENNSSKFXKPCXZKJ3TRBD4YKBVIJN6NOA"
        );
        for bad in ["", "12345", "1234567890123", "000000", "123456", "987654"] {
            assert!(weak(bad).is_some(), "{bad}");
        }
        assert!(weak("271828").is_none() && weak("112233").is_none());
    }

    /// Faite par `Codes.java` (Android) ; celle d'ici s'ouvre là-bas (`CodesTest.java`).
    const FROM_ANDROID: &str = "UFJJU01FMDEVf7QE5anpK20M+TMc/tf2v9siHERgViuW02We4DhbCgTeO8HSwup3fdql8U3/hmlvNZ6zitnh27VkJwlceA==";

    #[test]
    fn a_backup_made_on_android_opens_here() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let sealed = STANDARD.decode(FROM_ANDROID).unwrap();
        let plain = unseal(&sealed, "une phrase assez longue, été").unwrap();
        assert_eq!(plain, "Écrit sur Android".as_bytes());
    }

    #[test]
    fn a_backup_opens_only_with_its_phrase() {
        let sealed = seal("œufs".as_bytes(), "une phrase assez longue");
        assert!(is_sealed(&sealed));
        assert_eq!(
            unseal(&sealed, "une phrase assez longue").unwrap(),
            "œufs".as_bytes()
        );
        assert!(unseal(&sealed, "une autre phrase").is_err());
        let mut bent = sealed.clone();
        *bent.last_mut().unwrap() ^= 1;
        assert!(unseal(&bent, "une phrase assez longue").is_err());
        assert!(unseal(b"PRISME01", "x").is_err());
    }
}
