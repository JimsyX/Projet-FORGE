//! Un visage vit : il exprime ce qu'on lui demande, cligne, regarde, parle, et la partie n'en sait rien.

use engine_assets::mannequin::mannequin_with_face_glb;
use engine_assets::{Bundle, Limits, decode_model};
use engine_core::frame::{FaceData, FrameData};
use engine_core::human::HEAD;
use glam::{IVec3, Vec3};

use super::*;
use crate::editor::AssetSource;
use crate::editor::{Life, Object, ObjectId, SceneDoc};
use crate::play::{Action, Hero, Play, PlaySetup, Rule, Target, When};
use crate::walk::tests::{Eye, Ready, hero};
use crate::{Gesture, Rehearsal, Voice};

fn asset() -> Ready {
    let bytes = mannequin_with_face_glb(false);
    Ready::new(decode_model(&bytes, Bundle::new(), Limits::default()).unwrap())
}

/// Un personnage à cette place (en mm), tourné de cet angle.
fn someone(asset: &Ready, id: u32, position: [i32; 3], yaw: i32) -> Object {
    Object {
        id: ObjectId(id),
        position: IVec3::from(position),
        yaw,
        ..hero(asset, Some(Life::Auto))
    }
}

fn rule(when: When, actions: Vec<Action>) -> Rule {
    Rule {
        when,
        only: vec![],
        actions,
    }
}

fn play(objects: Vec<Object>, hero: Option<u32>, rules: Vec<Rule>) -> Play {
    let setup = PlaySetup {
        hero: hero.map(|id| Hero {
            object: ObjectId(id),
            speed: 1400,
            turn: true,
        }),
        rules,
        ..Default::default()
    };
    Play::new(&SceneDoc::from_objects(objects).unwrap(), &setup, 0).unwrap()
}

fn run(play: &mut Play, steps: u32) {
    for _ in 0..steps {
        play.step();
    }
}

const ONE: Target = Target::Object(ObjectId(1));

fn feel(mood: Option<Mood>, ms: u32) -> Action {
    Action::Feel {
        target: ONE,
        mood,
        ms,
    }
}

fn say(text: &str, ms: u32, voice: Option<&str>) -> Action {
    Action::Say {
        text: text.into(),
        ms,
        who: Some(ONE),
        voice: voice.map(Into::into),
    }
}

/// De combien est déplacée la peau qui porte ce nom.
fn weight(asset: &Ready, frame: &FrameData, name: &str) -> f32 {
    let names = &asset.0.face.as_ref().unwrap().names;
    let at = names.iter().position(|n| n == name).unwrap();
    frame.faces.first().map_or(0.0, |f| f.weights[at])
}

#[test]
fn he_shows_a_mood_then_comes_back() {
    let asset = asset();
    let rules = vec![rule(When::Button, vec![feel(Some(Mood::Joy), 2000)])];
    let mut p = play(vec![someone(&asset, 1, [0; 3], 0)], None, rules);
    let mut eye = Eye::new(&asset);
    let start = eye.see(&p);
    assert_eq!(start.faces, [], "un visage au repos ne coûte rien");
    run(&mut p, 60);
    let still = p.revision();
    p.press();
    let mut before = 0.0;
    for _ in 0..40 {
        p.step();
        let now = weight(&asset, &eye.see(&p), "mouthSmileLeft");
        assert!(now >= before, "il sourit de plus en plus");
        before = now;
    }
    let smile = eye.see(&p);
    assert!((before - 0.7).abs() < 0.01, "{before}");
    assert_ne!(smile.bones, start.bones, "la tête accompagne");
    // Une fois l'expression installée, rien à redessiner.
    let held = p.revision();
    run(&mut p, 70);
    assert_eq!((p.revision(), held > still), (held, true));
    run(&mut p, 70);
    let back = eye.see(&p);
    assert_eq!((back.faces, back.bones), (vec![], start.bones));
    let still = p.revision();
    run(&mut p, 100);
    assert_eq!(p.revision(), still);
}

