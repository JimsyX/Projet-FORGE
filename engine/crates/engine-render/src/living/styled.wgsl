// Les matières vivantes peintes par un style : mêmes règles que style/surface.wgsl.

// Couleur finale, et à quel point ce point est éclairé (0,5 : ombre ; 1 : pleine lumière).
fn finish(look: Look, lit: Lit, seen: vec3<f32>) -> vec4<f32> {
    let amount = style.params.y;
    var rgb = seen;
    if (is_real()) {
        rgb = mix(rgb, filmic(rgb), amount);
    }
    let shine = lit.spec * look.specular;
    let full = max(luminance(g.ambient.rgb + g.sun_color.rgb), 0.5);
    let light = clamp(sqrt(luminance(lit.diffuse) / full) + luminance(shine + look.glow), 0.0, 1.0);
    if (is_crayon() || is_comics()) {
        let color = look.base + look.glow + look.shine * 0.55;
        let peak = max(max(color.r, color.g), max(color.b, 0.0001));
        let lighter = color / peak * pow(min(peak, 1.0), select(0.8, 0.4, is_crayon()));
        rgb = mix(rgb, lighter + shine, amount);
    }
    return vec4<f32>(rgb, 0.5 + 0.5 * light);
}
