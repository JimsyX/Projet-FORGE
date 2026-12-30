//! Le relief des surfaces et la lumière de la peau (14q-3c) : pores, rides et coutures se voient sans un
//! triangle de plus, du bon côté, dans tous les styles.

mod common;

use common::{Gpu, Image, Options, capture, gpu, renderer};
use engine_assets::{ImageData, MaterialInfo, ModelData};
use engine_core::camera::Camera;
use engine_core::frame::{DrawItem, Environment, FrameData, MaterialData, MeshKind};
use engine_core::glam::{Mat4, Vec3};
use engine_render::{PostEffect, Relief, Renderer};

const W: u32 = 96;
const H: u32 = 64;
const ALL: [PostEffect; 5] = [
    PostEffect::None,
    PostEffect::Anime,
    PostEffect::Crayon,
    PostEffect::Comics,
    PostEffect::Realistic,
];

/// Un carré de 2 × 2 face à la caméra, tourné dans son plan, éclairé de côté.
fn frame(material: MaterialData, turn: f32, sun: Vec3) -> FrameData {
    FrameData {
        camera: Camera::flat(2.0),
        environment: Environment {
            ambient: Vec3::splat(0.05),
            sun_direction: sun,
            sun_color: Vec3::splat(0.7),
            soft: 0.0,
        },
        items: vec![DrawItem {
            // Le plan de base, relevé : le haut de son image est en haut.
            model: Mat4::from_rotation_z(turn)
                * Mat4::from_rotation_x(std::f32::consts::FRAC_PI_2)
                * Mat4::from_scale(Vec3::splat(2.0)),
            mesh: MeshKind::Plane,
            material,
            bones: None,
            face: None,
        }],
        ..Default::default()
    }
}

/// Une image de 8 × 8 dont chaque point penche comme `lean` le dit : vers la droite, vers le haut.
fn leaning(lean: impl Fn(usize, usize) -> [u8; 2]) -> Vec<u8> {
    (0..64)
        .flat_map(|i| {
            let [r, g] = lean(i % 8, i / 8);
            [r, g, 200, 255]
        })
        .collect()
}

fn with_relief(renderer: &mut Renderer, gpu: &Gpu, rgba: &[u8], strength: f32) -> MaterialData {
    let relief = Relief {
        width: 8,
        height: 8,
        rgba,
        strength,
    };
    let sent = renderer.upload_surface(&gpu.device, &gpu.queue, None, Some(relief));
    MaterialData {
        texture: Some(sent.expect("relief envoyé")),
        color: Vec3::splat(0.5),
        ..Default::default()
    }
}

/// La clarté autour d'un point du carré ; x et y de -1 à 1, y vers le haut.
fn light(image: &Image, x: f32, y: f32) -> i32 {
    let half = H as f32 / 2.0;
    let (cx, cy) = (W as f32 / 2.0 + x * half, half - y * half);
    let mut sum = 0;
    for j in 0..5 {
        for i in 0..5 {
            let p = image.at(cx as u32 + i - 2, cy as u32 + j - 2);
            sum += p[..3].iter().map(|&c| i32::from(c)).sum::<i32>();
        }
    }
    sum / 75
}

#[test]
fn a_relief_catches_the_light_on_the_right_side() {
    let Some(gpu) = gpu() else {
        return;
    };
    // À gauche de l'image, la surface penche vers la droite ; à droite, vers la gauche : une vallée.
    let valley = leaning(|x, _| if x < 4 { [200, 128] } else { [56, 128] });
    // En bas de l'image, elle penche vers le haut ; en haut, vers le bas.
    let ditch = leaning(|_, y| if y < 4 { [128, 56] } else { [128, 200] });
    let (from_right, from_top) = (Vec3::new(1.0, 0.0, 1.0), Vec3::new(0.0, 1.0, 1.0));
    let quarter = std::f32::consts::FRAC_PI_2;
    for effect in ALL {
        let options = Options {
            width: W,
            height: H,
            effect,
            ..Default::default()
        };
        let mut r = renderer(&gpu, &options);
        let valley = with_relief(&mut r, &gpu, &valley, 1.0);
        let ditch = with_relief(&mut r, &gpu, &ditch, 1.0);
        let mut shot = |m, turn, sun| capture(&gpu, &options, &mut r, &frame(m, turn, sun));

        let a = shot(valley, 0.0, from_right);
        assert!(
            light(&a, -0.5, 0.0) > light(&a, 0.5, 0.0) + 15,
            "{effect:?}"
        );
        // Le soleil dans l'axe de la vallée : ses deux côtés se valent.
        let b = shot(valley, 0.0, from_top);
        assert!(
            (light(&b, -0.5, 0.0) - light(&b, 0.5, 0.0)).abs() < 12,
            "{effect:?}"
        );
        let c = shot(ditch, 0.0, from_top);
        assert!(
            light(&c, 0.0, -0.5) > light(&c, 0.0, 0.5) + 15,
            "{effect:?}"
        );
        // Un quart de tour : la gauche de l'image se retrouve en bas, et penche vers le haut.
        let d = shot(valley, quarter, from_top);
        assert!(
            light(&d, 0.0, -0.5) > light(&d, 0.0, 0.5) + 15,
            "{effect:?}"
        );
    }
}

