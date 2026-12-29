//! Rendu réel hors écran, sur l'ordinateur : on dessine une image et on lit ses pixels
//! (voir `common` pour les conditions : carte graphique ou rendu logiciel).

mod common;

use common::{Image, Options, background, close, draw, gpu};
use engine_core::demo::cube_model;
use engine_core::frame::{
    DrawItem, Environment, FrameData, MaterialData, MeshKind, PointLightData, Quad, QuadKind, srgb,
};
use engine_core::glam::{Mat4, Vec2, Vec3, Vec4};
use engine_render::PostEffect;
use engine_scene::{Scene, demo};

const W: u32 = 96;
const H: u32 = 64;

/// Le cube seul de la phase 14a, au temps `t`.
fn cube(t: f32) -> FrameData {
    FrameData {
        items: vec![DrawItem {
            model: cube_model(t),
            mesh: MeshKind::ColorCube,
            material: MaterialData::default(),
            bones: None,
            face: None,
        }],
        ..Default::default()
    }
}

/// La grille de démonstration de `count` cubes, après `steps` pas de jeu.
fn grid(count: usize, steps: usize) -> FrameData {
    let mut scene = Scene::new();
    demo::fill(&mut scene, count);
    for _ in 0..steps {
        scene.fixed_update();
    }
    let mut frame = FrameData::default();
    scene.frame(&mut frame);
    frame
}

/// Une seule forme au centre, avec ce matériau, dans cet éclairage.
fn single(mesh: MeshKind, material: MaterialData, environment: Environment) -> FrameData {
    FrameData {
        items: vec![DrawItem {
            model: Mat4::from_translation(Vec3::new(0.0, 0.0, 1.0)),
            mesh,
            material,
            bones: None,
            face: None,
        }],
        environment,
        ..Default::default()
    }
}

const DARK: Environment = Environment {
    ambient: Vec3::ZERO,
    sun_direction: Vec3::Y,
    sun_color: Vec3::ZERO,
    soft: 0.0,
};

fn quad(center: Vec2, size: Vec2, color: Vec4, kind: QuadKind, layer: i32) -> Quad {
    Quad {
        center,
        size,
        rotation: 0.0,
        color,
        kind,
        layer,
    }
}

/// Une image 2D seule ; zone visible 15 × 10 unités, aux proportions de l'image (96 × 64) :
/// 1 unité = 6,4 points.
fn flat(quads: Vec<Quad>) -> FrameData {
    FrameData {
        quads,
        overlay_area: Vec2::new(15.0, 10.0),
        ..Default::default()
    }
}

fn plain(frame: &FrameData) -> Option<Image> {
    let gpu = gpu()?;
    Some(draw(&gpu, &Options::default(), frame))
}

fn is_background(p: [u8; 4]) -> bool {
    close(p, background(), 2)
}

#[test]
fn draws_the_cube_on_the_background() {
    let Some(image) = plain(&cube(0.7)) else {
        return;
    };
    // Les coins montrent le fond, le centre montre le cube.
    for (x, y) in [(0, 0), (W - 1, 0), (0, H - 1), (W - 1, H - 1)] {
        assert!(
            is_background(image.at(x, y)),
            "coin ({x},{y}) : {:?}",
            image.at(x, y)
        );
    }
    let center = image.at(W / 2, H / 2);
    assert!(
        !close(center, background(), 20),
        "le cube n'est pas dessiné : {center:?}"
    );
    let share = image.covered();
    assert!(
        (0.05..0.6).contains(&share),
        "part de l'image couverte par le cube : {share}"
    );
}

#[test]
fn manual_srgb_encoding_matches_an_srgb_screen() {
    // WebGPU donne souvent un écran non sRGB : la passe d'effets encode alors elle-même. Le
    // résultat doit être le même qu'avec un écran sRGB.
    let Some(gpu) = gpu() else {
        return;
    };
    let frame = cube(1.3);
    let srgb = draw(&gpu, &Options::default(), &frame);
    let plain = draw(
        &gpu,
        &Options {
            format: wgpu::TextureFormat::Rgba8Unorm,
            ..Default::default()
        },
        &frame,
    );
    let differing = srgb
        .pixels
        .iter()
        .zip(&plain.pixels)
        .filter(|(a, b)| !close(**a, **b, 3))
        .count();
    assert!(
        differing < srgb.pixels.len() / 100,
        "{differing} pixels diffèrent"
    );
}

