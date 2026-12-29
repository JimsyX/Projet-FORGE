//! Formes et images chargées (phase 14d) : envoyées au rendu, dessinées, libérées.

mod common;

use common::{Options, background, capture, close, gpu, renderer};
use engine_core::camera::Camera;
use engine_core::frame::{
    DrawItem, Environment, FrameData, MaterialData, MeshId, MeshKind, TextureId,
};
use engine_core::glam::{Mat4, Quat, Vec3};
use engine_render::{Renderer, UploadError};

const W: u32 = 96;
const H: u32 = 64;

/// Un carré de 2 × 2 face à la caméra 2D, avec ses coordonnées d'image (haut gauche = 0, 0).
fn square(renderer: &mut Renderer, gpu: &common::Gpu) -> MeshId {
    renderer
        .upload_mesh(
            &gpu.device,
            &gpu.queue,
            &[
                [-1.0, -1.0, 0.0],
                [1.0, -1.0, 0.0],
                [1.0, 1.0, 0.0],
                [-1.0, 1.0, 0.0],
            ],
            &[[0.0, 0.0, 1.0]; 4],
            &[[0.0, 1.0], [1.0, 1.0], [1.0, 0.0], [0.0, 0.0]],
            &[0, 1, 2, 0, 2, 3],
        )
        .expect("forme envoyée")
}

/// Une image 4 × 4 en quatre quarts : rouge, vert en haut ; bleu, blanc en bas. (Chaque quart
/// fait 2 × 2 points : en son milieu, le lissage ne mélange pas les couleurs.)
fn four_colors(renderer: &mut Renderer, gpu: &common::Gpu) -> TextureId {
    let quarter = |x: usize, y: usize| match (x < 2, y < 2) {
        (true, true) => [255, 0, 0, 255],
        (false, true) => [0, 255, 0, 255],
        (true, false) => [0, 0, 255, 255],
        (false, false) => [255, 255, 255, 255],
    };
    let rgba: Vec<u8> = (0..16).flat_map(|i| quarter(i % 4, i / 4)).collect();
    renderer
        .upload_texture(&gpu.device, &gpu.queue, 4, 4, &rgba)
        .expect("image envoyée")
}

/// La caméra 2D (3 × 2 unités visibles), sans lumière : les surfaces « sans éclairage » donnent
/// leurs couleurs exactes.
fn frame(items: Vec<DrawItem>) -> FrameData {
    FrameData {
        camera: Camera::flat(2.0),
        environment: Environment {
            ambient: Vec3::ZERO,
            sun_direction: Vec3::Y,
            sun_color: Vec3::ZERO,
            soft: 0.0,
        },
        items,
        ..Default::default()
    }
}

fn item(mesh: MeshKind, texture: Option<TextureId>, model: Mat4) -> DrawItem {
    DrawItem {
        model,
        mesh,
        material: MaterialData {
            unlit: true,
            texture,
            ..Default::default()
        },
        bones: None,
        face: None,
    }
}

#[test]
fn a_loaded_textured_shape_shows_its_image() {
    let Some(gpu) = gpu() else {
        return;
    };
    let options = Options::default();
    let mut r = renderer(&gpu, &options);
    let mesh = square(&mut r, &gpu);
    let texture = four_colors(&mut r, &gpu);
    let image = capture(
        &gpu,
        &options,
        &mut r,
        &frame(vec![item(
            MeshKind::Loaded(mesh),
            Some(texture),
            Mat4::IDENTITY,
        )]),
    );
    // Le carré occupe la hauteur (64 points) au centre : chaque quart montre une couleur.
    let (cx, cy, q) = (W / 2, H / 2, H / 4);
    for (x, y, color) in [
        (cx - q, cy - q, [255, 0, 0, 255]),
        (cx + q, cy - q, [0, 255, 0, 255]),
        (cx - q, cy + q, [0, 0, 255, 255]),
        (cx + q, cy + q, [255, 255, 255, 255]),
    ] {
        assert!(
            close(image.at(x, y), color, 3),
            "({x}, {y}) : {:?}",
            image.at(x, y)
        );
    }
    // En dehors du carré : le fond.
    assert!(close(image.at(2, cy), background(), 2));
    assert_eq!(r.loaded_stats().0, 1);
    assert_eq!(r.loaded_stats().1, 1);
}

#[test]
fn a_texture_also_dresses_the_basic_shapes() {
    let Some(gpu) = gpu() else {
        return;
    };
    let options = Options::default();
    let mut r = renderer(&gpu, &options);
    let texture = four_colors(&mut r, &gpu);
    // Le plan de base, relevé face à la caméra et agrandi à 2 × 2.
    let model =
        Mat4::from_rotation_x(std::f32::consts::FRAC_PI_2) * Mat4::from_scale(Vec3::splat(2.0));
    let image = capture(
        &gpu,
        &options,
        &mut r,
        &frame(vec![item(MeshKind::Plane, Some(texture), model)]),
    );
    let centre_left = image.at(W / 2 - H / 4, H / 2 - H / 4);
    let centre_right = image.at(W / 2 + H / 4, H / 2 + H / 4);
    assert_ne!(centre_left, centre_right, "l'image varie sur la surface");
    assert!(
        centre_left[..3].iter().any(|&c| c > 200) && centre_right[..3].iter().any(|&c| c > 200)
    );
}

