//! Les fichiers « binaires » d'Android que Forge retouche en publiant un jeu (14h) :
//! - `AndroidManifest.xml` (XML compilé) : l'identifiant de l'application et sa version ;
//! - `resources.arsc` (la table des ressources) : le nom affiché sous l'icône.
//!
//! En clair : ces fichiers rangent leurs textes dans une **liste de textes** (« string pool ») et
//! les désignent par leur numéro. Forge relit la liste, remplace quelques textes, et la réécrit ;
//! les numéros ne changent pas, le reste du fichier est recopié tel quel. La lecture est stricte
//! (tailles, bornes, encodage) : un fichier inattendu est refusé, jamais « réparé ».

use crate::ApkError;

const RES_STRING_POOL: u16 = 0x0001;
const RES_TABLE: u16 = 0x0002;
const RES_XML: u16 = 0x0003;
const RES_XML_START_ELEMENT: u16 = 0x0102;
const RES_XML_RESOURCE_MAP: u16 = 0x0180;
const RES_TABLE_PACKAGE: u16 = 0x0200;

const SORTED: u32 = 0x0001;
const UTF8: u32 = 0x0100;

/// `android:versionCode` et `android:versionName` (identifiants fixes d'Android).
const ATTR_VERSION_CODE: u32 = 0x0101_021b;
const ATTR_VERSION_NAME: u32 = 0x0101_021c;
const TYPE_STRING: u8 = 0x03;
const TYPE_INT_DEC: u8 = 0x10;
const TYPE_INT_HEX: u8 = 0x11;

/// Bornes de lecture : bien au-delà d'un lecteur modèle (quelques ko), très en deçà du danger.
pub(crate) const MAX_RES_BYTES: usize = 8 * 1024 * 1024;
const MAX_STRINGS: usize = 200_000;
/// La plus grande longueur qu'un texte peut avoir dans la liste (encodage d'Android).
const MAX_STRING_UNITS: usize = 0x7fff;
/// Le nom d'un paquet dans la table des ressources : 128 caractères UTF-16, zéro final compris.
const PACKAGE_NAME_UNITS: usize = 128;

fn bad(why: &str) -> ApkError {
    ApkError::bad(format!("ressources Android illisibles ({why})"))
}

fn u16_at(b: &[u8], at: usize) -> Result<u16, ApkError> {
    b.get(at..at + 2)
        .map(|s| u16::from_le_bytes([s[0], s[1]]))
        .ok_or_else(|| bad("fichier tronqué"))
}
fn u32_at(b: &[u8], at: usize) -> Result<u32, ApkError> {
    b.get(at..at + 4)
        .map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
        .ok_or_else(|| bad("fichier tronqué"))
}
fn put_u32(b: &mut [u8], at: usize, v: u32) {
    b[at..at + 4].copy_from_slice(&v.to_le_bytes());
}

/// L'en-tête d'un morceau (« chunk ») : sorte, taille de l'en-tête, taille totale, vérifiées.
fn chunk(b: &[u8], at: usize) -> Result<(u16, usize, usize), ApkError> {
    let kind = u16_at(b, at)?;
    let header = u16_at(b, at + 2)? as usize;
    let size = u32_at(b, at + 4)? as usize;
    if header < 8 || size < header || at.checked_add(size).map_or(true, |end| end > b.len()) {
        return Err(bad("morceau de taille impossible"));
    }
    Ok((kind, header, size))
}

/// Une liste de textes d'Android. Chaque texte est gardé **tel qu'il est écrit** (longueurs et
/// zéro final compris) : ceux que Forge ne change pas sont recopiés à l'octet près.
pub(crate) struct StringPool {
    header: Vec<u8>,
    utf8: bool,
    strings: Vec<Vec<u8>>,
    style_offsets: Vec<u8>,
    styles: Vec<u8>,
}

/// Lit une longueur UTF-8 d'Android (1 ou 2 octets).
fn utf8_len(b: &[u8], at: &mut usize) -> Result<usize, ApkError> {
    let first = *b.get(*at).ok_or_else(|| bad("texte tronqué"))? as usize;
    *at += 1;
    if first & 0x80 == 0 {
        return Ok(first);
    }
    let second = *b.get(*at).ok_or_else(|| bad("texte tronqué"))? as usize;
    *at += 1;
    Ok(((first & 0x7f) << 8) | second)
}

