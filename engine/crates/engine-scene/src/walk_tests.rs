//! Un vrai squelette marche, court, tombe et joue les mouvements de son fichier.

use engine_assets::mannequin::mannequin_glb;
use engine_assets::{Bundle, Limits, ModelData, Skeleton, decode_model};
use engine_core::camera::Orbit;
use engine_core::frame::{FrameData, MaterialData, MeshId, ModelPiece};
use engine_core::human::{FOREARM, HAND, HEAD};
use engine_core::rig::from_rows;
use glam::IVec3;

use super::*;
use crate::Scene;
use crate::editor::{
    AssetShape, AssetSource, BodyKind, EditorView, Object, ObjectId, ObjectKind, SceneDoc,
};
use crate::play::{Action, Hero, Play, PlaySetup, PlayView, Rule, Target, When};

fn mannequin(moves: bool) -> ModelData {
    decode_model(&mannequin_glb(moves), Bundle::new(), Limits::default()).unwrap()
}

/// Un modèle prêt à être dessiné, sans carte graphique.
pub(crate) struct Ready(pub ModelData, Vec<ModelPiece>);

impl Ready {
    pub fn new(model: ModelData) -> Self {
        let pieces = (model.instances.iter())
            .map(|i| ModelPiece {
                mesh: MeshId(i.part as u32),
                material: MaterialData::default(),
                transform: i.transform,
                limb: i.limb,
                bend: i.bend,
                morph: model.parts[i.part].morph.is_some(),
            })
            .collect();
        Self(model, pieces)
    }

    pub fn skeleton(&self) -> &Skeleton {
        self.0.skeleton.as_ref().unwrap()
    }

    /// Où est un point du corps (donné debout, dans le modèle) sur cette image.
    pub fn at(&self, frame: &FrameData, part: usize, point: Vec3) -> Vec3 {
        let item = (frame.items.iter()).find(|i| i.bones.is_some()).unwrap();
        let first = item.bones.unwrap() as usize;
        let rig = &self.skeleton().rig;
        let follows = &rig.human.as_ref().unwrap().follows;
        let bone = (rig.bones.iter())
            .position(|b| usize::from(follows[usize::from(b.joint)]) == part)
            .unwrap();
        let moved = from_rows(&frame.bones[first + bone])
            * from_rows(&self.skeleton().standing[bone]).inverse();
        item.model.transform_point3(moved.transform_point3(point))
    }

    /// Où est cette articulation sur cette image.
    pub fn joint(&self, frame: &FrameData, part: usize) -> Vec3 {
        let pivot = self.skeleton().rig.human.as_ref().unwrap().pivots[part];
        self.at(frame, part, pivot)
    }
}

impl AssetSource for Ready {
    fn shape(&self, _: &str) -> Option<AssetShape<'_>> {
        Some(AssetShape {
            pieces: &self.1,
            min: self.0.bounds.min,
            max: self.0.bounds.max,
            rig: self.0.skeleton.as_ref().map(|s| AssetRig {
                rig: &s.rig,
                standing: &s.standing,
                min: s.bounds.min,
                max: s.bounds.max,
            }),
            face: self.0.face.as_deref(),
        })
    }
}

pub(crate) fn hero(asset: &Ready, life: Option<Life>) -> Object {
    let b = &asset.skeleton().bounds;
    Object {
        id: ObjectId(1),
        name: "Héros".into(),
        kind: ObjectKind::Asset {
            key: "heros".into(),
        },
        position: IVec3::ZERO,
        yaw: 180,
        size: ((b.max - b.min) * 1000.0).round().as_ivec3(),
        color: [255; 3],
        group: String::new(),
        body: BodyKind::Fixed,
        bounce: 0,
        matter: None,
        life,
        mood: None,
        alive: false,
        set: 0,
    }
}

pub(crate) fn game(asset: &Ready, life: Option<Life>, speed: i32, actions: Vec<Action>) -> Play {
    let setup = PlaySetup {
        hero: Some(Hero {
            object: ObjectId(1),
            speed,
            turn: true,
        }),
        rules: if actions.is_empty() {
            vec![]
        } else {
            vec![Rule {
                when: When::Button,
                only: vec![],
                actions,
            }]
        },
        ..Default::default()
    };
    let doc = SceneDoc::from_objects(vec![hero(asset, life)]).unwrap();
    Play::new(&doc, &setup, 0).unwrap()
}

