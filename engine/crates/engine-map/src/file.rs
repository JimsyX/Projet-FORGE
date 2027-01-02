//! Le fichier d'une carte, en binaire compact.
//!
//! ```text
//! « FMAP » · version (1 octet) · nombre de départ (4) · nombre de parties (1)
//! puis, pour chaque partie : sa sorte (1) · son codage (1) · sa longueur (4) · ses octets
//! ```
//!
//! Une seule sorte existe : 1, le plan. Son codage 0 range les valeurs au bit près, les cases pareilles
//! comptées ensemble. Les morceaux de terrain des cartes ouvertes seront d'autres sortes, et le nombre de
//! départ leur servira (ici, toujours 0). Une partie inconnue est refusée : on ne montre pas une carte à moitié.
//!
//! Une carte n'a qu'une seule écriture : tout ce qui n'est pas exactement ce que l'on écrirait est refusé.

use crate::plan::{BLOCK, Cell, EMPTY, Edge, MAX_ROOMS, Map, MapError, Opening, Room, SIDE, index};

const MAGIC: &[u8; 4] = b"FMAP";
pub const FILE_VERSION: u8 = 1;
const PLAN: u8 = 1;
const PACKED: u8 = 0;
const HEADER: usize = 10;
const SECTION: usize = 6;
/// Aucune carte fermée ne dépasse cela ; plus lourd, le fichier n'est même pas lu.
pub const MAX_FILE_BYTES: usize = 32 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MapFileError {
    /// Pas une carte, ou abîmée.
    Damaged,
    /// Faite par une version plus récente.
    TooNew,
}

impl MapFileError {
    pub fn code(self) -> &'static str {
        match self {
            MapFileError::Damaged => "map-damaged",
            MapFileError::TooNew => "map-too-new",
        }
    }
}

impl std::fmt::Display for MapFileError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            MapFileError::Damaged => "carte illisible",
            MapFileError::TooNew => "carte faite par une version plus récente",
        })
    }
}

#[derive(Default)]
struct Writer {
    bytes: Vec<u8>,
    used: u32,
}

impl Writer {
    fn put(&mut self, value: u32, bits: u32) {
        for i in (0..bits).rev() {
            if self.used.is_multiple_of(8) {
                self.bytes.push(0);
            }
            if let Some(last) = self.bytes.last_mut() {
                *last |= ((value >> i & 1) as u8) << (7 - self.used % 8);
            }
            self.used += 1;
        }
    }

    /// Un nombre d'au moins 1, court s'il est petit (code gamma d'Elias).
    fn put_count(&mut self, n: u32) {
        let bits = n.ilog2();
        self.put(0, bits);
        self.put(n, bits + 1);
    }

    fn color(&mut self, c: [u8; 3]) {
        for v in c {
            self.put(v.into(), 8);
        }
    }
}

struct Reader<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl Reader<'_> {
    fn get(&mut self, bits: u32) -> Option<u32> {
        let mut value = 0;
        for _ in 0..bits {
            let byte = self.bytes.get(self.at / 8)?;
            value = value << 1 | u32::from(byte >> (7 - self.at % 8) & 1);
            self.at += 1;
        }
        Some(value)
    }

    fn small(&mut self, bits: u32) -> Option<u8> {
        u8::try_from(self.get(bits)?).ok()
    }

    fn count(&mut self) -> Option<u32> {
        let mut bits = 0;
        while self.get(1)? == 0 {
            bits += 1;
            if bits > 12 {
                return None;
            }
        }
        Some(1 << bits | self.get(bits)?)
    }

    fn color(&mut self) -> Option<[u8; 3]> {
        Some([self.small(8)?, self.small(8)?, self.small(8)?])
    }
}

impl Map {
    /// Les octets de cette carte ; `None` si elle est vide.
    pub fn to_bytes(&self) -> Option<Vec<u8>> {
        let plan = self.pack()?;
        let mut out = Vec::with_capacity(HEADER + SECTION + plan.len());
        out.extend_from_slice(MAGIC);
        out.push(FILE_VERSION);
        out.extend_from_slice(&0u32.to_le_bytes());
        out.push(1);
        out.extend_from_slice(&[PLAN, PACKED]);
        out.extend_from_slice(&(plan.len() as u32).to_le_bytes());
        out.extend_from_slice(&plan);
        Some(out)
    }

