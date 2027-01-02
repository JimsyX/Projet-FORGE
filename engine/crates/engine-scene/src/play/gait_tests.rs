//! Marcher juste (14q-4) : partir et s'arrêter en douceur, monter et descendre escaliers et pentes.

use super::*;
use crate::editor::{BodyKind, Object, ObjectId, ObjectKind};

fn thing(id: u32, kind: ObjectKind, at: [i32; 3], size: [i32; 3]) -> Object {
    Object {
        id: ObjectId(id),
        name: format!("objet {id}"),
        kind,
        position: at.into(),
        yaw: 0,
        size: size.into(),
        color: [200, 120, 40],
        group: String::new(),
        body: BodyKind::Fixed,
        bounce: 0,
        matter: None,
        life: None,
        mood: None,
        alive: false,
        set: 0,
    }
}

/// Un héros de la taille d'un homme, 1,5 m devant l'origine, sur un grand sol.
fn yard(more: Vec<Object>) -> Vec<Object> {
    let him = thing(1, ObjectKind::Cube, [0, 0, 1500], [590, 1780, 300]);
    let floor = thing(2, ObjectKind::Cube, [0, -100, 0], [40_000, 100, 40_000]);
    [him, floor].into_iter().chain(more).collect()
}

fn walks(gait: Option<Gait>, speed: i32, more: Vec<Object>) -> Play {
    let setup = PlaySetup {
        hero: Some(Hero {
            object: ObjectId(1),
            speed,
            turn: true,
        }),
        physics: Some(Physics {
            gravity: EARTH_GRAVITY,
        }),
        gait,
        ..Default::default()
    };
    let doc = SceneDoc::from_objects(yard(more)).unwrap();
    Play::new(&doc, &setup, 0).unwrap()
}

fn height(play: &Play) -> f64 {
    play.bodies()[0].position.y as f64 / 60_000.0
}

const GAITS: [Option<Gait>; 2] = [Some(Gait::Smooth), Some(Gait::Quick)];

#[test]
fn every_staircase_of_blocks_is_climbed() {
    for gait in GAITS {
        for (rise, tread) in [
            (150, 300),
            (150, 400),
            (150, 600),
            (150, 1000),
            (100, 300),
            (180, 280),
            (200, 250),
            (50, 300),
        ] {
            for full in [false, true] {
                for speed in [700, 1400, 3800] {
                    let blocks = (0..6i32).map(|k| {
                        let (y, h) = if full {
                            (0, rise * (k + 1))
                        } else {
                            (rise * k, rise)
                        };
                        let at = [0, y, -tread * k - tread / 2];
                        thing(3 + k as u32, ObjectKind::Cube, at, [2000, h, tread])
                    });
                    let mut play = walks(gait, speed, blocks.collect());
                    play.set_input(0, 1);
                    let mut top = 0.0f64;
                    for _ in 0..800 {
                        play.step();
                        top = top.max(height(&play));
                    }
                    let all = f64::from(rise * 6) / 1000.0;
                    assert!(
                        top > all - 0.001,
                        "{gait:?} {rise} × {tread} à {speed} : {top}"
                    );
                }
            }
        }
    }
}

/// Une montée de cette forme, dont le bas est à l'origine.
fn slope(kind: ObjectKind, [w, h, d]: [i32; 3], yaw: i32) -> Object {
    let (x, z) = match yaw {
        0 => (0, -d / 2),
        _ => (d / 2, 0),
    };
    let mut slope = thing(3, kind, [x, 0, z], [w, h, d]);
    slope.yaw = yaw;
    slope
}

#[test]
fn ramps_and_stairs_are_climbed_and_walked_down_without_leaving_the_ground() {
    for gait in GAITS {
        for kind in [ObjectKind::Ramp, ObjectKind::Stairs] {
            for (h, d) in [(900, 3000), (1080, 1800), (1500, 1500), (400, 4000)] {
                for speed in [700, 1400, 3800] {
                    let what = format!("{gait:?} {kind:?} {h} × {d} à {speed}");
                    let top = thing(4, ObjectKind::Cube, [0, 0, -d - 2000], [2000, h, 4000]);
                    let mut play =
                        walks(gait, speed, vec![slope(kind.clone(), [2000, h, d], 0), top]);
                    let all = f64::from(h) / 1000.0;
                    play.set_input(0, 1);
                    let mut steps = 0;
                    while play.bodies()[0].position.z > -i64::from(d + 1000) * FINE {
                        play.step();
                        steps += 1;
                        assert!(play.bodies()[0].grounded, "{what} : il décolle");
                        assert!(steps < 900, "{what} : bloqué à {}", height(&play));
                    }
                    assert!(
                        (height(&play) - all).abs() < 0.002,
                        "{what} : {}",
                        height(&play)
                    );
                    play.set_input(0, -1);
                    while play.bodies()[0].position.z < 1000 * FINE {
                        play.step();
                        steps += 1;
                        assert!(
                            play.bodies()[0].grounded,
                            "{what} : il décolle en descendant"
                        );
                        assert!(steps < 1800, "{what} : ne redescend pas");
                    }
                    assert!(height(&play).abs() < 0.002, "{what} : {}", height(&play));
                }
            }
        }
    }
}

