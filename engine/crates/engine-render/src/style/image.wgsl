
// Passe d'image des styles : elle reçoit l'image de la scène (couleur et éclairage de chaque
// point, voir surface.wgsl) et l'image des formes (relief et distance), et dessine le style. Tout
// est mélangé à l'image normale selon l'intensité.

@group(0) @binding(0) var<uniform> style: Style;
@group(0) @binding(1) var scene: texture_2d<f32>;
@group(0) @binding(2) var forms: texture_2d<f32>;

// Un seul triangle qui couvre tout l'écran.
@vertex
fn vs_main(@builtin(vertex_index) index: u32) -> @builtin(position) vec4<f32> {
    let x = f32((index << 1u) & 2u);
    let y = f32(index & 2u);
    return vec4<f32>(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.0, 1.0);
}

fn encode_srgb(c: vec3<f32>) -> vec3<f32> {
    let low = c * 12.92;
    let high = 1.055 * pow(c, vec3<f32>(1.0 / 2.4)) - vec3<f32>(0.055);
    return select(high, low, c <= vec3<f32>(0.0031308));
}

fn decode_srgb(c: vec3<f32>) -> vec3<f32> {
    let high = pow((c + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4));
    return select(high, c / 12.92, c <= vec3<f32>(0.04045));
}

fn luminance(c: vec3<f32>) -> f32 {
    return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
}

fn vivid(c: vec3<f32>, k: f32) -> vec3<f32> {
    return clamp(mix(vec3<f32>(luminance(c)), c, k), vec3<f32>(0.0), vec3<f32>(1.0));
}

// --- Les formes : relief et distance ---

struct Form {
    normal: vec3<f32>,
    away: f32,
};

fn form(p: vec2<f32>) -> Form {
    let t = textureLoad(forms, vec2<i32>(p), 0);
    let o = t.xy * 2.0 - 1.0;
    var n = vec3<f32>(o, 1.0 - abs(o.x) - abs(o.y));
    let f = max(-n.z, 0.0);
    n.x += select(f, -f, n.x >= 0.0);
    n.y += select(f, -f, n.y >= 0.0);
    return Form(normalize(n), max(t.z + t.w / 255.0, 0.00002) * style.look.w);
}

// Deux points opposés autour de `p` tiennent-ils dans l'image ? (Sinon, on ne compare pas : le
// bord de l'image n'est pas un contour.)
fn inside(p: vec2<f32>, o: vec2<f32>) -> bool {
    let q = abs(p - style.size.xy * 0.5) + abs(o);
    return all(q < style.size.xy * 0.5);
}

// De combien le point `c` est derrière le milieu de ses deux voisins, en part de sa distance.
// Zéro sur toute surface plane, même vue de biais (en perspective, c'est l'inverse de la
// distance qui est régulier).
fn hollow(c: f32, a: f32, b: f32) -> f32 {
    if (style.size.w > 0.5) {
        return 0.5 * (c / a + c / b) - 1.0;
    }
    return (c - 0.5 * (a + b)) * style.size.z / 660.0;
}

// Le trait autour des formes, au point `p`, pour un trait de rayon `r` points (0 à 1). Un trait
// passe là où la distance saute ou là où la surface tourne d'un coup. Si presque tous les voisins
// sont ailleurs, le détail est plus fin que le trait : il s'efface pour laisser voir la couleur.
fn contour(p: vec2<f32>, r: f32) -> f32 {
    if (!inside(p, vec2<f32>(0.0))) {
        return 0.0;
    }
    let c = form(p);
    // Ces six directions restent ici : en constante globale, certaines cartes OpenGL ES (dont
    // l'émulateur Android) perdent les réglages de tout le nuanceur, et le style disparaît.
    var taps = array<vec2<f32>, 6>(
        vec2<f32>(1.0, 0.0), vec2<f32>(0.5, 0.866), vec2<f32>(-0.5, 0.866),
        vec2<f32>(0.433, 0.25), vec2<f32>(0.0, 0.5), vec2<f32>(-0.433, 0.25));
    var sum = 0.0;
    for (var k = 0; k < 6; k++) {
        let o = taps[k] * r;
        if (!inside(p, o)) {
            continue;
        }
        let a = form(p + o);
        let b = form(p - o);
        let jump = abs(hollow(c.away, a.away, b.away)) > 0.008;
        // De quel côté la distance saute-t-elle ? Des deux, si l'objet est plus fin que le trait.
        let da = abs(c.away / a.away - 1.0);
        let db = abs(c.away / b.away - 1.0);
        sum += select(0.0, 1.0, (jump && da >= db * 0.5) || dot(a.normal, c.normal) < 0.75);
        sum += select(0.0, 1.0, (jump && db >= da * 0.5) || dot(b.normal, c.normal) < 0.75);
    }
    let share = sum / 12.0;
    return smoothstep(0.04, 0.36, share) * (1.0 - 0.75 * smoothstep(0.55, 0.95, share));
}

