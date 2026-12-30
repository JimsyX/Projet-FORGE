//! Les matières vivantes (phase 14k-3), dessinées hors écran puis relues point par point.

mod common;

use common::{Gpu, Image, Options, background, capture, close, gpu, renderer};
use engine_core::camera::{Camera, Projection};
use engine_core::frame::{DrawItem, Environment, FrameData, MaterialData, MeshKind, srgb};
use engine_core::glam::{Mat4, Vec3};
use engine_core::matter::{Matter, MatterKind};
use engine_render::PostEffect;

const STYLES: [PostEffect; 5] = [
    PostEffect::None,
    PostEffect::Anime,
    PostEffect::Crayon,
    PostEffect::Comics,
    PostEffect::Realistic,
];

fn options(effect: PostEffect) -> Options {
    Options {
        width: 120,
        height: 90,
        effect,
        ..Default::default()
    }
}

/// Une image plus fine, où se voient les plus petits détails.
fn sharp() -> Options {
    Options {
        width: 320,
        height: 240,
        ..Default::default()
    }
}

fn plain(position: Vec3, size: Vec3, color: Vec3) -> DrawItem {
    DrawItem {
        model: Mat4::from_translation(position) * Mat4::from_scale(size),
        mesh: MeshKind::Cube,
        material: MaterialData {
            color,
            ..Default::default()
        },
        bones: None,
        face: None,
    }
}

fn made_of(kind: MatterKind, settings: [u8; 3], mut item: DrawItem) -> DrawItem {
    item.material.matter = Some(Matter::new(kind, settings).expect("matière valable"));
    item
}

fn frame(items: Vec<DrawItem>) -> FrameData {
    FrameData {
        camera: Camera::new(
            Vec3::new(0.0, 1.5, 4.0),
            Vec3::ZERO,
            Projection::perspective(45.0),
        ),
        environment: Environment {
            ambient: Vec3::splat(0.3),
            sun_direction: Vec3::new(0.3, 1.0, 0.4),
            sun_color: Vec3::splat(0.6),
            soft: 0.0,
        },
        items,
        ..Default::default()
    }
}

/// Un cube de cette matière au centre de l'image.
fn alone(kind: MatterKind, settings: [u8; 3]) -> FrameData {
    let color = match kind {
        MatterKind::Water => srgb(40, 130, 210),
        MatterKind::Lava => srgb(255, 84, 20),
        MatterKind::Hologram => srgb(60, 220, 255),
        MatterKind::Metal | MatterKind::Custom(_) => srgb(190, 196, 206),
    };
    frame(vec![made_of(
        kind,
        settings,
        plain(Vec3::ZERO, Vec3::splat(1.6), color),
    )])
}

/// Part des points qui diffèrent nettement.
fn changed(a: &Image, b: &Image) -> f32 {
    let n = a
        .pixels
        .iter()
        .zip(&b.pixels)
        .filter(|(a, b)| !close(**a, **b, 6))
        .count();
    n as f32 / a.pixels.len() as f32
}

fn center(image: &Image) -> [u8; 4] {
    image.at(image.width / 2, image.height / 2)
}

/// Un appareil photo : le même moteur de rendu sert à toutes les images d'un style (ses programmes
/// ne sont préparés qu'une fois).
fn camera(gpu: &Gpu, effect: PostEffect) -> impl FnMut(&FrameData) -> Image {
    camera_with(gpu, options(effect))
}

fn camera_with(gpu: &Gpu, options: Options) -> impl FnMut(&FrameData) -> Image {
    let mut renderer = renderer(gpu, &options);
    move |frame| capture(gpu, &options, &mut renderer, frame)
}

#[test]
fn each_setting_changes_what_we_see() {
    let Some(gpu) = gpu() else {
        return;
    };
    let mut shot = camera_with(&gpu, sharp());
    let mut looks: Vec<Image> = Vec::new();
    for kind in MatterKind::ALL {
        let mut middle = alone(kind, [60, 50, 50]);
        middle.time = 1.5;
        let usual = shot(&middle);
        assert!(usual.covered() > 0.15, "{kind:?} se voit");
        for (n, other) in [[0, 50, 50], [60, 0, 50], [60, 50, 0]]
            .into_iter()
            .enumerate()
        {
            let mut f = alone(kind, other);
            f.time = 1.5;
            let share = changed(&usual, &shot(&f));
            assert!(share > 0.01, "{kind:?}, réglage {n} : {share}");
        }
        for other in &looks {
            assert!(changed(&usual, other) > 0.1, "deux matières se ressemblent");
        }
        looks.push(usual);
    }
}

