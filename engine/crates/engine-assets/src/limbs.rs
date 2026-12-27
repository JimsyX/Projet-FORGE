//! Ce qui bouge dans un modèle (14p-4) : quels morceaux sont des jambes, des ailes, des roues… et où
//! sont leurs articulations.
//!
//! > En clair : un fichier fait dans Forge dit ce que fait chaque morceau (`extras.forgeMove`). Les
//! > personnages plus anciens ne le disent pas, mais leurs morceaux ont un nom (« Jambe »,
//! > « Bras ») : on s'en sert, seulement si le modèle a un œil, sinon les pieds d'une table se
//! > mettraient à marcher. L'épaule, la hanche et le moyeu se trouvent d'après les formes.

use engine_core::frame::{Limb, LimbKind};
use engine_core::glam::Vec3;

use crate::model::{Bounds, Instance, MeshPart};

/// Au-delà, on n'anime rien : ce n'est plus un personnage.
const MAX_LIMB_PIECES: usize = 400;
/// L'articulation est un peu à l'intérieur du morceau, pas tout au bout.
const INSET: f32 = 0.85;
/// Deux morceaux à moins de cette part de la taille du modèle se touchent.
const TOUCH: f32 = 0.015;

/// Ce que le fichier dit d'un morceau.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub(crate) struct Label {
    /// Écrit dans le fichier : `Some(None)` veut dire « ne bouge pas ».
    told: Option<Option<LimbKind>>,
    /// Il est sous le genou, ou après le coude.
    lower: bool,
    /// Deviné d'après un nom de morceau de Forge.
    named: Option<LimbKind>,
    eye: bool,
}

impl Label {
    /// `extras` : le texte JSON rangé avec le morceau.
    pub(crate) fn of(name: Option<&str>, extras: Option<&str>) -> Self {
        let word = extras.and_then(word);
        let word = word.as_deref();
        Self {
            told: word.and_then(told),
            lower: matches!(word, Some("shin" | "forearm")),
            named: name.and_then(|n| match n {
                "Jambe" | "Chaussure" | "Pied" => Some(LimbKind::Leg),
                "Bras" | "Main" => Some(LimbKind::Arm),
                "Pan du voile" => Some(LimbKind::Veil),
                "Ombre" => Some(LimbKind::Shadow),
                _ => None,
            }),
            eye: name == Some("Œil"),
        }
    }
}

/// `{ "forgeMove": "leg" }`.
fn word(extras: &str) -> Option<String> {
    let json: gltf::json::Value = gltf::json::deserialize::from_str(extras).ok()?;
    json.get("forgeMove")?.as_str().map(str::to_owned)
}

/// Un mot inconnu (un Forge plus récent) est ignoré.
fn told(word: &str) -> Option<Option<LimbKind>> {
    Some(match word {
        "none" => None,
        "leg" | "shin" => Some(LimbKind::Leg),
        "arm" | "forearm" => Some(LimbKind::Arm),
        "wing" => Some(LimbKind::Wing),
        "tail" => Some(LimbKind::Tail),
        "wheel" => Some(LimbKind::Wheel),
        "veil" => Some(LimbKind::Veil),
        "shadow" => Some(LimbKind::Shadow),
        _ => return None,
    })
}

/// Un morceau qui bouge : sa boîte, et ses demi-axes (le bout de sa largeur, de sa hauteur, de sa
/// profondeur).
struct Piece {
    index: usize,
    kind: LimbKind,
    lower: bool,
    left: bool,
    center: Vec3,
    axes: [Vec3; 3],
    min: Vec3,
    max: Vec3,
    /// Le membre dont il fait partie.
    limb: usize,
}

impl Piece {
    fn new(index: usize, kind: LimbKind, middle: f32, part: &MeshPart, at: &Instance) -> Self {
        let (lo, hi) = part.positions.iter().fold(
            (Vec3::splat(f32::INFINITY), Vec3::splat(f32::NEG_INFINITY)),
            |(lo, hi), &v| (lo.min(v.into()), hi.max(v.into())),
        );
        let half = (hi - lo) * 0.5;
        let m = at.transform;
        let axes =
            [Vec3::X * half.x, Vec3::Y * half.y, Vec3::Z * half.z].map(|a| m.transform_vector3(a));
        let center = m.transform_point3((lo + hi) * 0.5);
        let reach = axes[0].abs() + axes[1].abs() + axes[2].abs();
        Self {
            index,
            kind,
            lower: false,
            left: center.x >= middle,
            center,
            axes,
            min: center - reach,
            max: center + reach,
            limb: 0,
        }
    }

