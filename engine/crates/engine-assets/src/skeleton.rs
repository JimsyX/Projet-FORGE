//! Le squelette d'un modèle glTF (14q) : les os qui entraînent la peau, et les mouvements du fichier.
//!
//! Un squelette illisible n'empêche jamais de charger le modèle : il reste immobile, comme avant, et on
//! dit pourquoi ([`ModelData::stiff`](crate::ModelData::stiff)).

use std::collections::HashMap;

use engine_core::frame::Bend;
use engine_core::glam::{Affine3A, Mat4, Quat, Vec3};
use engine_core::human::{FOOT, HEAD, Human, part};
use engine_core::rig::{
    Between, Bone, BoneRows, Channel, Clip, Grip, Joint, MAX_BONES, Place, Rig, Role, Track,
    from_rows, words,
};
use gltf::accessor::{DataType, Dimensions};
use gltf::animation::{Interpolation, Property};
use gltf::json::validation::Checked;
use gltf::mesh::Semantic;

use crate::model::{
    Bounds, Instance, MeshPart, elements, f32_at, grow, mesh_box, read_floats, u16_at,
};
use crate::{AssetError, Limits};

/// Au-delà, ce n'est plus un squelette.
const MAX_JOINTS: usize = 4096;
/// Les mouvements suivants sont ignorés.
const MAX_CLIPS: usize = 256;

/// Ce qui tient un sommet dans le fichier : des articulations de la peau, et avec quelle force.
pub(crate) type Hold = Vec<(u16, f32)>;

/// Lit ce qui tient chaque sommet d'une forme. `None` : rien, c'est une forme rigide.
pub(crate) fn holds(
    prim: &gltf::Primitive,
    buffers: &[Vec<u8>],
    count: usize,
) -> Result<Option<Vec<Hold>>, AssetError> {
    let mut out: Vec<Hold> = Vec::new();
    for set in 0..2 {
        let (Some(joints), Some(weights)) = (
            prim.get(&Semantic::Joints(set)),
            prim.get(&Semantic::Weights(set)),
        ) else {
            break;
        };
        let joints = elements(
            &joints,
            buffers,
            Dimensions::Vec4,
            &[DataType::U8, DataType::U16],
        )?;
        let weights = read_floats(&weights, buffers, Dimensions::Vec4)?;
        if joints.count != count || weights.len() != count {
            return Err(AssetError::corrupt("autant d'os que de sommets attendus"));
        }
        out.resize(count, Hold::new());
        for (i, (hold, weight)) in out.iter_mut().zip(weights).enumerate() {
            let item = joints.item(i);
            for (k, &w) in weight.iter().enumerate() {
                let joint = match joints.component {
                    DataType::U8 => u16::from(item[k]),
                    _ => u16_at(item, k),
                };
                if w.is_finite() && w > 0.0 {
                    hold.push((joint, w));
                }
            }
        }
    }
    Ok((!out.is_empty()).then_some(out))
}

/// Les quatre plus forts, en deux fois quatre octets ; la somme des forces fait 255.
fn grip(mut holds: Vec<(u8, f32)>) -> Grip {
    holds.sort_by(|a, b| b.1.total_cmp(&a.1));
    holds.truncate(4);
    let total: f32 = holds.iter().map(|h| h.1).sum();
    let mut out: Grip = [[0; 4]; 2];
    if total <= 0.0 {
        return out;
    }
    let mut left = 255u8;
    for (k, (bone, w)) in holds.into_iter().enumerate().rev() {
        out[0][k] = bone;
        out[1][k] = if k == 0 {
            left
        } else {
            (w / total * 255.0).round() as u8
        };
        left -= out[1][k].min(left);
    }
    out
}

/// Ce qu'on a trouvé en lisant le modèle.
pub(crate) struct Found<'a> {
    pub gltf: &'a gltf::Gltf,
    pub buffers: &'a [Vec<u8>],
    pub limits: &'a Limits,
    /// Ce qui tient les sommets de chaque forme.
    pub holds: Vec<Option<Vec<Hold>>>,
    /// Le nœud de chaque objet placé.
    pub nodes: Vec<usize>,
}