#[test]
fn a_matter_moves_with_the_game_time_unless_its_speed_is_zero() {
    let Some(gpu) = gpu() else {
        return;
    };
    let mut shot = camera(&gpu, PostEffect::None);
    for kind in MatterKind::ALL {
        let mut at = |speed: u8, time: f64| {
            let mut f = alone(kind, [60, 50, speed]);
            f.time = time;
            shot(&f)
        };
        // Même instant, même image : une partie rejouée se ressemble au point près.
        assert_eq!(at(50, 2.0), at(50, 2.0), "{kind:?}");
        assert_eq!(at(0, 0.0), at(0, 9.0), "{kind:?} figée");
        let share = changed(&at(50, 1.0), &at(50, 2.0));
        if kind.moves() {
            assert!(share > 0.02, "{kind:?} bouge : {share}");
        } else {
            assert_eq!(share, 0.0, "{kind:?} ne bouge pas");
        }
    }
}

#[test]
fn water_and_holograms_let_us_see_what_is_behind() {
    let Some(gpu) = gpu() else {
        return;
    };
    let red = plain(Vec3::new(0.0, 0.0, -1.6), Vec3::splat(1.0), srgb(255, 0, 0));
    for effect in STYLES {
        let mut shot = camera(&gpu, effect);
        for kind in MatterKind::ALL {
            // `see` : la transparence de l'eau et de l'hologramme.
            let mut red_seen = |see: u8, with_red: bool| {
                let mut f = alone(kind, [30, see, 0]);
                if with_red {
                    f.items.push(red);
                }
                i32::from(center(&shot(&f))[0])
            };
            let through = red_seen(100, true) - red_seen(100, false);
            if kind.see_through() {
                assert!(through > 25, "{effect:?} {kind:?} : {through}");
                let less = red_seen(0, true) - red_seen(0, false);
                assert!(less < through, "{effect:?} {kind:?} : {less} < {through}");
            } else {
                assert_eq!(through, 0, "{effect:?} {kind:?} est opaque");
            }
        }
    }
}

#[test]
fn what_is_seen_through_does_not_depend_on_the_order_of_creation() {
    let Some(gpu) = gpu() else {
        return;
    };
    let glass = |z: f32, color| {
        made_of(
            MatterKind::Hologram,
            [0, 60, 0],
            plain(Vec3::new(0.0, 0.0, z), Vec3::new(1.4, 1.4, 0.2), color),
        )
    };
    let water = made_of(
        MatterKind::Water,
        [40, 60, 0],
        plain(
            Vec3::new(0.0, -0.8, 0.0),
            Vec3::new(4.0, 0.2, 4.0),
            srgb(40, 130, 210),
        ),
    );
    let items = [
        glass(0.8, srgb(255, 60, 60)),
        glass(-0.8, srgb(60, 255, 60)),
        water,
        plain(Vec3::new(0.3, 0.0, 0.0), Vec3::splat(0.4), Vec3::ONE),
    ];
    for effect in STYLES {
        let mut shot = camera(&gpu, effect);
        let one = shot(&frame(items.to_vec()));
        let mut turned = items.to_vec();
        turned.reverse();
        assert_eq!(one, shot(&frame(turned)), "{effect:?}");
        // Le rouge est devant : il l'emporte sur le vert.
        let mut only = items.to_vec();
        only.truncate(2);
        let [r, g, ..] = center(&shot(&frame(only)));
        assert!(r > g, "{effect:?} : {r} > {g}");
    }
}

