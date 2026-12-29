//! Les scènes d'essai du Laboratoire moteur :
//! - **cubes** : une grille de 1 à 10 000 cubes qui tournent (phase 14b) ;
//! - **objets** : la scène 3D de référence (formes, matériaux, deux lampes colorées, soleil) ;
//! - **plan** : la scène 2D de référence (sprites, calques, transparence, texte accentué) ;
//! - **matières** : l'eau, la lave, l'hologramme et le métal (phase 14k-3) ;
//! - **ressources** : une scène vide prête à recevoir un modèle chargé (phase 14d) : un sol,
//!   des lumières, une caméra qui tourne autour.
//!
//! Les scènes de référence servent aussi aux images de référence comparées au pixel
//! (`engine-render/tests/reference.rs`).

use engine_core::camera::Orbit;
use engine_core::demo::EYE;
use engine_core::frame::{Environment, MaterialData, srgb};
use engine_core::matter::{Matter, MatterKind};
use glam::{Quat, Vec2, Vec3, Vec4};

use crate::components::{Light, Material, Shape, Spin, Sprite, SpriteShape, Text, Transform};
use crate::{EntityDesc, EntityId, MAX_ENTITIES, Scene, SceneCamera};

/// Largeur de la grille, en unités de la scène : elle tient dans le champ de la caméra
/// (`engine_core::demo`) en paysage comme en carré.
pub const GRID_EXTENT: f32 = 2.6;

/// Les choix proposés dans le Laboratoire.
pub const COUNTS: [usize; 4] = [1, 100, 1_000, 10_000];

/// Les scènes d'essai.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Demo {
    Cubes(usize),
    Objects,
    Flat,
    Matters,
    Showcase,
    /// L'éditeur de scène (14e) : un sol quadrillé, vide ; les objets viennent du document.
    Editor,
}

impl Demo {
    /// Identifiant utilisé par l'interface (« cubes », « objets », « plan »).
    pub fn parse(id: &str, count: usize) -> Option<Self> {
        match id {
            "cubes" => Some(Demo::Cubes(count)),
            "objets" => Some(Demo::Objects),
            "plan" => Some(Demo::Flat),
            "matieres" => Some(Demo::Matters),
            "ressources" => Some(Demo::Showcase),
            "editeur" => Some(Demo::Editor),
            _ => None,
        }
    }
}

/// Remplace le contenu de la scène par la scène d'essai demandée. Renvoie le nombre d'objets.
pub fn load(scene: &mut Scene, demo: Demo) -> usize {
    match demo {
        Demo::Cubes(count) => fill(scene, count),
        Demo::Objects => objects(scene),
        Demo::Flat => flat(scene),
        Demo::Matters => matters(scene),
        Demo::Showcase => showcase(scene),
        Demo::Editor => {
            editor(scene);
            scene.len()
        }
    }
}

/// Le sol de l'éditeur : des dalles de 1 m sur 1 m, en damier, sur 20 m de côté.
pub const EDITOR_FLOOR_TILES: i32 = 20;
/// Le damier est juste sous la hauteur 0 : une dalle posée au sol, ou le sol d'un jeu, reste visible.
/// À 2 mm, il passait au travers vu de loin sur une image dessinée en petit (14p) : le bord d'un triangle
/// est arrondi à 1/16 de pixel, soit plusieurs millimètres de hauteur à cette distance.
pub const EDITOR_FLOOR_HEIGHT: f32 = -0.008;
/// D'où l'éditeur regarde au départ.
pub const EDITOR_EYE: Vec3 = Vec3::new(4.5, 4.5, 7.0);
pub const EDITOR_TARGET: Vec3 = Vec3::new(0.0, 0.3, 0.0);
/// Son ouverture, en degrés de haut en bas.
pub const EDITOR_FOV: f32 = 45.0;

/// Le sol en damier de l'éditeur. Vu de côté (14p-3), il cacherait ce qui est plus bas que lui, un trou
/// par exemple : on le retire alors.
#[derive(Debug, Default)]
pub struct Floor {
    tiles: Vec<EntityId>,
}

