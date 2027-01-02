//! Ce que le moteur ne dessine pas ne se voit pas : la même image, avec beaucoup moins de triangles.

mod common;

use common::{Gpu, Image, Options, capture, gpu, renderer};
use engine_core::camera::Camera;
use engine_core::frame::{DrawItem, FrameData, MaterialData, MeshKind};
use engine_core::glam::{Mat4, Vec3};
use engine_render::{PostEffect, Renderer, mesh};

const SIDE: u32 = 200;

fn options(effect: PostEffect) -> Options {
    Options {
        width: SIDE,
        height: SIDE,
        msaa: 4,
        effect,
        ..Default::default()
    }
}

fn item(mesh: MeshKind, at: Vec3, scale: f32) -> DrawItem {
    DrawItem {
        mesh,
        model: Mat4::from_translation(at) * Mat4::from_scale(Vec3::splat(scale)),
        material: MaterialData {
            color: Vec3::new(0.9, 0.5, 0.3),
            ..Default::default()
        },
        bones: None,
        face: None,
    }
}

/// Une boule très détaillée, comme un personnage importé.
fn detailed(gpu: &Gpu, r: &mut Renderer) -> MeshKind {
    let (v, i) = mesh::sphere(360, 180);
    let p: Vec<_> = v.iter().map(|v| v.position).collect();
    let n: Vec<_> = v.iter().map(|v| v.normal).collect();
    let uv: Vec<_> = v.iter().map(|v| v.uv).collect();
    let i: Vec<u32> = i.into_iter().map(u32::from).collect();
    MeshKind::Loaded(
        r.upload_mesh(&gpu.device, &gpu.queue, &p, &n, &uv, &i)
            .unwrap(),
    )
}

fn looking(eye: Vec3, target: Vec3) -> Camera {
    Camera {
        eye,
        target,
        ..engine_core::demo::camera()
    }
}

/// La part des points qui diffèrent nettement.
fn apart(a: &Image, b: &Image) -> f32 {
    let differ = (a.pixels.iter().zip(&b.pixels))
        .filter(|(a, b)| (0..3).any(|k| a[k].abs_diff(b[k]) > 12))
        .count();
    differ as f32 / a.pixels.len() as f32
}

#[test]
fn what_is_left_out_is_not_missed() {
    let Some(gpu) = gpu() else { return };
    for effect in [PostEffect::None, PostEffect::Realistic, PostEffect::Comics] {
        let options = options(effect);
        let mut r = renderer(&gpu, &options);
        let ball = detailed(&gpu, &mut r);
        let mut frame = FrameData {
            camera: looking(Vec3::new(0.0, 3.0, 12.0), Vec3::new(0.0, 0.0, -10.0)),
            items: vec![item(MeshKind::Plane, Vec3::ZERO, 90.0)],
            ..Default::default()
        };
        for n in 0..60 {
            let (x, z) = ((n % 10) as f32 * 4.0 - 18.0, (n / 10) as f32 * -6.0 + 20.0);
            frame.items.push(item(ball, Vec3::new(x, 1.0, z), 2.0));
        }
        r.set_whole(true);
        let whole = capture(&gpu, &options, &mut r, &frame);
        let all = r.triangles();
        r.set_whole(false);
        let lean = capture(&gpu, &options, &mut r, &frame);
        let share = r.triangles() as f32 / all as f32;
        let apart = apart(&whole, &lean);
        eprintln!(
            "{effect:?} : {:.1} % des triangles, {:.3} % des points",
            share * 100.0,
            apart * 100.0
        );
        assert!(share < 0.35, "{effect:?} : {share}");
        assert!(apart < 0.004, "{effect:?} : {apart}");
    }
}

#[test]
fn an_object_out_of_sight_still_casts_its_shadow() {
    let Some(gpu) = gpu() else { return };
    let options = options(PostEffect::Realistic);
    let mut r = renderer(&gpu, &options);
    // Une boule derrière la caméra, le soleil dans le dos : son ombre tombe devant.
    let mut frame = FrameData {
        camera: looking(Vec3::new(0.0, 4.0, 0.0), Vec3::new(0.0, 0.0, -6.0)),
        items: vec![
            item(MeshKind::Plane, Vec3::ZERO, 40.0),
            item(MeshKind::Sphere, Vec3::new(0.0, 6.0, 2.0), 3.0),
        ],
        ..Default::default()
    };
    frame.environment.sun_color = Vec3::ONE;
    frame.environment.sun_direction = Vec3::new(0.0, 1.0, 1.2).normalize();
    let with = capture(&gpu, &options, &mut r, &frame);
    assert_eq!(r.draw_calls(), 1, "la boule n'est pas à l'écran");
    frame.items.pop();
    let without = capture(&gpu, &options, &mut r, &frame);
    assert!(apart(&with, &without) > 0.02, "son ombre, si");
}