/// Construit le squelette. `Ok(None)` : rien ne bouge dans ce fichier. Les formes reçoivent leurs prises,
/// et les objets placés, la façon dont ils suivent les os.
pub(crate) fn build(
    found: Found,
    parts: &mut Vec<MeshPart>,
    instances: &mut [Instance],
) -> Result<Option<(Rig, Bounds)>, AssetError> {
    let Found {
        gltf,
        buffers,
        limits,
        holds,
        nodes,
    } = found;
    // La bibliothèque glTF ne vérifie pas ce que visent les mouvements, et s'arrête net en le lisant.
    let lost = (gltf.document.as_json().animations.iter())
        .flat_map(|a| &a.channels)
        .any(|c| {
            c.target.node.value() >= gltf.nodes().len() || matches!(c.target.path, Checked::Invalid)
        });
    if lost {
        return Err(AssetError::corrupt("un mouvement vise un os inexistant"));
    }
    let all: Vec<gltf::Node> = gltf.nodes().collect();
    let skins: Vec<Option<gltf::Skin>> = (instances.iter().enumerate())
        .map(|(i, instance)| {
            let skin = all.get(*nodes.get(i)?)?.skin()?;
            holds.get(instance.part)?.as_ref().map(|_| skin)
        })
        .collect();
    if skins.iter().all(Option::is_none) && gltf.animations().next().is_none() {
        return Ok(None);
    }

    // L'arbre des nœuds : un seul parent chacun.
    let mut parents: Vec<Option<usize>> = vec![None; all.len()];
    for node in &all {
        for child in node.children() {
            if parents[child.index()].replace(node.index()).is_some() {
                return Err(AssetError::corrupt("un os part de deux autres"));
            }
        }
    }
    // Ceux qui bougent ou qui tiennent la peau, et ceux dont ils partent.
    let mut wanted = vec![false; all.len()];
    let used = skins.iter().flatten();
    let moved = (gltf.animations()).flat_map(|a| {
        a.channels()
            .filter(|c| c.target().property() != Property::MorphTargetWeights)
            .map(|c| c.target().node().index())
            .collect::<Vec<_>>()
    });
    for start in used
        .flat_map(|s| s.joints().map(|j| j.index()).collect::<Vec<_>>())
        .chain(moved)
    {
        let mut at = Some(start);
        while let Some(i) = at {
            if std::mem::replace(&mut wanted[i], true) {
                break;
            }
            at = parents[i];
        }
    }
    // Du corps vers les bouts : chaque articulation vient après celle d'où elle part.
    let mut slots: Vec<Option<u16>> = vec![None; all.len()];
    let mut joints = Vec::new();
    let mut names = Vec::new();
    let mut stack: Vec<usize> = (0..all.len())
        .rev()
        .filter(|&i| wanted[i] && parents[i].is_none())
        .collect();
    while let Some(i) = stack.pop() {
        if joints.len() >= MAX_JOINTS {
            return Err(AssetError::Unsupported(
                "squelette de plus de 4096 os".into(),
            ));
        }
        slots[i] = Some(joints.len() as u16);
        joints.push(Joint {
            parent: parents[i].and_then(|p| slots[p]),
            rest: rest(&all[i])?,
        });
        names.push(all[i].name().unwrap_or_default().to_string());
        let children: Vec<usize> = all[i].children().map(|c| c.index()).collect();
        stack.extend(children.into_iter().rev().filter(|&c| wanted[c]));
    }

    let mut rig = Rig {
        joints,
        ..Rig::default()
    };
    let worlds = rig.worlds(&rig.rest());
    if worlds.iter().any(|w| !w.is_finite()) {
        return Err(AssetError::corrupt("squelette démesuré"));
    }

    // Chaque objet : une peau que plusieurs os entraînent, ou un morceau rigide porté par un os.
    let mut palette = Palette::default();
    let mut ready: HashMap<(usize, usize), usize> = HashMap::new();
    let mut taken = vec![false; parts.len()];
    for (i, (instance, skin)) in instances.iter_mut().zip(&skins).enumerate() {
        if let Some(skin) = skin {
            let key = (instance.part, skin.index());
            let part = match ready.get(&key) {
                Some(&part) => part,
                None => {
                    let grips = palette.grips(skin, buffers, &slots, holds[key.0].as_deref())?;
                    // Une même forme sur deux squelettes : chacun a la sienne.
                    let part = if std::mem::replace(&mut taken[key.0], true) {
                        parts.push(parts[key.0].clone());
                        parts.len() - 1
                    } else {
                        key.0
                    };
                    parts[part].grips = grips;
                    ready.insert(key, part);
                    part
                }
            };
            instance.part = part;
            instance.bend = Bend::Skin;
            continue;
        }
        let up = std::iter::successors(nodes.get(i).copied(), |&n| parents[n]);
        if let Some(joint) = up.into_iter().find_map(|n| slots[n]) {
            let back = worlds[usize::from(joint)].inverse();
            if back.is_finite() {
                instance.bend = Bend::Carried(palette.bone(joint, back)?);
            }
        }
    }
    rig.bones = palette.bones;
    rig.human = Human::find(&names, &rig.joints, &worlds);
    if let Some(human) = &rig.human {
        rig.eyes = (0..)
            .zip(&names)
            .zip(&human.follows)
            .filter(|((_, name), part)| usize::from(**part) == HEAD && is_eye(name))
            .map(|((at, _), _)| at)
            .collect();
    }
    rig.clips = clips(gltf, buffers, limits, &slots, &rig)?;
    if rig.human.is_none() && rig.clips.is_empty() {
        // Rien ne le ferait bouger : autant le dessiner comme n'importe quel objet.
        for instance in instances {
            instance.bend = Bend::Stiff;
        }
        for part in parts {
            part.grips = Vec::new();
        }
        return Ok(None);
    }

    let bones: Vec<Affine3A> = (rig.palette(&rig.standing()).iter())
        .map(from_rows)
        .collect();
    let turn = (rig.human.as_ref()).map_or(Quat::IDENTITY, |h| h.turn);
    let bounds = standing_box(parts, instances, &bones, turn)
        .ok_or_else(|| AssetError::corrupt("squelette démesuré"))?;
    if let Some(human) = &mut rig.human {
        let follows: Vec<u8> = (rig.bones.iter())
            .map(|b| human.follows[usize::from(b.joint)])
            .collect();
        for left in [true, false] {
            let foot = part(FOOT, left) as u8;
            if let Some(sole) = sole(parts, &bones, |b| follows[usize::from(b)] == foot) {
                human.soles[usize::from(!left)] = sole;
            }
        }
    }
    Ok(Some((rig, bounds)))
}

