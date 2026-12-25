//! Le jeu rangé dans le lecteur : son nom, son numéro, son icône et sa page.
//!
//! Forge l'écrit à la publication (`packages/publish`), ce lecteur le relit. Un « paquet » est une
//! suite de morceaux, chacun avec une étiquette de quatre lettres et sa longueur :
//!
//! ```text
//! FORGEAPP  1  | NOM. longueur octets | NUME longueur octets | ICON … | PAGE …
//! ```
//!
//! Un jeu web (15-2), venu d'ailleurs, a en plus la boîte fermée où il tourne (`BOIT`), ses fichiers
//! (`JEUW`) et la forme de sa fenêtre (`ECRA`).
//!
//! Sous Windows, le paquet est une ressource de l'exécutable. Sous Linux, il est ajouté à la fin du
//! fichier, suivi de sa longueur et de `FORGEFIN`.

const START: &[u8; 8] = b"FORGEAPP";
const VERSION: u32 = 1;
const END: &[u8; 8] = b"FORGEFIN";
/// L'icône de la fenêtre : un carré, quatre octets par point (rouge, vert, bleu, opacité).
pub const ICON_SIDE: u32 = 64;

#[derive(Debug, PartialEq)]
pub struct Game {
    pub name: String,
    /// Seize chiffres hexadécimaux : le nom du dossier où la partie est gardée.
    pub id: String,
    pub icon: Option<Vec<u8>>,
    pub page: Vec<u8>,
    pub web: Option<WebGame>,
}

/// Un jeu web : la page ne le contient pas, elle le demande à ce programme.
#[derive(Debug, PartialEq)]
pub struct WebGame {
    /// La page du cadre où il tourne.
    pub frame: Vec<u8>,
    /// Ses fichiers, rangés par Forge (`packages/web-app/src/pack.ts`).
    pub files: Vec<u8>,
    /// Il se tient debout, comme un téléphone.
    pub upright: bool,
}

#[derive(Debug, PartialEq)]
pub enum PackError {
    /// Le lecteur modèle, sans jeu.
    Empty,
    /// Un paquet abîmé : un téléchargement coupé, un fichier modifié.
    Damaged,
}

/// Le paquet ajouté à la fin d'un exécutable (Linux) ; [`PackError::Empty`] s'il n'y en a pas.
#[cfg_attr(windows, allow(dead_code))]
pub fn tail(file: &[u8]) -> Result<&[u8], PackError> {
    let Some(rest) = file.strip_suffix(END.as_slice()) else {
        return Err(PackError::Empty);
    };
    let (rest, length) = rest.split_last_chunk::<4>().ok_or(PackError::Damaged)?;
    let start = rest
        .len()
        .checked_sub(u32::from_le_bytes(*length) as usize)
        .ok_or(PackError::Damaged)?;
    Ok(&rest[start..])
}

fn number(bytes: &mut &[u8]) -> Result<u32, PackError> {
    let (first, rest) = bytes.split_first_chunk::<4>().ok_or(PackError::Damaged)?;
    *bytes = rest;
    Ok(u32::from_le_bytes(*first))
}

