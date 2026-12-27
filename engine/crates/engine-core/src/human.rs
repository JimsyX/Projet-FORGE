//! Reconnaître un corps humain dans un squelette (14q), pour que la marche et les gestes de Forge lui
//! aillent, d'où qu'il vienne : Blender, Mixamo, MakeHuman, VRoid, Unreal…
//!
//! > En clair : chaque logiciel donne ses propres noms aux os (« LeftUpLeg », « thigh.L »,
//! > « upperleg01.L »). On cherche les cuisses, les bras, la tête… puis on vérifie que tout est à sa
//! > place : les pieds en bas, la poitrine en haut, deux côtés. Ensuite, on le tourne vers nous et on
//! > lui baisse les bras, car presque tous les modèles arrivent les bras écartés.

use std::collections::HashMap;

use glam::{Affine3A, Quat, Vec3};

use crate::rig::{Joint, about, words};

/// Les parties du corps que Forge fait bouger. Celles du côté droit suivent, dans le même ordre, celles
/// du côté gauche ([`part`]).
pub const HIPS: usize = 0;
pub const SPINE: usize = 1;
pub const CHEST: usize = 2;
pub const NECK: usize = 3;
pub const HEAD: usize = 4;
pub const THIGH: usize = 5;
pub const SHIN: usize = 6;
pub const FOOT: usize = 7;
pub const CLAVICLE: usize = 8;
pub const ARM: usize = 9;
pub const FOREARM: usize = 10;
/// Un os au milieu de l'avant-bras, qui tourne avec la main.
pub const TWIST: usize = 11;
pub const HAND: usize = 12;
/// Combien de parties d'un côté, et en tout.
const SIDE: usize = 8;
pub const PARTS: usize = THIGH + 2 * SIDE;

/// Une partie du côté gauche ou du côté droit.
pub const fn part(left_one: usize, left: bool) -> usize {
    if left { left_one } else { left_one + SIDE }
}

/// De quelle partie chacune part.
const fn from(p: usize) -> usize {
    let (one, side) = if p >= THIGH + SIDE {
        (p - SIDE, SIDE)
    } else {
        (p, 0)
    };
    match one {
        HIPS | SPINE | THIGH => HIPS,
        CHEST => SPINE,
        NECK | CLAVICLE => CHEST,
        HEAD => NECK,
        _ => one - 1 + side,
    }
}

/// Les bras écartés de plus que cela du corps (en degrés) sont baissés.
const SPREAD: f32 = 25.0;
/// Debout : l'écart des bras, et le pli du coude.
const HANG: f32 = 9.0;
const ELBOW: f32 = 12.0;

/// Un corps humain reconnu dans un squelette.
#[derive(Debug, Clone, PartialEq)]
pub struct Human {
    /// La partie du corps que suit chaque articulation.
    pub follows: Vec<u8>,
    /// Quelles parties ont été trouvées.
    pub found: [bool; PARTS],
    /// Où tourne chaque partie, debout.
    pub pivots: [Vec3; PARTS],
    /// Où est chaque articulation, debout, les bras le long du corps, face à +Z.
    pub standing: Vec<Affine3A>,
    /// Ce qui l'a tourné face à +Z.
    pub turn: Quat,
    /// Le dessous de chaque pied, debout (le gauche, puis le droit) : le talon, puis les orteils.
    pub soles: [[Vec3; 2]; 2],
}

