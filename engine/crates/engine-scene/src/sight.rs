//! D'où l'on regarde un jeu (14p-3) : de biais, de côté ou de dessus.
//!
//! > En clair : c'est toujours la même scène en 3D, vue d'un autre endroit. **De côté**, la caméra
//! > est en face, à peine plus haut : la droite de l'écran est l'axe X, le haut est la hauteur, et
//! > ce qui est loin derrière défile un peu moins vite. **De dessus**, elle est penchée : on voit le
//! > plan du terrain, et encore le devant des objets.

use engine_core::camera::Orbit;
use glam::Vec3;

use crate::demo::{EDITOR_EYE, EDITOR_FOV, EDITOR_TARGET};

/// La vue de côté se penche à peine : on devine le dessus des plateformes.
const SIDE_PITCH: f32 = 5.0;
/// Une ouverture plus étroite (en degrés) : les bords de l'image se déforment moins.
const SIDE_FOV: f32 = 30.0;
/// La vue de dessus garde un peu de face : on reconnaît les personnages.
const TOP_PITCH: f32 = 55.0;
/// L'écran de référence pour « ce qu'on voit autour » (largeur / hauteur).
const WIDE: f32 = 16.0 / 9.0;
/// Le plus et le moins large que l'on puisse demander, en mètres.
pub const MIN_WIDTH_M: f32 = 1.0;
pub const MAX_WIDTH_M: f32 = 60.0;

/// D'où l'on regarde.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Angle {
    /// De biais, comme dans l'éditeur (la vue des jeux d'avant 14p-3).
    #[default]
    Slant,
    /// De côté : un jeu de plateforme.
    Side,
    /// De dessus.
    Top,
}

impl Angle {
    pub fn id(self) -> &'static str {
        match self {
            Angle::Slant => "slant",
            Angle::Side => "side",
            Angle::Top => "top",
        }
    }

    pub fn parse(id: &str) -> Option<Self> {
        [Angle::Slant, Angle::Side, Angle::Top]
            .into_iter()
            .find(|a| a.id() == id)
    }

    /// Autour de quel côté, de combien au-dessus (en radians) et avec quelle ouverture (en degrés).
    fn setting(self) -> (f32, f32, f32) {
        match self {
            Angle::Slant => {
                let o = Orbit::looking_at(EDITOR_EYE, EDITOR_TARGET, EDITOR_FOV);
                (o.yaw, o.pitch, EDITOR_FOV)
            }
            Angle::Side => (0.0, SIDE_PITCH.to_radians(), SIDE_FOV),
            Angle::Top => (0.0, TOP_PITCH.to_radians(), EDITOR_FOV),
        }
    }

    /// Met la caméra à cet angle. Elle vise le même point et montre la même largeur : si l'ouverture
    /// change, elle recule ou s'approche d'autant.
    pub fn apply(self, orbit: &mut Orbit) {
        let width = shown_width(orbit);
        (orbit.yaw, orbit.pitch, orbit.fov_y_degrees) = self.setting();
        let before = orbit.distance;
        orbit.distance = distance_for(orbit, width);
        // Les limites du zoom suivent.
        let scale = orbit.distance / before;
        orbit.min_distance *= scale;
        orbit.max_distance *= scale;
    }

    /// Fait glisser la vue de `right` et `up` mètres sur l'écran, sans la tourner : de côté, dans le plan
    /// du jeu ; sinon, le long du sol.
    pub fn slide(self, orbit: &mut Orbit, right: f32, up: f32) {
        let (sin, cos) = orbit.yaw.sin_cos();
        let aside = Vec3::new(cos, 0.0, -sin) * right;
        let along = if self == Angle::Side {
            Vec3::Y * up
        } else {
            // Vu de biais, le sol paraît plus court : il faut avancer plus pour suivre le doigt.
            Vec3::new(-sin, 0.0, -cos) * (up / orbit.pitch.sin().abs().max(0.25))
        };
        orbit.target += aside + along;
    }
}

/// La moitié de l'écran, en mètres à la distance du point visé : hauteur seulement.
fn half_height(orbit: &Orbit) -> f32 {
    orbit.distance * (orbit.fov_y_degrees.to_radians() * 0.5).tan()
}

fn distance_for(orbit: &Orbit, width: f32) -> f32 {
    width / (2.0 * WIDE * (orbit.fov_y_degrees.to_radians() * 0.5).tan())
}

