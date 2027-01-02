//! Des cartes prêtes à modifier.

use crate::plan::{Cell, Edge, Map, MapOp, Opening, Rect, Room};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Starter {
    /// Une pièce, une porte, deux fenêtres.
    Room,
    /// Un petit logement : trois pièces et leurs portes.
    Home,
    /// Une arène à murs bas, avec des piliers pour se cacher.
    Arena,
    /// Des couloirs et quatre salles.
    Halls,
}

impl Starter {
    pub fn parse(id: &str) -> Option<Self> {
        Some(match id {
            "room" => Starter::Room,
            "home" => Starter::Home,
            "arena" => Starter::Arena,
            "halls" => Starter::Halls,
            _ => return None,
        })
    }

    fn ops(self) -> Vec<MapOp> {
        use Opening::{Door, Gap, Window};
        let rect = |x0, z0, x1, z1| Rect {
            from: Cell { x: x0, z: z0 },
            to: Cell { x: x1, z: z1 },
        };
        let room = |x0, z0, x1, z1| MapOp::Room(rect(x0, z0, x1, z1));
        let block = |x0, z0, x1, z1| MapOp::Block(rect(x0, z0, x1, z1));
        // Un mur qui suit l'axe X, en haut de cette case ; `side` : un mur debout, à sa gauche.
        let open = |x, z, o| {
            MapOp::Open(
                Edge {
                    upright: false,
                    x,
                    z,
                },
                Some(o),
            )
        };
        let side = |x, z, o| {
            MapOp::Open(
                Edge {
                    upright: true,
                    x,
                    z,
                },
                Some(o),
            )
        };
        match self {
            Starter::Room => vec![
                room(28, 29, 35, 34),
                open(32, 35, Door),
                open(30, 29, Window),
                open(33, 29, Window),
            ],
            Starter::Home => vec![
                room(26, 30, 33, 35),
                room(34, 30, 38, 35),
                room(26, 26, 38, 29),
                open(30, 36, Door),
                side(34, 33, Door),
                open(29, 30, Door),
                open(36, 30, Door),
                open(28, 26, Window),
                open(32, 26, Window),
                open(36, 26, Window),
                side(39, 32, Window),
                side(26, 32, Window),
            ],
            Starter::Arena => vec![
                room(22, 22, 41, 41),
                MapOp::Paint(
                    1,
                    Room {
                        floor: [196, 170, 122],
                        wall: [158, 120, 88],
                    },
                ),
                MapOp::Height(1500),
                block(26, 26, 27, 27),
                block(36, 26, 37, 27),
                block(26, 36, 27, 37),
                block(36, 36, 37, 37),
                block(31, 31, 32, 32),
            ],
            Starter::Halls => vec![
                room(30, 22, 33, 41),
                room(20, 24, 29, 30),
                room(34, 24, 43, 30),
                room(20, 33, 29, 39),
                room(34, 33, 43, 39),
                side(30, 27, Door),
                side(34, 27, Door),
                side(30, 36, Gap),
                side(34, 36, Door),
                block(24, 27, 24, 27),
                block(39, 35, 39, 37),
            ],
        }
    }
}

impl Map {
    pub fn starter(kind: Starter) -> Map {
        // Chaque ordre est bon : un test le vérifie.
        kind.ops()
            .into_iter()
            .fold(Map::default(), |map, op| map.with(op).unwrap_or(map))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_order_of_every_starter_works() {
        for s in [Starter::Room, Starter::Home, Starter::Arena, Starter::Halls] {
            let mut map = Map::default();
            for op in s.ops() {
                map = map
                    .with(op)
                    .unwrap_or_else(|e| panic!("{s:?} {op:?} : {e}"));
            }
            assert_eq!(map, Map::starter(s));
            assert!(map.solids().len() < 60, "{s:?} : {}", map.solids().len());
        }
    }
}
