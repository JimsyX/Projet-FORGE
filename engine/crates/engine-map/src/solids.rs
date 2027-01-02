//! Du plan aux boîtes : les sols, les murs et les blocs, en millimètres dans la scène.
//!
//! Les boîtes voisines et pareilles n'en font qu'une. Aux coins, le carré commun revient au mur qui suit
//! l'axe X : deux boîtes ne se couvrent jamais, et l'image ne scintille pas.

use crate::plan::{BLOCK, EMPTY, Edge, Map, Opening, SIDE};

/// Une case mesure un mètre.
const CELL_MM: i32 = 1000;
/// Épaisseur des murs.
pub const WALL_MM: i32 = 200;
const HALF: i32 = WALL_MM / 2;
/// Le sol est une dalle dont le dessus est à la hauteur 0 : on y pose les objets comme partout.
const FLOOR_MM: i32 = 200;
/// Le haut d'une porte, et d'une fenêtre.
pub const DOOR_MM: i32 = 2100;
/// Le bas d'une fenêtre.
pub const SILL_MM: i32 = 900;
/// Ce qu'on voit d'un mur coupé.
pub const LOW_MM: i32 = 200;
/// Le plus de boîtes dans une carte : un téléphone les dessine et les heurte sans peine.
pub const MAX_SOLIDS: usize = 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SolidKind {
    Floor,
    /// Un mur qui suit l'axe X.
    WallX,
    /// Un mur qui suit l'axe Z.
    WallZ,
    Block,
}

/// Une boîte de la carte, de `min` à `max`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Solid {
    pub kind: SolidKind,
    pub min: [i32; 3],
    pub max: [i32; 3],
    pub color: [u8; 3],
}

impl Solid {
    /// Ce qui reste de cette boîte quand le mur est coupé pour voir derrière.
    pub fn cut(mut self) -> Option<Solid> {
        if self.kind == SolidKind::Floor {
            return Some(self);
        }
        self.max[1] = self.max[1].min(LOW_MM);
        (self.max[1] > self.min[1]).then_some(self)
    }
}

/// La place d'un bord de case dans la scène.
pub(crate) fn line(n: i32) -> i32 {
    (n - i32::from(SIDE) / 2) * CELL_MM
}

/// Ce qu'il y a sur un bord : un mur plein, une ouverture ; et la couleur de chaque côté.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Wall {
    opening: Option<Opening>,
    colors: ([u8; 3], [u8; 3]),
}

impl Map {
    fn wall(&self, upright: bool, along: i32, across: i32) -> Option<Wall> {
        let (x, z) = if upright {
            (across, along)
        } else {
            (along, across)
        };
        let edge = Edge {
            upright,
            x: u8::try_from(x).ok()?,
            z: u8::try_from(z).ok()?,
        };
        if !self.is_wall(edge) {
            return None;
        }
        let (a, b) = self.sides(edge);
        let color = |c: u8| {
            (c != EMPTY)
                .then(|| self.rooms.get(usize::from(c) - 1).map(|r| r.wall))
                .flatten()
        };
        // Dehors, le mur a la couleur de la pièce.
        let (a, b) = (color(a), color(b));
        Some(Wall {
            opening: self.openings.get(&edge).copied(),
            colors: (a.or(b)?, b.or(a)?),
        })
    }

    fn full(&self, upright: bool, along: i32, across: i32) -> bool {
        self.wall(upright, along, across)
            .is_some_and(|w| w.opening.is_none())
    }

