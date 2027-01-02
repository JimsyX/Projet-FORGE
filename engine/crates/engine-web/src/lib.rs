//! Porte d'entrée WebAssembly du moteur (phases 14a à 14d).
//!
//! Le chargeur `@eco/engine` (TypeScript) appelle [`start_engine`] avec un `<canvas>`, puis
//! [`Engine::frame`] à chaque image (requestAnimationFrame). Le moteur choisit WebGPU si
//! l'appareil le permet, WebGL2 sinon, ou WebGL2 d'office si on le demande.
//!
//! À chaque image : l'horloge mesure le temps écoulé, la boucle à pas fixe dit combien de pas
//! de jeu exécuter (60 par seconde), la scène (ECS) avance d'autant et remplit la description de
//! l'image ([`FrameData`]), que le rendu dessine : 3D, couche 2D, puis passe d'effets.
//!
//! Cinq scènes : « cubes » (1 à 10 000), « objets » (la scène 3D de référence, caméra en
//! orbite), « plan » (la scène 2D de référence), « ressources » (un modèle ou une image importés,
//! phase 14d) et « editeur » (l'éditeur de scène, phase 14e : voir `editor.rs`).
//!
//! Les fichiers importés (14d) sont décodés **par petites étapes** au début de chaque image
//! (quelques millisecondes au plus) : l'animation continue pendant le chargement.
//!
//! Ce crate ne contient rien en dehors de WebAssembly : sur l'ordinateur, il est vide.
#![cfg(target_arch = "wasm32")]

mod editor;
mod map;
mod play;

use std::cell::Cell;
use std::collections::BTreeMap;
use std::rc::Rc;
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};

use engine_assets::{Asset, AssetId, AssetInfo, Assets, Bundle, Limits, Status, decode_model};
use engine_core::caps::{self, Device, GraphicsApi, Quality, QualitySettings};
use engine_core::clock::FrameClock;
use engine_core::demo::cube_model;
use engine_core::face::Mood;
use engine_core::frame::{DrawItem, FrameData, MaterialData, MeshKind, TextureId};
use engine_core::glam::{Quat, Vec2, Vec3};
use engine_core::sharpness::Sharpness;
use engine_core::step::{FixedStep, Smoothed};
use engine_render::{PostEffect, Renderer, supported_sample_count};
use engine_scene::{
    EntityDesc, EntityId, MAX_ENTITIES, Material, Near, Rehearsal, Scene, SceneCamera, Shape,
    Transform, Voice, demo, follow_body, natural_size, show_size, shown_ray, whole_body,
};
use js_sys::{Array, Object, Promise, Reflect, Uint8Array};
use wasm_bindgen::prelude::*;
use web_sys::HtmlCanvasElement;

/// Erreurs remontées au chargeur : un code stable, puis une phrase en français.
fn fail(code: &str, message: impl std::fmt::Display) -> JsError {
    JsError::new(&format!("{code}: {message}"))
}

fn set(target: &Object, key: &str, value: impl Into<JsValue>) {
    let _ = Reflect::set(target, &JsValue::from_str(key), &value.into());
}

/// Un plantage du moteur s'affiche dans la console au lieu d'un simple « unreachable ».
fn install_panic_hook() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        std::panic::set_hook(Box::new(|info| {
            web_sys::console::error_1(&format!("moteur : {info}").into())
        }));
    });
}

#[wasm_bindgen(js_name = engineVersion)]
pub fn engine_version() -> String {
    engine_core::ENGINE_VERSION.to_string()
}

fn read_effect(id: &str) -> Result<PostEffect, JsError> {
    PostEffect::from_id(id).ok_or_else(|| fail("bad-effect", format!("effet inconnu : {id}")))
}

/// Vérification de WebGPU sans canvas : le moteur dessine la scène d'essai hors écran avec
/// WebGPU et renvoie ses pixels (RGBA, sRGB). Sert au diagnostic d'un appareil (« la carte
/// graphique dessine-t-elle juste ? ») et aux tests automatiques, car un navigateur sans écran
/// perd sa carte graphique dès qu'un canvas WebGPU est configuré. `effect` : l'effet d'image à
/// vérifier (aucun par défaut), à pleine intensité. `matter` : la matière vivante du cube, à
/// l'instant zéro (une surface simple par défaut). `recipes` : les matières faites soi-même, si
/// c'en est une.
#[wasm_bindgen(js_name = webgpuSelfTest)]
pub async fn webgpu_self_test(
    width: u32,
    height: u32,
    effect: Option<String>,
    matter: JsValue,
    recipes: JsValue,
) -> Result<Uint8Array, JsError> {
    install_panic_hook();
    let matter = if matter.is_undefined() {
        None
    } else {
        Some(editor::matter_from_js(&matter)?)
    };
    let recipes = if recipes.is_undefined() {
        Vec::new()
    } else {
        editor::recipes_from_js(&recipes)?
    };
    let effect = read_effect(effect.as_deref().unwrap_or(PostEffect::None.id()))?;
    if !wgpu::util::is_browser_webgpu_supported().await {
        return Err(fail(
            "no-gpu",
            "WebGPU n'est pas disponible sur cet appareil",
        ));
    }
    let mut desc = wgpu::InstanceDescriptor::new_without_display_handle();
    desc.backends = wgpu::Backends::BROWSER_WEBGPU;
    let instance = wgpu::Instance::new(desc);
    let adapter = instance
        .request_adapter(&wgpu::RequestAdapterOptions::default())
        .await
        .map_err(|e| fail("no-gpu", format!("aucune carte graphique WebGPU ({e})")))?;
    let (device, queue) = adapter
        .request_device(&wgpu::DeviceDescriptor {
            label: Some("verification"),
            required_limits: wgpu::Limits::downlevel_defaults().using_resolution(adapter.limits()),
            ..Default::default()
        })
        .await
        .map_err(|e| {
            fail(
                "no-device",
                format!("la carte graphique a refusé de démarrer ({e})"),
            )
        })?;
    let size = (width.clamp(1, 1024), height.clamp(1, 1024));
    let cube = FrameData {
        items: vec![DrawItem {
            model: cube_model(0.7),
            mesh: MeshKind::ColorCube,
            material: MaterialData {
                matter,
                ..Default::default()
            },
            bones: None,
            face: None,
        }],
        ..Default::default()
    };
    let format = wgpu::TextureFormat::Rgba8UnormSrgb;
    let mut renderer = Renderer::new(&device, &queue, format, size.0, size.1, 1);
    renderer.set_effect(effect, 1.0);
    renderer
        .set_recipes(&recipes)
        .map_err(editor::recipe_error)?;
    let pixels = capture(&device, &queue, renderer, size, &cube)
        .await
        .map_err(|e| fail("crashed", e))?;
    device.destroy();
    Ok(Uint8Array::from(pixels.as_slice()))
}

/// Prépare le dessin en WebGL2 en demandant la carte la plus puissante : sur un portable qui en a deux, le
/// navigateur prendrait sinon la plus économe. wgpu reçoit ensuite ce même contexte.
fn prefer_strong_card(canvas: &HtmlCanvasElement) {
    let wanted = Object::new();
    set(&wanted, "antialias", false);
    set(&wanted, "powerPreference", "high-performance");
    let _ = canvas.get_context_with_context_options("webgl2", &wanted);
}

