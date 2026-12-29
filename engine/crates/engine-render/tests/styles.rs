//! Les styles graphiques (phase 14k-1), dessinés hors écran puis relus point par point.

mod common;

use common::{Gpu, Image, Options, background, capture, close, draw, gpu, renderer};
use engine_core::camera::{Camera, Projection};
use engine_core::frame::{
    DrawItem, Environment, FrameData, MaterialData, MeshKind, Quad, QuadKind, srgb,
};
use engine_core::glam::{Mat4, Quat, Vec2, Vec3, Vec4};
use engine_render::PostEffect;
use engine_scene::{Scene, demo};

const STYLES: [PostEffect; 4] = [
    PostEffect::Anime,
    PostEffect::Crayon,
    PostEffect::Comics,
    PostEffect::Realistic,
];

fn options(effect: PostEffect, intensity: f32) -> Options {
    Options {
        width: 240,
        height: 160,
        effect,
        intensity,
        ..Default::default()
    }
}

fn shot(gpu: &Gpu, effect: PostEffect, frame: &FrameData) -> Image {
    draw(gpu, &options(effect, 1.0), frame)
}

fn objects() -> FrameData {
    let mut scene = Scene::new();
    demo::load(&mut scene, demo::Demo::Objects);
    let mut frame = FrameData::default();
    scene.frame(&mut frame);
    frame
}

fn item(mesh: MeshKind, model: Mat4, color: Vec3) -> DrawItem {
    DrawItem {
        model,
        mesh,
        material: MaterialData {
            color,
            ..Default::default()
        },
        bones: None,
        face: None,
    }
}

const NOON: Environment = Environment {
    ambient: Vec3::splat(0.3),
    sun_direction: Vec3::Y,
    sun_color: Vec3::splat(0.6),
    soft: 0.0,
};

/// Un grand sol gris (6 × 6) vu de biais, et ce qu'on pose dessus. L'origine est au centre de
/// l'image.
fn floor(environment: Environment, extra: Vec<DrawItem>) -> FrameData {
    let mut items = vec![item(
        MeshKind::Plane,
        Mat4::from_scale(Vec3::new(60.0, 1.0, 60.0)),
        srgb(150, 150, 150),
    )];
    items.extend(extra);
    FrameData {
        camera: Camera::new(
            Vec3::new(0.0, 2.0, 5.0),
            Vec3::ZERO,
            Projection::perspective(45.0),
        ),
        environment,
        items,
        ..Default::default()
    }
}

fn cube_at(position: Vec3) -> DrawItem {
    item(
        MeshKind::Cube,
        Mat4::from_translation(position),
        srgb(230, 120, 60),
    )
}

fn grey(p: [u8; 4]) -> f32 {
    0.2126 * f32::from(p[0]) + 0.7152 * f32::from(p[1]) + 0.0722 * f32::from(p[2])
}

/// Écart moyen entre deux images, par composante.
fn distance(a: &Image, b: &Image) -> f32 {
    let sum: u64 = a
        .pixels
        .iter()
        .zip(&b.pixels)
        .flat_map(|(a, b)| (0..3).map(|c| u64::from(a[c].abs_diff(b[c]))))
        .sum();
    sum as f32 / (a.pixels.len() * 3) as f32
}

/// Le point de l'image où apparaît `point`.
fn pixel(frame: &FrameData, image: &Image, point: Vec3) -> (u32, u32) {
    let aspect = image.width as f32 / image.height as f32;
    let ndc = frame.camera.project(point, aspect).expect("point visible");
    (
        ((ndc.x * 0.5 + 0.5) * image.width as f32) as u32,
        ((0.5 - ndc.y * 0.5) * image.height as f32) as u32,
    )
}

