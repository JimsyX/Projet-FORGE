//! Les visages et les images découpées (14q-2) : une expression donne la même image que la même peau
//! déplacée par le processeur, chacun garde la sienne, et l'on voit à travers les vides d'une image.

mod common;

use std::sync::Arc;

use common::{Gpu, Image, Options, capture, gpu, renderer};
use engine_assets::mannequin::mannequin_with_face_glb;
use engine_assets::{AlphaMode, Bundle, Limits, ModelData, decode_model};
use engine_core::camera::{Camera, Projection};
use engine_core::face::{Mood, Mouth, Show};
use engine_core::frame::{
    DrawItem, Environment, FaceData, FrameData, MaterialData, MeshKind, ModelPiece, srgb,
};
use engine_core::glam::{Mat4, Vec3};
use engine_core::matter::{Matter, MatterKind};
use engine_core::rig::BoneRows;
use engine_render::{PostEffect, Renderer};

fn mannequin() -> ModelData {
    decode_model(
        &mannequin_with_face_glb(false),
        Bundle::new(),
        Limits::default(),
    )
    .expect("mannequin")
}

fn weights(model: &ModelData, show: Show) -> Arc<[f32]> {
    let face = model.face.as_ref().expect("un visage");
    face.weights(&show).expect("une expression").into()
}

/// Il rit, la bouche grande ouverte.
fn laughing(model: &ModelData) -> Arc<[f32]> {
    let mut show = Show::default();
    show.moods[Mood::Laugh as usize] = 1.0;
    show.mouths[Mouth::A as usize] = 1.0;
    weights(model, show)
}

fn options(effect: PostEffect, msaa: u32) -> Options {
    Options {
        width: 200,
        height: 200,
        effect,
        msaa,
        ..Default::default()
    }
}

/// La tête, vue de près.
fn frame(items: Vec<DrawItem>, bones: Vec<BoneRows>, faces: Vec<FaceData>) -> FrameData {
    FrameData {
        camera: Camera::new(
            Vec3::new(0.12, 1.72, 0.75),
            Vec3::new(0.0, 1.66, 0.0),
            Projection::perspective(28.0),
        ),
        environment: Environment {
            ambient: Vec3::splat(0.35),
            sun_direction: Vec3::new(0.6, 1.0, 0.9),
            sun_color: Vec3::splat(0.75),
            soft: 0.0,
        },
        items,
        bones,
        faces,
        time: 1.0,
        ..Default::default()
    }
}

fn items(pieces: &[ModelPiece], place: Mat4, face: Option<u32>) -> Vec<DrawItem> {
    (pieces.iter())
        .map(|p| DrawItem {
            model: place,
            mesh: MeshKind::Loaded(p.mesh),
            material: p.material,
            bones: Some(0),
            face: face.filter(|_| p.morph),
        })
        .collect()
}

fn one(who: u64, weights: &Arc<[f32]>) -> FaceData {
    FaceData {
        who,
        weights: weights.clone(),
    }
}

fn apart(a: &Image, b: &Image) -> f32 {
    let far = |(a, b): (&[u8; 4], &[u8; 4])| {
        (a.iter().zip(b)).any(|(&x, &y)| (i32::from(x) - i32::from(y)).abs() > 12)
    };
    a.pixels.iter().zip(&b.pixels).filter(|p| far(*p)).count() as f32 / a.pixels.len() as f32
}

#[test]
fn an_expression_is_drawn_like_the_same_skin_moved_by_hand() {
    let Some(gpu) = gpu() else {
        return;
    };
    let model = mannequin();
    let laugh = laughing(&model);
    // La même peau, déplacée une fois pour toutes.
    let mut frozen = model.clone();
    for part in &mut frozen.parts {
        if let Some(morph) = part.morph.take() {
            let mut at = Vec::new();
            morph.moved(&laugh, |_, p, n| at.push((p, n)));
            (part.positions, part.normals) = at.into_iter().unzip();
        }
    }
    let standing = model.skeleton.as_ref().unwrap().standing.to_vec();
    let water = Matter::new(MatterKind::Water, [50, 50, 50]);
    let cases = PostEffect::ALL.map(|e| (e, None)).into_iter();
    for (effect, matter) in cases.chain([(PostEffect::None, water), (PostEffect::Anime, water)]) {
        let options = options(effect, 4);
        let mut renderer = renderer(&gpu, &options);
        let mut send = |model: &ModelData| {
            let sent = renderer.upload_model(&gpu.device, &gpu.queue, model);
            let mut pieces = sent.expect("envoyé").pieces;
            pieces.iter_mut().for_each(|p| p.material.matter = matter);
            pieces
        };
        let (live, still) = (send(&model), send(&frozen));
        let place = Mat4::from_rotation_y(0.2);
        let mut draw = |pieces: &[ModelPiece], face, faces| {
            let all = items(pieces, place, face);
            let mut frame = frame(all.clone(), standing.clone(), faces);
            frame.outlined = all;
            capture(&gpu, &options, &mut renderer, &frame)
        };
        let a = draw(&live, Some(0), vec![one(7, &laugh)]);
        let b = draw(&still, None, Vec::new());
        assert_eq!(apart(&a, &b), 0.0, "{effect:?} {matter:?}");
        // Et l'expression se voit.
        let rest = draw(&live, None, Vec::new());
        assert!(apart(&a, &rest) > 0.002, "{effect:?} {matter:?}");
    }
}

