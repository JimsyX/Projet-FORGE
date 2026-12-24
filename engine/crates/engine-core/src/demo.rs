//! La scène de démonstration du Laboratoire moteur : un cube qui tourne sous une lumière.

use crate::camera::{Camera, Projection};
use glam::{Mat4, Quat, Vec3};

pub const FIELD_OF_VIEW_DEGREES: f32 = 45.0;
pub const NEAR: f32 = 0.1;
pub const FAR: f32 = 100.0;
/// Position de la caméra, qui regarde le centre de la scène.
pub const EYE: Vec3 = Vec3::new(0.0, 1.6, 4.0);
/// Direction d'où vient la lumière (normalisée par le shader).
pub const LIGHT_DIRECTION: Vec3 = Vec3::new(0.4, 1.0, 0.6);

/// Rotation du cube après `seconds` secondes de jeu.
pub fn cube_model(seconds: f32) -> Mat4 {
    let t = if seconds.is_finite() { seconds } else { 0.0 };
    Mat4::from_quat(Quat::from_rotation_y(t * 0.9) * Quat::from_rotation_x(t * 0.4))
}

/// La caméra de la scène d'essai : elle regarde le centre depuis [`EYE`].
pub fn camera() -> Camera {
    Camera::new(
        EYE,
        Vec3::ZERO,
        Projection::Perspective {
            fov_y_degrees: FIELD_OF_VIEW_DEGREES,
            keep_aspect: 0.0,
            near: NEAR,
            far: FAR,
        },
    )
}

/// Caméra et perspective. WebGPU et wgpu attendent une profondeur de 0 à 1 et l'axe Y vers le
/// haut : c'est la convention « directx » de glam.
pub fn view_projection(aspect: f32) -> Mat4 {
    camera().view_projection(aspect)
}

#[cfg(test)]
mod tests {
    use super::*;
    use glam::Vec4;

    fn corners() -> impl Iterator<Item = Vec3> {
        (0..8).map(|i| {
            Vec3::new(
                if i & 1 == 0 { -1.0 } else { 1.0 },
                if i & 2 == 0 { -1.0 } else { 1.0 },
                if i & 4 == 0 { -1.0 } else { 1.0 },
            ) * 0.5
        })
    }

    #[test]
    fn the_cube_is_always_fully_visible() {
        for aspect in [0.5, 1.0, 16.0 / 9.0] {
            for step in 0..20 {
                let mvp = view_projection(aspect) * cube_model(step as f32 * 0.37);
                for c in corners() {
                    let clip = mvp * Vec4::new(c.x, c.y, c.z, 1.0);
                    let ndc = clip.truncate() / clip.w;
                    assert!(
                        ndc.x.abs() <= 1.0 && ndc.y.abs() <= 1.0,
                        "hors champ : {ndc:?}"
                    );
                    assert!((0.0..=1.0).contains(&ndc.z), "profondeur : {}", ndc.z);
                }
            }
        }
    }

    #[test]
    fn rotation_keeps_the_cube_size() {
        let m = cube_model(12.3);
        let v = m.transform_vector3(Vec3::X);
        assert!((v.length() - 1.0).abs() < 1e-5);
        assert_eq!(cube_model(f32::NAN), Mat4::IDENTITY);
    }

    #[test]
    fn bad_aspect_ratios_fall_back_to_square() {
        assert_eq!(view_projection(0.0), view_projection(1.0));
        assert_eq!(view_projection(f32::INFINITY), view_projection(1.0));
    }
}