impl Floor {
    /// Pose ou retire le damier ; sans effet s'il est déjà comme demandé.
    pub fn show(&mut self, scene: &mut Scene, shown: bool) {
        if shown != self.tiles.is_empty() {
            return;
        }
        for tile in self.tiles.drain(..) {
            scene.despawn(tile);
        }
        if !shown {
            return;
        }
        let half = EDITOR_FLOOR_TILES / 2;
        let (dark, light) = (srgb(52, 58, 72), srgb(66, 73, 90));
        for x in -half..half {
            for z in -half..half {
                let at = Vec3::new(x as f32 + 0.5, EDITOR_FLOOR_HEIGHT, z as f32 + 0.5);
                let color = if (x + z).rem_euclid(2) == 0 {
                    dark
                } else {
                    light
                };
                self.tiles.extend(scene.spawn(EntityDesc::shape(
                    Shape::Plane,
                    Transform::at(at),
                    Material::color(color),
                )));
            }
        }
    }
}

/// La scène de l'éditeur : le sol en damier, le soleil, une lampe, la caméra en orbite. Les
/// objets que l'on place sont ajoutés par la vue de l'éditeur.
pub fn editor(scene: &mut Scene) -> Floor {
    scene.clear();
    scene.set_environment(Environment {
        ambient: Vec3::splat(0.25),
        sun_direction: Vec3::new(0.4, 1.0, 0.6),
        sun_color: Vec3::splat(0.75),
        soft: 0.0,
    });
    scene.set_camera(SceneCamera::Orbit(Orbit::looking_at(
        EDITOR_EYE,
        EDITOR_TARGET,
        EDITOR_FOV,
    )));
    let mut floor = Floor::default();
    floor.show(scene, true);
    scene.spawn(EntityDesc::light(
        Vec3::new(-2.5, 3.0, 2.5),
        Light::point(srgb(255, 220, 180), 0.6, 9.0),
    ));
    floor
}

/// Taille (plus grande mesure) donnée à un modèle posé dans la scène « ressources ».
pub const SHOWCASE_SIZE: f32 = 1.6;
/// Ce que mesure un mètre d'un personnage montré à sa vraie taille (14q-3b) : 1,75 m y tient comme les autres
/// modèles, et on voit qu'un autre est plus grand ou plus petit.
pub const SHOWCASE_METER: f32 = SHOWCASE_SIZE / 1.75;
/// Point visé par la caméra de la scène « ressources ».
pub const SHOWCASE_TARGET: Vec3 = Vec3::new(0.0, 0.55, 0.0);
/// Position de départ de la caméra de la scène « ressources » (de trois quarts, un peu au-dessus).
pub const SHOWCASE_EYE: Vec3 = Vec3::new(2.0, 1.6, 2.8);

/// La lumière de « Mes personnages » (14q-3b) : douce et presque de face, comme chez un photographe. Les formes se
/// lisent, et la peau garde sa couleur des pieds à la tête.
pub fn studio() -> Environment {
    Environment {
        ambient: Vec3::splat(0.27),
        sun_direction: Vec3::new(0.85, 1.05, 1.0),
        sun_color: Vec3::splat(0.55),
        soft: 0.012 * SHOWCASE_METER,
    }
}

/// La scène « ressources » : un sol, un soleil, une lampe chaude et une caméra en orbite. Le
/// modèle est ajouté ensuite, posé au centre ([`crate::fit_on_floor`]).
pub fn showcase(scene: &mut Scene) -> usize {
    scene.clear();
    scene.set_environment(Environment {
        ambient: Vec3::splat(0.22),
        sun_direction: Vec3::new(0.5, 1.0, 0.7),
        sun_color: Vec3::splat(0.7),
        soft: 0.0,
    });
    scene.set_camera(SceneCamera::Orbit(Orbit::looking_at(
        SHOWCASE_EYE,
        SHOWCASE_TARGET,
        45.0,
    )));
    scene.spawn(EntityDesc::shape(
        Shape::Plane,
        Transform::at(Vec3::ZERO).with_scale(5.0),
        Material::color(srgb(64, 72, 88)),
    ));
    scene.spawn(EntityDesc::light(
        Vec3::new(-1.6, 1.8, 1.4),
        Light::point(srgb(255, 214, 170), 0.8, 5.0),
    ));
    scene.len()
}