impl Human {
    /// Cherche un corps dans ces articulations. `worlds` : où elles sont au repos dans le modèle.
    pub fn find(names: &[String], joints: &[Joint], worlds: &[Affine3A]) -> Option<Self> {
        let found = Search::new(names, joints, worlds).parts()?;
        let at = |p: usize| found[p].map(|j| Vec3::from(worlds[j].translation));
        let side = |one: usize| Some((at(part(one, true))?, at(part(one, false))?));
        let (thigh, foot, arm) = (side(THIGH)?, side(FOOT)?, side(ARM)?);
        let (hips, feet, shoulders) = (
            (thigh.0 + thigh.1) * 0.5,
            (foot.0 + foot.1) * 0.5,
            (arm.0 + arm.1) * 0.5,
        );
        // Debout, les épaules au-dessus des hanches, et deux côtés.
        let leg = hips.y - feet.y;
        let across = (thigh.0 - thigh.1).with_y(0.0);
        let upright = leg > 0.0
            && (thigh.0 - foot.0).length() < 1.6 * leg
            && shoulders.y - hips.y > 0.3 * leg
            && across.length() > 0.04 * leg
            && across.dot(arm.0 - arm.1) > 0.0;
        if !upright {
            return None;
        }
        let front = across.cross(Vec3::Y);
        let quarter = std::f32::consts::FRAC_PI_2;
        let turn = Quat::from_rotation_y(-(front.x.atan2(front.z) / quarter).round() * quarter);

        let mut human = Self {
            follows: Vec::with_capacity(joints.len()),
            found: found.map(|j| j.is_some()),
            pivots: [Vec3::ZERO; PARTS],
            standing: (worlds.iter())
                .map(|w| Affine3A::from_quat(turn) * *w)
                .collect(),
            turn,
            soles: [[Vec3::ZERO; 2]; 2],
        };
        for (j, joint) in joints.iter().enumerate() {
            let own = found.iter().position(|f| *f == Some(j));
            let parent = joint.parent.map(|p| human.follows[usize::from(p)]);
            (human.follows).push(own.map_or(parent.unwrap_or(HIPS as u8), |p| p as u8));
        }
        for p in 0..PARTS {
            human.pivots[p] = at(p).map_or(human.pivots[from(p)], |v| turn * v);
        }
        human.pivots[HIPS] = turn * hips;
        // En attendant de connaître la peau : juste sous la cheville.
        human.soles = [true, false].map(|left| [human.pivots[part(FOOT, left)]; 2]);
        for left in [true, false] {
            human.lower_arm(names, joints, left);
        }
        Some(human)
    }

    /// Où va chaque partie quand elles tournent toutes de `turns` (dans les axes du modèle, autour de
    /// leur pivot) et que le corps se déplace de `shift`. À appliquer sur la pose debout.
    pub fn moved(&self, turns: &[Quat; PARTS], shift: Vec3) -> [Affine3A; PARTS] {
        let mut out = [Affine3A::IDENTITY; PARTS];
        out[HIPS] = Affine3A::from_translation(shift) * about(self.pivots[HIPS], turns[HIPS]);
        for p in 1..PARTS {
            let own = if self.found[p] {
                about(self.pivots[p], turns[p])
            } else {
                Affine3A::IDENTITY
            };
            out[p] = out[from(p)] * own;
        }
        out
    }

    /// Le milieu de sa main gauche, debout : entre son poignet et le bout de ses doigts.
    pub fn hand(&self) -> Vec3 {
        let hand = part(HAND, true);
        let (mut low, mut high) = (self.pivots[hand], self.pivots[hand]);
        for (at, _) in (self.standing.iter().zip(&self.follows)).filter(|(_, p)| **p == hand as u8)
        {
            low = low.min(at.translation.into());
            high = high.max(at.translation.into());
        }
        (low + high) * 0.5
    }

    /// Garde cette pose comme pose debout.
    fn settle(&mut self, turns: &[Quat; PARTS]) {
        let moved = self.moved(turns, Vec3::ZERO);
        for (at, &p) in self.standing.iter_mut().zip(&self.follows) {
            *at = moved[usize::from(p)] * *at;
        }
        for p in 1..PARTS {
            self.pivots[p] = moved[from(p)].transform_point3(self.pivots[p]);
        }
    }

