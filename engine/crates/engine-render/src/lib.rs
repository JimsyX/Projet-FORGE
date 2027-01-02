//! Rendu du moteur avec wgpu : formes de base et formes chargées éclairées, images de surface,
//! couche 2D (sprites et texte), passe d'effets (14a à 14d), styles graphiques et matières vivantes
//! (14k), peaux pliées par un squelette et visages (14q). Il dessine un
//! [`engine_core::frame::FrameData`] et ne connaît pas l'ECS.
//!
//! wgpu dessine avec WebGPU dans les navigateurs qui le permettent, avec WebGL2 sinon, et avec
//! Vulkan, Direct3D 12, Metal ou OpenGL en natif. Ce crate ne sait rien de la page web : il
//! reçoit un `Device`, une `Queue` et une texture où dessiner.

mod bend;
mod detail;
mod face;
pub mod font;
pub mod mesh;
pub mod model;
mod recipe;
mod renderer;
mod style;

pub use model::UploadedModel;
pub use renderer::{
    DEPTH_FORMAT, OUTLINE_COLOR, OUTLINE_WIDTH, Relief, Renderer, SCENE_FORMAT, UploadError,
    supported_sample_count,
};
pub use style::{DEFAULT_SHADOW_SIZE, PostEffect};

/// Le shader de la passe 3D.
pub const SCENE_SHADER: &str = concat!(
    include_str!("vertex.wgsl"),
    include_str!("scene.wgsl"),
    include_str!("relief.wgsl")
);
/// Le shader du contour de l'objet choisi (éditeur de scène, 14e).
pub const OUTLINE_SHADER: &str = concat!(include_str!("vertex.wgsl"), include_str!("outline.wgsl"));
/// Le shader de la couche 2D (sprites et lettres).
pub const OVERLAY_SHADER: &str = include_str!("overlay.wgsl");
/// Le shader de la passe d'effets.
pub const POST_SHADER: &str = include_str!("post.wgsl");
/// Les passes des styles graphiques (14k-1) ; elles partagent `style/common.wgsl`.
pub const SHADOW_SHADER: &str = concat!(
    include_str!("vertex.wgsl"),
    include_str!("style/common.wgsl"),
    include_str!("style/shadow.wgsl")
);
pub const FORMS_SHADER: &str = concat!(
    include_str!("vertex.wgsl"),
    include_str!("style/common.wgsl"),
    include_str!("style/forms.wgsl")
);
pub const SURFACE_SHADER: &str = concat!(
    include_str!("vertex.wgsl"),
    include_str!("style/common.wgsl"),
    include_str!("style/light.wgsl"),
    include_str!("style/surface.wgsl"),
    include_str!("relief.wgsl")
);
pub const IMAGE_SHADER: &str = concat!(
    include_str!("vertex.wgsl"),
    include_str!("style/common.wgsl"),
    include_str!("style/image.wgsl")
);
/// Les matières vivantes (14k-3), sans style puis avec. Celles qu'on fait soi-même sont écrites par
/// `recipe` à partir des mêmes morceaux.
pub const LIVING_SHADER: &str = concat!(
    include_str!("vertex.wgsl"),
    include_str!("style/common.wgsl"),
    include_str!("living/spot.wgsl"),
    include_str!("living/matter.wgsl"),
    include_str!("living/plain.wgsl"),
    include_str!("living/surface.wgsl")
);
pub const LIVING_STYLED_SHADER: &str = concat!(
    include_str!("vertex.wgsl"),
    include_str!("style/common.wgsl"),
    include_str!("living/spot.wgsl"),
    include_str!("living/matter.wgsl"),
    include_str!("style/light.wgsl"),
    include_str!("living/styled.wgsl"),
    include_str!("living/surface.wgsl")
);
/// Les images découpées (14q-2) : cils, cheveux, feuilles. Les mêmes programmes, qui ne dessinent que là
/// où l'image est opaque.
pub const SCENE_CUT_SHADER: &str = concat!(
    include_str!("vertex.wgsl"),
    include_str!("scene.wgsl"),
    include_str!("relief.wgsl"),
    include_str!("cut.wgsl")
);
pub const SURFACE_CUT_SHADER: &str = concat!(
    include_str!("vertex.wgsl"),
    include_str!("style/common.wgsl"),
    include_str!("style/light.wgsl"),
    include_str!("style/surface.wgsl"),
    include_str!("relief.wgsl"),
    include_str!("cut.wgsl")
);
pub const SHADOW_CUT_SHADER: &str = concat!(
    include_str!("vertex.wgsl"),
    include_str!("style/common.wgsl"),
    include_str!("style/shadow_cut.wgsl")
);
pub const FORMS_CUT_SHADER: &str = concat!(
    include_str!("vertex.wgsl"),
    include_str!("style/common.wgsl"),
    include_str!("style/forms.wgsl"),
    include_str!("style/forms_cut.wgsl")
);
/// Tous les shaders, avec leur nom.
pub const SHADERS: [(&str, &str); 14] = [
    ("scene", SCENE_SHADER),
    ("contour", OUTLINE_SHADER),
    ("couche 2D", OVERLAY_SHADER),
    ("effets", POST_SHADER),
    ("ombres", SHADOW_SHADER),
    ("formes", FORMS_SHADER),
    ("surface", SURFACE_SHADER),
    ("image du style", IMAGE_SHADER),
    ("matières", LIVING_SHADER),
    ("matières avec style", LIVING_STYLED_SHADER),
    ("découpe", SCENE_CUT_SHADER),
    ("découpe avec style", SURFACE_CUT_SHADER),
    ("ombre d'une découpe", SHADOW_CUT_SHADER),
    ("formes d'une découpe", FORMS_CUT_SHADER),
];