    /// Les deux bouts de chaque axe, un peu à l'intérieur.
    fn ends(&self) -> impl Iterator<Item = Vec3> {
        let c = self.center;
        self.axes
            .into_iter()
            .flat_map(move |a| [c + a * INSET, c - a * INSET])
    }

    /// Les deux bouts de son axe le plus long.
    fn far_ends(&self) -> [Vec3; 2] {
        let long = (self.axes.iter()).fold(Vec3::ZERO, |a, &b| {
            if b.length_squared() > a.length_squared() * 1.0001 {
                b
            } else {
                a
            }
        });
        [self.center + long * INSET, self.center - long * INSET]
    }

    fn touches(&self, other: &Self, gap: f32) -> bool {
        self.min.cmple(other.max + gap).all() && other.min.cmple(self.max + gap).all()
    }
}

/// Le point qui a la plus petite note (le premier, à égalité).
fn best(points: impl Iterator<Item = Vec3>, score: impl Fn(Vec3) -> f32) -> Option<Vec3> {
    points
        .filter(|p| p.is_finite())
        .min_by(|a, b| score(*a).total_cmp(&score(*b)))
}

/// Pose les articulations des morceaux qui bougent.
pub(crate) fn find(
    labels: &[Label],
    parts: &[MeshPart],
    bounds: Bounds,
    instances: &mut [Instance],
) {
    let alive = labels.iter().any(|l| l.eye);
    // Le milieu d'une forme de Forge est à zéro, même si elle tient quelque chose d'un seul côté.
    let straddles = bounds.min.x < 0.0 && bounds.max.x > 0.0;
    let middle = if straddles {
        bounds.center().with_x(0.0)
    } else {
        bounds.center()
    };
    let mut pieces: Vec<Piece> = labels
        .iter()
        .enumerate()
        .filter_map(|(i, label)| {
            let kind = label.told.unwrap_or(label.named.filter(|_| alive))?;
            let at = instances.get(i)?;
            let piece = Piece::new(i, kind, middle.x, parts.get(at.part)?, at);
            let lower = label.lower;
            Some(Piece { lower, ..piece })
        })
        .collect();
    if pieces.len() > MAX_LIMB_PIECES {
        return;
    }

    // Les morceaux d'un même membre se touchent (la jambe et sa chaussure).
    let gap = TOUCH * bounds.size().max_element();
    let mut limbs = 0;
    for i in 0..pieces.len() {
        let alone = matches!(pieces[i].kind, LimbKind::Veil | LimbKind::Shadow);
        pieces[i].limb = limbs;
        limbs += 1;
        for j in 0..i {
            let (a, b) = (&pieces[i], &pieces[j]);
            if !alone
                && a.limb != b.limb
                && a.kind == b.kind
                && (a.left == b.left || a.kind == LimbKind::Tail)
                && a.touches(b, gap)
            {
                let (from, to) = (a.limb.max(b.limb), a.limb.min(b.limb));
                for p in &mut pieces {
                    if p.limb == from {
                        p.limb = to;
                    }
                }
            }
        }
    }

    let mut found: Vec<(usize, Limb)> = Vec::new();
    for id in 0..limbs {
        let mut limb: Vec<&Piece> = pieces.iter().filter(|p| p.limb == id).collect();
        // Le mollet se plie au genou ; une jambe qui n'a que lui tourne d'un bloc, à la hanche.
        let lower: Vec<&Piece> = limb.iter().copied().filter(|p| p.lower).collect();
        if lower.len() < limb.len() {
            limb.retain(|p| !p.lower);
        }
        let Some(first) = limb.first() else { continue };
        let Some(pivot) = joint(first.kind, &limb, middle) else {
            continue;
        };
        let fold = best(lower.iter().flat_map(|p| p.far_ends()), |e| {
            e.distance(pivot)
        });
        let fold = fold.filter(|_| !first.lower);
        let radius = if first.kind == LimbKind::Wheel {
            (limb.iter()).fold(0.0f32, |r, p| r.max((p.max.y - p.min.y) * 0.5))
        } else {
            0.0
        };
        let side = if first.left { 1.0 } else { -1.0 };
        found.push((
            id,
            Limb {
                kind: first.kind,
                side,
                row: 0,
                pivot,
                radius,
                fold,
            },
        ));
    }
    // Les rangs, de l'avant vers l'arrière : les pattes d'un même côté alternent.
    found.sort_by(|(_, a), (_, b)| b.pivot.z.total_cmp(&a.pivot.z));
    for i in 0..found.len() {
        let same = |l: &Limb| l.kind == found[i].1.kind && l.side == found[i].1.side;
        let row = found[..i].iter().filter(|(_, l)| same(l)).count();
        found[i].1.row = row.min(usize::from(u8::MAX)) as u8;
    }
    for (id, limb) in found {
        for p in pieces.iter().filter(|p| p.limb == id) {
            let fold = limb.fold.filter(|_| p.lower);
            instances[p.index].limb = Some(Limb { fold, ..limb });
        }
    }
}

