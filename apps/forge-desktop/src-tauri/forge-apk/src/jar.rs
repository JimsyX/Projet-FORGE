//! La signature d'un fichier Google Play (14l-3) : celle des archives Java (« JAR »), que Google demande
//! pour un AAB, avec une clé RSA.
//!
//! En clair, trois petits fichiers sont ajoutés dans `META-INF/` :
//! - `MANIFEST.MF` : l'empreinte SHA-256 de chaque fichier de l'archive ;
//! - `FORGE.SF` : l'empreinte de ce premier fichier, en entier et morceau par morceau ;
//! - `FORGE.RSA` : la signature du deuxième, avec le certificat de l'auteur (format PKCS#7).

use crate::key::{sequence, tlv};
use crate::publish::inflate;
use crate::upload_key::{UploadKey, RSA_ENCRYPTION};
use crate::zip::{self, stored, Item};
use crate::{old_signature, ApkError};
use std::collections::BTreeSet;

const MANIFEST: &str = "META-INF/MANIFEST.MF";
const DIGESTS: &str = "META-INF/FORGE.SF";
const SIGNATURE: &str = "META-INF/FORGE.RSA";

/// AlgorithmIdentifier SHA-256 (2.16.840.1.101.3.4.2.1), avec son NULL.
const SHA256: [u8; 15] = [
    0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05, 0x00,
];
/// PKCS#7 : « données signées » (1.2.840.113549.1.7.2) et « données » (…7.1).
const SIGNED_DATA: [u8; 11] = [6, 9, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 1, 7, 2];
const DATA: [u8; 11] = [6, 9, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 1, 7, 1];

fn base64(bytes: &[u8]) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    bytes
        .chunks(3)
        .flat_map(|c| {
            let n = u32::from(c[0]) << 16
                | u32::from(*c.get(1).unwrap_or(&0)) << 8
                | u32::from(*c.get(2).unwrap_or(&0));
            (0..4).map(move |k| {
                if k > c.len() {
                    '='
                } else {
                    LETTERS[(n >> (18 - 6 * k)) as usize & 63] as char
                }
            })
        })
        .collect()
}

fn digest(bytes: &[u8]) -> String {
    base64(ring::digest::digest(&ring::digest::SHA256, bytes).as_ref())
}

/// Une ligne « Nom: valeur », coupée à 72 octets (règle des manifestes Java).
fn line(out: &mut Vec<u8>, name: &str, value: &str) {
    let text = format!("{name}: {value}");
    let (first, mut rest) = text.as_bytes().split_at(text.len().min(70));
    out.extend_from_slice(first);
    while !rest.is_empty() {
        let (part, next) = rest.split_at(rest.len().min(69));
        out.extend_from_slice(b"\r\n ");
        out.extend_from_slice(part);
        rest = next;
    }
    out.extend_from_slice(b"\r\n");
}