/// Démarre le moteur dans `canvas`. `force_webgl2` sert aux tests et aux appareils capricieux ;
/// `mobile` vient de Forge (téléphone ou tablette) et choisit la qualité légère ; `card` : ce que la page sait
/// de la carte graphique, quand WebGPU ne donne pas son nom au moteur.
#[wasm_bindgen(js_name = startEngine)]
pub async fn start_engine(
    canvas: HtmlCanvasElement,
    force_webgl2: bool,
    mobile: bool,
    card: Option<String>,
) -> Result<Engine, JsError> {
    install_panic_hook();
    let webgl2 = force_webgl2 || !wgpu::util::is_browser_webgpu_supported().await;
    let backends = if webgl2 {
        prefer_strong_card(&canvas);
        wgpu::Backends::GL
    } else {
        wgpu::Backends::BROWSER_WEBGPU | wgpu::Backends::GL
    };
    let mut desc = wgpu::InstanceDescriptor::new_without_display_handle();
    desc.backends = backends;
    let instance = wgpu::Instance::new(desc);

    let (css_width, css_height) = (
        canvas.client_width().max(1) as f32,
        canvas.client_height().max(1) as f32,
    );
    let surface = instance
        .create_surface(wgpu::SurfaceTarget::Canvas(canvas.clone()))
        .map_err(|e| {
            fail(
                "no-gpu",
                format!("impossible de dessiner dans la page ({e})"),
            )
        })?;
    let adapter = instance
        .request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            force_fallback_adapter: false,
            compatible_surface: Some(&surface),
            ..Default::default()
        })
        .await
        .map_err(|e| fail("no-gpu", format!("aucune carte graphique utilisable ({e})")))?;

    let info = adapter.get_info();
    let api = match info.backend {
        wgpu::Backend::BrowserWebGpu => GraphicsApi::WebGpu,
        wgpu::Backend::Gl => GraphicsApi::WebGl2,
        _ => GraphicsApi::Other,
    };
    let adapter_name = [
        info.name.as_str(),
        info.driver.as_str(),
        info.driver_info.as_str(),
    ]
    .into_iter()
    .find(|s| !s.trim().is_empty())
    .map(str::to_string)
    .or(card)
    .unwrap_or_default();
    let software =
        info.device_type == wgpu::DeviceType::Cpu || Device::looks_software(&adapter_name);
    let device_info = Device {
        api,
        adapter: adapter_name,
        mobile,
        software,
    };
    let quality = Quality::choose(&device_info);
    let settings = device_info.settings();

    let base = if api == GraphicsApi::WebGl2 {
        wgpu::Limits::downlevel_webgl2_defaults()
    } else {
        wgpu::Limits::downlevel_defaults()
    };
    let (device, queue) = adapter
        .request_device(&wgpu::DeviceDescriptor {
            label: Some("moteur"),
            required_limits: base.using_resolution(adapter.limits()),
            ..Default::default()
        })
        .await
        .map_err(|e| {
            fail(
                "no-device",
                format!("la carte graphique a refusé de démarrer ({e})"),
            )
        })?;

    let errors = Arc::new(AtomicU32::new(0));
    let counter = errors.clone();
    device.on_uncaptured_error(Arc::new(move |error: wgpu::Error| {
        counter.fetch_add(1, Ordering::Relaxed);
        web_sys::console::error_1(&format!("moteur (GPU) : {error}").into());
    }));

    // Carte graphique perdue (pilote redémarré, appareil en veille, mémoire saturée…) : le moteur
    // le signale, et l'interface propose de le redémarrer.
    let lost = Arc::new(AtomicU32::new(0));
    let lost_flag = lost.clone();
    device.set_device_lost_callback(move |reason, message| {
        lost_flag.store(1, Ordering::Relaxed);
        web_sys::console::warn_1(
            &format!("moteur : carte graphique perdue ({reason:?}) {message}").into(),
        );
    });

    let max_texture = device.limits().max_texture_dimension_2d;
    let (width, height) = caps::drawing_size(
        css_width,
        css_height,
        1.0,
        settings.max_pixel_ratio,
        max_texture,
        1.0,
    );
    let surface_caps = surface.get_capabilities(&adapter);
    // Un format d'écran sans sRGB : la passe d'effets du moteur encode elle-même la couleur
    // (`post.wgsl`), comme en WebGPU. En WebGL2, un format sRGB ferait ajouter à wgpu sa propre
    // passe de copie vers la page, à chaque image : un dessin de plus ; et sur l'émulateur Android
    // (WebView 113), rien n'apparaissait avec ce chemin (14h-3). Ici, une simple copie suffit.
    let format = surface_caps
        .formats
        .iter()
        .copied()
        .find(|f| !f.has_srgb_suffix())
        .or_else(|| surface_caps.formats.first().copied())
        .ok_or_else(|| fail("no-gpu", "aucun format d'image accepté par l'écran"))?;
    let config = wgpu::SurfaceConfiguration {
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
        format,
        width,
        height,
        present_mode: wgpu::PresentMode::Fifo,
        desired_maximum_frame_latency: 2,
        alpha_mode: surface_caps
            .alpha_modes
            .first()
            .copied()
            .unwrap_or(wgpu::CompositeAlphaMode::Auto),
        view_formats: vec![],
        color_space: wgpu::SurfaceColorSpace::Auto,
    };
    configure(&canvas, &surface, &device, &config);
    let samples = supported_sample_count(&adapter, settings.msaa);
    let mut renderer = Renderer::new(&device, &queue, format, width, height, samples);
    renderer.set_shadow_size(settings.shadow_size);
    renderer.set_soft_shadows(settings.soft_shadows);
    renderer.set_sketch(settings.sketch);
    let mut scene = Scene::new();
    demo::fill(&mut scene, 1);

    let mut engine = Engine {
        canvas,
        surface,
        device,
        queue,
        config,
        renderer,
        clock: FrameClock::new(),
        device_info,
        quality,
        settings,
        max_texture,
        errors,
        lost,
        skipped: 0,
        css: (css_width, css_height, 1.0),
        sharpness: Sharpness::new(),
        changed: true,
        drawn: 0,
        still: 0,
        just_drew: false,
        refined: false,
        photos: Rc::default(),
        scene,
        step: FixedStep::new(),
        demo: demo::Demo::Cubes(1),
        assets: Assets::new(Limits::for_quality(quality)),
        shown: None,
        wanted: None,
        real: false,
        show_error: None,
        asset_ms: Smoothed::default(),
        editor: engine_scene::editor::Editor::new(),
        angle: engine_scene::Angle::default(),
        floor: demo::Floor::default(),
        editor_view: engine_scene::editor::EditorView::new(),
        map_view: engine_scene::MapView::new(),
        low_walls: false,
        models: editor::EditorModels::default(),
        playing: None,
        moving: None,
        voices: BTreeMap::new(),
        far: None,
        frame: FrameData::default(),
        update_ms: Smoothed::default(),
        performance: web_sys::window().and_then(|w| w.performance()),
    };
    engine.collect();
    Ok(engine)
}

/// Temps laissé à la carte graphique pour rendre une photo : large, car la photo a ses propres
/// programmes de dessin, qu'un appareil lent met des secondes à préparer (plus de 5 s pour la lave sur
/// l'émulateur Android). La page reste libre pendant ce temps.
const PHOTO_PATIENCE_MS: f64 = 30_000.0;

