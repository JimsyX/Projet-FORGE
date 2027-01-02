//! Le plan : des cases, des pièces et des ouvertures, et les ordres qui le changent.

use std::collections::BTreeMap;

/// Côté du plan, en cases d'un mètre.
pub const SIDE: u8 = 64;
/// Une case vide : dehors.
pub const EMPTY: u8 = 0;
/// Une case pleine, du sol au haut des murs : pilier, rocher, comptoir.
pub const BLOCK: u8 = 63;
/// Les pièces portent les numéros 1 à 62.
pub const MAX_ROOMS: usize = 62;
/// Hauteur des murs, en millimètres.
pub const MIN_HEIGHT_MM: u16 = 500;
pub const MAX_HEIGHT_MM: u16 = 6000;
const USUAL_HEIGHT_MM: u16 = 2500;

const CELLS: usize = SIDE as usize * SIDE as usize;

/// Les couleurs données tour à tour aux nouvelles pièces : le sol, les murs.
const STYLES: [([u8; 3], [u8; 3]); 6] = [
    ([176, 137, 104], [236, 228, 214]),
    ([142, 157, 171], [214, 224, 232]),
    ([150, 168, 138], [226, 233, 214]),
    ([178, 148, 160], [240, 220, 224]),
    ([196, 178, 132], [244, 236, 208]),
    ([128, 130, 142], [205, 205, 214]),
];
const BLOCK_COLOR: [u8; 3] = [150, 146, 140];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Room {
    pub floor: [u8; 3],
    pub wall: [u8; 3],
}

/// Une case du plan : `x` vers la droite, `z` vers soi, de 0 à 63. Le milieu de la scène est entre les
/// cases 31 et 32.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cell {
    pub x: u8,
    pub z: u8,
}

/// Un rectangle de cases, bouts compris, dans l'ordre où le doigt l'a tracé.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rect {
    pub from: Cell,
    pub to: Cell,
}

impl Rect {
    fn inside(self) -> bool {
        [self.from.x, self.from.z, self.to.x, self.to.z]
            .iter()
            .all(|&v| v < SIDE)
    }

    fn cells(self) -> impl Iterator<Item = Cell> {
        let (x0, x1) = (self.from.x.min(self.to.x), self.from.x.max(self.to.x));
        let (z0, z1) = (self.from.z.min(self.to.z), self.from.z.max(self.to.z));
        (z0..=z1).flat_map(move |z| (x0..=x1).map(move |x| Cell { x, z }))
    }
}

/// Le bord entre deux cases voisines.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Edge {
    /// `false` : le bord du haut de la case (`x`, `z`), un mur qui suit l'axe X. `true` : son bord de
    /// gauche, un mur qui suit l'axe Z.
    pub upright: bool,
    pub z: u8,
    pub x: u8,
}

impl Edge {
    pub(crate) fn inside(self) -> bool {
        let (along, across) = if self.upright {
            (self.z, self.x)
        } else {
            (self.x, self.z)
        };
        along < SIDE && across <= SIDE
    }
}

/// Ce qui remplace un bout de mur.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Opening {
    Door,
    Window,
    /// Plus de mur du tout.
    Gap,
}

impl Opening {
    pub fn id(self) -> &'static str {
        match self {
            Opening::Door => "door",
            Opening::Window => "window",
            Opening::Gap => "gap",
        }
    }

    pub fn parse(id: &str) -> Option<Self> {
        [Opening::Door, Opening::Window, Opening::Gap]
            .into_iter()
            .find(|o| o.id() == id)
    }
}

