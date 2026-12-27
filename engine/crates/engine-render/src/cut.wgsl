
// Une image découpée (14q-2) : ce morceau s'ajoute à scene.wgsl ou à style/surface.wgsl. Il ne dessine
// que là où l'image est opaque.

// À quel point ce point de l'écran est couvert, de 0 à 1. De loin, une image réduite mélange ses pleins et
// ses vides : on compte un peu plus de plein, sinon les cheveux s'éclairciraient avec la distance.
fn cover(uv: vec2<f32>, alpha: f32, cut: f32) -> f32 {
    let at = uv * vec2<f32>(textureDimensions(base_color));
    let step = max(length(dpdx(at)), length(dpdy(at)));
    let full = alpha * (1.0 + max(log2(max(step, 1.0)), 0.0) * 0.25);
    // Un bord large d'un point de l'écran, quelle que soit la taille de l'image.
    return clamp((full - cut) / max(fwidth(full), 0.0001) + 0.5, 0.0, 1.0);
}

@fragment
fn fs_cut(in: VertexOut, @builtin(front_facing) front: bool) -> @location(0) vec4<f32> {
    let texel = textureSample(base_color, base_sampler, in.uv);
    let covered = cover(in.uv, texel.a, in.color.a);
    let painted = paint(in, front, texel.rgb);
    if (g.counts.w > 1.5) {
        // L'anticrénelage choisit les échantillons d'après l'opacité.
        return vec4<f32>(painted.rgb, covered);
    }
    if (covered < 0.5) {
        discard;
    }
    return painted;
}
