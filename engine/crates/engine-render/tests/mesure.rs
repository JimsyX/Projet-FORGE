//! Ce que coûte une image d'un grand décor, mesuré pour de vrai (à demander : cela prend une minute).
//!
//! `cargo test --release -p engine-render --test mesure -- --ignored --nocapture`

mod common;

use common::{Options, gpu, renderer};
use engine_core::camera::Camera;
use engine_core::frame::{DrawItem, FrameData, MaterialData, MeshKind};
use engine_core::glam::{Mat4, Vec3};
use engine_render::{PostEffect, mesh};
use std::time::Instant;

/// Une boule très détaillée (24 000 triangles), comme un personnage importé.
type Shape = (Vec<[f32; 3]>, Vec<[f32; 3]>, Vec<[f32; 2]>, Vec<u32>);
fn detailed() -> Shape {
    let (around, high) = (160u32, 76u32);
    let mut shape: Shape = Default::default();
    for i in 0..=high {
        for j in 0..=around {
            let (u, v) = (j as f32 / around as f32, i as f32 / high as f32);
            let (a, b) = (u * std::f32::consts::TAU, v * std::f32::consts::PI);
            let n = [b.sin() * a.cos(), b.cos(), b.sin() * a.sin()];
            shape.0.push(n.map(|c| c * 0.5));
            shape.1.push(n);
            shape.2.push([u, v]);
            if i < high && j < around {
                let at = i * (around + 1) + j;
                let below = at + around + 1;
                shape
                    .3
                    .extend([at, at + 1, below, at + 1, below + 1, below]);
            }
        }
    }
    shape
}

fn item(mesh: MeshKind, model: Mat4, tint: f32) -> DrawItem {
    DrawItem {
        mesh,
        model,
        material: MaterialData {
            color: Vec3::new(0.5 + tint * 0.5, 0.6, 1.0 - tint * 0.6),
            ..Default::default()
        },
        bones: None,
        face: None,
    }
}

/// Un sol et `count` objets sur 200 m de côté.
fn town(count: usize, shapes: &[MeshKind]) -> Vec<DrawItem> {
    let side = (count as f32).sqrt().ceil();
    let mut items = vec![item(
        MeshKind::Plane,
        Mat4::from_scale(Vec3::splat(220.0)),
        0.2,
    )];
    for n in 0..count {
        let (x, z) = (n as f32 % side, (n as f32 / side).floor());
        let at = Vec3::new(x / side - 0.5, 0.0, z / side - 0.5) * 200.0 + Vec3::Y * 0.8;
        let model = Mat4::from_translation(at) * Mat4::from_scale(Vec3::new(1.2, 1.6, 1.2));
        items.push(item(shapes[n % shapes.len()], model, n as f32 % 7.0 / 7.0));
    }
    items
}

#[test]
#[ignore = "une mesure, pas une vérification"]
fn a_large_place_costs_this_much() {
    let Some(gpu) = gpu() else { return };
    println!("sommet : {} octets", std::mem::size_of::<mesh::Packed>());
    for (name, count, loaded) in [
        ("1 800 formes simples", 1800, false),
        ("200 formes de 24 000 triangles", 200, true),
    ] {
        for effect in [PostEffect::None, PostEffect::Realistic] {
            let options = Options {
                width: 640,
                height: 360,
                effect,
                ..Default::default()
            };
            let mut r = renderer(&gpu, &options);
            let shapes = if loaded {
                let (p, n, uv, i) = detailed();
                let id = r.upload_mesh(&gpu.device, &gpu.queue, &p, &n, &uv, &i);
                vec![MeshKind::Loaded(id.unwrap())]
            } else {
                vec![MeshKind::Cube, MeshKind::Sphere, MeshKind::Cylinder]
            };
            let mut frame = FrameData {
                items: town(count, &shapes),
                ..Default::default()
            };
            frame.environment.sun_color = Vec3::ONE;
            frame.environment.sun_direction = Vec3::new(0.4, 0.8, 0.3);
            let target = gpu.device.create_texture(&wgpu::TextureDescriptor {
                label: None,
                size: wgpu::Extent3d {
                    width: 640,
                    height: 360,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: options.format,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
                view_formats: &[],
                texture_binding_view_dimension: None,
            });
            let view = target.create_view(&Default::default());
            let mut times = Vec::new();
            for n in 0..13 {
                let a = n as f32 * 0.02;
                frame.camera = Camera {
                    eye: Vec3::new(0.0, 2.0, 30.0),
                    target: Vec3::new(a.sin() * 10.0, 1.5, 30.0 - a.cos() * 10.0),
                    ..engine_core::demo::camera()
                };
                let start = Instant::now();
                r.render(&gpu.device, &gpu.queue, &view, &frame);
                gpu.device
                    .poll(wgpu::PollType::wait_indefinitely())
                    .unwrap();
                times.push(start.elapsed().as_secs_f64() * 1000.0);
            }
            // La première image prépare les programmes ; celle du milieu des autres est la plus honnête.
            times.remove(0);
            times.sort_by(f64::total_cmp);
            println!(
                "{name}, {effect:?} : {:.1} ms par image, {} appels, {} triangles",
                times[times.len() / 2],
                r.draw_calls(),
                r.triangles()
            );
        }
    }
}
