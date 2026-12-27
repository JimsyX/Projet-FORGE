//! La partie de référence des visages (14q-2) : ce qu'ils expriment ne change rien à une partie.

use super::lively_tests::{after, asset, count, end, one, play, rule, thing};
use super::*;
use crate::editor::Life;

/// La même que dans la page (`packages/engine/test/faces.ts`), « La rencontre » : Malik dit bonjour à Léa avec
/// le sourire, une gardienne toujours en colère la rattrape, éclate de rire et le dit avec sa voix ; deux
/// témoins s'étonnent. Le même tirage : la partie finit à 7 s avec la même empreinte sur chaque appareil.
fn reference() -> (Vec<Object>, PlaySetup) {
    let mut ground = thing(2, [0, -200, 0], [20_000, 200, 16_000]);
    ground.color = [150, 170, 140];
    let person = |id, key, position, yaw, mood, group: &str| Object {
        life: Some(Life::Auto),
        mood,
        alive: true,
        yaw,
        group: group.into(),
        ..asset(id, key, position, [500, 1700, 320])
    };
    let objects = vec![
        person(1, "lea", [0, 0, 0], 0, None, ""),
        ground,
        person(3, "malik", [-1300, 0, 300], 90, None, ""),
        person(4, "lea", [4000, 0, 1500], 270, Some(Mood::Angry), ""),
        person(5, "malik", [1800, 0, -2200], 0, None, "Témoin"),
        person(6, "lea", [-2200, 0, -2200], 0, Some(Mood::Sad), "Témoin"),
    ];
    let witnesses = || Target::Group("Témoin".into());
    let feel = |target, mood, ms| Action::Feel { target, mood, ms };
    let say = |text: &str, ms, who, voice: Option<&str>| Action::Say {
        text: text.into(),
        ms,
        who: Some(who),
        voice: voice.map(Into::into),
    };
    let rules = vec![
        rule(
            When::Start,
            vec![
                say("Bonjour Léa ! Comment vas-tu ?", 2500, one(3), None),
                feel(one(3), Some(Mood::Joy), 2000),
                Action::Follow {
                    target: one(4),
                    goal: Target::Hero,
                    speed: 1400,
                    away: false,
                    range: 0,
                    turn: true,
                },
            ],
        ),
        rule(
            When::Every {
                ms: 1500,
                to: Some(2200),
            },
            vec![feel(witnesses(), Some(Mood::Surprise), 800), count(1)],
        ),
        rule(
            When::Touch {
                a: Target::Hero,
                b: one(4),
            },
            vec![
                feel(Target::It, Some(Mood::Laugh), 0),
                say("Ah ah ah !", 1500, Target::It, Some("voix")),
                count(2),
            ],
        ),
        after(
            7000,
            vec![
                feel(Target::Hero, Some(Mood::Wink), 1000),
                feel(witnesses(), None, 0),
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
            speed: 2000,
            turn: true,
        }),
        counters: vec![counter(1, "Surprises"), counter(2, "Rires")],
        physics: Some(Physics {
            gravity: EARTH_GRAVITY,
        }),
        rules,
        seed: Some(2028),
        ..Default::default()
    };
    (objects, setup)
}

const REFERENCE_COUNTS: [i64; 2] = [3, 1];
const REFERENCE_PRINT: u64 = 0x71d3_7223_8549_7cff;

#[test]
fn the_meeting_ends_the_same_everywhere() {
    let (objects, setup) = reference();
    // Que les visages vivent ou non, c'est la même partie.
    let still: Vec<Object> = (objects.iter().cloned())
        .map(|o| Object {
            mood: None,
            alive: false,
            ..o
        })
        .collect();
    // Entendre la voix ne change que la bouche, et le temps que le texte reste.
    for objects in [objects, still] {
        let mut p = play(objects, &setup);
        let mut said = Vec::new();
        while p.ending().is_none() {
            p.step();
            let who = p.speaker().map(|b| b.object.id.0);
            if let Some(who) = who
                && said.last() != Some(&who)
            {
                said.push(who);
            }
        }
        assert_eq!(said, [3, 4]);
        assert_eq!(p.steps(), 421);
        let counts: Vec<i64> = p.counters().map(|(_, v)| v).collect();
        assert_eq!(
            (counts.as_slice(), format!("{:016x}", p.fingerprint())),
            (&REFERENCE_COUNTS[..], format!("{REFERENCE_PRINT:016x}"))
        );
    }
}
