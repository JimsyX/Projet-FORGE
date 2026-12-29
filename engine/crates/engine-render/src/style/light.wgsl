// La lumière des styles, partagée par surface.wgsl et par les matières vivantes : la même que
// scene.wgsl, avec les ombres du soleil et la façon d'éclairer du style, dosée par l'intensité.

@group(0) @binding(0) var<uniform> g: Globals;
@group(1) @binding(0) var base_color: texture_2d<f32>;
@group(1) @binding(1) var base_sampler: sampler;
@group(2) @binding(0) var<uniform> style: Style;
@group(2) @binding(1) var shadow_map: texture_depth_2d;
@group(2) @binding(2) var shadow_sampler: sampler_comparison;

const PI: f32 = 3.14159265;

fn is_anime() -> bool { return style.params.x > 1.5 && style.params.x < 2.5; }
fn is_crayon() -> bool { return style.params.x > 2.5 && style.params.x < 3.5; }
fn is_comics() -> bool { return style.params.x > 3.5 && style.params.x < 4.5; }
fn is_real() -> bool { return style.params.x > 4.5; }

fn luminance(c: vec3<f32>) -> f32 {
    return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
}

// Part du soleil reçue (0 : à l'ombre), lissée sur 3 × 3 lectures ; plus douce en réaliste. `at` : le point
// de l'écran.
fn sunlight(world: vec3<f32>, n: vec3<f32>, at: vec2<f32>) -> f32 {
    let p = style.sun_matrix * vec4<f32>(world + n * style.sun.y, 1.0);
    let uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
    // Hors de l'image des ombres : en plein soleil.
    if (any(uv <= vec2<f32>(0.0)) || any(uv >= vec2<f32>(1.0)) || p.z >= 1.0) {
        return 1.0;
    }
    var seen = 0.0;
    if (style.sun.w > 0.0) {
        // Un bord doux : douze lectures en spirale, qui tournent d'un point à l'autre de l'écran.
        let turn = fract(52.9829189 * fract(dot(floor(at), vec2<f32>(0.06711056, 0.00583715)))) * 2.0 * PI;
        for (var k = 0; k < 12; k++) {
            let a = f32(k) * 2.3999632 + turn;
            let o = vec2<f32>(cos(a), sin(a)) * sqrt((f32(k) + 0.5) / 12.0) * style.sun.w;
            seen += textureSampleCompareLevel(shadow_map, shadow_sampler, uv + o, p.z);
        }
        seen /= 12.0;
    } else {
        let spread = style.sun.x * select(0.6, 1.5, is_real());
        for (var y = -1; y <= 1; y++) {
            for (var x = -1; x <= 1; x++) {
                let o = vec2<f32>(f32(x), f32(y)) * spread;
                seen += textureSampleCompareLevel(shadow_map, shadow_sampler, uv + o, p.z);
            }
        }
        seen /= 9.0;
    }
    return mix(1.0, seen, style.sun.z);
}

// La lumière en aplats : ombre, demi-teinte, pleine lumière.
fn bands(x: f32) -> f32 {
    return smoothstep(0.02, 0.05, x) * 0.6 + smoothstep(0.5, 0.53, x) * 0.4;
}

struct Lit {
    diffuse: vec3<f32>,
    spec: vec3<f32>,
};

// La peau laisse passer un peu de lumière : le bord de l'ombre y est plus doux et plus
// rouge, et les petits creux s'y remplissent de rouge. `smooth_normal` : la surface sans son relief.
var<private> skin: f32 = 0.0;
var<private> smooth_normal: vec3<f32> = vec3<f32>(0.0);

// Ce que reçoit une surface tournée comme `n` d'une lumière venant de `l`, pour chaque couleur.
fn lambert(n: vec3<f32>, l: vec3<f32>) -> vec3<f32> {
    let direct = dot(n, l);
    if (skin < 0.5) {
        return vec3<f32>(max(direct, 0.0));
    }
    let through = vec3<f32>(0.3, 0.1, 0.05);
    let ndl = mix(vec3<f32>(direct), vec3<f32>(dot(smooth_normal, l)), through * 2.0);
    return max((ndl + through) / (1.0 + through), vec3<f32>(0.0));
}