/// Ce qu'on voit d'une partie.
pub(crate) struct Eye<'a> {
    asset: &'a Ready,
    scene: Scene,
    view: PlayView,
}

impl<'a> Eye<'a> {
    pub fn new(asset: &'a Ready) -> Self {
        Self {
            asset,
            scene: Scene::new(),
            view: PlayView::new(),
        }
    }

    /// Un pas de la partie, et des pieds.
    pub fn step(&mut self, play: &mut Play) {
        play.step();
        self.view.tread(play, self.asset);
    }

    pub fn see(&mut self, play: &Play) -> FrameData {
        let mut frame = FrameData::default();
        self.view.sync(play, &mut self.scene, self.asset, false);
        self.scene.frame(&mut frame);
        frame
    }
}

fn gesture(gesture: Gesture) -> Action {
    Action::Gesture {
        target: Target::Hero,
        gesture,
    }
}

#[test]
fn feet_stay_on_the_ground_and_do_not_slip() {
    let asset = Ready::new(mannequin(false));
    let human = asset.skeleton().rig.human.clone().unwrap();
    // De la flânerie à la course, en mm/s.
    for (speed, most) in [
        (300, 0.09),
        (700, 0.09),
        (1400, 0.09),
        (1900, 0.09),
        (3800, 0.09),
    ] {
        let mut play = game(&asset, Some(Life::Auto), speed, vec![]);
        let mut eye = Eye::new(&asset);
        play.set_input(0, -1);
        for _ in 0..60 {
            play.step();
        }
        let soles = |frame: &FrameData| -> Vec<Vec3> {
            (human.soles.iter().zip([true, false]))
                .flat_map(|(two, left)| two.map(|p| asset.at(frame, part(FOOT, left), p)))
                .collect()
        };
        let mut before = soles(&eye.see(&play));
        let (mut slip, mut higher, mut float, mut steps) = (0.0f32, 0.0f32, 0.0f32, 0);
        for _ in 0..180 {
            play.step();
            let now = soles(&eye.see(&play));
            let low = |all: &[Vec3]| all.iter().fold(f32::MAX, |m, p| m.min(p.y));
            assert!(low(&now) > -0.004, "{speed} : sous le sol, {}", low(&now));
            higher = higher.max(low(&now));
            // Un point qui touche le sol d'une image à l'autre ne doit pas bouger.
            for (a, b) in before.iter().zip(&now) {
                if a.y < 0.004 && b.y < 0.004 {
                    slip += (a.z - b.z).abs();
                    steps += 1;
                }
            }
            // Au milieu de l'appui, c'est bien ce pied-là qui touche le sol.
            let f = play.bodies()[0].pose.seen().stride;
            let landed = if speed == 3800 { 0.05..0.3 } else { 0.05..0.55 };
            for (foot, f) in [(0, f), (2, (f + 0.5).fract())] {
                if landed.contains(&f) {
                    float = float.max(now[foot].y.min(now[foot + 1].y));
                }
            }
            before = now;
        }
        let slip = slip / steps as f32 / (speed as f32 / 60_000.0);
        assert!(slip < most, "à {speed} mm/s, les pieds glissent de {slip}");
        // En courant, il quitte le sol ; en marchant, jamais.
        assert_eq!(higher > 0.01, speed == 3800, "à {speed} mm/s : {higher}");
        assert!(float < 0.02, "à {speed} mm/s, le pied flotte de {float}");
    }
}

#[test]
fn knees_and_elbows_bend_and_everything_rests_when_he_stops() {
    let asset = Ready::new(mannequin(false));
    let mut play = game(&asset, Some(Life::Forge), 1400, vec![]);
    let mut eye = Eye::new(&asset);
    let standing = eye.see(&play);
    assert_eq!(standing.bones, asset.skeleton().standing.to_vec());
    let bend = |frame: &FrameData, a: usize, b: usize, c: usize| {
        let [a, b, c] = [a, b, c].map(|p| asset.joint(frame, part(p, true)));
        (b - a).angle_between(c - b).to_degrees()
    };
    let (mut knee, mut elbow) = (0.0f32, 0.0f32);
    play.set_input(0, -1);
    for _ in 0..90 {
        play.step();
        let frame = eye.see(&play);
        knee = knee.max(bend(&frame, THIGH, SHIN, FOOT));
        elbow = elbow.max(bend(&frame, ARM, FOREARM, HAND));
    }
    assert!((50.0..75.0).contains(&knee), "{knee}");
    assert!((20.0..45.0).contains(&elbow), "{elbow}");
    play.set_input(0, 0);
    for _ in 0..45 {
        play.step();
    }
    let still = play.revision();
    assert_eq!(eye.see(&play).bones, standing.bones);
    for _ in 0..60 {
        play.step();
    }
    assert_eq!(play.revision(), still, "à l'arrêt, rien à redessiner");
}

