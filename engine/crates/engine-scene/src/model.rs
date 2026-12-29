//! Poser un modèle chargé (phase 14d) dans la scène : chaque morceau devient un objet.

use engine_core::camera::{Orbit, Ray};
pub use engine_core::frame::ModelPiece;
use glam::{Mat4, Quat, Vec3};

use crate::components::{Material, Shape, Transform};
use crate::demo::SHOWCASE_METER;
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

/// Ce que l'on regarde de près sur un personnage.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Near {
    Face,
    /// Le dos de sa main gauche (14q-3c).
    Hand,
    /// Le dessus de son pied gauche (14q-3c).
    Foot,
}

impl Near {
    pub fn parse(name: &str) -> Option<Self> {
        Some(match name {
            "face" => Self::Face,
            "hand" => Self::Hand,
            "foot" => Self::Foot,
            _ => return None,
        })
    }

    /// S'en approche, sur un personnage montré debout, au centre, à cette taille. Sans squelette reconnu, il n'a
    /// ni main ni pied : on regarde son visage.
    pub fn approach(self, shape: &AssetShape, size: f32, orbit: &mut Orbit) {
        self.follow(shape, size, orbit);
        // La hauteur vue, pour une personne de cette taille ; de face et à peine de côté, sauf la main.
        let (seen, yaw, pitch) = match self {
            Self::Face => (0.33, 0.2, 0.04),
            Self::Hand => (0.16, 1.25, -0.22),
            Self::Foot => (0.2, 0.45, 0.75),
        };
        let half = (orbit.fov_y_degrees.to_radians() * 0.5).tan();
        orbit.distance = show_size(shape, size).y * seen / (2.0 * half);
        orbit.min_distance = orbit.min_distance.min(orbit.distance * 0.6);
        (orbit.yaw, orbit.pitch) = (yaw, pitch);
    }

    /// La garde au milieu de l'image quand il grandit ou rapetisse (14q-3b), sans tourner ni s'approcher.
    pub fn follow(self, shape: &AssetShape, size: f32, orbit: &mut Orbit) {
        let (min, max) = boxed(shape);
        let human = shape.rig.and_then(|r| r.rig.human.as_ref());
        orbit.target = match (self, human) {
            (Self::Hand, Some(h)) => fit_on_floor(min, max, size).transform_point3(h.hand()),
            (Self::Foot, Some(h)) => {
                let [heel, toes] = h.soles[0];
                fit_on_floor(min, max, size).transform_point3(heel.lerp(toes, 0.6))
            }
            _ => Vec3::new(0.0, show_size(shape, size).y * 0.925, 0.0),
        };
    }
}

/// Le milieu et la hauteur de ce qu'on voit quand on montre un personnage en entier. Le même cadre jusqu'à un mètre
/// quatre-vingt-dix : on voit que l'un est plus petit que l'autre. Un plus grand y tient aussi.
fn body_frame(height: f32) -> (f32, f32) {
    let top = (height + 0.07 * SHOWCASE_METER).max(1.9 * SHOWCASE_METER);
    let bottom = -0.1 * SHOWCASE_METER;
    ((top + bottom) * 0.5, top - bottom)
}

/// Montre un personnage de cette hauteur en entier (14q-3b), presque de face.
pub fn whole_body(height: f32, orbit: &mut Orbit) {
    let (middle, seen) = body_frame(height);
    orbit.target = Vec3::new(0.0, middle, 0.0);
    orbit.distance = seen / (2.0 * (orbit.fov_y_degrees.to_radians() * 0.5).tan());
    (orbit.yaw, orbit.pitch) = (0.35, 0.05);
}

/// Il vient de grandir ou de rapetisser : on le voit toujours en entier, sous le même angle et avec le même zoom.
pub fn follow_body(before: f32, after: f32, orbit: &mut Orbit) {
    let ((old, was), (new, seen)) = (body_frame(before), body_frame(after));
    orbit.target.y += new - old;
    orbit.distance *= seen / was;
}

/// La plus grande mesure du modèle tel qu'on le montre, dans son unité (des mètres pour un personnage).
pub fn natural_size(shape: &AssetShape) -> f32 {
    let (min, max) = boxed(shape);
    let long = (max - min).max_element();
    if long.is_finite() { long } else { 0.0 }
}