/// Le jeu d'un paquet. Tout est vérifié : longueurs, étiquettes en double, textes, numéro, icône.
pub fn read(pack: &[u8]) -> Result<Game, PackError> {
    let mut rest = pack
        .strip_prefix(START.as_slice())
        .ok_or(PackError::Damaged)?;
    if number(&mut rest)? != VERSION {
        return Err(PackError::Damaged);
    }
    let (mut name, mut id, mut icon, mut page) = (None, None, None, None);
    let (mut frame, mut files, mut screen) = (None, None, None);
    while !rest.is_empty() {
        let (tag, after) = rest.split_first_chunk::<4>().ok_or(PackError::Damaged)?;
        rest = after;
        let length = number(&mut rest)? as usize;
        if length > rest.len() {
            return Err(PackError::Damaged);
        }
        let (value, after) = rest.split_at(length);
        rest = after;
        let slot = match tag {
            b"NOM." => &mut name,
            b"NUME" => &mut id,
            b"ICON" => &mut icon,
            b"PAGE" => &mut page,
            b"BOIT" => &mut frame,
            b"JEUW" => &mut files,
            b"ECRA" => &mut screen,
            _ => return Err(PackError::Damaged),
        };
        if slot.replace(value).is_some() {
            return Err(PackError::Damaged);
        }
    }
    let text = |value: Option<&[u8]>| {
        value
            .and_then(|v| std::str::from_utf8(v).ok())
            .map(str::to_owned)
            .ok_or(PackError::Damaged)
    };
    let id = text(id)?;
    if id.len() != 16 || !id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        return Err(PackError::Damaged);
    }
    if icon.is_some_and(|i| i.len() != (ICON_SIDE * ICON_SIDE * 4) as usize) {
        return Err(PackError::Damaged);
    }
    let full = |value: Option<&[u8]>| {
        value
            .filter(|v| !v.is_empty())
            .map(<[u8]>::to_vec)
            .ok_or(PackError::Damaged)
    };
    // Les trois morceaux d'un jeu web vont ensemble.
    let web = if frame.is_none() && files.is_none() && screen.is_none() {
        None
    } else {
        Some(WebGame {
            frame: full(frame)?,
            files: full(files)?,
            upright: match screen {
                Some(b"debout") => true,
                Some(b"couche" | b"libre") => false,
                _ => return Err(PackError::Damaged),
            },
        })
    };
    Ok(Game {
        name: text(name)?,
        id,
        icon: icon.map(<[u8]>::to_vec),
        page: full(page)?,
        web,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn part(tag: &[u8; 4], value: &[u8]) -> Vec<u8> {
        [tag.as_slice(), &(value.len() as u32).to_le_bytes(), value].concat()
    }
    fn pack(parts: &[Vec<u8>]) -> Vec<u8> {
        [START.as_slice(), &VERSION.to_le_bytes(), &parts.concat()].concat()
    }
    fn usual() -> Vec<Vec<u8>> {
        vec![
            part(b"NOM.", "L’île d’Éloïse".as_bytes()),
            part(b"NUME", b"0123456789abcdef"),
            part(b"PAGE", b"<!DOCTYPE html>"),
        ]
    }

    #[test]
    fn a_game_is_read_back() {
        let game = read(&pack(&usual())).unwrap();
        assert_eq!(game.name, "L’île d’Éloïse");
        assert_eq!(game.id, "0123456789abcdef");
        assert_eq!(game.icon, None);
        assert_eq!(game.page, b"<!DOCTYPE html>");
        assert_eq!(game.web, None);
        let icon = vec![7; (ICON_SIDE * ICON_SIDE * 4) as usize];
        let mut parts = usual();
        parts.push(part(b"ICON", &icon));
        assert_eq!(read(&pack(&parts)).unwrap().icon, Some(icon));
    }

    #[test]
    fn a_web_game_is_read_back_whole_or_not_at_all() {
        let web = |screen: &[u8]| {
            let mut parts = usual();
            parts.extend([
                part(b"BOIT", b"<html>"),
                part(b"JEUW", b"PK"),
                part(b"ECRA", screen),
            ]);
            parts
        };
        for (screen, upright) in [("couche", false), ("libre", false), ("debout", true)] {
            let game = read(&pack(&web(screen.as_bytes()))).unwrap();
            assert_eq!(
                game.web,
                Some(WebGame {
                    frame: b"<html>".to_vec(),
                    files: b"PK".to_vec(),
                    upright
                })
            );
        }
        assert_eq!(read(&pack(&web(b"de travers"))), Err(PackError::Damaged));
        for missing in 3..6 {
            let mut parts = web(b"libre");
            parts.remove(missing);
            assert_eq!(read(&pack(&parts)), Err(PackError::Damaged), "{missing}");
        }
    }

    #[test]
    fn a_damaged_pack_is_refused() {
        let good = pack(&usual());
        for end in 0..good.len() {
            assert_eq!(read(&good[..end]), Err(PackError::Damaged), "coupé à {end}");
        }
        let wrong = |change: &dyn Fn(&mut Vec<Vec<u8>>)| {
            let mut parts = usual();
            change(&mut parts);
            assert_eq!(read(&pack(&parts)), Err(PackError::Damaged));
        };
        wrong(&|p| p.push(part(b"PAGE", b"deux pages")));
        wrong(&|p| p.push(part(b"AUTR", b"")));
        wrong(&|p| p[1] = part(b"NUME", b"../../../../../.."));
        wrong(&|p| p[1] = part(b"NUME", b"0123456789ABCDEF"));
        wrong(&|p| p[2] = part(b"PAGE", b""));
        wrong(&|p| p[0] = part(b"NOM.", &[0xff, 0xfe]));
        wrong(&|p| p.push(part(b"ICON", b"trop petite")));
    }

    #[test]
    fn the_pack_at_the_end_of_a_program_is_found() {
        let pack = pack(&usual());
        let program = b"\x7fELF un programme";
        let file = [
            program.as_slice(),
            &pack,
            &(pack.len() as u32).to_le_bytes(),
            END,
        ]
        .concat();
        assert_eq!(tail(&file), Ok(pack.as_slice()));
        assert_eq!(tail(program), Err(PackError::Empty));
        assert_eq!(tail(b"FORGEFIN"), Err(PackError::Damaged));
        assert_eq!(tail(b"\xff\xff\xff\xffFORGEFIN"), Err(PackError::Damaged));
    }
}