// Diffus et reflet d'une lumière venant de `l` ; `seen` : la part qui arrive (ombre).
fn shade(n: vec3<f32>, v: vec3<f32>, l: vec3<f32>, color: vec3<f32>, shininess: f32, seen: f32) -> Lit {
    let ndl = max(dot(n, l), 0.0);
    let ndh = max(dot(n, normalize(l + v)), 0.0);
    var light = lambert(n, l) * seen;
    var glint = select(0.0, pow(ndh, shininess), ndl > 0.0) * seen;
    let amount = style.params.y;
    if (is_real()) {
        // Reflet physique (GGX) : la rugosité vient de la finesse des reflets.
        let a2 = 2.0 / (shininess + 2.0);
        let d = ndh * ndh * (a2 - 1.0) + 1.0;
        let k = 0.5 * sqrt(a2);
        let ndv = max(dot(n, v), 0.05);
        let visible = 0.25 / ((ndl * (1.0 - k) + k) * (ndv * (1.0 - k) + k));
        glint = mix(glint, a2 / (PI * d * d) * visible * ndl * seen, amount);
    } else if (is_anime() || is_comics()) {
        light = mix(light, vec3<f32>(bands(light.y)), amount);
        glint = mix(glint, smoothstep(0.45, 0.55, glint), amount);
    }
    return Lit(color * light, color * glint);
}

// Courbe de film : les fortes lumières s'arrondissent au lieu de brûler.
fn filmic(x: vec3<f32>) -> vec3<f32> {
    let y = x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14);
    return clamp(y, vec3<f32>(0.0), vec3<f32>(1.0));
}

// Toute la lumière reçue au point `world` : ambiance, soleil (avec ses ombres) et lampes.
fn gather(world: vec3<f32>, n: vec3<f32>, v: vec3<f32>, shininess: f32, at: vec2<f32>) -> Lit {
    let real = select(0.0, style.params.y, is_real());
    // Réaliste : le ciel éclaire d'en haut (bleuté), le sol renvoie un peu de lumière chaude.
    let sky = mix(vec3<f32>(0.75, 0.62, 0.5), vec3<f32>(1.25, 1.4, 1.65), n.y * 0.5 + 0.5);
    var diffuse = g.ambient.rgb * mix(vec3<f32>(1.0), sky, real);
    var spec = vec3<f32>(0.0);
    var seen = 1.0;
    // Une surface qui tourne le dos au soleil n'en reçoit rien : inutile de chercher son ombre.
    let facing = max(dot(n, g.sun_dir.xyz), select(-1.0, dot(smooth_normal, g.sun_dir.xyz), skin > 0.5));
    if (style.sun.z > 0.0 && facing > select(0.0, -0.3, skin > 0.5)) {
        seen = sunlight(world, n, at);
    }
    let warm = mix(vec3<f32>(1.0), vec3<f32>(1.75, 1.62, 1.42), real);
    let sun = shade(n, v, g.sun_dir.xyz, g.sun_color.rgb * warm, shininess, seen);
    diffuse += sun.diffuse;
    spec += sun.spec;
    for (var k = 0; k < 4; k++) {
        if (f32(k) >= g.counts.x) {
            break;
        }
        let to_light = g.point_pos[k].xyz - world;
        let dist = length(to_light);
        let fade = clamp(1.0 - dist / max(g.point_pos[k].w, 0.001), 0.0, 1.0);
        let lit = shade(n, v, to_light / max(dist, 0.0001), g.point_color[k].rgb * fade * fade, shininess, 1.0);
        diffuse += lit.diffuse;
        spec += lit.spec;
    }
    return Lit(diffuse, spec);
}