fn utf8_len_bytes(len: usize, out: &mut Vec<u8>) {
    if len < 0x80 {
        out.push(len as u8);
    } else {
        out.push(0x80 | (len >> 8) as u8);
        out.push(len as u8);
    }
}

impl StringPool {
    /// Une liste neuve (pour les essais).
    #[cfg(test)]
    pub(crate) fn new(utf8: bool, texts: &[&str]) -> Self {
        let mut header = vec![0u8; 28];
        header[0] = 1;
        header[2] = 28;
        header[8..12].copy_from_slice(&(texts.len() as u32).to_le_bytes());
        header[16..20].copy_from_slice(&(if utf8 { UTF8 | SORTED } else { SORTED }).to_le_bytes());
        let mut pool = Self {
            header,
            utf8,
            strings: vec![Vec::new(); texts.len()],
            style_offsets: Vec::new(),
            styles: Vec::new(),
        };
        for (i, t) in texts.iter().enumerate() {
            pool.set(i, t).expect("texte d'essai");
        }
        pool
    }

    /// Lit la liste de textes qui commence à `at` dans `b`.
    pub(crate) fn read(b: &[u8], at: usize) -> Result<(Self, usize), ApkError> {
        let (kind, header, size) = chunk(b, at)?;
        if kind != RES_STRING_POOL || header < 28 {
            return Err(bad("liste de textes attendue"));
        }
        let c = &b[at..at + size];
        let count = u32_at(c, 8)? as usize;
        let style_count = u32_at(c, 12)? as usize;
        let flags = u32_at(c, 16)?;
        let strings_start = u32_at(c, 20)? as usize;
        let styles_start = u32_at(c, 24)? as usize;
        if count > MAX_STRINGS || style_count > MAX_STRINGS {
            return Err(bad("trop de textes"));
        }
        let offsets_end = header + 4 * (count + style_count);
        if offsets_end > size
            || (count > 0 && (strings_start < offsets_end || strings_start > size))
        {
            return Err(bad("liste de textes mal rangée"));
        }
        let strings_end = if style_count > 0 {
            if styles_start < strings_start || styles_start > size {
                return Err(bad("styles mal rangés"));
            }
            styles_start
        } else {
            size
        };
        let utf8 = flags & UTF8 != 0;
        let mut strings = Vec::with_capacity(count);
        for i in 0..count {
            let start = strings_start
                .checked_add(u32_at(c, header + 4 * i)? as usize)
                .filter(|s| *s < strings_end)
                .ok_or_else(|| bad("texte hors de la liste"))?;
            let mut p = start;
            let end = if utf8 {
                utf8_len(c, &mut p)?;
                let bytes = utf8_len(c, &mut p)?;
                p + bytes + 1
            } else {
                let mut units = u16_at(c, p)? as usize;
                p += 2;
                if units & 0x8000 != 0 {
                    units = ((units & 0x7fff) << 16) | u16_at(c, p)? as usize;
                    p += 2;
                }
                p + 2 * units + 2
            };
            if end > strings_end {
                return Err(bad("texte hors de la liste"));
            }
            strings.push(c[start..end].to_vec());
        }
        let pool = Self {
            header: c[..header].to_vec(),
            utf8,
            strings,
            style_offsets: c[header + 4 * count..offsets_end].to_vec(),
            styles: if style_count > 0 {
                c[styles_start..].to_vec()
            } else {
                Vec::new()
            },
        };
        // Chaque texte doit se relire.
        for i in 0..pool.strings.len() {
            pool.get(i)?;
        }
        Ok((pool, size))
    }

    pub(crate) fn len(&self) -> usize {
        self.strings.len()
    }

