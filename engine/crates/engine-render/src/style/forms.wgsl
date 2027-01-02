
// Passe « formes » : pour chaque point de l'image, vers où regarde la surface et à quelle
// distance elle est. Les traits et les creux des styles s'en servent. Deux octets pour la
// normale, deux pour la distance : un format accepté partout, WebGL2 compris.

@group(0) @binding(0) var<uniform> g: Globals;
@group(1) @binding(0) var<uniform> style: Style;

struct VertexOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) world: vec3<f32>,
    @location(1) normal: vec3<f32>,
    // Une image découpée (forms_cut.wgsl) : ses coordonnées, et l'opacité sous laquelle elle s'arrête.
    @location(2) image: vec3<f32>,
};

@vertex
fn vs_main(raw: VertexIn, i: InstanceIn) -> VertexOut {
    var out: VertexOut;
    let v = opened(raw);
    let model = placed(i);
    let world = vec4<f32>(model * vec4<f32>(v.position, 1.0), 1.0);
    out.clip = g.view_proj * world;
    out.world = world.xyz;
    out.normal = turned_normal(v, model);
    out.image = vec3<f32>(v.uv, i.params.w);
    return out;
}

// Une direction en deux nombres de 0 à 1 (octaèdre déplié).
fn pack_normal(n: vec3<f32>) -> vec2<f32> {
    let a = n / (abs(n.x) + abs(n.y) + abs(n.z));
    let side = select(vec2<f32>(-1.0), vec2<f32>(1.0), a.xy >= vec2<f32>(0.0));
    let o = select((1.0 - abs(a.yx)) * side, a.xy, a.z >= 0.0);
    return o * 0.5 + 0.5;
}

fn form(in: VertexOut, front: bool) -> vec4<f32> {
    let n = normalize(select(-in.normal, in.normal, front));
    let away = dot(in.world - g.eye.xyz, style.look.xyz) / style.look.w;
    let d = clamp(away, 0.0, 0.999) * 255.0;
    return vec4<f32>(pack_normal(n), floor(d) / 255.0, fract(d));
}

@fragment
fn fs_main(in: VertexOut, @builtin(front_facing) front: bool) -> @location(0) vec4<f32> {
    return form(in, front);
}
