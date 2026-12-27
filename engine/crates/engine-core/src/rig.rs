//! Le squelette d'un modèle (14q) : ses os, ce que chacun entraîne de la peau, et les mouvements
//! rangés dans le fichier.
//!
//! > En clair : une peau ne bouge pas toute seule. Chaque point de la peau suit un ou plusieurs **os**,
//! > plus ou moins fort. Quand un os tourne, ceux qui en partent le suivent : la main suit l'avant-bras,
//! > qui suit le bras. La carte graphique plie la peau ; ici, on calcule où est chaque os.

use glam::{Affine3A, Mat3A, Quat, Vec3, Vec3A};

use crate::human::Human;

/// Au plus tant d'os entraînent la peau d'un modèle.
pub const MAX_BONES: usize = 256;

/// Un os tel que la carte graphique le reçoit : les trois premières lignes de sa matrice.
pub type BoneRows = [[f32; 4]; 3];

/// Ce qui tient un point de la peau : quatre os au plus, puis la force de chacun (255 en tout).
pub type Grip = [[u8; 4]; 2];

/// Met une matrice en lignes pour la carte graphique.
pub fn rows(m: &Affine3A) -> BoneRows {
    let (a, t) = (m.matrix3, m.translation);
    [
        [a.x_axis.x, a.y_axis.x, a.z_axis.x, t.x],
        [a.x_axis.y, a.y_axis.y, a.z_axis.y, t.y],
        [a.x_axis.z, a.y_axis.z, a.z_axis.z, t.z],
    ]
}

/// L'inverse de [`rows`].
pub fn from_rows(r: &BoneRows) -> Affine3A {
    let column = |i: usize| Vec3A::new(r[0][i], r[1][i], r[2][i]);
    Affine3A {
        matrix3: Mat3A::from_cols(column(0), column(1), column(2)),
        translation: column(3),
    }
}

/// Une rotation autour d'un point.
pub fn about(point: Vec3, turn: Quat) -> Affine3A {
    Affine3A::from_rotation_translation(turn, point - turn * point)
}

/// Où est une articulation par rapport à celle d'où elle part.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Place {
    pub translation: Vec3,
    pub rotation: Quat,
    pub scale: Vec3,
}

impl Default for Place {
    fn default() -> Self {
        Self {
            translation: Vec3::ZERO,
            rotation: Quat::IDENTITY,
            scale: Vec3::ONE,
        }
    }
}

impl Place {
    pub fn affine(&self) -> Affine3A {
        Affine3A::from_scale_rotation_translation(self.scale, self.rotation, self.translation)
    }

    /// Entre cette place (`k` = 0) et l'autre (`k` = 1).
    pub fn mix(&self, other: &Self, k: f32) -> Self {
        Self {
            translation: self.translation.lerp(other.translation, k),
            rotation: nlerp(self.rotation, other.rotation, k),
            scale: self.scale.lerp(other.scale, k),
        }
    }
}

/// D'une rotation à l'autre, par le plus court chemin.
fn nlerp(a: Quat, b: Quat, k: f32) -> Quat {
    let b = if a.dot(b) < 0.0 { -b } else { b };
    let q = Quat::from_vec4(glam::Vec4::from(a).lerp(glam::Vec4::from(b), k));
    if q.length_squared() > 1e-12 {
        q.normalize()
    } else {
        a
    }
}

/// Une articulation ; celle d'où elle part est toujours rangée avant elle.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Joint {
    pub parent: Option<u16>,
    pub rest: Place,
}

/// Un os qui entraîne la peau : son articulation, et ce qui ramène la peau dans son repère.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Bone {
    pub joint: u16,
    pub bind: Affine3A,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Channel {
    Translation,
    Rotation,
    Scale,
}

/// Comment on passe d'une image clé à la suivante.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Between {
    Step,
    Linear,
    /// Une courbe douce : trois valeurs par image clé (arrivée, valeur, départ).
    Cubic,
}

/// Le mouvement d'une articulation : des valeurs à des instants croissants (en secondes).
#[derive(Debug, Clone, PartialEq)]
pub struct Track {
    pub joint: u16,
    pub channel: Channel,
    pub between: Between,
    pub times: Vec<f32>,
    pub values: Vec<[f32; 4]>,
}