/// L'heure, en millisecondes.
fn now() -> f64 {
    js_sys::Date::now()
}

/// Attend `ms` millisecondes sans bloquer la page.
async fn sleep(ms: i32) {
    let promise = Promise::new(&mut |resolve, _| {
        if let Some(window) = web_sys::window() {
            let _ = window.set_timeout_with_callback_and_timeout_and_arguments_0(&resolve, ms);
        }
    });
    let _ = wasm_bindgen_futures::JsFuture::from(promise).await;
}

/// Dessine la scène hors écran avec `renderer` (déjà à la bonne taille, en Rgba8UnormSrgb)
/// puis relit ses pixels.
async fn capture(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    mut renderer: Renderer,
    (width, height): (u32, u32),
    frame: &FrameData,
) -> Result<Vec<u8>, String> {
    let format = wgpu::TextureFormat::Rgba8UnormSrgb;
    let target = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("photo"),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
        texture_binding_view_dimension: None,
    });
    renderer.render(
        device,
        queue,
        &target.create_view(&Default::default()),
        frame,
    );
    let row = (width * 4).div_ceil(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT)
        * wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("photo:lecture"),
        size: u64::from(row) * u64::from(height),
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut encoder = device.create_command_encoder(&Default::default());
    encoder.copy_texture_to_buffer(
        target.as_image_copy(),
        wgpu::TexelCopyBufferInfo {
            buffer: &buffer,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(row),
                rows_per_image: Some(height),
            },
        },
        wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
    );
    queue.submit([encoder.finish()]);

    // WebGPU prévient tout seul ; WebGL2 a besoin qu'on lui demande où il en est (poll).
    let done: Rc<Cell<Option<Result<(), wgpu::BufferAsyncError>>>> = Rc::new(Cell::new(None));
    let signal = done.clone();
    buffer
        .slice(..)
        .map_async(wgpu::MapMode::Read, move |r| signal.set(Some(r)));
    let started = now();
    loop {
        let _ = device.poll(wgpu::PollType::Poll);
        if let Some(result) = done.take() {
            result.map_err(|e| format!("lecture de la photo impossible ({e})"))?;
            let data = buffer
                .slice(..)
                .get_mapped_range()
                .map_err(|e| format!("lecture de la photo impossible ({e})"))?;
            let mut pixels = Vec::with_capacity((width * height * 4) as usize);
            for y in 0..height as usize {
                let start = y * row as usize;
                pixels.extend_from_slice(&data[start..start + (width * 4) as usize]);
            }
            return Ok(pixels);
        }
        if now() - started > PHOTO_PATIENCE_MS {
            return Err("la carte graphique n'a pas rendu la photo à temps".into());
        }
        sleep(5).await;
    }
}

/// Règle la surface et la taille réelle du canvas (en pixels de l'écran).
fn configure(
    canvas: &HtmlCanvasElement,
    surface: &wgpu::Surface<'static>,
    device: &wgpu::Device,
    config: &wgpu::SurfaceConfiguration,
) {
    canvas.set_width(config.width);
    canvas.set_height(config.height);
    surface.configure(device, config);
}

/// Temps accordé au décodage des fichiers importés, à chaque image (millisecondes).
const ASSET_BUDGET_MS: f64 = 3.0;

/// Sans rien à dessiner pendant autant de tours de boucle (une demi-seconde), l'image est fixe.
const STILL_TURNS: u32 = 30;

/// Ce que montre la scène « ressources ».
enum Shown {
    /// Un modèle 3D, posé au centre sur le sol.
    Model {
        asset: AssetId,
        model: editor::EditorModel,
        /// Ses morceaux dans la scène : de quoi le faire bouger (14p-4).
        entities: Vec<EntityId>,
        /// Sa plus grande mesure dans la scène.
        size: f32,
    },
    /// Une image, sur un panneau debout.
    Image {
        asset: AssetId,
        texture: TextureId,
        size: Vec2,
    },
}

impl Shown {
    fn asset(&self) -> AssetId {
        match self {
            Shown::Model { asset, .. } | Shown::Image { asset, .. } => *asset,
        }
    }
}

/// La taille donnée à un modèle : la même pour tous, ou la sienne (`real`, 14q-3b), dans des limites où on le
/// voit encore en entier.
fn shown_size(model: &editor::EditorModel, real: bool) -> f32 {
    let own = natural_size(&model.shape()) * demo::SHOWCASE_METER;
    if real && own > 0.0 {
        own.clamp(0.2, 1.4 * demo::SHOWCASE_SIZE)
    } else {
        demo::SHOWCASE_SIZE
    }
}

/// Une erreur de ressource pour l'interface : `{ code, message }`.
fn asset_error(code: &str, message: impl std::fmt::Display) -> JsValue {
    let o = Object::new();
    set(&o, "code", code);
    set(&o, "message", message.to_string());
    o.into()
}

/// Ce que l'interface sait d'une ressource.
fn asset_object(info: &AssetInfo, asset: Option<&Asset>) -> JsValue {
    let o = Object::new();
    set(&o, "id", info.id.0);
    set(&o, "name", info.name.as_str());
    set(&o, "kind", info.format.kind().id());
    set(&o, "format", info.format.id());
    set(&o, "status", info.status.id());
    set(&o, "progress", info.progress);
    set(&o, "bytes", info.bytes as f64);
    // L'empreinte du contenu : les scènes désignent les modèles par elle (14e), et Forge garde les
    // fichiers d'origine sous cette clé pour les retrouver et les mettre dans un jeu (14g).
    set(&o, "key", info.key.as_str());
    if let Status::Failed(error) = &info.status {
        set(&o, "error", asset_error(error.code(), error));
    }
    match asset {
        Some(Asset::Image(image)) => {
            set(&o, "width", image.width);
            set(&o, "height", image.height);
        }
        Some(Asset::Model(model)) => {
            set(&o, "parts", model.parts.len() as u32);
            set(&o, "vertices", model.vertices() as u32);
            set(&o, "triangles", model.triangles() as u32);
            set(&o, "images", model.images.len() as u32);
            set(&o, "lively", model.lively());
            let (min, max) = (model.skeleton.as_ref())
                .map_or((model.bounds.min, model.bounds.max), |s| {
                    (s.bounds.min, s.bounds.max)
                });
            let extent = (max - min).to_array().map(JsValue::from);
            set(&o, "extent", extent.into_iter().collect::<Array>());
            set(&o, "face", model.face.is_some());
            // Un personnage à squelette (14q) : ses mouvements, et si Forge y reconnaît un corps humain. Un
            // squelette que Forge ne sait pas faire bouger dit pourquoi (`stiff`).
            if let Some(skeleton) = &model.skeleton {
                let rig = Object::new();
                set(&rig, "human", skeleton.rig.human.is_some());
                set(&rig, "walks", skeleton.rig.gait().is_some());
                set(&rig, "bones", skeleton.rig.bones.len() as u32);
                let clips: Array = (skeleton.rig.clips.iter())
                    .map(|c| {
                        let clip = Object::new();
                        set(&clip, "name", c.name.as_str());
                        set(&clip, "seconds", c.seconds);
                        JsValue::from(clip)
                    })
                    .collect();
                set(&rig, "clips", clips);
                set(&o, "rig", rig);
            }
            if let Some(reason) = &model.stiff {
                set(&o, "stiff", reason.as_str());
            }
        }
        Some(Asset::Sound(sound)) => {
            set(&o, "seconds", sound.seconds());
            set(&o, "channels", sound.channels);
            set(&o, "sampleRate", sound.sample_rate);
        }
        None => {}
    }
    o.into()
}