/// Une articulation qui fait tourner un œil : ni une paupière, ni un sourcil, ni une aide d'animation.
fn is_eye(name: &str) -> bool {
    const OTHERS: [&str; 12] = [
        "lid", "lids", "eyelid", "brow", "eyebrow", "lash", "eyelash", "target", "ctrl", "ik",
        "end", "corner",
    ];
    let words = words(name);
    let has = |list: &[&str]| words.iter().any(|w| list.contains(&w.as_str()));
    has(&["eye", "eyeball", "oeil", "œil"]) && !has(&OTHERS)
}

fn rest(node: &gltf::Node) -> Result<Place, AssetError> {
    let (t, r, s) = node.transform().decomposed();
    let place = Place {
        translation: t.into(),
        rotation: Quat::from_array(r),
        scale: s.into(),
    };
    let long = place.rotation.length_squared();
    if !(place.translation.is_finite() && place.scale.is_finite() && long.is_finite() && long > 0.0)
    {
        return Err(AssetError::corrupt("placement d'un os invalide"));
    }
    Ok(Place {
        rotation: place.rotation.normalize(),
        ..place
    })
}

/// Les os qui servent vraiment, sans doublon.
#[derive(Default)]
struct Palette {
    bones: Vec<Bone>,
    slots: HashMap<(u16, [u32; 12]), u8>,
}

impl Palette {
    fn bone(&mut self, joint: u16, bind: Affine3A) -> Result<u8, AssetError> {
        let key = (joint, bind.to_cols_array().map(f32::to_bits));
        if let Some(&slot) = self.slots.get(&key) {
            return Ok(slot);
        }
        if self.bones.len() >= MAX_BONES {
            return Err(AssetError::Unsupported(format!(
                "plus de {MAX_BONES} os qui bougent"
            )));
        }
        let slot = self.bones.len() as u8;
        self.bones.push(Bone { joint, bind });
        self.slots.insert(key, slot);
        Ok(slot)
    }