#[test]
fn freed_shapes_and_images_are_handled() {
    let Some(gpu) = gpu() else {
        return;
    };
    let options = Options::default();
    let mut r = renderer(&gpu, &options);
    let mesh = square(&mut r, &gpu);
    let texture = four_colors(&mut r, &gpu);
    let scene = frame(vec![item(
        MeshKind::Loaded(mesh),
        Some(texture),
        Mat4::IDENTITY,
    )]);

    // Image libérée : couleur unie (blanc ici).
    assert!(r.remove_texture(texture));
    let image = capture(&gpu, &options, &mut r, &scene);
    assert!(close(
        image.at(W / 2 - H / 4, H / 4),
        [255, 255, 255, 255],
        2
    ));

    // Forme libérée : plus rien à dessiner, et aucune erreur.
    assert!(r.remove_mesh(mesh));
    assert!(!r.remove_mesh(mesh));
    let image = capture(&gpu, &options, &mut r, &scene);
    assert!(close(image.at(W / 2, H / 2), background(), 2));
    assert_eq!(r.loaded_stats(), (0, 0, 0));
}

#[test]
fn double_sided_surfaces_show_their_back() {
    let Some(gpu) = gpu() else {
        return;
    };
    let options = Options::default();
    let mut r = renderer(&gpu, &options);
    let mesh = square(&mut r, &gpu);
    // Retourné : on voit son dos.
    let back = Mat4::from_quat(Quat::from_rotation_y(std::f32::consts::PI));
    let mut it = item(MeshKind::Loaded(mesh), None, back);
    let image = capture(&gpu, &options, &mut r, &frame(vec![it]));
    assert!(close(image.at(W / 2, H / 2), background(), 2), "dos caché");
    it.material.double_sided = true;
    let image = capture(&gpu, &options, &mut r, &frame(vec![it]));
    assert!(
        close(image.at(W / 2, H / 2), [255, 255, 255, 255], 2),
        "dos visible"
    );
}

#[test]
fn similar_objects_are_drawn_together() {
    let Some(gpu) = gpu() else {
        return;
    };
    let options = Options::default();
    let mut r = renderer(&gpu, &options);
    let a = square(&mut r, &gpu);
    let b = square(&mut r, &gpu);
    let t = four_colors(&mut r, &gpu);
    let small = |x: f32| {
        Mat4::from_translation(Vec3::new(x, 0.0, 0.0)) * Mat4::from_scale(Vec3::splat(0.1))
    };
    let mut items = Vec::new();
    for i in 0..40 {
        let mesh = MeshKind::Loaded(if i % 2 == 0 { a } else { b });
        let texture = (i % 4 < 2).then_some(t);
        items.push(item(mesh, texture, small(i as f32 * 0.05 - 1.0)));
    }
    // Une forme inconnue est ignorée sans erreur.
    items.push(item(MeshKind::Loaded(MeshId(999)), None, Mat4::IDENTITY));
    capture(&gpu, &options, &mut r, &frame(items));
    assert_eq!(r.draw_calls(), 4, "2 formes × (avec ou sans image)");
}

#[test]
fn invalid_uploads_are_refused() {
    let Some(gpu) = gpu() else {
        return;
    };
    let mut r = renderer(&gpu, &Options::default());
    let (d, q) = (&gpu.device, &gpu.queue);
    let p = [[0.0; 3]; 3];
    let n = [[0.0, 0.0, 1.0]; 3];
    assert_eq!(
        r.upload_mesh(d, q, &p, &n, &[], &[0, 1, 3]),
        Err(UploadError::IndexOutOfRange)
    );
    assert!(matches!(
        r.upload_mesh(d, q, &p, &n[..2], &[], &[0, 1, 2]),
        Err(UploadError::Invalid(_))
    ));
    assert!(matches!(
        r.upload_mesh(d, q, &p, &n, &[], &[0, 1]),
        Err(UploadError::Invalid(_))
    ));
    assert!(matches!(
        r.upload_mesh(d, q, &[], &[], &[], &[]),
        Err(UploadError::Invalid(_))
    ));
    assert!(matches!(
        r.upload_texture(d, q, 2, 2, &[0; 15]),
        Err(UploadError::Invalid(_))
    ));
    assert!(matches!(
        r.upload_texture(d, q, 0, 0, &[]),
        Err(UploadError::Invalid(_))
    ));
    let side = d.limits().max_texture_dimension_2d + 1;
    assert_eq!(
        r.upload_texture(d, q, side, 1, &vec![0; side as usize * 4]),
        Err(UploadError::TooLarge)
    );
    assert_eq!(r.loaded_stats(), (0, 0, 0));
}

#[test]
fn a_second_renderer_shares_the_loaded_shapes() {
    let Some(gpu) = gpu() else {
        return;
    };
    let options = Options::default();
    let mut r = renderer(&gpu, &options);
    let mesh = square(&mut r, &gpu);
    let texture = four_colors(&mut r, &gpu);
    let scene = frame(vec![item(
        MeshKind::Loaded(mesh),
        Some(texture),
        Mat4::IDENTITY,
    )]);
    let big = Options {
        width: W * 2,
        height: H * 2,
        ..Options::default()
    };
    let mut photo = r.sharing(&gpu.device, &gpu.queue, big.format, big.width, big.height);
    let image = capture(&gpu, &big, &mut photo, &scene);
    assert!(
        close(image.at(W - H / 2, H - H / 2), [255, 0, 0, 255], 3),
        "{:?}",
        image.at(W - H / 2, H - H / 2)
    );
    assert_eq!(photo.loaded_stats(), r.loaded_stats());
}