/// Une demi-droite de la scène, vue dans l'unité et les axes du fichier d'un modèle montré debout, au centre, à
/// cette taille : pour savoir quelle partie de son visage on touche (14q-3b). `None` : un modèle sans taille.
pub fn shown_ray(shape: &AssetShape, size: f32, ray: &Ray) -> Option<Ray> {
    let (min, max) = boxed(shape);
    let place = fit_on_floor(min, max, size);
    if place.determinant().abs() < 1e-12 {
        return None;
    }
    let back = place.inverse();
    let origin = back.transform_point3(ray.origin);
    let direction = back.transform_vector3(ray.direction).try_normalize()?;
    origin.is_finite().then_some(Ray { origin, direction })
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
            let ids = self.spawn_model(shape.pieces, fit_on_floor(shape.min, shape.max, size));
            // S'il sait bouger, sa place vient du même calcul que « Voir bouger » : il y revient au bit près.
            if let Some(still) = Rehearsal::of(shape, None) {
                self.move_model(&ids, shape, size, &still);
            }
            return ids;
        }
        let place = (Vec3::ZERO, Quat::IDENTITY, show_size(shape, size));
        let shown = pieces_of(shape, place, Some(&Life::Auto), &Pose::default(), 0, None);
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
    fn a_small_and_a_tall_person_both_fit_in_the_whole_body_view() {
        let mut orbit = Orbit::looking_at(Vec3::new(2.0, 1.6, 2.8), Vec3::Y, 45.0);
        let seen = |orbit: &Orbit| {
            let half = orbit.distance * (45.0_f32.to_radians() * 0.5).tan();
            (orbit.target.y - half, orbit.target.y + half)
        };
        // De l'adulte le plus petit au plus grand : du sol au-dessus de la tête.
        for metres in [1.42, 1.75, 2.07] {
            let height = metres * SHOWCASE_METER;
            whole_body(height, &mut orbit);
            let (low, high) = seen(&orbit);
            assert!(
                low < 0.0 && high > height + 0.05,
                "{metres} m : {low} à {high}"
            );
        }
        // Il rapetisse pendant qu'on le regarde de plus près, de côté : l'angle et le zoom restent.
        (orbit.yaw, orbit.distance) = (1.0, orbit.distance * 0.5);
        follow_body(2.07 * SHOWCASE_METER, 1.42 * SHOWCASE_METER, &mut orbit);
        let mut fresh = orbit;
        whole_body(1.42 * SHOWCASE_METER, &mut fresh);
        assert!((orbit.target - fresh.target).length() < 1e-4);
        assert!((orbit.distance * 2.0 - fresh.distance).abs() < 1e-4);
        assert_eq!(orbit.yaw, 1.0);
        // Et de tout près, sa tête reste au milieu ; sans squelette, il n'a ni main ni pied.
        let shape = AssetShape {
            pieces: &[],
            min: Vec3::ZERO,
            max: Vec3::new(0.5, 1.7, 0.3),
            rig: None,
            face: None,
        };
        for near in [Near::Face, Near::Hand, Near::Foot] {
            near.follow(&shape, 1.5, &mut orbit);
            let low = orbit.target.y;
            near.follow(&shape, 2.0, &mut orbit);
            assert!(orbit.target.y > low + 0.4 && orbit.yaw == 1.0);
        }
        assert_eq!(Near::parse("hand"), Some(Near::Hand));
        assert_eq!(Near::parse("genou"), None);
    }

    #[test]
    fn what_is_touched_on_the_screen_is_found_in_the_file() {
        let shape = AssetShape {
            pieces: &[],
            min: Vec3::new(9.0, 2.0, -1.0),
            max: Vec3::new(11.0, 6.0, 1.0),
            rig: None,
            face: None,
        };
        assert_eq!(natural_size(&shape), 4.0);
        // Montré deux fois plus petit : le haut du crâne est à deux mètres.
        let ray = Ray {
            origin: Vec3::new(0.0, 2.0, 5.0),
            direction: Vec3::NEG_Z,
        };
        let seen = shown_ray(&shape, 2.0, &ray).unwrap();
        assert!((seen.origin - Vec3::new(10.0, 6.0, 10.0)).length() < 1e-4);
        assert!((seen.direction - Vec3::NEG_Z).length() < 1e-5);
        // Sans taille, on ne désigne rien.
        assert!(shown_ray(&shape, 0.0, &ray).is_none());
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

    /// Un chien en formes simples (14p-4) revient exactement à sa place, au bit près.
    #[test]
    fn a_simple_animal_ends_its_trial_exactly_where_it_began() {
        use engine_core::frame::{Limb, LimbKind};
        let piece = |id: u32, limb: bool| ModelPiece {
            mesh: MeshId(id),
            material: MaterialData::default(),
            transform: Mat4::from_scale_rotation_translation(
                Vec3::new(0.13, 0.37, 0.11),
                Quat::from_rotation_x(0.3 * id as f32),
                Vec3::new(0.07 * id as f32, 0.31, 0.23),
            ),
            limb: limb.then_some(Limb {
                kind: LimbKind::Leg,
                side: 1.0,
                row: 0,
                pivot: Vec3::new(0.07, 0.41, 0.23),
                radius: 0.0,
                fold: None,
            }),
            bend: Default::default(),
            morph: false,
        };
        let pieces = [piece(1, false), piece(2, true), piece(3, true)];
        let shape = AssetShape {
            pieces: &pieces,
            min: Vec3::new(-0.21, 0.03, -0.47),
            max: Vec3::new(0.33, 0.71, 0.59),
            rig: None,
            face: None,
        };
        let mut scene = Scene::new();
        let ids = scene.show_model(&shape, 1.7);
        let look = |scene: &mut Scene| {
            let mut frame = FrameData::default();
            scene.frame(&mut frame);
            frame.items
        };
        let start = look(&mut scene);
        let mut moves = Rehearsal::of(&shape, None).unwrap();
        let mut moved = false;
        while moves.advance(&pieces) {
            scene.move_model(&ids, &shape, 1.7, &moves);
            moved |= look(&mut scene) != start;
        }
        assert!(moved);
        scene.move_model(&ids, &shape, 1.7, &moves);
        assert!(look(&mut scene) == start, "pas revenu à sa place");
    }
}
