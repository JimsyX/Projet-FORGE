//! Les caméras (phase 14c) : d'où l'on regarde la scène, et comment.
//!
//! - **Perspective** (3D) : ce qui est loin paraît plus petit, comme dans la vraie vie.
//! - **Orthographique** (2D, plans techniques) : pas d'effet de distance ; la hauteur visible est
//!   fixée en unités de la scène.
//! - **Orbite** : une caméra qui tourne autour d'un point, au doigt ou à la souris. C'est la vue
//!   des pages d'objet de Conception 3D et de l'éditeur de scène.
//!
//! Convention : profondeur de 0 à 1 et axe Y vers le haut (« directx » dans glam), celle de wgpu.

use glam::camera::rh::{proj::directx, view};
use glam::{Mat4, Vec2, Vec3};

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Projection {
    Perspective {
        fov_y_degrees: f32,
        /// La forme d'écran (largeur / hauteur) dont toute la largeur reste visible, 0 pour aucune :
        /// sur un écran plus étroit, l'image s'ouvre en haut et en bas au lieu de perdre ses côtés
        /// (14o). Un écran aussi large ou plus large n'y change rien.
        keep_aspect: f32,
        near: f32,
        far: f32,
    },
    Orthographic {
        /// Hauteur visible, en unités de la scène ; la largeur suit le format de l'écran.
        height: f32,
        near: f32,
        far: f32,
    },
}

impl Projection {
    pub const fn perspective(fov_y_degrees: f32) -> Self {
        Self::Perspective {
            fov_y_degrees,
            keep_aspect: 0.0,
            near: 0.1,
            far: 100.0,
        }
    }

    pub const fn orthographic(height: f32) -> Self {
        Self::Orthographic {
            height,
            near: -100.0,
            far: 100.0,
        }
    }

    pub fn matrix(&self, aspect: f32) -> Mat4 {
        let aspect = valid_aspect(aspect);
        match *self {
            Self::Perspective {
                fov_y_degrees,
                keep_aspect,
                near,
                far,
            } => {
                let fov = opened_fov_y(fov_y_degrees, keep_aspect, aspect);
                directx::perspective(fov, aspect, near.max(1e-4), far.max(near + 1e-3))
            }
            Self::Orthographic { height, near, far } => {
                let h = if height.is_finite() && height > 0.0 {
                    height / 2.0
                } else {
                    1.0
                };
                let w = h * aspect;
                directx::orthographic(-w, w, -h, h, near, far.max(near + 1e-3))
            }
        }
    }
}

fn valid_aspect(aspect: f32) -> f32 {
    if aspect.is_finite() && aspect > 0.0 {
        aspect
    } else {
        1.0
    }
}

/// L'angle vertical (en radians) d'une perspective sur un écran de forme `aspect` : celui de la
/// caméra, ou plus ouvert quand l'écran est plus étroit que `keep_aspect` (voir
/// [`Projection::Perspective`]).
pub fn opened_fov_y(fov_y_degrees: f32, keep_aspect: f32, aspect: f32) -> f32 {
    let fov = fov_y_degrees.clamp(1.0, 170.0).to_radians();
    let aspect = valid_aspect(aspect);
    if !keep_aspect.is_finite() || keep_aspect <= aspect {
        return fov;
    }
    let half = (fov * 0.5).tan() * keep_aspect / aspect;
    (2.0 * half.atan()).min(170f32.to_radians())
}

/// Une caméra : sa position (`eye`), le point regardé (`target`) et sa projection.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Camera {
    pub eye: Vec3,
    pub target: Vec3,
    pub up: Vec3,
    pub projection: Projection,
}

impl Camera {
    pub fn new(eye: Vec3, target: Vec3, projection: Projection) -> Self {
        Self {
            eye,
            target,
            up: Vec3::Y,
            projection,
        }
    }

    /// Caméra 2D : regarde le plan Z = 0 de face, `height` unités visibles en hauteur, centre en
    /// (0, 0), Y vers le haut.
    pub fn flat(height: f32) -> Self {
        Self::new(
            Vec3::new(0.0, 0.0, 10.0),
            Vec3::ZERO,
            Projection::orthographic(height),
        )
    }

