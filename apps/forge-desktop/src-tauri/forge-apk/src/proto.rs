//! Les deux fichiers « protobuf » qu'un fichier Google Play (AAB) contient à la place des fichiers
//! binaires d'un APK (14l-3) : `base/manifest/AndroidManifest.xml` et `base/resources.pb`.
//!
//! En clair : un message protobuf est une suite de champs (numéro, sorte, valeur) ; une valeur peut être
//! un message à son tour, précédé de sa longueur. Forge remplace un texte provisoire par le vrai et
//! refait les longueurs autour ; tout le reste est recopié tel quel. La lecture est stricte : un fichier
//! inattendu est refusé, jamais « réparé ».

use crate::ApkError;

/// Bien au-delà d'un manifeste (6 niveaux), très en deçà du danger.
const MAX_DEPTH: usize = 40;
/// `android:versionCode` (identifiant fixe d'Android).
const ATTR_VERSION_CODE: u64 = 0x0101_021b;

fn bad(why: &str) -> ApkError {
    ApkError::bad(format!("fichier Google Play illisible ({why})"))
}

#[derive(Clone, Debug, PartialEq)]
enum Value<'a> {
    Number(u64),
    /// Valeur de 4 ou 8 octets, recopiée.
    Fixed(&'a [u8]),
    /// Un texte, des octets ou un message.
    Bytes(std::borrow::Cow<'a, [u8]>),
}

#[derive(Clone, Debug, PartialEq)]
struct Field<'a> {
    number: u64,
    value: Value<'a>,
}

fn take_number(b: &mut &[u8]) -> Result<u64, ApkError> {
    let mut n = 0u64;
    for shift in (0..64).step_by(7) {
        let (&byte, rest) = b.split_first().ok_or_else(|| bad("tronqué"))?;
        *b = rest;
        let bits = u64::from(byte & 0x7f);
        if shift == 63 && bits > 1 {
            break;
        }
        n |= bits << shift;
        if byte & 0x80 == 0 {
            return Ok(n);
        }
    }
    Err(bad("nombre trop grand"))
}

fn put_number(out: &mut Vec<u8>, mut n: u64) {
    while n >= 0x80 {
        out.push(n as u8 | 0x80);
        n >>= 7;
    }
    out.push(n as u8);
}

fn take_bytes<'a>(b: &mut &'a [u8], n: u64) -> Result<&'a [u8], ApkError> {
    let n = usize::try_from(n)
        .ok()
        .filter(|&n| n <= b.len())
        .ok_or_else(|| bad("tronqué"))?;
    let (head, rest) = b.split_at(n);
    *b = rest;
    Ok(head)
}

fn fields(mut b: &[u8]) -> Result<Vec<Field<'_>>, ApkError> {
    let mut out = Vec::new();
    while !b.is_empty() {
        let tag = take_number(&mut b)?;
        if tag >> 3 == 0 {
            return Err(bad("champ sans numéro"));
        }
        let value = match tag & 7 {
            0 => Value::Number(take_number(&mut b)?),
            1 => Value::Fixed(take_bytes(&mut b, 8)?),
            5 => Value::Fixed(take_bytes(&mut b, 4)?),
            2 => {
                let n = take_number(&mut b)?;
                Value::Bytes(take_bytes(&mut b, n)?.into())
            }
            _ => return Err(bad("champ d'une sorte inconnue")),
        };
        out.push(Field {
            number: tag >> 3,
            value,
        });
    }
    Ok(out)
}