/// Où ce membre tourne.
fn joint(kind: LimbKind, limb: &[&Piece], middle: Vec3) -> Option<Vec3> {
    let min = limb.iter().fold(Vec3::INFINITY, |m, p| m.min(p.min));
    let max = limb.iter().fold(Vec3::NEG_INFINITY, |m, p| m.max(p.max));
    let size = max - min;
    let from_middle = |p: Vec3| (p.x - middle.x).hypot(p.z - middle.z);
    match kind {
        LimbKind::Leg => {
            // Le haut du morceau le plus haut.
            let top = limb
                .iter()
                .max_by(|a, b| a.max.y.total_cmp(&b.max.y))
                .and_then(|p| best(p.ends(), |e| -e.y))?;
            // Un pied tout plat : la hanche est au-dessus de lui, dans le corps.
            let flat = size.y < 0.7 * size.x.max(size.z);
            Some(if flat {
                Vec3::new(top.x, max.y + 1.1 * size.y, (min.z + max.z) * 0.5)
            } else {
                top
            })
        }
        // Le bout le plus proche du corps, et le plus haut.
        LimbKind::Arm => best(limb.iter().flat_map(|p| p.far_ends()), |e| {
            from_middle(e) - 0.5 * (e.y - middle.y)
        }),
        LimbKind::Wing => best(limb.iter().flat_map(|p| p.ends()), |e| {
            (e.x - middle.x).abs() - 0.5 * (e.y - middle.y)
        }),
        // Le bout de devant, et le plus bas.
        LimbKind::Tail => best(limb.iter().flat_map(|p| p.far_ends()), |e| {
            0.5 * (e.y - middle.y) - e.z
        }),
        // Le milieu du plus grand morceau (le pneu).
        LimbKind::Wheel => limb
            .iter()
            .max_by(|a, b| (a.max.y - a.min.y).total_cmp(&(b.max.y - b.min.y)))
            .map(|p| p.center),
        LimbKind::Veil | LimbKind::Shadow => Some((min + max) * 0.5),
    }
    .filter(|p| p.is_finite())
}

#[cfg(test)]
mod tests {
    use super::*;
    use engine_core::glam::{Mat4, Quat};

    /// Un cube d'un mètre, centré.
    fn cube() -> MeshPart {
        MeshPart {
            positions: vec![[-0.5; 3], [0.5; 3]],
            ..Default::default()
        }
    }

    fn at(p: [f32; 3], size: [f32; 3], turn: Quat) -> Instance {
        Instance {
            part: 0,
            transform: Mat4::from_scale_rotation_translation(size.into(), turn, p.into()),
            limb: None,
            bend: Default::default(),
        }
    }

    /// Cherche ce qui bouge parmi ces morceaux : `(nom, extras, place)`.
    fn limbs(pieces: &[(&str, Option<&str>, Instance)]) -> Vec<Option<Limb>> {
        let labels: Vec<Label> = (pieces.iter())
            .map(|(name, extras, _)| Label::of(Some(name), *extras))
            .collect();
        let mut instances: Vec<Instance> = pieces.iter().map(|p| p.2).collect();
        let (min, max) =
            instances
                .iter()
                .fold((Vec3::INFINITY, Vec3::NEG_INFINITY), |(lo, hi), i| {
                    let p = Piece::new(0, LimbKind::Leg, 0.0, &cube(), i);
                    (lo.min(p.min), hi.max(p.max))
                });
        find(&labels, &[cube()], Bounds { min, max }, &mut instances);
        instances.iter().map(|i| i.limb).collect()
    }