/// Le moteur en marche dans un canvas.
#[wasm_bindgen]
pub struct Engine {
    canvas: HtmlCanvasElement,
    surface: wgpu::Surface<'static>,
    device: wgpu::Device,
    queue: wgpu::Queue,
    config: wgpu::SurfaceConfiguration,
    renderer: Renderer,
    clock: FrameClock,
    device_info: Device,
    quality: Quality,
    settings: QualitySettings,
    max_texture: u32,
    errors: Arc<AtomicU32>,
    lost: Arc<AtomicU32>,
    skipped: u64,
    /// La zone d'affichage : largeur et hauteur en pixels CSS, densité de l'écran.
    css: (f32, f32, f32),
    /// La finesse, qui baisse quand l'appareil peine (14m).
    sharpness: Sharpness,
    /// La scène a changé depuis la dernière image dessinée.
    changed: bool,
    /// Images vraiment dessinées.
    drawn: u64,
    /// Tours de boucle de suite sans rien à dessiner.
    still: u32,
    /// Le tour précédent a dessiné : la durée de ce tour dit si l'appareil suit.
    just_drew: bool,
    /// L'image est fixe et montrée en pleine finesse, quelle que soit celle du mouvement.
    refined: bool,
    /// Photos en cours : changer la taille de l'image les ferait attendre, et la page avec.
    photos: Rc<Cell<u32>>,
    scene: Scene,
    step: FixedStep,
    demo: demo::Demo,
    frame: FrameData,
    update_ms: Smoothed,
    performance: Option<web_sys::Performance>,
    /// Les fichiers importés : décodés, gardés en cache (phase 14d).
    assets: Assets,
    shown: Option<Shown>,
    /// Ressource à montrer dès qu'elle sera prête.
    wanted: Option<AssetId>,
    /// La ressource demandée est montrée à sa vraie taille, et prend la place de l'autre sans que la vue ni le
    /// mouvement changent (14q-3b).
    real: bool,
    /// Pourquoi la dernière ressource demandée n'a pas pu être montrée.
    show_error: Option<(String, String)>,
    asset_ms: Smoothed,
    /// L'éditeur de scène (14e) : son document reste en mémoire quand on change de scène.
    editor: engine_scene::editor::Editor,
    /// D'où l'on regarde la scène de l'éditeur (14p-3).
    angle: engine_scene::Angle,
    /// Le sol en damier de l'éditeur, retiré quand on regarde de côté (14p-3).
    floor: demo::Floor,
    editor_view: engine_scene::editor::EditorView,
    /// Les sols et les murs de la carte, dans l'éditeur et pendant une partie.
    map_view: engine_scene::MapView,
    /// Dans l'éditeur, tous les murs coupés.
    low_walls: bool,
    /// Les modèles importés placés avec l'éditeur, envoyés à la carte graphique.
    models: editor::EditorModels,
    /// La partie en cours (14i), jouée dans la scène « éditeur ».
    playing: Option<play::Playing>,
    /// Le modèle montré est en train de bouger (« Voir bouger », 14p-4).
    moving: Option<Rehearsal>,
    /// Les voix enregistrées (14q-2), par clé de son : quand la bouche s'ouvre.
    voices: BTreeMap<String, Voice>,
    /// Ce qu'on regarde de près sur le modèle montré, et d'où on le regardait avant (14q-2).
    far: Option<(Near, SceneCamera)>,
}

impl Engine {
    fn now(&self) -> f64 {
        self.performance.as_ref().map_or(0.0, |p| p.now())
    }

    /// Recopie la scène dans la description de l'image envoyée au rendu.
    fn collect(&mut self) {
        self.sync_map();
        self.changed |= self.scene.frame(&mut self.frame);
    }

    /// Rien ne peut plus changer sans qu'on le demande : l'image est fixe depuis un moment, aucune
    /// partie n'est en cours (ses règles peuvent attendre leur heure) et aucun fichier n'arrive.
    fn resting(&self) -> bool {
        self.still >= STILL_TURNS
            && self.playing.is_none()
            && self.moving.is_none()
            && self.assets.pending() == 0
            && (self.refined || self.photos.get() == 0)
    }

    /// Met la zone de dessin à la taille de l'affichage, avec la finesse du moment.
    fn fit(&mut self) {
        self.renderer
            .set_sketch(self.settings.sketch && !self.refined);
        let (css_width, css_height, pixel_ratio) = self.css;
        let (width, height) = caps::drawing_size(
            css_width,
            css_height,
            pixel_ratio,
            self.settings.max_pixel_ratio,
            self.max_texture,
            if self.refined {
                self.settings.still_in(css_width, css_height)
            } else {
                self.sharpness.scale()
            },
        );
        if (width, height) == (self.config.width, self.config.height) {
            return;
        }
        self.config.width = width;
        self.config.height = height;
        configure(&self.canvas, &self.surface, &self.device, &self.config);
        self.renderer.resize(&self.device, width, height);
    }

    fn load(&mut self, which: demo::Demo) -> u32 {
        self.demo = which;
        self.angle = engine_scene::Angle::Slant;
        self.editor.set_upright(false);
        self.sharpness.forget();
        // Changer de scène arrête la partie (ses objets disparaissent avec la scène).
        self.playing = None;
        self.moving = None;
        self.far = None;
        self.floor = if which == demo::Demo::Editor {
            demo::editor(&mut self.scene)
        } else {
            demo::load(&mut self.scene, which);
            demo::Floor::default()
        };
        // La scène a été vidée : la vue de l'éditeur repart de zéro.
        self.editor_view = engine_scene::editor::EditorView::new();
        self.map_view = engine_scene::MapView::new();
        if which == demo::Demo::Showcase {
            self.spawn_shown();
        }
        if which == demo::Demo::Editor {
            self.refresh_editor(false);
        }
        self.collect();
        self.scene.len() as u32
    }

    /// Ajoute à la scène ce qui est montré.
    fn spawn_shown(&mut self) {
        match &mut self.shown {
            Some(Shown::Model {
                model,
                entities,
                size,
                ..
            }) => {
                *entities = (self.scene).show_model(&model.shape(), *size);
            }
            Some(Shown::Image { texture, size, .. }) => {
                // Le plan de base, relevé face à la caméra : l'image garde ses proportions.
                let transform = Transform::at(Vec3::new(0.0, size.y * 0.5, 0.0))
                    .with_rotation(Quat::from_rotation_x(std::f32::consts::FRAC_PI_2))
                    .with_size(Vec3::new(size.x, 1.0, size.y));
                let material = MaterialData {
                    unlit: true,
                    texture: Some(*texture),
                    double_sided: true,
                    ..MaterialData::default()
                };
                self.scene.spawn(EntityDesc::shape(
                    Shape::Plane,
                    transform,
                    Material(material),
                ));
            }
            None => {}
        }
    }

    /// Fait avancer le modèle qui bouge, de tant de pas.
    fn rehearse(&mut self, steps: u32) {
        let (
            Some(moving),
            Some(Shown::Model {
                model,
                entities,
                size,
                ..
            }),
        ) = (&mut self.moving, &self.shown)
        else {
            return;
        };
        let mut going = true;
        for _ in 0..steps {
            going = going && moving.advance(&model.uploaded.pieces);
        }
        (self.scene).move_model(entities, &model.shape(), *size, moving);
        if !going {
            self.moving = None;
        }
    }