#[test]
fn everyone_keeps_a_face_of_their_own() {
    let Some(gpu) = gpu() else {
        return;
    };
    let model = mannequin();
    let standing = model.skeleton.as_ref().unwrap().standing.to_vec();
    let laugh = laughing(&model);
    let wink = {
        let mut show = Show::default();
        show.moods[Mood::Wink as usize] = 1.0;
        weights(&model, show)
    };
    let options = options(PostEffect::None, 1);
    let mut renderer = renderer(&gpu, &options);
    let sent = renderer
        .upload_model(&gpu.device, &gpu.queue, &model)
        .unwrap();
    let at = |x: f32| Mat4::from_translation(Vec3::new(x, 0.0, 0.0));
    let alone = |renderer: &mut Renderer, x: f32, weights: &Arc<[f32]>| {
        let items = items(&sent.pieces, at(x), Some(0));
        let frame = frame(items, standing.clone(), vec![one(1, weights)]);
        capture(&gpu, &options, renderer, &frame)
    };
    let left = alone(&mut renderer, -0.13, &laugh);
    let right = alone(&mut renderer, 0.13, &wink);
    // Les deux ensemble, et un troisième au repos, caché derrière la caméra.
    let mut both = items(&sent.pieces, at(-0.13), Some(1));
    both.extend(items(&sent.pieces, at(0.13), Some(0)));
    both.extend(items(
        &sent.pieces,
        Mat4::from_translation(Vec3::new(0.0, 0.0, 3.0)),
        None,
    ));
    let faces = vec![one(5, &wink), one(4, &laugh)];
    let image = capture(
        &gpu,
        &options,
        &mut renderer,
        &frame(both, standing.clone(), faces),
    );
    assert_eq!(renderer.faces_shown(), 2);
    let half = |image: &Image, x: std::ops::Range<u32>| -> Vec<[u8; 4]> {
        (0..200)
            .flat_map(|y| x.clone().map(move |x| (x, y)))
            .map(|(x, y)| image.at(x, y))
            .collect()
    };
    assert!(half(&image, 0..90) == half(&left, 0..90));
    assert!(half(&image, 110..200) == half(&right, 110..200));

    // De loin, on ne verrait rien : le visage reste au repos, sans calcul.
    let mut far = frame(
        items(&sent.pieces, at(0.0), Some(0)),
        standing.clone(),
        vec![one(1, &laugh)],
    );
    far.camera.eye.z = 60.0;
    capture(&gpu, &options, &mut renderer, &far);
    assert_eq!(renderer.faces_shown(), 0);

    // Une copie qui ne sert plus rend sa mémoire, et une forme retirée emporte les siennes.
    let (_, _, before) = renderer.loaded_stats();
    for _ in 0..61 {
        capture(&gpu, &options, &mut renderer, &far);
    }
    let (_, _, after) = renderer.loaded_stats();
    assert!(after < before, "{after} {before}");
    far.camera.eye.z = 0.75;
    capture(&gpu, &options, &mut renderer, &far);
    assert_eq!(renderer.faces_shown(), 1);
    renderer.remove_model(&sent);
    assert_eq!(renderer.loaded_stats(), (0, 0, 0));
    // Des expressions d'une autre forme : refusées.
    let mesh = renderer
        .upload_model(&gpu.device, &gpu.queue, &model)
        .unwrap();
    let morph = model.parts.iter().find_map(|p| p.morph.clone()).unwrap();
    let other = (mesh.meshes.iter().zip(&model.parts)).find(|(_, p)| p.morph.is_none());
    assert!(
        renderer
            .upload_shape(*other.unwrap().0, &[], morph)
            .is_err()
    );
}