/// Couleur du fond, telle qu'on la voit à l'écran (sRGB).
pub const BACKGROUND_SRGB: [f64; 3] = [0.06, 0.07, 0.11];

/// Convertit une composante sRGB (ce qu'on voit) en valeur linéaire (ce que la carte calcule).
pub fn srgb_to_linear(c: f64) -> f64 {
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

/// Couleur d'effacement selon le format de l'écran : un écran sRGB attend du linéaire.
pub fn clear_color(target_is_srgb: bool) -> wgpu::Color {
    let [r, g, b] = if target_is_srgb {
        BACKGROUND_SRGB.map(srgb_to_linear)
    } else {
        BACKGROUND_SRGB
    };
    wgpu::Color { r, g, b, a: 1.0 }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) fn parse(name: &str, source: &str) -> (naga::Module, naga::valid::ModuleInfo) {
        let module = naga::front::wgsl::parse_str(source)
            .unwrap_or_else(|e| panic!("{name} : WGSL illisible\n{}", e.emit_to_string(source)));
        let info = naga::valid::Validator::new(
            naga::valid::ValidationFlags::all(),
            naga::valid::Capabilities::empty(),
        )
        .validate(&module)
        .unwrap_or_else(|e| panic!("{name} : WGSL invalide {e:?}"));
        (module, info)
    }

    fn entries(module: &naga::Module) -> Vec<&str> {
        module
            .entry_points
            .iter()
            .map(|e| e.name.as_str())
            .collect()
    }

    #[test]
    fn the_shaders_are_valid_wgsl() {
        for (name, source) in SHADERS {
            let (module, _) = parse(name, source);
            assert_eq!(entries(&module)[..2], ["vs_main", "fs_main"], "{name}");
        }
    }

    /// Le premier endroit où `&&` et `||` se suivent sans parenthèses.
    pub(crate) fn mixed_logic(source: &str) -> Option<usize> {
        // Un étage par parenthèse ouverte : (a-t-on vu « et », a-t-on vu « ou »).
        let mut levels = vec![(false, false)];
        for (number, line) in source.lines().enumerate() {
            let code = line.split("//").next().unwrap_or_default().as_bytes();
            for (i, c) in code.iter().enumerate() {
                match c {
                    b'(' => levels.push((false, false)),
                    b')' if levels.len() > 1 => {
                        levels.pop();
                    }
                    b',' | b';' | b'{' | b'}' => *levels.last_mut()? = (false, false),
                    b'&' if code.get(i + 1) == Some(&b'&') => levels.last_mut()?.0 = true,
                    b'|' if code.get(i + 1) == Some(&b'|') => levels.last_mut()?.1 = true,
                    _ => {}
                }
                if levels.last() == Some(&(true, true)) {
                    return Some(number + 1);
                }
            }
        }
        None
    }

    #[test]
    fn the_shaders_follow_the_stricter_rules_of_browsers() {
        // naga accepte `a && b || c` ; Chrome refuse tout le shader, et l'image reste noire.
        assert_eq!(mixed_logic("x\nif (a && b || c) {}"), Some(2));
        assert_eq!(
            mixed_logic("f(a && b, c || d); (a && b) || c; // a && b || c"),
            None
        );
        for (name, source) in SHADERS {
            assert_eq!(mixed_logic(source), None, "{name}");
        }
    }

    /// Avec WebGL2, wgpu traduit le WGSL en GLSL ES 3.00 : cette traduction doit réussir.
    pub(crate) fn translate_to_webgl2(name: &str, source: &str) {
        use naga::back::glsl;
        let (module, info) = parse(name, source);
        let options = glsl::Options {
            version: glsl::Version::Embedded {
                version: 300,
                is_webgl: true,
            },
            ..Default::default()
        };
        for entry in &module.entry_points {
            let pipeline = glsl::PipelineOptions {
                shader_stage: entry.stage,
                entry_point: entry.name.clone(),
                multiview: None,
            };
            let mut out = String::new();
            glsl::Writer::new(
                &mut out,
                &module,
                &info,
                &options,
                &pipeline,
                naga::proc::BoundsCheckPolicies::default(),
            )
            .and_then(|mut w| w.write())
            .unwrap_or_else(|e| panic!("{name} {} : {e}", entry.name));
            assert!(out.starts_with("#version 300 es"), "{out}");
            // Un tableau constant global fait perdre à certaines cartes OpenGL ES (dont
            // l'émulateur Android) les réglages de tout le nuanceur : ils y valent zéro.
            let global_array = out
                .lines()
                .find(|l| l.starts_with("const ") && l.contains('['));
            assert_eq!(
                global_array, None,
                "{name} {} : à mettre dans la fonction",
                entry.name
            );
            // Les mêmes cartes rabotent les entiers plus grands que 2³¹ - 1.
            let too_big = out
                .split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                .filter_map(|word| word.strip_suffix('u')?.parse::<u32>().ok())
                .find(|&n| n > i32::MAX as u32);
            assert_eq!(too_big, None, "{name} {} : entier trop grand", entry.name);
        }
    }

    #[test]
    fn the_shaders_translate_to_webgl2() {
        for (name, source) in SHADERS {
            translate_to_webgl2(name, source);
        }
    }

    #[test]
    fn clear_color_matches_the_screen_format() {
        let srgb = clear_color(true);
        let plain = clear_color(false);
        assert!((plain.r - 0.06).abs() < 1e-9);
        assert!(srgb.r < plain.r && srgb.r > 0.0);
        assert!((srgb_to_linear(1.0) - 1.0).abs() < 1e-9);
    }
}
