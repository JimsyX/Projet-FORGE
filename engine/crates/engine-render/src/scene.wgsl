// Passe 3D (phases 14c et 14d) : formes éclairées (modèle de Blinn-Phong), dessinées par paquets
// d'« instances » (chaque objet apporte sa matrice et son matériau). Chaque paquet a son image
// de surface (texture) ; sans image, une image blanche d'un point.
// Lumière ambiante + soleil + jusqu'à 4 lampes. Les couleurs sont calculées en linéaire ; la
// passe d'effets (post.wgsl) s'occupe ensuite de l'encodage pour l'écran.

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

@group(0) @binding(0) var<uniform> g: Globals;
// Image de la surface (couleurs sRGB, lues en linéaire) et sa façon d'être lue.
@group(1) @binding(0) var base_color: texture_2d<f32>;
@group(1) @binding(1) var base_sampler: sampler;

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
    // x : finesse des reflets, y : lumière propre, z : 1 = sans éclairage, 0,25 = de la peau.
    @location(8) params: vec4<f32>,
};

struct VertexOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) world: vec3<f32>,
    @location(1) normal: vec3<f32>,
    // rgb : couleur, a : opacité sous laquelle une image découpée n'est pas dessinée (cut.wgsl).
    @location(2) color: vec4<f32>,
    @location(3) material: vec4<f32>,
    @location(4) uv: vec2<f32>,
};

@vertex
fn vs_main(v: VertexIn, i: InstanceIn) -> VertexOut {
    var out: VertexOut;
    let model = mat4x4<f32>(i.model_0, i.model_1, i.model_2, i.model_3);
    let world = model * vec4<f32>(v.position, 1.0);
    out.clip = g.view_proj * world;
    out.world = world.xyz;
    // Échelle différente selon les axes : la normale se divise par l'échelle au carré de chaque
    // axe (sinon elle pencherait sur une forme étirée).
    let c0 = i.model_0.xyz;
    let c1 = i.model_1.xyz;
    let c2 = i.model_2.xyz;
    let n = v.normal / vec3<f32>(dot(c0, c0), dot(c1, c1), dot(c2, c2));
    out.normal = mat3x3<f32>(c0, c1, c2) * n;
    out.color = vec4<f32>(v.color * i.color.rgb, i.params.w);
    out.material = vec4<f32>(i.color.a, i.params.x, i.params.y, i.params.z);
    out.uv = v.uv;
    return out;
}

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

// Diffus et reflet d'une lumière venant de `l` (normalisée).
fn shade(n: vec3<f32>, v: vec3<f32>, l: vec3<f32>, color: vec3<f32>, shininess: f32) -> array<vec3<f32>, 2> {
    let ndl = max(dot(n, l), 0.0);
    let h = normalize(l + v);
    let spec = select(0.0, pow(max(dot(n, h), 0.0), shininess), ndl > 0.0);
    return array<vec3<f32>, 2>(color * lambert(n, l), color * spec);
}

// La couleur d'un point ; `texel` : celle de l'image à cet endroit.
fn paint(in: VertexOut, front: bool, texel: vec3<f32>) -> vec4<f32> {
    // Une surface vue de dos (double face) est éclairée comme son côté visible.
    smooth_normal = normalize(select(-in.normal, in.normal, front));
    let n = bumped(in.world, in.uv, smooth_normal);
    let color = in.color.rgb * texel;
    let specular = in.material.x * sheen(in.material.w, texel);
    let shininess = max(in.material.y, 1.0);
    let emissive = in.material.z;
    if (in.material.w > 0.5) {
        return vec4<f32>(color, 1.0);
    }
    skin = step(0.1, in.material.w);
    let v = normalize(g.eye.xyz - in.world);
    var diffuse = g.ambient.rgb;
    var spec = vec3<f32>(0.0);
    let sun = shade(n, v, g.sun_dir.xyz, g.sun_color.rgb, shininess);
    diffuse += sun[0];
    spec += sun[1];
    for (var k = 0; k < 4; k++) {
        if (f32(k) >= g.counts.x) {
            break;
        }
        let to_light = g.point_pos[k].xyz - in.world;
        let dist = length(to_light);
        let fade = clamp(1.0 - dist / max(g.point_pos[k].w, 0.001), 0.0, 1.0);
        let lit = shade(n, v, to_light / max(dist, 0.0001), g.point_color[k].rgb * fade * fade, shininess);
        diffuse += lit[0];
        spec += lit[1];
    }
    let rgb = color * (diffuse + vec3<f32>(emissive)) + spec * specular;
    return vec4<f32>(rgb, 1.0);
}

@fragment
fn fs_main(in: VertexOut, @builtin(front_facing) front: bool) -> @location(0) vec4<f32> {
    return paint(in, front, textureSample(base_color, base_sampler, in.uv).rgb);
}