    /// Ce qui tient chaque sommet d'une forme portée par cette peau.
    fn grips(
        &mut self,
        skin: &gltf::Skin,
        buffers: &[Vec<u8>],
        slots: &[Option<u16>],
        holds: Option<&[Hold]>,
    ) -> Result<Vec<Grip>, AssetError> {
        let joints: Vec<Option<u16>> = skin.joints().map(|j| slots[j.index()]).collect();
        let binds = match skin.inverse_bind_matrices() {
            Some(accessor) => {
                let e = elements(&accessor, buffers, Dimensions::Mat4, &[DataType::F32])?;
                (0..e.count)
                    .map(|i| {
                        let item = e.item(i);
                        let m = Mat4::from_cols_array(&std::array::from_fn(|k| f32_at(item, k)));
                        Affine3A::from_mat4(m)
                    })
                    .collect()
            }
            None => vec![Affine3A::IDENTITY; joints.len()],
        };
        if binds.len() < joints.len() || binds.iter().any(|b| !b.is_finite()) {
            return Err(AssetError::corrupt("place d'origine des os invalide"));
        }
        let mut known: HashMap<u16, u8> = HashMap::new();
        let mut out = Vec::with_capacity(holds.map_or(0, <[Hold]>::len));
        for hold in holds.unwrap_or_default() {
            let mut held: Vec<(u8, f32)> = Vec::with_capacity(hold.len());
            for &(at, w) in hold {
                let bone = match known.get(&at) {
                    Some(&bone) => bone,
                    None => {
                        let joint = joints.get(usize::from(at)).copied().flatten();
                        let joint = joint.ok_or_else(|| {
                            AssetError::corrupt("un sommet désigne un os inexistant")
                        })?;
                        let bone = self.bone(joint, binds[usize::from(at)])?;
                        known.insert(at, bone);
                        bone
                    }
                };
                match held.iter_mut().find(|h| h.0 == bone) {
                    Some(same) => same.1 += w,
                    None => held.push((bone, w)),
                }
            }
            out.push(grip(held));
        }
        Ok(out)
    }
}

/// Les mouvements du fichier.
fn clips(
    gltf: &gltf::Gltf,
    buffers: &[Vec<u8>],
    limits: &Limits,
    slots: &[Option<u16>],
    rig: &Rig,
) -> Result<Vec<Clip>, AssetError> {
    let worlds = rig.worlds(&rig.rest());
    let high = (worlds.iter()).fold((f32::MAX, f32::MIN), |(lo, hi), w| {
        (lo.min(w.translation.y), hi.max(w.translation.y))
    });
    let tall = (high.1 - high.0).max(0.0);
    let mut out: Vec<Clip> = Vec::new();
    let mut keys = 0u64;
    for (n, animation) in gltf.animations().take(MAX_CLIPS).enumerate() {
        let mut clip = Clip {
            name: clean(animation.name().unwrap_or_default(), n),
            role: Role::of(animation.name().unwrap_or_default()),
            seconds: 0.0,
            pace: 0.0,
            tracks: Vec::new(),
        };
        for channel in animation.channels() {
            let sampler = channel.sampler();
            let (kind, dimensions) = match channel.target().property() {
                Property::Translation => (Channel::Translation, Dimensions::Vec3),
                Property::Rotation => (Channel::Rotation, Dimensions::Vec4),
                Property::Scale => (Channel::Scale, Dimensions::Vec3),
                Property::MorphTargetWeights => continue,
            };
            let Some(joint) = slots[channel.target().node().index()] else {
                continue;
            };
            keys += sampler.output().count() as u64;
            if keys > limits.max_vertices {
                return Err(AssetError::Unsupported("mouvements trop longs".into()));
            }
            let times = read_floats(&sampler.input(), buffers, Dimensions::Scalar)?;
            let track = Track {
                joint,
                channel: kind,
                between: match sampler.interpolation() {
                    Interpolation::Linear => Between::Linear,
                    Interpolation::Step => Between::Step,
                    Interpolation::CubicSpline => Between::Cubic,
                },
                times: times.into_iter().map(|t| t[0]).collect(),
                values: read_floats(&sampler.output(), buffers, dimensions)?,
            };
            if !track.valid() {
                return Err(AssetError::corrupt("mouvement invalide"));
            }
            clip.seconds = clip.seconds.max(track.times.last().copied().unwrap_or(0.0));
            if !still(&track, &rig.joints[usize::from(joint)].rest) {
                clip.tracks.push(track);
            }
        }
        if clip.tracks.is_empty() {
            continue;
        }
        // Dans un saut, c'est le jeu qui le fait monter et redescendre.
        if clip.role == Some(Role::Air) {
            clip.tracks
                .retain(|t| t.channel != Channel::Translation || reach(t) < 0.1 * tall);
        }
        if matches!(clip.role, Some(Role::Walk | Role::Run)) {
            clip.stay_in_place(|joint| {
                let from = rig.joints[usize::from(joint)].parent;
                let scale = from.map_or(1.0, |p| {
                    worlds[usize::from(p)].matrix3.x_axis.length().max(1e-9)
                });
                0.2 * tall / scale
            });
            clip.pace = pace(rig, &clip, tall);
        }
        while out.iter().any(|c| c.name == clip.name) {
            clip.name.push('\'');
        }
        out.push(clip);
    }
    Ok(out)
}

