// Le relief d'une surface : pores, rides, coutures. Une image dit de quel côté penche chaque point ; la lumière fait
// le reste, sans un seul triangle de plus. Même sens que glTF : rouge vers la droite de l'image, vert vers le haut.

@group(1) @binding(2) var relief: texture_2d<f32>;

// La normale `n` (normalisée, tournée vers l'œil) penchée par le relief. À appeler avant tout choix : ces lectures
// doivent se faire pour tous les points. Une surface sans relief a une image d'un seul point.
fn bumped(world: vec3<f32>, uv: vec2<f32>, n: vec3<f32>) -> vec3<f32> {
    if (textureDimensions(relief).x < 2u) {
        return n;
    }
    let lean = (textureSample(relief, base_sampler, uv).xy * 255.0 - 128.0) / 127.0;
    // Les directions de l'image sur la surface, d'après ce qui change d'un point de l'écran à l'autre.
    let x = dpdx(world);
    let y = dpdy(world);
    let across = cross(y, n);
    let down = cross(n, x);
    let ux = dpdx(uv);
    let uy = dpdy(uv);
    let right = across * ux.x + down * uy.x;
    let below = across * ux.y + down * uy.y;
    let size = max(dot(right, right), dot(below, below));
    if (size <= 0.0) {
        return n;
    }
    let turn = sign(dot(x, across)) / sqrt(size);
    let up = sqrt(max(1.0 - dot(lean, lean), 0.0));
    return normalize((right * lean.x - below * lean.y) * turn + n * up);
}

// Ce qu'il reste des reflets d'une surface : 1, tous ; des cheveux en ont moins (« lighting » dans renderer.rs), et ils
// suivent les mèches de l'image au lieu de les couvrir d'un voile blanc.
const DULL: f32 = 0.09;
fn sheen(lighting: f32, texel: vec3<f32>) -> vec3<f32> {
    let dull = select(lighting / DULL, 0.0, lighting >= 0.1);
    return (1.0 - dull) * mix(vec3<f32>(1.0), texel * 2.0, dull);
}