#[test]
fn antialiasing_still_draws_the_same_scene() {
    let Some(gpu) = gpu() else {
        return;
    };
    let frame = cube(2.0);
    let plain = draw(&gpu, &Options::default(), &frame);
    let smooth = draw(
        &gpu,
        &Options {
            msaa: 4,
            ..Default::default()
        },
        &frame,
    );
    assert!(close(smooth.at(W / 2, H / 2), plain.at(W / 2, H / 2), 6));
    assert!(is_background(smooth.at(0, 0)));
}

#[test]
fn the_cube_moves_over_time() {
    let Some(gpu) = gpu() else {
        return;
    };
    let a = draw(&gpu, &Options::default(), &cube(0.0));
    let b = draw(&gpu, &Options::default(), &cube(1.0));
    assert_ne!(a, b);
}

#[test]
fn an_empty_scene_shows_only_the_background() {
    let Some(image) = plain(&FrameData::default()) else {
        return;
    };
    assert!(image.pixels.iter().all(|p| is_background(*p)));
}

#[test]
fn many_cubes_are_drawn_in_one_call() {
    let Some(gpu) = gpu() else {
        return;
    };
    let one = draw(&gpu, &Options::default(), &grid(1, 30));
    let many = draw(&gpu, &Options::default(), &grid(100, 30));
    // La grille couvre une bonne partie de l'image, avec du fond entre les cubes.
    let share = many.covered();
    assert!((0.08..0.8).contains(&share), "part couverte : {share}");
    assert_ne!(one, many);
    // Des cubes aux quatre coins de la grille (et pas seulement au centre).
    let quarter = |fx: f32, fy: f32| {
        let (x0, y0) = ((W as f32 * fx) as u32, (H as f32 * fy) as u32);
        (x0..x0 + W / 4)
            .flat_map(|x| (y0..y0 + H / 4).map(move |y| (x, y)))
            .any(|(x, y)| !close(many.at(x, y), background(), 20))
    };
    for (fx, fy) in [(0.25, 0.1), (0.5, 0.1), (0.25, 0.65), (0.5, 0.65)] {
        assert!(quarter(fx, fy), "aucun cube vers ({fx}, {fy})");
    }
}

#[test]
fn ten_thousand_cubes_grow_the_instance_buffer() {
    let Some(image) = plain(&grid(10_000, 1)) else {
        return;
    };
    assert!(image.covered() > 0.05);
}

#[test]
fn the_material_colours_each_cube() {
    let mut frame = cube(0.7);
    frame.items[0].material.color = Vec3::X;
    let Some(image) = plain(&frame) else {
        return;
    };
    let cube: Vec<_> = image
        .pixels
        .iter()
        .filter(|p| !close(**p, background(), 20))
        .collect();
    assert!(!cube.is_empty());
    // Couleur rouge pure : il ne reste que du rouge sur le cube.
    assert!(cube.iter().all(|p| p[1] <= 2 && p[2] <= 2), "{:?}", cube[0]);
}

#[test]
fn every_shape_is_drawn() {
    let Some(gpu) = gpu() else {
        return;
    };
    let mut shares = Vec::new();
    for mesh in MeshKind::ALL {
        let mut frame = single(mesh, MaterialData::default(), Environment::default());
        // Le plan est couché : on le redresse face à la caméra.
        if mesh == MeshKind::Plane {
            frame.items[0].model = Mat4::from_translation(Vec3::new(0.0, 0.0, 1.0))
                * Mat4::from_rotation_x(std::f32::consts::FRAC_PI_2);
        }
        let image = draw(&gpu, &Options::default(), &frame);
        assert!(!is_background(image.at(W / 2, H / 2)), "{mesh:?} absent");
        shares.push(image.covered());
    }
    // La sphère (1 de diamètre) cache moins que le cube (1 de côté).
    let (cube, sphere) = (
        shares[MeshKind::Cube.builtin_index().unwrap()],
        shares[MeshKind::Sphere.builtin_index().unwrap()],
    );
    assert!(sphere < cube, "sphère {sphere}, cube {cube}");
}