/// Un ordre de la page.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MapOp {
    /// Parti d'une case vide ou pleine : une nouvelle pièce, dans les cases libres seulement. Parti d'une
    /// pièce : elle s'étend à tout le rectangle.
    Room(Rect),
    /// Des cases pleines.
    Block(Rect),
    /// Plus rien.
    Erase(Rect),
    /// Une porte, une fenêtre, un passage, ou de nouveau un mur.
    Open(Edge, Option<Opening>),
    /// Les couleurs d'une pièce.
    Paint(u8, Room),
    /// La hauteur de tous les murs.
    Height(u16),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MapError {
    /// Une case, une pièce ou une hauteur hors limites.
    OutOfBounds,
    TooManyRooms,
    /// Il n'y a pas de mur à cet endroit.
    NoWall,
    /// Trop de murs et de sols différents pour rester fluide.
    TooComplex,
}

impl MapError {
    pub fn code(self) -> &'static str {
        match self {
            MapError::OutOfBounds => "map-out-of-bounds",
            MapError::TooManyRooms => "map-too-many-rooms",
            MapError::NoWall => "map-no-wall",
            MapError::TooComplex => "map-too-complex",
        }
    }
}

impl std::fmt::Display for MapError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            MapError::OutOfBounds => "hors des limites du plan",
            MapError::TooManyRooms => "trop de pièces",
            MapError::NoWall => "aucun mur à cet endroit",
            MapError::TooComplex => "trop de murs différents",
        })
    }
}

/// Une carte. Toujours cohérente : chaque pièce a au moins une case, chaque ouverture est dans un mur.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Map {
    pub(crate) height: u16,
    pub(crate) rooms: Vec<Room>,
    pub(crate) cells: Vec<u8>,
    pub(crate) openings: BTreeMap<Edge, Opening>,
}

impl Default for Map {
    fn default() -> Self {
        Self {
            height: USUAL_HEIGHT_MM,
            rooms: Vec::new(),
            cells: vec![EMPTY; CELLS],
            openings: BTreeMap::new(),
        }
    }
}

impl Map {
    /// Plus une seule case : il n'y a pas de carte.
    pub fn is_empty(&self) -> bool {
        self.cells.iter().all(|&c| c == EMPTY)
    }

    pub fn height(&self) -> u16 {
        self.height
    }

    pub fn rooms(&self) -> &[Room] {
        &self.rooms
    }

    /// Les cases, ligne par ligne.
    pub fn cells(&self) -> &[u8] {
        &self.cells
    }

    pub fn openings(&self) -> impl Iterator<Item = (Edge, Opening)> {
        self.openings.iter().map(|(e, o)| (*e, *o))
    }

    /// Ce qu'il y a dans cette case ; hors du plan : rien.
    pub fn at(&self, x: i32, z: i32) -> u8 {
        let side = i32::from(SIDE);
        if (0..side).contains(&x) && (0..side).contains(&z) {
            self.cells[(z * side + x) as usize]
        } else {
            EMPTY
        }
    }

    /// Le plus petit rectangle qui contient tout, s'il y a quelque chose.
    pub fn bounds(&self) -> Option<Rect> {
        let side = usize::from(SIDE);
        let mut full = (self.cells.iter().enumerate())
            .filter(|(_, c)| **c != EMPTY)
            .map(|(i, _)| ((i % side) as u8, (i / side) as u8));
        let (x, z) = full.next()?;
        let mut r = Rect {
            from: Cell { x, z },
            to: Cell { x, z },
        };
        for (x, z) in full {
            r.from.x = r.from.x.min(x);
            r.to.x = r.to.x.max(x);
            r.to.z = z;
        }
        Some(r)
    }

    /// Les deux cases de chaque côté d'un bord : celle d'avant (en haut ou à gauche), celle d'après.
    pub(crate) fn sides(&self, e: Edge) -> (u8, u8) {
        let (x, z) = (i32::from(e.x), i32::from(e.z));
        let before = if e.upright {
            self.at(x - 1, z)
        } else {
            self.at(x, z - 1)
        };
        (before, self.at(x, z))
    }

    /// Y a-t-il un mur (ou une ouverture dans ce mur) sur ce bord ? Un bloc plein est son propre mur.
    pub fn is_wall(&self, e: Edge) -> bool {
        let (a, b) = self.sides(e);
        e.inside() && a != b && a != BLOCK && b != BLOCK
    }