/// Nombre pseudo-aléatoire stable entre 0 et 1, tiré de `i` (même scène à chaque fois).
fn noise(i: u32, salt: u32) -> f32 {
    let mut x = i.wrapping_mul(0x9E37_79B9) ^ salt.wrapping_mul(0x85EB_CA6B);
    x ^= x >> 16;
    x = x.wrapping_mul(0x7FEB_352D);
    x ^= x >> 15;
    x = x.wrapping_mul(0x846C_A68B);
    x ^= x >> 16;
    (x >> 8) as f32 / (1u32 << 24) as f32
}

/// Position et taille du `i`-ème cube d'une grille de `count` cubes.
pub fn grid_slot(i: usize, count: usize) -> (Vec3, f32) {
    if count <= 1 {
        return (Vec3::ZERO, 1.0);
    }
    let side = (count as f32).sqrt().ceil() as usize;
    let spacing = GRID_EXTENT / side as f32;
    let centre = (side as f32 - 1.0) / 2.0;
    let (col, row) = ((i % side) as f32, (i / side) as f32);
    let pos = Vec3::new((col - centre) * spacing, (centre - row) * spacing, 0.0);
    (pos, spacing * 0.55)
}

/// Remplace le contenu de la scène par `count` cubes (borné à 1..=[`MAX_ENTITIES`]).
/// Renvoie le nombre d'objets créés.
pub fn fill(scene: &mut Scene, count: usize) -> usize {
    let count = count.clamp(1, MAX_ENTITIES);
    scene.clear();
    scene.set_environment(Environment::default());
    scene.set_camera(SceneCamera::Orbit(Orbit::looking_at(
        EYE,
        Vec3::ZERO,
        engine_core::demo::FIELD_OF_VIEW_DEGREES,
    )));
    for i in 0..count {
        let (pos, scale) = grid_slot(i, count);
        let n = i as u32;
        let spin = if count == 1 {
            // Le cube seul garde l'allure de la phase 14a.
            Spin::new(Vec3::new(0.4, 0.9, 0.0), 1.0)
        } else {
            let axis = Vec3::new(noise(n, 1) - 0.5, noise(n, 2) - 0.5, noise(n, 3) - 0.5);
            Spin::new(axis, 0.6 + 1.8 * noise(n, 4))
        };
        let tint = if count == 1 {
            Vec3::ONE
        } else {
            Vec3::new(noise(n, 5), noise(n, 6), noise(n, 7)) * 0.45 + Vec3::splat(0.55)
        };
        scene.spawn(
            EntityDesc::shape(
                Shape::ColorCube,
                Transform::at(pos).with_scale(scale),
                Material::color(tint),
            )
            .spinning(spin),
        );
    }
    scene.len()
}

/// Point visé par la caméra de la scène « objets ».
pub const OBJECTS_TARGET: Vec3 = Vec3::new(0.0, 0.45, 0.0);
/// Position de départ de la caméra de la scène « objets ».
pub const OBJECTS_EYE: Vec3 = Vec3::new(0.0, 2.1, 4.4);

