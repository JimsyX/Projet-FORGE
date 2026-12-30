//! Les matières faites soi-même (phase 14k-3b), dessinées hors écran puis relues point par point.

mod common;

use common::{Gpu, Image, Options, capture, close, gpu, renderer};
use engine_core::camera::{Camera, Projection};
use engine_core::frame::{DrawItem, Environment, FrameData, MaterialData, MeshKind, srgb};
use engine_core::glam::{Mat4, Vec3};
use engine_core::matter::{Matter, MatterKind};
use engine_core::recipe::{Node, NodeKind, Recipe, RecipeProblem};
use engine_render::{PostEffect, Renderer};

const SIZE: Options = Options {
    width: 200,
    height: 150,
    effect: PostEffect::None,
    intensity: 1.0,
    msaa: 1,
    format: wgpu::TextureFormat::Rgba8UnormSrgb,
};

/// Un nœud : ses valeurs, et ses liens (0 : aucun).
fn node<const N: usize>(id: u8, kind: NodeKind, values: [u32; N], links: [u8; N]) -> Node {
    Node {
        id,
        kind,
        values: values.to_vec(),
        links: links.iter().map(|&l| (l > 0).then_some(l)).collect(),
    }
}

/// Une matière mate d'une seule couleur, avec quelques nœuds en plus.
fn recipe(id: u8, color: u8, more: Vec<Node>) -> Recipe {
    let output = node(
        1,
        NodeKind::Output,
        [0x808080, 0, 0, 100, 0, 50, 100],
        [color, 0, 0, 0, 0, 0, 0],
    );
    Recipe {
        id,
        nodes: std::iter::once(output).chain(more).collect(),
    }
}

/// Un damier rouge et blanc.
fn checks(size: u32) -> Recipe {
    recipe(
        1,
        2,
        vec![
            node(2, NodeKind::Mix, [0xff2020, 0xffffff, 0], [0, 0, 3]),
            node(3, NodeKind::Squares, [size], [0]),
        ],
    )
}

fn cube(matter: Option<MatterKind>, settings: [u8; 3]) -> DrawItem {
    DrawItem {
        model: Mat4::from_scale(Vec3::splat(1.6)),
        mesh: MeshKind::Cube,
        material: MaterialData {
            color: srgb(40, 160, 90),
            matter: matter.map(|kind| Matter::new(kind, settings).expect("matière valable")),
            ..Default::default()
        },
        bones: None,
        face: None,
    }
}

fn frame(items: Vec<DrawItem>) -> FrameData {
    FrameData {
        camera: Camera::new(
            Vec3::new(1.4, 1.6, 3.4),
            Vec3::ZERO,
            Projection::perspective(45.0),
        ),
        environment: Environment {
            ambient: Vec3::splat(0.4),
            sun_direction: Vec3::new(0.3, 1.0, 0.7),
            sun_color: Vec3::splat(0.6),
            soft: 0.0,
        },
        items,
        ..Default::default()
    }
}

fn alone(settings: [u8; 3]) -> FrameData {
    frame(vec![cube(Some(MatterKind::Custom(1)), settings)])
}

struct Studio {
    gpu: Gpu,
    renderer: Renderer,
}

impl Studio {
    fn new(gpu: Gpu) -> Self {
        let renderer = renderer(&gpu, &SIZE);
        Self { gpu, renderer }
    }

    fn with(&mut self, recipes: &[Recipe]) -> &mut Self {
        self.renderer
            .set_recipes(recipes)
            .expect("recettes valables");
        self
    }

    fn shot(&mut self, frame: &FrameData) -> Image {
        capture(&self.gpu, &SIZE, &mut self.renderer, frame)
    }
}

fn changed(a: &Image, b: &Image) -> f32 {
    let n = a.pixels.iter().zip(&b.pixels);
    n.clone().filter(|(a, b)| !close(**a, **b, 6)).count() as f32 / a.pixels.len() as f32
}

fn share(image: &Image, test: impl Fn([u8; 4]) -> bool) -> f32 {
    image.pixels.iter().filter(|p| test(**p)).count() as f32 / image.pixels.len() as f32
}

fn is_red(p: [u8; 4]) -> bool {
    p[0] > 110 && p[1] < p[0] / 2 && p[2] < p[0] / 2
}

