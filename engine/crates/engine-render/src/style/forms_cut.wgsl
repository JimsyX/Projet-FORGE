
// Les formes d'une image découpée (14q-2) : rien là où elle est transparente.

@group(2) @binding(0) var base_color: texture_2d<f32>;
@group(2) @binding(1) var base_sampler: sampler;

@fragment
fn fs_cut(in: VertexOut, @builtin(front_facing) front: bool) -> @location(0) vec4<f32> {
    let alpha = textureSample(base_color, base_sampler, in.image.xy).a;
    if (alpha < in.image.z) {
        discard;
    }
    return form(in, front);
}