/// La scène 3D de référence : un sol, une sphère brillante, un cylindre mat, un cube doré qui
/// tourne, le cube d'essai, deux lampes colorées et un soleil discret.
pub fn objects(scene: &mut Scene) -> usize {
    scene.clear();
    scene.set_environment(Environment {
        ambient: Vec3::splat(0.12),
        sun_direction: Vec3::new(0.3, 1.0, 0.4),
        sun_color: Vec3::splat(0.45),
        soft: 0.0,
    });
    scene.set_camera(SceneCamera::Orbit(Orbit::looking_at(
        OBJECTS_EYE,
        OBJECTS_TARGET,
        45.0,
    )));
    let mut put = |shape, transform, material| {
        scene.spawn(EntityDesc::shape(shape, transform, material));
    };
    put(
        Shape::Plane,
        Transform::at(Vec3::ZERO).with_scale(6.0),
        Material::color(srgb(70, 78, 96)),
    );
    put(
        Shape::Sphere,
        Transform::at(Vec3::new(-0.95, 0.45, 0.0)).with_scale(0.9),
        Material::glossy(srgb(220, 60, 60), 0.8, 64.0),
    );
    put(
        Shape::Cylinder,
        Transform::at(Vec3::new(0.95, 0.5, -0.2)).with_size(Vec3::new(0.6, 1.0, 0.6)),
        Material::color(srgb(60, 120, 220)),
    );
    put(
        Shape::ColorCube,
        Transform::at(Vec3::new(-0.2, 0.2, -1.1))
            .with_scale(0.4)
            .with_rotation(Quat::from_rotation_y(-0.5)),
        Material::default(),
    );
    scene.spawn(
        EntityDesc::shape(
            Shape::Cube,
            Transform::at(Vec3::new(0.1, 0.3, 0.9))
                .with_scale(0.6)
                .with_rotation(Quat::from_rotation_y(0.6)),
            Material::glossy(srgb(230, 180, 60), 0.5, 24.0),
        )
        .spinning(Spin::new(Vec3::Y, 0.5)),
    );
    for (position, color, intensity) in [
        (Vec3::new(-1.6, 1.3, 1.0), srgb(255, 170, 90), 2.0),
        (Vec3::new(1.7, 1.0, 1.2), srgb(110, 160, 255), 1.6),
    ] {
        // La lampe se voit (petite boule lumineuse) et éclaire autour d'elle.
        scene.spawn(EntityDesc {
            light: Some(Light::point(color, intensity, 4.0)),
            ..EntityDesc::shape(
                Shape::Sphere,
                Transform::at(position).with_scale(0.12),
                Material::glowing(color),
            )
        });
    }
    scene.len()
}

/// Point visé et position de départ de la caméra de la scène « matières ».
pub const MATTERS_TARGET: Vec3 = Vec3::new(0.0, 0.35, 0.2);
pub const MATTERS_EYE: Vec3 = Vec3::new(0.0, 2.4, 5.0);

/// Les matières vivantes réunies : un bassin d'eau, une boule et une dalle de lave, un hologramme
/// posé devant un mur (on le voit à travers), un métal poli et un métal rouillé.
pub fn matters(scene: &mut Scene) -> usize {
    scene.clear();
    scene.set_environment(Environment {
        ambient: Vec3::splat(0.25),
        sun_direction: Vec3::new(0.4, 1.0, 0.6),
        sun_color: Vec3::splat(0.75),
        soft: 0.0,
    });
    scene.set_camera(SceneCamera::Orbit(Orbit::looking_at(
        MATTERS_EYE,
        MATTERS_TARGET,
        45.0,
    )));
    let mut put = |shape, at: Vec3, size: Vec3, color, matter: Option<(MatterKind, [u8; 3])>| {
        scene.spawn(EntityDesc::shape(
            shape,
            Transform::at(at).with_size(size),
            Material(MaterialData {
                color,
                matter: matter.and_then(|(kind, settings)| Matter::new(kind, settings)),
                ..MaterialData::default()
            }),
        ));
    };
    use MatterKind::{Hologram, Lava, Metal, Water};
    let v = Vec3::new;
    let stone = srgb(120, 124, 134);
    put(
        Shape::Plane,
        Vec3::ZERO,
        v(9.0, 1.0, 9.0),
        srgb(84, 92, 110),
        None,
    );
    // Le bassin : un fond clair, un galet, et l'eau par-dessus.
    put(
        Shape::Cube,
        v(-1.0, 0.02, 1.35),
        v(2.5, 0.04, 1.5),
        stone,
        None,
    );
    put(
        Shape::Sphere,
        v(-1.5, 0.12, 1.3),
        v(0.5, 0.3, 0.5),
        srgb(225, 120, 60),
        None,
    );
    put(
        Shape::Cube,
        v(-1.0, 0.15, 1.35),
        v(2.5, 0.3, 1.5),
        srgb(40, 130, 210),
        Some((Water, [50, 55, 50])),
    );
    put(
        Shape::Cube,
        v(1.35, 0.1, 1.35),
        v(1.6, 0.2, 1.3),
        srgb(255, 84, 20),
        Some((Lava, [55, 50, 50])),
    );
    put(
        Shape::Sphere,
        v(-1.75, 0.5, -0.4),
        Vec3::ONE,
        srgb(255, 84, 20),
        Some((Lava, [35, 25, 50])),
    );
    // Le mur derrière l'hologramme : à moitié caché, il se voit au travers.
    put(
        Shape::Cube,
        v(-0.3, 0.45, -1.0),
        v(0.7, 0.9, 0.2),
        srgb(225, 120, 60),
        None,
    );
    put(
        Shape::Cylinder,
        v(-0.55, 0.55, -0.2),
        v(0.7, 1.1, 0.7),
        srgb(60, 220, 255),
        Some((Hologram, [60, 60, 50])),
    );
    put(
        Shape::Sphere,
        v(0.65, 0.45, -0.1),
        Vec3::splat(0.9),
        srgb(200, 205, 214),
        Some((Metal, [90, 10, 0])),
    );
    put(
        Shape::Cube,
        v(1.8, 0.45, -0.3),
        Vec3::splat(0.9),
        srgb(178, 186, 198),
        Some((Metal, [55, 60, 55])),
    );
    scene.len()
}