fn is_white(p: [u8; 4]) -> bool {
    p[0] > 130 && p[1] > p[0] - 12 && p[2] > p[0] - 12
}

#[test]
fn a_recipe_draws_its_pattern_and_its_settings_reach_it() {
    let Some(gpu) = gpu() else {
        return;
    };
    let mut studio = Studio::new(gpu);
    let checked = studio.with(&[checks(50)]).shot(&alone([50, 50, 0]));
    let (red, white) = (share(&checked, is_red), share(&checked, is_white));
    assert!(red > 0.08 && white > 0.08, "rouge {red}, blanc {white}");
    assert!(
        (red / white - 1.0).abs() < 0.5,
        "rouge {red}, blanc {white}"
    );

    // Les mêmes nœuds, d'autres valeurs : l'image suit, sans nouveau programme.
    let large = studio.with(&[checks(80)]).shot(&alone([50, 50, 0]));
    assert!(changed(&checked, &large) > 0.05);

    // Le réglage A de l'objet fait passer du rouge au blanc.
    let set = recipe(
        1,
        2,
        vec![
            node(2, NodeKind::Mix, [0xff2020, 0xffffff, 0], [0, 0, 3]),
            node(3, NodeKind::SettingA, [], []),
        ],
    );
    studio.with(&[set]);
    let (low, high) = (
        studio.shot(&alone([0, 0, 0])),
        studio.shot(&alone([100, 0, 0])),
    );
    assert!(share(&low, is_red) > 0.2 && share(&low, is_white) < 0.01);
    assert!(share(&high, is_white) > 0.2 && share(&high, is_red) < 0.01);

    // La couleur de l'objet.
    let tint = recipe(1, 2, vec![node(2, NodeKind::Tint, [], [])]);
    let green = studio.with(&[tint]).shot(&alone([0, 0, 0]));
    assert!(share(&green, |p| p[1] > 60 && p[1] > p[0] + 25) > 0.2);
}

#[test]
fn a_photo_keeps_the_recipes() {
    let Some(gpu) = gpu() else {
        return;
    };
    let mut studio = Studio::new(gpu);
    let screen = studio.with(&[checks(50)]).shot(&alone([50, 50, 0]));
    assert!(share(&screen, is_red) > 0.02 && share(&screen, is_white) > 0.02);
    // La photo (et la couverture d'un jeu) est prise par un second moteur de rendu.
    let gpu = &studio.gpu;
    let mut copy = studio.renderer.sharing(
        &gpu.device,
        &gpu.queue,
        SIZE.format,
        SIZE.width,
        SIZE.height,
    );
    let photo = capture(gpu, &SIZE, &mut copy, &alone([50, 50, 0]));
    assert_eq!(changed(&screen, &photo), 0.0);
}

#[test]
fn without_its_recipe_an_object_keeps_its_plain_colour() {
    let Some(gpu) = gpu() else {
        return;
    };
    let mut studio = Studio::new(gpu);
    let simple = studio.shot(&frame(vec![cube(None, [0; 3])]));
    assert_eq!(studio.shot(&alone([50, 50, 50])).pixels, simple.pixels);
    let made = studio.with(&[checks(50)]).shot(&alone([50, 50, 50]));
    assert!(changed(&simple, &made) > 0.1);

    // Une recette refusée ne change rien.
    let mut wrong = checks(50);
    wrong.nodes[1].links[0] = Some(2);
    let refused = studio.renderer.set_recipes(&[wrong]);
    assert_eq!(refused, Err(RecipeProblem::Loop));
    assert_eq!(studio.shot(&alone([50, 50, 50])).pixels, made.pixels);

    // Retirée : la couleur unie revient.
    let gone = studio.with(&[]).shot(&alone([50, 50, 50]));
    assert_eq!(gone.pixels, simple.pixels);
}

