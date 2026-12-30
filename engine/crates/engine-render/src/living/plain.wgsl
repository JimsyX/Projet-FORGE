// La lumière des matières vivantes sans style : la même que scene.wgsl.

@group(0) @binding(0) var<uniform> g: Globals;
@group(1) @binding(0) var base_color: texture_2d<f32>;
@group(1) @binding(1) var base_sampler: sampler;

struct Lit {
    diffuse: vec3<f32>,
    spec: vec3<f32>,
};

fn shade(n: vec3<f32>, v: vec3<f32>, l: vec3<f32>, color: vec3<f32>, shininess: f32) -> Lit {
    let ndl = max(dot(n, l), 0.0);
    let glint = select(0.0, pow(max(dot(n, normalize(l + v)), 0.0), shininess), ndl > 0.0);
    return Lit(color * ndl, color * glint);
}

fn gather(world: vec3<f32>, n: vec3<f32>, v: vec3<f32>, shininess: f32, at: vec2<f32>) -> Lit {
    let sun = shade(n, v, g.sun_dir.xyz, g.sun_color.rgb, shininess);
    var diffuse = g.ambient.rgb + sun.diffuse;
    var spec = sun.spec;
    for (var k = 0; k < 4; k++) {
        if (f32(k) >= g.counts.x) {
            break;
        }
        let to_light = g.point_pos[k].xyz - world;
        let dist = length(to_light);
        let fade = clamp(1.0 - dist / max(g.point_pos[k].w, 0.001), 0.0, 1.0);
        let lit = shade(n, v, to_light / max(dist, 0.0001), g.point_color[k].rgb * fade * fade, shininess);
        diffuse += lit.diffuse;
        spec += lit.spec;
    }
    return Lit(diffuse, spec);
}

// Couleur finale, et ce qu'on écrit dans l'opacité de l'image (sans style, rien à dire : 1).
fn finish(look: Look, lit: Lit, seen: vec3<f32>) -> vec4<f32> {
    return vec4<f32>(seen, 1.0);
}
