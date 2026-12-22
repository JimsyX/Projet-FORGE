
// Passe 3D des styles : la même lumière que scene.wgsl, avec les ombres du soleil, puis la façon
// de peindre du style, dosée par l'intensité (à 0, c'est exactement scene.wgsl).
//
// L'opacité écrite dans l'image ne sert pas à la transparence : elle dit à la passe d'image
// (image.wgsl) à quel point chaque point est éclairé. 0 : le fond ; de 0,5 à 1 : un objet, de
// l'ombre à la pleine lumière.

@group(0) @binding(0) var<uniform> g: Globals;
@group(1) @binding(0) var base_color: texture_2d<f32>;
@group(1) @binding(1) var base_sampler: sampler;
@group(2) @binding(0) var<uniform> style: Style;
@group(2) @binding(1) var shadow_map: texture_depth_2d;
@group(2) @binding(2) var shadow_sampler: sampler_comparison;

struct VertexOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) world: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) color: vec3<f32>,
    @location(3) material: vec4<f32>,
    @location(4) uv: vec2<f32>,
};

@vertex
fn vs_main(v: VertexIn, i: InstanceIn) -> VertexOut {
    var out: VertexOut;
    let world = to_world(v, i);
    out.clip = g.view_proj * world;
    out.world = world.xyz;
    out.normal = world_normal(v, i);
    out.color = v.color * i.color.rgb;
    out.material = vec4<f32>(i.color.a, i.params.x, i.params.y, i.params.z);
    out.uv = v.uv;
    return out;
}

const PI: f32 = 3.14159265;

fn is_anime() -> bool { return style.params.x > 1.5 && style.params.x < 2.5; }
fn is_crayon() -> bool { return style.params.x > 2.5 && style.params.x < 3.5; }
fn is_comics() -> bool { return style.params.x > 3.5 && style.params.x < 4.5; }
fn is_real() -> bool { return style.params.x > 4.5; }

fn luminance(c: vec3<f32>) -> f32 {
    return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
}

// Part du soleil reçue (0 : à l'ombre), lissée sur 3 × 3 lectures ; plus douce en réaliste.
fn sunlight(world: vec3<f32>, n: vec3<f32>) -> f32 {
    let p = style.sun_matrix * vec4<f32>(world + n * style.sun.y, 1.0);
    let uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
    let spread = style.sun.x * select(0.6, 1.5, is_real());
    var sum = 0.0;
    for (var y = -1; y <= 1; y++) {
        for (var x = -1; x <= 1; x++) {
            let at = uv + vec2<f32>(f32(x), f32(y)) * spread;
            sum += textureSampleCompareLevel(shadow_map, shadow_sampler, at, p.z);
        }
    }
    // Hors de l'image des ombres : en plein soleil.
    let inside = all(uv > vec2<f32>(0.0)) && all(uv < vec2<f32>(1.0)) && p.z < 1.0;
    return mix(1.0, select(1.0, sum / 9.0, inside), style.sun.z);
}

// La lumière en aplats : ombre, demi-teinte, pleine lumière.
fn bands(x: f32) -> f32 {
    return smoothstep(0.02, 0.05, x) * 0.6 + smoothstep(0.5, 0.53, x) * 0.4;
}

struct Lit {
    diffuse: vec3<f32>,
    spec: vec3<f32>,
};

// Diffus et reflet d'une lumière venant de `l` ; `seen` : la part qui arrive (ombre).
fn shade(n: vec3<f32>, v: vec3<f32>, l: vec3<f32>, color: vec3<f32>, shininess: f32, seen: f32) -> Lit {
    let ndl = max(dot(n, l), 0.0);
    let ndh = max(dot(n, normalize(l + v)), 0.0);
    var light = ndl * seen;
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
        light = mix(light, bands(light), amount);
        glint = mix(glint, smoothstep(0.45, 0.55, glint), amount);
    }
    return Lit(color * light, color * glint);
}

// Courbe de film : les fortes lumières s'arrondissent au lieu de brûler.
fn filmic(x: vec3<f32>) -> vec3<f32> {
    let y = x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14);
    return clamp(y, vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn fs_main(in: VertexOut, @builtin(front_facing) front: bool) -> @location(0) vec4<f32> {
    // Lue avant tout choix : la lecture d'une image doit se faire pour tous les points.
    let color = in.color * textureSample(base_color, base_sampler, in.uv).rgb;
    let shininess = max(in.material.y, 1.0);
    let emissive = in.material.z;
    if (in.material.w > 0.5) {
        return vec4<f32>(color, 1.0);
    }
    let amount = style.params.y;
    let real = select(0.0, amount, is_real());
    let n = normalize(select(-in.normal, in.normal, front));
    let v = normalize(g.eye.xyz - in.world);
    // Réaliste : le ciel éclaire d'en haut (bleuté), le sol renvoie un peu de lumière chaude.
    let sky = mix(vec3<f32>(0.75, 0.62, 0.5), vec3<f32>(1.25, 1.4, 1.65), n.y * 0.5 + 0.5);
    var diffuse = g.ambient.rgb * mix(vec3<f32>(1.0), sky, real);
    var spec = vec3<f32>(0.0);
    var seen = 1.0;
    if (style.sun.z > 0.0) {
        seen = sunlight(in.world, n);
    }
    let warm = mix(vec3<f32>(1.0), vec3<f32>(1.75, 1.62, 1.42), real);
    let sun = shade(n, v, g.sun_dir.xyz, g.sun_color.rgb * warm, shininess, seen);
    diffuse += sun.diffuse;
    spec += sun.spec;
    for (var k = 0; k < 4; k++) {
        if (f32(k) >= g.counts.x) {
            break;
        }
        let to_light = g.point_pos[k].xyz - in.world;
        let dist = length(to_light);
        let fade = clamp(1.0 - dist / max(g.point_pos[k].w, 0.001), 0.0, 1.0);
        let lit = shade(n, v, to_light / max(dist, 0.0001), g.point_color[k].rgb * fade * fade, shininess, 1.0);
        diffuse += lit.diffuse;
        spec += lit.spec;
    }
    diffuse += vec3<f32>(emissive);
    // Réaliste : toute surface brille un peu, surtout en vue rasante (Fresnel).
    let rim = pow(1.0 - max(dot(n, v), 0.0), 5.0);
    let specular = mix(in.material.x, 0.05 + 0.35 * in.material.x, real);
    let glaze = g.ambient.rgb * vec3<f32>(1.0, 1.15, 1.4) * rim * real * (0.4 + specular);
    let shine = spec * specular;
    var rgb = color * diffuse + shine + glaze;
    rgb = mix(rgb, filmic(rgb), real);

    // À quel point ce point est éclairé, de 0 (ombre) à 1 (pleine lumière).
    let full = max(luminance(g.ambient.rgb + g.sun_color.rgb), 0.5);
    let light = clamp(sqrt(luminance(diffuse) / full) + luminance(shine), 0.0, 1.0);
    if (is_crayon() || is_comics()) {
        // Ces deux styles posent la couleur en aplat : l'ombre viendra des hachures ou de la
        // trame. En crayonné, une couleur sombre s'éclaircit (on appuie peu sur le crayon).
        let peak = max(max(color.r, color.g), max(color.b, 0.0001));
        let lighter = color / peak * pow(peak, select(0.8, 0.4, is_crayon()));
        rgb = mix(rgb, lighter + shine, amount);
    }
    return vec4<f32>(rgb, 0.5 + 0.5 * light);
}