/// Un carreau de papier découpé en bandes, devant un mur rouge.
fn card(gpu: &Gpu, renderer: &mut Renderer, cut: f32) -> Vec<DrawItem> {
    const SIZE: u32 = 64;
    let pixels: Vec<u8> = (0..SIZE * SIZE)
        .flat_map(|i| [20, 200, 40, if i % SIZE % 16 < 8 { 255 } else { 0 }])
        .collect();
    let texture = renderer
        .upload_texture(&gpu.device, &gpu.queue, SIZE, SIZE, &pixels)
        .unwrap();
    let wall = |z: f32, size: f32, material| DrawItem {
        model: Mat4::from_scale_rotation_translation(
            Vec3::new(size, 1.0, size),
            engine_core::glam::Quat::from_rotation_x(std::f32::consts::FRAC_PI_2),
            Vec3::new(0.0, 0.0, z),
        ),
        mesh: MeshKind::Plane,
        material,
        bones: None,
        face: None,
    };
    vec![
        wall(
            -1.0,
            60.0,
            MaterialData {
                color: srgb(200, 30, 30),
                unlit: true,
                ..Default::default()
            },
        ),
        wall(
            0.0,
            2.0,
            MaterialData {
                texture: Some(texture),
                cut,
                ..Default::default()
            },
        ),
    ]
}

fn facing(items: Vec<DrawItem>, away: f32) -> FrameData {
    FrameData {
        camera: Camera::new(
            Vec3::new(0.0, 0.0, away),
            Vec3::ZERO,
            Projection::perspective(40.0),
        ),
        environment: Environment {
            ambient: Vec3::splat(0.6),
            sun_direction: Vec3::new(0.3, 0.4, 1.0),
            sun_color: Vec3::splat(0.6),
            soft: 0.0,
        },
        items,
        ..Default::default()
    }
}

/// Les parts de vert (le papier) et de rouge (le mur) dans un carré au milieu de l'image.
fn shares(image: &Image, side: u32) -> (f32, f32) {
    let (mut green, mut red) = (0.0, 0.0);
    let from = (image.width - side) / 2;
    for y in from..from + side {
        for x in from..from + side {
            let [r, g, _, _] = image.at(x, y).map(f32::from);
            green += g / (r + g);
            red += r / (r + g);
        }
    }
    let all = (side * side) as f32;
    (green / all, red / all)
}

#[test]
fn a_cut_image_lets_you_see_through() {
    let Some(gpu) = gpu() else {
        return;
    };
    for effect in PostEffect::ALL {
        for msaa in [1, 4] {
            let options = options(effect, msaa);
            let mut renderer = renderer(&gpu, &options);
            let full = card(&gpu, &mut renderer, 0.0);
            let cut = card(&gpu, &mut renderer, 0.5);
            let solid = capture(&gpu, &options, &mut renderer, &facing(full, 3.0));
            let holes = capture(&gpu, &options, &mut renderer, &facing(cut.clone(), 3.0));
            if effect == PostEffect::Monochrome {
                assert!(apart(&solid, &holes) > 0.1);
                continue;
            }
            let (green, _) = shares(&solid, 100);
            assert!(green > 0.65, "{effect:?} {msaa} : plein {green}");
            let (green, red) = shares(&holes, 100);
            assert!(
                (green - red).abs() < 0.12,
                "{effect:?} {msaa} : {green} {red}"
            );
            // De loin, il en reste autant : une chevelure ne s'éclaircit pas.
            let far = capture(&gpu, &options, &mut renderer, &facing(cut, 24.0));
            let (near_it, _) = shares(&far, 8);
            assert!(near_it > 0.35, "{effect:?} {msaa} : de loin {near_it}");
        }
    }
}

#[test]
fn the_shadow_of_a_cut_image_has_holes_too() {
    let Some(gpu) = gpu() else {
        return;
    };
    let options = Options {
        width: 240,
        height: 240,
        ..options(PostEffect::Realistic, 1)
    };
    let shadow = |cut: f32| {
        let mut renderer = renderer(&gpu, &options);
        let mut items = card(&gpu, &mut renderer, cut);
        // Le mur devient un sol clair, éclairé ; le carreau flotte au-dessus, hors de l'image.
        items[0] = DrawItem {
            model: Mat4::from_scale(Vec3::new(30.0, 1.0, 30.0)),
            material: MaterialData {
                color: Vec3::splat(0.8),
                ..Default::default()
            },
            ..items[0]
        };
        items[1].model = Mat4::from_scale_rotation_translation(
            Vec3::new(3.0, 1.0, 3.0),
            Default::default(),
            Vec3::new(0.0, 1.5, 0.0),
        );
        items[1].material.double_sided = true;
        let mut frame = facing(items, 1.0);
        frame.camera = Camera::new(
            Vec3::new(0.0, 1.2, 1.3),
            Vec3::new(0.0, 0.0, 0.0),
            Projection::perspective(60.0),
        );
        frame.environment.sun_direction = Vec3::new(0.05, 1.0, 0.05);
        let image = capture(&gpu, &options, &mut renderer, &frame);
        let dark = |p: &&[u8; 4]| p[1] < 228;
        image.pixels.iter().filter(dark).count() as f32 / image.pixels.len() as f32
    };
    let (full, holes) = (shadow(0.0), shadow(0.5));
    assert!(
        holes > 0.2 * full && holes < 0.8 * full,
        "ombre pleine {full}, découpée {holes}"
    );
}

