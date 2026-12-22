// Les nœuds des matières faites soi-même (14k-3b), un morceau de dessin par nœud. Le moteur les
// enchaîne lui-même en suivant la recette (recipe.rs) ; placé après living/spot.wgsl. Les motifs
// suivent l'objet : ils tournent et roulent avec lui.

// Nombre de motifs par mètre pour une taille de 0 (très petits) à 1 (très grands).
fn per_metre(size: f32) -> f32 {
    return exp2(mix(4.2, -1.0, clamp(size, 0.0, 1.0)));
}

fn grey(c: vec3<f32>) -> f32 {
    return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
}

fn node_tint(s: Spot) -> vec3<f32> {
    return s.tint;
}

fn node_color(s: Spot, c: vec3<f32>) -> vec3<f32> {
    return c;
}

fn node_setting_a(s: Spot) -> f32 {
    return s.a;
}

fn node_setting_b(s: Spot) -> f32 {
    return s.b;
}

fn node_edge(s: Spot, fine: f32) -> f32 {
    return pow(1.0 - clamp(dot(s.normal, s.view), 0.0, 1.0), mix(0.8, 6.0, clamp(fine, 0.0, 1.0)));
}

fn node_top(s: Spot, reach: f32) -> f32 {
    let level = mix(0.88, -0.3, clamp(reach, 0.0, 1.0));
    return smoothstep(level - 0.12, level + 0.12, s.normal.y);
}

fn node_cloud(s: Spot, size: f32, speed: f32) -> f32 {
    let k = per_metre(size);
    let t = s.time * speed;
    let big = cloud(s.local * k + vec3<f32>(t * 0.5, t * 0.2, t * 0.36));
    let small = cloud(s.local * k * 2.7 + big.xyz * 0.2 + vec3<f32>(-t * 0.4, t * 0.5, t * 0.3)).w;
    let sum = big.w * 0.7 + mix(0.5, small, visible(s, k * 2.7)) * 0.3;
    return mix(0.5, smoothstep(0.2, 0.8, sum), visible(s, k));
}

fn node_bands(s: Spot, size: f32, speed: f32, bend: f32) -> f32 {
    let k = per_metre(size);
    // De haut en bas ; sur une face couchée, elles suivent la profondeur.
    let along = mix(s.local.y, s.local.z, smoothstep(0.985, 0.999, abs(s.local_normal.y)));
    let sway = (cloud(s.local * k * 0.8 + 5.0).w - 0.5) * clamp(bend, 0.0, 1.0) * 2.5;
    let wave = 0.5 + 0.5 * cos((along * k + sway - s.time * speed) * TURN);
    return mix(0.5, wave, visible(s, k));
}

fn node_net(s: Spot, size: f32, speed: f32) -> f32 {
    let k = per_metre(size);
    let knot = net(s.local * k * 2.4, s.local_normal, s.time * speed * 2.0);
    return pow(knot, 4.0) * visible(s, k * 0.8);
}

fn node_squares(s: Spot, size: f32) -> f32 {
    let k = per_metre(size);
    let p = (s.local + 0.013) * k * 0.5 * TURN;
    let n = abs(s.local_normal);
    // Le damier est posé sur la face la plus proche.
    let q = select(select(p.xy, p.xz, n.y > n.z), select(p.yz, p.xz, n.y > n.x), n.x > n.z);
    let edge = max(s.grain * k * TURN * 0.5, 0.001);
    let cell = sin(q) / edge;
    let sharp = clamp(cell, vec2<f32>(-1.0), vec2<f32>(1.0));
    return mix(0.5, 0.5 + 0.5 * sharp.x * sharp.y, visible(s, k));
}

// Assez lent pour ne jamais clignoter (2,5 fois par seconde au plus).
fn node_pulse(s: Spot, speed: f32, force: f32) -> f32 {
    let beat = 0.5 - 0.5 * cos(s.time * speed * 7.8);
    return 1.0 - clamp(force, 0.0, 1.0) * beat;
}

fn node_mix(s: Spot, a: vec3<f32>, b: vec3<f32>, part: f32) -> vec3<f32> {
    return mix(a, b, clamp(part, 0.0, 1.0));
}

fn node_add(s: Spot, a: vec3<f32>, b: vec3<f32>) -> vec3<f32> {
    return min(a + b, vec3<f32>(4.0));
}

fn node_multiply(s: Spot, a: vec3<f32>, b: vec3<f32>) -> vec3<f32> {
    return a * b;
}

fn node_invert(s: Spot, x: f32) -> f32 {
    return 1.0 - clamp(x, 0.0, 1.0);
}

fn node_threshold(s: Spot, x: f32, level: f32, soft: f32) -> f32 {
    let half = 0.01 + 0.5 * clamp(soft, 0.0, 1.0);
    return smoothstep(level - half, level + half, x);
}

// La normale d'une surface bosselée de `height` mètres.
fn raised(s: Spot, height: f32) -> vec3<f32> {
    let x = dpdx(s.world);
    let y = dpdy(s.world);
    let a = cross(y, s.normal);
    let b = cross(s.normal, x);
    let area = dot(x, a);
    let slope = (dpdx(height) * a + dpdy(height) * b) * sign(area);
    let steep = abs(area);
    // Vue par la tranche, la surface ne dit plus rien de son relief.
    return normalize(select(s.normal, steep * s.normal - slope, steep > 1e-12));
}

// La matière finie.
fn node_output(s: Spot, color: vec3<f32>, glow: vec3<f32>, shine: f32, blur: f32, relief: f32,
    force: f32, opacity: f32) -> Look {
    let mirror = clamp(shine, 0.0, 1.0);
    let rough = clamp(blur, 0.0, 1.0);
    let n = raised(s, clamp(relief, 0.0, 1.0) * force * force * 0.12);
    let rim = grazing(n, s.view);
    var look: Look;
    look.base = color * (1.0 - 0.8 * mirror);
    look.normal = n;
    look.glow = glow * 1.5;
    look.shine = mix(color, vec3<f32>(1.0), 0.25 + 0.75 * rim) * mirror;
    look.rough = rough;
    look.specular = mix(0.7, 0.05, rough) + mirror * 0.5;
    look.shininess = mix(180.0, 6.0, sqrt(rough));
    look.opacity = clamp(opacity, 0.0, 1.0);
    return look;
}