impl Track {
    /// Assez de valeurs, dans l'ordre, et rien d'impossible ?
    pub fn valid(&self) -> bool {
        let per = if self.between == Between::Cubic { 3 } else { 1 };
        !self.times.is_empty()
            && self.values.len() == self.times.len() * per
            && self.times.iter().all(|t| t.is_finite() && *t >= 0.0)
            && self.times.windows(2).all(|w| w[0] <= w[1])
            && self.values.iter().flatten().all(|v| v.is_finite())
    }

    /// La valeur à cet instant.
    fn at(&self, t: f32) -> [f32; 4] {
        let cubic = self.between == Between::Cubic;
        let key = |i: usize| self.values[if cubic { i * 3 + 1 } else { i }];
        let last = self.times.len() - 1;
        let next = self.times.partition_point(|&k| k <= t);
        if next == 0 {
            return key(0);
        }
        if next > last {
            return key(last);
        }
        let (t0, t1) = (self.times[next - 1], self.times[next]);
        let span = t1 - t0;
        let k = if span > 0.0 { (t - t0) / span } else { 0.0 };
        let (a, b) = (key(next - 1), key(next));
        match self.between {
            Between::Step => a,
            Between::Linear if self.channel == Channel::Rotation => {
                nlerp(Quat::from_array(a), Quat::from_array(b), k).to_array()
            }
            Between::Linear => std::array::from_fn(|i| a[i] + (b[i] - a[i]) * k),
            Between::Cubic => {
                let (leave, arrive) = (self.values[next * 3 - 1], self.values[next * 3]);
                let (k2, k3) = (k * k, k * k * k);
                std::array::from_fn(|i| {
                    a[i] * (2.0 * k3 - 3.0 * k2 + 1.0)
                        + leave[i] * span * (k3 - 2.0 * k2 + k)
                        + b[i] * (3.0 * k2 - 2.0 * k3)
                        + arrive[i] * span * (k3 - k2)
                })
            }
        }
    }
}

/// À quoi sert un mouvement du fichier, d'après son nom.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Idle,
    Walk,
    Run,
    Air,
    Wave,
    Cheer,
    Strike,
    Fall,
}

impl Role {
    /// « Armature|Walk_Loop », « HumanArmature|Man_Run », « Idle »… `None` : on ne sait pas.
    pub fn of(name: &str) -> Option<Self> {
        let words = words(name);
        let has = |list: &[&str]| words.iter().any(|w| list.contains(&w.as_str()));
        // Marcher en reculant, de côté, accroupi ou en portant : ce n'est pas la marche ordinaire.
        let odd = has(&[
            "back",
            "backward",
            "backwards",
            "bwd",
            "left",
            "right",
            "crouch",
            "crouched",
            "strafe",
            "carry",
            "holding",
            "shoot",
            "start",
            "stop",
            "end",
            "turn",
        ]);
        Some(match () {
            () if has(&["death", "die", "dying", "dead", "defeat", "ko"]) => Self::Fall,
            () if has(&["wave", "waving", "hello", "greet", "greeting", "salut"]) => Self::Wave,
            () if has(&["cheer", "cheering", "victory", "win", "celebrate", "joy"]) => Self::Cheer,
            () if has(&[
                "punch", "attack", "slash", "strike", "bite", "kick", "melee",
            ]) =>
            {
                Self::Strike
            }
            () if has(&["walk", "walking", "walkcycle", "marche"]) && !odd => Self::Walk,
            () if has(&[
                "run", "running", "sprint", "jog", "jogging", "gallop", "trot",
            ]) && !odd =>
            {
                Self::Run
            }
            () if has(&[
                "jump", "jumping", "fall", "falling", "air", "airborne", "saut",
            ]) && !has(&["start", "land", "landing", "end"]) =>
            {
                Self::Air
            }
            () if has(&["idle", "stand", "standing", "breathing", "repos"]) && !odd => Self::Idle,
            () => return None,
        })
    }
}

