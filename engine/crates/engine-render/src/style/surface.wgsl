
// Passe 3D des styles : la même lumière que scene.wgsl, avec les ombres du soleil, puis la façon
// de peindre du style, dosée par l'intensité (à 0, c'est exactement scene.wgsl).
//
// L'opacité écrite dans l'image ne sert pas à la transparence : elle dit à la passe d'image
// (image.wgsl) à quel point chaque point est éclairé. 0 : le fond ; de 0,5 à 1 : un objet, de
// l'ombre à la pleine lumière.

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
fn vs_main(raw: VertexIn, i: InstanceIn) -> VertexOut {
    var out: VertexOut;
    let v = opened(raw);
    let model = placed(i);
    let world = vec4<f32>(model * vec4<f32>(v.position, 1.0), 1.0);
    out.clip = g.view_proj * world;
    out.world = world.xyz;
    out.normal = turned_normal(v, model);
    out.color = vec4<f32>(v.color * i.color.rgb, i.params.w);
    out.material = vec4<f32>(i.color.a, i.params.x, i.params.y, i.params.z);
    out.uv = v.uv;
    return out;
}

// La couleur d'un point ; `texel` : celle de l'image à cet endroit.
fn paint(in: VertexOut, front: bool, texel: vec3<f32>) -> vec4<f32> {
    // Une surface vue de dos (double face) est éclairée comme son côté visible.
    smooth_normal = normalize(select(-in.normal, in.normal, front));
    let n = bumped(in.world, in.uv, smooth_normal);
    let color = in.color.rgb * texel;
    let shininess = max(in.material.y, 1.0);
    let emissive = in.material.z;
    if (in.material.w > 0.5) {
        return vec4<f32>(color, 1.0);
    }
    skin = step(0.1, in.material.w);
    let amount = style.params.y;
    let real = select(0.0, amount, is_real());
    let v = normalize(g.eye.xyz - in.world);
    let lit = gather(in.world, n, v, shininess, in.clip.xy);
    let diffuse = lit.diffuse + vec3<f32>(emissive);
    let spec = lit.spec;
    // Réaliste : toute surface brille un peu, surtout en vue rasante (Fresnel). Une normale tournée un peu
    // au-delà du bord (l'intérieur des lèvres) ne doit pas briller comme un miroir.
    let rim = pow(1.0 - min(abs(dot(n, v)), 1.0), 5.0);
    let left = sheen(in.material.w, texel);
    let specular = mix(in.material.x, 0.05 + 0.35 * in.material.x, real) * left;
    let glaze = g.ambient.rgb * vec3<f32>(1.0, 1.15, 1.4) * rim * real * (0.4 + specular) * left;
    let shine = spec * specular;
    var rgb = color * diffuse + shine + glaze;
    var film = filmic(rgb);
    if (skin > 0.5) {
        // La courbe, appliquée à la clarté seule, garde le teint : une peau claire ne devient pas blanche.
        let clear = max(luminance(rgb), 0.0001);
        film = mix(film, rgb * (filmic(vec3<f32>(clear * 0.72)).x / clear), 0.75);
    }
    rgb = mix(rgb, film, real);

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

@fragment
fn fs_main(in: VertexOut, @builtin(front_facing) front: bool) -> @location(0) vec4<f32> {
    return paint(in, front, textureSample(base_color, base_sampler, in.uv).rgb);
}
