
// Une peau qui se plie (14q) : ce morceau s'ajoute à la fin de n'importe quel programme de dessin des
// objets (bend.rs), qui reçoit alors ses sommets déjà pliés. Chaque sommet suit jusqu'à quatre os ; un
// os est une matrice de trois lignes, rangée dans une image (lisible partout, WebGL2 compris).

struct SkinIn {
    @location(10) bones: vec4<u32>,
    @location(11) weights: vec4<f32>,
    // Où commencent les os de cet objet dans l'image.
    @location(12) first: u32,
};

@group(0) @binding(1) var bone_rows: texture_2d<f32>;

fn bone_row(n: u32) -> vec4<f32> {
    // 768 points de large : 256 os (bend.rs).
    return textureLoad(bone_rows, vec2<i32>(i32(n % 768u), i32(n / 768u)), 0);
}

fn bend(still: VertexIn, skin: SkinIn) -> VertexIn {
    var bones = skin.bones;
    var weights = skin.weights;
    var x = vec4<f32>(0.0);
    var y = vec4<f32>(0.0);
    var z = vec4<f32>(0.0);
    for (var k = 0; k < 4; k++) {
        let w = weights[k];
        if (w > 0.0) {
            let row = (skin.first + bones[k]) * 3u;
            x += bone_row(row) * w;
            y += bone_row(row + 1u) * w;
            z += bone_row(row + 2u) * w;
        }
    }
    let at = vec4<f32>(still.position, 1.0);
    // La normale suit la surface même si un os étire ou retourne : les produits en croix des lignes.
    let across = cross(y.xyz, z.xyz);
    let turned = vec3<f32>(
        dot(across, still.normal),
        dot(cross(z.xyz, x.xyz), still.normal),
        dot(cross(x.xyz, y.xyz), still.normal),
    );
    var v = still;
    v.position = vec3<f32>(dot(x, at), dot(y, at), dot(z, at));
    v.normal = normalize(turned * select(1.0, -1.0, dot(x.xyz, across) < 0.0));
    return v;
}
