// Ce que partagent toutes les matières (14k-3), prêtes à l'emploi ou faites soi-même : un point de
// la surface (`Spot`), son aspect (`Look`) et les motifs. Ces fonctions ne parlent ni de lumière
// reçue ni de caméra : elles décrivent la surface, et living/surface.wgsl l'éclaire. Tout est
// calculé, aucune image à charger.

const TURN: f32 = 6.2831853;

// Un point de la surface.
struct Spot {
    // Place dans la scène, en mètres : deux dalles d'eau voisines se prolongent.
    world: vec3<f32>,
    // Place sur l'objet, en mètres : ce motif-là tourne avec l'objet.
    local: vec3<f32>,
    normal: vec3<f32>,
    // La même normale, dans le repère de `local`.
    local_normal: vec3<f32>,
    // Vers l'œil.
    view: vec3<f32>,
    // Ce que couvre un point de l'image, en mètres : un détail plus fin s'efface au lieu de
    // scintiller.
    grain: f32,
    // Couleur de l'objet.
    tint: vec3<f32>,
    // Les deux premiers réglages, de 0 à 1.
    a: f32,
    b: f32,
    // Où en est le mouvement, en secondes.
    time: f32,
    // Le troisième réglage, de 0 à 1.
    c: f32,
};

// L'aspect d'un point.
struct Look {
    // Couleur éclairée.
    base: vec3<f32>,
    normal: vec3<f32>,
    // Lumière propre.
    glow: vec3<f32>,
    // Part du ciel reflétée, par couleur, et flou de ce reflet (0 : miroir).
    shine: vec3<f32>,
    rough: f32,
    // Force et finesse des reflets des lampes.
    specular: f32,
    shininess: f32,
    opacity: f32,
};

// Un nombre de 0 à 1 qui semble tiré au hasard, toujours le même au même endroit. Calculé en
// nombres entiers : toutes les cartes graphiques donnent le même. (Aucun ne dépasse 2 147 483 647 :
// certaines cartes OpenGL ES rabotent les plus grands, et les motifs se répéteraient.)
fn chance(p: vec3<i32>) -> f32 {
    let q = bitcast<vec3<u32>>(p) * vec3<u32>(0x6da6b343u, 0x58163841u, 0x4b1ab31fu);
    var h = (q.x ^ q.y) ^ q.z;
    h = (h ^ (h >> 13u)) * 0x5bd1e995u;
    h = h ^ (h >> 15u);
    return f32(h & 0xffffu) / 65535.0;
}

// Un nuage continu : w, sa valeur (0 à 1) ; xyz, sa pente.
fn cloud(p: vec3<f32>) -> vec4<f32> {
    let i = vec3<i32>(floor(p));
    let f = p - floor(p);
    let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    let du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
    let a = chance(i);
    let b = chance(i + vec3<i32>(1, 0, 0));
    let c = chance(i + vec3<i32>(0, 1, 0));
    let d = chance(i + vec3<i32>(1, 1, 0));
    let e = chance(i + vec3<i32>(0, 0, 1));
    let k = chance(i + vec3<i32>(1, 0, 1));
    let l = chance(i + vec3<i32>(0, 1, 1));
    let m = chance(i + vec3<i32>(1, 1, 1));
    let xy = a - b - c + d;
    let yz = a - c - e + l;
    let zx = a - b - e + k;
    let xyz = b + c - d + e - k - l + m - a;
    let value = a + (b - a) * u.x + (c - a) * u.y + (e - a) * u.z
        + xy * u.x * u.y + yz * u.y * u.z + zx * u.z * u.x + xyz * u.x * u.y * u.z;
    let slope = vec3<f32>(
        (b - a) + xy * u.y + zx * u.z + xyz * u.y * u.z,
        (c - a) + yz * u.z + xy * u.x + xyz * u.z * u.x,
        (e - a) + zx * u.x + yz * u.y + xyz * u.x * u.y);
    return vec4<f32>(du * slope, value);
}

// Reste-t-il un détail de `per_metre` motifs par mètre ? 1 : bien visible, 0 : plus fin qu'un
// point de l'image.
fn visible(s: Spot, per_metre: f32) -> f32 {
    return 1.0 - smoothstep(0.2, 0.7, s.grain * per_metre);
}

// La normale penchée par une pente, sans sortir de la surface.
fn tilted(n: vec3<f32>, slope: vec3<f32>) -> vec3<f32> {
    return normalize(n - (slope - n * dot(slope, n)));
}

// Fresnel : une surface vue de biais reflète plus.
fn grazing(n: vec3<f32>, v: vec3<f32>) -> f32 {
    return pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 5.0);
}

// Le filet de lumière qui danse au fond d'une piscine : un quadrillage dont les lignes ondulent.
// 1 sur une ligne. L'axe de la normale ne compte pas : chaque face a son filet.
fn net(p: vec3<f32>, n: vec3<f32>, t: f32) -> f32 {
    var q = p;
    for (var k = 0; k < 3; k++) {
        q += 0.62 * sin(q.yzx * 1.35 + vec3<f32>(0.9, -0.7, 0.8) * t + f32(k) * 2.1);
    }
    let line = abs(sin(q)) + n * n * 2.0;
    return 1.0 - min(min(line.x, min(line.y, line.z)), 1.0);
}