#[test]
fn without_style_or_intensity_the_image_is_untouched() {
    let Some(gpu) = gpu() else {
        return;
    };
    let frame = objects();
    let plain = shot(&gpu, PostEffect::None, &frame);
    for effect in STYLES {
        assert_eq!(
            draw(&gpu, &options(effect, 0.0), &frame),
            plain,
            "{effect:?} à 0 %"
        );
    }
    // Après un style, l'image normale revient, au point près.
    let normal = options(PostEffect::None, 1.0);
    let mut r = renderer(&gpu, &normal);
    r.set_effect(PostEffect::Crayon, 1.0);
    assert_ne!(capture(&gpu, &normal, &mut r, &frame), plain);
    r.set_effect(PostEffect::None, 1.0);
    assert_eq!(capture(&gpu, &normal, &mut r, &frame), plain);
}

#[test]
fn each_style_follows_its_intensity() {
    let Some(gpu) = gpu() else {
        return;
    };
    let frame = objects();
    let plain = shot(&gpu, PostEffect::None, &frame);
    for effect in STYLES {
        let far =
            [0.1, 0.5, 1.0].map(|k| distance(&draw(&gpu, &options(effect, k), &frame), &plain));
        assert!(
            far[0] > 0.05 && far[1] > far[0] * 1.5 && far[2] > far[1] * 1.2,
            "{effect:?} : {far:?}"
        );
        // Une petite intensité change un peu l'image, sans saut.
        assert!(far[0] < far[2] * 0.4, "{effect:?} : {far:?}");
    }
}

#[test]
fn lines_follow_the_shapes_but_never_cross_a_flat_floor() {
    let Some(gpu) = gpu() else {
        return;
    };
    // Un sol nu, vu de biais jusqu'à l'horizon : aucun trait dessus, ni au bord de l'image.
    let bare = floor(NOON, vec![]);
    for effect in [PostEffect::Anime, PostEffect::Comics] {
        let image = shot(&gpu, effect, &bare);
        let reference = image.at(120, 120);
        for y in 80..image.height {
            for x in 0..image.width {
                let p = image.at(x, y);
                assert!(
                    close(p, reference, 12),
                    "{effect:?} : trait en {x}, {y} : {p:?}"
                );
            }
        }
    }
    // Un cube : un trait sombre sur son arête de devant et autour de lui.
    let turned = Mat4::from_rotation_translation(
        Quat::from_rotation_y(std::f32::consts::FRAC_PI_4),
        Vec3::new(0.0, 0.5, 0.0),
    );
    let frame = floor(NOON, vec![item(MeshKind::Cube, turned, srgb(230, 120, 60))]);
    let edge = Vec3::new(0.0, 0.5, std::f32::consts::FRAC_1_SQRT_2);
    for effect in [PostEffect::Anime, PostEffect::Comics, PostEffect::Crayon] {
        let image = shot(&gpu, effect, &frame);
        let (x, y) = pixel(&frame, &image, edge);
        let on = (x - 3..=x + 3)
            .map(|x| grey(image.at(x, y)))
            .fold(255.0, f32::min);
        let beside = grey(image.at(x + 12, y)).max(grey(image.at(x + 13, y)));
        assert!(
            on < beside * 0.7,
            "{effect:?} : arête {on}, à côté {beside}"
        );
    }
}

#[test]
fn the_sun_casts_shadows_in_every_style() {
    let Some(gpu) = gpu() else {
        return;
    };
    // Un cube en l'air sous un soleil à la verticale : son ombre est juste dessous.
    let cube = cube_at(Vec3::new(0.0, 1.6, 0.0));
    let lit = floor(NOON, vec![cube]);
    let lamp = floor(
        NOON,
        vec![DrawItem {
            material: MaterialData {
                unlit: true,
                ..cube.material
            },
            ..cube
        }],
    );
    let night = floor(
        Environment {
            sun_color: Vec3::ZERO,
            ..NOON
        },
        vec![cube],
    );
    // Moyenne sur 9 × 9 points : la trame et les hachures ne sont pas unies.
    let mean = |image: &Image, frame: &FrameData, at: Vec3| {
        let (x, y) = pixel(frame, image, at);
        let sum: f32 = (0..81)
            .map(|i| grey(image.at(x + i % 9 - 4, y + i / 9 - 4)))
            .sum();
        sum / 81.0
    };
    let open = Vec3::new(1.4, 0.0, 0.0);
    for effect in STYLES {
        let shadow = |frame: &FrameData| {
            let image = shot(&gpu, effect, frame);
            mean(&image, frame, Vec3::ZERO) / mean(&image, frame, open)
        };
        let under = shadow(&lit);
        assert!(under < 0.88, "{effect:?} : pas d'ombre ({under})");
        for (name, frame) in [("lampe", &lamp), ("nuit", &night)] {
            let ratio = shadow(frame);
            assert!(
                (0.93..1.07).contains(&ratio),
                "{effect:?}, {name} : {ratio}"
            );
        }
    }
    // L'image normale n'a pas d'ombre portée : les jeux existants gardent leur apparence.
    let plain = shot(&gpu, PostEffect::None, &lit);
    let ratio = mean(&plain, &lit, Vec3::ZERO) / mean(&plain, &lit, open);
    assert!((0.95..1.05).contains(&ratio), "{ratio}");
}