/// Zone toujours visible de la scène 2D, en unités (largeur, hauteur).
pub const FLAT_AREA: Vec2 = Vec2::new(16.0, 10.0);

fn rgba(r: u8, g: u8, b: u8, a: f32) -> Vec4 {
    srgb(r, g, b).extend(a)
}

/// La scène 2D de référence : un paysage en sprites (calques, rotation, ellipses, nuages
/// transparents) et du texte accentué.
pub fn flat(scene: &mut Scene) -> usize {
    scene.clear();
    // Pas de 3D ici : caméra fixe, l'orbite ne s'applique pas.
    scene.set_camera(SceneCamera::Fixed(engine_core::demo::camera()));
    scene.set_overlay_area(FLAT_AREA);
    let mut sprite = |center: Vec2, size: Vec2, color: Vec4, shape, layer, angle: f32| {
        let mut desc = EntityDesc::sprite(
            center,
            Sprite {
                size,
                color,
                shape,
                layer,
            },
        );
        desc.transform = desc.transform.with_rotation(Quat::from_rotation_z(angle));
        scene.spawn(desc);
    };
    use SpriteShape::{Ellipse, Rect};
    sprite(
        Vec2::new(-3.0, -3.0),
        Vec2::new(9.0, 3.4),
        rgba(60, 140, 80, 1.0),
        Ellipse,
        0,
        0.0,
    );
    sprite(
        Vec2::new(0.0, -4.2),
        Vec2::new(40.0, 1.8),
        rgba(70, 160, 90, 1.0),
        Rect,
        1,
        0.0,
    );
    sprite(
        Vec2::new(5.0, 1.2),
        Vec2::splat(2.2),
        rgba(250, 210, 80, 1.0),
        Ellipse,
        1,
        0.0,
    );
    // Le toit est un carré tourné d'un huitième de tour, à moitié caché par la maison.
    sprite(
        Vec2::new(-1.0, -0.9),
        Vec2::splat(2.1),
        rgba(150, 60, 50, 1.0),
        Rect,
        2,
        std::f32::consts::FRAC_PI_4,
    );
    sprite(
        Vec2::new(-1.0, -2.2),
        Vec2::new(3.0, 2.0),
        rgba(220, 150, 100, 1.0),
        Rect,
        3,
        0.0,
    );
    sprite(
        Vec2::new(-1.6, -2.0),
        Vec2::new(0.7, 0.7),
        rgba(255, 235, 150, 1.0),
        Rect,
        4,
        0.0,
    );
    sprite(
        Vec2::new(-0.3, -2.6),
        Vec2::new(0.7, 1.2),
        rgba(110, 70, 50, 1.0),
        Rect,
        4,
        0.0,
    );
    // Nuages blancs à moitié transparents, dont un devant le soleil.
    sprite(
        Vec2::new(4.3, 1.5),
        Vec2::new(2.6, 1.0),
        rgba(255, 255, 255, 0.6),
        Ellipse,
        5,
        0.0,
    );
    sprite(
        Vec2::new(5.6, 1.8),
        Vec2::new(2.0, 0.9),
        rgba(255, 255, 255, 0.6),
        Ellipse,
        5,
        0.0,
    );
    scene.spawn(EntityDesc::text(
        Vec2::new(-7.2, 4.6),
        Text {
            content: "Forge 2D : été !".into(),
            size: 0.7,
            color: rgba(255, 255, 255, 1.0),
            layer: 10,
        },
    ));
    scene.spawn(EntityDesc::text(
        Vec2::new(-7.2, 3.6),
        Text {
            content: "Sprites, calques, accents\nÀ bientôt, Boréal ?".into(),
            size: 0.4,
            color: rgba(170, 200, 255, 1.0),
            layer: 10,
        },
    ));
    scene.len()
}