#[test]
fn he_waves_strikes_and_falls() {
    let asset = Ready::new(mannequin(false));
    let hand = part(HAND, false);
    let show = |g: Gesture, steps: u32| {
        let mut play = game(&asset, Some(Life::Auto), 1000, vec![gesture(g)]);
        play.press();
        for _ in 0..=steps {
            play.step();
        }
        let frame = Eye::new(&asset).see(&play);
        (asset.joint(&frame, hand), asset.joint(&frame, HEAD))
    };
    let (wave, head) = show(Gesture::Wave, 40);
    assert!(wave.y > head.y + 0.1, "la main plus haut que la tête");
    let (cheer, head) = show(Gesture::Cheer, 40);
    assert!(cheer.y > head.y + 0.2);
    // Il est tourné vers le fond (yaw 180) : il frappe devant lui.
    let (strike, head) = show(Gesture::Strike, 21);
    assert!(strike.z < head.z - 0.4 && (strike.y - head.y).abs() < 0.4);
    let (_, head) = show(Gesture::Fall, 60);
    assert!((0.03..0.35).contains(&head.y) && head.z > 1.2, "{head}");
}

#[test]
fn once_the_game_is_lost_he_stays_down() {
    let asset = Ready::new(mannequin(false));
    let end = Action::End {
        win: false,
        text: "Perdu".into(),
    };
    let mut play = game(
        &asset,
        Some(Life::Auto),
        1000,
        vec![gesture(Gesture::Fall), end],
    );
    play.press();
    for _ in 0..300 {
        play.step();
    }
    let frame = Eye::new(&asset).see(&play);
    assert!(asset.joint(&frame, HEAD).y < 0.35);
    let still = play.revision();
    for _ in 0..60 {
        play.step();
    }
    assert_eq!(play.revision(), still);
}

#[test]
fn a_model_without_a_chosen_movement_is_drawn_as_before() {
    let asset = Ready::new(mannequin(true));
    let mut play = game(&asset, None, 1400, vec![]);
    play.set_input(0, -1);
    for _ in 0..30 {
        play.step();
    }
    let frame = Eye::new(&asset).see(&play);
    assert!(frame.bones.is_empty() && frame.items.iter().all(|i| i.bones.is_none()));
}

#[test]
fn the_movements_of_the_file_are_played() {
    let asset = Ready::new(mannequin(true));
    let rig = &asset.skeleton().rig;
    let walk = rig.clip_for(Role::Walk).unwrap();
    assert!(walk.pace > 0.3, "{}", walk.pace);
    let worlds = |clip: &Clip, t: f32| rig.palette(&rig.worlds(&still_of(rig, clip, t)));
    let near = |a: &[BoneRows], b: &[BoneRows]| {
        (a.as_flattened().as_flattened().iter())
            .zip(b.as_flattened().as_flattened())
            .fold(0.0f32, |m, (x, y)| m.max((x - y).abs()))
    };

    // Seul, il attend dans la première image de son repos ; en marchant, il suit sa marche.
    let mut play = game(&asset, Some(Life::Auto), 1200, vec![]);
    let mut eye = Eye::new(&asset);
    let idle = rig.clip_for(Role::Idle).unwrap();
    assert!(near(&eye.see(&play).bones, &worlds(idle, 0.0)) < 1e-4);
    play.set_input(0, -1);
    for _ in 0..90 {
        play.step();
    }
    let frame = eye.see(&play);
    // Le chemin parcouru décide de l'image, pas le temps : ses pieds ne glissent pas.
    let gone = play.bodies()[0].pose.seen().rolled as f32;
    assert!((1.5..1.8).contains(&gone), "{gone}");
    let t = gone / walk.pace;
    let apart = near(&frame.bones, &worlds(walk, t.rem_euclid(walk.seconds)));
    assert!(apart < 1e-3, "{apart}");

    // Un mouvement choisi tourne en boucle, même à l'arrêt, jusqu'à la fin de la partie.
    let end = Action::End {
        win: true,
        text: "Bravo".into(),
    };
    let mut play = game(&asset, Some(Life::Clip("Danse".into())), 1200, vec![end]);
    let dance = rig.clip("Danse").unwrap();
    for _ in 0..125 {
        play.step();
    }
    let t = (125.0f32 / 60.0).rem_euclid(dance.seconds);
    assert!(near(&eye.see(&play).bones, &worlds(dance, t)) < 1e-4);
    play.press();
    for _ in 0..5 {
        play.step();
    }
    let still = play.revision();
    for _ in 0..30 {
        play.step();
    }
    assert_eq!(
        play.revision(),
        still,
        "la partie finie, plus rien ne bouge"
    );

    // Un mouvement que ce fichier n'a pas (plus) : la démarche de Forge, sans erreur.
    let lost = Life::Clip("Disparu".into());
    let mut play = game(&asset, Some(lost), 1200, vec![]);
    play.step();
    assert_eq!(eye.see(&play).bones, asset.skeleton().standing.to_vec());
}

