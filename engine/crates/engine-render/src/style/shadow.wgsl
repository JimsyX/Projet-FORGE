
// Passe « ombres » : la scène vue du soleil, profondeur seulement.

@group(0) @binding(0) var<uniform> g: Globals;
@group(1) @binding(0) var<uniform> style: Style;

@vertex
fn vs_main(raw: VertexIn, i: InstanceIn) -> @builtin(position) vec4<f32> {
    if (i.params.z > 0.5) {
        // Une surface sans éclairage (la boule d'une lampe) ne fait pas d'ombre : hors du champ.
        return vec4<f32>(0.0, 0.0, 2.0, 1.0);
    }
    let v = opened(raw);
    return style.sun_matrix * to_world(v, i);
}

@fragment
fn fs_main() {}