    /// Le texte n° `i`.
    pub(crate) fn get(&self, i: usize) -> Result<String, ApkError> {
        let raw = self.strings.get(i).ok_or_else(|| bad("numéro de texte"))?;
        let mut p = 0;
        if self.utf8 {
            utf8_len(raw, &mut p)?;
            let bytes = utf8_len(raw, &mut p)?;
            if raw.get(p + bytes) != Some(&0) {
                return Err(bad("texte sans fin"));
            }
            String::from_utf8(raw[p..p + bytes].to_vec()).map_err(|_| bad("texte UTF-8 invalide"))
        } else {
            let mut units = u16_at(raw, 0)? as usize;
            p = 2;
            if units & 0x8000 != 0 {
                units = ((units & 0x7fff) << 16) | u16_at(raw, 2)? as usize;
                p = 4;
            }
            let data: Vec<u16> = (0..units)
                .map(|k| u16_at(raw, p + 2 * k))
                .collect::<Result<_, _>>()?;
            if u16_at(raw, p + 2 * units)? != 0 {
                return Err(bad("texte sans fin"));
            }
            String::from_utf16(&data).map_err(|_| bad("texte UTF-16 invalide"))
        }
    }

    /// Remplace le texte n° `i` (même numéro, nouvelle valeur).
    pub(crate) fn set(&mut self, i: usize, text: &str) -> Result<(), ApkError> {
        let units = text.encode_utf16().count();
        if units > MAX_STRING_UNITS || text.len() > MAX_STRING_UNITS {
            return Err(bad("texte trop long"));
        }
        let mut raw = Vec::new();
        if self.utf8 {
            utf8_len_bytes(units, &mut raw);
            utf8_len_bytes(text.len(), &mut raw);
            raw.extend_from_slice(text.as_bytes());
            raw.push(0);
        } else {
            raw.extend_from_slice(&(units as u16).to_le_bytes());
            for u in text.encode_utf16() {
                raw.extend_from_slice(&u.to_le_bytes());
            }
            raw.extend_from_slice(&[0, 0]);
        }
        *self
            .strings
            .get_mut(i)
            .ok_or_else(|| bad("numéro de texte"))? = raw;
        Ok(())
    }

    /// Remplace `from` par `to` dans tous les textes qui le contiennent ; renvoie combien.
    pub(crate) fn replace_all(&mut self, from: &str, to: &str) -> Result<usize, ApkError> {
        let mut n = 0;
        for i in 0..self.len() {
            let text = self.get(i)?;
            if text.contains(from) {
                self.set(i, &text.replace(from, to))?;
                n += 1;
            }
        }
        Ok(n)
    }

    /// La liste réécrite (même en-tête ; l'indication « triée » est retirée, les textes ayant changé).
    pub(crate) fn write(&self) -> Vec<u8> {
        let header = self.header.len();
        let count = self.strings.len();
        let strings_start = header + 4 * count + self.style_offsets.len();
        let mut data = Vec::new();
        let mut offsets = Vec::with_capacity(4 * count);
        for s in &self.strings {
            offsets.extend_from_slice(&(data.len() as u32).to_le_bytes());
            data.extend_from_slice(s);
        }
        data.resize(data.len().next_multiple_of(4), 0);
        let styles_start = if self.styles.is_empty() {
            0
        } else {
            strings_start + data.len()
        };
        let mut out = self.header.clone();
        out.extend_from_slice(&offsets);
        out.extend_from_slice(&self.style_offsets);
        out.extend_from_slice(&data);
        out.extend_from_slice(&self.styles);
        let size = out.len() as u32;
        let flags = u32::from_le_bytes([out[16], out[17], out[18], out[19]]) & !SORTED;
        put_u32(&mut out, 4, size);
        put_u32(&mut out, 16, flags);
        put_u32(
            &mut out,
            20,
            if count > 0 { strings_start as u32 } else { 0 },
        );
        put_u32(&mut out, 24, styles_start as u32);
        out
    }
}

/// Ce que Forge change dans le manifeste.
pub(crate) struct ManifestEdit<'a> {
    /// L'identifiant provisoire du lecteur modèle, et le nouveau.
    pub template_id: &'a str,
    pub app_id: &'a str,
    /// La version affichée provisoire, et la nouvelle.
    pub template_version: &'a str,
    pub version_name: &'a str,
    pub version_code: u32,
}