#[test]
fn only_images_that_really_have_holes_are_cut() {
    let Some(gpu) = gpu() else {
        return;
    };
    let mut renderer = renderer(&gpu, &Options::default());
    let mut cuts = |change: &dyn Fn(&mut ModelData)| -> Vec<f32> {
        let mut model = mannequin();
        change(&mut model);
        let sent = renderer.upload_model(&gpu.device, &gpu.queue, &model);
        (sent.unwrap().pieces.iter())
            .map(|p| p.material.cut)
            .filter(|c| *c > 0.0)
            .collect()
    };
    let alpha = |mode| move |m: &mut ModelData| m.materials[5].alpha = mode;
    assert_eq!(cuts(&|_| ()), [0.5]);
    assert!(cuts(&alpha(AlphaMode::Opaque)).is_empty());
    assert_eq!(cuts(&alpha(AlphaMode::Blend)), [0.25]);
    assert_eq!(cuts(&alpha(AlphaMode::Mask(f32::NAN))), [0.5]);
    // La couleur du matériau compte aussi, et une image pleine ne se découpe pas.
    assert_eq!(cuts(&|m| m.materials[5].base_color[3] = 0.8), [0.625]);
    assert!(cuts(&|m| m.images[0].pixels.fill(255)).is_empty());
}

/// « Mes personnages » (14q-3b) : le corps change pendant qu'on glisse un curseur, sans relire ses images.
#[test]
fn a_new_shape_keeps_the_images_and_looks_like_the_whole_file() {
    let Some(gpu) = gpu() else {
        return;
    };
    let before = mannequin();
    assert!(
        !before.images.is_empty(),
        "le mannequin a des cils découpés"
    );
    let mut after = before.clone();
    for part in &mut after.parts {
        part.positions.iter_mut().for_each(|p| p[0] *= 1.4);
    }
    // Ce que Forge envoie : la nouvelle forme, sans images.
    let mut light = after.clone();
    light.images.clear();
    (light.materials.iter_mut()).for_each(|m| m.base_color_image = None);

    let options = options(PostEffect::None, 4);
    let mut renderer = renderer(&gpu, &options);
    let (device, queue) = (&gpu.device, &gpu.queue);
    let mut live = renderer.upload_model(device, queue, &before).expect("un");
    let whole = renderer.upload_model(device, queue, &after).expect("deux");
    let held = renderer.loaded_stats();
    let standing = before.skeleton.as_ref().unwrap().standing.to_vec();
    let draw = |renderer: &mut Renderer, pieces: &[ModelPiece]| {
        let all = items(pieces, Mat4::from_rotation_y(0.2), None);
        let frame = frame(all, standing.clone(), Vec::new());
        capture(&gpu, &options, renderer, &frame)
    };
    let first = draw(&mut renderer, &live.pieces);
    let wanted = draw(&mut renderer, &whole.pieces);
    assert!(apart(&first, &wanted) > 0.02, "les deux formes diffèrent");
    for _ in 0..3 {
        (renderer.reshape_model(device, queue, &mut live, &light)).expect("la nouvelle forme");
    }
    assert_eq!(apart(&draw(&mut renderer, &live.pieces), &wanted), 0.0);
    // Rien ne s'accumule sur la carte graphique.
    assert_eq!(renderer.loaded_stats(), held);

    // Une image qui vient avec la forme prend la place de l'ancienne, qui est libérée.
    (renderer.reshape_model(device, queue, &mut live, &after)).expect("avec ses images");
    assert_eq!(renderer.loaded_stats(), held);

    // Sans ses expressions, la peau n'est plus coupée en deux : le nombre de morceaux change, pas les images.
    let mut cut = light.clone();
    cut.instances.insert(0, light.instances[0]);
    (renderer.reshape_model(device, queue, &mut live, &cut)).expect("un morceau de plus");
    assert_eq!(live.pieces.len(), whole.pieces.len() + 1);
    assert_eq!(apart(&draw(&mut renderer, &live.pieces), &wanted), 0.0);
    (renderer.reshape_model(device, queue, &mut live, &light)).expect("un de moins");

    // Un autre modèle : refusé, et ce qu'on voyait reste.
    let mut other = light.clone();
    other.materials.pop();
    assert!((renderer.reshape_model(device, queue, &mut live, &other)).is_err());
    assert_eq!(apart(&draw(&mut renderer, &live.pieces), &wanted), 0.0);
    assert_eq!(renderer.loaded_stats(), held);
}