#[test]
fn pencil_draws_on_paper_and_keeps_dark_colours_readable() {
    let Some(gpu) = gpu() else {
        return;
    };
    let mut frame = floor(NOON, vec![]);
    frame.items[0].material.color = srgb(40, 44, 60);
    let image = shot(&gpu, PostEffect::Crayon, &frame);
    // En haut : le ciel vide devient du papier.
    for x in [5, 120, 235] {
        let p = image.at(x, 5);
        assert!(p[0] > 215 && p[0] >= p[2] && p[2] > 190, "papier : {p:?}");
    }
    // Le sol presque noir reste un gris lisible, sans hachure en plein soleil.
    let p = image.at(120, 130);
    assert!(grey(p) > 90.0, "sol : {p:?}");
}

#[test]
fn comics_dots_appear_only_in_the_shade() {
    let Some(gpu) = gpu() else {
        return;
    };
    // Trois quarts de face : le dessus au soleil, le devant à l'ombre.
    let frame = floor(NOON, vec![cube_at(Vec3::new(0.0, 0.5, 0.0))]);
    let image = draw(
        &gpu,
        &Options {
            width: 480,
            height: 320,
            ..options(PostEffect::Comics, 1.0)
        },
        &frame,
    );
    let spread = |at: Vec3| {
        let (x, y) = pixel(&frame, &image, at);
        let values: Vec<f32> = (0..144)
            .map(|i| grey(image.at(x + i % 12 - 6, y + i / 12 - 6)))
            .collect();
        values.iter().copied().fold(0.0, f32::max) - values.iter().copied().fold(255.0, f32::min)
    };
    let (top, front) = (
        spread(Vec3::new(0.0, 1.0, 0.0)),
        spread(Vec3::new(0.0, 0.5, 0.5)),
    );
    assert!(top < 6.0, "dessus uni : {top}");
    assert!(front > 40.0, "devant tramé : {front}");
}

#[test]
fn realistic_darkens_the_creases() {
    let Some(gpu) = gpu() else {
        return;
    };
    // Sans soleil ni lampe : seul le creux au pied du cube peut être plus sombre.
    let ambient = Environment {
        ambient: Vec3::splat(0.6),
        sun_direction: Vec3::Y,
        sun_color: Vec3::ZERO,
        soft: 0.0,
    };
    let frame = floor(ambient, vec![cube_at(Vec3::new(0.0, 0.5, 0.0))]);
    let image = shot(&gpu, PostEffect::Realistic, &frame);
    let row = |z: f32| {
        let (x, y) = pixel(&frame, &image, Vec3::new(0.0, 0.0, z));
        (x - 8..x + 8).map(|x| grey(image.at(x, y))).sum::<f32>() / 16.0
    };
    let (foot, open) = (row(0.56), row(1.6));
    assert!(foot < open * 0.93, "pied {foot}, plus loin {open}");
    // Un sol nu reste uni jusqu'aux bords de l'image.
    let bare = floor(ambient, vec![]);
    let image = shot(&gpu, PostEffect::Realistic, &bare);
    let (a, b) = (image.at(0, 159), image.at(120, 159));
    assert!(close(a, b, 6), "bord {a:?}, milieu {b:?}");
}

