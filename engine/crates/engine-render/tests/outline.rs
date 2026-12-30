//! Le contour de l'objet choisi (éditeur de scène, 14e), relu point par point.

mod common;

use common::{Options, background, capture, close, gpu, renderer};
use engine_core::camera::{Camera, Projection};
use engine_core::frame::{DrawItem, Environment, FrameData, MaterialData, MeshKind};
use engine_core::glam::{Mat4, Quat, Vec3};
use engine_render::OUTLINE_COLOR;

/// La couleur du contour telle qu'elle sort à l'écran (sRGB).
fn amber() -> [u8; 4] {
    let encode = |c: f32| {
        let s = if c <= 0.003_130_8 {
            c * 12.92
        } else {
            1.055 * c.powf(1.0 / 2.4) - 0.055
        };
        (s * 255.0).round() as u8
    };
    let [r, g, b] = OUTLINE_COLOR.map(encode);
    [r, g, b, 255]
}

fn cube(model: Mat4, gray: f32) -> DrawItem {
    DrawItem {
        model,
        mesh: MeshKind::Cube,
        material: MaterialData {
            color: Vec3::splat(gray),
            unlit: true,
            ..Default::default()
        },
        bones: None,
        face: None,
    }
}

fn frame(items: Vec<DrawItem>, outlined: Vec<DrawItem>) -> FrameData {
    FrameData {
        camera: Camera::new(
            Vec3::new(0.0, 1.5, 4.0),
            Vec3::ZERO,
            Projection::perspective(45.0),
        ),
        environment: Environment {
            ambient: Vec3::ZERO,
            sun_direction: Vec3::Y,
            sun_color: Vec3::ZERO,
            soft: 0.0,
        },
        items,
        outlined,
        ..Default::default()
    }
}

#[test]
fn the_chosen_object_gets_an_amber_border_and_only_a_border() {
    let Some(gpu) = gpu() else {
        return;
    };
    let options = Options {
        width: 128,
        height: 96,
        ..Options::default()
    };
    let mut r = renderer(&gpu, &options);
    let turned = Mat4::from_rotation_translation(Quat::from_rotation_y(0.6), Vec3::ZERO);
    let plain = capture(
        &gpu,
        &options,
        &mut r,
        &frame(vec![cube(turned, 0.5)], vec![]),
    );
    let amber_points = |image: &common::Image| {
        image
            .pixels
            .iter()
            .filter(|p| close(**p, amber(), 6))
            .count()
    };
    assert_eq!(amber_points(&plain), 0);
    assert_eq!(r.outline_calls(), 0);

    let image = capture(
        &gpu,
        &options,
        &mut r,
        &frame(vec![cube(turned, 0.5)], vec![cube(turned, 0.5)]),
    );
    assert_eq!(r.outline_calls(), 1);
    assert_eq!(
        r.draw_calls(),
        1,
        "le contour ne compte pas comme un objet de plus"
    );
    let border = amber_points(&image);
    assert!(border > 60, "un liseré tout autour : {border} points");
    // L'objet lui-même n'a pas changé : chaque point qui n'est pas du contour est identique.
    let mut changed = 0;
    for (a, b) in plain.pixels.iter().zip(&image.pixels) {
        if !close(*a, *b, 2) {
            changed += 1;
            assert!(close(*b, amber(), 6), "seul le contour s'ajoute : {b:?}");
            assert!(
                close(*a, background(), 2),
                "le contour est hors de l'objet : {a:?}"
            );
        }
    }
    assert_eq!(changed, border);
    // Le liseré fait le tour : du contour au-dessus, au-dessous, à gauche et à droite du cube.
    let rows: Vec<u32> = (0..image.height)
        .filter(|&y| (0..image.width).any(|x| close(image.at(x, y), amber(), 6)))
        .collect();
    let cols: Vec<u32> = (0..image.width)
        .filter(|&x| (0..image.height).any(|y| close(image.at(x, y), amber(), 6)))
        .collect();
    let cube_rows: Vec<u32> = (0..image.height)
        .filter(|&y| (0..image.width).any(|x| !close(plain.at(x, y), background(), 2)))
        .collect();
    assert!(rows.first() < cube_rows.first() && rows.last() > cube_rows.last());
    let cube_cols: Vec<u32> = (0..image.width)
        .filter(|&x| (0..image.height).any(|y| !close(plain.at(x, y), background(), 2)))
        .collect();
    assert!(cols.first() < cube_cols.first() && cols.last() > cube_cols.last());
}

#[test]
fn an_object_in_front_hides_the_border() {
    let Some(gpu) = gpu() else {
        return;
    };
    let options = Options::default();
    let mut r = renderer(&gpu, &options);
    let back = Mat4::from_translation(Vec3::new(0.0, 0.0, -1.0));
    // Un grand mur devant l'objet choisi : on ne voit ni l'objet ni son contour.
    let wall = Mat4::from_scale_rotation_translation(
        Vec3::new(8.0, 8.0, 0.1),
        Quat::IDENTITY,
        Vec3::new(0.0, 0.0, 1.0),
    );
    let image = capture(
        &gpu,
        &options,
        &mut r,
        &frame(
            vec![cube(back, 0.5), cube(wall, 0.2)],
            vec![cube(back, 0.5)],
        ),
    );
    assert_eq!(r.outline_calls(), 1);
    assert!(image.pixels.iter().all(|p| !close(*p, amber(), 6)));
}
