//! Les peaux pliées par un squelette (14q) : la carte graphique doit donner la même image que le même
//! personnage plié par le processeur, dans tous les styles, avec son ombre, son contour et sa matière.

mod common;

use common::{Gpu, Image, Options, capture, gpu, renderer};
use engine_assets::mannequin::mannequin_glb;
use engine_assets::{Bundle, Limits, ModelData, decode_model};
use engine_core::camera::{Camera, Projection};
use engine_core::frame::{
    DrawItem, Environment, FrameData, MaterialData, MeshId, MeshKind, ModelPiece, srgb,
};
use engine_core::glam::{Affine3A, Mat4, Quat, Vec3};
use engine_core::human::{ARM, FOREARM, PARTS, SHIN, THIGH, part};
use engine_core::matter::{Matter, MatterKind};
use engine_core::rig::{BoneRows, from_rows, rows};
use engine_render::{PostEffect, Renderer};

fn mannequin() -> ModelData {
    decode_model(&mannequin_glb(false), Bundle::new(), Limits::default()).expect("mannequin")
}

/// Il court : un genou levé, l'autre jambe derrière, les coudes pliés.
fn running(model: &ModelData) -> Vec<BoneRows> {
    let skeleton = model.skeleton.as_ref().expect("un squelette");
    let human = skeleton.rig.human.as_ref().expect("un humain");
    let mut turns = [Quat::IDENTITY; PARTS];
    for left in [true, false] {
        let k = if left { 1.0 } else { -1.0 };
        turns[part(THIGH, left)] = Quat::from_rotation_x(-0.35 - 0.7 * k);
        turns[part(SHIN, left)] = Quat::from_rotation_x(1.0 + 0.3 * k);
        turns[part(ARM, left)] = Quat::from_rotation_x(0.7 * k);
        turns[part(FOREARM, left)] = Quat::from_rotation_x(-1.4);
    }
    let moved = human.moved(&turns, Vec3::ZERO);
    (skeleton.rig.bones.iter().zip(skeleton.standing.iter()))
        .map(|(bone, stand)| {
            let part = usize::from(human.follows[usize::from(bone.joint)]);
            rows(&(moved[part] * from_rows(stand)))
        })
        .collect()
}

/// Le même personnage, plié ici, sommet par sommet : une forme ordinaire.
fn frozen(
    gpu: &Gpu,
    renderer: &mut Renderer,
    model: &ModelData,
    bones: &[BoneRows],
) -> Vec<MeshId> {
    let bones: Vec<Affine3A> = bones.iter().map(from_rows).collect();
    (model.parts.iter())
        .map(|part| {
            let mut positions = Vec::new();
            let mut normals = Vec::new();
            for ((p, n), [slots, weights]) in
                (part.positions.iter().zip(&part.normals)).zip(&part.grips)
            {
                let mut m = [[0.0f32; 4]; 3];
                for (slot, w) in slots.iter().zip(weights) {
                    let row = rows(&bones[usize::from(*slot)]);
                    for (a, b) in m.as_flattened_mut().iter_mut().zip(row.as_flattened()) {
                        *a += b * f32::from(*w) / 255.0;
                    }
                }
                let m = from_rows(&m);
                positions.push(m.transform_point3((*p).into()).to_array());
                let n = m.matrix3.inverse().transpose() * Vec3::from(*n);
                normals.push(n.normalize().to_array());
            }
            renderer
                .upload_mesh(
                    &gpu.device,
                    &gpu.queue,
                    &positions,
                    &normals,
                    &part.uvs,
                    &part.indices,
                )
                .expect("forme envoyée")
        })
        .collect()
}

fn place() -> Mat4 {
    Mat4::from_scale_rotation_translation(
        Vec3::new(1.1, 1.0, 1.1),
        Quat::from_rotation_y(0.7),
        Vec3::new(-0.2, 0.05, 0.0),
    )
}

fn frame(items: Vec<DrawItem>, outlined: Vec<DrawItem>, bones: Vec<BoneRows>) -> FrameData {
    let mut all = vec![DrawItem {
        model: Mat4::from_scale(Vec3::new(5.0, 1.0, 5.0)),
        mesh: MeshKind::Plane,
        material: MaterialData {
            color: srgb(150, 170, 150),
            ..Default::default()
        },
        bones: None,
        face: None,
    }];
    all.extend(items);
    FrameData {
        camera: Camera::new(
            Vec3::new(1.2, 1.6, 3.4),
            Vec3::new(0.0, 0.9, 0.0),
            Projection::perspective(38.0),
        ),
        environment: Environment {
            ambient: Vec3::splat(0.35),
            sun_direction: Vec3::new(0.6, 1.0, 0.7),
            sun_color: Vec3::splat(0.75),
            soft: 0.0,
        },
        items: all,
        outlined,
        bones,
        time: 1.0,
        ..Default::default()
    }
}

fn items(pieces: &[ModelPiece], place: Mat4, bones: Option<u32>) -> Vec<DrawItem> {
    (pieces.iter())
        .map(|p| DrawItem {
            model: place,
            mesh: MeshKind::Loaded(p.mesh),
            material: p.material,
            bones,
            face: None,
        })
        .collect()
}

/// Part des points qui diffèrent nettement.
fn apart(a: &Image, b: &Image) -> f32 {
    let far = |(a, b): (&[u8; 4], &[u8; 4])| {
        (a.iter().zip(b)).any(|(&x, &y)| (i32::from(x) - i32::from(y)).abs() > 12)
    };
    a.pixels.iter().zip(&b.pixels).filter(|p| far(*p)).count() as f32 / a.pixels.len() as f32
}