// Les creux (réaliste) : un point plus loin que le milieu de ses voisins reçoit moins de lumière.
// Les lectures tournent d'un point à l'autre selon un motif régulier : un grain très fin remplace
// les marches qu'on verrait sinon ; les plus éloignées comptent moins.
fn creases(p: vec2<f32>, r: f32) -> f32 {
    let c = form(p);
    let turn = fract(52.9829189 * fract(dot(floor(p), vec2<f32>(0.06711056, 0.00583715))));
    var sum = 0.0;
    var weight = 0.0;
    for (var k = 0; k < 10; k++) {
        let reach = (f32(k) + turn) / 10.0;
        let a = (f32(k) + turn) * 2.3999632;
        let o = vec2<f32>(cos(a), sin(a)) * (1.0 + r * reach);
        let part = 1.2 - reach;
        weight += part;
        if (!inside(p, o)) {
            continue;
        }
        let deep = hollow(c.away, form(p + o).away, form(p - o).away);
        sum += part * smoothstep(0.001, 0.01, deep) * (1.0 - smoothstep(0.03, 0.08, deep));
    }
    return sum / weight;
}

// --- Le papier et le crayon ---

fn hash(p: vec2<f32>) -> f32 {
    var q = fract(p * vec2<f32>(0.1031, 0.1030));
    q += dot(q, q.yx + 33.33);
    return fract((q.x + q.y) * q.x);
}

fn noise(p: vec2<f32>) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2<f32>(1.0, 0.0)), u.x),
        mix(hash(i + vec2<f32>(0.0, 1.0)), hash(i + vec2<f32>(1.0, 1.0)), u.x), u.y);
}

// Des traits parallèles, un peu tremblés, appuyés plus ou moins fort : 1 sur le trait.
fn strokes(p: vec2<f32>, angle: f32, spacing: f32, width: f32) -> f32 {
    let d = vec2<f32>(cos(angle), sin(angle));
    let along = dot(p, vec2<f32>(-d.y, d.x));
    let row = floor(dot(p, d) / spacing);
    let across = dot(p, d) + (noise(vec2<f32>(along * 0.012, row * 7.0)) - 0.5) * spacing * 0.9;
    let t = abs(fract(across / spacing) - 0.5) * spacing;
    let press = 0.55 + 0.45 * noise(vec2<f32>(along * 0.04, across * 0.3));
    return (1.0 - smoothstep(width * 0.5, width * 0.5 + 1.0, t)) * press;
}

// --- Les styles : la couleur vue `seen`, l'éclairage `light`, la part d'objet `cover` ---

// Animé : couleurs franches, trait fin teinté par la surface.
fn anime(p: vec2<f32>, seen: vec3<f32>, u: f32) -> vec3<f32> {
    let paint = vivid(seen * 1.05, 1.22);
    return mix(paint, seen * 0.2, contour(p, max(1.4 * u, 1.0)) * 0.95);
}