    /// S'approche du modèle montré, en retenant d'où on le regardait en entier.
    fn approach(&mut self, near: Near) {
        if let Some(Shown::Model { model, size, .. }) = &self.shown
            && let SceneCamera::Orbit(mut orbit) = self.scene.camera()
        {
            let far = self.far.take().map_or(SceneCamera::Orbit(orbit), |f| f.1);
            self.far = Some((near, far));
            near.approach(&model.shape(), *size, &mut orbit);
            // Dans « Mes personnages », on le modèle du doigt : son visage est plus grand.
            if self.real && near == Near::Face {
                orbit.distance *= 0.8;
            }
            self.scene.set_camera(SceneCamera::Orbit(orbit));
        }
    }

    /// La hauteur du modèle montré, dans la scène.
    fn shown_height(&self) -> Option<f32> {
        match &self.shown {
            Some(Shown::Model { model, size, .. }) => Some(show_size(&model.shape(), *size).y),
            _ => None,
        }
    }

    /// Il a peut-être grandi ou rapetissé depuis qu'il mesurait `before` (14q-3b) : on le voit toujours en entier, et
    /// ce qu'on regarde de près reste au milieu de l'image.
    fn follow_person(&mut self, before: Option<f32>) {
        let (Some(before), Some(after)) = (before, self.shown_height()) else {
            return;
        };
        let SceneCamera::Orbit(mut near) = self.scene.camera() else {
            return;
        };
        if let Some((part, SceneCamera::Orbit(far))) = &mut self.far
            && let Some(Shown::Model { model, size, .. }) = &self.shown
        {
            follow_body(before, after, far);
            part.follow(&model.shape(), *size, &mut near);
        } else {
            follow_body(before, after, &mut near);
        }
        self.scene.set_camera(SceneCamera::Orbit(near));
    }

    /// Ne montre plus rien : libère les copies sur la carte graphique.
    fn hide(&mut self) {
        match self.shown.take() {
            Some(Shown::Model { asset, model, .. }) => {
                self.renderer.remove_model(&model.uploaded);
                self.assets.release(asset);
            }
            Some(Shown::Image { asset, texture, .. }) => {
                self.renderer.remove_texture(texture);
                self.assets.release(asset);
            }
            None => {}
        }
    }

    /// Montre la ressource si elle est prête (sinon, la montrera dès qu'elle le sera).
    fn try_show(&mut self, id: AssetId) -> Result<bool, (String, String)> {
        let error = |code: &str, message: String| (code.to_string(), message);
        match self.assets.status(id) {
            None => {
                self.wanted = None;
                return Err(error("unknown-asset", "ressource inconnue".into()));
            }
            Some(Status::Failed(e)) => {
                self.wanted = None;
                return Err(error(e.code(), e.to_string()));
            }
            Some(Status::Queued | Status::Loading) => {
                self.wanted = Some(id);
                return Ok(false);
            }
            Some(Status::Ready) => {}
        }
        self.wanted = None;
        let asset = self
            .assets
            .get(id)
            .ok_or_else(|| error("unknown-asset", "ressource inconnue".into()))?;
        let upload = |e: engine_render::UploadError| error("upload-failed", e.to_string());
        let shown = match asset {
            Asset::Model(model) => {
                let uploaded = self
                    .renderer
                    .upload_model(&self.device, &self.queue, &model)
                    .map_err(upload)?;
                let model = editor::EditorModel::new(uploaded, &model);
                Shown::Model {
                    asset: id,
                    size: shown_size(&model, self.real),
                    model,
                    entities: Vec::new(),
                }
            }
            Asset::Image(image) => {
                let texture = self
                    .renderer
                    .upload_texture(
                        &self.device,
                        &self.queue,
                        image.width,
                        image.height,
                        &image.pixels,
                    )
                    .map_err(upload)?;
                let longest = image.width.max(image.height) as f32;
                Shown::Image {
                    asset: id,
                    texture,
                    size: Vec2::new(image.width as f32, image.height as f32) / longest
                        * demo::SHOWCASE_SIZE,
                }
            }
            Asset::Sound(_) => {
                return Err(error(
                    "not-visual",
                    "un son ne s'affiche pas : il s'entend dans un jeu, quand une règle le joue"
                        .into(),
                ));
            }
        };
        let before = self.shown_height();
        self.hide();
        self.assets.retain(id);
        self.shown = Some(shown);
        // Un modèle en remplace un autre (une cote corrigée dans la Conception 3D) : on garde
        // le point de vue choisi au doigt ou à la souris.
        let same = self.demo == demo::Demo::Showcase;
        let (far, moving) = (self.far.take(), self.moving.take());
        let view = self.scene.camera();
        self.load(demo::Demo::Showcase);
        if self.real {
            self.scene.set_environment(demo::studio());
        }
        if same && self.real && before.is_some() {
            self.scene.set_camera(view);
            (self.far, self.moving) = (far, moving);
            self.follow_person(before);
            self.rehearse(0);
            self.collect();
        } else if self.real {
            if let (Some(height), SceneCamera::Orbit(mut orbit)) =
                (self.shown_height(), self.scene.camera())
            {
                whole_body(height, &mut orbit);
                self.scene.set_camera(SceneCamera::Orbit(orbit));
            }
            self.collect();
        } else if same {
            self.scene.set_camera(far.map_or(view, |f| f.1));
        }
        Ok(true)
    }

    /// Avance le décodage des fichiers importés, dans le temps accordé.
    fn pump_assets(&mut self) {
        if self.assets.pending() == 0 {
            return;
        }
        let start = self.now();
        let performance = self.performance.clone();
        let mut fallback = 0.0;
        let mut now = move || match &performance {
            Some(p) => p.now(),
            None => {
                fallback += 1.0;
                fallback
            }
        };
        let report = self.assets.pump(ASSET_BUDGET_MS, &mut now);
        self.asset_ms.push(self.now() - start);
        if !report.finished.is_empty() {
            // Un modèle attendu par l'éditeur (boîte grise) est peut-être arrivé.
            self.refresh_editor(true);
        }
        if let Some(id) = self.wanted
            && report.finished.contains(&id)
            && let Err(e) = self.try_show(id)
        {
            self.show_error = Some(e);
        }
    }
}