/// Les deux fichiers d'empreintes de ces fichiers (dans cet ordre) : `MANIFEST.MF` et `FORGE.SF`.
fn digests(items: &[Item<'_>]) -> Result<(Vec<u8>, Vec<u8>), ApkError> {
    let mut manifest = b"Manifest-Version: 1.0\r\nCreated-By: Forge\r\n\r\n".to_vec();
    let mut sections = Vec::new();
    for item in items {
        let name = &item.entry.name;
        let mut section = Vec::new();
        line(&mut section, "Name", name);
        line(
            &mut section,
            "SHA-256-Digest",
            &digest(&inflate(item, zip::MAX_APK_BYTES)?),
        );
        section.extend_from_slice(b"\r\n");
        manifest.extend_from_slice(&section);
        let mut signed = Vec::new();
        line(&mut signed, "Name", name);
        line(&mut signed, "SHA-256-Digest", &digest(&section));
        signed.extend_from_slice(b"\r\n");
        sections.extend_from_slice(&signed);
    }
    let mut signed = b"Signature-Version: 1.0\r\nCreated-By: Forge\r\n".to_vec();
    line(&mut signed, "SHA-256-Digest-Manifest", &digest(&manifest));
    signed.extend_from_slice(b"\r\n");
    signed.extend_from_slice(&sections);
    Ok((manifest, signed))
}

/// Un élément DER au début de `b` : son contenu et ce qui le suit.
fn der(b: &[u8], tag: u8) -> Option<(&[u8], &[u8])> {
    let (&found, rest) = b.split_first()?;
    let (&length, mut rest) = rest.split_first()?;
    let mut size = usize::from(length);
    if length & 0x80 != 0 {
        let count = usize::from(length & 0x7f);
        if count == 0 || count > 3 {
            return None;
        }
        size = rest
            .get(..count)?
            .iter()
            .fold(0, |n, &x| n << 8 | usize::from(x));
        rest = &rest[count..];
    }
    (found == tag && size <= rest.len()).then(|| rest.split_at(size))
}

/// Le numéro de série et l'émetteur d'un certificat (tels quels, DER) : ils le désignent dans la signature.
fn issuer_and_serial(certificate: &[u8]) -> Option<Vec<u8>> {
    let (inside, _) = der(certificate, 0x30)?;
    let (tbs, _) = der(inside, 0x30)?;
    let (_, after_version) = der(tbs, 0xa0)?;
    let (serial, rest) = der(after_version, 0x02)?;
    let (_, rest) = der(rest, 0x30)?; // algorithme
    let (issuer, _) = der(rest, 0x30)?;
    Some(sequence(&[&tlv(0x30, issuer), &tlv(0x02, serial)]))
}

/// La signature PKCS#7 de `content` (détachée : le contenu n'est pas répété), sans attributs ajoutés, comme
/// l'outil officiel d'Android (`apksigner`).
fn pkcs7(content: &[u8], key: &UploadKey) -> Result<Vec<u8>, ApkError> {
    let who = issuer_and_serial(key.certificate())
        .ok_or_else(|| ApkError::Key("certificat illisible".into()))?;
    let version = tlv(0x02, &[1]);
    let signer = sequence(&[
        &version,
        &who,
        &SHA256,
        &RSA_ENCRYPTION,
        &tlv(0x04, &key.sign(content)?),
    ]);
    let signed_data = sequence(&[
        &version,
        &tlv(0x31, &SHA256),
        &sequence(&[&DATA]),
        &tlv(0xa0, key.certificate()),
        &tlv(0x31, &signer),
    ]);
    Ok(sequence(&[&SIGNED_DATA, &tlv(0xa0, &signed_data)]))
}

/// Range ces fichiers dans une archive signée par `key` ; le résultat est vérifié avant d'être rendu.
pub(crate) fn sign(items: &[Item<'_>], key: &UploadKey) -> Result<Vec<u8>, ApkError> {
    if items.iter().any(|i| old_signature(&i.entry.name)) {
        return Err(ApkError::bad("ce fichier est déjà signé"));
    }
    let (manifest, signed) = digests(items)?;
    let signature = pkcs7(&signed, key)?;
    let mut all = Vec::with_capacity(items.len() + 3);
    for (name, data) in [
        (MANIFEST, &manifest),
        (DIGESTS, &signed),
        (SIGNATURE, &signature),
    ] {
        all.push(Item {
            entry: stored(name, data)?,
            data,
        });
    }
    all.extend_from_slice(items);
    let (file, _) = zip::write(&all)?;
    verify(&file, key)?;
    Ok(file)
}

/// Vérifie une archive signée par **cette** clé : chaque fichier a son empreinte, aucun n'est en trop, et
/// la signature est la bonne.
pub(crate) fn verify(file: &[u8], key: &UploadKey) -> Result<(), ApkError> {
    let layout = zip::layout(file)?;
    let (_, items) = zip::read(file, layout.central_directory)?;
    let (signature_files, contents): (Vec<_>, Vec<_>) = items
        .into_iter()
        .partition(|i| old_signature(&i.entry.name));
    let names: BTreeSet<&str> = signature_files
        .iter()
        .map(|i| i.entry.name.as_str())
        .collect();
    if names != BTreeSet::from([MANIFEST, DIGESTS, SIGNATURE]) {
        return Err(ApkError::NotSigned("signature de Forge absente".into()));
    }
    let read = |name: &str| {
        let item = signature_files.iter().find(|i| i.entry.name == name);
        inflate(item.expect("trouvé plus haut"), zip::MAX_APK_BYTES)
    };
    let (manifest, signed) = digests(&contents)?;
    if read(MANIFEST)? != manifest || read(DIGESTS)? != signed {
        return Err(ApkError::Tampered(
            "un fichier a changé depuis la signature".into(),
        ));
    }
    // Avec RSA, signer deux fois la même chose donne la même signature : le fichier entier se compare.
    let block = read(SIGNATURE)?;
    let start = block
        .len()
        .saturating_sub(crate::upload_key::UPLOAD_KEY_BITS / 8);
    key.verify(&signed, &block[start..])?;
    if block != pkcs7(&signed, key)? {
        return Err(ApkError::Tampered(
            "la signature n'est pas celle de cette clé".into(),
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::upload_key::tests::key;

    fn item<'a>(name: &str, data: &'a [u8]) -> Item<'a> {
        Item {
            entry: stored(name, data).unwrap(),
            data,
        }
    }

    #[test]
    fn base64_et_lignes_coupees() {
        for (bytes, text) in [
            ("", ""),
            ("f", "Zg=="),
            ("fo", "Zm8="),
            ("foo", "Zm9v"),
            ("foobar", "Zm9vYmFy"),
        ] {
            assert_eq!(base64(bytes.as_bytes()), text);
        }
        assert_eq!(base64(&[0xfb, 0xff]), "+/8=");
        let mut out = Vec::new();
        line(&mut out, "Name", &"a".repeat(140));
        let lines: Vec<&[u8]> = out.split(|&b| b == b'\n').collect();
        assert!(
            lines.iter().all(|l| l.len() <= 71),
            "72 octets avec la fin de ligne"
        );
        assert!(lines[1].starts_with(b" a") && out.ends_with(b"\r\n"));
        let text = String::from_utf8(out).unwrap().replace("\r\n ", "");
        assert_eq!(text, format!("Name: {}\r\n", "a".repeat(140)));
    }

    #[test]
    fn signe_puis_refuse_toute_modification() {
        let long = format!("base/assets/{}.txt", "long/".repeat(30));
        let items = [
            item("BundleConfig.pb", b"reglages"),
            item(&long, b"un fichier"),
            item("base/vide", b""),
        ];
        let file = sign(&items, key()).unwrap();
        verify(&file, key()).unwrap();
        assert_eq!(
            sign(&items, key()).unwrap(),
            file,
            "le même contenu donne le même fichier"
        );
        assert!(
            sign(&crate::read_apk(&file).unwrap(), key()).is_err(),
            "déjà signé"
        );
        // Un fichier changé, ajouté ou retiré : refusé.
        let rebuilt = |change: &dyn Fn(&mut Vec<Item<'_>>)| {
            let mut all = crate::read_apk(&file).unwrap();
            change(&mut all);
            verify(&zip::write(&all).unwrap().0, key())
                .unwrap_err()
                .to_string()
        };
        assert!(rebuilt(&|all| all[4] = item(&long, b"un autre")).contains("a changé"));
        assert!(rebuilt(&|all| all.push(item("base/ajout", b"x"))).contains("a changé"));
        assert!(rebuilt(&|all| drop(all.pop())).contains("a changé"));
        assert!(rebuilt(&|all| drop(all.remove(2))).contains("absente"));
        // La signature d'une autre clé : refusée.
        let other = UploadKey::create("Quelqu'un d'autre", crate::upload_key::tests::NOW).unwrap();
        assert!(verify(&file, &other)
            .unwrap_err()
            .to_string()
            .contains("signature"));
    }
}