/// Combien de mètres de large on voit à la distance du point visé, sur un écran 16:9.
pub fn shown_width(orbit: &Orbit) -> f32 {
    2.0 * half_height(orbit) * WIDE
}

/// Met la caméra à la distance d'où l'on voit `width` mètres de large autour du point visé (sur un
/// écran 16:9). Le zoom va ensuite du quart au quadruple, comme dans l'éditeur.
pub fn show_width(orbit: &mut Orbit, width: f32) -> bool {
    if !(MIN_WIDTH_M..=MAX_WIDTH_M).contains(&width) {
        return false;
    }
    orbit.distance = distance_for(orbit, width);
    orbit.min_distance = orbit.distance * 0.25;
    orbit.max_distance = orbit.distance * 4.0;
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use engine_core::glam::Vec2;

    fn orbit() -> Orbit {
        Orbit::looking_at(EDITOR_EYE, EDITOR_TARGET, EDITOR_FOV)
    }

    #[test]
    fn each_angle_has_a_name_and_comes_back() {
        for a in [Angle::Slant, Angle::Side, Angle::Top] {
            assert_eq!(Angle::parse(a.id()), Some(a));
        }
        assert_eq!(Angle::parse("biais"), None);
        let before = orbit();
        let mut o = before;
        Angle::Side.apply(&mut o);
        Angle::Top.apply(&mut o);
        Angle::Slant.apply(&mut o);
        assert!((o.yaw - before.yaw).abs() < 1e-6 && (o.pitch - before.pitch).abs() < 1e-6);
        assert!((o.distance - before.distance).abs() < 1e-3);
        assert!((o.max_distance - before.max_distance).abs() < 1e-2);
    }

    #[test]
    fn from_the_side_right_is_x_and_up_is_height() {
        let mut o = orbit();
        Angle::Side.apply(&mut o);
        assert!(show_width(&mut o, 9.0));
        let cam = o.camera();
        let at = |p: Vec3| cam.project(o.target + p, WIDE).unwrap();
        assert!(at(Vec3::ZERO).length() < 1e-5);
        // 4,5 m à droite du point visé : le bord droit d'un écran 16:9.
        assert!((at(Vec3::X * 4.5).x - 1.0).abs() < 1e-3);
        assert!(at(Vec3::X * 4.5).y.abs() < 1e-3);
        assert!(at(Vec3::Y).y > 0.3 && at(Vec3::Y).x.abs() < 1e-5);
        // Ce qui est derrière se décale moins : la profondeur se voit.
        assert!(at(Vec3::new(2.0, 0.0, -6.0)).x < at(Vec3::X * 2.0).x * 0.8);
    }

    #[test]
    fn from_the_top_up_is_away_and_one_still_sees_the_front() {
        let mut o = orbit();
        Angle::Top.apply(&mut o);
        let cam = o.camera();
        let at = |p: Vec3| cam.project(o.target + p, WIDE).unwrap();
        assert!(at(Vec3::NEG_Z).y > 0.0 && at(Vec3::NEG_Z).x.abs() < 1e-5);
        assert!(at(Vec3::X).x > 0.0 && at(Vec3::X).y.abs() < 1e-3);
        assert!(at(Vec3::Y).y > 0.0, "le devant des objets se voit encore");
    }

    #[test]
    fn the_same_width_is_shown_from_every_angle() {
        let mut o = orbit();
        assert!(show_width(&mut o, 12.0));
        for a in [Angle::Side, Angle::Top, Angle::Slant] {
            a.apply(&mut o);
            assert!((shown_width(&o) - 12.0).abs() < 1e-3, "{a:?}");
        }
        for wrong in [0.0, -1.0, 1000.0, f32::NAN] {
            let before = o;
            assert!(!show_width(&mut o, wrong));
            assert_eq!(o, before);
        }
    }

    #[test]
    fn sliding_follows_the_finger() {
        for a in [Angle::Side, Angle::Top, Angle::Slant] {
            let mut o = orbit();
            a.apply(&mut o);
            o.target.y = 0.0;
            // Le point sous le doigt avant et après un petit glissement : le même, à peu près.
            let grabbed = o.target;
            a.slide(&mut o, 0.5, 0.25);
            let seen = o.camera().project(grabbed, WIDE).unwrap();
            let half = half_height(&o);
            let expected = Vec2::new(-0.5 / (half * WIDE), -0.25 / half);
            assert!(
                (seen - expected).length() < 0.02,
                "{a:?} : {seen} / {expected}"
            );
        }
    }
}