#[wasm_bindgen]
impl Engine {
    /// Fait avancer le jeu puis dessine une image, **si elle a changé** (14m) : l'écran garde la
    /// précédente sinon. `now_ms` : l'horodatage donné par requestAnimationFrame. Renvoie vrai si
    /// le moteur peut se reposer : rien ne changera sans un nouvel ordre.
    pub fn frame(&mut self, now_ms: f64) -> bool {
        self.pump_assets();
        let delta = self.clock.tick(now_ms);
        let steps = self.step.advance(delta);
        if steps > 0 {
            let start = self.now();
            for _ in 0..steps {
                self.scene.fixed_update();
                if let Some(p) = &mut self.playing {
                    p.play.step();
                    p.view.tread(&p.play, &self.models);
                }
            }
            self.rehearse(steps);
            self.sync_play(false);
            self.update_ms.push(self.now() - start);
            self.collect();
        }
        // La taille change toujours avant de dessiner, jamais après : le canvas serait vide un
        // instant. Une image fixe est montrée en pleine finesse et ne mesure rien.
        if std::mem::take(&mut self.just_drew)
            && !self.refined
            && self.sharpness.drawn(self.clock.last_delta_ms())
        {
            self.fit();
        }
        if self.changed || self.renderer.needs_drawing(&self.frame) {
            if std::mem::take(&mut self.refined) {
                self.fit();
            }
        } else {
            self.still = self.still.saturating_add(1);
            if self.still >= STILL_TURNS
                && self.playing.is_none()
                && self.moving.is_none()
                && !self.refined
                && self.photos.get() == 0
            {
                // Le mouvement est fini : si la finesse avait baissé, une dernière image, nette.
                self.refined = true;
                self.fit();
            }
            if !self.renderer.needs_drawing(&self.frame) {
                let resting = self.resting();
                if resting {
                    // Le temps de repos ne doit pas passer pour une image lente.
                    self.clock.pause();
                }
                return resting;
            }
        }
        self.still = 0;
        let texture = match self.surface.get_current_texture() {
            wgpu::CurrentSurfaceTexture::Success(t)
            | wgpu::CurrentSurfaceTexture::Suboptimal(t) => t,
            wgpu::CurrentSurfaceTexture::Outdated | wgpu::CurrentSurfaceTexture::Lost => {
                configure(&self.canvas, &self.surface, &self.device, &self.config);
                self.skipped += 1;
                return false;
            }
            _ => {
                self.skipped += 1;
                return false;
            }
        };
        let view = texture.texture.create_view(&Default::default());
        self.renderer
            .render(&self.device, &self.queue, &view, &self.frame);
        self.queue.present(texture);
        self.changed = false;
        self.drawn += 1;
        self.just_drew = true;
        false
    }

    /// La boucle d'images reprend après une pause (page cachée) : redessine au prochain tour.
    pub fn wake(&mut self) {
        self.clock.pause();
        self.renderer.request_redraw();
    }

    /// La zone d'affichage a changé : taille en pixels CSS et densité de l'écran.
    pub fn resize(&mut self, css_width: f32, css_height: f32, pixel_ratio: f32) {
        if self.css != (css_width, css_height, pixel_ratio) {
            self.css = (css_width, css_height, pixel_ratio);
            self.sharpness.forget();
        }
        self.fit();
    }

    /// Photo de la scène telle qu'elle est maintenant, en `width` × `height` pixels : une promesse
    /// d'octets RGBA (sRGB), ligne par ligne. Sert aux miniatures, au lecteur Boreal et aux tests
    /// (un navigateur sans écran ne montre pas toujours un canvas WebGPU dans ses captures).
    pub fn capture(&self, width: u32, height: u32) -> Promise {
        let device = self.device.clone();
        let queue = self.queue.clone();
        let frame = self.frame.clone();
        let size = (
            width.clamp(1, self.max_texture.min(4096)),
            height.clamp(1, self.max_texture.min(4096)),
        );
        // Le moteur de la photo partage les formes et images chargées : elles y apparaissent.
        let renderer = self.renderer.sharing(
            &device,
            &queue,
            wgpu::TextureFormat::Rgba8UnormSrgb,
            size.0,
            size.1,
        );
        let photos = self.photos.clone();
        photos.set(photos.get() + 1);
        wasm_bindgen_futures::future_to_promise(async move {
            let pixels = capture(&device, &queue, renderer, size, &frame).await;
            photos.set(photos.get() - 1);
            let pixels = pixels.map_err(|e| JsValue::from(fail("crashed", e)))?;
            Ok(Uint8Array::from(pixels.as_slice()).into())
        })
    }

    /// Remplace la scène d'essai par une grille de `count` cubes (au moins 1, au plus
    /// `MAX_ENTITIES`). Renvoie le nombre d'objets créés.
    #[wasm_bindgen(js_name = setEntityCount)]
    pub fn set_entity_count(&mut self, count: u32) -> u32 {
        self.load(demo::Demo::Cubes(count as usize))
    }

    /// Change de scène d'essai : « cubes » (garde le nombre choisi), « objets », « plan »,
    /// « ressources » ou « editeur ».
    /// Renvoie le nombre d'objets créés.
    #[wasm_bindgen(js_name = setScene)]
    pub fn set_scene(&mut self, id: &str) -> Result<u32, JsError> {
        let count = match self.demo {
            demo::Demo::Cubes(count) => count,
            _ => 1,
        };
        let which = demo::Demo::parse(id, count)
            .ok_or_else(|| fail("bad-scene", format!("scène inconnue : {id}")))?;
        Ok(self.load(which))
    }

    /// Tourne la caméra en orbite autour de la scène (angles en radians : à gauche/droite, en
    /// haut/bas). Renvoie `false` si la scène n'a pas de caméra en orbite, ou pendant une partie
    /// avec un héros (la caméra le suit) ou une vue fixe.
    pub fn orbit(&mut self, d_yaw: f32, d_pitch: f32) -> bool {
        // Avec un héros, « vers la droite » dépend de la caméra : elle reste où elle est.
        if self.camera_locked() {
            return false;
        }
        let moved = self.scene.orbit(d_yaw, d_pitch);
        if moved {
            self.collect();
        }
        moved
    }

    /// Rapproche (`factor` < 1) ou éloigne (`factor` > 1) la caméra en orbite, dans ses limites.
    pub fn zoom(&mut self, factor: f32) -> bool {
        let moved = self.scene.zoom(factor);
        if moved {
            self.collect();
        }
        moved
    }

    /// La caméra en orbite regarde ce point (en mètres), sans tourner ni s'approcher (14p-2).
    /// Oublié au changement de scène.
    pub fn aim(&mut self, x: f32, y: f32, z: f32) -> bool {
        let moved = self.scene.aim(engine_core::glam::Vec3::new(x, y, z));
        if moved {
            self.collect();
        }
        moved
    }

    /// Garde visible, sur un écran plus étroit, toute la largeur que montre un écran de forme
    /// `aspect` (largeur / hauteur, 14o) ; 0 : rien à garder. Oublié au changement de scène.
    #[wasm_bindgen(js_name = keepWidth)]
    pub fn keep_width(&mut self, aspect: f32) -> bool {
        let kept = self.scene.keep_width(aspect);
        if kept {
            self.collect();
        }
        kept
    }

    /// Choisit l'effet d'image et son intensité, de 0 à 1 : « aucun », « noir-et-blanc », ou un
    /// style graphique (« anime », « crayonne », « comics », « realiste »).
    #[wasm_bindgen(js_name = setEffect)]
    pub fn set_effect(&mut self, id: &str, intensity: f32) -> Result<(), JsError> {
        let effect = read_effect(id)?;
        if self.renderer.effect().0 != effect {
            self.sharpness.forget();
        }
        self.renderer.set_effect(effect, intensity);
        Ok(())
    }

    /// Donne les matières faites soi-même de la scène (14k-3b), à la place des précédentes. Une
    /// recette refusée ne change rien.
    #[wasm_bindgen(js_name = setRecipes)]
    pub fn set_recipes(&mut self, recipes: JsValue) -> Result<(), JsError> {
        self.renderer
            .set_recipes(&editor::recipes_from_js(&recipes)?)
            .map_err(editor::recipe_error)
    }