    /// Lit une carte. Rien n'est cru sur parole : elle est refaite, pesée, puis réécrite, et doit redonner
    /// exactement les mêmes octets.
    pub fn from_bytes(bytes: &[u8]) -> Result<Map, MapFileError> {
        if bytes.len() > MAX_FILE_BYTES || bytes.get(..4) != Some(MAGIC) {
            return Err(MapFileError::Damaged);
        }
        if bytes.get(4).is_some_and(|&v| v > FILE_VERSION) {
            return Err(MapFileError::TooNew);
        }
        let map = bytes
            .get(HEADER + SECTION..)
            .and_then(Map::unpack)
            .ok_or(MapFileError::Damaged)?;
        if map.to_bytes().as_deref() != Some(bytes) || map.check_weight() != Ok::<_, MapError>(()) {
            return Err(MapFileError::Damaged);
        }
        Ok(map)
    }

    fn pack(&self) -> Option<Vec<u8>> {
        let b = self.bounds()?;
        let mut w = Writer::default();
        w.put(self.height.into(), 13);
        w.put(self.rooms.len() as u32, 6);
        for room in &self.rooms {
            w.color(room.floor);
            w.color(room.wall);
        }
        for v in [b.from.x, b.from.z, b.to.x - b.from.x, b.to.z - b.from.z] {
            w.put(v.into(), 6);
        }
        let mut cells = (b.from.z..=b.to.z)
            .flat_map(|z| (b.from.x..=b.to.x).map(move |x| self.cells[index(Cell { x, z })]))
            .peekable();
        while let Some(value) = cells.next() {
            let mut n = 1;
            while cells.next_if_eq(&value).is_some() {
                n += 1;
            }
            w.put(value.into(), 6);
            w.put_count(n);
        }
        w.put_count(self.openings.len() as u32 + 1);
        for (e, o) in &self.openings {
            w.put(e.upright.into(), 1);
            w.put(e.z.into(), 7);
            w.put(e.x.into(), 7);
            w.put(*o as u32, 2);
        }
        Some(w.bytes)
    }

    fn unpack(bytes: &[u8]) -> Option<Map> {
        let mut r = Reader { bytes, at: 0 };
        let height = u16::try_from(r.get(13)?).ok()?;
        if !(crate::MIN_HEIGHT_MM..=crate::MAX_HEIGHT_MM).contains(&height) {
            return None;
        }
        let count = r.get(6)? as usize;
        if count > MAX_ROOMS {
            return None;
        }
        let mut map = Map {
            height,
            ..Map::default()
        };
        for _ in 0..count {
            map.rooms.push(Room {
                floor: r.color()?,
                wall: r.color()?,
            });
        }
        let (x0, z0) = (r.small(6)?, r.small(6)?);
        let (w, d) = (r.small(6)? + 1, r.small(6)? + 1);
        if x0 + w > SIDE || z0 + d > SIDE {
            return None;
        }
        let total = usize::from(w) * usize::from(d);
        let mut used = [false; 64];
        let mut at = 0;
        while at < total {
            let value = r.small(6)?;
            let n = r.count()? as usize;
            if n > total - at || (value != BLOCK && usize::from(value) > count) {
                return None;
            }
            used[usize::from(value)] = true;
            for i in at..at + n {
                let (x, z) = (i % usize::from(w), i / usize::from(w));
                map.cells[index(Cell {
                    x: x0 + x as u8,
                    z: z0 + z as u8,
                })] = value;
            }
            at += n;
        }
        // Chaque pièce annoncée a au moins une case.
        if (1..=count).any(|i| !used[i]) || map.cells.iter().all(|&c| c == EMPTY) {
            return None;
        }
        for _ in 1..r.count()? {
            let edge = Edge {
                upright: r.get(1)? == 1,
                z: r.small(7)?,
                x: r.small(7)?,
            };
            let opening = match r.get(2)? {
                0 => Opening::Door,
                1 => Opening::Window,
                2 => Opening::Gap,
                _ => return None,
            };
            if !map.is_wall(edge) {
                return None;
            }
            map.openings.insert(edge, opening);
        }
        Some(map)
    }
}