/// Retouche un `AndroidManifest.xml` compilé : identifiant, `versionName`, `versionCode`.
pub(crate) fn edit_manifest(xml: &[u8], edit: &ManifestEdit<'_>) -> Result<Vec<u8>, ApkError> {
    if xml.len() > MAX_RES_BYTES {
        return Err(bad("manifeste trop gros"));
    }
    let (kind, header, size) = chunk(xml, 0)?;
    if kind != RES_XML || header != 8 || size != xml.len() {
        return Err(bad("manifeste : en-tête"));
    }
    let (mut pool, pool_size) = StringPool::read(xml, 8)?;
    let mut rest = xml[8 + pool_size..].to_vec();

    // Les numéros des noms d'attributs → identifiants d'Android (carte des ressources).
    let mut ids: Vec<u32> = Vec::new();
    let mut version_name = None;
    let mut version_code = None;
    let mut package = None;
    let mut at = 0;
    while at < rest.len() {
        let (kind, header, size) = chunk(&rest, at)?;
        if kind == RES_XML_RESOURCE_MAP {
            ids = (8..size)
                .step_by(4)
                .map(|k| u32_at(&rest, at + k))
                .collect::<Result<_, _>>()?;
        } else if kind == RES_XML_START_ELEMENT && header >= 16 {
            let ext = at + header;
            let name = u32_at(&rest, ext + 4)? as usize;
            let attr_start = u16_at(&rest, ext + 8)? as usize;
            let attr_size = u16_at(&rest, ext + 10)? as usize;
            let attr_count = u16_at(&rest, ext + 12)? as usize;
            if attr_size < 20 || ext + attr_start + attr_size * attr_count > at + size {
                return Err(bad("manifeste : attributs"));
            }
            if pool.get(name)? == "manifest" {
                for k in 0..attr_count {
                    let a = ext + attr_start + k * attr_size;
                    let attr_name = u32_at(&rest, a + 4)? as usize;
                    let raw = u32_at(&rest, a + 8)?;
                    let data_type = rest[a + 15];
                    match ids.get(attr_name) {
                        Some(&ATTR_VERSION_CODE) => {
                            if data_type != TYPE_INT_DEC && data_type != TYPE_INT_HEX {
                                return Err(bad("manifeste : versionCode"));
                            }
                            version_code = Some(a + 16);
                        }
                        Some(&ATTR_VERSION_NAME) => {
                            if data_type != TYPE_STRING || u32_at(&rest, a + 16)? != raw {
                                return Err(bad("manifeste : versionName"));
                            }
                            version_name = Some(raw as usize);
                        }
                        _ if attr_name < pool.len() && pool.get(attr_name)? == "package" => {
                            package = Some(raw as usize);
                        }
                        _ => {}
                    }
                }
            }
        }
        at += size;
    }
    let (Some(version_name), Some(version_code), Some(package)) =
        (version_name, version_code, package)
    else {
        return Err(ApkError::bad(
            "ce n'est pas un lecteur modèle de Forge (manifeste incomplet)",
        ));
    };
    if pool.get(package)? != edit.template_id || pool.get(version_name)? != edit.template_version {
        return Err(ApkError::bad(
            "ce n'est pas un lecteur modèle de Forge (identifiant ou version inattendus)",
        ));
    }
    put_u32(&mut rest, version_code, edit.version_code);
    pool.set(version_name, edit.version_name)?;
    // L'identifiant, partout où il apparaît (le paquet, et les noms qui en dérivent).
    pool.replace_all(edit.template_id, edit.app_id)?;

    let pool = pool.write();
    let mut out = Vec::with_capacity(8 + pool.len() + rest.len());
    out.extend_from_slice(&xml[..8]);
    out.extend_from_slice(&pool);
    out.extend_from_slice(&rest);
    let total = out.len() as u32;
    put_u32(&mut out, 4, total);
    Ok(out)
}