#[test]
fn two_recipes_live_side_by_side_with_the_ready_made_matters() {
    let Some(gpu) = gpu() else {
        return;
    };
    let mut studio = Studio::new(gpu);
    let blue = Recipe {
        id: 8,
        ..recipe(1, 2, vec![node(2, NodeKind::Color, [0x2040ff], [0])])
    };
    let at = |x: f32, kind| {
        let mut item = cube(Some(kind), [55, 40, 0]);
        item.model =
            Mat4::from_translation(Vec3::new(x, 0.0, 0.0)) * Mat4::from_scale(Vec3::splat(0.8));
        item
    };
    let all = frame(vec![
        at(-1.0, MatterKind::Custom(1)),
        at(0.0, MatterKind::Lava),
        at(1.0, MatterKind::Custom(8)),
    ]);
    let image = studio.with(&[checks(50), blue]).shot(&all);
    assert!(
        share(&image, |p| p[2] > 90 && p[2] / 2 > p[0]) > 0.03,
        "bleu"
    );
    assert!(share(&image, is_white) > 0.01, "blanc");
    // L'ordre des objets ne change pas l'image.
    let mut turned = all.clone();
    turned.items.reverse();
    assert!(changed(&image, &studio.shot(&turned)) < 0.001);
}

#[test]
fn opacity_shows_what_is_behind() {
    let Some(gpu) = gpu() else {
        return;
    };
    let mut studio = Studio::new(gpu);
    let mut wall = cube(None, [0; 3]);
    wall.model = Mat4::from_translation(Vec3::new(0.0, 0.0, -2.0))
        * Mat4::from_scale(Vec3::new(9.0, 9.0, 0.2));
    wall.material.color = srgb(255, 230, 40);
    let scene = frame(vec![cube(Some(MatterKind::Custom(1)), [0; 3]), wall]);
    let glass = |opacity: u32| {
        let mut r = recipe(1, 0, vec![]);
        r.nodes[0].values[0] = 0x2040ff;
        r.nodes[0].values[6] = opacity;
        r
    };
    let mut middle = |opacity| {
        let image = studio.with(&[glass(opacity)]).shot(&scene);
        image.at(SIZE.width / 2, SIZE.height / 2)
    };
    let (full, half, none) = (middle(100), middle(50), middle(0));
    assert!(full[2] > full[0] + 60, "{full:?}");
    assert!(
        half[0] > full[0] + 30 && half[0] + 30 < none[0],
        "{full:?} {half:?} {none:?}"
    );
    assert!(none[0] > 150 && none[2] < 90, "{none:?}");
}

#[test]
fn patterns_move_only_when_they_are_told_to() {
    let Some(gpu) = gpu() else {
        return;
    };
    let mut studio = Studio::new(gpu);
    for (kind, values) in [
        (NodeKind::Cloud, vec![50, 60]),
        (NodeKind::Bands, vec![50, 60, 30]),
        (NodeKind::Net, vec![50, 60]),
        (NodeKind::Pulse, vec![60, 100]),
    ] {
        let moving = |speed: u32| {
            let mut values = values.clone();
            values[if kind == NodeKind::Pulse { 0 } else { 1 }] = speed;
            let links = vec![None; values.len()];
            let pattern = Node {
                id: 3,
                kind,
                values,
                links,
            };
            recipe(
                1,
                2,
                vec![
                    node(2, NodeKind::Mix, [0x000000, 0xffffff, 0], [0, 0, 3]),
                    pattern,
                ],
            )
        };
        let mut at = |speed: u32, setting: u8, time: f64| {
            let mut f = alone([0, 0, setting]);
            f.time = time;
            studio.with(&[moving(speed)]).shot(&f)
        };
        let start = at(60, 50, 0.0);
        assert!(changed(&start, &at(60, 50, 0.7)) > 0.05, "{kind:?}");
        // Le mouvement de l'objet ou celui du nœud à zéro : figé.
        assert_eq!(start.pixels, at(60, 0, 0.7).pixels, "{kind:?}");
        assert_eq!(at(0, 50, 0.0).pixels, at(0, 50, 0.7).pixels, "{kind:?}");
    }
}

#[test]
fn relief_and_reflection_change_the_light() {
    let Some(gpu) = gpu() else {
        return;
    };
    let mut studio = Studio::new(gpu);
    let mut look = |shine: u32, blur: u32, force: u32| {
        let mut r = recipe(1, 0, vec![node(2, NodeKind::Cloud, [60, 0], [0, 0])]);
        r.nodes[0].values[2..6].copy_from_slice(&[shine, blur, 0, force]);
        r.nodes[0].links[4] = Some(2);
        studio.with(&[r]).shot(&alone([0; 3]))
    };
    let flat = look(0, 100, 0);
    let bumps = changed(&flat, &look(0, 100, 100));
    assert!(bumps > 0.06, "relief {bumps}");
    let mirror = look(100, 0, 0);
    assert!(changed(&flat, &mirror) > 0.1, "reflet");
    assert!(changed(&mirror, &look(100, 100, 0)) > 0.05, "flou");
}