/// Les mots d'un nom, en minuscules : `LeftUpLeg.001` donne `left`, `up`, `leg`, et `LThigh`, `l`, `thigh`.
pub fn words(name: &str) -> Vec<String> {
    let chars: Vec<char> = name.chars().collect();
    let mut out: Vec<String> = Vec::new();
    let mut word = String::new();
    for (i, &c) in chars.iter().enumerate() {
        let before = i.checked_sub(1).map(|p| chars[p]);
        let starts = c.is_uppercase()
            && (before.is_some_and(char::is_lowercase)
                || chars.get(i + 1).is_some_and(|n| n.is_lowercase()));
        if (starts || !c.is_alphabetic()) && !word.is_empty() {
            out.push(std::mem::take(&mut word));
        }
        if c.is_alphabetic() {
            word.extend(c.to_lowercase());
        }
    }
    if !word.is_empty() {
        out.push(word);
    }
    out
}

/// Un mouvement rangé dans le fichier.
#[derive(Debug, Clone, PartialEq)]
pub struct Clip {
    pub name: String,
    pub role: Option<Role>,
    pub seconds: f32,
    /// Une marche ou une course : à quelle allure (en unités du modèle par seconde) ses pieds ne glissent
    /// pas ; 0 : on ne sait pas.
    pub pace: f32,
    pub tracks: Vec<Track>,
}

impl Clip {
    /// Écrit dans `places` où sont les articulations à cet instant ; celles dont le mouvement ne parle
    /// pas restent comme elles sont.
    pub fn pose(&self, seconds: f32, places: &mut [Place]) {
        for track in &self.tracks {
            let Some(place) = places.get_mut(usize::from(track.joint)) else {
                continue;
            };
            let v = track.at(seconds);
            match track.channel {
                Channel::Translation => place.translation = Vec3::new(v[0], v[1], v[2]),
                Channel::Scale => place.scale = Vec3::new(v[0], v[1], v[2]),
                Channel::Rotation => {
                    let q = Quat::from_array(v);
                    if q.length_squared() > 1e-12 {
                        place.rotation = q.normalize();
                    }
                }
            }
        }
    }

    /// Le fait marcher sur place : retire l'avancée du personnage, que le jeu fait déjà. `far` : à partir
    /// de quelle distance (dans l'unité de l'articulation) c'est une avancée.
    pub fn stay_in_place(&mut self, far: impl Fn(u16) -> f32) {
        let seconds = self.seconds;
        for track in &mut self.tracks {
            let per = if track.between == Between::Cubic {
                3
            } else {
                1
            };
            let (Some(first), Some(last)) = (
                track.values.get(per / 2).copied(),
                track.values.iter().rev().nth(per / 2).copied(),
            ) else {
                continue;
            };
            let went: [f32; 4] = std::array::from_fn(|i| last[i] - first[i]);
            let long = Vec3::new(went[0], went[1], went[2]).length();
            if track.channel != Channel::Translation || seconds <= 0.0 || long < far(track.joint) {
                continue;
            }
            for (n, value) in track.values.iter_mut().enumerate() {
                let k = if n % per == per / 2 {
                    track.times[n / per] / seconds
                } else {
                    1.0 / seconds
                };
                for i in 0..4 {
                    value[i] -= went[i] * k;
                }
            }
        }
    }
}

/// Le squelette d'un modèle.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Rig {
    pub joints: Vec<Joint>,
    /// Les os qui entraînent la peau ([`MAX_BONES`] au plus).
    pub bones: Vec<Bone>,
    pub clips: Vec<Clip>,
    /// Reconnu comme un corps humain : Forge sait le faire marcher.
    pub human: Option<Human>,
    /// Ses yeux (14q-2) : les articulations qui les font tourner, dans une tête humaine.
    pub eyes: Vec<u16>,
}

impl Rig {
    /// Les places de départ, telles que le fichier les donne.
    pub fn rest(&self) -> Vec<Place> {
        self.joints.iter().map(|j| j.rest).collect()
    }

    /// Où est chaque articulation dans le modèle.
    pub fn worlds(&self, places: &[Place]) -> Vec<Affine3A> {
        let mut out: Vec<Affine3A> = Vec::with_capacity(self.joints.len());
        for (joint, place) in self.joints.iter().zip(places) {
            let local = place.affine();
            let from = joint.parent.and_then(|p| out.get(usize::from(p)));
            out.push(from.map_or(local, |m| *m * local));
        }
        out
    }