    /// Baisse un bras écarté, tourne la main vers le corps et détend les doigts.
    fn lower_arm(&mut self, names: &[String], joints: &[Joint], left: bool) {
        let [clavicle, arm, forearm, twist, hand] =
            [CLAVICLE, ARM, FOREARM, TWIST, HAND].map(|p| part(p, left));
        let out = if left { Vec3::X } else { Vec3::NEG_X };
        let limb = |h: &Self, a: usize, b: usize| (h.pivots[b] - h.pivots[a]).try_normalize();
        let Some(now) = limb(self, arm, forearm) else {
            return;
        };
        let spread = now.angle_between(Vec3::NEG_Y);
        if spread < SPREAD.to_radians() {
            return;
        }
        // L'épaule descend un peu avec le bras.
        let still = [Quat::IDENTITY; PARTS];
        let drop = (0.12 * spread).min(8f32.to_radians());
        let axis = now.cross(Vec3::NEG_Y).normalize_or(Vec3::Z);
        let mut turns = still;
        turns[clavicle] = Quat::from_axis_angle(axis, drop);
        self.settle(&turns);
        let hang = Quat::from_axis_angle(Vec3::Z, HANG.to_radians() * out.x) * Vec3::NEG_Y;
        for (part, next, wanted) in [
            (arm, forearm, hang),
            (
                forearm,
                hand,
                Quat::from_rotation_x(-ELBOW.to_radians()) * hang,
            ),
        ] {
            if let Some(now) = limb(self, part, next) {
                let mut turns = still;
                turns[part] = Quat::from_rotation_arc(now, wanted);
                self.settle(&turns);
            }
        }

        // La paume vers la cuisse.
        let fingers: Vec<(usize, Finger)> = (0..joints.len())
            .filter(|&j| self.follows[j] == hand as u8)
            .filter_map(|j| Some((j, Finger::of(&names[j])?)))
            .collect();
        let place = |h: &Self, j: usize| Vec3::from(h.standing[j].translation);
        let first = |wanted: Finger| fingers.iter().find(|f| f.1 == wanted).map(|f| f.0);
        let (Some(index), Some(little)) = (first(Finger::Index), first(Finger::Little)) else {
            return;
        };
        let palm = |h: &Self| {
            let (a, b) = (place(h, index), place(h, little));
            let along = ((a + b) * 0.5 - h.pivots[hand]).try_normalize()?;
            let across = if left { b - a } else { a - b };
            Some((along, across.cross(along).try_normalize()?))
        };
        if let (Some((_, now)), Some(axis)) = (palm(self), limb(self, forearm, hand)) {
            let wanted = Vec3::new(-out.x, 0.0, -0.4);
            let (a, b) = (now.reject_from(axis), wanted.reject_from(axis));
            let angle = axis.dot(a.cross(b)).atan2(a.dot(b)).clamp(-1.8, 1.8);
            let mut turns = still;
            if self.found[twist] {
                turns[twist] = Quat::from_axis_angle(axis, angle);
            } else {
                turns[forearm] = Quat::from_axis_angle(axis, angle * 0.5);
                turns[hand] = turns[forearm];
            }
            self.settle(&turns);
        }
        // Chaque phalange se plie un peu vers la paume.
        if let Some((along, inward)) = palm(self) {
            let curl = Quat::from_axis_angle(along.cross(inward).normalize_or(Vec3::X), 0.24);
            let mut bent: Vec<Option<Affine3A>> = vec![None; joints.len()];
            for &(j, finger) in &fingers {
                let from = (joints[j].parent).and_then(|p| bent[usize::from(p)]);
                let from = from.unwrap_or(Affine3A::IDENTITY);
                let own = if finger == Finger::Thumb {
                    Affine3A::IDENTITY
                } else {
                    about(place(self, j), curl)
                };
                bent[j] = Some(from * own);
            }
            for (at, bend) in self.standing.iter_mut().zip(bent) {
                if let Some(bend) = bend {
                    *at = bend * *at;
                }
            }
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Finger {
    Thumb,
    Index,
    Little,
    Other,
}

impl Finger {
    /// « LeftHandIndex1 », « pinky_01_l », « finger2-1.L », « Bip01 L Finger1 ».
    fn of(name: &str) -> Option<Self> {
        let words = words(name);
        let has = |w: &str| words.iter().any(|x| x == w);
        if has("finger") {
            // Un numéro : MakeHuman compte à partir de 1 (le pouce) et ajoute celui de la phalange
            // après un tiret ; Biped compte à partir de 0.
            let lower = name.to_lowercase();
            let rest = &lower[lower.find("finger")? + 6..];
            let number = rest.chars().next()?.to_digit(10)?;
            let number = if rest.contains('-') {
                number.checked_sub(1)?
            } else {
                number
            };
            return Some(match number {
                0 => Self::Thumb,
                1 => Self::Index,
                4 => Self::Little,
                _ => Self::Other,
            });
        }
        Some(match () {
            () if has("thumb") => Self::Thumb,
            () if has("index") => Self::Index,
            () if has("pinky") || has("little") => Self::Little,
            () if has("middle") || has("ring") => Self::Other,
            () => return None,
        })
    }
}

/// Des mots qui ne disent rien de la partie du corps.
const NOISE: [&str; 17] = [
    "mixamorig",
    "bip",
    "biped",
    "j",
    "c",
    "def",
    "cc",
    "base",
    "bone",
    "armature",
    "jnt",
    "joint",
    "rig",
    "character",
    "skeleton",
    "sk",
    "valvebiped",
];

/// Le mot par lequel presque tous les noms commencent (« Hero_LeftArm », « Hero_Head »…), s'il existe.
fn title(names: &[String]) -> Option<String> {
    let mut count: HashMap<String, usize> = HashMap::new();
    for first in names.iter().filter_map(|n| words(n).into_iter().next()) {
        *count.entry(first).or_default() += 1;
    }
    let (word, n) = count.into_iter().max_by_key(|c| c.1)?;
    (n > names.len() * 2 / 3).then_some(word)
}

/// Le nom d'un os sans ce qui ne compte pas (dont le `title` commun à tous), et son côté (`true` :
/// gauche).
fn label(name: &str, title: Option<&str>) -> (String, Option<bool>) {
    let mut key = String::new();
    let mut left = None;
    let mut words = words(name);
    if title.is_some() && words.first().map(String::as_str) == title {
        words.remove(0);
    }
    for word in words {
        match word.as_str() {
            "l" | "left" => left = Some(true),
            "r" | "right" => left = Some(false),
            w if NOISE.contains(&w) => {}
            w => match (w.strip_prefix("left"), w.strip_prefix("right")) {
                (Some(rest), _) => {
                    left = Some(true);
                    key.push_str(rest);
                }
                (_, Some(rest)) => {
                    left = Some(false);
                    key.push_str(rest);
                }
                _ => key.push_str(w),
            },
        }
    }
    (key, left)
}

/// Les noms possibles d'une partie qui a deux côtés, du plus sûr au moins sûr.
fn keys(one: usize) -> [&'static [&'static str]; 2] {
    match one {
        THIGH => [
            &["thigh", "upperleg", "upleg", "legupper", "femur"],
            &["hip"],
        ],
        SHIN => [
            &["shin", "calf", "lowerleg", "lowleg", "leglower", "knee"],
            &["leg"],
        ],
        FOOT => [&["foot"], &["ankle"]],
        CLAVICLE => [&["clavicle", "collar", "collarbone"], &["shoulder"]],
        ARM => [&["upperarm", "uparm", "armupper", "bicep"], &["arm"]],
        FOREARM => [
            &["forearm", "lowerarm", "lowarm", "armlower", "foretwist"],
            &["elbow"],
        ],
        HAND => [&["hand"], &["wrist"]],
        _ => [&[], &[]],
    }
}

struct Search<'a> {
    labels: Vec<(String, Option<bool>)>,
    joints: &'a [Joint],
    worlds: &'a [Affine3A],
    depth: Vec<usize>,
}

impl<'a> Search<'a> {
    fn new(names: &[String], joints: &'a [Joint], worlds: &'a [Affine3A]) -> Self {
        let title = title(names);
        let mut depth: Vec<usize> = Vec::with_capacity(joints.len());
        for joint in joints {
            depth.push(joint.parent.map_or(0, |p| depth[usize::from(p)] + 1));
        }
        Self {
            labels: names.iter().map(|n| label(n, title.as_deref())).collect(),
            joints,
            worlds,
            depth,
        }
    }