    pub fn view(&self) -> Mat4 {
        let forward = self.target - self.eye;
        if !forward.is_finite() || forward.length_squared() < 1e-12 {
            return Mat4::IDENTITY;
        }
        // Regard vertical : l'axe « haut » ne peut pas être parallèle au regard.
        let up = if forward.normalize().cross(self.up).length_squared() < 1e-8 {
            Vec3::Z
        } else {
            self.up
        };
        view::look_at_mat4(self.eye, self.target, up)
    }

    pub fn view_projection(&self, aspect: f32) -> Mat4 {
        self.projection.matrix(aspect) * self.view()
    }

    /// Le rayon qui part de l'œil et passe par un point de l'écran (`ndc` : de -1 à 1, Y vers le
    /// haut). Sert à savoir ce qui est sous le doigt ou la souris (éditeur de scène, 14e).
    pub fn ray(&self, ndc: Vec2, aspect: f32) -> Option<Ray> {
        if !ndc.is_finite() {
            return None;
        }
        let inverse = self.view_projection(aspect).inverse();
        let near = inverse.project_point3(ndc.extend(0.0));
        let far = inverse.project_point3(ndc.extend(1.0));
        let direction = (far - near).try_normalize()?;
        near.is_finite().then_some(Ray {
            origin: near,
            direction,
        })
    }

    /// Où un point de la scène apparaît à l'écran (`ndc`), ou `None` s'il est derrière l'œil.
    pub fn project(&self, point: Vec3, aspect: f32) -> Option<Vec2> {
        let clip = self.view_projection(aspect) * point.extend(1.0);
        (clip.w > 1e-6 && clip.is_finite()).then(|| clip.truncate().truncate() / clip.w)
    }
}

/// Une demi-droite : un point de départ et une direction (de longueur 1).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Ray {
    pub origin: Vec3,
    pub direction: Vec3,
}

impl Ray {
    pub fn at(&self, t: f32) -> Vec3 {
        self.origin + self.direction * t
    }

    /// Où le rayon traverse le plan horizontal de hauteur `y` (le sol pour `y` = 0), devant l'œil.
    pub fn hit_horizontal(&self, y: f32) -> Option<Vec3> {
        if self.direction.y.abs() < 1e-6 {
            return None;
        }
        let t = (y - self.origin.y) / self.direction.y;
        (t > 0.0 && t.is_finite()).then(|| self.at(t))
    }

    /// Où le rayon traverse le plan qui passe par `point` et qui est perpendiculaire à `normal`.
    pub fn hit_plane(&self, point: Vec3, normal: Vec3) -> Option<Vec3> {
        let denom = self.direction.dot(normal);
        if denom.abs() < 1e-6 {
            return None;
        }
        let t = (point - self.origin).dot(normal) / denom;
        (t > 0.0 && t.is_finite()).then(|| self.at(t))
    }
}

/// Caméra qui tourne autour d'une cible : angle horizontal (`yaw`), angle vertical (`pitch`) et
/// distance, en radians et en unités de la scène.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Orbit {
    pub target: Vec3,
    pub distance: f32,
    pub yaw: f32,
    pub pitch: f32,
    pub min_distance: f32,
    pub max_distance: f32,
    pub fov_y_degrees: f32,
    /// La forme d'écran dont toute la largeur reste visible (voir [`Projection::Perspective`]).
    pub keep_aspect: f32,
}

/// On ne passe pas exactement au-dessus ni en dessous (l'image se retournerait).
pub const MAX_PITCH: f32 = 1.45;

impl Orbit {
    /// Orbite qui part de `eye` et regarde `target`.
    pub fn looking_at(eye: Vec3, target: Vec3, fov_y_degrees: f32) -> Self {
        let offset = eye - target;
        let distance = offset.length().max(1e-3);
        Self {
            target,
            distance,
            yaw: offset.x.atan2(offset.z),
            pitch: (offset.y / distance).clamp(-1.0, 1.0).asin(),
            min_distance: distance * 0.25,
            max_distance: distance * 4.0,
            fov_y_degrees,
            keep_aspect: 0.0,
        }
    }

    pub fn eye(&self) -> Vec3 {
        let (sy, cy) = self.yaw.sin_cos();
        let (sp, cp) = self.pitch.sin_cos();
        self.target + Vec3::new(sy * cp, sp, cy * cp) * self.distance
    }

