//! Ce qu'il faut dessiner pour une image (phase 14c) : le vocabulaire commun à la scène (ECS) et
//! au rendu (wgpu). La scène remplit un [`FrameData`] ; le rendu le dessine. Aucun des deux ne
//! connaît l'autre : on peut changer d'ECS ou de rendu sans toucher au reste.

use std::sync::Arc;

use glam::{Mat4, Vec2, Vec3, Vec4};

use crate::camera::Camera;
use crate::matter::Matter;
use crate::rig::BoneRows;

/// Au plus autant de lumières ponctuelles par image (les suivantes sont ignorées). Quatre suffisent
/// à une scène d'objet et restent légères sur téléphone.
pub const MAX_POINT_LIGHTS: usize = 4;

/// Le numéro d'une forme chargée (modèle glTF) envoyée au rendu.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct MeshId(pub u32);

/// Le numéro d'une image envoyée au rendu pour habiller les surfaces (texture).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct TextureId(pub u32);

/// La forme d'un objet. Les formes de base mesurent une unité (cube de 1 × 1 × 1, sphère et
/// cylindre de 1 de diamètre et de hauteur, plan de 1 × 1 couché sur le sol) : on les met à la
/// bonne taille avec l'échelle de l'objet. Une forme chargée (14d) garde ses propres mesures.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum MeshKind {
    /// Le cube d'essai, une couleur par face.
    ColorCube,
    Cube,
    Sphere,
    Cylinder,
    Plane,
    /// Une pente de 1 × 1 × 1 : le bas devant (vers +Z), le haut derrière.
    Ramp,
    /// Une forme chargée d'un fichier, envoyée au rendu au préalable.
    Loaded(MeshId),
}

impl MeshKind {
    /// Les formes de base.
    pub const ALL: [MeshKind; 6] = [
        MeshKind::ColorCube,
        MeshKind::Cube,
        MeshKind::Sphere,
        MeshKind::Cylinder,
        MeshKind::Plane,
        MeshKind::Ramp,
    ];

    /// La place d'une forme de base dans [`MeshKind::ALL`] ; rien pour une forme chargée.
    pub fn builtin_index(self) -> Option<usize> {
        MeshKind::ALL.iter().position(|&k| k == self)
    }

    /// Le numéro d'une forme chargée ; rien pour une forme de base.
    pub fn loaded(self) -> Option<MeshId> {
        match self {
            MeshKind::Loaded(id) => Some(id),
            _ => None,
        }
    }
}

/// L'aspect d'une surface. Les couleurs sont **linéaires** (voir [`srgb`]).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MaterialData {
    pub color: Vec3,
    /// Force des reflets, de 0 (mat) à 1 (brillant).
    pub specular: f32,
    /// Finesse des reflets : 8 (large et doux) à 128 (petit et net).
    pub shininess: f32,
    /// Lumière propre de la surface, de 0 à 1 (écran, lampe).
    pub emissive: f32,
    /// Couleur affichée telle quelle, sans éclairage.
    pub unlit: bool,
    /// De la peau : le bord de l'ombre y est plus doux et plus rouge, et la forte lumière ne la blanchit pas.
    pub skin: bool,
    /// Des cheveux, de la laine : ce qu'il faut retirer des reflets, de 0 (rien) à 1 (tous). Sans effet sur la peau.
    pub dull: f32,
    /// Image posée sur la surface (multipliée par la couleur) ; aucune : couleur unie.
    pub texture: Option<TextureId>,
    /// Surface visible des deux côtés (feuille, tissu). Sinon, seul l'extérieur est dessiné.
    pub double_sided: bool,
    /// Une matière vivante (14k-3) : elle remplace alors reflets, lumière propre et éclairage.
    pub matter: Option<Matter>,
    /// L'image est découpée (14q-2) : cils, cheveux, feuilles. Sous cette opacité, rien n'est dessiné.
    /// 0 : une surface pleine.
    pub cut: f32,
}

impl Default for MaterialData {
    fn default() -> Self {
        Self {
            color: Vec3::ONE,
            specular: 0.0,
            shininess: 32.0,
            emissive: 0.0,
            unlit: false,
            skin: false,
            dull: 0.0,
            texture: None,
            double_sided: false,
            matter: None,
            cut: 0.0,
        }
    }
}

/// Un objet 3D à dessiner.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct DrawItem {
    pub model: Mat4,
    pub mesh: MeshKind,
    pub material: MaterialData,
    /// Une peau qui se plie (14q) : où commencent ses os dans [`FrameData::bones`].
    pub bones: Option<u32>,
    /// Un visage qui exprime quelque chose (14q-2) : sa place dans [`FrameData::faces`].
    pub face: Option<u32>,
}

