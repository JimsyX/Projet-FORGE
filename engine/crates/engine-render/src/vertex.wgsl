// Ce que reçoivent tous les programmes qui dessinent des objets (mesh.rs et renderer.rs), rangé
// serré : 24 octets par sommet, 84 par objet. `opened` et `placed` le déplient.

struct VertexIn {
    @location(0) position: vec3<f32>,
    // 14 bits et 14 bits : la normale, posée sur un octaèdre déplié ; 4 bits : la couleur (`tint`).
    @location(1) bits: u32,
    @location(9) uv: vec2<f32>,
};

struct InstanceIn {
    // Les trois lignes de sa matrice (la quatrième vaut toujours 0, 0, 0, 1).
    @location(3) row_0: vec4<f32>,
    @location(4) row_1: vec4<f32>,
    @location(5) row_2: vec4<f32>,
    // rgb : couleur, a : force des reflets.
    @location(7) color: vec4<f32>,
    // x : finesse des reflets, y : lumière propre, z : 1 = sans éclairage, 0,25 = de la peau.
    @location(8) params: vec4<f32>,
};

// Un sommet déplié.
struct Corner {
    position: vec3<f32>,
    normal: vec3<f32>,
    color: vec3<f32>,
    uv: vec2<f32>,
};

// Blanc, sauf les six faces du cube d'essai (mesh.rs).
fn tint(k: u32) -> vec3<f32> {
    switch k {
        case 1u: { return vec3<f32>(0.95, 0.40, 0.10); }
        case 2u: { return vec3<f32>(0.10, 0.45, 0.95); }
        case 3u: { return vec3<f32>(0.20, 0.80, 0.45); }
        case 4u: { return vec3<f32>(0.85, 0.20, 0.55); }
        case 5u: { return vec3<f32>(0.95, 0.80, 0.20); }
        case 6u: { return vec3<f32>(0.45, 0.30, 0.90); }
        default: { return vec3<f32>(1.0); }
    }
}

fn opened(raw: VertexIn) -> Corner {
    let flat = vec2<f32>(f32(raw.bits & 16383u), f32((raw.bits >> 14u) & 16383u)) / 8191.0 - 1.0;
    var n = vec3<f32>(flat, 1.0 - abs(flat.x) - abs(flat.y));
    let fold = max(-n.z, 0.0);
    n.x -= select(-fold, fold, n.x >= 0.0);
    n.y -= select(-fold, fold, n.y >= 0.0);
    return Corner(raw.position, normalize(n), tint(raw.bits >> 28u), raw.uv);
}

fn placed(i: InstanceIn) -> mat4x3<f32> {
    return transpose(mat3x4<f32>(i.row_0, i.row_1, i.row_2));
}

// La normale se divise par l'échelle au carré de chaque axe : sinon elle pencherait sur une forme
// étirée.
fn turned_normal(v: Corner, model: mat4x3<f32>) -> vec3<f32> {
    let m = mat3x3<f32>(model[0], model[1], model[2]);
    return m * (v.normal / vec3<f32>(dot(m[0], m[0]), dot(m[1], m[1]), dot(m[2], m[2])));
}

fn to_world(v: Corner, i: InstanceIn) -> vec4<f32> {
    return vec4<f32>(placed(i) * vec4<f32>(v.position, 1.0), 1.0);
}
