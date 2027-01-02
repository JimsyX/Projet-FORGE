//! Quel objet est sous le doigt ou la souris ? On lance un rayon depuis la caméra et on cherche
//! le premier objet touché. Le calcul se fait sur le processeur, sans relire la carte graphique :
//! il donne le même résultat en WebGPU et en WebGL2, sur tous les appareils.

use engine_core::camera::Ray;
use glam::{Mat4, Vec3};

use super::doc::{Object, ObjectId, ObjectKind, SceneDoc};

/// La distance (le long du rayon) à laquelle le rayon touche l'objet, ou `None`.
pub fn hit(object: &Object, ray: &Ray) -> Option<f32> {
    hit_placed(&object.kind, object.placement(), ray)
}

/// Comme [`hit`], pour une forme mise à cette place (`placement` : voir [`Object::placement`]).
/// Sert au mode jeu, où les objets bougent entre deux millimètres.
pub fn hit_placed(kind: &ObjectKind, placement: Mat4, ray: &Ray) -> Option<f32> {
    let inverse = placement.inverse();
    if !inverse.is_finite() {
        return None;
    }
    // Dans la boîte unité de l'objet, le rayon garde le même paramètre `t` (transformation
    // affine) : la direction n'est simplement plus de longueur 1.
    let o = inverse.transform_point3(ray.origin);
    let d = inverse.transform_vector3(ray.direction);
    match kind {
        ObjectKind::Sphere => sphere(o - Vec3::new(0.0, 0.5, 0.0), d, 0.5),
        ObjectKind::Cylinder => cylinder(o, d),
        ObjectKind::Cube | ObjectKind::Plane | ObjectKind::Asset { .. } => {
            slab(o, d, Vec3::new(-0.5, 0.0, -0.5), Vec3::new(0.5, 1.0, 0.5))
        }
        // De près comme de loin, le doigt vise la pente, pas le nez de chaque marche.
        ObjectKind::Ramp | ObjectKind::Stairs => ramp(o, d),
    }
}

/// Le premier objet touché par le rayon (le plus proche de l'œil).
pub fn pick(doc: &SceneDoc, ray: &Ray) -> Option<ObjectId> {
    doc.objects()
        .iter()
        .filter_map(|o| hit(o, ray).map(|t| (t, o.id)))
        .min_by(|a, b| a.0.total_cmp(&b.0))
        .map(|(_, id)| id)
}

/// Rayon contre une boîte alignée sur les axes (méthode des « tranches »).
fn slab(o: Vec3, d: Vec3, min: Vec3, max: Vec3) -> Option<f32> {
    let (near, far) = span(o, d, min, max)?;
    first(near, far)
}

/// Où le rayon entre dans la boîte, et où il en sort.
fn span(o: Vec3, d: Vec3, min: Vec3, max: Vec3) -> Option<(f32, f32)> {
    let mut near = f32::NEG_INFINITY;
    let mut far = f32::INFINITY;
    for axis in 0..3 {
        if d[axis].abs() < 1e-12 {
            if o[axis] < min[axis] || o[axis] > max[axis] {
                return None;
            }
            continue;
        }
        let a = (min[axis] - o[axis]) / d[axis];
        let b = (max[axis] - o[axis]) / d[axis];
        near = near.max(a.min(b));
        far = far.min(a.max(b));
    }
    Some((near, far))
}

/// Rayon contre la pente unité : la moitié de la boîte sous le plan qui va du bas de devant (z = 0,5) au
/// haut de derrière.
fn ramp(o: Vec3, d: Vec3) -> Option<f32> {
    let (near, far) = span(o, d, Vec3::new(-0.5, 0.0, -0.5), Vec3::new(0.5, 1.0, 0.5))?;
    // Au-dessus du plan quand y + z > 0,5.
    let (above, slope) = (o.y + o.z - 0.5, d.y + d.z);
    if slope.abs() < 1e-12 {
        return if above > 0.0 { None } else { first(near, far) };
    }
    let t = -above / slope;
    if slope > 0.0 {
        first(near, far.min(t))
    } else {
        first(near.max(t), far)
    }
}

