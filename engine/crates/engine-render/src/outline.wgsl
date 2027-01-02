// Contour de l'objet choisi (éditeur de scène, 14e) : la méthode de la « coque retournée ».
// On redessine l'objet un peu agrandi, d'une couleur unie, en ne gardant que ses faces de dos :
// l'objet lui-même les cache, sauf sur le bord, où il reste un liseré de largeur constante à
// l'écran. Fonctionne en WebGL2 (aucune fonction avancée).

struct Globals {
    view_proj: mat4x4<f32>,
    overlay: mat4x4<f32>,
    eye: vec4<f32>,
    ambient: vec4<f32>,
    sun_dir: vec4<f32>,
    sun_color: vec4<f32>,
    // x : nombre de lampes, y et z : largeur et hauteur de l'image en points.
    counts: vec4<f32>,
    point_pos: array<vec4<f32>, 4>,
    point_color: array<vec4<f32>, 4>,
};

@group(0) @binding(0) var<uniform> g: Globals;

struct VertexOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) color: vec3<f32>,
};

@vertex
fn vs_main(raw: VertexIn, i: InstanceIn) -> VertexOut {
    var out: VertexOut;
    let v = opened(raw);
    let model = placed(i);
    var clip = g.view_proj * vec4<f32>(model * vec4<f32>(v.position, 1.0), 1.0);
    let center = g.view_proj * vec4<f32>(model[3], 1.0);
    let size = max(g.counts.yz, vec2<f32>(1.0, 1.0));
    // On écarte chaque point du centre de l'objet, à l'écran : le contour n'a pas de trou aux
    // coins (les points d'un même coin restent ensemble).
    if (clip.w > 0.0001 && center.w > 0.0001) {
        let away = (clip.xy / clip.w - center.xy / center.w) * size;
        let len = length(away);
        if (len > 0.0001) {
            clip = vec4<f32>(clip.xy + away / len * i.params.x * 2.0 / size * clip.w, clip.zw);
        }
    }
    out.clip = clip;
    out.color = i.color.rgb;
    return out;
}

@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
    return vec4<f32>(in.color, 1.0);
}
