//! L'icône d'un jeu publié : une image PNG carrée, qui remplace celle du lecteur modèle (14l-3).
//!
//! L'image est faite par Forge à partir de la photo du jeu ; elle est quand même relue ici, morceau par
//! morceau : une image abîmée donnerait une application sans icône, ou refusée par Google Play.

use crate::zip::Item;
use crate::ApkError;

pub const MIN_ICON_SIDE: u32 = 48;
pub const MAX_ICON_SIDE: u32 = 512;
pub const MAX_ICON_BYTES: usize = 1024 * 1024;

const SIGNATURE: &[u8; 8] = b"\x89PNG\r\n\x1a\n";

/// Vérifie une image PNG : carrée, d'une taille raisonnable, entière (chaque morceau a sa somme de contrôle).
pub fn check_icon(png: &[u8]) -> Result<(), ApkError> {
    let refused = |why: &str| ApkError::bad(format!("icône du jeu : {why}"));
    if png.len() > MAX_ICON_BYTES {
        return Err(refused("image trop lourde (1 Mo au plus)"));
    }
    let mut rest = png
        .strip_prefix(SIGNATURE)
        .ok_or_else(|| refused("ce n'est pas une image PNG"))?;
    let number = |b: &[u8]| u32::from_be_bytes([b[0], b[1], b[2], b[3]]);
    let mut first = true;
    let mut pixels = false;
    loop {
        let size = rest.get(..4).map(number).unwrap_or(u32::MAX) as usize;
        let (Some(body), Some(crc)) = (
            rest.get(4..size.saturating_add(8)),
            rest.get(size.saturating_add(8)..size.saturating_add(12)),
        ) else {
            return Err(refused("image tronquée"));
        };
        if crc32fast::hash(body) != number(crc) {
            return Err(refused("image abîmée"));
        }
        let (kind, data) = body.split_at(4);
        if first {
            if kind != b"IHDR" || data.len() != 13 {
                return Err(refused("image abîmée"));
            }
            let (width, height) = (number(data), number(&data[4..]));
            if width != height || !(MIN_ICON_SIDE..=MAX_ICON_SIDE).contains(&width) {
                return Err(refused(&format!(
                    "il faut une image carrée de {MIN_ICON_SIDE} à {MAX_ICON_SIDE} points de côté"
                )));
            }
            first = false;
        }
        pixels |= kind == b"IDAT";
        rest = &rest[size + 12..];
        if kind == b"IEND" {
            return if pixels && rest.is_empty() {
                Ok(())
            } else {
                Err(refused("image abîmée"))
            };
        }
    }
}

/// Le nom, dans le lecteur modèle, de l'image à remplacer : la **seule** image PNG de ses ressources
/// (Gradle raccourcit les noms : `res/Rz.png`).
pub(crate) fn template_icon(items: &[Item<'_>]) -> Option<String> {
    let mut images = items
        .iter()
        .map(|i| i.entry.name.as_str())
        .filter(|n| n.starts_with("res/") && n.ends_with(".png"));
    match (images.next(), images.next()) {
        (Some(only), None) => Some(only.to_string()),
        _ => None,
    }
}

/// Une petite image PNG unie, pour les essais.
#[cfg(test)]
pub(crate) fn sample(side: u32, rgb: [u8; 3]) -> Vec<u8> {
    use std::io::Write;
    let mut out = SIGNATURE.to_vec();
    let mut chunk = |kind: &[u8; 4], data: &[u8]| {
        let body = [&kind[..], data].concat();
        out.extend((data.len() as u32).to_be_bytes());
        out.extend(&body);
        out.extend(crc32fast::hash(&body).to_be_bytes());
    };
    let size = side.to_be_bytes();
    chunk(b"IHDR", &[&size[..], &size, &[8, 2, 0, 0, 0]].concat());
    let line = [&[0u8][..], &rgb.repeat(side as usize)].concat();
    let mut z = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
    z.write_all(&line.repeat(side as usize)).unwrap();
    chunk(b"IDAT", &z.finish().unwrap());
    chunk(b"IEND", &[]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn images_acceptees_et_refusees() {
        let ok = sample(288, [124, 224, 195]);
        check_icon(&ok).unwrap();
        let why = |png: &[u8]| check_icon(png).unwrap_err().to_string();
        assert!(why(b"GIF89a").contains("PNG"));
        assert!(why(&sample(32, [0; 3])).contains("carrée"));
        assert!(why(&sample(513, [0; 3])).contains("carrée"));
        for end in [8, 20, 40, ok.len() - 12, ok.len() - 1] {
            assert!(why(&ok[..end]).contains("tronquée"), "{end}");
        }
        let mut longer = ok.clone();
        longer.push(0);
        assert!(why(&longer).contains("abîmée"));
        let mut damaged = ok.clone();
        damaged[60] ^= 1;
        assert!(why(&damaged).contains("abîmée"));
        assert!(why(&vec![0; MAX_ICON_BYTES + 1]).contains("trop lourde"));
        // Une taille de morceau absurde ne fait rien déborder.
        let mut huge = ok;
        huge[8..12].copy_from_slice(&u32::MAX.to_be_bytes());
        assert!(why(&huge).contains("tronquée"));
    }
}
