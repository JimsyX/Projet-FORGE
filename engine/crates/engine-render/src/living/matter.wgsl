// Les matières vivantes (14k-3) : à quoi ressemble un point de l'eau, de la lave, d'un hologramme
// ou d'un métal. Ces fonctions ne parlent ni de lumière reçue ni de caméra : elles décrivent la
// surface (`Look`), et living/surface.wgsl l'éclaire. Tout est calculé, aucune image à charger.

// Numéros des matières (voir `matter_code` dans renderer.rs). Ceux qui dépassent 0,5 ne font pas
// d'ombre (style/shadow.wgsl).
const WATER: f32 = 2.0;
const HOLOGRAM: f32 = 3.0;
const LAVA: f32 = -2.0;
const METAL: f32 = -3.0;

const TURN: f32 = 6.2831853;

// Un point de la surface.
struct Spot {
    // Place dans la scène, en mètres : deux dalles d'eau voisines se prolongent.
    world: vec3<f32>,
    // Place sur l'objet, en mètres : ce motif-là tourne avec l'objet.
    local: vec3<f32>,
    normal: vec3<f32>,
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

// Eau. a : vagues, b : transparence.
fn water(s: Spot) -> Look {
    let t = s.time;
    // Une houle lente, deux clapots qui se croisent et des rides fines.
    let far = cloud(s.world * 0.9 + vec3<f32>(t * 0.2, t * 0.06, t * 0.14));
    let near = cloud(s.world * 2.6 + far.xyz * 0.12 + vec3<f32>(-t * 0.42, t * 0.15, t * 0.36));
    let cross = cloud(s.world * 4.3 + vec3<f32>(t * 0.5, -t * 0.2, -t * 0.44));
    let fine = cloud(s.world * 11.0 + vec3<f32>(t * 0.9, t * 0.4, t * 1.1));
    let detail = visible(s, 11.0);
    let slope = far.xyz * 0.35 + near.xyz * 0.5 + cross.xyz * 0.45 + fine.xyz * 0.4 * detail;
    let n = tilted(s.normal, slope * (0.04 + s.a * 0.55));
    let height = far.w * 0.3 + near.w * 0.4 + cross.w * 0.3;
    let knot = net(s.world * 5.2 + near.xyz * 0.25, s.normal, t);
    let web = (0.3 * pow(knot, 3.0) + 0.9 * pow(knot, 11.0)) * (0.35 + 0.65 * s.a) * visible(s, 3.0);
    // L'écume, sur les crêtes des grosses vagues seulement.
    let lace = cloud(s.world * 9.0 + (near.xyz + cross.xyz) * 0.5 + vec3<f32>(t * 0.3)).w;
    let foam = smoothstep(0.52, 0.86, height + (mix(0.5, lace, detail) - 0.5) * 0.55) * smoothstep(0.5, 1.0, s.a);
    let rim = 0.03 + 0.97 * grazing(n, s.view);
    var look: Look;
    let deep = s.tint * s.tint * 0.55 + s.tint * 0.12;
    look.base = mix(mix(deep, s.tint, smoothstep(0.3, 0.75, height)) + web * 0.55 * (s.tint + 0.35), vec3<f32>(0.9), foam);
    look.normal = n;
    look.glow = vec3<f32>(0.0);
    look.shine = vec3<f32>(rim) * (1.0 - foam);
    look.rough = 0.06;
    look.specular = 1.4 * (1.0 - foam);
    look.shininess = 220.0;
    look.opacity = clamp(mix(0.98, 0.28, s.b) + rim * 0.7 + foam * 0.6 + web * 0.3, 0.0, 1.0);
    return look;
}

// Lave. a : chaleur, b : taille des plaques.
fn lava(s: Spot) -> Look {
    let t = s.time;
    let size = mix(5.0, 1.4, s.b);
    let drift = vec3<f32>(t * 0.1, -t * 0.04, t * 0.07);
    // La croûte se plisse : un premier nuage déplace les suivants.
    let fold = cloud(s.world * size * 0.55 - drift * 0.6);
    let q = s.world * size + fold.xyz * 0.45;
    let plate = cloud(q + drift);
    let crumb = cloud(q * 2.7 - drift * 1.5 + plate.xyz * 0.2);
    let sand = cloud(q * 6.3 + crumb.xyz * 0.35);
    let detail = visible(s, size * 6.3);
    // 1 au milieu d'une fissure, 0 au milieu d'une plaque.
    let seam = 1.0 - abs(plate.w * 2.0 - 1.0) * 1.35 + (crumb.w - 0.5) * 0.45 + (sand.w - 0.5) * 0.14 * detail;
    let level = mix(1.02, 0.34, s.a);
    let heat = smoothstep(level - 0.32, level + 0.34, seam);
    let beat = 0.88 + 0.12 * sin(t * 1.3 + fold.w * 9.0);
    // Du rouge sombre à la couleur de l'objet, puis au jaune vif au cœur.
    let ember = s.tint * s.tint * 0.5 * smoothstep(0.02, 0.35, heat);
    let hot = s.tint * smoothstep(0.25, 0.7, heat) + vec3<f32>(0.42, 0.34, 0.09) * smoothstep(0.6, 1.0, heat);
    var look: Look;
    look.base = (vec3<f32>(0.03, 0.025, 0.024) + s.tint * 0.025) * (0.5 + 1.1 * mix(0.5, sand.w, detail));
    look.normal = tilted(s.normal, (plate.xyz * 0.25 + crumb.xyz * 0.3 + sand.xyz * 0.16 * detail) * (1.0 - heat));
    look.glow = (ember + hot) * (0.75 + 0.45 * s.a) * beat;
    look.shine = vec3<f32>(0.02);
    look.rough = 0.7;
    look.specular = 0.22;
    look.shininess = 18.0;
    look.opacity = 1.0;
    return look;
}

// Hologramme. a : lignes, b : transparence.
fn hologram(s: Spot) -> Look {
    let t = s.time;
    // Des lignes horizontales ; sur une face couchée, elles suivent la profondeur.
    let flat_face = smoothstep(0.985, 0.999, abs(s.normal.y));
    let along = vec2<f32>(s.world.y, s.world.z);
    let waves = 0.5 + 0.5 * cos((along * 22.0 - t * 0.8) * TURN);
    let line = mix(1.0, mix(0.55, mix(waves.x, waves.y, flat_face), visible(s, 22.0)), s.a);
    // Une bande plus claire balaie l'objet ; la lumière tremble à peine (pas de clignotement).
    let bars = smoothstep(vec2<f32>(0.86), vec2<f32>(0.98), fract(along * 0.45 - t * 0.22));
    let sweep = mix(bars.x, bars.y, flat_face) * step(0.0001, t);
    let shiver = 1.0 - 0.06 * sin(t * 11.0) * sin(t * 7.3);
    let edge = pow(1.0 - clamp(dot(s.normal, s.view), 0.0, 1.0), 2.0);
    var look: Look;
    look.base = vec3<f32>(0.0);
    look.normal = s.normal;
    look.glow = (s.tint * (0.3 + 0.75 * line + 0.9 * edge + 0.7 * sweep) + vec3<f32>(0.25) * (edge + sweep)) * shiver;
    look.shine = vec3<f32>(0.0);
    look.rough = 1.0;
    look.specular = 0.0;
    look.shininess = 8.0;
    look.opacity = clamp(mix(0.95, 0.18, s.b) * (0.35 + 0.65 * line) + edge * 0.45 + sweep * 0.25, 0.0, 1.0);
    return look;
}

// Métal. a : poli, b : brossage, c : rouille.
fn metal(s: Spot) -> Look {
    // Le brossage : un grain très allongé dans le sens de la largeur de l'objet.
    let coarse = (cloud(s.local * vec3<f32>(0.7, 21.0, 21.0)).w - 0.5) * visible(s, 21.0);
    let thin = (cloud(s.local * vec3<f32>(2.0, 64.0, 64.0)).w - 0.5) * visible(s, 64.0);
    let brush = (coarse * 0.7 + thin) * s.b;
    // Une tôle n'est jamais tout à fait plate : le reflet y glisse.
    let sheet = cloud(s.local * 1.3 + 11.0).xyz * 0.07;
    // La rouille : des taches aux bords rongés, qui s'étendent avec le réglage.
    let flake = cloud(s.local * 11.0);
    let bite = cloud(s.local * 4.7 + flake.xyz * 0.12 + 3.0);
    let blot = cloud(s.local * 1.9 + bite.xyz * 0.22 + 7.0).w * 0.55 + bite.w * 0.3
        + mix(0.5, flake.w, visible(s, 11.0)) * 0.15;
    let level = mix(0.84, 0.16, s.c);
    let rust = smoothstep(level - 0.03, level + 0.06, blot) * step(0.005, s.c);
    let fine = mix(0.5, cloud(s.local * 23.0 + flake.xyz * 0.5).w, visible(s, 23.0));
    let rim = grazing(s.normal, s.view);
    var look: Look;
    look.base = mix(s.tint * 0.16, mix(vec3<f32>(0.12, 0.035, 0.012), vec3<f32>(0.4, 0.14, 0.04), fine), rust);
    look.normal = tilted(s.normal, sheet + vec3<f32>(0.0, brush * 0.4, brush * 0.4) + flake.xyz * 0.12 * rust * visible(s, 11.0));
    look.glow = vec3<f32>(0.0);
    look.shine = mix(s.tint, vec3<f32>(1.0), rim) * (1.0 + brush * 3.2) * (1.0 - rust);
    look.rough = clamp(mix(0.75, 0.02, s.a) + s.b * 0.12, 0.0, 1.0);
    look.specular = mix(0.35, 1.0, s.a) * (1.0 - rust * 0.95);
    look.shininess = mix(10.0, 180.0, s.a * s.a);
    look.opacity = 1.0;
    return look;
}

fn matter(kind: f32, s: Spot) -> Look {
    if (kind > 2.5) {
        return hologram(s);
    } else if (kind > 0.0) {
        return water(s);
    } else if (kind > -2.5) {
        return lava(s);
    }
    return metal(s);
}
