
// L'ombre d'une image découpée (14q-2) : comme shadow.wgsl, sauf là où elle est transparente.

@group(0) @binding(0) var<uniform> g: Globals;
@group(1) @binding(0) var<uniform> style: Style;
@group(2) @binding(0) var base_color: texture_2d<f32>;
@group(2) @binding(1) var base_sampler: sampler;

struct VertexOut {
    @builtin(position) clip: vec4<f32>,
    // Les coordonnées de l'image, et l'opacité sous laquelle elle s'arrête.
    @location(0) image: vec3<f32>,
};

@vertex
fn vs_main(raw: VertexIn, i: InstanceIn) -> VertexOut {
    var out: VertexOut;
    let v = opened(raw);
    out.clip = style.sun_matrix * to_world(v, i);
    if (i.params.z > 0.5) {
        out.clip = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    }
    out.image = vec3<f32>(v.uv, i.params.w);
    return out;
}

@fragment
fn fs_main(in: VertexOut) {
    if (textureSample(base_color, base_sampler, in.image.xy).a < in.image.z) {
        discard;
    }
}