    /// Le héros de Forge, en mètres (120 cm), sans son chapeau.
    fn hero() -> Vec<(&'static str, Option<&'static str>, Instance)> {
        let q = Quat::IDENTITY;
        let mut all = vec![("Corps", None, at([0.0, 0.45, 0.0], [0.44, 0.5, 0.36], q))];
        for s in [1.0, -1.0] {
            let arm = Quat::from_rotation_x(-15f32.to_radians())
                * Quat::from_rotation_z(s * 20f32.to_radians());
            all.extend([
                (
                    "Chaussure",
                    None,
                    at([s * 0.12, 0.06, 0.03], [0.18, 0.12, 0.27], q),
                ),
                (
                    "Jambe",
                    None,
                    at([s * 0.11, 0.18, 0.0], [0.13, 0.2, 0.13], q),
                ),
                (
                    "Bras",
                    None,
                    at([s * 0.25, 0.46, 0.03], [0.13, 0.3, 0.14], arm),
                ),
                (
                    "Main",
                    None,
                    at([s * 0.3, 0.33, 0.07], [0.11, 0.11, 0.11], q),
                ),
                (
                    "Œil",
                    None,
                    at([s * 0.09, 0.86, 0.21], [0.06, 0.1, 0.05], q),
                ),
            ]);
        }
        all
    }

    #[test]
    fn a_hero_made_before_has_hips_and_shoulders() {
        let found = limbs(&hero());
        let kind = |i: usize| found[i].map(|l| l.kind);
        assert_eq!(kind(0), None);
        assert_eq!(
            (kind(1), kind(2)),
            (Some(LimbKind::Leg), Some(LimbKind::Leg))
        );
        assert_eq!(
            (kind(3), kind(4)),
            (Some(LimbKind::Arm), Some(LimbKind::Arm))
        );
        assert_eq!(kind(5), None);
        // La chaussure tourne avec la jambe, autour de la hanche ; la main avec le bras.
        assert_eq!(found[1], found[2]);
        assert_eq!(found[3], found[4]);
        let hip = found[1].unwrap();
        assert!(
            (hip.pivot - Vec3::new(0.11, 0.265, 0.0)).length() < 0.01,
            "{hip:?}"
        );
        let shoulder = found[3].unwrap();
        assert!(
            shoulder.pivot.y > 0.55 && shoulder.pivot.x < 0.22,
            "{shoulder:?}"
        );
        // L'autre côté est son reflet.
        let other = found[6].unwrap();
        assert_eq!((hip.side, other.side), (1.0, -1.0));
        assert_eq!((hip.row, other.row), (0, 0));
        assert!((hip.pivot.x + other.pivot.x).abs() < 1e-6);
    }