#[test]
fn he_starts_with_his_own_expression_and_keeps_the_last_one() {
    let asset = asset();
    let guard = |mood| Object {
        mood,
        ..someone(&asset, 1, [0; 3], 0)
    };
    let smile = |p: &Play| weight(&asset, &Eye::new(&asset).see(p), "mouthSmileLeft");
    let rules = vec![
        rule(When::Button, vec![feel(None, 0)]),
        rule(
            When::After { ms: 3000 },
            vec![
                feel(Some(Mood::Wink), 100),
                Action::End {
                    win: true,
                    text: String::new(),
                },
            ],
        ),
    ];
    let mut p = play(vec![guard(Some(Mood::Joy))], None, rules);
    assert!(smile(&p) > 0.65, "dès la première image");
    let first = p.revision();
    run(&mut p, 30);
    assert_eq!(p.revision(), first);
    // « Reste calme », jusqu'à nouvel ordre.
    p.press();
    run(&mut p, 100);
    assert_eq!(smile(&p), 0.0);
    // À la fin de la partie, il garde l'expression demandée en dernier.
    run(&mut p, 200);
    assert!(p.ending().is_some() && smile(&p) > 0.3);
    let end = p.revision();
    run(&mut p, 60);
    assert_eq!(p.revision(), end);
    p.restart();
    assert!(smile(&p) > 0.65);
    // Un clin d'œil finit en sourire ; il ne dure pas.
    let mut p = play(
        vec![guard(None)],
        None,
        vec![rule(When::Start, vec![feel(Some(Mood::Wink), 1000)])],
    );
    let see = |p: &Play, name| weight(&asset, &Eye::new(&asset).see(p), name);
    run(&mut p, 20);
    assert!(see(&p, "eyeBlinkLeft") > 0.95 && see(&p, "eyeBlinkRight") == 0.0);
    run(&mut p, 35);
    assert!(see(&p, "eyeBlinkLeft") < 0.05 && see(&p, "mouthSmileLeft") > 0.3);
}

#[test]
fn living_characters_blink_and_breathe_and_the_game_does_not_know() {
    let asset = asset();
    let game = |alive: bool| {
        let all = (1..=3).map(|id| Object {
            alive,
            ..someone(&asset, id, [id as i32 * 9000, 0, 0], 0)
        });
        play(all.collect(), None, vec![])
    };
    let (mut living, mut still) = (game(true), game(false));
    let mut eye = Eye::new(&asset);
    let (mut blinks, mut together, mut chest) = ([0; 3], 0, Vec::new());
    let mut shut = [false; 3];
    for _ in 0..1200 {
        living.step();
        still.step();
        let frame = eye.see(&living);
        let now: [bool; 3] = std::array::from_fn(|i| {
            let mine = |f: &&FaceData| f.who == i as u64;
            frame
                .faces
                .iter()
                .find(mine)
                .is_some_and(|f| f.weights[..].iter().any(|w| *w > 0.9))
        });
        for i in 0..3 {
            blinks[i] += u32::from(now[i] && !shut[i]);
        }
        together += u32::from(now == [true; 3]);
        shut = now;
        chest.push(asset.joint(&frame, HEAD).z);
    }
    // En vingt secondes, de 4 à 11 fois chacun, et pas en même temps.
    assert!(blinks.iter().all(|b| (3..=13).contains(b)), "{blinks:?}");
    assert_eq!(together, 0);
    let range = chest
        .iter()
        .fold((f32::MAX, f32::MIN), |r, v| (r.0.min(*v), r.1.max(*v)));
    assert!((0.002..0.05).contains(&(range.1 - range.0)), "{range:?}");
    assert_eq!(living.fingerprint(), still.fingerprint());
    // Sans vie, rien ne bouge : l'image n'est pas redessinée.
    assert_eq!(still.revision(), 0);
}

