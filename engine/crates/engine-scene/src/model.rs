//! Poser un modèle chargé (phase 14d) dans la scène : chaque morceau devient un objet.

use engine_core::camera::Orbit;
pub use engine_core::frame::ModelPiece;
use glam::{Mat4, Quat, Vec3};

use crate::components::{Material, Shape, Transform};
use crate::editor::{AssetShape, Life, pieces_of};
use crate::pose::{Pose, Rehearsal};
use crate::{EntityDesc, EntityId, Scene};

/// La matrice qui pose un modèle (sa boîte va de `min` à `max`) au centre, sur le sol (y = 0),
/// à la taille voulue : sa plus grande mesure devient `size`.
pub fn fit_on_floor(min: Vec3, max: Vec3, size: f32) -> Mat4 {
    let extent = (max - min).max_element();
    let scale = if extent.is_finite() && extent > 1e-6 {
        size / extent
    } else {
        1.0
    };
    let center = (min + max) * 0.5;
    let base = Vec3::new(center.x, min.y, center.z);
    Mat4::from_scale(Vec3::splat(scale)) * Mat4::from_translation(-base)
}

/// La place d'un morceau, si elle est valide.
pub(crate) fn piece_place(m: Mat4) -> Option<Transform> {
    let (scale, rotation, translation) = m.to_scale_rotation_translation();
    (scale.is_finite() && rotation.is_finite() && translation.is_finite()).then(|| Transform {
        translation,
        rotation: rotation.normalize(),
        scale,
    })
}

/// Un modèle montré seul, au centre, à la taille voulue (« Ressources », « Conception 3D »).
///
/// Un personnage à squelette (14q) s'y tient debout, les bras baissés, comme il sera dans un jeu.
pub fn show_size(shape: &AssetShape, size: f32) -> Vec3 {
    let (min, max) = boxed(shape);
    let extent = max - min;
    let long = extent.max_element();
    if long.is_finite() && long > 1e-6 {
        extent * (size / long)
    } else {
        extent
    }
}

/// S'approche du visage d'un personnage montré debout, au centre, à cette taille (14q-2) : de face, à peine de
/// côté, sa tête au milieu de l'image.
pub fn close_to_face(shape: &AssetShape, size: f32, orbit: &mut Orbit) {
    let height = show_size(shape, size).y;
    orbit.target = Vec3::new(0.0, height * 0.925, 0.0);
    // La hauteur vue : deux fois et demie celle de sa tête.
    let half = (orbit.fov_y_degrees.to_radians() * 0.5).tan();
    orbit.distance = height * 0.33 / (2.0 * half);
    orbit.min_distance = orbit.min_distance.min(orbit.distance * 0.6);
    (orbit.yaw, orbit.pitch) = (0.2, 0.04);
}

/// La boîte du modèle tel qu'on le montre : debout s'il a un squelette.
fn boxed(shape: &AssetShape) -> (Vec3, Vec3) {
    (shape.rig).map_or((shape.min, shape.max), |r| (r.min, r.max))
}

impl Scene {
    /// Ajoute les morceaux d'un modèle, tous déplacés par `placement`. Renvoie les objets créés
    /// (un morceau dont la place est invalide est ignoré).
    pub fn spawn_model(&mut self, pieces: &[ModelPiece], placement: Mat4) -> Vec<EntityId> {
        pieces
            .iter()
            .filter_map(|piece| {
                let transform = piece_place(placement * piece.transform)?;
                self.spawn(EntityDesc::shape(
                    Shape::Loaded(piece.mesh),
                    transform,
                    Material(piece.material),
                ))
            })
            .collect()
    }

    /// Montre un modèle au centre, posé sur le sol, sa plus grande mesure ramenée à `size`. Renvoie les
    /// objets créés.
    pub fn show_model(&mut self, shape: &AssetShape, size: f32) -> Vec<EntityId> {
        if shape.rig.is_none() {
            return self.spawn_model(shape.pieces, fit_on_floor(shape.min, shape.max, size));
        }
        let place = (Vec3::ZERO, Quat::IDENTITY, show_size(shape, size));
        let shown = pieces_of(shape, place, Some(&Life::Auto), &Pose::default(), 0);
        (shape.pieces.iter().zip(shown))
            .filter_map(|(piece, place)| {
                let place = place?;
                self.spawn(EntityDesc {
                    bones: place.bones,
                    face: place.face,
                    ..EntityDesc::shape(
                        Shape::Loaded(piece.mesh),
                        place.transform,
                        Material(piece.material),
                    )
                })
            })
            .collect()
    }

    /// Fait bouger un modèle montré par [`Scene::show_model`] (14p-4, « Voir bouger ») : `entities`, ce
    /// qu'elle a renvoyé.
    pub fn move_model(
        &mut self,
        entities: &[EntityId],
        shape: &AssetShape,
        size: f32,
        moves: &Rehearsal,
    ) {
        let shown = moves.pieces(shape, show_size(shape, size));
        for (entity, place) in entities.iter().zip(shown.into_iter().flatten()) {
            self.set_transform(*entity, place.transform);
            if let Some(bones) = place.bones {
                self.set_bones(*entity, bones);
            }
            self.set_face(*entity, place.face);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use engine_core::frame::{FrameData, MaterialData, MeshId, MeshKind};

    #[test]
    fn a_model_is_set_on_the_floor_at_the_wanted_size() {
        let m = fit_on_floor(Vec3::new(10.0, 2.0, -1.0), Vec3::new(14.0, 3.0, 1.0), 2.0);
        assert!((m.transform_point3(Vec3::new(12.0, 2.0, 0.0))).length() < 1e-5);
        assert!(
            (m.transform_point3(Vec3::new(14.0, 3.0, 1.0)) - Vec3::new(1.0, 0.5, 0.5)).length()
                < 1e-5
        );
        // Un modèle sans épaisseur ne fait pas d'erreur.
        assert!(fit_on_floor(Vec3::ONE, Vec3::ONE, 2.0).is_finite());
    }

    #[test]
    fn each_piece_becomes_an_object() {
        let mut scene = Scene::new();
        let piece = |id, x: f32| ModelPiece {
            mesh: MeshId(id),
            material: MaterialData::default(),
            transform: Mat4::from_translation(Vec3::new(x, 0.0, 0.0)),
            limb: None,
            bend: Default::default(),
            morph: false,
        };
        let bad = ModelPiece {
            transform: Mat4::from_cols_array(&[f32::NAN; 16]),
            ..piece(9, 0.0)
        };
        let ids = scene.spawn_model(
            &[piece(1, 1.0), piece(2, -1.0), bad],
            Mat4::from_scale(Vec3::splat(2.0)),
        );
        assert_eq!(ids.len(), 2);
        let mut frame = FrameData::default();
        scene.frame(&mut frame);
        let loaded: Vec<_> = frame
            .items
            .iter()
            .filter_map(|i| match i.mesh {
                MeshKind::Loaded(id) => Some((id.0, i.model.w_axis.x)),
                _ => None,
            })
            .collect();
        assert!(
            loaded.contains(&(1, 2.0)) && loaded.contains(&(2, -2.0)),
            "{loaded:?}"
        );
    }
}
