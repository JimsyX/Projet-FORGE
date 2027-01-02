//! La physique du mode jeu (14j) : des scènes de référence, vérifiées au millimètre.
//!
//! Les positions sont en 1/60 de mm (`FINE`) : `mm()` les remet en millimètres.

use glam::IVec3;

use super::physics::sin_cos;
use super::*;
use crate::editor::{BodyKind, DocError, MAX_BOUNCE, ObjectKind};

fn thing(id: u32, kind: ObjectKind, body: BodyKind, position: [i32; 3], size: [i32; 3]) -> Object {
    Object {
        id: ObjectId(id),
        name: format!("o{id}"),
        kind,
        position: IVec3::from(position),
        yaw: 0,
        size: IVec3::from(size),
        color: [200, 200, 200],
        group: String::new(),
        body,
        bounce: 0,
        matter: None,
        life: None,
        mood: None,
        alive: false,
        set: 0,
    }
}

/// Un sol de 20 × 20 m, dessus à 0 (n° 100 : toujours après les autres objets).
fn ground() -> Object {
    thing(
        100,
        ObjectKind::Cube,
        BodyKind::Fixed,
        [0, -200, 0],
        [20_000, 200, 20_000],
    )
}

fn cube(id: u32, body: BodyKind, position: [i32; 3]) -> Object {
    thing(id, ObjectKind::Cube, body, position, [500, 500, 500])
}

fn earth() -> PlaySetup {
    PlaySetup {
        physics: Some(Physics {
            gravity: EARTH_GRAVITY,
        }),
        ..Default::default()
    }
}

fn with_hero(mut setup: PlaySetup, object: u32) -> PlaySetup {
    setup.hero = Some(Hero {
        object: ObjectId(object),
        speed: 2000,
        turn: false,
    });
    setup
}

fn mm(fine: i64) -> f64 {
    fine as f64 / FINE as f64
}

fn at_mm(play: &Play, id: u32) -> [f64; 3] {
    let p = play.body(ObjectId(id)).unwrap().position;
    [mm(p.x), mm(p.y), mm(p.z)]
}

fn run(play: &mut Play, steps: u32) {
    for _ in 0..steps {
        play.step();
    }
}

fn problem(doc: &SceneDoc, setup: &PlaySetup) -> RuleProblem {
    Play::new(doc, setup, 0).unwrap_err().problem
}

#[test]
fn sine_and_cosine_are_ours_and_exact() {
    // Nos sinus et cosinus (les mêmes bits sur chaque appareil) valent ceux de la machine.
    for k in -2000..=2000 {
        let x = f64::from(k) * 0.01;
        let (s, c) = sin_cos(x);
        assert!((s - x.sin()).abs() < 1e-12, "sin({x})");
        assert!((c - x.cos()).abs() < 1e-12, "cos({x})");
    }
}

#[test]
fn a_ball_falls_bounces_and_rests_on_the_ground() {
    // Une balle de 20 cm, rebond 50 %, lâchée de 2 m.
    let mut ball = thing(
        1,
        ObjectKind::Sphere,
        BodyKind::Mobile,
        [0, 2000, 0],
        [200, 200, 200],
    );
    ball.bounce = 50;
    let doc = SceneDoc::from_objects(vec![ball, ground()]).unwrap();
    let mut play = Play::new(&doc, &earth(), 0).unwrap();
    assert!(play.has_physics());
    // Elle tombe de 2 m en 0,64 s (√(2h/g)) : 38 ou 39 pas.
    let mut landed = None;
    let mut apex = 0.0f64;
    for k in 1..=120 {
        play.step();
        let y = at_mm(&play, 1)[1];
        if landed.is_none() && y < 1.0 {
            landed = Some(k);
        }
        if landed.is_some() {
            apex = apex.max(y);
        }
    }
    let landed = landed.expect("la balle touche le sol");
    assert!((38..=40).contains(&landed), "au sol au pas {landed}");
    // Un rebond à 50 % remonte au quart de la hauteur (0,5² × 2 m = 50 cm), à 3 % près.
    assert!(
        (485.0..=515.0).contains(&apex),
        "premier rebond à {apex} mm"
    );
    run(&mut play, 480);
    let [x, y, z] = at_mm(&play, 1);
    assert!(y.abs() <= 1.0, "posée à {y} mm");
    assert!(x.abs() <= 1.0 && z.abs() <= 1.0, "tombée droit : {x}, {z}");
    // Posée, elle ne bouge plus.
    let resting = play.body(ObjectId(1)).unwrap().clone();
    run(&mut play, 60);
    let now = play.body(ObjectId(1)).unwrap();
    assert_eq!((now.position, now.tilt), (resting.position, resting.tilt));
}