#[cfg(test)]
mod tests {
    use super::*;
    use engine_core::demo::view_projection;
    use engine_core::frame::{FrameData, QuadKind};
    use glam::Vec4;

    fn ndc(m: glam::Mat4, p: Vec3) -> Vec3 {
        let c = m * Vec4::new(p.x, p.y, p.z, 1.0);
        c.truncate() / c.w
    }

    #[test]
    fn every_count_is_created() {
        let mut scene = Scene::new();
        for count in COUNTS {
            assert_eq!(fill(&mut scene, count), count);
        }
        assert_eq!(fill(&mut scene, 0), 1, "au moins un cube");
        assert_eq!(fill(&mut scene, usize::MAX), MAX_ENTITIES);
    }

    #[test]
    fn the_grid_fits_in_the_camera() {
        for count in COUNTS {
            for i in [0, count / 2, count - 1] {
                let (pos, scale) = grid_slot(i, count);
                // Un cube tourné peut déborder de sa demi-diagonale (√3 / 2).
                let reach = scale * 0.87;
                for corner in [Vec3::new(-1.0, -1.0, 0.0), Vec3::new(1.0, 1.0, 0.0)] {
                    let p = ndc(view_projection(1.0), pos + corner * reach);
                    assert!(
                        p.x.abs() <= 1.0 && p.y.abs() <= 1.0,
                        "{count} n°{i} : {p:?}"
                    );
                }
            }
        }
    }

    #[test]
    fn the_cubes_camera_matches_the_first_phases() {
        let mut scene = Scene::new();
        fill(&mut scene, 1);
        let cam = scene.camera().camera();
        assert!(cam.eye.distance(EYE) < 1e-4);
        assert!(
            (cam.view_projection(1.5) - view_projection(1.5))
                .to_cols_array()
                .iter()
                .all(|d| d.abs() < 1e-4)
        );
    }

    #[test]
    fn neighbours_do_not_overlap() {
        let (a, scale) = grid_slot(0, 100);
        let (b, _) = grid_slot(1, 100);
        assert!(a.distance(b) > scale * 1.6, "cubes trop proches");
    }

    #[test]
    fn noise_is_stable_and_bounded() {
        for i in 0..1000 {
            let v = noise(i, 3);
            assert!((0.0..1.0).contains(&v));
            assert_eq!(v, noise(i, 3));
        }
    }

    #[test]
    fn the_objects_scene_is_complete_and_visible() {
        let mut scene = Scene::new();
        assert_eq!(load(&mut scene, Demo::Objects), 7);
        let mut f = FrameData::default();
        scene.frame(&mut f);
        assert_eq!(f.items.len(), 7, "sol, 3 formes, cube d'essai, 2 lampes");
        assert_eq!(f.lights.len(), 2);
        let m = f.camera.view_projection(1.6);
        for item in &f.items[1..] {
            let p = ndc(m, item.model.w_axis.truncate());
            assert!(
                p.x.abs() < 0.9 && p.y.abs() < 0.9,
                "{:?} hors champ : {p:?}",
                item.mesh
            );
        }
    }

