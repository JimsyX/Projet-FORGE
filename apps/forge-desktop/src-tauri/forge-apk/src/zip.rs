//! Lire et réécrire la boîte ZIP d'un APK, sans décompresser : chaque fichier garde ses octets.
//!
//! La lecture est stricte : signatures, tailles, noms sûrs, aucun doublon, aucun chiffrement ni
//! ZIP64. L'écriture **aligne** les fichiers non compressés comme `zipalign` : 4 octets, et 16 Ko pour
//! les bibliothèques natives (`.so`, exigé par Android 15 et plus).

use crate::ApkError;
use std::ops::Range;

const LOCAL: u32 = 0x0403_4b50;
const CENTRAL: u32 = 0x0201_4b50;
const END: u32 = 0x0605_4b50;
/// Le bloc « extra » qu'Android utilise pour l'alignement (comme `apksigner`).
const ALIGN_EXTRA_ID: u16 = 0xd935;

/// Taille d'un APK accepté (le lecteur modèle et un jeu de 64 Mo y tiennent largement).
pub const MAX_APK_BYTES: usize = 256 * 1024 * 1024;
pub const MAX_ENTRIES: usize = 20_000;
pub const MAX_NAME_BYTES: usize = 512;

/// Un fichier de l'APK, tel qu'il est rangé (compressé ou non).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Entry {
    pub name: String,
    /// 0 = rangé tel quel, 8 = compressé (deflate).
    pub method: u16,
    pub flags: u16,
    pub crc32: u32,
    pub compressed_size: u32,
    pub uncompressed_size: u32,
    pub mod_time: u16,
    pub mod_date: u16,
    pub version_made_by: u16,
    pub version_needed: u16,
    pub internal_attrs: u16,
    pub external_attrs: u32,
}

/// Un fichier et ses octets (compressés s'il l'est).
#[derive(Clone, Debug)]
pub struct Item<'a> {
    pub entry: Entry,
    pub data: &'a [u8],
}

/// La fin de l'archive : où commence le répertoire central, où est la fiche de fin.
#[derive(Clone, Copy, Debug)]
pub struct Layout {
    pub central_directory: usize,
    pub end_record: usize,
}

fn u16_at(b: &[u8], at: usize) -> Result<u16, ApkError> {
    b.get(at..at + 2)
        .map(|s| u16::from_le_bytes([s[0], s[1]]))
        .ok_or_else(|| ApkError::bad("fichier tronqué"))
}
fn u32_at(b: &[u8], at: usize) -> Result<u32, ApkError> {
    b.get(at..at + 4)
        .map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
        .ok_or_else(|| ApkError::bad("fichier tronqué"))
}

/// Trouve la fiche de fin (« end of central directory ») et le début du répertoire central.
pub fn layout(bytes: &[u8]) -> Result<Layout, ApkError> {
    if bytes.len() > MAX_APK_BYTES {
        return Err(ApkError::TooBig);
    }
    if bytes.len() < 22 {
        return Err(ApkError::bad("ce n'est pas une archive ZIP"));
    }
    // La fiche fait 22 octets, plus un commentaire de 65 535 octets au plus.
    let lowest = bytes.len().saturating_sub(22 + 0xffff);
    let mut at = bytes.len() - 22;
    let end = loop {
        if u32_at(bytes, at)? == END && at + 22 + u16_at(bytes, at + 20)? as usize == bytes.len() {
            break at;
        }
        if at == lowest {
            return Err(ApkError::bad("ce n'est pas une archive ZIP"));
        }
        at -= 1;
    };
    let disk = u16_at(bytes, end + 4)?;
    let cd_disk = u16_at(bytes, end + 6)?;
    let here = u16_at(bytes, end + 8)?;
    let total = u16_at(bytes, end + 10)?;
    let size = u32_at(bytes, end + 12)?;
    let offset = u32_at(bytes, end + 16)?;
    if disk != 0 || cd_disk != 0 || here != total {
        return Err(ApkError::bad("archive en plusieurs morceaux"));
    }
    if total == 0xffff || size == 0xffff_ffff || offset == 0xffff_ffff {
        return Err(ApkError::bad("archive ZIP64 (non prise en charge)"));
    }
    let (size, offset) = (size as usize, offset as usize);
    if offset.checked_add(size) != Some(end) {
        return Err(ApkError::bad("répertoire central mal placé"));
    }
    Ok(Layout {
        central_directory: offset,
        end_record: end,
    })
}

fn safe_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= MAX_NAME_BYTES
        && !name.starts_with('/')
        && !name.contains('\\')
        && !name.chars().any(|c| c.is_control())
        && name.split('/').all(|part| part != ".." && part != ".")
}