#[test]
fn a_ball_without_bounce_stays_down() {
    let ball = thing(
        1,
        ObjectKind::Sphere,
        BodyKind::Mobile,
        [0, 1000, 0],
        [200, 200, 200],
    );
    let doc = SceneDoc::from_objects(vec![ball, ground()]).unwrap();
    let mut play = Play::new(&doc, &earth(), 0).unwrap();
    let mut highest_after = 0.0f64;
    let mut down = false;
    for _ in 0..240 {
        play.step();
        let y = at_mm(&play, 1)[1];
        down |= y < 1.0;
        if down {
            highest_after = highest_after.max(y);
        }
    }
    assert!(down);
    assert!(highest_after <= 1.0, "remontée à {highest_after} mm");
}

#[test]
fn a_stack_of_three_cubes_holds_for_ten_seconds() {
    let doc = SceneDoc::from_objects(vec![
        cube(1, BodyKind::Mobile, [0, 0, 0]),
        cube(2, BodyKind::Mobile, [0, 500, 0]),
        cube(3, BodyKind::Mobile, [0, 1000, 0]),
        ground(),
    ])
    .unwrap();
    let mut play = Play::new(&doc, &earth(), 0).unwrap();
    run(&mut play, 120);
    let settled: Vec<[f64; 3]> = (1..=3).map(|id| at_mm(&play, id)).collect();
    run(&mut play, 480);
    for (k, id) in (1..=3).enumerate() {
        let [x, y, z] = at_mm(&play, id);
        let wanted = 500.0 * k as f64;
        // Les contacts s'enfoncent un peu sous le poids : moins d'un millimètre par cube.
        assert!((y - wanted).abs() <= 1.0, "cube {id} à {y} mm");
        assert!(
            x.abs() <= 0.5 && z.abs() <= 0.5,
            "cube {id} glisse : {x}, {z}"
        );
        for axis in 0..3 {
            let drift = ([x, y, z][axis] - settled[k][axis]).abs();
            assert!(drift <= 0.5, "cube {id} bouge de {drift} mm en 8 s");
        }
        let tilt = play.body(ObjectId(id)).unwrap().tilt.unwrap();
        // Presque droit : moins d'un millième de radian.
        assert!(
            tilt[0].abs() < 600_000 && tilt[2].abs() < 600_000,
            "{tilt:?}"
        );
    }
}

fn jump_setup(height: i32) -> PlaySetup {
    let mut setup = with_hero(earth(), 1);
    setup.rules = vec![Rule {
        only: vec![],
        when: When::Button,
        actions: vec![Action::Jump {
            target: Target::Hero,
            height,
        }],
    }];
    setup
}

#[test]
fn the_hero_stands_on_the_ground_and_jumps_one_metre() {
    let doc = SceneDoc::from_objects(vec![cube(1, BodyKind::Fixed, [0, 0, 0]), ground()]).unwrap();
    let mut play = Play::new(&doc, &jump_setup(1000), 0).unwrap();
    run(&mut play, 30);
    let rest = at_mm(&play, 1)[1];
    assert!(rest.abs() <= 0.5, "le héros est à {rest} mm du sol");
    play.press();
    let mut apex = 0.0f64;
    for _ in 0..120 {
        play.step();
        apex = apex.max(at_mm(&play, 1)[1]);
    }
    assert!((apex - 1000.0).abs() <= 1.0, "sommet à {apex} mm");
    let back = at_mm(&play, 1)[1];
    assert!(back.abs() <= 0.5, "retombé à {back} mm");
}