#[test]
fn a_flat_relief_changes_nothing_and_its_strength_counts() {
    let Some(gpu) = gpu() else {
        return;
    };
    let options = Options::default();
    let mut r = renderer(&gpu, &options);
    let plain = MaterialData {
        color: Vec3::splat(0.5),
        ..Default::default()
    };
    let flat = with_relief(&mut r, &gpu, &leaning(|_, _| [128, 128]), 1.0);
    let bumps = leaning(|x, _| if x < 4 { [180, 128] } else { [76, 128] });
    let [none, soft, hard, broken] =
        [0.0, 0.5, 1.5, f32::NAN].map(|s| with_relief(&mut r, &gpu, &bumps, s));
    let sun = Vec3::new(1.0, 0.0, 1.0);
    let mut shot = |m| capture(&gpu, &options, &mut r, &frame(m, 0.3, sun));
    let bare = shot(plain);
    assert!(bare.pixels == shot(flat).pixels, "un relief plat");
    assert!(bare.pixels == shot(none).pixels, "un relief sans force");
    let mut contrast = |m| {
        let image = shot(m);
        light(&image, -0.5, -0.2) - light(&image, 0.5, 0.2)
    };
    let (soft, hard, broken) = (contrast(soft), contrast(hard), contrast(broken));
    assert!(soft > 5 && hard > soft + 10, "{soft} {hard}");
    assert!(broken > soft && broken < hard, "force illisible : normale");
}

#[test]
fn from_far_away_a_fine_relief_fades() {
    let Some(gpu) = gpu() else {
        return;
    };
    let options = Options::default();
    let mut r = renderer(&gpu, &options);
    // Un point sur deux penche de l'autre côté ; répété, chaque point de l'écran en couvre beaucoup.
    let checks = leaning(|x, y| {
        if (x + y) % 2 == 0 {
            [255, 128]
        } else {
            [1, 128]
        }
    });
    let material = with_relief(&mut r, &gpu, &checks, 1.0);
    let mut far = frame(material, 0.0, Vec3::new(1.0, 0.0, 1.0));
    far.items[0].model *= Mat4::from_scale(Vec3::splat(0.05));
    let image = capture(&gpu, &options, &mut r, &far);
    let shown: Vec<i32> = (0..3)
        .map(|i| i32::from(image.at(W / 2 - 1 + i, H / 2)[0]))
        .collect();
    assert!(
        shown.iter().max().unwrap() - shown.iter().min().unwrap() < 12,
        "pas de grésillement : {shown:?}"
    );
}

/// Sur la peau, la lumière dépasse un peu le bord de l'ombre, et y rougit.
#[test]
fn light_goes_a_little_through_the_skin() {
    let Some(gpu) = gpu() else {
        return;
    };
    // Le soleil rase le carré, juste derrière.
    let behind = Vec3::new(1.0, 0.0, -0.08);
    for effect in [PostEffect::None, PostEffect::Realistic] {
        let options = Options {
            width: W,
            height: H,
            effect,
            ..Default::default()
        };
        let mut r = renderer(&gpu, &options);
        let mut seen = |skin| {
            let material = MaterialData {
                color: Vec3::splat(0.6),
                specular: 0.0,
                skin,
                ..Default::default()
            };
            let image = capture(&gpu, &options, &mut r, &frame(material, 0.0, behind));
            image.at(W / 2, H / 2).map(i32::from)
        };
        let (plain, skin) = (seen(false), seen(true));
        assert!((plain[0] - plain[2]).abs() < 6, "{effect:?} {plain:?}");
        assert!(skin[0] > plain[0] + 15, "{effect:?} {plain:?} {skin:?}");
        assert!(skin[0] > skin[2] + 10, "{effect:?} {skin:?}");
    }
}