/// Lit tous les fichiers. `data_end` : les données doivent finir avant (le bloc de signature ou le
/// répertoire central).
pub fn read(bytes: &[u8], data_end: usize) -> Result<(Layout, Vec<Item<'_>>), ApkError> {
    let lay = layout(bytes)?;
    let count = u16_at(bytes, lay.end_record + 10)? as usize;
    if count > MAX_ENTRIES {
        return Err(ApkError::bad("trop de fichiers"));
    }
    let mut items = Vec::with_capacity(count);
    let mut names = std::collections::HashSet::new();
    let mut at = lay.central_directory;
    let mut regions: Vec<Range<usize>> = Vec::with_capacity(count);
    for _ in 0..count {
        if at + 46 > lay.end_record || u32_at(bytes, at)? != CENTRAL {
            return Err(ApkError::bad("répertoire central abîmé"));
        }
        let version_made_by = u16_at(bytes, at + 4)?;
        let version_needed = u16_at(bytes, at + 6)?;
        let flags = u16_at(bytes, at + 8)?;
        let method = u16_at(bytes, at + 10)?;
        let mod_time = u16_at(bytes, at + 12)?;
        let mod_date = u16_at(bytes, at + 14)?;
        let crc32 = u32_at(bytes, at + 16)?;
        let compressed_size = u32_at(bytes, at + 20)?;
        let uncompressed_size = u32_at(bytes, at + 24)?;
        let name_len = u16_at(bytes, at + 28)? as usize;
        let extra_len = u16_at(bytes, at + 30)? as usize;
        let comment_len = u16_at(bytes, at + 32)? as usize;
        let internal_attrs = u16_at(bytes, at + 36)?;
        let external_attrs = u32_at(bytes, at + 38)?;
        let local = u32_at(bytes, at + 42)? as usize;
        let raw_name = bytes
            .get(at + 46..at + 46 + name_len)
            .ok_or_else(|| ApkError::bad("répertoire central abîmé"))?;
        let name = std::str::from_utf8(raw_name)
            .map_err(|_| ApkError::bad("nom de fichier illisible"))?
            .to_string();
        if !safe_name(&name) {
            return Err(ApkError::bad(format!(
                "nom de fichier refusé : {}",
                short(&name)
            )));
        }
        if !names.insert(name.clone()) {
            return Err(ApkError::bad(format!(
                "fichier en double : {}",
                short(&name)
            )));
        }
        if flags & 1 != 0 {
            return Err(ApkError::bad("fichier chiffré"));
        }
        if method != 0 && method != 8 {
            return Err(ApkError::bad(format!(
                "méthode de compression inconnue ({method})"
            )));
        }
        if compressed_size == 0xffff_ffff
            || uncompressed_size == 0xffff_ffff
            || local == 0xffff_ffff
        {
            return Err(ApkError::bad("archive ZIP64 (non prise en charge)"));
        }
        if method == 0 && compressed_size != uncompressed_size {
            return Err(ApkError::bad(format!(
                "tailles incohérentes : {}",
                short(&name)
            )));
        }
        // L'en-tête local : même nom, et les données juste après.
        if local + 30 > data_end || u32_at(bytes, local)? != LOCAL {
            return Err(ApkError::bad(format!(
                "en-tête local abîmé : {}",
                short(&name)
            )));
        }
        let local_name_len = u16_at(bytes, local + 26)? as usize;
        let local_extra_len = u16_at(bytes, local + 28)? as usize;
        if bytes.get(local + 30..local + 30 + local_name_len) != Some(raw_name) {
            return Err(ApkError::bad(format!(
                "nom local différent : {}",
                short(&name)
            )));
        }
        let start = local + 30 + local_name_len + local_extra_len;
        let end = start
            .checked_add(compressed_size as usize)
            .filter(|&e| e <= data_end)
            .ok_or_else(|| {
                ApkError::bad(format!("données hors de l'archive : {}", short(&name)))
            })?;
        regions.push(local..end);
        items.push(Item {
            entry: Entry {
                name,
                method,
                flags,
                crc32,
                compressed_size,
                uncompressed_size,
                mod_time,
                mod_date,
                version_made_by,
                version_needed,
                internal_attrs,
                external_attrs,
            },
            data: &bytes[start..end],
        });
        at += 46 + name_len + extra_len + comment_len;
    }
    if at != lay.end_record {
        return Err(ApkError::bad("répertoire central abîmé"));
    }
    // Deux fichiers ne se chevauchent jamais (une « bombe » ZIP réutilise les mêmes octets).
    regions.sort_by_key(|r| r.start);
    if regions.windows(2).any(|w| w[0].end > w[1].start) {
        return Err(ApkError::bad("fichiers qui se chevauchent"));
    }
    Ok((lay, items))
}

fn short(name: &str) -> String {
    name.chars().take(80).collect()
}

/// L'alignement des données d'un fichier non compressé (comme `zipalign -P 16 4`).
pub fn alignment(entry: &Entry) -> usize {
    if entry.method != 0 {
        1
    } else if entry.name.ends_with(".so") {
        16 * 1024
    } else {
        4
    }
}