    /// Ce que le moteur sait de l'appareil (objet simple, lu par l'interface).
    pub fn info(&self) -> JsValue {
        let o = Object::new();
        set(&o, "version", engine_core::ENGINE_VERSION);
        set(&o, "api", self.device_info.api.id());
        set(&o, "adapter", self.device_info.adapter.as_str());
        set(&o, "software", self.device_info.software);
        set(
            &o,
            "integrated",
            Device::looks_integrated(&self.device_info.adapter),
        );
        set(&o, "mobile", self.device_info.mobile);
        set(&o, "compute", self.device_info.api.has_compute());
        set(&o, "quality", self.quality.profile_id());
        set(&o, "msaa", self.renderer.sample_count());
        set(&o, "maxTexture", self.max_texture);
        set(&o, "format", format!("{:?}", self.config.format));
        set(&o, "maxEntities", MAX_ENTITIES as u32);
        let limits = self.assets.limits();
        let l = Object::new();
        set(&l, "maxFileBytes", limits.max_file_bytes as f64);
        set(&l, "maxImageSide", limits.max_image_side);
        set(&l, "maxVertices", limits.max_vertices as f64);
        set(&l, "maxSoundSeconds", limits.max_sound_seconds);
        set(&l, "budgetBytes", limits.budget_bytes as f64);
        set(&o, "assetLimits", l);
        o.into()
    }

    /// Reçoit un fichier importé (et, pour un modèle `.gltf`, les fichiers qui l'accompagnent :
    /// `file_names[i]` ↔ `files[i]`). Rien n'est décodé ici : le décodage avance à chaque image.
    /// Renvoie le numéro de la ressource (le même si ce fichier a déjà été reçu).
    #[wasm_bindgen(js_name = loadAsset)]
    pub fn load_asset(
        &mut self,
        name: String,
        bytes: Vec<u8>,
        file_names: Vec<String>,
        files: Array,
    ) -> Result<u32, JsError> {
        if file_names.len() != files.length() as usize {
            return Err(fail("bad-files", "noms et fichiers en nombre différent"));
        }
        let mut bundle = Bundle::new();
        for (name, file) in file_names.iter().zip(files.iter()) {
            let file = file
                .dyn_into::<Uint8Array>()
                .map_err(|_| fail("bad-files", "fichier illisible"))?;
            bundle.insert(name, file.to_vec());
        }
        self.assets
            .load(&name, bytes, bundle)
            .map(|id| id.0)
            .map_err(|e| fail(e.code(), e))
    }

    /// Importe le modèle d'exemple (une petite maison en briques, fabriquée par le moteur).
    #[wasm_bindgen(js_name = loadSampleAsset)]
    pub fn load_sample_asset(&mut self) -> Result<u32, JsError> {
        self.assets
            .load(
                "maison.glb",
                engine_assets::sample::house_glb(),
                Bundle::new(),
            )
            .map(|id| id.0)
            .map_err(|e| fail(e.code(), e))
    }

    /// Les octets du modèle d'exemple, tels que [`Engine::load_sample_asset`] les charge : Forge les
    /// garde sur l'appareil et les met dans un jeu comme ceux d'un modèle importé (14g).
    #[wasm_bindgen(js_name = sampleModelBytes)]
    pub fn sample_model_bytes(&self) -> Vec<u8> {
        engine_assets::sample::house_glb()
    }

    /// Où en est une ressource (`null` si inconnue).
    #[wasm_bindgen(js_name = assetInfo)]
    pub fn asset_info(&self, id: u32) -> JsValue {
        let id = AssetId(id);
        let Some(info) = self.assets.info(id) else {
            return JsValue::NULL;
        };
        asset_object(&info, self.assets.peek(id).as_ref())
    }

    /// Les échantillons d'un son prêt (14j), décodé par le moteur (WAV, Ogg Vorbis), pour que la
    /// page le joue : `{ sampleRate, channels, samples }` (entrelacés, de -1 à 1), ou `null`.
    #[wasm_bindgen(js_name = assetSound)]
    pub fn asset_sound(&mut self, id: u32) -> JsValue {
        let id = AssetId(id);
        let Some(Asset::Sound(sound)) = self.assets.peek(id) else {
            return JsValue::NULL;
        };
        // Si quelqu'un le dit (14q-2), sa bouche le suivra, même une fois le son rendu à la page.
        let channels = usize::from(sound.channels);
        if let Some(info) = self.assets.info(id)
            && let Some(voice) = Voice::listen(&sound.samples, channels, sound.sample_rate)
        {
            if let Some(p) = &mut self.playing {
                p.play.hear(&info.key, voice.clone());
            }
            self.voices.insert(info.key, voice);
        }
        let o = Object::new();
        set(&o, "sampleRate", sound.sample_rate);
        set(&o, "channels", u32::from(sound.channels));
        set(
            &o,
            "samples",
            js_sys::Float32Array::from(sound.samples.as_slice()),
        );
        o.into()
    }

    /// Toutes les ressources, dans l'ordre d'arrivée.
    #[wasm_bindgen(js_name = assetList)]
    pub fn asset_list(&self) -> Array {
        let list = self.assets.list();
        list.iter()
            .map(|info| asset_object(info, self.assets.peek(info.id).as_ref()))
            .collect()
    }

    /// Montre une ressource dans la scène « ressources » : tout de suite si elle est prête
    /// (`true`), sinon dès qu'elle le sera (`false`).
    ///
    /// `real` (14q-3b, « Mes personnages ») : à sa vraie taille, et il prend la place du précédent sans que la
    /// vue ni le mouvement changent.
    #[wasm_bindgen(js_name = showAsset)]
    pub fn show_asset(&mut self, id: u32, real: bool) -> Result<bool, JsError> {
        self.show_error = None;
        self.real = real;
        self.try_show(AssetId(id))
            .map_err(|(code, message)| fail(&code, message))
    }

    /// Fait bouger le modèle montré (14p-4, « Voir bouger ») : il marche sur place, saute, salue, puis
    /// s'arrête tout seul. `clip` (14q) : le nom d'un mouvement de son fichier, à jouer plutôt que cette
    /// démonstration. Renvoie `false` si rien ne bouge en lui.
    #[wasm_bindgen(js_name = moveAsset)]
    pub fn move_asset(&mut self, clip: Option<String>) -> bool {
        if let Some((_, view)) = self.far.take() {
            self.scene.set_camera(view);
        }
        self.moving = match &self.shown {
            Some(Shown::Model { model, .. }) if self.demo == demo::Demo::Showcase => {
                Rehearsal::of(&model.shape(), clip.as_deref())
            }
            _ => None,
        };
        self.moving.is_some()
    }

    /// Montre le visage du modèle affiché (14q-2) : cette humeur un moment (`mood`, vide : aucune), ou il dit
    /// cette phrase, puis il s'arrête tout seul. On s'approche de lui la première fois, jusqu'à ce qu'on le
    /// regarde bouger en entier. Renvoie `false` s'il n'a pas de visage.
    #[wasm_bindgen(js_name = faceAsset)]
    pub fn face_asset(&mut self, mood: &str, text: &str) -> bool {
        self.moving = match &self.shown {
            Some(Shown::Model { model, .. }) if self.demo == demo::Demo::Showcase => {
                Rehearsal::face(&model.shape(), Mood::parse(mood), text)
            }
            _ => None,
        };
        if self.moving.is_some() && self.far.is_none_or(|f| f.0 != Near::Face) {
            self.approach(Near::Face);
        }
        self.moving.is_some()
    }