/// Rayon contre une sphère centrée en l'origine (`o` est déjà relatif au centre).
fn sphere(o: Vec3, d: Vec3, r: f32) -> Option<f32> {
    let a = d.length_squared();
    let b = o.dot(d);
    let c = o.length_squared() - r * r;
    let disc = b * b - a * c;
    if a < 1e-12 || disc < 0.0 {
        return None;
    }
    let s = disc.sqrt();
    first((-b - s) / a, (-b + s) / a)
}

/// Rayon contre le cylindre unité (rayon 0,5, de la hauteur 0 à 1).
fn cylinder(o: Vec3, d: Vec3) -> Option<f32> {
    let (near_y, far_y) = if d.y.abs() < 1e-12 {
        if !(0.0..=1.0).contains(&o.y) {
            return None;
        }
        (f32::NEG_INFINITY, f32::INFINITY)
    } else {
        let a = -o.y / d.y;
        let b = (1.0 - o.y) / d.y;
        (a.min(b), a.max(b))
    };
    let a = d.x * d.x + d.z * d.z;
    let (near_r, far_r) = if a < 1e-12 {
        if o.x * o.x + o.z * o.z > 0.25 {
            return None;
        }
        (f32::NEG_INFINITY, f32::INFINITY)
    } else {
        let b = o.x * d.x + o.z * d.z;
        let c = o.x * o.x + o.z * o.z - 0.25;
        let disc = b * b - a * c;
        if disc < 0.0 {
            return None;
        }
        let s = disc.sqrt();
        ((-b - s) / a, (-b + s) / a)
    };
    first(near_y.max(near_r), far_y.min(far_r))
}