/// L'expression d'un personnage à cet instant (14q-2).
#[derive(Debug, Clone, PartialEq)]
pub struct FaceData {
    /// Quel personnage : le rendu garde son visage d'une image à l'autre.
    pub who: u64,
    /// La part de chaque déplacement de sa peau ([`crate::face::Face::weights`]).
    pub weights: Arc<[f32]>,
}

/// Un morceau d'un modèle chargé, prêt à être placé dans une scène : sa forme (déjà envoyée au
/// rendu), son matériau et sa place dans le modèle.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ModelPiece {
    pub mesh: MeshId,
    pub material: MaterialData,
    pub transform: Mat4,
    /// Ce morceau bouge quand le personnage vit (14p-4) ; `None` : il suit le reste.
    pub limb: Option<Limb>,
    /// Comment il suit le squelette du modèle (14q).
    pub bend: Bend,
    /// Les expressions du visage le font bouger (14q-2).
    pub morph: bool,
}

/// Comment un morceau suit le squelette de son modèle (14q).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Bend {
    /// Il ne le suit pas.
    #[default]
    Stiff,
    /// C'est une peau : chacun de ses points suit plusieurs os.
    Skin,
    /// Un os le porte d'un bloc (une épée, un casque) : son numéro dans le squelette.
    Carried(u8),
}

/// Comment un morceau bouge (14p-4).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LimbKind {
    /// Une jambe, une patte, un pied : se balance en marchant.
    Leg,
    /// Un bras : se balance à l'inverse de la jambe du même côté.
    Arm,
    /// Une aile : bat.
    Wing,
    /// Une queue : va de gauche à droite.
    Tail,
    /// Une roue : tourne d'autant que l'objet avance.
    Wheel,
    /// Un tissu, une algue : ondule.
    Veil,
    /// Une ombre dessinée au sol : y reste.
    Shadow,
}

/// Un morceau qui bouge autour d'une articulation, dans le repère du modèle (l'avant vers +Z).
///
/// Un membre peut être fait de plusieurs morceaux (la jambe et sa chaussure) : ils ont alors la même
/// articulation, le même côté et le même rang, et bougent d'un bloc.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Limb {
    pub kind: LimbKind,
    /// De quel côté : 1 vers +X (sa gauche), -1 vers -X.
    pub side: f32,
    /// Son rang d'avant en arrière, de ce côté : 0 pour la patte avant, 1 pour la suivante…
    pub row: u8,
    /// L'articulation : la hanche, l'épaule, le moyeu.
    pub pivot: Vec3,
    /// Le rayon d'une roue (0 pour le reste).
    pub radius: f32,
    /// Il est au bout d'une seconde articulation, le genou ou le coude (14q) : le mollet, l'avant-bras et
    /// ce qui les suit se plient là, en plus de tourner avec le haut du membre.
    pub fold: Option<Vec3>,
}

/// Une lumière ponctuelle (ampoule) : elle éclaire jusqu'à `range` unités.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PointLightData {
    pub position: Vec3,
    /// Couleur linéaire déjà multipliée par l'intensité.
    pub color: Vec3,
    pub range: f32,
}

/// L'éclairage d'ensemble : lumière ambiante et soleil (lumière directionnelle).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Environment {
    pub ambient: Vec3,
    /// D'où vient la lumière du soleil (n'a pas besoin d'être normalisée).
    pub sun_direction: Vec3,
    /// Couleur linéaire du soleil ; noir = pas de soleil.
    pub sun_color: Vec3,
    /// À quel point le bord des ombres est flou en réaliste, en mètres de la scène ; 0 : net, le moins cher.
    pub soft: f32,
}

impl Default for Environment {
    /// Celui de la scène d'essai : un quart de lumière ambiante, trois quarts de soleil.
    fn default() -> Self {
        Self {
            ambient: Vec3::splat(0.25),
            sun_direction: crate::demo::LIGHT_DIRECTION,
            sun_color: Vec3::splat(0.75),
            soft: 0.0,
        }
    }
}

/// Ce que montre un rectangle de la couche 2D.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum QuadKind {
    Rect,
    /// Ellipse inscrite dans le rectangle (cercle si carré).
    Ellipse,
    /// Un caractère de la police intégrée.
    Glyph(char),
}