    /// S'approche du modèle montré : `face`, `hand` ou `foot` ; vide, reprend la vue d'avant (14q-3b). Sans effet
    /// si c'est déjà le cas.
    #[wasm_bindgen(js_name = closeAsset)]
    pub fn close_asset(&mut self, part: &str) {
        if self.demo != demo::Demo::Showcase {
            return;
        }
        match Near::parse(part) {
            Some(near) if self.far.is_none_or(|f| f.0 != near) => self.approach(near),
            Some(_) => {}
            None => {
                if let Some((_, view)) = self.far.take() {
                    self.scene.set_camera(view);
                }
            }
        }
        self.collect();
    }

    /// Une petite photo carrée du visage du modèle montré (14q-3b), de face, `side` pixels de côté : comme
    /// [`Engine::capture`], sans déranger la vue.
    #[wasm_bindgen(js_name = portraitAsset)]
    pub fn portrait_asset(&mut self, side: u32) -> Promise {
        let (view, far) = (self.scene.camera(), self.far.take());
        self.approach(Near::Face);
        // Une petite image : son visage la remplit.
        if let SceneCamera::Orbit(mut orbit) = self.scene.camera() {
            orbit.distance *= 0.75;
            self.scene.set_camera(SceneCamera::Orbit(orbit));
        }
        self.collect();
        let photo = self.capture(side, side);
        self.scene.set_camera(view);
        self.far = far;
        self.collect();
        photo
    }

    /// Donne tout de suite une nouvelle forme au modèle montré (14q-3b, « Mes personnages ») : `bytes`, le même
    /// personnage dans un fichier `.glb`, avec d'autres mesures ou d'autres couleurs. Un morceau qui n'a pas d'image
    /// dans ce fichier garde la sienne ; la vue et son mouvement ne changent pas. Refusé (`code: message`) si ce
    /// n'est pas le même modèle : il faut alors le recharger en entier.
    #[wasm_bindgen(js_name = reshapeAsset)]
    pub fn reshape_asset(&mut self, bytes: &[u8]) -> Result<(), JsError> {
        let limits = *self.assets.limits();
        if bytes.len() as u64 > limits.max_file_bytes {
            return Err(fail("file-too-large", "fichier trop lourd"));
        }
        let Some(Shown::Model {
            model,
            entities,
            size,
            ..
        }) = &mut self.shown
        else {
            return Err(fail("not-shown", "aucun modèle n'est montré"));
        };
        let data = decode_model(bytes, Bundle::new(), limits).map_err(|e| fail(e.code(), e))?;
        let before = show_size(&model.shape(), *size).y;
        self.renderer
            .reshape_model(&self.device, &self.queue, &mut model.uploaded, &data)
            .map_err(|e| fail("other-model", e))?;
        *model = editor::EditorModel::new(std::mem::take(&mut model.uploaded), &data);
        *size = shown_size(model, self.real);
        if self.demo == demo::Demo::Showcase {
            for entity in entities.drain(..) {
                self.scene.despawn(entity);
            }
            self.follow_person(Some(before));
            self.spawn_shown();
            self.rehearse(0);
            self.collect();
        }
        Ok(())
    }

    /// Ce que désigne ce point de l'écran sur le modèle montré (14q-3b) : une demi-droite dans l'unité et les
    /// axes de son fichier (départ puis direction, six nombres). Vide s'il n'y a pas de modèle.
    #[wasm_bindgen(js_name = aimAsset)]
    pub fn aim_asset(&self, x: f32, y: f32) -> Vec<f32> {
        let aimed = match &self.shown {
            Some(Shown::Model { model, size, .. }) if self.demo == demo::Demo::Showcase => self
                .ray(x, y)
                .and_then(|ray| shown_ray(&model.shape(), *size, &ray)),
            _ => None,
        };
        aimed.map_or_else(Vec::new, |ray| {
            [ray.origin.to_array(), ray.direction.to_array()].concat()
        })
    }

    /// Le modèle montré est-il en train de bouger ?
    #[wasm_bindgen(js_name = assetMoving)]
    pub fn asset_moving(&self) -> bool {
        self.moving.is_some()
    }

    /// Oublie une ressource importée : la retire de la scène si elle y était, et libère sa
    /// mémoire.
    #[wasm_bindgen(js_name = releaseAsset)]
    pub fn release_asset(&mut self, id: u32) {
        let id = AssetId(id);
        if self.wanted == Some(id) {
            self.wanted = None;
        }
        if self.shown.as_ref().map(Shown::asset) == Some(id) {
            self.hide();
            if self.demo == demo::Demo::Showcase {
                self.load(demo::Demo::Showcase);
            }
        }
        self.assets.release(id);
        // Plus personne ne l'utilise : la mémoire est rendue tout de suite (pas de cache ici).
        if self.assets.info(id).is_some_and(|info| info.refs == 0) {
            self.assets.remove(id);
        }
    }

    /// Mesures du moment : images par seconde, durée d'une image, taille de dessin.
    pub fn stats(&self) -> JsValue {
        let o = Object::new();
        set(&o, "fps", self.clock.fps());
        set(&o, "frameMs", self.clock.average_frame_ms());
        set(&o, "frames", self.clock.frames() as f64);
        set(&o, "drawn", self.drawn as f64);
        set(&o, "resting", self.resting());
        set(&o, "sharpness", self.sharpness.scale());
        set(&o, "skipped", self.skipped as f64);
        set(&o, "errors", self.errors.load(Ordering::Relaxed));
        set(&o, "lost", self.lost.load(Ordering::Relaxed) == 1);
        set(&o, "width", self.config.width);
        set(&o, "height", self.config.height);
        set(&o, "entities", self.scene.len() as u32);
        set(
            &o,
            "scene",
            match self.demo {
                demo::Demo::Cubes(_) => "cubes",
                demo::Demo::Objects => "objets",
                demo::Demo::Flat => "plan",
                demo::Demo::Showcase => "ressources",
                demo::Demo::Matters => "matieres",
                demo::Demo::Editor => "editeur",
            },
        );
        let (effect, intensity) = self.renderer.effect();
        set(&o, "effect", effect.id());
        set(&o, "intensity", intensity);
        set(&o, "updateMs", self.update_ms.value());
        set(&o, "steps", self.step.steps() as f64);
        set(&o, "droppedSteps", self.step.dropped() as f64);
        set(&o, "drawCalls", self.renderer.draw_calls() as u32);
        set(&o, "editorObjects", self.editor.doc().len() as u32);
        set(&o, "assetsPending", self.assets.pending() as u32);
        set(&o, "assetsBytes", self.assets.used_bytes() as f64);
        set(&o, "assetMs", self.asset_ms.value());
        let (meshes, textures, gpu_bytes) = self.renderer.loaded_stats();
        set(&o, "gpuMeshes", meshes as u32);
        set(&o, "gpuTextures", textures as u32);
        set(&o, "gpuBytes", gpu_bytes as f64);
        set(
            &o,
            "shownAsset",
            self.shown.as_ref().map_or(0, |s| s.asset().0),
        );
        set(&o, "wantedAsset", self.wanted.map_or(0, |id| id.0));
        if let Some((code, message)) = &self.show_error {
            set(&o, "showError", asset_error(code, message));
        }
        o.into()
    }
}