#[test]
fn the_graphics_card_bends_a_skin_like_the_processor() {
    let Some(gpu) = gpu() else {
        return;
    };
    let model = mannequin();
    let bones = running(&model);
    let standing = &model.skeleton.as_ref().unwrap().standing;
    // Un autre personnage passe avant : les os du coureur ne commencent pas à zéro.
    let all = [&standing[..], &bones].concat();
    let first = standing.len() as u32;
    let water = Matter::new(MatterKind::Water, [50, 50, 50]);
    let lava = Matter::new(MatterKind::Lava, [50, 50, 50]);
    let tests = PostEffect::ALL.map(|e| (e, None)).into_iter().chain([
        (PostEffect::None, water),
        (PostEffect::None, lava),
        (PostEffect::Comics, water),
        (PostEffect::Realistic, lava),
    ]);
    let options = |effect| Options {
        width: 200,
        height: 240,
        effect,
        msaa: 4,
        ..Default::default()
    };
    for (effect, matter) in tests {
        let options = options(effect);
        let mut renderer = renderer(&gpu, &options);
        let uploaded = renderer
            .upload_model(&gpu.device, &gpu.queue, &model)
            .expect("mannequin envoyé");
        let mut pieces = uploaded.pieces.clone();
        // Une surface visible des deux côtés, et une matière vivante.
        pieces[1].material.double_sided = true;
        pieces[2].material.matter = matter;
        let mut still = pieces.clone();
        let meshes = frozen(&gpu, &mut renderer, &model, &bones);
        for (piece, mesh) in still.iter_mut().zip(meshes) {
            piece.mesh = mesh;
        }
        let bent = items(&pieces, place(), Some(first));
        let mut draw = |frame: &FrameData| capture(&gpu, &options, &mut renderer, frame);
        let a = draw(&frame(bent.clone(), bent, all.clone()));
        let still = items(&still, place(), None);
        let b = draw(&frame(still.clone(), still, Vec::new()));
        let share = apart(&a, &b);
        assert!(share < 0.002, "{effect:?} {matter:?} : {share}");
        // Et la pose se voit vraiment : debout, l'image est tout autre.
        let stand = items(&pieces, place(), Some(0));
        let c = draw(&frame(stand.clone(), stand, all.clone()));
        assert!(apart(&a, &c) > 0.02, "{effect:?}");
    }
}

#[test]
fn without_its_bones_a_character_is_drawn_as_it_was_stored() {
    let Some(gpu) = gpu() else {
        return;
    };
    let model = mannequin();
    let options = Options {
        width: 160,
        height: 160,
        ..Default::default()
    };
    let mut renderer = renderer(&gpu, &options);
    let uploaded = renderer
        .upload_model(&gpu.device, &gpu.queue, &model)
        .unwrap();
    let mut without = model.clone();
    without.parts.iter_mut().for_each(|p| p.grips.clear());
    let plain = renderer
        .upload_model(&gpu.device, &gpu.queue, &without)
        .unwrap();
    let mut draw = |pieces: &[ModelPiece], bones, rows: &[BoneRows]| {
        let frame = frame(items(pieces, place(), bones), Vec::new(), rows.to_vec());
        capture(&gpu, &options, &mut renderer, &frame)
    };
    let old = draw(&plain.pieces, None, &[]);
    let mut same =
        |pieces: &[ModelPiece], bones, rows: &[BoneRows]| draw(pieces, bones, rows) == old;
    assert!(same(&uploaded.pieces, None, &[]));
    // Des os absents ou trop peu nombreux : jamais une erreur de la carte graphique.
    let standing = model.skeleton.as_ref().unwrap().standing.clone();
    assert!(same(&uploaded.pieces, Some(0), &standing[..1]));
    assert!(same(&uploaded.pieces, Some(9000), &standing));
    assert!(same(&plain.pieces, Some(0), &standing));
    assert!(!same(&uploaded.pieces, Some(0), &standing));
}

#[test]
fn a_crowd_is_drawn_in_a_few_calls() {
    let Some(gpu) = gpu() else {
        return;
    };
    let model = mannequin();
    let options = Options::default();
    let mut renderer = renderer(&gpu, &options);
    let uploaded = renderer
        .upload_model(&gpu.device, &gpu.queue, &model)
        .unwrap();
    let standing = model.skeleton.as_ref().unwrap().standing.clone();
    // Quarante personnages : plus d'os que la première image des os n'en contient.
    let mut all = Vec::new();
    let mut crowd = Vec::new();
    for n in 0..40 {
        let at = Vec3::new((n % 8) as f32 - 3.5, 0.0, -((n / 8) as f32));
        let place = Mat4::from_translation(at);
        crowd.extend(items(&uploaded.pieces, place, Some(all.len() as u32)));
        all.extend_from_slice(&standing);
    }
    let image = capture(
        &gpu,
        &options,
        &mut renderer,
        &frame(crowd, Vec::new(), all),
    );
    assert_eq!(renderer.draw_calls(), 1 + uploaded.pieces.len());
    assert!(image.covered() > 0.3);
    // Mauvaise peau : refusée, et la forme reste rigide.
    let mesh = uploaded.meshes[0];
    let part = &model.parts[0];
    assert!(
        renderer
            .upload_skin(
                &gpu.device,
                &gpu.queue,
                mesh,
                &part.positions,
                &part.grips[1..]
            )
            .is_err()
    );
}