#[test]
fn a_point_light_lights_what_is_near() {
    let Some(gpu) = gpu() else {
        return;
    };
    let mut frame = single(MeshKind::Sphere, MaterialData::default(), DARK);
    let dark = draw(&gpu, &Options::default(), &frame);
    // Sans aucune lumière, la sphère est noire (et se distingue du fond bleu nuit).
    assert_eq!(dark.at(W / 2, H / 2)[..3], [0, 0, 0]);
    frame.lights.push(PointLightData {
        position: Vec3::new(0.0, 1.0, 3.0),
        color: Vec3::new(1.5, 0.0, 0.0),
        range: 6.0,
    });
    let lit = draw(&gpu, &Options::default(), &frame);
    let p = lit.at(W / 2, H / 2);
    assert!(p[0] > 120 && p[1] <= 2 && p[2] <= 2, "{p:?}");
    // Trop loin (hors de portée), la lampe n'éclaire plus.
    frame.lights[0].range = 1.0;
    let far = draw(&gpu, &Options::default(), &frame);
    assert_eq!(far.at(W / 2, H / 2)[..3], [0, 0, 0]);
}

#[test]
fn reflections_make_glossy_shapes_brighter() {
    let Some(gpu) = gpu() else {
        return;
    };
    let brightest = |material| {
        let image = draw(
            &gpu,
            &Options::default(),
            &single(MeshKind::Sphere, material, Environment::default()),
        );
        image.pixels.iter().map(|p| p[1]).max().unwrap_or(0)
    };
    let matte = MaterialData {
        color: Vec3::splat(0.4),
        ..Default::default()
    };
    let glossy = MaterialData {
        specular: 1.0,
        shininess: 48.0,
        ..matte
    };
    let (m, g) = (brightest(matte), brightest(glossy));
    assert!(g > m + 30, "mat {m}, brillant {g}");
}

#[test]
fn unlit_and_emissive_surfaces() {
    let Some(gpu) = gpu() else {
        return;
    };
    let unlit = MaterialData {
        color: srgb(200, 100, 50),
        unlit: true,
        ..Default::default()
    };
    let image = draw(
        &gpu,
        &Options::default(),
        &single(MeshKind::Sphere, unlit, DARK),
    );
    assert!(
        close(image.at(W / 2, H / 2), [200, 100, 50, 255], 1),
        "{:?}",
        image.at(W / 2, H / 2)
    );
    let glowing = MaterialData {
        color: Vec3::new(0.0, 1.0, 0.0),
        emissive: 1.0,
        ..Default::default()
    };
    let image = draw(
        &gpu,
        &Options::default(),
        &single(MeshKind::Sphere, glowing, DARK),
    );
    assert!(image.at(W / 2, H / 2)[1] > 250);
}

#[test]
fn a_rectangle_covers_its_area() {
    // Hauteur visible 10, image 96 × 64 : 1 unité = 6,4 points. Un carré de 5 fait 32 points.
    let white = Vec4::ONE;
    let frame = flat(vec![quad(
        Vec2::ZERO,
        Vec2::splat(5.0),
        white,
        QuadKind::Rect,
        0,
    )]);
    let Some(image) = plain(&frame) else {
        return;
    };
    let count = image
        .pixels
        .iter()
        .filter(|p| close(**p, [255; 4], 1))
        .count();
    assert!((900..=1100).contains(&count), "{count} points blancs");
    assert!(close(image.at(W / 2, H / 2), [255; 4], 1));
    assert!(is_background(image.at(W / 2 + 18, H / 2)));
}

#[test]
fn layers_and_transparency() {
    let red = Vec4::new(1.0, 0.0, 0.0, 1.0);
    let veil = Vec4::new(1.0, 1.0, 1.0, 0.5);
    // Le voile blanc à moitié transparent est au-dessus (calque 1), même s'il vient en premier
    // dans la scène : la scène trie par calque, ici on donne l'ordre déjà trié.
    let frame = flat(vec![
        quad(Vec2::ZERO, Vec2::splat(4.0), red, QuadKind::Rect, 0),
        quad(
            Vec2::new(1.0, 0.0),
            Vec2::splat(4.0),
            veil,
            QuadKind::Rect,
            1,
        ),
    ]);
    let Some(image) = plain(&frame) else {
        return;
    };
    // Mélange en linéaire : (1, 0,5, 0,5) donne (255, 188, 188) à l'écran.
    let mix = image.at(W / 2 + 3, H / 2);
    assert!(close(mix, [255, 188, 188, 255], 3), "{mix:?}");
    assert!(close(image.at(W / 2 - 10, H / 2), [255, 0, 0, 255], 1));
}