#[test]
fn he_looks_at_the_hero_who_comes_near() {
    let asset = asset();
    let guard = |alive| Object {
        alive,
        ..someone(&asset, 1, [0; 3], 0)
    };
    // Où il regarde, en degrés vers sa gauche, une fois le héros arrivé là.
    let look = |alive: bool, at: [i32; 3], yaw: i32| {
        let mut watcher = guard(alive);
        watcher.yaw = yaw;
        let mut p = play(vec![watcher, someone(&asset, 2, at, 0)], Some(2), vec![]);
        run(&mut p, 90);
        let air = p.bodies()[0].pose.visage.air();
        (air.head[1], air.head[1] + air.eyes[1])
    };
    for (at, wanted) in [
        ([0, 0, 2000], 0.0),
        ([1400, 0, 1400], 45.0),
        ([-2000, 0, 1155], -60.0),
    ] {
        let (head, eyes) = look(true, at, 0);
        assert!((eyes - wanted).abs() < 4.5, "{at:?} : {eyes}");
        assert!((head - 0.55 * wanted).abs() < 2.5, "{at:?} : {head}");
    }
    // Tourné lui-même, il le voit d'ailleurs.
    let (_, eyes) = look(true, [1400, 0, 1400], 90);
    assert!((eyes + 45.0).abs() < 4.5, "{eyes}");
    // Trop loin, dans son dos, ou pas vivant : il regarde devant lui.
    for (alive, at) in [
        (true, [3000, 0, 3000]),
        (true, [500, 0, -1500]),
        (false, [1400, 0, 1400]),
    ] {
        let (_, eyes) = look(alive, at, 0);
        assert!(eyes.abs() < 9.0, "{at:?} : {eyes}");
    }
    // Sur l'image, le visage est bien tourné vers le héros.
    let mut p = play(
        vec![guard(true), someone(&asset, 2, [1400, 0, 1400], 0)],
        Some(2),
        vec![],
    );
    run(&mut p, 90);
    let frame = Eye::new(&asset).see(&p);
    let head = asset.skeleton().rig.human.as_ref().unwrap().pivots[HEAD];
    let front = asset.at(&frame, HEAD, head + Vec3::Z) - asset.at(&frame, HEAD, head);
    let turned = front.x.atan2(front.z).to_degrees();
    assert!((20.0..30.0).contains(&turned), "{turned}");
}

#[test]
fn his_mouth_says_the_sentence() {
    let asset = asset();
    let rules = vec![rule(When::Button, vec![say("Oh là là !", 0, None)])];
    let mut p = play(vec![someone(&asset, 1, [0; 3], 0)], None, rules);
    let mut eye = Eye::new(&asset);
    assert!(p.speaker().is_none());
    p.press();
    let mut open = Vec::new();
    for _ in 0..90 {
        p.step();
        open.push(weight(&asset, &eye.see(&p), "jawOpen"));
    }
    let speaker = p.speaker().expect("le texte reste, au-dessus de lui");
    assert_eq!(
        (speaker.object.id, p.message()),
        (ObjectId(1), Some("Oh là là !"))
    );
    let most = open.iter().fold(0.0f32, |a, b| a.max(*b));
    assert!((0.45..0.65).contains(&most), "{most}");
    // Trois sons ouverts, puis la bouche se ferme et plus rien ne change.
    let peaks = open
        .windows(3)
        .filter(|w| w[1] > w[0] && w[1] >= w[2])
        .count();
    assert!((2..=4).contains(&peaks), "{peaks} : {open:?}");
    assert_eq!(open.last(), Some(&0.0));
    let still = p.revision();
    run(&mut p, 60);
    assert_eq!(p.revision(), still);

    // Avec sa voix : la bouche s'ouvre quand on l'entend, et le texte l'attend.
    let rules = vec![rule(
        When::Start,
        vec![say("Oh là là !", 500, Some("voix"))],
    )];
    let mut p = play(vec![someone(&asset, 1, [2000, 0, 0], 0)], None, rules);
    assert_eq!(p.voices().collect::<Vec<_>>(), ["voix"]);
    let sound: Vec<f32> = (0..16_000)
        .map(|i| {
            if i < 8000 {
                0.0
            } else {
                (i as f32 * 0.2).sin()
            }
        })
        .collect();
    p.hear("voix", Voice::listen(&sound, 1, 8000).unwrap());
    p.hear("autre", Voice::listen(&sound, 1, 8000).unwrap());
    let mut eye = Eye::new(&asset);
    let mut jaw = |p: &mut Play, steps| {
        run(p, steps);
        weight(&asset, &eye.see(p), "jawOpen")
    };
    assert_eq!(jaw(&mut p, 50), 0.0);
    let cues = p.take_sounds();
    assert_eq!((cues.len(), &*cues[0].sound), (1, "voix"));
    assert!((cues[0].at.unwrap().x - 2.0).abs() < 1e-4);
    assert!(jaw(&mut p, 25) > 0.1 && p.message().is_some());
    run(&mut p, 50);
    assert!(p.message().is_none() && p.speaker().is_none());
    // Celui qu'on cache ne parle plus.
    let hide = vec![say("Adieu", 0, None), Action::Hide(ONE)];
    let mut p = play(
        vec![someone(&asset, 1, [0; 3], 0)],
        None,
        vec![rule(When::Start, hide)],
    );
    run(&mut p, 2);
    assert!(p.speaker().is_none() && p.message() == Some("Adieu"));
}

