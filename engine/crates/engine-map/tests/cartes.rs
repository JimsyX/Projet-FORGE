//! Les cartes, de bout en bout : dessiner, calculer les murs, écrire, relire.

use engine_map::*;

fn cell(x: u8, z: u8) -> Cell {
    Cell { x, z }
}
fn rect(x0: u8, z0: u8, x1: u8, z1: u8) -> Rect {
    Rect {
        from: cell(x0, z0),
        to: cell(x1, z1),
    }
}
fn room(map: &Map, x0: u8, z0: u8, x1: u8, z1: u8) -> Map {
    map.with(MapOp::Room(rect(x0, z0, x1, z1))).unwrap()
}
fn edge(upright: bool, x: u8, z: u8) -> Edge {
    Edge { upright, x, z }
}

/// Un hasard toujours pareil.
struct Luck(u64);
impl Luck {
    fn up_to(&mut self, n: u64) -> u64 {
        self.0 = self
            .0
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (self.0 >> 33) % n
    }
}

fn overlap(a: &Solid, b: &Solid) -> bool {
    (0..3).all(|i| a.min[i] < b.max[i] && b.min[i] < a.max[i])
}

#[test]
fn a_room_has_one_floor_and_four_walls() {
    let map = room(&Map::default(), 30, 30, 33, 32);
    let s = map.solids();
    assert_eq!(s.iter().filter(|s| s.kind == SolidKind::Floor).count(), 1);
    assert_eq!(s.len(), 5, "{s:#?}");
    let floor = s[0];
    assert_eq!(
        (floor.min, floor.max),
        ([-2000, -200, -2000], [2000, 0, 1000])
    );
    // Les murs suivent les bords, 10 cm de chaque côté, et se rejoignent aux coins.
    assert_eq!(
        (s[1].min, s[1].max),
        ([-2100, 0, -2100], [2100, 2500, -1900])
    );
    assert_eq!(
        (s[3].min, s[3].max),
        ([-2100, 0, -1900], [-1900, 2500, 900])
    );
}

#[test]
fn drawing_from_a_room_extends_it_and_elsewhere_makes_a_new_one() {
    let one = room(&Map::default(), 10, 10, 13, 13);
    let longer = room(&one, 12, 12, 20, 12);
    assert_eq!(longer.rooms().len(), 1);
    assert_eq!(longer.at(20, 12), 1);
    // Parti du vide, le tracé ne prend pas les cases d'une autre pièce.
    let two = room(&one, 16, 13, 12, 10);
    assert_eq!(two.rooms().len(), 2);
    assert_eq!((two.at(13, 11), two.at(14, 11)), (1, 2));
    // Un seul mur entre les deux, une moitié par couleur.
    let between = (two.solids().into_iter())
        .filter(|s| s.kind == SolidKind::WallZ && s.min[0] >= -18100 && s.max[0] <= -17900);
    assert_eq!(between.count(), 2);
}

#[test]
fn doors_windows_and_gaps_open_the_wall() {
    let map = room(&Map::default(), 30, 30, 33, 33);
    let with = |o| map.with(MapOp::Open(edge(false, 31, 30), Some(o))).unwrap();
    let column = |m: &Map| -> Vec<(i32, i32)> {
        (m.solids().iter())
            .filter(|s| {
                s.kind == SolidKind::WallX
                    && s.min[0] <= -600
                    && s.max[0] >= -400
                    && s.max[2] < -1000
            })
            .map(|s| (s.min[1], s.max[1]))
            .collect()
    };
    assert_eq!(column(&map), [(0, 2500)]);
    assert_eq!(column(&with(Opening::Door)), [(2100, 2500)]);
    assert_eq!(column(&with(Opening::Window)), [(0, 900), (2100, 2500)]);
    assert_eq!(column(&with(Opening::Gap)), []);
    let low = with(Opening::Window).with(MapOp::Height(800)).unwrap();
    assert_eq!(column(&low), [(0, 800)]);
    // Pas de porte sans mur, et la porte part avec son mur.
    assert_eq!(
        map.with(MapOp::Open(edge(false, 31, 31), Some(Opening::Door))),
        Err(MapError::NoWall)
    );
    let gone = with(Opening::Door)
        .with(MapOp::Erase(rect(31, 30, 31, 30)))
        .unwrap();
    assert_eq!(gone.openings().count(), 0);
    assert_eq!(
        with(Opening::Door)
            .with(MapOp::Open(edge(false, 31, 30), None))
            .unwrap(),
        map
    );
}

#[test]
fn a_cut_wall_keeps_its_foot_and_loses_its_lintels() {
    let map = Map::starter(Starter::Room);
    for s in map.solids() {
        match (s.kind, s.cut()) {
            (SolidKind::Floor, c) => assert_eq!(c, Some(s)),
            (_, Some(c)) => assert!(c.max[1] == LOW_MM && s.min[1] == 0),
            (_, None) => assert_eq!(s.min[1], DOOR_MM),
        }
    }
}

#[test]
fn rooms_without_a_cell_disappear_and_the_others_keep_their_colors() {
    let map = room(&room(&Map::default(), 1, 1, 3, 3), 5, 5, 8, 8);
    let second = map.rooms()[1];
    let left = map.with(MapOp::Erase(rect(0, 0, 4, 4))).unwrap();
    assert_eq!((left.rooms(), left.at(6, 6)), (&[second][..], 1));
    let none = left.with(MapOp::Erase(rect(63, 63, 0, 0))).unwrap();
    assert!(none.is_empty() && none.to_bytes().is_none() && none.solids().is_empty());
}