#[test]
fn the_hero_does_not_jump_in_the_air() {
    let doc = SceneDoc::from_objects(vec![cube(1, BodyKind::Fixed, [0, 0, 0]), ground()]).unwrap();
    let mut play = Play::new(&doc, &jump_setup(500), 0).unwrap();
    run(&mut play, 10);
    play.press();
    let mut apex = 0.0f64;
    for k in 0..90 {
        if k == 10 {
            // Un deuxième appui en l'air ne fait rien.
            play.press();
        }
        play.step();
        apex = apex.max(at_mm(&play, 1)[1]);
    }
    assert!((apex - 500.0).abs() <= 1.0, "sommet à {apex} mm");
}

#[test]
fn the_hero_walks_and_pushes_a_box() {
    let doc = SceneDoc::from_objects(vec![
        cube(1, BodyKind::Fixed, [0, 0, 0]),
        cube(2, BodyKind::Mobile, [1500, 0, 0]),
        ground(),
    ])
    .unwrap();
    let mut play = Play::new(&doc, &with_hero(earth(), 1), 0).unwrap();
    play.set_input(1, 0);
    run(&mut play, 120);
    let hero = at_mm(&play, 1);
    let push = at_mm(&play, 2);
    // Deux secondes à 2 m/s : le héros atteint la caisse (après 1 m) puis la pousse.
    assert!(push[0] > 1800.0, "caisse à {} mm", push[0]);
    assert!(
        hero[0] < push[0] - 490.0,
        "le héros ne traverse pas : {hero:?} / {push:?}"
    );
    assert!(hero[0] > 1000.0, "le héros n'est pas arrêté : {hero:?}");
    assert!(push[1].abs() <= 1.0, "la caisse reste au sol : {push:?}");
}

#[test]
fn a_moving_platform_pushes_a_box() {
    let mut wall = cube(1, BodyKind::Fixed, [0, 0, 0]);
    wall.size = IVec3::new(200, 1000, 2000);
    let doc = SceneDoc::from_objects(vec![wall, cube(2, BodyKind::Mobile, [600, 0, 0]), ground()])
        .unwrap();
    let mut setup = earth();
    setup.rules = vec![Rule {
        only: vec![],
        when: When::Start,
        actions: vec![Action::Move {
            target: Target::Object(ObjectId(1)),
            velocity: IVec3::new(1000, 0, 0),
        }],
    }];
    let mut play = Play::new(&doc, &setup, 0).unwrap();
    run(&mut play, 120);
    let wall = at_mm(&play, 1);
    let push = at_mm(&play, 2);
    assert!((wall[0] - 2000.0).abs() <= 20.0, "le mur avance : {wall:?}");
    // Le mur (bord à +100 mm) pousse la caisse (bord à −250 mm de son milieu).
    assert!(
        push[0] >= wall[0] + 340.0,
        "la caisse est poussée : {push:?} / {wall:?}"
    );
}

/// Le jeu des trois pièces de 14i, sur un sol, avec la gravité.
fn coins_on_ground(coin: BodyKind) -> (SceneDoc, PlaySetup) {
    let mut objects = vec![cube(0, BodyKind::Fixed, [0, 0, 0])];
    for (id, x) in [(1, 1000), (2, 2000), (3, 3000)] {
        let mut c = thing(id, ObjectKind::Sphere, coin, [x, 0, 0], [500, 500, 500]);
        c.group = "Pièce".into();
        objects.push(c);
    }
    objects.push(ground());
    let doc = SceneDoc::from_objects(objects).unwrap();
    let mut setup = with_hero(earth(), 0);
    setup.counters = vec![Counter {
        id: 1,
        name: "Score".into(),
        start: 0,
        shown: true,
    }];
    setup.rules = vec![
        Rule {
            only: vec![],
            when: When::Touch {
                a: Target::Hero,
                b: Target::Group("Pièce".into()),
            },
            actions: vec![
                Action::Hide(Target::It),
                Action::Count {
                    counter: 1,
                    op: CountOp::Add,
                    value: 1,
                },
            ],
        },
        Rule {
            only: vec![],
            when: When::Counter {
                counter: 1,
                cmp: Compare::AtLeast,
                value: 3,
            },
            actions: vec![Action::End {
                win: true,
                text: "Gagné !".into(),
            }],
        },
    ];
    (doc, setup)
}