    #[test]
    fn the_flat_scene_has_sprites_and_accented_text() {
        let mut scene = Scene::new();
        assert_eq!(load(&mut scene, Demo::Flat), 11);
        let mut f = FrameData::default();
        scene.frame(&mut f);
        assert!(f.items.is_empty());
        assert!(!scene.orbit(0.1, 0.0), "pas d'orbite en 2D");
        let text: String = f
            .quads
            .iter()
            .filter_map(|q| match q.kind {
                QuadKind::Glyph(c) => Some(c),
                _ => None,
            })
            .collect();
        assert!(text.contains("été") && text.contains("Boréal") && text.contains('À'));
        // Tout tient dans l'image en format paysage (16/10).
        let half = FLAT_AREA / 2.0;
        for q in f
            .quads
            .iter()
            .filter(|q| matches!(q.kind, QuadKind::Glyph(_)))
        {
            assert!(
                q.center.abs().cmplt(half).all(),
                "lettre hors champ : {:?}",
                q.center
            );
        }
    }

    #[test]
    fn the_editor_floor_is_a_checkerboard_under_an_orbit_camera() {
        let mut scene = Scene::new();
        let n = load(&mut scene, Demo::Editor);
        assert_eq!(n, (EDITOR_FLOOR_TILES * EDITOR_FLOOR_TILES) as usize + 1);
        let mut f = FrameData::default();
        scene.frame(&mut f);
        assert!(
            f.items.iter().all(|i| i.model.w_axis.y < 0.0),
            "sous la hauteur 0"
        );
        assert!(scene.orbit(0.1, 0.0));
        let colors: std::collections::HashSet<[u32; 3]> = f
            .items
            .iter()
            .map(|i| i.material.color.to_array().map(f32::to_bits))
            .collect();
        assert_eq!(colors.len(), 2, "un damier");
    }

    #[test]
    fn the_editor_floor_goes_away_and_comes_back() {
        let mut scene = Scene::new();
        let mut floor = editor(&mut scene);
        let all = scene.len();
        floor.show(&mut scene, true);
        assert_eq!(scene.len(), all, "déjà là : rien en double");
        for _ in 0..2 {
            floor.show(&mut scene, false);
            assert_eq!(scene.len(), 1, "il ne reste que la lampe");
        }
        floor.show(&mut scene, true);
        assert_eq!(scene.len(), all);
        let mut f = FrameData::default();
        scene.frame(&mut f);
        assert_eq!(f.items.len(), all - 1);
    }

    #[test]
    fn demo_ids() {
        assert_eq!(Demo::parse("cubes", 3), Some(Demo::Cubes(3)));
        assert_eq!(Demo::parse("objets", 3), Some(Demo::Objects));
        assert_eq!(Demo::parse("plan", 3), Some(Demo::Flat));
        assert_eq!(Demo::parse("ressources", 3), Some(Demo::Showcase));
        assert_eq!(Demo::parse("editeur", 3), Some(Demo::Editor));
        assert_eq!(Demo::parse("autre", 3), None);
    }

    #[test]
    fn ten_thousand_objects_update() {
        let mut scene = Scene::new();
        fill(&mut scene, 10_000);
        let mut before = FrameData::default();
        scene.frame(&mut before);
        let start = std::time::Instant::now();
        for _ in 0..60 {
            scene.fixed_update();
        }
        let per_step = start.elapsed().as_secs_f64() * 1000.0 / 60.0;
        let mut after = FrameData::default();
        scene.frame(&mut after);
        assert_eq!(after.items.len(), 10_000);
        assert!(
            before
                .items
                .iter()
                .zip(&after.items)
                .all(|(b, a)| b.model != a.model),
            "tous tournent"
        );
        // Mesure indicative (version de test, non optimisée) ; le budget réel est vérifié dans le
        // navigateur, en WebAssembly optimisé.
        println!("10 000 objets : {per_step:.3} ms par pas");
    }
}