#[test]
fn what_is_out_of_bounds_is_refused() {
    let map = room(&Map::default(), 0, 0, 63, 63);
    for op in [
        MapOp::Room(rect(0, 0, 64, 1)),
        MapOp::Paint(0, map.rooms()[0]),
        MapOp::Paint(2, map.rooms()[0]),
        MapOp::Height(499),
        MapOp::Height(6001),
    ] {
        assert_eq!(map.with(op), Err(MapError::OutOfBounds), "{op:?}");
    }
    assert_eq!(
        map.with(MapOp::Open(edge(true, 65, 0), None)),
        Err(MapError::NoWall)
    );
    let mut many = Map::default();
    for i in 0..MAX_ROOMS as u8 {
        many = room(&many, i, 0, i, 0);
    }
    assert_eq!(
        many.with(MapOp::Room(rect(0, 5, 0, 5))),
        Err(MapError::TooManyRooms)
    );
}

#[test]
fn random_plans_never_overlap_and_come_back_from_their_bytes() {
    let mut luck = Luck(7);
    let mut heaviest = 0;
    for _ in 0..120 {
        let mut map = Map::default();
        for _ in 0..40 {
            let mut at = || luck.up_to(24) as u8 + 20;
            let r = rect(at(), at(), at(), at());
            let e = edge(r.to.x.is_multiple_of(2), r.from.x, r.from.z);
            let op = match luck.up_to(8) {
                0..=2 => MapOp::Room(r),
                3 => MapOp::Block(Rect {
                    from: r.from,
                    to: r.from,
                }),
                4 => MapOp::Erase(Rect {
                    from: r.from,
                    to: cell(r.from.x, r.to.z),
                }),
                5 => MapOp::Open(e, Some(Opening::Door)),
                6 => MapOp::Open(e, Some(Opening::Window)),
                _ => MapOp::Open(e, Some(Opening::Gap)),
            };
            map = map.with(op).unwrap_or(map);
        }
        let solids = map.solids();
        for (i, a) in solids.iter().enumerate() {
            assert!((0..3).all(|k| a.max[k] > a.min[k]), "{a:?}");
            for b in &solids[i + 1..] {
                // Un mur entre dans le bloc qu'il touche ; deux linteaux peuvent se croiser à un coin.
                let hidden = a.kind == SolidKind::Block
                    || b.kind == SolidKind::Block
                    || (a.min[1] == DOOR_MM && b.min[1] == DOOR_MM)
                    || (a.max[1] <= SILL_MM && b.max[1] <= SILL_MM);
                assert!(hidden || !overlap(a, b), "{a:?}\n{b:?}");
            }
        }
        let bytes = map.to_bytes().unwrap();
        heaviest = heaviest.max(bytes.len());
        assert_eq!(Map::from_bytes(&bytes).unwrap(), map);
    }
    assert!(heaviest < 1500, "{heaviest} octets");
}

#[test]
fn the_ready_maps_are_tiny_and_never_change() {
    let sizes = [Starter::Room, Starter::Home, Starter::Arena, Starter::Halls]
        .map(|s| Map::starter(s).to_bytes().unwrap().len());
    assert!(sizes.iter().all(|&n| n < 200), "{sizes:?}");
    // Un fichier déjà gardé par quelqu'un doit toujours s'ouvrir : ces octets sont figés.
    let hex: String = Map::starter(Starter::Room)
        .to_bytes()
        .unwrap()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    assert_eq!(
        hex,
        "464d41500100000000010100150000004e2036112d1d9c9ace3a38a083020e9e4750a46800"
    );
}

#[test]
fn damaged_files_are_refused_without_a_crash() {
    let good = Map::starter(Starter::Home).to_bytes().unwrap();
    for n in 0..good.len() {
        assert_eq!(
            Map::from_bytes(&good[..n]),
            Err(MapFileError::Damaged),
            "coupé à {n}"
        );
    }
    let mut longer = good.clone();
    longer.push(0);
    assert_eq!(Map::from_bytes(&longer), Err(MapFileError::Damaged));
    let mut newer = good.clone();
    newer[4] = 2;
    assert_eq!(Map::from_bytes(&newer), Err(MapFileError::TooNew));
    // Un bit retourné : refusé, ou une autre carte tout aussi valable (une couleur, par exemple).
    for bit in 0..good.len() * 8 {
        let mut other = good.clone();
        other[bit / 8] ^= 1 << (bit % 8);
        if let Ok(map) = Map::from_bytes(&other) {
            assert_eq!(map.to_bytes().unwrap(), other);
        }
    }
    let mut luck = Luck(3);
    for _ in 0..20_000 {
        let mut noise = good[..16].to_vec();
        noise.extend(
            (0..luck.up_to(60))
                .map(|_| luck.0 as u8)
                .collect::<Vec<_>>(),
        );
        let _ = Map::from_bytes(&noise);
    }
}

#[test]
fn a_plan_too_heavy_is_refused() {
    // Des blocs en damier dans une grande pièce : chacun est une boîte, et le sol se découpe.
    let mut map = room(&Map::default(), 0, 0, 63, 63);
    let mut refused = None;
    'all: for z in 0..32u8 {
        for x in 0..32u8 {
            match map.with(MapOp::Block(rect(x * 2, z * 2, x * 2, z * 2))) {
                Ok(next) => map = next,
                Err(e) => {
                    refused = Some(e);
                    break 'all;
                }
            }
        }
    }
    assert_eq!(refused, Some(MapError::TooComplex));
    assert!(map.solids().len() <= MAX_SOLIDS);
}