/// Sur combien s'étend un déplacement.
fn reach(track: &Track) -> f32 {
    let (lo, hi) = (track.values.iter()).fold((f32::MAX, f32::MIN), |(lo, hi), v| {
        let far = Vec3::new(v[0], v[1], v[2]).length();
        (lo.min(far), hi.max(far))
    });
    hi - lo
}

/// À quelle allure avance ce personnage qui marche sur place : la vitesse d'un pied qui recule tant qu'il
/// touche le sol. 0 : aucun pied trouvé.
fn pace(rig: &Rig, clip: &Clip, tall: f32) -> f32 {
    const SHOTS: usize = 48;
    let turn = rig.human.as_ref().map_or(Quat::IDENTITY, |h| h.turn);
    let shots: Vec<Vec<Vec3>> = (0..SHOTS)
        .map(|n| {
            let mut places = rig.rest();
            clip.pose(clip.seconds * n as f32 / SHOTS as f32, &mut places);
            (rig.worlds(&places).iter())
                .map(|w| turn * Vec3::from(w.translation))
                .collect()
        })
        .collect();
    let path = |j: usize| shots.iter().map(move |s| s[j]);
    let low = |j: usize| path(j).fold(f32::MAX, |a, p| a.min(p.y));
    let feet: Vec<usize> = match &rig.human {
        Some(human) => [true, false]
            .iter()
            .filter_map(|&left| {
                let foot = part(FOOT, left) as u8;
                human.follows.iter().position(|f| *f == foot)
            })
            .collect(),
        None => {
            let floor = (0..rig.joints.len()).map(low).fold(f32::MAX, f32::min);
            (0..rig.joints.len())
                .filter(|&j| low(j) < floor + 0.08 * tall)
                .collect()
        }
    };
    let step = clip.seconds / SHOTS as f32;
    let mut speeds: Vec<f32> = Vec::new();
    for j in feet {
        let high = path(j).fold(f32::MIN, |a, p| a.max(p.y));
        let limit = low(j) + 0.15 * (high - low(j));
        for n in 0..SHOTS {
            let (before, after) = (shots[(n + SHOTS - 1) % SHOTS][j], shots[(n + 1) % SHOTS][j]);
            let back = (before.z - after.z) / (2.0 * step);
            if shots[n][j].y <= limit && back > 0.02 * tall {
                speeds.push(back);
            }
        }
    }
    speeds.sort_by(f32::total_cmp);
    speeds.get(speeds.len() / 2).copied().unwrap_or(0.0)
}

/// Le nom d'un mouvement, sans celui du squelette (« Armature|Walk ») ni signe invisible.
fn clean(name: &str, n: usize) -> String {
    let short = name.rsplit('|').find(|p| !p.trim().is_empty());
    let kept: String = (short.unwrap_or_default().chars())
        .filter(|c| !c.is_control())
        .take(60)
        .collect();
    let kept = kept.trim();
    if kept.is_empty() {
        format!("Mouvement {}", n + 1)
    } else {
        kept.to_string()
    }
}