/// Retouche `resources.arsc` : le nom affiché (texte provisoire → nom du jeu) et le nom du paquet.
pub(crate) fn edit_table(
    arsc: &[u8],
    template_label: &str,
    label: &str,
    template_id: &str,
    app_id: &str,
) -> Result<Vec<u8>, ApkError> {
    if arsc.len() > MAX_RES_BYTES {
        return Err(bad("table trop grosse"));
    }
    let (kind, header, size) = chunk(arsc, 0)?;
    if kind != RES_TABLE || header < 12 || size != arsc.len() {
        return Err(bad("table : en-tête"));
    }
    let mut out = arsc[..header].to_vec();
    let mut labels = 0;
    let mut packages = 0;
    let mut at = header;
    while at < arsc.len() {
        let (kind, header, size) = chunk(arsc, at)?;
        match kind {
            RES_STRING_POOL if packages == 0 => {
                let (mut pool, _) = StringPool::read(arsc, at)?;
                for i in 0..pool.len() {
                    if pool.get(i)? == template_label {
                        pool.set(i, label)?;
                        labels += 1;
                    }
                }
                pool.replace_all(template_id, app_id)?;
                out.extend_from_slice(&pool.write());
            }
            RES_TABLE_PACKAGE => {
                packages += 1;
                let mut package = arsc[at..at + size].to_vec();
                if header < 12 + 2 * PACKAGE_NAME_UNITS {
                    return Err(bad("table : paquet"));
                }
                let name: Vec<u16> = (0..PACKAGE_NAME_UNITS)
                    .map(|k| u16_at(&package, 12 + 2 * k))
                    .collect::<Result<_, _>>()?;
                let end = name.iter().position(|u| *u == 0).unwrap_or(name.len());
                if String::from_utf16_lossy(&name[..end]) == template_id {
                    let units: Vec<u16> = app_id.encode_utf16().collect();
                    if units.len() >= PACKAGE_NAME_UNITS {
                        return Err(bad("identifiant trop long"));
                    }
                    for k in 0..PACKAGE_NAME_UNITS {
                        let u = units.get(k).copied().unwrap_or(0);
                        package[12 + 2 * k..14 + 2 * k].copy_from_slice(&u.to_le_bytes());
                    }
                }
                out.extend_from_slice(&package);
            }
            _ => out.extend_from_slice(&arsc[at..at + size]),
        }
        at += size;
    }
    if labels == 0 {
        return Err(ApkError::bad(
            "ce n'est pas un lecteur modèle de Forge (nom provisoire introuvable)",
        ));
    }
    let total = out.len() as u32;
    put_u32(&mut out, 4, total);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::StringPool;

    fn pool(utf8: bool, texts: &[&str]) -> Vec<u8> {
        StringPool::new(utf8, texts).write()
    }

    #[test]
    fn liste_de_textes_relue_et_reecrite() {
        let long = "é".repeat(200);
        for utf8 in [true, false] {
            let bytes = pool(utf8, &["manifest", "Boréal ✦", &long, ""]);
            assert_eq!(bytes.len() % 4, 0);
            let (mut p, size) = StringPool::read(&bytes, 0).unwrap();
            assert_eq!(size, bytes.len());
            assert_eq!(p.get(1).unwrap(), "Boréal ✦");
            assert_eq!(p.get(2).unwrap(), long);
            assert_eq!(p.get(3).unwrap(), "");
            // Relue sans changement : les mêmes octets (indication « triée » retirée).
            let again = p.write();
            assert_eq!(&again[20..], &bytes[20..]);
            assert_eq!(p.replace_all("é", "e").unwrap(), 2);
            let (p2, _) = StringPool::read(&p.write(), 0).unwrap();
            assert_eq!(p2.get(1).unwrap(), "Boreal ✦");
            assert_eq!(p2.get(2).unwrap(), "e".repeat(200));
            assert_eq!(p2.get(0).unwrap(), "manifest");
        }
    }

    #[test]
    fn liste_de_textes_abimee_refusee() {
        let bytes = pool(true, &["abc", "def"]);
        // Tronquée, taille fausse, décalage hors de la liste, nombre de textes absurde.
        assert!(StringPool::read(&bytes[..bytes.len() - 4], 0).is_err());
        let mut b = bytes.clone();
        b[4..8].copy_from_slice(&1000u32.to_le_bytes());
        assert!(StringPool::read(&b, 0).is_err());
        let mut b = bytes.clone();
        b[28..32].copy_from_slice(&500u32.to_le_bytes());
        assert!(StringPool::read(&b, 0).is_err());
        let mut b = bytes.clone();
        b[8..12].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(StringPool::read(&b, 0).is_err());
        // UTF-8 invalide.
        let mut b = bytes;
        let at = 28 + 8 + 2;
        b[at] = 0xff;
        assert!(StringPool::read(&b, 0).is_err());
    }
}