// Crayonné : papier, crayon de couleur léger, hachures dans l'ombre, contour repassé deux fois.
// `flat_shape` : un dessin de la couche 2D (texte, sprite) posé sur le fond. Le papier est clair :
// une couleur pâle y est foncée, et un blanc, qui disparaîtrait, est repassé à la mine grise.
fn crayon(p: vec2<f32>, color: vec3<f32>, flat_shape: bool, light: f32, cover: f32, u: f32) -> vec3<f32> {
    let white = smoothstep(0.7, 0.95, min(min(color.r, color.g), color.b));
    let pale = color * (1.0 - 0.45 * smoothstep(0.45, 0.8, luminance(color)));
    let drawn = mix(pale, vec3<f32>(0.3, 0.29, 0.31), white);
    let seen = select(color, drawn, flat_shape);
    let q = p / u;
    let paper = vec3<f32>(0.965, 0.945, 0.9) - (hash(p) * 0.025 + noise(q * 0.35) * 0.035);
    let tint = vivid(seen, 1.35);
    let grain = noise(vec2<f32>(q.x + q.y, q.x - q.y) * vec2<f32>(0.05, 0.4));
    var out = mix(paper, paper * (tint * 0.85 + 0.15), cover * (0.55 + 0.25 * grain));
    let dark = 1.0 - light;
    var ink = strokes(q, 0.8, 6.0, 1.3) * smoothstep(0.12, 0.35, dark);
    ink = max(ink, strokes(q, -0.7, 6.5, 1.3) * smoothstep(0.38, 0.55, dark));
    ink = max(ink, strokes(q, 1.6, 5.0, 1.2) * smoothstep(0.6, 0.8, dark));
    let lead = mix(vec3<f32>(0.2, 0.19, 0.21), tint * 0.45, 0.5);
    out = mix(out, lead, ink * 0.72 * cover);
    let shake = (vec2<f32>(noise(q * 0.03), noise(q * 0.03 + 57.0)) - 0.5) * 5.0 * u;
    let line = max(contour(p + shake, max(1.1 * u, 1.0)), 0.6 * contour(p - shake * 0.8, max(0.9 * u, 1.0)));
    return mix(out, vec3<f32>(0.16, 0.15, 0.17), line * (0.6 + 0.4 * noise(q * 0.2)));
}

// Comics : couleurs vives en aplat, trame de points dans l'ombre, contour épais.
fn comics(p: vec2<f32>, seen: vec3<f32>, light: f32, cover: f32, u: f32) -> vec3<f32> {
    let flat = min(vivid(seen, 1.45) * 1.08, vec3<f32>(1.0));
    let cell = max(6.0 * u, 3.0);
    let q = vec2<f32>(p.x + p.y, p.y - p.x) * 0.7071 / cell;
    let dark = clamp((0.94 - light) * 1.5, 0.0, 1.0) * cover;
    let radius = sqrt(dark) * 0.62;
    let edge = 0.7 / cell;
    let ink = (1.0 - smoothstep(radius - edge, radius + edge, length(fract(q) - 0.5))) * step(0.02, dark);
    let out = mix(flat, flat * vec3<f32>(0.34, 0.3, 0.42), ink);
    return mix(out, vec3<f32>(0.02, 0.02, 0.03), contour(p, max(2.4 * u, 1.2)));
}

@fragment
fn fs_main(@builtin(position) at: vec4<f32>) -> @location(0) vec4<f32> {
    let p = at.xy;
    let texel = textureLoad(scene, vec2<i32>(p), 0);
    let u = style.params.w;
    let kind = style.params.x;
    let seen = encode_srgb(clamp(texel.rgb, vec3<f32>(0.0), vec3<f32>(1.0)));
    // Voir surface.wgsl : 0 pour le fond, de 0,5 (ombre) à 1 (pleine lumière) pour un objet.
    let cover = smoothstep(0.0, 0.5, texel.a);
    // La couche 2D posée sur le fond n'a pas d'ombre : son opacité est une vraie transparence.
    let solid = form(p).away < style.look.w * 0.9995;
    let light = select(1.0, texel.a * 2.0 - 1.0, solid && texel.a >= 0.5);
    var out = seen;
    if (kind < 2.5) {
        out = anime(p, seen, u);
    } else if (kind < 3.5) {
        // Le fond sombre ne doit pas salir le bord des objets : on le retire avant de peindre.
        let own = (texel.rgb - style.back.rgb * (1.0 - cover)) / max(cover, 0.05);
        out = crayon(p, encode_srgb(clamp(own, vec3<f32>(0.0), vec3<f32>(1.0))), !solid, light, cover, u);
    } else if (kind < 4.5) {
        out = comics(p, seen, light, cover, u);
    } else if (cover > 0.0 && style.back.w > 0.5) {
        out = seen * (1.0 - 0.5 * creases(p, 26.0 * u));
    }
    var rgb = mix(seen, clamp(out, vec3<f32>(0.0), vec3<f32>(1.0)), style.params.y);
    if (style.params.z < 0.5) {
        rgb = decode_srgb(rgb);
    }
    return vec4<f32>(rgb, 1.0);
}
