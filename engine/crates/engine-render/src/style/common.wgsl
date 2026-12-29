// Partie commune aux passes des styles graphiques (phase 14k-1), placée devant chacune d'elles.
// `Globals`, `VertexIn` et `InstanceIn` sont ceux de scene.wgsl ; `Style` porte les réglages
// du style, la caméra et le soleil.

struct Globals {
    view_proj: mat4x4<f32>,
    overlay: mat4x4<f32>,
    eye: vec4<f32>,
    ambient: vec4<f32>,
    sun_dir: vec4<f32>,
    sun_color: vec4<f32>,
    // x : nombre de lampes.
    counts: vec4<f32>,
    // xyz : position, w : portée.
    point_pos: array<vec4<f32>, 4>,
    point_color: array<vec4<f32>, 4>,
};

struct Style {
    // x : style (2 animé, 3 crayonné, 4 comics, 5 réaliste), y : intensité, z : 1 = encoder en
    // sRGB, w : échelle des traits (1 pour une image de 540 points de haut).
    params: vec4<f32>,
    // xy : taille de l'image, z : points par unité (à une unité de distance en perspective),
    // w : 1 = perspective, 0 = orthographique.
    size: vec4<f32>,
    // xyz : direction du regard, w : distance la plus lointaine.
    look: vec4<f32>,
    // x : taille d'un point de l'image des ombres, y : décalage le long de la normale,
    // z : force des ombres (0 : pas de soleil), w : flou de leur bord, en part de l'image des ombres
    // (0 : net).
    sun: vec4<f32>,
    // rgb : couleur du fond (linéaire), a : 1 si l'image des formes est dessinée.
    back: vec4<f32>,
    sun_matrix: mat4x4<f32>,
};

struct VertexIn {
    @location(0) position: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) color: vec3<f32>,
    @location(9) uv: vec2<f32>,
};

struct InstanceIn {
    @location(3) model_0: vec4<f32>,
    @location(4) model_1: vec4<f32>,
    @location(5) model_2: vec4<f32>,
    @location(6) model_3: vec4<f32>,
    // rgb : couleur, a : force des reflets.
    @location(7) color: vec4<f32>,
    // x : finesse des reflets, y : lumière propre, z : 1 = sans éclairage.
    @location(8) params: vec4<f32>,
};

fn to_world(v: VertexIn, i: InstanceIn) -> vec4<f32> {
    return mat4x4<f32>(i.model_0, i.model_1, i.model_2, i.model_3) * vec4<f32>(v.position, 1.0);
}

// La normale se divise par l'échelle au carré de chaque axe (voir scene.wgsl).
fn world_normal(v: VertexIn, i: InstanceIn) -> vec3<f32> {
    let c0 = i.model_0.xyz;
    let c1 = i.model_1.xyz;
    let c2 = i.model_2.xyz;
    return mat3x3<f32>(c0, c1, c2) * (v.normal / vec3<f32>(dot(c0, c0), dot(c1, c1), dot(c2, c2)));
}