#[test]
fn a_turned_ramp_goes_up_the_other_way() {
    // Un quart de tour : son devant, le bas, est à droite ; on le monte vers la gauche.
    let mut ramp = slope(ObjectKind::Ramp, [2000, 900, 3000], 90);
    ramp.position = IVec3::new(-2500, 0, 1500);
    let mut play = walks(Some(Gait::Quick), 1400, vec![ramp]);
    play.set_input(-1, 0);
    let mut top = 0.0f64;
    for _ in 0..200 {
        play.step();
        top = top.max(height(&play));
    }
    assert!((top - 0.9).abs() < 0.002, "{top}");
}

#[test]
fn walls_and_steep_slopes_stop_him() {
    for gait in GAITS {
        for (what, wall) in [
            (
                "un mur de 25 cm",
                thing(3, ObjectKind::Cube, [0, 0, -500], [4000, 250, 1000]),
            ),
            (
                "un mur",
                thing(3, ObjectKind::Cube, [0, 0, -500], [4000, 3000, 1000]),
            ),
            (
                "une pente de 60°",
                slope(ObjectKind::Ramp, [4000, 2600, 1500], 0),
            ),
        ] {
            for speed in [1400, 3800] {
                let mut play = walks(gait, speed, vec![wall.clone()]);
                play.set_input(0, 1);
                for _ in 0..240 {
                    play.step();
                }
                let up = height(&play);
                assert!(up < 0.06, "{gait:?} {what} à {speed} : monté à {up}");
            }
        }
        // Une caisse se pousse, elle ne s'escalade pas.
        let mut crate_ = thing(3, ObjectKind::Cube, [0, 0, 500], [600, 150, 300]);
        crate_.body = BodyKind::Mobile;
        let mut play = walks(gait, 1400, vec![crate_]);
        play.set_input(0, 1);
        for _ in 0..120 {
            play.step();
        }
        assert!(height(&play) < 0.01, "{gait:?} : {}", height(&play));
        assert!(
            play.bodies()[2].position.z < 0,
            "{gait:?} : la caisse n'a pas bougé"
        );
    }
}

#[test]
fn he_starts_and_stops_softly() {
    for (speed, most) in [(700, 9), (1400, 9), (3800, 15)] {
        let mut play = walks(Some(Gait::Smooth), speed, vec![]);
        let mut was = 0;
        let mut run = |play: &mut Play| {
            let from = play.bodies()[0].position.z;
            play.step();
            let went = from - play.bodies()[0].position.z;
            let change = (went - was).abs();
            was = went;
            assert!(
                change * 8 <= i64::from(speed),
                "à {speed} : d'un coup, {change}"
            );
            went
        };
        play.set_input(0, 1);
        let start = (0..60)
            .take_while(|_| run(&mut play) < i64::from(speed))
            .count();
        play.set_input(0, 0);
        let stop = (0..60).take_while(|_| run(&mut play) > 0).count();
        assert!(
            (8..=most).contains(&start),
            "à {speed} : part en {start} pas"
        );
        assert!(
            (8..=most).contains(&stop),
            "à {speed} : s'arrête en {stop} pas"
        );
    }
    // Au doigt près : tout de suite.
    let mut play = walks(Some(Gait::Quick), 1400, vec![]);
    play.set_input(0, 1);
    play.step();
    assert_eq!(play.bodies()[0].position.z, 1500 * FINE - 1400);
}

#[test]
fn a_patrol_turns_softly_and_keeps_its_path() {
    let guard = thing(3, ObjectKind::Cube, [5000, 0, 0], [590, 1780, 300]);
    let doc = SceneDoc::from_objects(yard(vec![guard])).unwrap();
    let setup = PlaySetup {
        rules: vec![Rule {
            when: When::Start,
            only: vec![],
            actions: vec![Action::Patrol {
                target: Target::Object(ObjectId(3)),
                by: IVec3::new(0, 0, 3000),
                speed: 1400,
                turn: true,
            }],
        }],
        physics: Some(Physics {
            gravity: EARTH_GRAVITY,
        }),
        gait: Some(Gait::Smooth),
        ..Default::default()
    };
    let mut play = Play::new(&doc, &setup, 0).unwrap();
    let (mut low, mut high, mut turns, mut was, mut ahead) = (i64::MAX, 0, 0, 0, true);
    for _ in 0..1200 {
        let from = play.bodies()[2].position.z;
        play.step();
        let at = play.bodies()[2].position;
        let went = at.z - from;
        assert!((went - was).abs() < 200, "un à-coup : {was} puis {went}");
        if went != 0 && (went > 0) != ahead {
            (ahead, turns) = (!ahead, turns + 1);
        }
        was = went;
        (low, high) = (low.min(at.z), high.max(at.z));
        assert_eq!(at.x, 5000 * FINE);
    }
    assert!((2970..3030).contains(&(high / FINE)), "{}", high / FINE);
    assert!((-30..=30).contains(&(low / FINE)), "{}", low / FINE);
    assert!((5..=8).contains(&turns), "{turns}");
}