/// Réécrit l'archive (sans signature) : en-têtes refaits, données alignées. Renvoie aussi
/// l'emplacement du répertoire central et de la fiche de fin.
pub fn write(items: &[Item<'_>]) -> Result<(Vec<u8>, Layout), ApkError> {
    if items.len() > MAX_ENTRIES {
        return Err(ApkError::bad("trop de fichiers"));
    }
    let mut out = Vec::new();
    let mut offsets = Vec::with_capacity(items.len());
    for item in items {
        let e = &item.entry;
        let offset = out.len();
        offsets.push(offset);
        let name = e.name.as_bytes();
        let align = alignment(e);
        let mut extra = Vec::new();
        if align > 1 {
            let unpadded = offset + 30 + name.len();
            let mut pad = (align - unpadded % align) % align;
            // Le bloc d'alignement fait au moins 6 octets (identifiant, taille, alignement).
            while pad != 0 && pad < 6 {
                pad += align;
            }
            if pad != 0 {
                extra.extend_from_slice(&ALIGN_EXTRA_ID.to_le_bytes());
                extra.extend_from_slice(&((pad - 4) as u16).to_le_bytes());
                extra.extend_from_slice(&(align as u16).to_le_bytes());
                extra.resize(pad, 0);
            }
        }
        // Le bit 3 (descripteur après les données) est retiré : tailles et CRC sont dans l'en-tête.
        let flags = e.flags & !0x0008;
        out.extend_from_slice(&LOCAL.to_le_bytes());
        out.extend_from_slice(&e.version_needed.to_le_bytes());
        out.extend_from_slice(&flags.to_le_bytes());
        out.extend_from_slice(&e.method.to_le_bytes());
        out.extend_from_slice(&e.mod_time.to_le_bytes());
        out.extend_from_slice(&e.mod_date.to_le_bytes());
        out.extend_from_slice(&e.crc32.to_le_bytes());
        out.extend_from_slice(&e.compressed_size.to_le_bytes());
        out.extend_from_slice(&e.uncompressed_size.to_le_bytes());
        out.extend_from_slice(&(name.len() as u16).to_le_bytes());
        out.extend_from_slice(&(extra.len() as u16).to_le_bytes());
        out.extend_from_slice(name);
        out.extend_from_slice(&extra);
        debug_assert_eq!(out.len() % align, 0);
        if item.data.len() != e.compressed_size as usize {
            return Err(ApkError::bad(format!(
                "taille différente : {}",
                short(&e.name)
            )));
        }
        out.extend_from_slice(item.data);
        if out.len() > MAX_APK_BYTES {
            return Err(ApkError::TooBig);
        }
    }
    let central_directory = out.len();
    for (item, offset) in items.iter().zip(offsets) {
        let e = &item.entry;
        let name = e.name.as_bytes();
        out.extend_from_slice(&CENTRAL.to_le_bytes());
        out.extend_from_slice(&e.version_made_by.to_le_bytes());
        out.extend_from_slice(&e.version_needed.to_le_bytes());
        out.extend_from_slice(&(e.flags & !0x0008).to_le_bytes());
        out.extend_from_slice(&e.method.to_le_bytes());
        out.extend_from_slice(&e.mod_time.to_le_bytes());
        out.extend_from_slice(&e.mod_date.to_le_bytes());
        out.extend_from_slice(&e.crc32.to_le_bytes());
        out.extend_from_slice(&e.compressed_size.to_le_bytes());
        out.extend_from_slice(&e.uncompressed_size.to_le_bytes());
        out.extend_from_slice(&(name.len() as u16).to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes()); // extra
        out.extend_from_slice(&0u16.to_le_bytes()); // commentaire
        out.extend_from_slice(&0u16.to_le_bytes()); // disque
        out.extend_from_slice(&e.internal_attrs.to_le_bytes());
        out.extend_from_slice(&e.external_attrs.to_le_bytes());
        out.extend_from_slice(&(offset as u32).to_le_bytes());
        out.extend_from_slice(name);
    }
    let end_record = out.len();
    let cd_size = end_record - central_directory;
    out.extend_from_slice(&END.to_le_bytes());
    out.extend_from_slice(&[0; 4]); // disques
    out.extend_from_slice(&(items.len() as u16).to_le_bytes());
    out.extend_from_slice(&(items.len() as u16).to_le_bytes());
    out.extend_from_slice(&(cd_size as u32).to_le_bytes());
    out.extend_from_slice(&(central_directory as u32).to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes()); // commentaire
    if out.len() > MAX_APK_BYTES {
        return Err(ApkError::TooBig);
    }
    Ok((
        out,
        Layout {
            central_directory,
            end_record,
        },
    ))
}

/// Un nouveau fichier rangé tel quel (non compressé) : sa fiche, prête pour [`write`].
pub fn stored(name: &str, data: &[u8]) -> Result<Entry, ApkError> {
    if !safe_name(name) {
        return Err(ApkError::bad(format!(
            "nom de fichier refusé : {}",
            short(name)
        )));
    }
    let size = u32::try_from(data.len()).map_err(|_| ApkError::TooBig)?;
    Ok(Entry {
        name: name.to_string(),
        method: 0,
        flags: 0x0800, // nom en UTF-8
        crc32: crc32fast::hash(data),
        compressed_size: size,
        uncompressed_size: size,
        // 1er janvier 1981 à minuit : la même date pour tous, pour un fichier reproductible.
        mod_time: 0,
        mod_date: (1 << 9) | (1 << 5) | 1,
        version_made_by: 20,
        version_needed: 10,
        internal_attrs: 0,
        external_attrs: 0,
    })
}
