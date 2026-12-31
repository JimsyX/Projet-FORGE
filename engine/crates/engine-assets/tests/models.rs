//! Modèles glTF : lecture correcte, et refus propre des fichiers abîmés ou piégés.

mod common;

use common::*;
use engine_assets::{Bundle, Limits, decode_model};
use engine_core::glam::{Mat4, Vec3};

fn load(bytes: &[u8]) -> Result<engine_assets::ModelData, engine_assets::AssetError> {
    decode_model(bytes, Bundle::new(), Limits::default())
}

fn code(bytes: &[u8]) -> &'static str {
    load(bytes).expect_err("le fichier doit être refusé").code()
}

#[test]
fn a_triangle_is_read_with_computed_normals() {
    let model = load(&triangle_glb()).unwrap();
    assert_eq!(model.parts.len(), 1);
    let part = &model.parts[0];
    assert_eq!(
        part.positions,
        [[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]]
    );
    assert_eq!(part.indices, [0, 1, 2]);
    assert!(part.uvs.is_empty());
    for n in &part.normals {
        assert!((Vec3::from(*n) - Vec3::Z).length() < 1e-6, "{n:?}");
    }
    assert_eq!(model.instances.len(), 1);
    assert_eq!(model.bounds.min, Vec3::ZERO);
    assert_eq!(model.bounds.max, Vec3::new(1.0, 1.0, 0.0));
    assert_eq!((model.vertices(), model.triangles()), (3, 1));
}

#[test]
fn the_object_tree_places_each_shape() {
    let nodes = r#""nodes": [
        {"translation": [10, 0, 0], "children": [1, 2]},
        {"mesh": 0, "scale": [2, 2, 2]},
        {"mesh": 0, "translation": [0, 5, 0]}
    ], "scenes": [{"nodes": [0]}]"#;
    let model = load(&glb(
        &triangle_json(r#"{"byteLength": 44}"#, INDICES, nodes),
        &triangle_bin(),
    ))
    .unwrap();
    assert_eq!(
        model.parts.len(),
        1,
        "la forme est gardée une fois, placée deux fois"
    );
    assert_eq!(model.instances.len(), 2);
    let first = model.instances[0].transform;
    assert_eq!(
        first,
        Mat4::from_translation(Vec3::new(10.0, 0.0, 0.0)) * Mat4::from_scale(Vec3::splat(2.0))
    );
    assert_eq!(model.bounds.min, Vec3::new(10.0, 0.0, 0.0));
    assert_eq!(model.bounds.max, Vec3::new(12.0, 6.0, 0.0));
}

#[test]
fn shapes_without_nodes_are_still_shown() {
    let model = load(&glb(
        &triangle_json(r#"{"byteLength": 44}"#, INDICES, r#""nodes": []"#),
        &triangle_bin(),
    ))
    .unwrap();
    assert_eq!(model.instances.len(), 1);
    assert_eq!(model.instances[0].transform, Mat4::IDENTITY);
}

#[test]
fn a_textured_model_brings_its_image_and_uvs() {
    let image = png(4, 2);
    let mut bin = f32s(&[0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0]); // 0..36
    bin.extend(f32s(&[0.0, 0.0, 1.0, 0.0, 0.0, 1.0])); // 36..60 UV
    let image_at = bin.len();
    bin.extend(&image);
    let json = format!(
        r#"{{
  "asset": {{"version": "2.0"}},
  "buffers": [{{"byteLength": {len}}}],
  "bufferViews": [
    {{"buffer": 0, "byteOffset": 0, "byteLength": 36}},
    {{"buffer": 0, "byteOffset": 36, "byteLength": 24}},
    {{"buffer": 0, "byteOffset": {image_at}, "byteLength": {image_len}}}
  ],
  "accessors": [
    {{"bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3", "min": [0,0,0], "max": [1,1,0]}},
    {{"bufferView": 1, "componentType": 5126, "count": 3, "type": "VEC2"}}
  ],
  "images": [{{"bufferView": 2, "mimeType": "image/png"}}],
  "textures": [{{"source": 0}}],
  "materials": [{{"pbrMetallicRoughness": {{"baseColorFactor": [1, 0.5, 0.25, 1],
     "baseColorTexture": {{"index": 0}}, "metallicFactor": 0, "roughnessFactor": 0.7}}}}],
  "meshes": [{{"primitives": [{{"attributes": {{"POSITION": 0, "TEXCOORD_0": 1}}, "material": 0}}]}}],
  "nodes": [{{"mesh": 0}}]
}}"#,
        len = bin.len(),
        image_len = image.len(),
    );
    let model = load(&glb(&json, &bin)).unwrap();
    let part = &model.parts[0];
    assert_eq!(
        part.indices,
        [0, 1, 2],
        "sans indices : sommets dans l'ordre"
    );
    assert_eq!(part.uvs, [[0.0, 0.0], [1.0, 0.0], [0.0, 1.0]]);
    assert_eq!(part.material, Some(0));
    let material = model.materials[0];
    assert_eq!(material.base_color, [1.0, 0.5, 0.25, 1.0]);
    assert_eq!(material.base_color_image, Some(0));
    assert_eq!((material.metallic, material.roughness), (0.0, 0.7));
    assert_eq!((model.images[0].width, model.images[0].height), (4, 2));
}