/// La partie de référence (14q-4), la même que dans la page (`packages/engine/test/gait.ts`), « La montée » :
/// deux personnes suivent une lanterne ; elles prennent leur élan, montent un escalier, traversent le palier et
/// redescendent par la pente, dans un sens puis dans l'autre. Le héros saute sur une plateforme qui va et vient.
fn reference() -> (Vec<Object>, PlaySetup) {
    let person = |id, who: &str, at, size| Object {
        life: Some(crate::editor::Life::Auto),
        ..lively_tests::asset(id, who, at, size)
    };
    let climber = |object: Object| Object {
        group: "Grimpeur".into(),
        ..object
    };
    let mut lantern = thing(7, ObjectKind::Sphere, [2500, 2600, 5500], [300; 3]);
    lantern.body = BodyKind::Ghost;
    let mut summit = thing(8, ObjectKind::Cube, [2500, 1080, 0], [2000, 20, 300]);
    summit.body = BodyKind::Ghost;
    let mut down = thing(6, ObjectKind::Ramp, [2500, 0, -2150], [2000, 1080, 2700]);
    down.yaw = 180;
    let color = |color, object: Object| Object { color, ..object };
    let wood = |object| color([200, 160, 120], object);
    let objects = vec![
        person(1, "lea", [-1500, 300, 2000], [476, 1599, 313]),
        color(
            [150, 170, 140],
            thing(2, ObjectKind::Cube, [0, -200, 0], [20_000, 200, 16_000]),
        ),
        color(
            [111, 143, 184],
            thing(3, ObjectKind::Cube, [-1500, 0, 2000], [2000, 300, 2000]),
        ),
        wood(thing(
            4,
            ObjectKind::Stairs,
            [2500, 0, 1700],
            [2000, 1080, 1800],
        )),
        wood(thing(5, ObjectKind::Cube, [2500, 0, 0], [2000, 1080, 1600])),
        wood(down),
        color([255, 209, 102], lantern),
        color([228, 87, 46], summit),
        climber(person(9, "lea", [2200, 0, 4200], [476, 1599, 313])),
        climber(person(10, "mannequin", [2900, 0, 5200], [588, 1779, 294])),
    ];
    use lively_tests::{after, count, end, one, parade, rule};
    let climbers = || Target::Group("Grimpeur".into());
    let rules = vec![
        rule(
            When::Start,
            vec![
                parade(3, [0, 0, -4500], 1600),
                parade(7, [0, 0, -11_000], 2400),
                Action::Follow {
                    target: climbers(),
                    goal: one(7),
                    speed: 2200,
                    away: false,
                    range: 0,
                    turn: true,
                },
            ],
        ),
        rule(
            When::Every {
                ms: 1700,
                to: Some(2600),
            },
            vec![
                Action::Jump {
                    target: Target::Hero,
                    height: 600,
                },
                count(1),
            ],
        ),
        rule(
            When::Touch {
                a: one(8),
                b: climbers(),
            },
            vec![count(2)],
        ),
        after(
            12_000,
            vec![
                Action::Gesture {
                    target: Target::Hero,
                    gesture: Gesture::Cheer,
                },
                end(true),
            ],
        ),
    ];
    let counter = |id, name: &str| Counter {
        id,
        name: name.into(),
        start: 0,
        shown: true,
    };
    let setup = PlaySetup {
        hero: Some(Hero {
            object: ObjectId(1),
            speed: 1600,
            turn: true,
        }),
        counters: vec![counter(1, "Sauts"), counter(2, "Passages")],
        physics: Some(Physics {
            gravity: EARTH_GRAVITY,
        }),
        rules,
        seed: Some(2028),
        gait: Some(Gait::Smooth),
        ..Default::default()
    };
    (objects, setup)
}

const REFERENCE_COUNTS: [i64; 2] = [5, 4];
const REFERENCE_PRINT: u64 = 0x3ebf_71dc_8180_ac26;

#[test]
fn the_climb_ends_the_same_everywhere() {
    let (objects, setup) = reference();
    // Vivants ou immobiles, c'est la même partie : les pieds ne changent rien au jeu.
    let still: Vec<Object> = (objects.iter().cloned())
        .map(|o| Object { life: None, ..o })
        .collect();
    for objects in [objects, still] {
        let mut p = lively_tests::play(objects, &setup);
        let mut top = [0i32; 2];
        while p.ending().is_none() {
            p.step();
            for (top, i) in top.iter_mut().zip([8, 9]) {
                *top = (*top).max((p.bodies()[i].position_m().y * 1000.0) as i32);
            }
        }
        assert_eq!(top, [1080; 2], "ils sont montés sur le palier");
        lively_tests::run(&mut p, 96);
        let counts = [1, 2].map(|c| p.value(c).unwrap());
        assert_eq!(
            (counts, format!("{:016x}", p.fingerprint())),
            (REFERENCE_COUNTS, format!("{REFERENCE_PRINT:016x}"))
        );
    }
}