#[test]
fn a_character_turned_in_its_file_moves_the_same_way() {
    let asset = Ready::new(mannequin(true));
    let skeleton = asset.skeleton();
    let facing = &skeleton.rig;
    let mut turned = facing.clone();
    // Le même, rangé de profil dans son fichier : Forge l'a remis face à nous.
    let quarter = Quat::from_rotation_y(std::f32::consts::FRAC_PI_2);
    for joint in turned.joints.iter_mut().filter(|j| j.parent.is_none()) {
        joint.rest.translation = quarter * joint.rest.translation;
        joint.rest.rotation = quarter * joint.rest.rotation;
    }
    for clip in &mut turned.clips {
        for track in &mut clip.tracks {
            if turned.joints[usize::from(track.joint)].parent.is_some() {
                continue;
            }
            for v in &mut track.values {
                *v = match track.channel {
                    engine_core::rig::Channel::Rotation => {
                        (quarter * Quat::from_array(*v)).to_array()
                    }
                    engine_core::rig::Channel::Translation => (quarter
                        * Vec3::new(v[0], v[1], v[2]))
                    .extend(0.0)
                    .to_array(),
                    engine_core::rig::Channel::Scale => *v,
                };
            }
        }
    }
    turned.human.as_mut().unwrap().turn = quarter.inverse();
    let (min, max) = (skeleton.bounds.min, skeleton.bounds.max);
    let show = |rig: &Rig, life: &Life, pose: &Pose| {
        let asset = AssetRig {
            rig,
            standing: &skeleton.standing,
            min,
            max,
        };
        alive(&asset, life, pose, max - min, None).bones
    };
    let mut pose = Pose::default();
    for _ in 0..100 {
        pose.advance(
            Some(&crate::Motion {
                went: glam::I64Vec3::Z * 1500,
                yaw: 0,
                height: 1780 * crate::play::FINE,
                aloft: false,
                rising: false,
                real: true,
                looping: true,
                strides: None,
            }),
            false,
        );
    }
    let mut waving = pose;
    waving.start(Gesture::Wave);
    for _ in 0..30 {
        waving.advance(None, false);
    }
    for life in [Life::Auto, Life::Forge, Life::Clip("Danse".into())] {
        for pose in [&pose, &waving] {
            let (a, b) = (show(facing, &life, pose), show(&turned, &life, pose));
            for (a, b) in
                (a.as_flattened().as_flattened().iter()).zip(b.as_flattened().as_flattened())
            {
                assert!((a - b).abs() < 1e-3, "{life:?} : {a} {b}");
            }
        }
    }
}

#[test]
fn the_editor_and_the_showcase_show_him_standing() {
    let asset = Ready::new(mannequin(false));
    let doc = SceneDoc::from_objects(vec![hero(&asset, Some(Life::Auto))]).unwrap();
    let mut editor = crate::editor::Editor::new();
    editor.load(doc);
    let (mut scene, mut view) = (Scene::new(), EditorView::new());
    view.sync(&editor, &mut scene, &asset, false);
    let mut frame = FrameData::default();
    scene.frame(&mut frame);
    assert_eq!(frame.bones, asset.skeleton().standing.to_vec());
    assert_eq!(frame.items.len(), asset.1.len());
}

