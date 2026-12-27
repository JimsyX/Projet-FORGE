//! La partie de référence des vrais corps (14q) : un squelette ne change rien à une partie.

use super::lively_tests::{after, asset, count, end, one, parade, play, rule, run, thing};
use super::*;
use crate::editor::{Life, ObjectKind};

/// La même que dans la page (`packages/engine/test/human.ts`), « La balade » : Léa saute et salue, une autre
/// Léa salue, tombe et se relève ; quatre mannequins marchent avec les mouvements de leur fichier, courent,
/// dansent en boucle et la rattrapent. Le même tirage : la partie finit à 9 s avec la même empreinte
/// sur chaque appareil.
fn reference() -> (Vec<Object>, PlaySetup) {
    let mut ground = thing(2, [0, -200, 0], [20_000, 200, 16_000]);
    ground.color = [150, 170, 140];
    let alive = |object: Object, life| Object {
        life: Some(life),
        ..object
    };
    let lea = |id, position, life| alive(asset(id, "lea", position, [476, 1599, 313]), life);
    let mannequin =
        |id, position, life| alive(asset(id, "mannequin", position, [588, 1779, 294]), life);
    let mut runner = mannequin(5, [5000, 0, -3000], Life::Auto);
    runner.group = "Coureur".into();
    let mut ball = thing(8, [-1200, 2000, -2500], [400, 400, 400]);
    ball.kind = ObjectKind::Sphere;
    ball.body = BodyKind::Mobile;
    ball.bounce = 50;
    let objects = vec![
        lea(1, [0, 0, 0], Life::Auto),
        ground,
        mannequin(3, [-3000, 0, 3000], Life::Auto),
        mannequin(4, [-4000, 0, -2500], Life::Forge),
        runner,
        mannequin(6, [2600, 0, 1200], Life::Clip("Danse".into())),
        lea(7, [-2000, 0, 800], Life::Forge),
        ball,
    ];
    let act = |target, gesture| Action::Gesture { target, gesture };
    let runners = || Target::Group("Coureur".into());
    let every = |ms, to| When::Every { ms, to };
    let rules = vec![
        rule(
            When::Start,
            vec![
                parade(3, [6000, 0, 0], 1400),
                parade(4, [8000, 0, 0], 3800),
                Action::Follow {
                    target: runners(),
                    goal: Target::Hero,
                    speed: 2600,
                    away: false,
                    range: 0,
                    turn: true,
                },
            ],
        ),
        rule(
            every(1700, Some(2600)),
            vec![
                Action::Jump {
                    target: Target::Hero,
                    height: 700,
                },
                count(1),
            ],
        ),
        rule(
            every(2500, None),
            vec![act(one(7), Gesture::Wave), count(2)],
        ),
        rule(
            When::Touch {
                a: Target::Hero,
                b: runners(),
            },
            vec![act(Target::It, Gesture::Strike), count(3)],
        ),
        after(5500, vec![act(one(7), Gesture::Fall)]),
        after(9000, vec![act(Target::Hero, Gesture::Cheer), end(true)]),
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
            speed: 2000,
            turn: true,
        }),
        counters: vec![
            counter(1, "Sauts"),
            counter(2, "Saluts"),
            counter(3, "Coups"),
        ],
        physics: Some(Physics {
            gravity: EARTH_GRAVITY,
        }),
        rules,
        seed: Some(2027),
        ..Default::default()
    };
    (objects, setup)
}

const REFERENCE_COUNTS: [i64; 3] = [4, 3, 1];
const REFERENCE_PRINT: u64 = 0x4747_8d40_f97e_7b9b;

#[test]
fn the_stroll_ends_the_same_everywhere() {
    let (objects, setup) = reference();
    // Vivants ou immobiles, c'est la même partie.
    let still: Vec<Object> = (objects.iter().cloned())
        .map(|o| Object { life: None, ..o })
        .collect();
    for objects in [objects, still] {
        let mut p = play(objects, &setup);
        while p.ending().is_none() {
            p.step();
        }
        assert!(p.acting(), "Léa saute de joie");
        run(&mut p, 96);
        assert!(!p.acting());
        let counts = [1, 2, 3].map(|c| p.value(c).unwrap());
        assert_eq!(
            (counts, format!("{:016x}", p.fingerprint())),
            (REFERENCE_COUNTS, format!("{REFERENCE_PRINT:016x}"))
        );
    }
}