#[test]
fn copies_keep_what_their_model_was_told() {
    let asset = asset();
    let model = Object {
        mood: Some(Mood::Angry),
        alive: true,
        ..someone(&asset, 1, [0; 3], 0)
    };
    let spawn = Action::Spawn {
        what: ONE,
        at: ONE,
        spread: false,
        velocity: IVec3::ZERO,
        most: 2,
    };
    let mut p = play(
        vec![model],
        None,
        vec![
            rule(When::Start, vec![spawn.clone()]),
            rule(
                When::After { ms: 1000 },
                vec![feel(Some(Mood::Joy), 0), spawn],
            ),
        ],
    );
    let mood = |p: &Play, i: usize| {
        let shown = p.bodies()[i].pose.visage.moods;
        Mood::ALL.into_iter().find(|m| shown[*m as usize] == FULL)
    };
    run(&mut p, 2);
    assert_eq!(mood(&p, 1), Some(Mood::Angry));
    run(&mut p, 120);
    assert_eq!([1, 2].map(|i| mood(&p, i)), [Some(Mood::Joy); 2]);
    // Étendu par terre, il ferme les yeux, puis les rouvre.
    let fall = Action::Gesture {
        target: ONE,
        gesture: Gesture::Fall,
    };
    let body = Object {
        alive: true,
        ..someone(&asset, 1, [0; 3], 0)
    };
    let mut p = play(vec![body], None, vec![rule(When::Start, vec![fall])]);
    run(&mut p, 60);
    assert_eq!(p.bodies()[0].pose.visage.lids, FULL);
    run(&mut p, 60);
    assert_eq!(p.bodies()[0].pose.visage.lids, 0);
}

#[test]
fn his_face_is_shown_before_any_game() {
    let asset = asset();
    let shape = asset.shape("").unwrap();
    let names = &asset.0.face.as_ref().unwrap().names;
    // La plus grande part de ce déplacement, et combien de pas cela dure.
    let watch = |mut moves: Rehearsal, name: &str| {
        let at = names.iter().position(|n| n == name).unwrap();
        let (mut most, mut steps, mut last) = (0.0f32, 1, 0.0);
        while moves.advance(shape.pieces) {
            let placed = moves.pieces(&shape, Vec3::ONE);
            let face = placed.iter().flatten().find_map(|p| p.face.clone());
            last = face.map_or(0.0, |f| f.weights[at]);
            most = most.max(last);
            steps += 1;
            assert!(steps < 2000);
        }
        (most, steps, last)
    };
    let (smile, steps, last) = watch(
        Rehearsal::face(&shape, Some(Mood::Joy), "").unwrap(),
        "mouthSmileLeft",
    );
    assert!(
        (smile - 0.7).abs() < 0.01 && last < 0.01 && steps < 220,
        "{smile} {last} {steps}"
    );
    let (jaw, steps, last) = watch(
        Rehearsal::face(&shape, None, "Bonjour, je suis Léa !").unwrap(),
        "jawOpen",
    );
    assert!(
        jaw > 0.4 && last < 0.01 && (100..260).contains(&steps),
        "{jaw} {last} {steps}"
    );
    // « Voir bouger » : il sourit en saluant.
    let (smile, _, last) = watch(Rehearsal::of(&shape, None).unwrap(), "mouthSmileLeft");
    assert!((smile - 0.7).abs() < 0.01 && last < 0.01, "{smile} {last}");
    let still = crate::editor::AssetShape {
        face: None,
        ..shape
    };
    assert_eq!(Rehearsal::face(&still, Some(Mood::Joy), ""), None);
}
