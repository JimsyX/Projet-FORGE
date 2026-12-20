//! Le schéma de signature v2 d'Android (« APK Signature Scheme v2 », Android 7 et plus).
//!
//! L'APK est découpé en trois parties : les fichiers, le répertoire central et la fiche de fin. Chaque
//! partie est hachée par morceaux de 1 Mo (SHA-256), et le résumé est signé. La signature est rangée
//! dans un **bloc de signature** placé juste avant le répertoire central : changer un seul octet de
//! l'APK rend la signature fausse.

use crate::key::{self, SigningKey};
use crate::ApkError;
use ring::digest::{Context, SHA256};

const CHUNK: usize = 1024 * 1024;
/// Identifiant de la signature v2 dans le bloc de signature.
const V2_ID: u32 = 0x7109_871a;
/// ECDSA avec SHA2-256.
const ECDSA_SHA256: u32 = 0x0201;
const MAGIC: &[u8; 16] = b"APK Sig Block 42";
const MAX_BLOCK: u64 = 16 * 1024 * 1024;

/// Le résumé d'un APK : chaque morceau de 1 Mo est haché, puis la liste des résumés.
fn digest(sections: &[&[u8]]) -> Vec<u8> {
    let mut chunks = Vec::new();
    for section in sections {
        for chunk in section.chunks(CHUNK) {
            let mut c = Context::new(&SHA256);
            c.update(&[0xa5]);
            c.update(&(chunk.len() as u32).to_le_bytes());
            c.update(chunk);
            chunks.push(c.finish());
        }
    }
    let mut top = Context::new(&SHA256);
    top.update(&[0x5a]);
    top.update(&(chunks.len() as u32).to_le_bytes());
    for c in &chunks {
        top.update(c.as_ref());
    }
    top.finish().as_ref().to_vec()
}

/// Une valeur précédée de sa longueur (4 octets).
fn lp(content: &[u8]) -> Vec<u8> {
    let mut out = (content.len() as u32).to_le_bytes().to_vec();
    out.extend_from_slice(content);
    out
}

/// Signe `unsigned` (une archive sans bloc de signature, déjà alignée), dont le répertoire central
/// commence à `cd` et la fiche de fin à `end`.
pub fn sign(unsigned: &[u8], cd: usize, end: usize, key: &SigningKey) -> Result<Vec<u8>, ApkError> {
    let summary = digest(&[&unsigned[..cd], &unsigned[cd..end], &unsigned[end..]]);
    let mut algorithm_and_digest = ECDSA_SHA256.to_le_bytes().to_vec();
    algorithm_and_digest.extend_from_slice(&lp(&summary));
    let signed_data = [
        lp(&lp(&algorithm_and_digest)),
        lp(&lp(key.certificate())),
        lp(&[]),
    ]
    .concat();
    let mut algorithm_and_signature = ECDSA_SHA256.to_le_bytes().to_vec();
    algorithm_and_signature.extend_from_slice(&lp(&key.sign(&signed_data)?));
    let signer = [
        lp(&signed_data),
        lp(&lp(&algorithm_and_signature)),
        lp(&key.public_key_info()),
    ]
    .concat();
    let value = lp(&lp(&signer));

    // Le bloc : taille, paires (longueur, identifiant, valeur), taille, « APK Sig Block 42 ».
    let mut pairs = ((value.len() + 4) as u64).to_le_bytes().to_vec();
    pairs.extend_from_slice(&V2_ID.to_le_bytes());
    pairs.extend_from_slice(&value);
    let size = (pairs.len() + 8 + 16) as u64;
    let mut block = size.to_le_bytes().to_vec();
    block.extend_from_slice(&pairs);
    block.extend_from_slice(&size.to_le_bytes());
    block.extend_from_slice(MAGIC);

    let mut out = Vec::with_capacity(unsigned.len() + block.len());
    out.extend_from_slice(&unsigned[..cd]);
    out.extend_from_slice(&block);
    out.extend_from_slice(&unsigned[cd..]);
    // La fiche de fin désigne maintenant le répertoire central, après le bloc.
    let at = end + block.len() + 16;
    let new_cd = u32::try_from(cd + block.len()).map_err(|_| ApkError::TooBig)?;
    out[at..at + 4].copy_from_slice(&new_cd.to_le_bytes());
    Ok(out)
}

/// Où est le bloc de signature : (début du bloc, contenu des paires). `None` si l'APK n'en a pas.
pub fn block(apk: &[u8], cd: usize) -> Result<Option<(usize, &[u8])>, ApkError> {
    if cd < 32 || apk.get(cd - 16..cd) != Some(&MAGIC[..]) {
        return Ok(None);
    }
    let size = u64::from_le_bytes(apk[cd - 24..cd - 16].try_into().unwrap());
    if !(32..=MAX_BLOCK).contains(&size) || size as usize + 8 > cd {
        return Err(ApkError::bad("bloc de signature abîmé"));
    }
    let start = cd - size as usize - 8;
    if u64::from_le_bytes(apk[start..start + 8].try_into().unwrap()) != size {
        return Err(ApkError::bad("bloc de signature abîmé"));
    }
    Ok(Some((start, &apk[start + 8..cd - 24])))
}