/// Un triangle habillé, avec les images données et ses matériaux.
fn dressed_glb(images: &[Vec<u8>], materials: &str) -> Vec<u8> {
    let mut bin = f32s(&[0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0]);
    bin.extend(f32s(&[0.0, 0.0, 1.0, 0.0, 0.0, 1.0]));
    let (mut views, mut list, mut textures) = (String::new(), Vec::new(), Vec::new());
    for (i, image) in images.iter().enumerate() {
        views += &format!(
            r#", {{"buffer": 0, "byteOffset": {}, "byteLength": {}}}"#,
            bin.len(),
            image.len()
        );
        bin.extend(image);
        bin.resize(bin.len().next_multiple_of(4), 0);
        list.push(format!(
            r#"{{"bufferView": {}, "mimeType": "image/png"}}"#,
            i + 2
        ));
        textures.push(format!(r#"{{"source": {i}}}"#));
    }
    let json = format!(
        r#"{{"asset": {{"version": "2.0"}}, "buffers": [{{"byteLength": {}}}],
  "bufferViews": [{{"buffer": 0, "byteLength": 36}}, {{"buffer": 0, "byteOffset": 36, "byteLength": 24}}{views}],
  "accessors": [
    {{"bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3", "min": [0,0,0], "max": [1,1,0]}},
    {{"bufferView": 1, "componentType": 5126, "count": 3, "type": "VEC2"}}],
  "images": [{}], "textures": [{}], "materials": [{materials}],
  "meshes": [{{"primitives": [{{"attributes": {{"POSITION": 0, "TEXCOORD_0": 1}}, "material": 0}}]}}],
  "nodes": [{{"mesh": 0}}]}}"#,
        bin.len(),
        list.join(","),
        textures.join(","),
    );
    glb(&json, &bin)
}