    /// Toutes les boîtes de la carte, toujours dans le même ordre.
    pub fn solids(&self) -> Vec<Solid> {
        let mut out = Vec::new();
        for (i, room) in self.rooms.iter().enumerate() {
            self.flat(i as u8 + 1, |x0, z0, x1, z1| {
                out.push(Solid {
                    kind: SolidKind::Floor,
                    min: [line(x0), -FLOOR_MM, line(z0)],
                    max: [line(x1), 0, line(z1)],
                    color: room.floor,
                });
            });
        }
        // Un bloc dépasse d'un centimètre : son dessus ne se mêle pas à celui des murs.
        let top = i32::from(self.height) + 10;
        self.flat(BLOCK, |x0, z0, x1, z1| {
            out.push(Solid {
                kind: SolidKind::Block,
                min: [line(x0), -FLOOR_MM, line(z0)],
                max: [line(x1), top, line(z1)],
                color: self.block_color(),
            });
        });
        for upright in [false, true] {
            for across in 0..=i32::from(SIDE) {
                let mut along = 0;
                while along < i32::from(SIDE) {
                    along = self.run(upright, along, across, &mut out);
                }
            }
        }
        out
    }

    /// Le mur qui commence là, avec ceux qui le continuent tout droit ; renvoie où regarder ensuite.
    fn run(&self, upright: bool, from: i32, across: i32, out: &mut Vec<Solid>) -> i32 {
        let Some(wall) = self.wall(upright, from, across) else {
            return from + 1;
        };
        // Un mur en travers, plein, part-il de ce coin ? Celui de l'axe X passe ; l'autre s'arrête contre lui.
        let crossed = |v: i32| self.full(!upright, across - 1, v) || self.full(!upright, across, v);
        let mut to = from + 1;
        while self.wall(upright, to, across) == Some(wall) && !(upright && crossed(to)) {
            to += 1;
        }
        let reach = |v: i32| {
            if !crossed(v) {
                0
            } else if upright || wall.opening.is_some() {
                -HALF
            } else if self.full(upright, v - 1, across) && self.full(upright, v, across) {
                // Deux murs d'une autre couleur se suivent : ils se touchent au milieu du coin.
                0
            } else {
                HALF
            }
        };
        let (a0, a1) = (line(from) - reach(from), line(to) + reach(to));
        let middle = line(across);
        let height = i32::from(self.height);
        let mut slab = |y0: i32, y1: i32| {
            if y1 <= y0 {
                return;
            }
            let mut part = |c0: i32, c1: i32, color: [u8; 3]| {
                out.push(Solid {
                    kind: if upright {
                        SolidKind::WallZ
                    } else {
                        SolidKind::WallX
                    },
                    min: if upright { [c0, y0, a0] } else { [a0, y0, c0] },
                    max: if upright { [c1, y1, a1] } else { [a1, y1, c1] },
                    color,
                });
            };
            let (before, after) = wall.colors;
            if before == after {
                part(middle - HALF, middle + HALF, before);
            } else {
                part(middle - HALF, middle, before);
                part(middle, middle + HALF, after);
            }
        };
        match wall.opening {
            None => slab(0, height),
            Some(Opening::Door) => slab(DOOR_MM, height),
            Some(Opening::Window) => {
                slab(0, SILL_MM.min(height));
                slab(DOOR_MM, height);
            }
            Some(Opening::Gap) => {}
        }
        to
    }

    /// Couvre les cases de cette sorte avec peu de rectangles : le plus large possible, puis le plus long.
    fn flat(&self, kind: u8, mut each: impl FnMut(i32, i32, i32, i32)) {
        let side = i32::from(SIDE);
        let mut left: Vec<bool> = self.cells.iter().map(|&c| c == kind).collect();
        for z in 0..side {
            for x in 0..side {
                let at = |x: i32, z: i32| (z * side + x) as usize;
                if !left[at(x, z)] {
                    continue;
                }
                let x1 = (x..side).find(|&i| !left[at(i, z)]).unwrap_or(side);
                let z1 = (z + 1..side)
                    .find(|&j| (x..x1).any(|i| !left[at(i, j)]))
                    .unwrap_or(side);
                for j in z..z1 {
                    for i in x..x1 {
                        left[at(i, j)] = false;
                    }
                }
                each(x, z, x1, z1);
            }
        }
    }
}