/// Lit une valeur précédée de sa longueur, et avance.
fn take<'a>(data: &mut &'a [u8], what: &str) -> Result<&'a [u8], ApkError> {
    let bad = || ApkError::Tampered(format!("signature mal formée ({what})"));
    let len = data
        .get(..4)
        .map(|b| u32::from_le_bytes(b.try_into().unwrap()) as usize)
        .ok_or_else(bad)?;
    let value = data.get(4..4 + len).ok_or_else(bad)?;
    *data = &data[4 + len..];
    Ok(value)
}
fn take_u32(data: &mut &[u8], what: &str) -> Result<u32, ApkError> {
    let v = data
        .get(..4)
        .map(|b| u32::from_le_bytes(b.try_into().unwrap()))
        .ok_or_else(|| ApkError::Tampered(format!("signature mal formée ({what})")))?;
    *data = &data[4..];
    Ok(v)
}

/// Ce que la vérification a trouvé.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Signer {
    /// Le certificat de l'auteur (DER) et son empreinte SHA-256.
    pub certificate: Vec<u8>,
    pub certificate_sha256: String,
}

/// Vérifie la signature v2 : la signature de chaque auteur, puis le résumé de tout l'APK.
pub fn verify(apk: &[u8], cd: usize, end: usize) -> Result<Vec<Signer>, ApkError> {
    let (start, mut pairs) = block(apk, cd)?
        .ok_or_else(|| ApkError::NotSigned("cet APK n'a pas de signature v2".into()))?;
    let mut v2 = None;
    while !pairs.is_empty() {
        let bad = || ApkError::bad("bloc de signature abîmé");
        let len = pairs
            .get(..8)
            .map(|b| u64::from_le_bytes(b.try_into().unwrap()))
            .ok_or_else(bad)?;
        if len < 4 || len > pairs.len() as u64 - 8 {
            return Err(bad());
        }
        let len = len as usize;
        let id = u32::from_le_bytes(pairs[8..12].try_into().unwrap());
        if id == V2_ID {
            v2 = Some(&pairs[12..8 + len]);
        }
        pairs = &pairs[8 + len..];
    }
    let mut signers =
        v2.ok_or_else(|| ApkError::NotSigned("cet APK n'a pas de signature v2".into()))?;
    let mut signers = take(&mut signers, "auteurs")?;
    // Le résumé recalculé : la fiche de fin compte comme si le bloc n'existait pas.
    let mut end_record = apk[end..].to_vec();
    end_record[16..20].copy_from_slice(&(start as u32).to_le_bytes());
    let summary = digest(&[&apk[..start], &apk[cd..end], &end_record]);
    let mut found = Vec::new();
    while !signers.is_empty() {
        let mut signer = take(&mut signers, "auteur")?;
        let signed_data = take(&mut signer, "données signées")?;
        let mut signatures = take(&mut signer, "signatures")?;
        let public_key = take(&mut signer, "clé publique")?;
        let mut verified = false;
        while !signatures.is_empty() {
            let mut one = take(&mut signatures, "signature")?;
            let algorithm = take_u32(&mut one, "algorithme")?;
            let signature = take(&mut one, "signature")?;
            if algorithm == ECDSA_SHA256 {
                key::verify(public_key, signed_data, signature)?;
                verified = true;
            }
        }
        if !verified {
            return Err(ApkError::NotSigned(
                "algorithme de signature non pris en charge (seulement ECDSA P-256)".into(),
            ));
        }
        let mut data = signed_data;
        let mut digests = take(&mut data, "résumés")?;
        let mut certificates = take(&mut data, "certificats")?;
        let mut matched = false;
        while !digests.is_empty() {
            let mut one = take(&mut digests, "résumé")?;
            let algorithm = take_u32(&mut one, "algorithme")?;
            let value = take(&mut one, "résumé")?;
            if algorithm == ECDSA_SHA256 {
                if value != summary.as_slice() {
                    return Err(ApkError::Tampered(
                        "le contenu de l'APK a été modifié après la signature".into(),
                    ));
                }
                matched = true;
            }
        }
        if !matched {
            return Err(ApkError::Tampered("résumé absent".into()));
        }
        let certificate = take(&mut certificates, "certificat")?.to_vec();
        if !key::contains(&certificate, public_key) {
            return Err(ApkError::Tampered(
                "le certificat ne correspond pas à la clé de la signature".into(),
            ));
        }
        let certificate_sha256 = key::hex(ring::digest::digest(&SHA256, &certificate).as_ref());
        found.push(Signer {
            certificate,
            certificate_sha256,
        });
    }
    if found.is_empty() {
        return Err(ApkError::NotSigned("aucun auteur dans la signature".into()));
    }
    Ok(found)
}