    /// Ce que chaque os fait à la peau quand les articulations sont là.
    pub fn palette(&self, worlds: &[Affine3A]) -> Vec<BoneRows> {
        let at = |b: &Bone| rows(&(worlds[usize::from(b.joint)] * b.bind));
        self.bones.iter().map(at).collect()
    }

    /// Où sont les articulations quand le personnage se tient debout, sans bouger : un humain baisse les
    /// bras ; les autres restent comme dans le fichier.
    pub fn standing(&self) -> Vec<Affine3A> {
        match &self.human {
            Some(human) => human.standing.clone(),
            None => self.worlds(&self.rest()),
        }
    }

    /// Où est chaque articulation par rapport à celle d'où elle part : l'inverse de [`Rig::worlds`].
    pub fn locals(&self, worlds: &[Affine3A]) -> Vec<Place> {
        (self.joints.iter().zip(worlds))
            .map(|(joint, world)| {
                let from = joint.parent.map(|p| worlds[usize::from(p)].inverse());
                let local = from.map_or(*world, |m| m * *world);
                let (scale, rotation, translation) = local.to_scale_rotation_translation();
                Place {
                    translation,
                    rotation,
                    scale,
                }
            })
            .collect()
    }

    /// Le mouvement du fichier qui sert à cela. S'il y en a plusieurs : celui qui tourne en boucle, puis
    /// le plus ordinaire (« Walk » avant « Walk_Formal »).
    pub fn clip_for(&self, role: Role) -> Option<&Clip> {
        (self.clips.iter())
            .filter(|c| c.role == Some(role))
            .min_by_key(|c| {
                let words = words(&c.name);
                let has = |w: &str| words.iter().any(|x| x == w);
                let odd = match role {
                    Role::Air => !(has("loop") || has("idle") || has("air")),
                    Role::Run => has("sprint"),
                    _ => false,
                };
                (odd, words.len())
            })
    }

    /// Le mouvement de son fichier qui le fait avancer : sa marche, sinon sa course. `None` : il ne sait pas
    /// marcher tout seul.
    pub fn gait(&self) -> Option<&Clip> {
        self.clip_for(Role::Walk).or(self.clip_for(Role::Run))
    }

    pub fn clip(&self, name: &str) -> Option<&Clip> {
        self.clips.iter().find(|c| c.name == name)
    }