    #[test]
    fn a_new_hero_has_knees_and_elbows() {
        let q = Quat::IDENTITY;
        let (thigh, shin) = (r#"{"forgeMove":"leg"}"#, r#"{"forgeMove":"shin"}"#);
        let forearm = r#"{"forgeMove":"forearm"}"#;
        let found = limbs(&[
            ("Œil", None, at([0.09, 0.86, 0.21], [0.06, 0.1, 0.05], q)),
            (
                "Cuisse",
                Some(thigh),
                at([0.11, 0.23, 0.0], [0.13, 0.14, 0.13], q),
            ),
            (
                "Mollet",
                Some(shin),
                at([0.11, 0.13, 0.0], [0.1, 0.14, 0.1], q),
            ),
            (
                "Chaussure",
                Some(shin),
                at([0.12, 0.06, 0.03], [0.18, 0.12, 0.27], q),
            ),
            ("Bras", None, at([-0.22, 0.53, 0.0], [0.13, 0.2, 0.13], q)),
            (
                "Avant-bras",
                Some(forearm),
                at([-0.22, 0.38, 0.0], [0.11, 0.2, 0.11], q),
            ),
            // Un mollet tout seul : sa jambe tourne d'un bloc.
            (
                "Mollet",
                Some(shin),
                at([-0.11, 0.13, 0.0], [0.1, 0.14, 0.1], q),
            ),
        ]);
        let hip = found[1].unwrap();
        assert_eq!(hip.fold, None);
        assert!((hip.pivot.y - 0.2895).abs() < 1e-4, "{hip:?}");
        let knee = found[2].unwrap();
        assert_eq!(found[3], found[2], "la chaussure suit le mollet");
        assert_eq!((knee.pivot, knee.side), (hip.pivot, 1.0));
        let at = knee.fold.unwrap();
        assert!((at - Vec3::new(0.11, 0.1895, 0.0)).length() < 1e-4, "{at}");
        let (arm, elbow) = (found[4].unwrap(), found[5].unwrap());
        assert_eq!((arm.kind, arm.fold), (LimbKind::Arm, None));
        assert_eq!(elbow.pivot, arm.pivot);
        assert!((elbow.fold.unwrap().y - 0.465).abs() < 1e-4, "{elbow:?}");
        assert_eq!(found[6].unwrap().fold, None);
    }

    #[test]
    fn a_table_does_not_walk() {
        let q = Quat::IDENTITY;
        let foot = |x, z| ("Pied", None, at([x, 0.35, z], [0.05, 0.7, 0.05], q));
        let table = [
            foot(0.5, 0.3),
            foot(-0.5, 0.3),
            foot(0.5, -0.3),
            foot(-0.5, -0.3),
        ];
        assert!(limbs(&table).iter().all(Option::is_none));
    }

    #[test]
    fn flat_feet_swing_from_inside_the_body() {
        let q = Quat::IDENTITY;
        let found = limbs(&[
            ("Corps", None, at([0.0, 0.33, 0.0], [0.6, 0.54, 0.54], q)),
            ("Œil", None, at([0.16, 0.39, 0.23], [0.1, 0.1, 0.1], q)),
            ("Pied", None, at([0.13, 0.055, 0.04], [0.19, 0.11, 0.27], q)),
            (
                "Pied",
                None,
                at([-0.13, 0.055, 0.04], [0.19, 0.11, 0.27], q),
            ),
        ]);
        let hip = found[2].unwrap();
        assert!(hip.pivot.y > 0.2 && hip.pivot.y < 0.3, "{hip:?}");
        assert_eq!(found[3].unwrap().side, -1.0);
    }

    #[test]
    fn four_paws_two_wheels_wings_and_a_tail_are_told_by_the_file() {
        let q = Quat::IDENTITY;
        let paw = |x, z| {
            let place = at([x, 0.15, z], [0.08, 0.3, 0.08], q);
            ("Patte", Some(r#"{"forgeMove":"leg"}"#), place)
        };
        let wheel = Quat::from_rotation_z(90f32.to_radians());
        let found = limbs(&[
            paw(0.12, 0.3),
            paw(-0.12, 0.3),
            paw(0.12, -0.3),
            paw(-0.12, -0.3),
            (
                "Roue",
                Some(r#"{"forgeMove":"wheel"}"#),
                at([0.4, 0.2, 0.5], [0.4, 0.1, 0.4], wheel),
            ),
            (
                "Moyeu",
                Some(r#"{"forgeMove":"wheel"}"#),
                at([0.46, 0.2, 0.5], [0.1, 0.05, 0.1], wheel),
            ),
            (
                "Aile",
                Some(r#"{"forgeMove":"wing"}"#),
                at([0.35, 0.5, 0.0], [0.4, 0.03, 0.2], q),
            ),
            (
                "Queue",
                Some(r#"{"forgeMove":"tail"}"#),
                at([0.0, 0.4, -0.5], [0.05, 0.05, 0.3], q),
            ),
            (
                "Jambe",
                Some(r#"{"forgeMove":"none"}"#),
                at([0.1, 0.1, 0.0], [0.1; 3], q),
            ),
            (
                "Rien",
                Some(r#"{"forgeMove":"helice"}"#),
                at([0.1, 0.1, 0.0], [0.1; 3], q),
            ),
            (
                "Rien",
                Some(r#"{"autre":[1,2]}"#),
                at([0.1, 0.1, 0.0], [0.1; 3], q),
            ),
        ]);
        let row = |i: usize| found[i].unwrap().row;
        assert_eq!([row(0), row(1), row(2), row(3)], [0, 0, 1, 1]);
        let wheel = found[4].unwrap();
        assert_eq!(found[4], found[5]);
        assert!((wheel.radius - 0.2).abs() < 1e-4);
        assert!((wheel.pivot - Vec3::new(0.4, 0.2, 0.5)).length() < 1e-5);
        assert!((found[6].unwrap().pivot.x - 0.18).abs() < 1e-4);
        assert!(found[7].unwrap().pivot.z > -0.4);
        assert_eq!((found[8], found[9], found[10]), (None, None, None));
    }

    #[test]
    fn a_crowd_of_limbs_is_left_still() {
        let many = vec![
            (
                "Patte",
                Some(r#"{"forgeMove":"leg"}"#),
                at([0.0; 3], [1.0; 3], Quat::IDENTITY)
            );
            MAX_LIMB_PIECES + 1
        ];
        assert!(limbs(&many).iter().all(Option::is_none));
    }
}