#[test]
fn a_living_object_leaves_the_others_untouched() {
    let Some(gpu) = gpu() else {
        return;
    };
    let left = plain(
        Vec3::new(-1.0, 0.0, 0.0),
        Vec3::splat(0.8),
        srgb(230, 120, 60),
    );
    for effect in [PostEffect::None, PostEffect::Comics] {
        let mut shot = camera(&gpu, effect);
        let mut lonely = frame(vec![left]);
        let sunny = shot(&lonely);
        lonely.environment.sun_color = Vec3::ZERO;
        let shaded = shot(&lonely);
        for kind in MatterKind::ALL {
            let mut both = lonely.clone();
            both.items.push(made_of(
                kind,
                [50, 50, 50],
                plain(Vec3::new(1.0, 0.0, 0.0), Vec3::splat(0.6), Vec3::ONE),
            ));
            let seen = shot(&both);
            for y in 0..seen.height {
                for x in 0..seen.width / 2 {
                    assert_eq!(
                        seen.at(x, y),
                        shaded.at(x, y),
                        "{effect:?} {kind:?} {x},{y}"
                    );
                }
            }
            // La matière partie, le même moteur redonne l'image d'avant.
            assert_eq!(shot(&frame(vec![left])), sunny);
        }
    }
}

#[test]
fn only_solid_matters_cast_a_shadow() {
    let Some(gpu) = gpu() else {
        return;
    };
    let floor = plain(
        Vec3::new(0.0, -1.0, 0.0),
        Vec3::new(8.0, 0.1, 8.0),
        srgb(170, 170, 170),
    );
    // Soleil venu de la gauche : l'ombre tombe sur le sol, à droite de l'objet.
    let mut shot = camera(&gpu, PostEffect::Realistic);
    let mut dark = |kind: MatterKind| {
        let mut f = frame(vec![
            floor,
            made_of(
                kind,
                [50, 50, 0],
                plain(Vec3::new(-0.6, 0.3, 0.0), Vec3::splat(0.8), Vec3::ONE),
            ),
        ]);
        f.environment.sun_direction = Vec3::new(-1.0, 1.0, 0.0);
        let image = shot(&f);
        let at = f
            .camera
            .project(Vec3::new(0.65, -0.95, 0.0), 120.0 / 90.0)
            .expect("point visible");
        image.at(
            ((at.x * 0.5 + 0.5) * 120.0) as u32,
            ((0.5 - at.y * 0.5) * 90.0) as u32,
        )[1]
    };
    let (lava, metal) = (dark(MatterKind::Lava), dark(MatterKind::Metal));
    let (water, hologram) = (dark(MatterKind::Water), dark(MatterKind::Hologram));
    assert!(lava.abs_diff(metal) < 6, "{lava} et {metal}");
    assert!(water.abs_diff(hologram) < 6, "{water} et {hologram}");
    assert!(water > lava + 40, "au soleil : {water}, à l'ombre : {lava}");
}

#[test]
fn the_border_of_a_chosen_hologram_stays_a_border() {
    let Some(gpu) = gpu() else {
        return;
    };
    let mut shot = camera(&gpu, PostEffect::None);
    let mut f = alone(MatterKind::Hologram, [0, 100, 0]);
    let before = shot(&f);
    f.outlined = f.items.clone();
    let after = shot(&f);
    let share = changed(&before, &after);
    assert!(share > 0.02, "le contour se voit : {share}");
    // S'il remplissait l'objet (transparent), près d'un tiers de l'image changerait.
    assert!(share < before.covered() * 0.5, "contour plein : {share}");
    assert_eq!(center(&before), center(&after));
}

#[test]
fn a_model_piece_seen_from_behind_and_strange_places_are_harmless() {
    let Some(gpu) = gpu() else {
        return;
    };
    let mut shot = camera(&gpu, PostEffect::None);
    // Une forme sans épaisseur, double face, vue de dessous ; et un objet dont la place est
    // impossible (il ne doit rien casser autour de lui).
    let mut sheet = made_of(
        MatterKind::Water,
        [50, 20, 0],
        plain(Vec3::ZERO, Vec3::splat(2.0), srgb(40, 130, 210)),
    );
    sheet.mesh = MeshKind::Plane;
    sheet.material.double_sided = true;
    let mut f = frame(vec![sheet]);
    f.camera.eye = Vec3::new(0.0, -2.5, 2.0);
    let below = shot(&f);
    assert!(below.covered() > 0.05, "vue de dessous");
    let mut lost = sheet;
    lost.model = Mat4::from_translation(Vec3::splat(f32::NAN));
    f.items.push(lost);
    assert_eq!(shot(&f), below);
    assert_eq!(below.at(0, 0), background());
}