    /// La mémoire qu'il occupe.
    pub fn bytes(&self) -> u64 {
        let clips: usize = (self.clips.iter().flat_map(|c| &c.tracks))
            .map(|t| t.times.len() * 4 + t.values.len() * 16)
            .sum();
        (clips + self.joints.len() * 100 + self.bones.len() * 80) as u64
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(a: [f32; 4], b: [f32; 4]) -> bool {
        a.iter().zip(b).all(|(x, y)| (x - y).abs() < 1e-5)
    }

    fn track(between: Between, channel: Channel, values: Vec<[f32; 4]>) -> Track {
        Track {
            joint: 0,
            channel,
            between,
            times: vec![0.0, 2.0],
            values,
        }
    }

    #[test]
    fn a_movement_goes_from_key_to_key() {
        let ends = vec![[0.0; 4], [4.0, 2.0, 0.0, 0.0]];
        let line = track(Between::Linear, Channel::Translation, ends.clone());
        assert!(close(line.at(0.5), [1.0, 0.5, 0.0, 0.0]));
        // Avant le début et après la fin : la première et la dernière image.
        assert!(close(line.at(-1.0), ends[0]) && close(line.at(9.0), ends[1]));
        let step = track(Between::Step, Channel::Translation, ends.clone());
        assert!(close(step.at(1.99), ends[0]) && close(step.at(2.0), ends[1]));
        // Une courbe sans pente aux deux bouts : elle part et arrive doucement.
        let still = [0.0; 4];
        let curve = track(
            Between::Cubic,
            Channel::Scale,
            vec![still, ends[0], still, still, ends[1], still],
        );
        assert!(curve.valid());
        assert!(close(curve.at(1.0), [2.0, 1.0, 0.0, 0.0]));
        assert!(curve.at(0.2)[0] < line.at(0.2)[0]);
    }

    #[test]
    fn a_turn_takes_the_shortest_way() {
        let (a, b) = (Quat::IDENTITY, Quat::from_rotation_x(1.0));
        let turn = track(
            Between::Linear,
            Channel::Rotation,
            vec![a.to_array(), (-b).to_array()],
        );
        let half = Quat::from_array(turn.at(1.0));
        assert!(half.angle_between(Quat::from_rotation_x(0.5)) < 1e-3);
    }

    #[test]
    fn an_impossible_movement_is_refused() {
        let good = track(Between::Linear, Channel::Scale, vec![[1.0; 4]; 2]);
        assert!(good.valid());
        let bad = |change: fn(&mut Track)| {
            let mut t = good.clone();
            change(&mut t);
            !t.valid()
        };
        assert!(bad(|t| t.times[1] = -1.0));
        assert!(bad(|t| t.times = vec![2.0, 1.0]));
        assert!(bad(|t| t.values[0][2] = f32::NAN));
        assert!(bad(|t| t.values.truncate(1)));
        assert!(bad(|t| t.between = Between::Cubic));
        assert!(bad(|t| {
            t.times.clear();
            t.values.clear();
        }));
    }

    #[test]
    fn a_hand_follows_its_arm() {
        let at = |x: f32| Place {
            translation: Vec3::X * x,
            ..Place::default()
        };
        let joint = |parent, x| Joint {
            parent,
            rest: at(x),
        };
        let bone = |joint, x: f32| Bone {
            joint,
            bind: Affine3A::from_translation(Vec3::X * -x),
        };
        let rig = Rig {
            joints: vec![joint(None, 1.0), joint(Some(0), 1.0)],
            bones: vec![bone(0, 1.0), bone(1, 2.0)],
            ..Rig::default()
        };
        // Au repos, la peau ne bouge pas.
        for bone in rig.palette(&rig.standing()) {
            assert_eq!(from_rows(&bone), Affine3A::IDENTITY);
        }
        // Un quart de tour de l'épaule : le bout de la main (x = 3) monte au-dessus de l'épaule.
        let mut places = rig.rest();
        places[0].rotation = Quat::from_rotation_z(std::f32::consts::FRAC_PI_2);
        let hand = from_rows(&rig.palette(&rig.worlds(&places))[1]);
        let tip = hand.transform_point3(Vec3::X * 3.0);
        assert!((tip - Vec3::new(1.0, 2.0, 0.0)).length() < 1e-5, "{tip}");
    }

    #[test]
    fn a_walk_that_moves_forward_is_made_to_stay() {
        let mut clip = Clip {
            name: "Walk".into(),
            role: Role::of("Walk"),
            seconds: 2.0,
            pace: 0.0,
            tracks: vec![track(
                Between::Linear,
                Channel::Translation,
                vec![[0.0, 1.0, 0.0, 0.0], [0.0, 1.0, 3.0, 0.0]],
            )],
        };
        let mut small = clip.clone();
        small.stay_in_place(|_| 5.0);
        assert_eq!(small, clip, "un petit déplacement fait partie du mouvement");
        clip.stay_in_place(|_| 0.5);
        for t in [0.0, 0.7, 2.0] {
            assert!(close(clip.tracks[0].at(t), [0.0, 1.0, 0.0, 0.0]));
        }
    }

    #[test]
    fn a_name_says_what_a_movement_is_for() {
        for (name, role) in [
            ("Armature|Walk_Loop", Some(Role::Walk)),
            ("HumanArmature|Man_Run", Some(Role::Run)),
            ("Idle_A", Some(Role::Idle)),
            ("CharacterArmature|Death", Some(Role::Fall)),
            ("Jump_Full_Short", Some(Role::Air)),
            ("Sword_Slash", Some(Role::Strike)),
            ("Waving", Some(Role::Wave)),
            ("Walking_Backwards", None),
            ("Run_Left", None),
            ("mixamo.com", None),
            ("Dance", None),
        ] {
            assert_eq!(Role::of(name), role, "{name}");
        }
        assert_eq!(
            words("mixamorig:LeftUpLeg.001"),
            ["mixamorig", "left", "up", "leg"]
        );
        assert_eq!(words("DEF-upper_arm.L"), ["def", "upper", "arm", "l"]);
        assert_eq!(words("Bip01 LThigh"), ["bip", "l", "thigh"]);
    }
}