/// « Voir bouger » : il bouge, puis revient exactement à sa place, même après un mouvement de son fichier
/// qui finit autrement (« Danse » laisse les bras écartés, comme dans le fichier).
#[test]
fn see_it_move_always_comes_back_to_rest() {
    for (own, clip, hops) in [
        (false, None, true),
        (true, None, true),
        (true, Some("Idle"), false),
        (true, Some("Walk"), false),
        (true, Some("Danse"), false),
    ] {
        let asset = Ready::new(mannequin(own));
        let shape = asset.shape("").unwrap();
        let mut scene = Scene::new();
        let ids = scene.show_model(&shape, 2.0);
        let look = |scene: &mut Scene| {
            let mut frame = FrameData::default();
            scene.frame(&mut frame);
            frame
        };
        let start = look(&mut scene);
        let head = asset.joint(&start, HEAD);
        assert!((1.6..2.0).contains(&head.y), "{head}");
        let mut moves = crate::Rehearsal::of(&shape, clip).unwrap();
        let (mut steps, mut highest, mut moved) = (0, 0.0f32, false);
        while moves.advance(&asset.1) {
            scene.move_model(&ids, &shape, 2.0, &moves);
            let now = look(&mut scene);
            highest = highest.max(asset.joint(&now, HEAD).y);
            moved |= now.bones != start.bones;
            steps += 1;
            assert!(steps < 1500);
        }
        assert!(moved, "{clip:?}");
        scene.move_model(&ids, &shape, 2.0, &moves);
        assert_eq!(highest > head.y + 0.4, hops, "il saute : {highest}");
        let end = look(&mut scene);
        assert!(
            (end.items, end.bones) == (start.items, start.bones),
            "{own} {clip:?} : pas revenu au repos"
        );
    }
}

/// On regarde sa main ou son pied de près (14q-3c) : la vue s'en approche là où ils sont vraiment, debout.
#[test]
fn a_close_view_goes_to_the_real_hand_and_foot() {
    use crate::Near;
    let asset = Ready::new(mannequin(false));
    let shape = asset.shape("").unwrap();
    let mut scene = Scene::new();
    scene.show_model(&shape, 2.0);
    let mut frame = FrameData::default();
    scene.frame(&mut frame);
    let (hand, head) = (asset.joint(&frame, HAND + 1), asset.joint(&frame, HEAD));
    let (other, height) = (asset.joint(&frame, HAND), crate::show_size(&shape, 2.0).y);
    let view = |near: Near| {
        let mut orbit = Orbit::looking_at(Vec3::new(2.0, 1.6, 2.8), Vec3::Y, 45.0);
        near.approach(&shape, 2.0, &mut orbit);
        let half = orbit.distance * (45.0_f32.to_radians() * 0.5).tan();
        (orbit, half)
    };
    let hands = [hand, other];
    let nearest = |at: Vec3| {
        hands
            .iter()
            .map(|h| h.distance(at))
            .fold(f32::MAX, f32::min)
    };

    let (face, seen) = view(Near::Face);
    assert!((face.target.y - head.y).abs() < seen, "{face:?} {head}");
    let (palm, seen) = view(Near::Hand);
    assert!(nearest(palm.target) < seen, "{palm:?} {hands:?}");
    assert!(palm.target.y < head.y * 0.7 && palm.target.x.abs() > 0.1);
    let (foot, _) = view(Near::Foot);
    assert!(foot.target.y < height * 0.08, "{foot:?}");
    // Le même côté du corps, et chacun vu de bien plus près que le corps entier.
    assert_eq!(foot.target.x > 0.0, palm.target.x > 0.0);
    for (orbit, half) in [view(Near::Face), view(Near::Hand), view(Near::Foot)] {
        assert!(half < height * 0.2 && orbit.min_distance < orbit.distance);
    }

    // Sans squelette, ni main ni pied : son visage.
    let still = AssetShape { rig: None, ..shape };
    let mut orbit = face;
    Near::Foot.follow(&still, 2.0, &mut orbit);
    assert!(orbit.target.y > crate::show_size(&still, 2.0).y * 0.9);
    assert_eq!(Near::parse("hand"), Some(Near::Hand));
    assert_eq!(Near::parse("genou"), None);
}