/// Un rectangle de la couche 2D (sprites et lettres), dessiné par-dessus la 3D, du calque le plus
/// bas au plus haut. Coordonnées de la caméra 2D (Y vers le haut).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Quad {
    pub center: Vec2,
    pub size: Vec2,
    /// Rotation en radians, sens inverse des aiguilles d'une montre.
    pub rotation: f32,
    /// Couleur linéaire et opacité (0 transparent, 1 opaque).
    pub color: Vec4,
    pub kind: QuadKind,
    pub layer: i32,
}

/// Tout ce qu'il faut pour dessiner une image.
#[derive(Debug, Clone, PartialEq)]
pub struct FrameData {
    pub camera: Camera,
    /// Temps de jeu écoulé, en secondes : les matières vivantes bougent avec lui.
    pub time: f64,
    pub environment: Environment,
    pub items: Vec<DrawItem>,
    pub lights: Vec<PointLightData>,
    /// Zone de la couche 2D toujours visible, en unités (largeur, hauteur), centrée sur
    /// l'origine. Sur un écran plus large ou plus haut, on en voit davantage ; rien n'est coupé.
    pub overlay_area: Vec2,
    pub quads: Vec<Quad>,
    /// Les objets entourés d'un contour (l'objet choisi dans l'éditeur de scène, 14e). Ils sont
    /// aussi dans `items` : le contour s'ajoute autour.
    pub outlined: Vec<DrawItem>,
    /// Les os des personnages de l'image, à la suite.
    pub bones: Vec<BoneRows>,
    /// Les visages qui expriment quelque chose.
    pub faces: Vec<FaceData>,
}

impl Default for FrameData {
    fn default() -> Self {
        Self {
            camera: crate::demo::camera(),
            time: 0.0,
            environment: Environment::default(),
            items: Vec::new(),
            lights: Vec::new(),
            overlay_area: DEFAULT_OVERLAY_AREA,
            quads: Vec::new(),
            outlined: Vec::new(),
            bones: Vec::new(),
            faces: Vec::new(),
        }
    }
}

/// Zone 2D visible par défaut : 16 × 10 unités (un écran paysage 16/10).
pub const DEFAULT_OVERLAY_AREA: Vec2 = Vec2::new(16.0, 10.0);

impl FrameData {
    /// La caméra de la couche 2D pour un écran de proportions `aspect` (largeur / hauteur) : elle
    /// recule assez pour montrer toute la zone [`FrameData::overlay_area`].
    pub fn overlay_camera(&self, aspect: f32) -> Camera {
        let area = self.overlay_area;
        let aspect = if aspect.is_finite() && aspect > 0.0 {
            aspect
        } else {
            1.0
        };
        Camera::flat(area.y.max(area.x / aspect))
    }
}

/// Convertit une composante sRGB (ce qu'on voit, de 0 à 1) en valeur linéaire (ce que la carte
/// calcule).
pub fn srgb_to_linear(c: f32) -> f32 {
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

/// Une couleur donnée comme on la voit (sRGB, 0 à 255), en linéaire.
pub fn srgb(r: u8, g: u8, b: u8) -> Vec3 {
    Vec3::new(r as f32, g as f32, b as f32).map(|c| srgb_to_linear(c / 255.0))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_2d_area_is_always_visible() {
        let frame = FrameData::default();
        for aspect in [0.45, 1.0, 1.6, 2.4] {
            let m = frame.overlay_camera(aspect).view_projection(aspect);
            for corner in [Vec2::new(8.0, 5.0), Vec2::new(-8.0, -5.0)] {
                let p = m * corner.extend(0.0).extend(1.0);
                assert!(
                    p.x.abs() <= 1.0001 && p.y.abs() <= 1.0001,
                    "{aspect} : {p:?}"
                );
            }
        }
        // En 16/10, la zone remplit exactement l'écran.
        let m = frame.overlay_camera(1.6).view_projection(1.6);
        let p = m * Vec4::new(8.0, 5.0, 0.0, 1.0);
        assert!((p.x - 1.0).abs() < 1e-5 && (p.y - 1.0).abs() < 1e-5);
    }

    #[test]
    fn mesh_indices_follow_the_list() {
        for (i, kind) in MeshKind::ALL.iter().enumerate() {
            assert_eq!(kind.builtin_index(), Some(i));
        }
        assert_eq!(MeshKind::Loaded(MeshId(0)).builtin_index(), None);
    }

    #[test]
    fn srgb_conversion_keeps_black_and_white() {
        assert_eq!(srgb(0, 0, 0), Vec3::ZERO);
        assert!((srgb(255, 255, 255) - Vec3::ONE).abs().max_element() < 1e-6);
        // Le gris moyen perçu (128) est bien plus sombre en linéaire.
        assert!((srgb(128, 128, 128).x - 0.2158).abs() < 1e-3);
    }
}
