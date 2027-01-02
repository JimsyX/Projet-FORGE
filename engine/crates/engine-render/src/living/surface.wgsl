// Dessin des objets faits d'une matière vivante : on demande son aspect à `matter`, on l'éclaire
// (`gather`), et on ajoute le reflet du ciel. Les objets opaques passent par fs_main ; ceux qu'on
// voit à travers passent par fs_glass, qui écrit leur opacité pour le mélange.

struct VertexOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) world: vec3<f32>,
    @location(1) local: vec3<f32>,
    @location(2) normal: vec3<f32>,
    @location(3) color: vec3<f32>,
    // Réglages a et b, mouvement, réglage c.
    @location(4) settings: vec4<f32>,
    // xy : place dans l'image de surface, z : numéro de la matière.
    @location(5) uv: vec3<f32>,
    @location(6) local_normal: vec3<f32>,
};

@vertex
fn vs_main(raw: VertexIn, i: InstanceIn) -> VertexOut {
    var out: VertexOut;
    let v = opened(raw);
    let model = placed(i);
    let world = vec4<f32>(model * vec4<f32>(v.position, 1.0), 1.0);
    out.clip = g.view_proj * world;
    out.world = world.xyz;
    let size = vec3<f32>(length(model[0]), length(model[1]), length(model[2]));
    out.local = v.position * size;
    out.local_normal = v.normal / size;
    out.normal = turned_normal(v, model);
    out.color = v.color * i.color.rgb;
    out.settings = vec4<f32>(i.color.a, i.params.x, i.params.y, i.params.w);
    out.uv = vec3<f32>(v.uv, i.params.z);
    return out;
}

// Le ciel vu dans la direction `d` : clair à l'horizon, bleu en haut ; dessous, un sol de plus en
// plus sombre. Il suit la lumière de la scène ; `rough` le rend flou.
fn sky(d: vec3<f32>, rough: f32) -> vec3<f32> {
    let light = g.ambient.rgb * 1.5 + g.sun_color.rgb * 0.6;
    let above = mix(vec3<f32>(1.05, 1.06, 1.08), vec3<f32>(0.36, 0.52, 0.86), smoothstep(-0.05, 0.8, d.y));
    let below = mix(vec3<f32>(0.42, 0.41, 0.42), vec3<f32>(0.1, 0.1, 0.11), smoothstep(0.0, 0.7, -d.y));
    let soft = 0.03 + rough * 0.8;
    let all = mix(below, above, smoothstep(-soft, soft, d.y));
    return light * mix(all, vec3<f32>(0.55, 0.57, 0.6), rough * rough);
}

struct Painted {
    // Voir `finish`.
    paint: vec4<f32>,
    opacity: f32,
};

fn painted(in: VertexOut, front: bool) -> Painted {
    // Lues avant tout choix : ces lectures doivent se faire pour tous les points.
    let color = in.color * textureSample(base_color, base_sampler, in.uv.xy).rgb;
    let wide = fwidth(in.world);
    let side = select(-1.0, 1.0, front);
    let n = normalize(in.normal * side);
    let v = normalize(g.eye.xyz - in.world);
    let look = matter(in.uv.z, Spot(in.world, in.local, n,
        normalize(in.local_normal * side), v, max(wide.x, max(wide.y, wide.z)), color,
        in.settings.x, in.settings.y, in.settings.z, in.settings.w));
    let lit = gather(in.world, look.normal, v, look.shininess, in.clip.xy);
    let seen = look.base * lit.diffuse + lit.spec * look.specular
        + look.shine * sky(reflect(-v, look.normal), look.rough) + look.glow;
    return Painted(finish(look, lit, seen), look.opacity);
}

@fragment
fn fs_main(in: VertexOut, @builtin(front_facing) front: bool) -> @location(0) vec4<f32> {
    return painted(in, front).paint;
}

@fragment
fn fs_glass(in: VertexOut, @builtin(front_facing) front: bool) -> @location(0) vec4<f32> {
    let p = painted(in, front);
    return vec4<f32>(p.paint.rgb, p.opacity);
}