#[test]
fn the_2d_layer_stays_readable() {
    let Some(gpu) = gpu() else {
        return;
    };
    let quad = |x: f32, color: Vec4| Quad {
        center: Vec2::new(x, 0.0),
        size: Vec2::splat(3.0),
        rotation: 0.0,
        color,
        kind: QuadKind::Rect,
        layer: 0,
    };
    let frame = FrameData {
        quads: vec![
            quad(-4.0, Vec4::ONE),
            quad(4.0, Vec4::new(1.0, 1.0, 1.0, 0.6)),
        ],
        ..Default::default()
    };
    let at = |image: &Image, x: f32| image.at((120.0 + x * 160.0 / 10.0) as u32, 80);
    // Sur le papier, le blanc est repassé à la mine grise.
    let paper = shot(&gpu, PostEffect::Crayon, &frame);
    let (white, empty) = (grey(at(&paper, -4.0)), grey(at(&paper, 0.0)));
    assert!(white < empty * 0.75, "texte blanc {white}, papier {empty}");
    // En comics, un sprite transparent n'est pas pris pour une ombre (pas de trame).
    let comics = shot(&gpu, PostEffect::Comics, &frame);
    let first = at(&comics, 4.0);
    for dx in 0..12 {
        assert!(close(at(&comics, 3.6 + dx as f32 * 0.06), first, 2));
    }
    assert!(!close(first, background(), 30));
}

#[test]
fn styles_follow_the_size_of_the_image_and_every_camera() {
    let Some(gpu) = gpu() else {
        return;
    };
    let frame = objects();
    let black = |image: &Image| {
        image.pixels.iter().filter(|p| grey(**p) < 9.0).count() as f32 / image.pixels.len() as f32
    };
    // Un même moteur, deux tailles : le trait garde sa place dans le dessin.
    let sizes = [(480, 320), (960, 640)].map(|(width, height)| {
        let options = Options {
            width,
            height,
            ..options(PostEffect::Comics, 1.0)
        };
        let mut r = renderer(&gpu, &options);
        r.resize(&gpu.device, 100, 80);
        let small = Options {
            width: 100,
            height: 80,
            ..Default::default()
        };
        capture(&gpu, &small, &mut r, &frame);
        r.resize(&gpu.device, width, height);
        let image = capture(&gpu, &options, &mut r, &frame);
        assert_eq!(
            image,
            draw(&gpu, &options, &frame),
            "après un changement de taille"
        );
        black(&image)
    });
    assert!(sizes[0] > 0.005, "{sizes:?}");
    assert!((0.7..1.4).contains(&(sizes[1] / sizes[0])), "{sizes:?}");

    // Une caméra orthographique (plans, 2D) : des traits sur le cube, rien sur le sol.
    let mut flat = floor(NOON, vec![cube_at(Vec3::new(0.0, 0.5, 0.0))]);
    flat.camera.projection = Projection::orthographic(4.0);
    let image = shot(&gpu, PostEffect::Comics, &flat);
    let (x, y) = pixel(&flat, &image, Vec3::new(0.0, 1.0, 0.5));
    let on = (y - 3..=y + 3)
        .map(|y| grey(image.at(x, y)))
        .fold(255.0, f32::min);
    assert!(on < 40.0, "arête du dessus : {on}");
    assert!(close(image.at(10, 140), image.at(60, 150), 12));
}

#[test]
fn a_crowded_scene_can_be_styled() {
    let Some(gpu) = gpu() else {
        return;
    };
    let mut scene = Scene::new();
    demo::fill(&mut scene, 10_000);
    let mut frame = FrameData::default();
    scene.frame(&mut frame);
    for effect in STYLES {
        let image = shot(&gpu, effect, &frame);
        let first = image.pixels[0];
        let other = image
            .pixels
            .iter()
            .filter(|p| !close(**p, first, 30))
            .count();
        assert!(other > 2000, "{effect:?} : {other} points dessinés");
    }
}