    /// L'articulation de ce nom la plus proche du corps.
    fn named(&self, keys: &[&str], left: Option<bool>) -> Option<usize> {
        (0..self.joints.len())
            .filter(|&j| self.labels[j].1 == left && keys.contains(&self.labels[j].0.as_str()))
            .min_by_key(|&j| self.depth[j])
    }

    fn sided(&self, one: usize, left: bool) -> Option<usize> {
        keys(one)
            .iter()
            .find_map(|keys| self.named(keys, Some(left)))
    }

    /// De cette articulation jusqu'à la racine, elle comprise.
    fn up(&self, j: usize) -> impl Iterator<Item = usize> + '_ {
        std::iter::successors(Some(j), |&j| self.joints[j].parent.map(usize::from))
    }

    /// Le premier point commun, en remontant.
    fn meet(&self, a: usize, b: usize) -> Option<usize> {
        self.up(a).find(|&x| self.up(b).any(|y| y == x))
    }

    fn height(&self, j: usize) -> f32 {
        self.worlds[j].translation.y
    }

    fn parts(&self) -> Option<[Option<usize>; PARTS]> {
        let mut found = [None; PARTS];
        for left in [true, false] {
            for one in [THIGH, SHIN, FOOT, CLAVICLE, ARM, FOREARM, HAND] {
                found[part(one, left)] = self.sided(one, left);
            }
            let [thigh, shin, foot, clavicle, arm, forearm, twist, hand] =
                [THIGH, SHIN, FOOT, CLAVICLE, ARM, FOREARM, TWIST, HAND].map(|p| part(p, left));
            // « Leg » veut dire la cuisse quand le mollet a son propre nom.
            if found[thigh].is_none() {
                found[thigh] = self.named(&["leg"], Some(left));
            }
            // « Shoulder », « Elbow », « Wrist » : l'épaule est alors le haut du bras.
            if found[arm].is_none() {
                found[arm] = found[clavicle].take();
            }
            if found[thigh] == found[shin] || found[arm] == found[clavicle] {
                return None;
            }
            for needed in [thigh, shin, foot, arm, forearm, hand] {
                found[needed]?;
            }
            found[twist] = self.joints[found[hand]?]
                .parent
                .map(usize::from)
                .filter(|&j| {
                    Some(j) != found[forearm] && self.up(j).any(|x| Some(x) == found[forearm])
                });
        }
        let both = |one: usize| Some((found[part(one, true)]?, found[part(one, false)]?));
        let (thighs, arms) = (both(THIGH)?, both(ARM)?);
        let legs = self.meet(thighs.0, thighs.1);
        let top = self.meet(arms.0, arms.1);
        let named = |keys: &[&str]| self.named(keys, None);
        let hips = (legs.zip(top))
            .and_then(|(a, b)| self.meet(a, b))
            .or_else(|| named(&["hips", "pelvis", "hip"]));
        let chest = top
            .filter(|&j| Some(j) != hips)
            .or_else(|| named(&["chest", "upperchest", "ribcage", "torso"]));
        found[HIPS] = hips;
        found[CHEST] = chest;
        if let (Some(hips), Some(chest)) = (hips, chest) {
            // Le bas du dos : le premier os au-dessus du bassin, sur le chemin de la poitrine.
            let path: Vec<usize> = self.up(chest).take_while(|&j| j != hips).collect();
            found[SPINE] = path.last().copied().filter(|&j| j != chest);
        }
        found[HEAD] = named(&["head"]).or_else(|| self.top_of(chest?, arms));
        found[NECK] = named(&["neck", "necklower"]).or_else(|| {
            let (head, chest) = (found[HEAD]?, chest?);
            let path = self.up(head).take_while(|&j| j != chest);
            path.last().filter(|&j| j != head)
        });
        Some(found)
    }