/// Un mouvement qui laisse l'articulation à sa place de départ ne sert à rien.
fn still(track: &Track, rest: &Place) -> bool {
    let rest = match track.channel {
        Channel::Translation => rest.translation.extend(0.0).to_array(),
        Channel::Rotation => rest.rotation.to_array(),
        Channel::Scale => rest.scale.extend(0.0).to_array(),
    };
    let same =
        |v: &[f32; 4], sign: f32| v.iter().zip(rest).all(|(a, b)| (a - sign * b).abs() < 1e-6);
    let turned = track.channel == Channel::Rotation;
    track.between != Between::Cubic
        && (track.values.iter()).all(|v| same(v, 1.0) || (turned && same(v, -1.0)))
}

/// Où va ce point de la peau.
fn bent(at: Vec3, [bones, weights]: &Grip, palette: &[Affine3A]) -> Vec3 {
    (bones.iter().zip(weights))
        .filter(|(_, w)| **w > 0)
        .map(|(b, w)| palette[usize::from(*b)].transform_point3(at) * (f32::from(*w) / 255.0))
        .sum()
}

/// La boîte du modèle quand il se tient debout. `turn` : ce qui tourne le personnage vers nous ; ses os le
/// comptent déjà, pas ses morceaux rigides.
fn standing_box(
    parts: &[MeshPart],
    instances: &[Instance],
    palette: &[Affine3A],
    turn: Quat,
) -> Option<Bounds> {
    let mut all = (Vec3::INFINITY, Vec3::NEG_INFINITY);
    for instance in instances {
        let part = &parts[instance.part];
        match instance.bend {
            Bend::Skin => {
                for (p, grip) in part.positions.iter().zip(&part.grips) {
                    let p = bent((*p).into(), grip, palette);
                    all = (all.0.min(p), all.1.max(p));
                }
            }
            Bend::Stiff => {
                let place = Mat4::from_quat(turn) * instance.transform;
                grow(&mut all, mesh_box(part), place);
            }
            Bend::Carried(bone) => {
                let place = Mat4::from(palette[usize::from(bone)]) * instance.transform;
                grow(&mut all, mesh_box(part), place);
            }
        }
    }
    (all.0.is_finite() && all.1.is_finite()).then_some(Bounds {
        min: all.0,
        max: all.1,
    })
}

/// Le dessous d'un pied, debout : le bout du talon et celui des orteils.
fn sole(parts: &[MeshPart], palette: &[Affine3A], foot: impl Fn(u8) -> bool) -> Option<[Vec3; 2]> {
    let (mut lo, mut hi) = (Vec3::INFINITY, Vec3::NEG_INFINITY);
    for part in parts {
        for (p, grip) in part.positions.iter().zip(&part.grips) {
            if grip[1][0] > 127 && foot(grip[0][0]) {
                let p = bent((*p).into(), grip, palette);
                (lo, hi) = (lo.min(p), hi.max(p));
            }
        }
    }
    let x = (lo.x + hi.x) * 0.5;
    (lo.is_finite() && hi.is_finite()).then(|| [Vec3::new(x, lo.y, lo.z), Vec3::new(x, lo.y, hi.z)])
}

/// Où sont les os debout, pour la carte graphique.
pub(crate) fn standing_bones(rig: &Rig) -> Vec<BoneRows> {
    rig.palette(&rig.standing())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_rigid_piece_is_measured_where_it_is_drawn() {
        // Une cape rigide derrière un personnage qui nous tourne le dos dans son fichier.
        let part = MeshPart {
            positions: vec![[0.0, 1.0, 0.5], [0.2, 1.5, 0.7]],
            ..Default::default()
        };
        let cape = Instance {
            part: 0,
            transform: Mat4::IDENTITY,
            limb: None,
            bend: Bend::Stiff,
        };
        let half = Quat::from_rotation_y(std::f32::consts::PI);
        let bounds = standing_box(&[part], &[cape], &[], half).unwrap();
        assert!((bounds.min - Vec3::new(-0.2, 1.0, -0.7)).length() < 1e-5);
        assert!((bounds.max - Vec3::new(0.0, 1.5, -0.5)).length() < 1e-5);
    }
}
