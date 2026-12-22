//! Scènes de référence comparées au pixel (critère de sortie de la phase 14c) : la scène 3D
//! « objets » et la scène 2D « plan » sont dessinées puis comparées à des images enregistrées
//! dans `tests/reference/`.
//!
//! Deux pilotes ne donnent jamais exactement les mêmes pixels (arrondis, bords des triangles) :
//! on tolère un petit écart par point et une très petite part de points différents. Une vraie
//! régression (une forme qui manque, une lumière fausse, du texte décalé) dépasse largement ces
//! seuils.
//!
//! Pour refaire les images après un changement voulu : `ENGINE_UPDATE_REFERENCE=1 cargo test`.
//! En cas d'échec, l'image obtenue est écrite dans `target/reference/` pour la regarder.

mod common;

use std::path::PathBuf;

use common::{Gpu, Image, Options, capture, draw, gpu, renderer};
use engine_core::frame::FrameData;
use engine_render::{PostEffect, Renderer, UploadedModel};
use engine_scene::{Scene, demo};

const W: u32 = 320;
const H: u32 = 200;
/// Écart toléré par composante (sur 255).
const TOLERANCE: i32 = 8;
/// Part maximale de points au-delà de l'écart toléré.
const MAX_DIFFERING: f32 = 0.01;

fn reference_path(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests/reference")
        .join(format!("{name}.png"))
}

fn write_png(path: &PathBuf, image: &Image) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    let file = std::fs::File::create(path).unwrap();
    let mut encoder = png::Encoder::new(std::io::BufWriter::new(file), image.width, image.height);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header().unwrap();
    writer
        .write_image_data(image.pixels.as_flattened())
        .unwrap();
}

fn read_png(path: &PathBuf) -> Option<Image> {
    let file = std::fs::File::open(path).ok()?;
    let mut decoder = png::Decoder::new(std::io::BufReader::new(file));
    decoder.set_transformations(png::Transformations::EXPAND);
    let mut reader = decoder.read_info().ok()?;
    let mut data = vec![0; reader.output_buffer_size()?];
    let info = reader.next_frame(&mut data).ok()?;
    assert_eq!(
        info.color_type,
        png::ColorType::Rgba,
        "image de référence en RGBA"
    );
    let pixels = data[..info.buffer_size()].as_chunks::<4>().0.to_vec();
    Some(Image {
        width: info.width,
        height: info.height,
        pixels,
    })
}

/// Nombre de points dont une composante s'écarte de plus que la tolérance.
fn differing(a: &Image, b: &Image) -> usize {
    a.pixels
        .iter()
        .zip(&b.pixels)
        .filter(|(a, b)| {
            a.iter()
                .zip(b.iter())
                .any(|(&x, &y)| (i32::from(x) - i32::from(y)).abs() > TOLERANCE)
        })
        .count()
}

fn scene_frame(which: demo::Demo) -> FrameData {
    let mut scene = Scene::new();
    demo::load(&mut scene, which);
    let mut frame = FrameData::default();
    scene.frame(&mut frame);
    frame
}

fn compare(name: &str, which: demo::Demo) {
    let Some(gpu) = gpu() else {
        return;
    };
    let image = draw(&gpu, &options(), &scene_frame(which));
    compare_image(name, &image);
}

fn options() -> Options {
    Options {
        width: W,
        height: H,
        ..Default::default()
    }
}

fn compare_image(name: &str, image: &Image) {
    let path = reference_path(name);
    if std::env::var_os("ENGINE_UPDATE_REFERENCE").is_some() {
        write_png(&path, image);
        eprintln!("image de référence écrite : {}", path.display());
        return;
    }
    let Some(reference) = read_png(&path) else {
        panic!(
            "image de référence absente : {} (ENGINE_UPDATE_REFERENCE=1 pour la créer)",
            path.display()
        );
    };
    assert_eq!(
        (reference.width, reference.height),
        (W, H),
        "taille de la référence"
    );
    let differing = differing(image, &reference);
    let share = differing as f32 / image.pixels.len() as f32;
    if share > MAX_DIFFERING {
        let out = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../target/reference")
            .join(format!("{name}.png"));
        write_png(&out, image);
        panic!(
            "« {name} » diffère de la référence : {differing} points ({:.2} %), image obtenue : {}",
            share * 100.0,
            out.display()
        );
    }
    eprintln!("« {name} » : {differing} points au-delà de l'écart toléré");
}

#[test]
fn the_3d_reference_scene_matches() {
    compare("objets", demo::Demo::Objects);
}

#[test]
fn the_2d_reference_scene_matches() {
    compare("plan", demo::Demo::Flat);
}

/// Envoie la maison d'exemple (un modèle GLB décodé : formes, matériaux, image de briques) et
/// la pose dans la scène « ressources ».
fn house(gpu: &Gpu, renderer: &mut Renderer) -> (UploadedModel, FrameData) {
    let model = engine_assets::decode_model(
        &engine_assets::sample::house_glb(),
        engine_assets::Bundle::new(),
        engine_assets::Limits::default(),
    )
    .expect("maison d'exemple");
    let uploaded = renderer
        .upload_model(&gpu.device, &gpu.queue, &model)
        .expect("maison envoyée");
    assert_eq!(uploaded.pieces.len(), 3);
    assert!(
        uploaded.pieces[0].material.texture.is_some(),
        "les murs ont leur image"
    );
    let mut scene = Scene::new();
    demo::load(&mut scene, demo::Demo::Showcase);
    let placement =
        engine_scene::fit_on_floor(model.bounds.min, model.bounds.max, demo::SHOWCASE_SIZE);
    assert_eq!(scene.spawn_model(&uploaded.pieces, placement).len(), 3);
    let mut frame = FrameData::default();
    scene.frame(&mut frame);
    (uploaded, frame)
}