#[test]
fn an_ellipse_is_round() {
    let frame = flat(vec![quad(
        Vec2::ZERO,
        Vec2::splat(6.0),
        Vec4::ONE,
        QuadKind::Ellipse,
        0,
    )]);
    let Some(image) = plain(&frame) else {
        return;
    };
    // Rayon 3 unités = 19,2 points. Le centre et les bords sont pleins, les coins vides.
    assert!(close(image.at(W / 2, H / 2), [255; 4], 1));
    assert!(close(image.at(W / 2 + 16, H / 2), [255; 4], 1));
    assert!(is_background(image.at(W / 2 + 16, H / 2 + 16)));
    let count = image.pixels.iter().filter(|p| !is_background(**p)).count() as f32;
    let disc = std::f32::consts::PI * 19.2 * 19.2;
    assert!(
        (count / disc - 1.0).abs() < 0.08,
        "{count} points pour {disc}"
    );
}

#[test]
fn letters_are_drawn_from_the_font() {
    let Some(gpu) = gpu() else {
        return;
    };
    let letter = |c| {
        let frame = flat(vec![quad(
            Vec2::ZERO,
            Vec2::splat(4.0),
            Vec4::ONE,
            QuadKind::Glyph(c),
            0,
        )]);
        draw(&gpu, &Options::default(), &frame)
    };
    let (e, e_acute, space) = (letter('e'), letter('é'), letter(' '));
    assert!(space.pixels.iter().all(|p| is_background(*p)));
    let ink = |i: &Image| i.pixels.iter().filter(|p| close(**p, [255; 4], 1)).count();
    // Un point de la police vaut 3,2 points d'écran : une lettre en compte des dizaines.
    assert!(ink(&e) > 100, "{}", ink(&e));
    assert_ne!(e, e_acute, "l'accent est dessiné");
    // Le point d'écran en haut de la lettre (accent) n'existe que pour « é ».
    let top = |i: &Image| {
        (H / 2 - 12..H / 2 - 4)
            .flat_map(|y| (0..W).map(move |x| (x, y)))
            .filter(|&(x, y)| !is_background(i.at(x, y)))
            .count()
    };
    assert!(top(&e_acute) > top(&e));
}

#[test]
fn the_2d_layer_is_drawn_over_the_3d() {
    let mut frame = cube(0.7);
    let green = Vec4::new(0.0, 1.0, 0.0, 1.0);
    frame
        .quads
        .push(quad(Vec2::ZERO, Vec2::splat(1.0), green, QuadKind::Rect, 0));
    let Some(image) = plain(&frame) else {
        return;
    };
    assert!(close(image.at(W / 2, H / 2), [0, 255, 0, 255], 1));
}

#[test]
fn the_effect_pass_applies_its_intensity() {
    let Some(gpu) = gpu() else {
        return;
    };
    let mut scene = Scene::new();
    demo::load(&mut scene, demo::Demo::Objects);
    let mut frame = FrameData::default();
    scene.frame(&mut frame);
    let none = draw(&gpu, &Options::default(), &frame);
    let with = |intensity| {
        draw(
            &gpu,
            &Options {
                effect: PostEffect::Monochrome,
                intensity,
                ..Default::default()
            },
            &frame,
        )
    };
    let (zero, half, full) = (with(0.0), with(0.5), with(1.0));
    assert_eq!(zero, none, "intensité 0 = aucun effet");
    let spread = |p: &[u8; 4]| {
        i32::from(*p.iter().take(3).max().unwrap()) - i32::from(*p.iter().take(3).min().unwrap())
    };
    assert!(
        full.pixels.iter().all(|p| spread(p) <= 2),
        "noir et blanc complet"
    );
    let total = |i: &Image| i.pixels.iter().map(spread).sum::<i32>();
    assert!(total(&none) > total(&half) && total(&half) > total(&full));
}