fn play_to_the_end(doc: &SceneDoc, setup: &PlaySetup) -> (Play, u64) {
    let mut play = Play::new(doc, setup, 0).unwrap();
    play.set_input(1, 0);
    for _ in 0..600 {
        if play.ending().is_some() {
            break;
        }
        play.step();
    }
    let steps = play.steps();
    (play, steps)
}

#[test]
fn the_coins_game_works_with_physics() {
    for coin in [BodyKind::Ghost, BodyKind::Fixed] {
        let (doc, setup) = coins_on_ground(coin);
        let (play, steps) = play_to_the_end(&doc, &setup);
        assert_eq!(play.value(1), Some(3), "{coin:?}");
        assert!(play.ending().is_some_and(|e| e.win), "{coin:?}");
        // Comme sans physique : 2,5 m à 2 m/s, 75 pas, à un ou deux pas près (les pièces
        // traversables se touchent sans écart, les solides à 5 mm près).
        assert!((75..=80).contains(&steps), "{coin:?} : {steps} pas");
        let hero = play.hero().unwrap();
        assert!(
            mm(hero.position.y).abs() <= 0.5,
            "{coin:?} : le héros reste au sol ({:?})",
            hero.position
        );
    }
}

#[test]
fn a_hidden_ghost_no_longer_touches() {
    // Le héros entre dans une zone traversable qui disparaît au premier contact : le compteur
    // ne compte qu'une fois, même si le héros reste dedans.
    let mut zone = thing(
        2,
        ObjectKind::Cube,
        BodyKind::Ghost,
        [800, 0, 0],
        [1000, 1000, 1000],
    );
    zone.group = "Zone".into();
    let doc =
        SceneDoc::from_objects(vec![cube(1, BodyKind::Fixed, [0, 0, 0]), zone, ground()]).unwrap();
    let mut setup = with_hero(earth(), 1);
    setup.counters = vec![Counter {
        id: 1,
        name: "Entrées".into(),
        start: 0,
        shown: true,
    }];
    setup.rules = vec![Rule {
        only: vec![],
        when: When::Touch {
            a: Target::Hero,
            b: Target::Group("Zone".into()),
        },
        actions: vec![
            Action::Hide(Target::It),
            Action::Count {
                counter: 1,
                op: CountOp::Add,
                value: 1,
            },
        ],
    }];
    let mut play = Play::new(&doc, &setup, 0).unwrap();
    play.set_input(1, 0);
    run(&mut play, 20);
    play.set_input(0, 0);
    run(&mut play, 60);
    assert_eq!(play.value(1), Some(1));
    assert!(!play.body(ObjectId(2)).unwrap().visible);
}