    /// La carte une fois cet ordre appliqué.
    pub fn with(&self, op: MapOp) -> Result<Map, MapError> {
        let mut next = self.clone();
        match op {
            MapOp::Room(r) => next.draw_room(r)?,
            MapOp::Block(r) => next.fill(r, BLOCK)?,
            MapOp::Erase(r) => next.fill(r, EMPTY)?,
            MapOp::Open(edge, opening) => {
                if !self.is_wall(edge) {
                    return Err(MapError::NoWall);
                }
                match opening {
                    Some(o) => next.openings.insert(edge, o),
                    None => next.openings.remove(&edge),
                };
            }
            MapOp::Paint(room, colors) => {
                let i = usize::from(room).checked_sub(1);
                *i.and_then(|i| next.rooms.get_mut(i))
                    .ok_or(MapError::OutOfBounds)? = colors;
            }
            MapOp::Height(mm) => {
                if !(MIN_HEIGHT_MM..=MAX_HEIGHT_MM).contains(&mm) {
                    return Err(MapError::OutOfBounds);
                }
                next.height = mm;
            }
        }
        next.tidy();
        next.check_weight()?;
        Ok(next)
    }

    pub(crate) fn check_weight(&self) -> Result<(), MapError> {
        if self.solids().len() > crate::MAX_SOLIDS {
            return Err(MapError::TooComplex);
        }
        Ok(())
    }

    fn fill(&mut self, r: Rect, value: u8) -> Result<(), MapError> {
        if !r.inside() {
            return Err(MapError::OutOfBounds);
        }
        for c in r.cells() {
            self.cells[index(c)] = value;
        }
        Ok(())
    }

    fn draw_room(&mut self, r: Rect) -> Result<(), MapError> {
        if !r.inside() {
            return Err(MapError::OutOfBounds);
        }
        let start = self.cells[index(r.from)];
        if start != EMPTY && start != BLOCK {
            return self.fill(r, start);
        }
        // Une pièce tracée sur un bloc le creuse ; les autres pièces gardent leurs cases.
        let free: Vec<Cell> = r
            .cells()
            .filter(|&c| matches!(self.cells[index(c)], EMPTY | BLOCK))
            .collect();
        // Les pièces sont comptées une fois rangées : aucune n'est vide ici.
        if self.rooms.len() >= MAX_ROOMS {
            return Err(MapError::TooManyRooms);
        }
        let (floor, wall) = STYLES[self.rooms.len() % STYLES.len()];
        self.rooms.push(Room { floor, wall });
        let id = self.rooms.len() as u8;
        for c in free {
            self.cells[index(c)] = id;
        }
        Ok(())
    }

    /// Retire les pièces qui n'ont plus de case (les autres se suivent, dans le même ordre) et les
    /// ouvertures qui ne sont plus dans un mur.
    fn tidy(&mut self) {
        let mut number = [EMPTY; 64];
        number[usize::from(BLOCK)] = BLOCK;
        for &c in &self.cells {
            if c != EMPTY && c != BLOCK {
                number[usize::from(c)] = 1;
            }
        }
        let mut kept = Vec::new();
        for (i, room) in self.rooms.iter().enumerate() {
            if number[i + 1] != EMPTY {
                kept.push(*room);
                number[i + 1] = kept.len() as u8;
            }
        }
        self.rooms = kept;
        for c in &mut self.cells {
            *c = number[usize::from(*c)];
        }
        let mut openings = std::mem::take(&mut self.openings);
        openings.retain(|e, _| self.is_wall(*e));
        self.openings = openings;
    }

    pub(crate) fn block_color(&self) -> [u8; 3] {
        BLOCK_COLOR
    }
}

pub(crate) fn index(c: Cell) -> usize {
    usize::from(c.z) * usize::from(SIDE) + usize::from(c.x)
}