#[test]
fn every_style_keeps_the_pattern() {
    let Some(gpu) = gpu() else {
        return;
    };
    for effect in [
        PostEffect::Anime,
        PostEffect::Crayon,
        PostEffect::Comics,
        PostEffect::Realistic,
        PostEffect::Monochrome,
    ] {
        let options = Options { effect, ..SIZE };
        let mut renderer = renderer(&gpu, &options);
        let mut seen = Vec::new();
        for opacity in [100, 60] {
            let mut r = checks(50);
            r.nodes[0].values[6] = opacity;
            renderer.set_recipes(&[r]).unwrap();
            seen.push(capture(&gpu, &options, &mut renderer, &alone([50, 50, 0])));
        }
        renderer
            .set_recipes(&[recipe(1, 0, vec![])])
            .expect("matière unie");
        let plain = capture(&gpu, &options, &mut renderer, &alone([50, 50, 0]));
        assert!(changed(&plain, &seen[0]) > 0.05, "{effect:?}");
        assert!(changed(&seen[0], &seen[1]) > 0.02, "{effect:?}");
    }
}

#[test]
fn an_image_is_drawn_again_only_when_it_would_differ() {
    let Some(gpu) = gpu() else {
        return;
    };
    let mut studio = Studio::new(gpu);
    let at = |frame: &FrameData, time: f64| FrameData {
        time,
        ..frame.clone()
    };
    let plain = frame(vec![cube(None, [0; 3])]);
    assert!(studio.renderer.needs_drawing(&plain), "la première image");
    studio.shot(&plain);
    assert!(!studio.renderer.needs_drawing(&at(&plain, 9.0)));

    // Ce qui change dans le moteur de rendu, une seule fois.
    studio.renderer.set_effect(PostEffect::None, 1.0);
    assert!(!studio.renderer.needs_drawing(&plain), "le même effet");
    studio.renderer.set_effect(PostEffect::Monochrome, 1.0);
    assert!(studio.renderer.needs_drawing(&plain));
    studio.renderer.set_effect(PostEffect::None, 1.0);
    studio.shot(&plain);
    studio.with(&[checks(50)]);
    assert!(studio.renderer.needs_drawing(&plain));
    studio.shot(&plain);
    studio.renderer.request_redraw();
    assert!(studio.renderer.needs_drawing(&plain));
    studio.renderer.resize(&studio.gpu.device, 100, 80);
    studio
        .renderer
        .resize(&studio.gpu.device, SIZE.width, SIZE.height);
    studio.shot(&plain);

    // Les matières : seules celles qui bougent, et seulement si leur objet les fait bouger.
    let ready = |kind, movement| frame(vec![cube(Some(kind), [50, 50, movement])]);
    for (kind, movement, moves) in [
        (MatterKind::Water, 50, true),
        (MatterKind::Water, 0, false),
        (MatterKind::Lava, 1, true),
        (MatterKind::Metal, 100, false),
        (MatterKind::Custom(1), 100, false),
        // Recette absente : l'objet a sa couleur unie.
        (MatterKind::Custom(2), 100, false),
    ] {
        let scene = ready(kind, movement);
        studio.shot(&scene);
        assert!(!studio.renderer.needs_drawing(&scene), "{kind:?}");
        assert_eq!(
            studio.renderer.needs_drawing(&at(&scene, 1.0)),
            moves,
            "{kind:?} {movement}"
        );
    }
    // Une recette qui suit le temps, puis la même à l'arrêt.
    let clouds = |speed| recipe(1, 2, vec![node(2, NodeKind::Cloud, [40, speed], [0, 0])]);
    for (speed, moves) in [(60, true), (0, false)] {
        let scene = ready(MatterKind::Custom(1), 50);
        studio.with(&[clouds(speed)]).shot(&scene);
        assert_eq!(studio.renderer.needs_drawing(&at(&scene, 1.0)), moves);
        // Et ce que dit la réponse est vrai : à l'arrêt, une seconde plus tard, la même image.
        let (now, later) = (studio.shot(&scene), studio.shot(&at(&scene, 1.0)));
        assert_eq!(changed(&now, &later) > 0.0, moves);
    }
}
