//! Poser un modèle chargé (phase 14d) dans la scène : chaque morceau devient un objet.

pub use engine_core::frame::ModelPiece;
use glam::{Mat4, Vec3};

use crate::components::{Material, Shape, Transform};
use crate::pose::Rehearsal;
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

    /// Fait bouger un modèle posé par [`Scene::spawn_model`] (14p-4, « Voir bouger ») : `entities`,
    /// ce qu'elle a renvoyé ; `min` et `max`, la boîte du modèle.
    pub fn move_model(
        &mut self,
        entities: &[EntityId],
        pieces: &[ModelPiece],
        (min, max): (Vec3, Vec3),
        placement: Mat4,
        moves: &Rehearsal,
    ) {
        let size = placement.transform_vector3(max - min);
        let stance = moves.stance(pieces, size);
        let shown = (pieces.iter()).filter_map(|p| {
            let rest = piece_place(placement * p.transform)?;
            Some(match &stance {
                Some(s) => piece_place(s.piece(p, min, max)).unwrap_or(rest),
                None => rest,
            })
        });
        for (entity, transform) in entities.iter().zip(shown) {
            self.set_transform(*entity, transform);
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