fn encode(fields: &[Field<'_>]) -> Vec<u8> {
    let mut out = Vec::new();
    for f in fields {
        let kind = match &f.value {
            Value::Number(_) => 0,
            Value::Fixed(b) if b.len() == 8 => 1,
            Value::Fixed(_) => 5,
            Value::Bytes(_) => 2,
        };
        put_number(&mut out, f.number << 3 | kind);
        match &f.value {
            Value::Number(n) => put_number(&mut out, *n),
            Value::Fixed(b) => out.extend_from_slice(b),
            Value::Bytes(b) => {
                put_number(&mut out, b.len() as u64);
                out.extend_from_slice(b);
            }
        }
    }
    out
}

/// Remplace partout le texte `old` (un texte entier, jamais un bout) par `new`. Renvoie combien de fois.
fn swap(
    message: &[u8],
    old: &[u8],
    new: &[u8],
    depth: usize,
) -> Result<(Vec<u8>, usize), ApkError> {
    if depth > MAX_DEPTH {
        return Err(bad("trop de niveaux"));
    }
    let mut count = 0;
    let mut all = fields(message)?;
    for f in &mut all {
        let Value::Bytes(b) = &f.value else { continue };
        if !crate::key::contains(b, old) {
            continue;
        }
        let edited = if &b[..] == old {
            count += 1;
            new.to_vec()
        } else {
            let (edited, n) = swap(b, old, new, depth + 1)?;
            count += n;
            edited
        };
        f.value = Value::Bytes(edited.into());
    }
    Ok((encode(&all), count))
}

/// Remplace un texte provisoire du lecteur modèle ; il doit y être, et ne plus y être ensuite.
pub(crate) fn replace(
    message: &[u8],
    what: &str,
    old: &str,
    new: &str,
) -> Result<Vec<u8>, ApkError> {
    let (out, count) = swap(message, old.as_bytes(), new.as_bytes(), 0)?;
    if count == 0 || (old != new && crate::key::contains(&out, old.as_bytes())) {
        return Err(bad(&format!("{what} : ce n'est pas un lecteur modèle")));
    }
    Ok(out)
}

/// Le champ `number`, s'il est un message (ou un texte).
fn bytes_of<'m, 'a>(message: &'m mut [Field<'a>], number: u64) -> Option<&'m mut Value<'a>> {
    message
        .iter_mut()
        .find(|f| f.number == number && matches!(f.value, Value::Bytes(_)))
        .map(|f| &mut f.value)
}