/// Un modèle garde son relief quand sa forme change, et deux matériaux pareils ne l'envoient qu'une fois.
#[test]
fn a_model_brings_its_relief_and_keeps_it() {
    let Some(gpu) = gpu() else {
        return;
    };
    let picture = |right: u8| ImageData {
        width: 8,
        height: 8,
        pixels: leaning(|_, _| [right, 128]),
    };
    let mut model: ModelData = engine_assets::decode_model(
        &engine_assets::mannequin::mannequin_with_face_glb(false),
        engine_assets::Bundle::new(),
        engine_assets::Limits::default(),
    )
    .expect("mannequin");
    model.images = vec![picture(128), picture(220)];
    for (i, material) in model.materials.iter_mut().enumerate() {
        *material = MaterialInfo {
            base_color_image: Some(0),
            relief_image: (i < 2).then_some(1),
            skin: i == 0,
            ..*material
        };
    }
    for part in &mut model.parts {
        part.uvs.resize(part.positions.len(), [0.5, 0.5]);
    }
    let mut r = renderer(&gpu, &Options::default());
    let mut live = r
        .upload_model(&gpu.device, &gpu.queue, &model)
        .expect("un modèle");
    let used = |i: usize| model.parts.iter().any(|p| p.material == Some(i));
    let kinds = usize::from(used(0) || used(1)) + usize::from((2..9).any(used));
    assert_eq!(live.textures.len(), kinds);
    let skins = live.pieces.iter().filter(|p| p.material.skin).count();
    assert!(skins > 0, "la peau est reconnue");

    let held = r.loaded_stats();
    let before: Vec<_> = live.pieces.iter().map(|p| p.material.texture).collect();
    let mut light = model.clone();
    light.images.clear();
    for m in &mut light.materials {
        (m.base_color_image, m.relief_image) = (None, None);
    }
    r.reshape_model(&gpu.device, &gpu.queue, &mut live, &light)
        .expect("la nouvelle forme");
    let after: Vec<_> = live.pieces.iter().map(|p| p.material.texture).collect();
    assert_eq!(before, after);
    r.reshape_model(&gpu.device, &gpu.queue, &mut live, &model)
        .expect("avec ses images");
    assert_eq!(r.loaded_stats(), held, "les anciennes images sont libérées");
}

/// 14q-3c-2 : des cheveux noirs restent noirs. Une surface terne renvoie moins de lumière qu'une autre, et jamais plus.
#[test]
fn a_dull_surface_shines_less() {
    let Some(gpu) = gpu() else {
        return;
    };
    // Le soleil dans le dos de la caméra : le reflet revient droit vers elle.
    let sun = Vec3::new(0.0, 0.0, 1.0);
    for effect in ALL {
        let options = Options {
            width: W,
            height: H,
            effect,
            ..Default::default()
        };
        let mut r = renderer(&gpu, &options);
        let mut center = |color: f32, dull: f32| {
            let material = MaterialData {
                color: Vec3::splat(color),
                specular: 0.3,
                shininess: 12.0,
                dull,
                ..Default::default()
            };
            light(
                &capture(&gpu, &options, &mut r, &frame(material, 0.0, sun)),
                0.0,
                0.0,
            )
        };
        let [shiny, half, dull] = [0.0, 0.5, 1.0].map(|d| center(0.01, d));
        assert!(
            shiny >= half && half >= dull,
            "{effect:?} {shiny} {half} {dull}"
        );
        // Les styles dessinés font leurs propres reflets, en aplats ; les deux autres suivent la surface.
        if matches!(effect, PostEffect::None | PostEffect::Realistic) {
            assert!(shiny > dull + 40, "{effect:?} {shiny} {dull}");
            assert!(dull < 40, "{effect:?} {dull}");
        }
    }
}
