// Partie commune aux passes des styles graphiques (phase 14k-1), placée devant chacune d'elles.
// `Globals` est celui de scene.wgsl ; les objets arrivent par vertex.wgsl ; `Style` porte les réglages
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