    /// Tourne la caméra (glisser du doigt ou de la souris). Les valeurs invalides sont ignorées.
    pub fn rotate(&mut self, d_yaw: f32, d_pitch: f32) {
        if d_yaw.is_finite() {
            self.yaw = (self.yaw + d_yaw).rem_euclid(std::f32::consts::TAU);
        }
        if d_pitch.is_finite() {
            self.pitch = (self.pitch + d_pitch).clamp(-MAX_PITCH, MAX_PITCH);
        }
    }

    /// Rapproche (`factor` < 1) ou éloigne (`factor` > 1), dans les limites de l'orbite.
    pub fn zoom(&mut self, factor: f32) {
        if factor.is_finite() && factor > 0.0 {
            self.distance = (self.distance * factor).clamp(self.min_distance, self.max_distance);
        }
    }

    pub fn camera(&self) -> Camera {
        let mut projection = Projection::perspective(self.fov_y_degrees);
        if let Projection::Perspective { keep_aspect, .. } = &mut projection {
            *keep_aspect = self.keep_aspect;
        }
        Camera::new(self.eye(), self.target, projection)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use glam::Vec4;

    #[test]
    fn a_ray_through_the_middle_goes_to_the_target_and_projects_back() {
        let cam = Camera::new(
            Vec3::new(0.0, 3.0, 6.0),
            Vec3::new(0.0, 0.5, 0.0),
            Projection::perspective(45.0),
        );
        let ray = cam.ray(Vec2::ZERO, 1.5).unwrap();
        let to_target = (cam.target - ray.origin).normalize();
        assert!(ray.direction.dot(to_target) > 0.99999, "{ray:?}");
        // Un point quelconque, projeté à l'écran puis visé : le rayon passe par lui.
        let p = Vec3::new(1.2, 0.3, -0.7);
        let at = cam.project(p, 1.5).unwrap();
        let ray = cam.ray(at, 1.5).unwrap();
        let closest = ray.at((p - ray.origin).dot(ray.direction));
        assert!((closest - p).length() < 1e-3, "{closest:?}");
        // Le sol, sous ce rayon.
        let floor = cam
            .ray(Vec2::new(0.0, -0.5), 1.5)
            .unwrap()
            .hit_horizontal(0.0)
            .unwrap();
        assert!(floor.y.abs() < 1e-5 && floor.z > 0.0, "{floor:?}");
        // Derrière l'œil : rien.
        assert_eq!(cam.project(Vec3::new(0.0, 3.0, 20.0), 1.5), None);
        assert_eq!(cam.ray(Vec2::NAN, 1.5), None);
    }

    #[test]
    fn a_ray_misses_planes_behind_or_parallel() {
        let ray = Ray {
            origin: Vec3::new(0.0, 1.0, 0.0),
            direction: Vec3::Y,
        };
        assert_eq!(ray.hit_horizontal(0.0), None, "le sol est derrière");
        assert_eq!(ray.hit_horizontal(3.0), Some(Vec3::new(0.0, 3.0, 0.0)));
        assert_eq!(ray.hit_plane(Vec3::ZERO, Vec3::X), None, "parallèle");
    }

    fn ndc(m: Mat4, p: Vec3) -> Vec3 {
        let c = m * Vec4::new(p.x, p.y, p.z, 1.0);
        c.truncate() / c.w
    }

    #[test]
    fn the_target_is_in_the_middle_of_the_screen() {
        let cam = Camera::new(
            Vec3::new(3.0, 2.0, 5.0),
            Vec3::ONE,
            Projection::perspective(50.0),
        );
        let p = ndc(cam.view_projection(1.5), Vec3::ONE);
        assert!(p.x.abs() < 1e-5 && p.y.abs() < 1e-5);
        assert!((0.0..1.0).contains(&p.z));
    }

    #[test]
    fn orthographic_shows_the_requested_height() {
        let cam = Camera::flat(10.0);
        let m = cam.view_projection(2.0);
        let top = ndc(m, Vec3::new(0.0, 5.0, 0.0));
        let right = ndc(m, Vec3::new(10.0, 0.0, 0.0));
        assert!((top.y - 1.0).abs() < 1e-5, "{top:?}");
        assert!((right.x - 1.0).abs() < 1e-5, "{right:?}");
        assert!((0.0..=1.0).contains(&top.z));
        // Pas d'effet de distance : un objet plus loin garde sa place.
        let far = ndc(m, Vec3::new(0.0, 5.0, -50.0));
        assert!((far.y - top.y).abs() < 1e-5);
    }

    #[test]
    fn orbit_starts_where_asked_and_turns_around_the_target() {
        let eye = Vec3::new(0.0, 1.6, 4.0);
        let mut orbit = Orbit::looking_at(eye, Vec3::ZERO, 45.0);
        assert!(orbit.eye().distance(eye) < 1e-4);
        let d = orbit.distance;
        orbit.rotate(1.0, 0.3);
        assert!(
            (orbit.eye().length() - d).abs() < 1e-4,
            "la distance ne change pas"
        );
        orbit.rotate(0.0, 10.0);
        assert_eq!(orbit.pitch, MAX_PITCH);
        orbit.rotate(f32::NAN, f32::INFINITY);
        assert_eq!(orbit.pitch, MAX_PITCH);
        assert!(orbit.yaw.is_finite());
    }

    #[test]
    fn zoom_stays_within_limits() {
        let mut orbit = Orbit::looking_at(Vec3::new(0.0, 0.0, 4.0), Vec3::ZERO, 45.0);
        orbit.zoom(0.01);
        assert_eq!(orbit.distance, orbit.min_distance);
        orbit.zoom(1000.0);
        assert_eq!(orbit.distance, orbit.max_distance);
        orbit.zoom(-1.0);
        orbit.zoom(f32::NAN);
        assert_eq!(orbit.distance, orbit.max_distance);
    }

    #[test]
    fn a_narrow_screen_keeps_the_chosen_width_and_opens_above_and_below() {
        let orbit = |keep_aspect| Orbit {
            keep_aspect,
            ..Orbit::looking_at(Vec3::new(1.0, 3.0, 6.0), Vec3::new(0.0, 0.5, 0.0), 45.0)
        };
        let (plain, kept) = (orbit(0.0).camera(), orbit(1.5).camera());
        let p = Vec3::new(1.2, 0.3, -0.7);
        // Aussi large ou plus large que la forme gardée : la même image, au bit près.
        for aspect in [1.5, 16.0 / 9.0, 2.2] {
            assert_eq!(kept.view_projection(aspect), plain.view_projection(aspect));
        }
        let reference = plain.project(p, 1.5).unwrap();
        for aspect in [1.2, 1.0, 0.625, 0.45] {
            let at = kept.project(p, aspect).unwrap();
            // Les côtés ne bougent pas ; la hauteur visible grandit d'autant que l'écran est étroit.
            assert!((at.x - reference.x).abs() < 1e-5, "{aspect} : {at:?}");
            assert!(
                (at.y - reference.y * aspect / 1.5).abs() < 1e-5,
                "{aspect} : {at:?}"
            );
            // Ce que l'on touche est toujours ce que l'on voit.
            let ray = kept.ray(at, aspect).unwrap();
            let closest = ray.at((p - ray.origin).dot(ray.direction));
            assert!((closest - p).length() < 1e-3, "{aspect} : {closest:?}");
        }
        // Une valeur ou un écran impossibles ne cassent rien.
        for keep in [f32::NAN, f32::INFINITY, -1.0] {
            assert_eq!(
                orbit(keep).camera().view_projection(1.0),
                plain.view_projection(1.0)
            );
        }
        assert!(orbit(1e9).camera().view_projection(1e-6).is_finite());
        assert!(kept.view_projection(f32::NAN).is_finite());
    }

    #[test]
    fn degenerate_cameras_do_not_produce_nan() {
        let same = Camera::new(Vec3::ONE, Vec3::ONE, Projection::perspective(45.0));
        assert!(same.view_projection(1.0).is_finite());
        let straight_down = Camera::new(Vec3::Y * 5.0, Vec3::ZERO, Projection::perspective(45.0));
        assert!(straight_down.view_projection(1.0).is_finite());
        let bad = Camera::new(Vec3::Z, Vec3::ZERO, Projection::orthographic(f32::NAN));
        assert!(bad.view_projection(f32::NAN).is_finite());
    }
}