/// La maison d'exemple, avec ses briques (phase 14d).
#[test]
fn the_textured_reference_scene_matches() {
    let Some(gpu) = gpu() else {
        return;
    };
    let options = options();
    let mut renderer = renderer(&gpu, &options);
    let (uploaded, frame) = house(&gpu, &mut renderer);
    let image = capture(&gpu, &options, &mut renderer, &frame);
    compare_image("ressources", &image);

    // Sans son image, la maison doit être refusée : l'image de surface compte vraiment.
    renderer.remove_texture(uploaded.textures[0]);
    let plain = capture(&gpu, &options, &mut renderer, &frame);
    let share = differing(&image, &plain) as f32 / image.pixels.len() as f32;
    assert!(share > MAX_DIFFERING * 2.0, "écart trop faible : {share}");
}

/// Les styles graphiques (14k-1), à pleine intensité : la maison et la scène « objets ».
#[test]
fn the_styled_reference_scenes_match() {
    let Some(gpu) = gpu() else {
        return;
    };
    let objects = scene_frame(demo::Demo::Objects);
    let mut seen = Vec::new();
    for (effect, on_house) in [
        (PostEffect::Anime, false),
        (PostEffect::Crayon, true),
        (PostEffect::Comics, false),
        (PostEffect::Realistic, true),
    ] {
        let options = Options {
            effect,
            ..options()
        };
        let mut renderer = renderer(&gpu, &options);
        let image = if on_house {
            let (_, frame) = house(&gpu, &mut renderer);
            capture(&gpu, &options, &mut renderer, &frame)
        } else {
            capture(&gpu, &options, &mut renderer, &objects)
        };
        compare_image(&format!("style-{}", effect.id()), &image);
        // Aucun style n'en vaut un autre : la comparaison les distingue tous.
        for other in &seen {
            let share = differing(&image, other) as f32 / image.pixels.len() as f32;
            assert!(share > 0.1, "deux styles trop proches : {share}");
        }
        seen.push(image);
    }
}

#[test]
fn the_comparison_catches_a_missing_object() {
    // Sans la sphère rouge, la scène « objets » doit être refusée : la comparaison n'est pas
    // trop tolérante.
    let Some(gpu) = gpu() else {
        return;
    };
    let options = options();
    let mut frame = scene_frame(demo::Demo::Objects);
    let full = draw(&gpu, &options, &frame);
    frame
        .items
        .retain(|item| item.mesh != engine_core::frame::MeshKind::Sphere || item.material.unlit);
    let without = draw(&gpu, &options, &frame);
    let share = differing(&full, &without) as f32 / full.pixels.len() as f32;
    assert!(share > MAX_DIFFERING * 2.0, "écart trop faible : {share}");
}

/// Les matières vivantes (14k-3), deux secondes après le début : sans style, puis en comics.
#[test]
fn the_living_matters_reference_scene_matches() {
    let Some(gpu) = gpu() else {
        return;
    };
    let mut frame = scene_frame(demo::Demo::Matters);
    frame.time = 2.0;
    let image = draw(&gpu, &options(), &frame);
    compare_image("matieres", &image);
    let comics = Options {
        effect: PostEffect::Comics,
        ..options()
    };
    compare_image("matieres-comics", &draw(&gpu, &comics, &frame));

    // Un réglage de moins, et la comparaison le voit.
    for item in &mut frame.items {
        if let Some(matter) = &mut item.material.matter {
            matter.settings[0] = 0;
        }
    }
    let share =
        differing(&image, &draw(&gpu, &options(), &frame)) as f32 / image.pixels.len() as f32;
    assert!(share > MAX_DIFFERING * 2.0, "écart trop faible : {share}");
}

/// La scène de l'éditeur (14e) : quatre formes posées avec l'éditeur, la sphère choisie.
fn editor_frame(selected: bool) -> FrameData {
    use engine_core::glam::IVec3;
    use engine_scene::editor::{Editor, EditorView, NoAssets, ObjectKind};
    let mut scene = Scene::new();
    demo::load(&mut scene, demo::Demo::Editor);
    let mut editor = Editor::new();
    editor
        .add(ObjectKind::Plane, IVec3::new(-1500, 0, 1000))
        .unwrap();
    editor
        .add(ObjectKind::Cube, IVec3::new(-1500, 0, -500))
        .unwrap();
    let sphere = editor.add(ObjectKind::Sphere, IVec3::new(0, 0, 0)).unwrap();
    let cylinder = editor
        .add(ObjectKind::Cylinder, IVec3::new(1500, 0, -500))
        .unwrap();
    let mut tall = editor.doc().get(cylinder).unwrap().clone();
    tall.size.y = 2000;
    tall.yaw = 30;
    editor.update(tall).unwrap();
    editor.select(selected.then_some(sphere));
    let mut view = EditorView::new();
    view.sync(&editor, &mut scene, &NoAssets, false);
    let mut frame = FrameData::default();
    scene.frame(&mut frame);
    frame
}

#[test]
fn the_editor_reference_scene_matches() {
    let Some(gpu) = gpu() else {
        return;
    };
    let image = draw(&gpu, &options(), &editor_frame(true));
    compare_image("editeur", &image);
    // Sans objet choisi, le contour manque : la comparaison doit le voir.
    let plain = draw(&gpu, &options(), &editor_frame(false));
    assert!(differing(&image, &plain) > 150, "le contour se voit");
}