/// Écrit le numéro de version dans le manifeste : attribut `android:versionCode` de `<manifest>`.
///
/// Les numéros de champs sont ceux d'aapt2 (Resources.proto) : XmlNode.element = 1,
/// XmlElement.attribute = 4, XmlAttribute.value = 3, .resource_id = 5, .compiled_item = 6,
/// Item.prim = 7, Primitive.int_decimal_value = 6.
pub(crate) fn set_version_code(manifest: &[u8], code: u32) -> Result<Vec<u8>, ApkError> {
    let missing = || bad("numéro de version absent du manifeste");
    let mut node = fields(manifest)?;
    let element_slot = bytes_of(&mut node, 1).ok_or_else(missing)?;
    let Value::Bytes(element) = element_slot.clone() else {
        return Err(missing());
    };
    let mut element = fields(&element)?;
    let mut done = false;
    for slot in element.iter_mut().filter(|f| f.number == 4) {
        let Value::Bytes(raw) = &slot.value else {
            return Err(bad("attribut"));
        };
        let raw = raw.to_vec();
        let mut attribute = fields(&raw)?;
        if !attribute
            .iter()
            .any(|f| f.number == 5 && f.value == Value::Number(ATTR_VERSION_CODE))
        {
            continue;
        }
        *bytes_of(&mut attribute, 3).ok_or_else(missing)? =
            Value::Bytes(code.to_string().into_bytes().into());
        let item_slot = bytes_of(&mut attribute, 6).ok_or_else(missing)?;
        let Value::Bytes(item) = item_slot.clone() else {
            return Err(missing());
        };
        let mut item = fields(&item)?;
        let primitive_slot = bytes_of(&mut item, 7).ok_or_else(missing)?;
        let Value::Bytes(primitive) = primitive_slot.clone() else {
            return Err(missing());
        };
        let mut primitive = fields(&primitive)?;
        match primitive.as_mut_slice() {
            [Field { number: 6, value }] => *value = Value::Number(code.into()),
            _ => return Err(missing()),
        }
        *primitive_slot = Value::Bytes(encode(&primitive).into());
        *item_slot = Value::Bytes(encode(&item).into());
        slot.value = Value::Bytes(encode(&attribute).into());
        if std::mem::replace(&mut done, true) {
            return Err(bad("numéro de version en double"));
        }
    }
    if !done {
        return Err(missing());
    }
    *element_slot = Value::Bytes(encode(&element).into());
    Ok(encode(&node))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) fn text(number: u64, value: &str) -> Vec<u8> {
        message(number, value.as_bytes())
    }
    pub(crate) fn message(number: u64, content: &[u8]) -> Vec<u8> {
        encode(&[Field {
            number,
            value: Value::Bytes(content.into()),
        }])
    }
    pub(crate) fn number(number: u64, value: u64) -> Vec<u8> {
        encode(&[Field {
            number,
            value: Value::Number(value),
        }])
    }

    /// Un manifeste comme celui d'aapt2 : `<manifest versionCode=… versionName=… package=…>`.
    pub(crate) fn manifest(id: &str, version: &str, code: u32) -> Vec<u8> {
        let primitive = message(7, &number(6, code.into()));
        let code = [
            text(2, "versionCode"),
            text(3, &code.to_string()),
            number(5, ATTR_VERSION_CODE),
            message(6, &primitive),
        ]
        .concat();
        let name = [
            text(2, "versionName"),
            text(3, version),
            number(5, 0x0101_021c),
        ]
        .concat();
        let package = [text(2, "package"), text(3, id)].concat();
        let element = [
            text(3, "manifest"),
            message(4, &code),
            message(4, &name),
            message(4, &package),
        ]
        .concat();
        [message(1, &element), message(3, &number(1, 2))].concat()
    }

    #[test]
    fn textes_remplaces_et_longueurs_refaites() {
        let m = manifest("app.a", "0.0", 1);
        assert_eq!(
            encode(&fields(&m).unwrap()),
            m,
            "relu puis réécrit : pareil"
        );
        let long = "x".repeat(300);
        let out = replace(&m, "identifiant", "app.a", &long).unwrap();
        assert_eq!(out, manifest(&long, "0.0", 1));
        assert_eq!(replace(&out, "identifiant", &long, "app.a").unwrap(), m);
        assert!(replace(&m, "nom", "absent", "x")
            .unwrap_err()
            .to_string()
            .contains("nom : ce n'est pas un lecteur modèle"));
    }

    #[test]
    fn numero_de_version() {
        let m = manifest("app.a", "0.0", 1);
        for code in [1, 127, 128, 1_002_003, 2_000_999_999] {
            assert_eq!(
                set_version_code(&m, code).unwrap(),
                manifest("app.a", "0.0", code)
            );
        }
        assert!(set_version_code(&message(1, &text(3, "manifest")), 2).is_err());
        assert!(set_version_code(b"", 2).is_err());
    }

    #[test]
    fn fichiers_abimes_refuses_sans_plantage() {
        let m = manifest("app.forge.jeu", "0.0.0", 7);
        for end in 1..m.len() {
            let _ = set_version_code(&m[..end], 2);
            let _ = replace(&m[..end], "x", "app.forge.jeu", "app.b");
        }
        for at in 0..m.len() {
            for bit in 0..8 {
                let mut d = m.clone();
                d[at] ^= 1 << bit;
                let _ = set_version_code(&d, 2);
                let _ = replace(&d, "x", "app.forge.jeu", "app.b");
            }
        }
        // Des niveaux sans fin : arrêtés.
        let mut deep = b"cherche".to_vec();
        for _ in 0..200 {
            deep = message(1, &deep);
        }
        assert!(replace(&deep, "x", "cherche", "y").is_err());
        // Un nombre de plus de 64 bits, une longueur absurde.
        assert!(
            fields(&[0x08, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x7f]).is_err()
        );
        assert!(
            fields(&[0x0a, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01]).is_err()
        );
    }
}