    /// Le bout de ce qui monte de la poitrine sans aller dans un bras.
    fn top_of(&self, chest: usize, arms: (usize, usize)) -> Option<usize> {
        (0..self.joints.len())
            .filter(|&j| {
                j != chest && self.height(j) > self.height(arms.0).max(self.height(arms.1))
            })
            .filter(|&j| {
                let mut up = self.up(j);
                self.labels[j].1.is_none() && up.any(|x| x == chest)
            })
            .max_by(|&a, &b| self.height(a).total_cmp(&self.height(b)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rig::{Place, Rig};

    /// Un corps simple, les bras écartés de `arms` degrés, qui regarde vers `yaw` : nom, parent, place.
    fn body(
        names: &dyn Fn(&str, Option<bool>) -> String,
        arms: f32,
        yaw: f32,
    ) -> (Vec<String>, Rig) {
        let mut list: Vec<(String, Option<usize>, Vec3)> = Vec::new();
        let mut add = |name: String, parent, at| {
            list.push((name, parent, at));
            list.len() - 1
        };
        let y = Vec3::Y;
        let root = add("Armature".into(), None, Vec3::ZERO);
        let hips = add(names("hips", None), Some(root), y * 0.95);
        let spine = add(names("spine", None), Some(hips), y * 1.05);
        let chest = add(names("chest", None), Some(spine), y * 1.25);
        let neck = add(names("neck", None), Some(chest), y * 1.5);
        add(names("head", None), Some(neck), y * 1.6);
        for left in [true, false] {
            let x = if left { Vec3::X } else { Vec3::NEG_X };
            let mut n = |part: &str, parent, at| add(names(part, Some(left)), Some(parent), at);
            let thigh = n("thigh", hips, y * 0.92 + x * 0.1);
            let shin = n("shin", thigh, y * 0.5 + x * 0.1);
            n("foot", shin, y * 0.08 + x * 0.1);
            let clavicle = n("clavicle", chest, y * 1.42 + x * 0.04);
            let way = Quat::from_rotation_z(arms.to_radians() * x.x) * Vec3::NEG_Y;
            let shoulder = y * 1.42 + x * 0.18;
            let arm = n("arm", clavicle, shoulder);
            let forearm = n("forearm", arm, shoulder + way * 0.28);
            let hand = n("hand", forearm, shoulder + way * 0.53);
            // La paume vers le bas, l'index devant.
            for (finger, z) in [("index", 0.03), ("pinky", -0.03)] {
                n(finger, hand, shoulder + way * 0.61 + Vec3::Z * z);
            }
        }
        let turn = Quat::from_rotation_y(yaw.to_radians());
        let joints = (list.iter())
            .map(|(_, parent, at)| Joint {
                parent: parent.map(|p| p as u16),
                rest: Place {
                    translation: turn * (*at - parent.map_or(Vec3::ZERO, |p| list[p].2)),
                    ..Place::default()
                },
            })
            .collect();
        let rig = Rig {
            joints,
            ..Rig::default()
        };
        (list.into_iter().map(|(n, ..)| n).collect(), rig)
    }

    fn find(names: &[String], rig: &Rig) -> Option<Human> {
        Human::find(names, &rig.joints, &rig.worlds(&rig.rest()))
    }

    fn mixamo(part: &str, left: Option<bool>) -> String {
        let side = left.map_or("", |l| if l { "Left" } else { "Right" });
        let part = match part {
            "hips" => "Hips",
            "spine" => "Spine",
            "chest" => "Spine2",
            "neck" => "Neck",
            "head" => "Head",
            "thigh" => "UpLeg",
            "shin" => "Leg",
            "foot" => "Foot",
            "clavicle" => "Shoulder",
            "arm" => "Arm",
            "forearm" => "ForeArm",
            "hand" => "Hand",
            "index" => "HandIndex1",
            _ => "HandPinky1",
        };
        format!("mixamorig:{side}{part}")
    }

    fn rigify(part: &str, left: Option<bool>) -> String {
        let part = match part {
            "hips" => "spine",
            "spine" => "spine.001",
            "chest" => "spine.003",
            "neck" => "spine.004",
            "head" => "spine.006",
            "clavicle" => "shoulder",
            "arm" => "upper_arm",
            "index" => "f_index.01",
            "pinky" => "f_pinky.01",
            other => other,
        };
        format!(
            "DEF-{part}{}",
            left.map_or("", |l| if l { ".L" } else { ".R" })
        )
    }

    fn makehuman(part: &str, left: Option<bool>) -> String {
        let part = match part {
            "hips" => "root",
            "spine" => "spine05",
            "chest" => "spine02",
            "neck" => "neck01",
            "thigh" => "upperleg01",
            "shin" => "lowerleg01",
            "arm" => "upperarm01",
            "forearm" => "lowerarm01",
            "hand" => "wrist",
            "index" => "finger2-1",
            "pinky" => "finger5-1",
            other => other,
        };
        format!("{part}{}", left.map_or("", |l| if l { ".L" } else { ".R" }))
    }

    fn unreal(part: &str, left: Option<bool>) -> String {
        let part = match part {
            "hips" => "pelvis",
            "spine" => "spine_01",
            "chest" => "spine_03",
            "neck" => "neck_01",
            "shin" => "calf",
            "arm" => "upperarm",
            "forearm" => "lowerarm",
            "index" => "index_01",
            "pinky" => "pinky_01",
            other => other,
        };
        format!("{part}{}", left.map_or("", |l| if l { "_l" } else { "_r" }))
    }

    fn vroid(part: &str, left: Option<bool>) -> String {
        let side = left.map_or("C", |l| if l { "L" } else { "R" });
        let part = match part {
            "thigh" => "UpperLeg",
            "shin" => "LowerLeg",
            "clavicle" => "Shoulder",
            "arm" => "UpperArm",
            "forearm" => "LowerArm",
            "index" => "Index1",
            "pinky" => "Little1",
            other => other,
        };
        format!("J_Bip_{side}_{part}")
    }

    #[test]
    fn a_human_is_found_whatever_its_bones_are_called() {
        for (who, names) in [
            ("Mixamo", &mixamo as &dyn Fn(&str, Option<bool>) -> String),
            ("Rigify", &rigify),
            ("MakeHuman", &makehuman),
            ("Unreal", &unreal),
            ("VRoid", &vroid),
            ("un nom devant", &|part, left| {
                format!("Hero7:{}", mixamo(part, left).replace("mixamorig:", ""))
            }),
        ] {
            let (names, rig) = body(names, 90.0, 0.0);
            let human = find(&names, &rig).unwrap_or_else(|| panic!("{who}"));
            for (p, &found) in human.found.iter().enumerate() {
                let extra = p == part(TWIST, true) || p == part(TWIST, false);
                assert_eq!(found, !extra, "{who} : partie {p}");
            }
            // Chaque os suit la bonne partie : les doigts suivent la main.
            let finger = names.len() - 1;
            assert_eq!(
                usize::from(human.follows[finger]),
                part(HAND, false),
                "{who}"
            );
            assert!(human.pivots[HEAD].y > 1.55, "{who}");
        }
    }

    #[test]
    fn the_arms_come_down_and_the_palms_turn_to_the_body() {
        for spread in [90.0, 45.0] {
            let (names, rig) = body(&mixamo, spread, 0.0);
            let human = find(&names, &rig).unwrap();
            for left in [true, false] {
                let x = if left { 1.0 } else { -1.0 };
                let at = |p| human.pivots[part(p, left)];
                let arm = (at(FOREARM) - at(ARM)).normalize();
                assert!(arm.y < -0.98 && arm.x * x > 0.1, "{spread} : {arm}");
                // Le coude se plie vers l'avant, et le bras garde sa longueur.
                assert!(at(HAND).z > at(FOREARM).z + 0.02);
                assert!(((at(HAND) - at(FOREARM)).length() - 0.25).abs() < 1e-4);
                // L'index est devant : la paume regarde la cuisse.
                let finger = |name: &str| {
                    let name = mixamo(name, Some(left));
                    let j = names.iter().position(|n| *n == name).unwrap();
                    Vec3::from(human.standing[j].translation)
                };
                assert!(finger("index").z > finger("pinky").z + 0.04, "{spread}");
            }
            // Le reste ne bouge pas.
            assert!((human.pivots[HEAD] - Vec3::Y * 1.6).length() < 1e-5);
        }
        // Déjà le long du corps : on ne touche à rien.
        let (names, rig) = body(&mixamo, 10.0, 0.0);
        let human = find(&names, &rig).unwrap();
        for (a, b) in human.standing.iter().zip(rig.worlds(&rig.rest())) {
            assert!(a.abs_diff_eq(b, 1e-5));
        }
    }

    #[test]
    fn a_body_seen_from_behind_turns_to_us() {
        for yaw in [0.0, 90.0, 180.0, -90.0] {
            let (names, rig) = body(&unreal, 90.0, yaw);
            let human = find(&names, &rig).unwrap();
            assert!(human.pivots[THIGH].x > 0.09, "{yaw} : sa gauche est à +X");
            assert!(human.pivots[HAND].z > human.pivots[ARM].z, "{yaw}");
        }
    }

    #[test]
    fn what_is_not_a_standing_human_is_left_alone() {
        // Un chien : les épaules à la hauteur des hanches.
        let (names, mut rig) = body(&unreal, 90.0, 0.0);
        rig.joints[1].rest.rotation = Quat::from_rotation_x(std::f32::consts::FRAC_PI_2);
        assert_eq!(find(&names, &rig), None);
        // Des noms qui ne disent rien, ou une jambe en moins.
        let (mut names, rig) = body(&unreal, 90.0, 0.0);
        let shin = names.iter().position(|n| n == "calf_l").unwrap();
        names[shin] = "Bone.017".into();
        assert_eq!(find(&names, &rig), None);
        assert_eq!(find(&vec![String::new(); names.len()], &rig), None);
        assert_eq!(Human::find(&[], &[], &[]), None);
    }

    #[test]
    fn a_raised_knee_lifts_the_foot_and_nothing_else() {
        let (names, rig) = body(&rigify, 45.0, 0.0);
        let human = find(&names, &rig).unwrap();
        let mut turns = [Quat::IDENTITY; PARTS];
        turns[THIGH] = Quat::from_rotation_x(-1.2);
        turns[SHIN] = Quat::from_rotation_x(1.2);
        let moved = human.moved(&turns, Vec3::ZERO);
        let foot = |left| {
            let p = part(FOOT, left);
            moved[p].transform_point3(human.pivots[p])
        };
        assert!(foot(true).y > 0.3 && foot(true).z > 0.3, "{}", foot(true));
        assert!((foot(false) - human.pivots[part(FOOT, false)]).length() < 1e-5);
    }
}