/// Une scène de référence qui mélange tout : chute, pile, rebond, héros qui pousse, plateforme.
pub(super) fn reference() -> (SceneDoc, PlaySetup) {
    let mut ball = thing(
        5,
        ObjectKind::Sphere,
        BodyKind::Mobile,
        [-2000, 3000, 500],
        [300, 300, 300],
    );
    ball.bounce = 70;
    let mut slab = thing(
        6,
        ObjectKind::Cube,
        BodyKind::Fixed,
        [-3000, 0, -2000],
        [1000, 300, 1000],
    );
    slab.group = "Plateau".into();
    let doc = SceneDoc::from_objects(vec![
        cube(1, BodyKind::Fixed, [0, 0, 0]),
        cube(2, BodyKind::Mobile, [1500, 0, 0]),
        cube(3, BodyKind::Mobile, [3000, 0, 1000]),
        cube(4, BodyKind::Mobile, [3000, 500, 1000]),
        ball,
        slab,
        thing(
            7,
            ObjectKind::Cylinder,
            BodyKind::Mobile,
            [-3000, 1500, -2000],
            [400, 600, 400],
        ),
        ground(),
    ])
    .unwrap();
    // Rien au clavier : tout vient des règles et du temps, pour que le navigateur et le
    // téléphone rejouent exactement la même partie, quelle que soit leur vitesse.
    let mut setup = with_hero(earth(), 1);
    let at = |ms, actions| Rule {
        only: vec![],
        when: When::After { ms },
        actions,
    };
    let hero_moves = |x, z| Action::Move {
        target: Target::Hero,
        velocity: IVec3::new(x, 0, z),
    };
    setup.rules = vec![
        Rule {
            only: vec![],
            when: When::Every { ms: 1500, to: None },
            actions: vec![Action::Jump {
                target: Target::Hero,
                height: 600,
            }],
        },
        at(500, vec![hero_moves(2000, 0)]),
        at(
            1000,
            vec![Action::Move {
                target: Target::Group("Plateau".into()),
                velocity: IVec3::new(500, 0, 0),
            }],
        ),
        at(4000, vec![hero_moves(0, -1000)]),
        at(7000, vec![hero_moves(0, 0)]),
        at(
            10_000,
            vec![Action::End {
                win: true,
                text: "Fin".into(),
            }],
        ),
    ];
    (doc, setup)
}

/// Joue la scène de référence jusqu'à sa fin (10 s, 600 pas).
fn reference_run() -> Play {
    let (doc, setup) = reference();
    let mut play = Play::new(&doc, &setup, 0).unwrap();
    for _ in 0..700 {
        if play.ending().is_some() {
            break;
        }
        play.step();
    }
    assert!(play.ending().is_some());
    play
}

#[test]
fn physics_gives_the_same_result_every_time() {
    let a = reference_run();
    let b = reference_run();
    assert_eq!(a.fingerprint(), b.fingerprint());
    for (x, y) in a.bodies().iter().zip(b.bodies()) {
        assert_eq!((x.position, x.tilt), (y.position, y.tilt));
    }
    // Le même nombre partout : le navigateur et l'émulateur Android le retrouvent (14j-3).
    assert_eq!(a.fingerprint(), REFERENCE_PRINT, "{:#x}", a.fingerprint());
}

/// L'empreinte de la scène de référence à sa fin (10 s) : elle ne change que si la physique change.
pub(super) const REFERENCE_PRINT: u64 = 0x2f5f_a2b3_4796_6eaf;

#[test]
fn restarting_rebuilds_the_physics() {
    let (doc, setup) = reference();
    let mut play = Play::new(&doc, &setup, 0).unwrap();
    let start = play.fingerprint();
    run(&mut play, 200);
    play.restart();
    assert_eq!(play.fingerprint(), start);
    let mut fresh = Play::new(&doc, &setup, 0).unwrap();
    run(&mut play, 100);
    run(&mut fresh, 100);
    assert_eq!(play.fingerprint(), fresh.fingerprint());
}