/// Un cube en l'air au-dessus d'un grand sol, sous la lumière d'un studio (ADR-177).
fn studio(soft: f32) -> FrameData {
    let light = Environment {
        sun_direction: Vec3::new(0.5, 1.0, 0.4),
        soft,
        ..NOON
    };
    floor(light, vec![cube_at(Vec3::new(0.0, 1.0, 0.0))])
}

#[test]
fn a_studio_softens_the_edge_of_shadows() {
    let Some(gpu) = gpu() else {
        return;
    };
    // Le long d'une ligne du sol qui sort de l'ombre : combien de points sont entre l'ombre et la lumière ?
    let edge = |frame: &FrameData, smooth: bool| {
        let options = options(PostEffect::Realistic, 1.0);
        let mut renderer = renderer(&gpu, &options);
        renderer.set_soft_shadows(smooth);
        let image = capture(&gpu, &options, &mut renderer, frame);
        let line: Vec<f32> = (0..60)
            .map(|i| {
                let (x, y) = pixel(frame, &image, Vec3::new(-0.5 - i as f32 * 0.03, 0.0, -0.4));
                grey(image.at(x, y))
            })
            .collect();
        let (dark, light) = line
            .iter()
            .fold((f32::MAX, f32::MIN), |(a, b), v| (a.min(*v), b.max(*v)));
        assert!(light - dark > 25.0, "pas d'ombre : de {dark} à {light}");
        line.iter()
            .filter(|v| (0.15..0.85).contains(&((*v - dark) / (light - dark))))
            .count()
    };
    let (hard, soft) = (edge(&studio(0.0), true), edge(&studio(0.2), true));
    assert!(soft >= hard + 3, "bord doux : {soft} points, net : {hard}");
    // Sans carte graphique, le même studio garde une ombre, au bord plus net.
    assert!(edge(&studio(0.2), false) < soft);
}

#[test]
fn turning_around_a_still_model_reuses_its_shadow() {
    let Some(gpu) = gpu() else {
        return;
    };
    let options = options(PostEffect::Realistic, 1.0);
    let mut kept = renderer(&gpu, &options);
    let mut frame = studio(0.05);
    capture(&gpu, &options, &mut kept, &frame);
    assert_eq!(kept.shadows_drawn(), 1);
    // La caméra tourne : l'ombre ne change pas, et l'image est celle d'un moteur tout neuf.
    for angle in [0.4f32, 1.1, 2.6] {
        let eye = Vec3::new(5.0 * angle.sin(), 2.0, 5.0 * angle.cos());
        frame.camera = Camera::new(eye, Vec3::ZERO, Projection::perspective(45.0));
        let image = capture(&gpu, &options, &mut kept, &frame);
        assert_eq!(kept.shadows_drawn(), 1, "à {angle}");
        assert_eq!(image, draw(&gpu, &options, &frame), "à {angle}");
    }
    // Le modèle bouge : son ombre le suit.
    frame.items[1].model = Mat4::from_translation(Vec3::new(0.6, 1.0, 0.0));
    let image = capture(&gpu, &options, &mut kept, &frame);
    assert_eq!(kept.shadows_drawn(), 2);
    assert_eq!(image, draw(&gpu, &options, &frame));
}

#[test]
fn a_sketch_skips_the_creases_but_keeps_the_light() {
    let Some(gpu) = gpu() else {
        return;
    };
    let options = options(PostEffect::Realistic, 1.0);
    let frame = studio(0.05);
    let mut renderer = renderer(&gpu, &options);
    let full = capture(&gpu, &options, &mut renderer, &frame);
    renderer.set_sketch(true);
    let quick = capture(&gpu, &options, &mut renderer, &frame);
    let gap = distance(&full, &quick);
    assert!(gap > 0.0 && gap < 6.0, "écart {gap}");
    renderer.set_sketch(false);
    assert_eq!(capture(&gpu, &options, &mut renderer, &frame), full);
}
