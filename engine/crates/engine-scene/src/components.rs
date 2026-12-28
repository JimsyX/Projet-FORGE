//! Les composants proposés par le moteur. Ce sont de simples données, sans comportement caché.

use std::sync::Arc;

use bevy_ecs::component::Component;
use engine_core::frame::{FaceData, MaterialData, MeshId, MeshKind};
use engine_core::rig::BoneRows;
use glam::{EulerRot, Mat4, Quat, Vec2, Vec3, Vec4};

/// Où se trouve un objet, comment il est tourné et sa taille sur chaque axe (une planche :
/// longue, large et fine). L'éclairage reste juste quelle que soit la taille.
#[derive(Component, Debug, Clone, Copy, PartialEq)]
pub struct Transform {
    pub translation: Vec3,
    pub rotation: Quat,
    pub scale: Vec3,
}

impl Default for Transform {
    fn default() -> Self {
        Self {
            translation: Vec3::ZERO,
            rotation: Quat::IDENTITY,
            scale: Vec3::ONE,
        }
    }
}

impl Transform {
    pub fn at(translation: Vec3) -> Self {
        Self {
            translation,
            ..Self::default()
        }
    }

    /// Même taille sur les trois axes.
    pub fn with_scale(mut self, scale: f32) -> Self {
        self.scale = Vec3::splat(scale);
        self
    }

    /// Une taille par axe (largeur, hauteur, profondeur).
    pub fn with_size(mut self, size: Vec3) -> Self {
        self.scale = size;
        self
    }

    pub fn with_rotation(mut self, rotation: Quat) -> Self {
        self.rotation = rotation;
        self
    }

    /// La matrice « modèle » envoyée à la carte graphique.
    pub fn matrix(&self) -> Mat4 {
        Mat4::from_scale_rotation_translation(self.scale, self.rotation, self.translation)
    }

    /// Rotation dans le plan de l'écran (pour la 2D), en radians.
    pub fn angle_2d(&self) -> f32 {
        self.rotation.to_euler(EulerRot::ZYX).0
    }
}

/// L'objet tourne sur lui-même autour de `axis`, à `speed` radians par seconde.
#[derive(Component, Debug, Clone, Copy, PartialEq)]
pub struct Spin {
    pub axis: Vec3,
    pub speed: f32,
}

impl Spin {
    /// L'axe est normalisé ; un axe nul ou invalide devient l'axe vertical.
    pub fn new(axis: Vec3, speed: f32) -> Self {
        Self {
            axis: axis.try_normalize().unwrap_or(Vec3::Y),
            speed: if speed.is_finite() { speed } else { 0.0 },
        }
    }
}

/// La forme 3D dessinée.
#[derive(Component, Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Shape {
    /// Le cube d'essai, une couleur par face.
    #[default]
    ColorCube,
    Cube,
    Sphere,
    Cylinder,
    /// Un carré couché (un sol, une table).
    Plane,
    /// Une pente : le bas devant (vers +Z), le haut derrière.
    Ramp,
    /// Une forme chargée d'un fichier (modèle glTF), déjà envoyée au rendu.
    Loaded(MeshId),
}

impl Shape {
    pub fn mesh(self) -> MeshKind {
        match self {
            Shape::ColorCube => MeshKind::ColorCube,
            Shape::Cube => MeshKind::Cube,
            Shape::Sphere => MeshKind::Sphere,
            Shape::Cylinder => MeshKind::Cylinder,
            Shape::Plane => MeshKind::Plane,
            Shape::Ramp => MeshKind::Ramp,
            Shape::Loaded(id) => MeshKind::Loaded(id),
        }
    }
}

/// L'aspect de la surface d'une forme (couleur linéaire, reflets, lumière propre).
#[derive(Component, Debug, Clone, Copy, PartialEq, Default)]
pub struct Material(pub MaterialData);

impl Material {
    /// Une couleur unie, mate.
    pub fn color(color: Vec3) -> Self {
        Self(MaterialData {
            color,
            ..MaterialData::default()
        })
    }

    /// Une couleur brillante : `specular` de 0 à 1, `shininess` de 8 à 128.
    pub fn glossy(color: Vec3, specular: f32, shininess: f32) -> Self {
        Self(MaterialData {
            color,
            specular: specular.clamp(0.0, 1.0),
            shininess: shininess.clamp(1.0, 256.0),
            ..MaterialData::default()
        })
    }

    /// Une surface qui éclaire (lampe, écran) : sa couleur s'affiche sans ombre.
    pub fn glowing(color: Vec3) -> Self {
        Self(MaterialData {
            color,
            unlit: true,
            ..MaterialData::default()
        })
    }
}

/// Les os d'une peau qui se plie (14q). Les morceaux d'un même personnage partagent les mêmes.
#[derive(Component, Debug, Clone, PartialEq)]
pub struct Bones(pub Arc<[BoneRows]>);

/// Ce qu'exprime un visage (14q-2). Les morceaux d'un même personnage ont le même.
#[derive(Component, Debug, Clone, PartialEq)]
pub struct Expression(pub FaceData);

/// Une lumière ponctuelle (ampoule) à la position de l'objet. La scène en dessine au plus
/// [`engine_core::frame::MAX_POINT_LIGHTS`].
#[derive(Component, Debug, Clone, Copy, PartialEq)]
pub struct Light {
    /// Couleur linéaire.
    pub color: Vec3,
    pub intensity: f32,
    /// Distance au-delà de laquelle elle n'éclaire plus.
    pub range: f32,
}

impl Light {
    pub fn point(color: Vec3, intensity: f32, range: f32) -> Self {
        Self {
            color,
            intensity: if intensity.is_finite() {
                intensity.max(0.0)
            } else {
                0.0
            },
            range: if range.is_finite() && range > 0.0 {
                range
            } else {
                1.0
            },
        }
    }
}

/// Forme d'un sprite.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum SpriteShape {
    #[default]
    Rect,
    Ellipse,
}

/// Un élément 2D : rectangle ou ellipse de couleur, centré sur la position de l'objet. Dessiné
/// par-dessus la 3D, du calque (`layer`) le plus bas au plus haut. Les images arriveront avec les
/// ressources (14d).
#[derive(Component, Debug, Clone, Copy, PartialEq)]
pub struct Sprite {
    pub size: Vec2,
    /// Couleur linéaire et opacité.
    pub color: Vec4,
    pub shape: SpriteShape,
    pub layer: i32,
}

/// Du texte 2D avec la police intégrée (lettres accentuées comprises). La position de l'objet est
/// le coin en haut à gauche ; `size` est la hauteur d'une lettre.
#[derive(Component, Debug, Clone, PartialEq)]
pub struct Text {
    pub content: String,
    pub size: f32,
    pub color: Vec4,
    pub layer: i32,
}

/// Les caractères typographiques que la police n'a pas, remplacés par leurs équivalents simples.
pub(crate) fn simplify(c: char) -> &'static str {
    match c {
        '’' | '‘' => "'",
        '“' | '”' => "\"",
        '–' | '—' => "-",
        '…' => "...",
        'œ' => "oe",
        'Œ' => "OE",
        '\u{202F}' | '\u{2009}' => " ",
        _ => "",
    }
}