#[test]
fn physics_is_checked() {
    let doc = SceneDoc::from_objects(vec![cube(1, BodyKind::Fixed, [0, 0, 0]), ground()]).unwrap();
    let gravity = |g| PlaySetup {
        physics: Some(Physics { gravity: g }),
        ..Default::default()
    };
    assert_eq!(problem(&doc, &gravity(-1)), RuleProblem::BadGravity);
    assert_eq!(
        problem(&doc, &gravity(MAX_GRAVITY + 1)),
        RuleProblem::BadGravity
    );
    assert!(Play::new(&doc, &gravity(0), 0).is_ok());
    assert!(Play::new(&doc, &gravity(MAX_GRAVITY), 0).is_ok());

    // Sauter demande la gravité, et une hauteur de 1 cm à 10 m.
    let mut setup = jump_setup(1000);
    setup.physics = None;
    assert_eq!(problem(&doc, &setup), RuleProblem::NoGravity);
    setup.physics = Some(Physics { gravity: 0 });
    assert_eq!(problem(&doc, &setup), RuleProblem::NoGravity);
    for bad in [MIN_JUMP_MM - 1, MAX_JUMP_MM + 1, 0, -100] {
        assert_eq!(
            problem(&doc, &jump_setup(bad)),
            RuleProblem::BadJump,
            "{bad}"
        );
    }
    assert!(Play::new(&doc, &jump_setup(MIN_JUMP_MM), 0).is_ok());
    assert!(Play::new(&doc, &jump_setup(MAX_JUMP_MM), 0).is_ok());

    // Au plus 300 objets mobiles, pour garder 60 pas par seconde sur un petit téléphone.
    let many = |n: u32| {
        let mut objects: Vec<Object> = (0..n)
            .map(|k| {
                let (x, z) = ((k % 20) as i32 * 600, (k / 20) as i32 * 600);
                cube(k + 1, BodyKind::Mobile, [x - 6000, 0, z - 6000])
            })
            .collect();
        objects.push(thing(
            10_000,
            ObjectKind::Cube,
            BodyKind::Fixed,
            [0, -200, 0],
            [20_000, 200, 20_000],
        ));
        SceneDoc::from_objects(objects).unwrap()
    };
    assert_eq!(
        problem(&many(MAX_MOBILE as u32 + 1), &earth()),
        RuleProblem::TooManyMobile
    );
    let mut play = Play::new(&many(MAX_MOBILE as u32), &earth(), 0).unwrap();
    // Sans physique, les objets mobiles sont des objets comme les autres.
    assert!(Play::new(&many(MAX_MOBILE as u32 + 1), &PlaySetup::default(), 0).is_ok());
    run(&mut play, 60);
    assert!(!play.overloaded());
}

#[test]
fn the_bounce_is_checked() {
    let mut ball = cube(1, BodyKind::Mobile, [0, 0, 0]);
    ball.bounce = MAX_BOUNCE;
    assert!(SceneDoc::from_objects(vec![ball.clone()]).is_ok());
    ball.bounce = MAX_BOUNCE + 1;
    assert_eq!(
        SceneDoc::from_objects(vec![ball]).unwrap_err(),
        DocError::InvalidBounce
    );
}

#[test]
fn without_gravity_things_float() {
    let doc =
        SceneDoc::from_objects(vec![cube(1, BodyKind::Mobile, [0, 1000, 0]), ground()]).unwrap();
    let mut setup = earth();
    setup.physics = Some(Physics { gravity: 0 });
    let mut play = Play::new(&doc, &setup, 0).unwrap();
    run(&mut play, 120);
    assert_eq!(at_mm(&play, 1), [0.0, 1000.0, 0.0]);
}

#[test]
fn a_mobile_object_can_jump_and_be_thrown() {
    let doc = SceneDoc::from_objects(vec![cube(1, BodyKind::Mobile, [0, 0, 0]), ground()]).unwrap();
    let mut setup = earth();
    setup.rules = vec![Rule {
        only: vec![],
        when: When::Button,
        actions: vec![
            Action::Jump {
                target: Target::Object(ObjectId(1)),
                height: 1000,
            },
            Action::Move {
                target: Target::Object(ObjectId(1)),
                velocity: IVec3::new(1000, 0, 0),
            },
        ],
    }];
    let mut play = Play::new(&doc, &setup, 0).unwrap();
    run(&mut play, 30);
    play.press();
    let mut apex = 0.0f64;
    for _ in 0..90 {
        play.step();
        apex = apex.max(at_mm(&play, 1)[1]);
    }
    // Lancé vers le haut pour 1 m (Rapier calcule la chute un peu autrement : à 2 cm près).
    assert!((apex - 1000.0).abs() <= 20.0, "sommet à {apex} mm");
    let [x, _, _] = at_mm(&play, 1);
    assert!(x > 500.0, "lancé de côté : {x} mm");
}