/// 14q-3c : les pores et les rides viennent d'une image de relief ; la peau est reconnue à son nom.
#[test]
fn a_relief_and_the_skin_are_read() {
    let material = r#"{"name": "Peau", "normalTexture": {"index": 1, "scale": 0.5},
        "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}}}"#;
    let model = load(&dressed_glb(&[png(4, 2), png(2, 8)], material)).unwrap();
    let m = model.materials[0];
    assert_eq!((m.base_color_image, m.relief_image), (Some(0), Some(1)));
    assert_eq!((m.relief, m.skin), (0.5, true));
    assert_eq!((model.images[1].width, model.images[1].height), (2, 8));

    // D'autres coordonnées d'image que les premières : on s'en passe.
    let other = material.replace(r#""scale""#, r#""texCoord": 1, "scale""#);
    let model = load(&dressed_glb(&[png(4, 2), png(2, 8)], &other)).unwrap();
    assert_eq!(model.materials[0].relief_image, None);
    assert_eq!(model.images.len(), 1);
    let named = |name: &str| {
        let bytes = dressed_glb(&[png(4, 2), png(2, 8)], &material.replace("Peau", name));
        load(&bytes).unwrap().materials[0].skin
    };
    assert!(named("Wolf3D_Skin") && !named("Veste"));
}

/// Un relief embellit : abîmé ou de trop, le modèle se montre sans lui.
#[test]
fn a_bad_relief_never_costs_the_model() {
    let material = r#"{"normalTexture": {"index": 1},
        "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}}}"#;
    let broken = vec![7; 40];
    let model = load(&dressed_glb(&[png(4, 2), broken.clone()], material)).unwrap();
    let m = model.materials[0];
    assert_eq!((m.base_color_image, m.relief_image), (Some(0), None));
    // La couleur, elle, compte : un modèle sans sa couleur ne serait pas le bon.
    assert!(load(&dressed_glb(&[broken, png(4, 2)], material)).is_err());

    // Trop d'images : les couleurs d'abord, puis les reliefs jusqu'à la limite.
    let many: Vec<String> = (0..4)
        .map(|i| {
            format!(
                r#"{{"normalTexture": {{"index": {}}}, "pbrMetallicRoughness": {{"baseColorTexture": {{"index": {i}}}}}}}"#,
                i + 4
            )
        })
        .collect();
    let images: Vec<_> = (0..8).map(|i| png(2 + i, 2)).collect();
    let limits = Limits {
        max_model_images: 5,
        ..Limits::default()
    };
    let bytes = dressed_glb(&images, &many.join(","));
    let model = decode_model(&bytes, Bundle::new(), limits).unwrap();
    assert_eq!(model.images.len(), 5);
    assert_eq!(model.images[4].width, 6, "le premier relief");
    let reliefs: Vec<_> = model.materials.iter().map(|m| m.relief_image).collect();
    assert_eq!(reliefs, [Some(4), None, None, None]);
}

/// La chaise de « ton IA architecte » (paquet @eco/architect, 14f), écrite en TypeScript :
/// le moteur la lit à sa vraie taille, en mètres, une forme partagée par ses huit pièces.
#[test]
fn the_architect_chair_reads_at_real_size() {
    let model = load(include_bytes!("data/architecte-chaise.glb")).unwrap();
    assert_eq!(model.parts.len(), 1, "une seule boîte d'un mètre, partagée");
    assert_eq!(
        model.instances.len(),
        8,
        "4 pieds, l'assise, 2 montants, le dossier"
    );
    let near = |a: Vec3, b: Vec3| (a - b).abs().max_element() < 1e-4;
    assert!(
        near(model.bounds.min, Vec3::new(-0.22, 0.0, -0.22)),
        "{:?}",
        model.bounds
    );
    assert!(
        near(model.bounds.max, Vec3::new(0.22, 0.85, 0.22)),
        "{:?}",
        model.bounds
    );
    // L'assise : 3 cm d'épaisseur, son dessus à 45 cm du sol.
    let seat = model
        .instances
        .iter()
        .map(|i| i.transform.to_scale_rotation_translation())
        .find(|(scale, _, _)| (scale.y - 0.03).abs() < 1e-5)
        .expect("l'assise");
    assert!((seat.2.y + seat.0.y / 2.0 - 0.45).abs() < 1e-5);
    let part = &model.parts[0];
    assert_eq!((part.positions.len(), part.triangles()), (24, 12));
    assert_eq!(part.material, Some(0));
    let wood = model.materials[0];
    assert_eq!((wood.metallic, wood.roughness), (0.0, 0.75));
    assert!(wood.base_color[0] > wood.base_color[1] && wood.base_color[1] > wood.base_color[2]);
}

#[test]
fn a_gltf_reads_only_the_files_given_with_it() {
    let json = triangle_json(
        r#"{"byteLength": 44, "uri": "donnees/tri.bin"}"#,
        INDICES,
        ONE_NODE,
    );
    let mut bundle = Bundle::new();
    bundle.insert("donnees/tri.bin", triangle_bin());
    let model = decode_model(json.as_bytes(), bundle, Limits::default()).unwrap();
    assert_eq!(model.triangles(), 1);

    // Sans le fichier : erreur claire.
    let error = decode_model(json.as_bytes(), Bundle::new(), Limits::default()).unwrap_err();
    assert_eq!(error.code(), "missing-file");

    // Données intégrées dans le texte.
    let inline = format!(
        r#"{{"byteLength": 44, "uri": "data:application/octet-stream;base64,{}"}}"#,
        base64(&triangle_bin())
    );
    let json = triangle_json(&inline, INDICES, ONE_NODE);
    assert!(decode_model(json.as_bytes(), Bundle::new(), Limits::default()).is_ok());

    for uri in [
        "https://exemple.com/tri.bin",
        "../tri.bin",
        "/etc/passwd",
        "file:///tri.bin",
    ] {
        let json = triangle_json(
            &format!(r#"{{"byteLength": 44, "uri": "{uri}"}}"#),
            INDICES,
            ONE_NODE,
        );
        let error = decode_model(json.as_bytes(), Bundle::new(), Limits::default()).unwrap_err();
        assert_eq!(error.code(), "forbidden-path", "{uri}");
    }
}

fn base64(bytes: &[u8]) -> String {
    const T: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let b = [
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        ];
        let n = (b[0] as u32) << 16 | (b[1] as u32) << 8 | b[2] as u32;
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(T[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// Remplace l'accesseur des indices par un accesseur piégé.
fn with_indices(accessor: &str) -> Vec<u8> {
    glb(
        &triangle_json(r#"{"byteLength": 44}"#, accessor, ONE_NODE),
        &triangle_bin(),
    )
}

#[test]
fn trapped_accessors_are_refused() {
    // Un indice qui désigne un sommet inexistant.
    let mut bin = triangle_bin();
    bin[36..38].copy_from_slice(&7u16.to_le_bytes());
    assert_eq!(
        code(&glb(
            &triangle_json(r#"{"byteLength": 44}"#, INDICES, ONE_NODE),
            &bin
        )),
        "corrupt"
    );

    for (what, accessor) in [
        (
            "hors de la vue",
            r#"{"bufferView": 1, "byteOffset": 4, "componentType": 5123, "count": 3, "type": "SCALAR"}"#,
        ),
        (
            "trop d'éléments",
            r#"{"bufferView": 1, "componentType": 5123, "count": 4, "type": "SCALAR"}"#,
        ),
        (
            "nombre géant",
            r#"{"bufferView": 1, "componentType": 5123, "count": 4611686018427387904, "type": "SCALAR"}"#,
        ),
        (
            "vide",
            r#"{"bufferView": 1, "componentType": 5123, "count": 0, "type": "SCALAR"}"#,
        ),
        (
            "mauvais type",
            r#"{"bufferView": 1, "componentType": 5126, "count": 1, "type": "VEC2"}"#,
        ),
        (
            "triangles incomplets",
            r#"{"bufferView": 1, "componentType": 5123, "count": 2, "type": "SCALAR"}"#,
        ),
    ] {
        let error = load(&with_indices(accessor)).expect_err(what);
        assert_eq!(error.code(), "corrupt", "{what} : {error}");
    }

    // Une vue qui dépasse les données.
    let json = triangle_json(r#"{"byteLength": 44}"#, INDICES, ONE_NODE).replace(
        r#""byteOffset": 36, "byteLength": 6"#,
        r#""byteOffset": 40, "byteLength": 6"#,
    );
    assert_eq!(code(&glb(&json, &triangle_bin())), "corrupt");

    // Des données annoncées plus longues qu'elles ne sont.
    let json = triangle_json(r#"{"byteLength": 4000}"#, INDICES, ONE_NODE);
    assert_eq!(code(&glb(&json, &triangle_bin())), "corrupt");

    // Un pas entre éléments plus petit qu'un élément.
    let json = triangle_json(r#"{"byteLength": 44}"#, INDICES, ONE_NODE).replace(
        r#""byteOffset": 0, "byteLength": 36}"#,
        r#""byteOffset": 0, "byteLength": 36, "byteStride": 4}"#,
    );
    assert!(load(&glb(&json, &triangle_bin())).is_err());
}

#[test]
fn endless_or_huge_trees_are_refused() {
    // Un objet qui se contient lui-même.
    let cycle = r#""nodes": [{"mesh": 0, "children": [0]}], "scenes": [{"nodes": [0]}]"#;
    let bytes = glb(
        &triangle_json(r#"{"byteLength": 44}"#, INDICES, cycle),
        &triangle_bin(),
    );
    assert!(load(&bytes).is_err());

    // Un arbre qui se dédouble à chaque étage : 2^40 chemins.
    let mut nodes = Vec::new();
    for level in 0..40 {
        let children = if level < 39 {
            format!(r#", "children": [{}, {}]"#, 2 * level + 2, 2 * level + 3)
        } else {
            String::new()
        };
        for _ in 0..2 {
            nodes.push(format!(r#"{{"mesh": 0{children}}}"#));
        }
    }
    let tree = format!(
        r#""nodes": [{}], "scenes": [{{"nodes": [0]}}]"#,
        nodes.join(",")
    );
    let error = load(&glb(
        &triangle_json(r#"{"byteLength": 44}"#, INDICES, &tree),
        &triangle_bin(),
    ))
    .unwrap_err();
    assert!(
        matches!(error.code(), "model-too-large" | "corrupt"),
        "{error}"
    );
}

#[test]
fn unsupported_or_oversized_models_say_why() {
    let lines = triangle_json(r#"{"byteLength": 44}"#, INDICES, ONE_NODE)
        .replace(r#""indices": 1}"#, r#""indices": 1, "mode": 1}"#);
    assert_eq!(code(&glb(&lines, &triangle_bin())), "unsupported");

    let sparse = r#"{"bufferView": 1, "componentType": 5123, "count": 3, "type": "SCALAR",
        "sparse": {"count": 1, "indices": {"bufferView": 1, "componentType": 5123},
                   "values": {"bufferView": 1}}}"#;
    assert!(matches!(
        load(&with_indices(sparse)).unwrap_err().code(),
        "unsupported" | "corrupt"
    ));

    let limits = Limits {
        max_vertices: 2,
        ..Limits::default()
    };
    let error = decode_model(&triangle_glb(), Bundle::new(), limits).unwrap_err();
    assert_eq!(error.code(), "model-too-large");
    assert!(error.to_string().contains("sommets"));
}

#[test]
fn broken_files_never_panic() {
    let good = triangle_glb();
    assert!(load(b"glTF").is_err());
    assert!(load(b"{ pas du json").is_err());
    assert!(
        load(br#"{"asset": {"version": "2.0"}}"#).is_err(),
        "aucune forme"
    );
    // Chaque longueur tronquée, et des octets changés un par un : jamais de plantage.
    for cut in (0..good.len()).step_by(7) {
        let _ = load(&good[..cut]);
    }
    for i in (0..good.len()).step_by(3) {
        for value in [0u8, 0xFF, 0x7F] {
            let mut bytes = good.clone();
            bytes[i] = value;
            let _ = load(&bytes);
        }
    }
}

#[test]
fn a_surface_says_how_much_it_shines() {
    let glb = dressed_glb(
        &[],
        r#"{"extensions": {"KHR_materials_specular": {"specularFactor": 0.25}}}, {}"#,
    );
    let model = load(&glb).unwrap();
    assert_eq!(model.materials[0].shine, 0.25);
    assert_eq!(model.materials[1].shine, 1.0);
}

/// Allégé pour un jeu (ADR-181) : le moteur n'a pas ces décodeurs, et le dit au lieu de montrer n'importe quoi.
#[test]
fn a_model_made_lighter_for_a_game_is_refused_with_a_reason() {
    for name in ["EXT_meshopt_compression", "KHR_texture_basisu"] {
        let extra = format!(
            r#""nodes": [{{"mesh": 0}}], "scenes": [{{"nodes": [0]}}], "extensionsUsed": ["{name}"], "extensionsRequired": ["{name}"]"#
        );
        let file = glb(
            &triangle_json(r#"{"byteLength": 44}"#, INDICES, &extra),
            &triangle_bin(),
        );
        let error = load(&file).expect_err("sans décodeur");
        assert_eq!(error.code(), "unsupported");
        assert!(error.to_string().contains("fichier d'origine"), "{error}");
    }
}