/// Le premier point d'entrée devant l'œil, entre `near` et `far` (l'œil peut être dedans).
fn first(near: f32, far: f32) -> Option<f32> {
    if near > far || far < 0.0 {
        return None;
    }
    let t = if near >= 0.0 { near } else { far };
    t.is_finite().then_some(t)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::editor::BodyKind;
    use glam::IVec3;

    fn object(id: u32, kind: ObjectKind, x: i32, z: i32) -> Object {
        Object {
            id: ObjectId(id),
            name: "o".into(),
            kind,
            position: IVec3::new(x, 0, z),
            yaw: 0,
            size: IVec3::splat(1000),
            color: [255; 3],
            group: String::new(),
            body: BodyKind::Fixed,
            bounce: 0,
            matter: None,
            life: None,
            mood: None,
            alive: false,
            set: 0,
        }
    }

    fn ray(origin: Vec3, toward: Vec3) -> Ray {
        Ray {
            origin,
            direction: (toward - origin).normalize(),
        }
    }

    #[test]
    fn the_nearest_object_wins() {
        let doc = SceneDoc::from_objects(vec![
            object(1, ObjectKind::Cube, 0, 0),
            object(2, ObjectKind::Cube, 0, 3000),
        ])
        .unwrap();
        // Depuis z = 10, en regardant vers -z, à mi-hauteur : l'objet 2 cache l'objet 1.
        let r = ray(Vec3::new(0.0, 0.5, 10.0), Vec3::new(0.0, 0.5, 0.0));
        assert_eq!(pick(&doc, &r), Some(ObjectId(2)));
        // Depuis l'autre côté : l'objet 1.
        let r = ray(Vec3::new(0.0, 0.5, -10.0), Vec3::new(0.0, 0.5, 0.0));
        assert_eq!(pick(&doc, &r), Some(ObjectId(1)));
        // À côté : rien.
        let r = ray(Vec3::new(2.0, 0.5, 10.0), Vec3::new(2.0, 0.5, 0.0));
        assert_eq!(pick(&doc, &r), None);
    }

    #[test]
    fn rounded_shapes_are_not_their_box() {
        // Le coin de la boîte d'une sphère est vide ; celui d'un cube, non.
        let corner = ray(Vec3::new(0.45, 0.95, 10.0), Vec3::new(0.45, 0.95, 0.0));
        for (kind, touched) in [
            (ObjectKind::Cube, true),
            (ObjectKind::Sphere, false),
            (ObjectKind::Cylinder, true),
            (ObjectKind::Ramp, true),
            (ObjectKind::Stairs, true),
        ] {
            assert_eq!(
                hit(&object(0, kind.clone(), 0, 0), &corner).is_some(),
                touched,
                "{kind:?}"
            );
        }
        // Vu de dessus, le coin d'un cylindre est vide.
        let above = ray(Vec3::new(0.45, 10.0, 0.45), Vec3::new(0.45, 0.0, 0.45));
        assert!(hit(&object(0, ObjectKind::Cylinder, 0, 0), &above).is_none());
        let center = ray(Vec3::new(0.0, 10.0, 0.0), Vec3::ZERO);
        let t = hit(&object(0, ObjectKind::Cylinder, 0, 0), &center).unwrap();
        assert!((t - 9.0).abs() < 1e-4, "le dessus est à 1 m : {t}");
        let t = hit(&object(0, ObjectKind::Sphere, 0, 0), &center).unwrap();
        assert!((t - 9.0).abs() < 1e-4, "{t}");
    }

    #[test]
    fn a_ramp_is_aimed_at_on_its_slope() {
        let ramp = object(0, ObjectKind::Ramp, 0, 0);
        for (z, height) in [(0.4, 0.1), (0.0, 0.5), (-0.4, 0.9)] {
            let down = ray(Vec3::new(0.0, 10.0, z), Vec3::new(0.0, 0.0, z));
            let t = hit(&ramp, &down).unwrap();
            assert!((t - (10.0 - height)).abs() < 1e-4, "à {z} : {t}");
        }
        // Devant, au-dessus de la pente, il n'y a rien ; derrière, son grand côté.
        let aside = ray(Vec3::new(10.0, 0.8, 0.2), Vec3::new(0.0, 0.8, 0.2));
        assert!(hit(&ramp, &aside).is_none());
        let back = ray(Vec3::new(0.0, 0.8, -10.0), Vec3::new(0.0, 0.8, 0.0));
        assert!((hit(&ramp, &back).unwrap() - 9.5).abs() < 1e-4);
        // Le long de la pente, juste au-dessus : à côté ; juste en dessous : touchée.
        for (lift, touched) in [(0.01, false), (-0.01, true)] {
            let along = Ray {
                origin: Vec3::new(0.0, -4.5 + lift, 5.0),
                direction: Vec3::new(0.0, 1.0, -1.0).normalize(),
            };
            assert_eq!(hit(&ramp, &along).is_some(), touched, "{lift}");
        }
    }

    #[test]
    fn turned_and_stretched_objects_are_aimed_correctly() {
        let mut long = object(0, ObjectKind::Cube, 0, 0);
        long.size = IVec3::new(4000, 200, 200); // une poutre de 4 m
        let near_end = ray(Vec3::new(1.8, 0.1, 10.0), Vec3::new(1.8, 0.1, 0.0));
        assert!(hit(&long, &near_end).is_some());
        // Tournée d'un quart de tour, la poutre est le long de Z : on la rate à x = 1,8.
        long.yaw = 90;
        assert!(hit(&long, &near_end).is_none());
        let along = ray(Vec3::new(0.0, 0.1, 10.0), Vec3::new(0.0, 0.1, 0.0));
        let t = hit(&long, &along).unwrap();
        assert!((t - 8.0).abs() < 1e-3, "le bout est à z = 2 : {t}");
    }

    #[test]
    fn a_thin_slab_is_hit_from_above_and_the_eye_can_be_inside() {
        let mut plane = object(0, ObjectKind::Plane, 0, 0);
        plane.size.y = 10;
        let down = ray(Vec3::new(0.2, 5.0, 0.2), Vec3::new(0.2, 0.0, 0.2));
        let t = hit(&plane, &down).unwrap();
        assert!(
            (t - 4.99).abs() < 1e-3,
            "le dessus d'une dalle de 1 cm : {t}"
        );
        let inside = Ray {
            origin: Vec3::new(0.0, 0.5, 0.0),
            direction: Vec3::X,
        };
        let t = hit(&object(0, ObjectKind::Cube, 0, 0), &inside).unwrap();
        assert!((t - 0.5).abs() < 1e-5, "on sort par la face : {t}");
        let away = ray(Vec3::new(0.0, 0.5, 5.0), Vec3::new(0.0, 0.5, 10.0));
        assert!(
            hit(&object(0, ObjectKind::Cube, 0, 0), &away).is_none(),
            "derrière l'œil"
        );
    }
}
