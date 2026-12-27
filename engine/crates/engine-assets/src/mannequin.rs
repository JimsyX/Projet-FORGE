//! Un mannequin d'exemple (14q), fabriqué ici même : une vraie peau pliée par un squelette, les bras
//! écartés comme les modèles qui viennent de Blender. Il sert au Laboratoire moteur et aux tests, sans
//! rien télécharger.

use std::fmt::Write;

use engine_core::glam::Vec3;

use crate::sample::glb;

/// Les os : nom, celui dont ils partent, place dans le modèle (en mètres). Ceux du côté droit s'ajoutent
/// après, en miroir.
const CENTER: [(&str, usize, [f32; 3]); 5] = [
    ("Hips", usize::MAX, [0.0, 0.95, 0.0]),
    ("Spine", 0, [0.0, 1.06, 0.0]),
    ("Spine2", 1, [0.0, 1.24, 0.0]),
    ("Neck", 2, [0.0, 1.48, 0.0]),
    ("Head", 3, [0.0, 1.57, 0.01]),
];
const SIDE: [(&str, usize, [f32; 3]); 9] = [
    ("UpLeg", 0, [0.095, 0.91, 0.0]),
    ("Leg", 5, [0.095, 0.50, 0.01]),
    ("Foot", 6, [0.095, 0.09, -0.01]),
    ("Shoulder", 2, [0.04, 1.42, 0.0]),
    ("Arm", 8, [0.17, 1.42, 0.0]),
    ("ForeArm", 9, [0.44, 1.42, 0.0]),
    ("Hand", 10, [0.69, 1.42, 0.0]),
    ("HandIndex1", 11, [0.78, 1.42, 0.03]),
    ("HandPinky1", 11, [0.77, 1.42, -0.035]),
];

/// Une tranche d'un membre : son centre, ses deux demi-largeurs, et l'os suivant (`mix` : sa part).
type Ring = ([f32; 3], [f32; 2], usize, f32);

/// Points autour d'une tranche.
const AROUND: usize = 14;

#[derive(Default)]
struct Skin {
    positions: Vec<[f32; 3]>,
    bones: Vec<[u8; 4]>,
    weights: Vec<[f32; 4]>,
    indices: Vec<u16>,
}

impl Skin {
    /// Un tube qui passe par ces tranches. `first` : le premier os ; `wide` : l'axe de la première
    /// demi-largeur ; `x` : -1 pour le côté droit.
    fn tube(&mut self, first: usize, wide: Vec3, x: f32, rings: &[Ring]) {
        let at = |r: &Ring| Vec3::from(r.0) * Vec3::new(x, 1.0, 1.0);
        let way = (at(&rings[rings.len() - 1]) - at(&rings[0])).normalize();
        let across = way.cross(wide).normalize();
        let base = self.positions.len() as u16;
        let bone = |b: usize| if x < 0.0 && b >= 5 { b + SIDE.len() } else { b } as u8;
        let mut from = first;
        for ring in rings {
            let (center, [a, b], next, mix) = (at(ring), ring.1, ring.2, ring.3);
            for k in 0..AROUND {
                let (sin, cos) = (std::f32::consts::TAU * k as f32 / AROUND as f32).sin_cos();
                (self.positions).push((center + wide * a * cos + across * b * sin).to_array());
                self.bones.push([bone(from), bone(next), 0, 0]);
                self.weights.push([1.0 - mix, mix, 0.0, 0.0]);
            }
            if mix >= 1.0 {
                from = next;
            }
        }
        let n = AROUND as u16;
        for i in 0..rings.len() as u16 - 1 {
            for k in 0..n {
                let (a, b) = (base + i * n + k, base + i * n + (k + 1) % n);
                (self.indices).extend_from_slice(&[a, b, b + n, a, b + n, a + n]);
            }
        }
        // Les deux bouts sont fermés.
        let last = base + (rings.len() as u16 - 1) * n;
        for k in 1..n - 1 {
            self.indices
                .extend_from_slice(&[base, base + k + 1, base + k]);
            self.indices
                .extend_from_slice(&[last, last + k, last + k + 1]);
        }
    }
}

/// Le mannequin au format GLB : 1,78 m, face à +Z. `moves` : avec des mouvements dans le fichier
/// (« Idle », « Walk », qui avance vraiment, et « Danse »).
pub fn mannequin_glb(moves: bool) -> Vec<u8> {
    let x = Vec3::X;
    let mut parts: [Skin; 4] = Default::default();
    let [skin, shirt, trousers, shoes] = &mut parts;
    // Le tronc, du bassin aux épaules, puis le cou et la tête.
    trousers.tube(
        0,
        x,
        1.0,
        &[
            ([0.0, 0.84, 0.0], [0.10, 0.08], 1, 0.0),
            ([0.0, 0.89, 0.0], [0.165, 0.11], 1, 0.0),
            ([0.0, 1.00, 0.0], [0.155, 0.10], 1, 0.35),
        ],
    );
    shirt.tube(
        0,
        x,
        1.0,
        &[
            ([0.0, 0.95, 0.0], [0.162, 0.11], 1, 0.15),
            ([0.0, 1.05, 0.0], [0.145, 0.10], 1, 0.6),
            ([0.0, 1.12, 0.0], [0.145, 0.10], 1, 1.0),
            ([0.0, 1.24, 0.0], [0.165, 0.11], 2, 0.6),
            ([0.0, 1.34, 0.0], [0.175, 0.115], 2, 1.0),
            ([0.0, 1.42, 0.0], [0.155, 0.10], 3, 0.0),
            ([0.0, 1.47, 0.0], [0.09, 0.075], 3, 0.2),
        ],
    );
    skin.tube(
        2,
        x,
        1.0,
        &[
            ([0.0, 1.43, 0.0], [0.055, 0.055], 3, 0.3),
            ([0.0, 1.50, 0.0], [0.050, 0.052], 3, 1.0),
            ([0.0, 1.55, 0.01], [0.052, 0.056], 4, 0.6),
            ([0.0, 1.57, 0.02], [0.055, 0.070], 4, 1.0),
            ([0.0, 1.61, 0.02], [0.072, 0.090], 4, 1.0),
            ([0.0, 1.68, 0.01], [0.080, 0.100], 4, 1.0),
            ([0.0, 1.74, 0.00], [0.065, 0.082], 4, 1.0),
            ([0.0, 1.78, 0.00], [0.030, 0.040], 4, 1.0),
        ],
    );
    for side in [1.0, -1.0] {
        trousers.tube(
            0,
            x,
            side,
            &[
                ([0.085, 0.93, 0.0], [0.078, 0.095], 5, 0.4),
                ([0.092, 0.84, 0.0], [0.085, 0.095], 5, 1.0),
                ([0.095, 0.70, 0.0], [0.075, 0.082], 5, 1.0),
                ([0.095, 0.56, 0.0], [0.060, 0.064], 6, 0.12),
                ([0.095, 0.53, 0.0], [0.058, 0.062], 6, 0.3),
                ([0.095, 0.50, 0.0], [0.057, 0.061], 6, 0.5),
                ([0.095, 0.47, 0.0], [0.056, 0.060], 6, 0.7),
                ([0.095, 0.44, 0.0], [0.055, 0.060], 6, 0.88),
                ([0.095, 0.36, 0.0], [0.054, 0.062], 6, 1.0),
                ([0.095, 0.20, 0.0], [0.044, 0.048], 6, 1.0),
                ([0.095, 0.09, 0.0], [0.043, 0.047], 7, 0.35),
            ],
        );
        shoes.tube(
            7,
            x,
            side,
            &[
                ([0.095, 0.045, -0.075], [0.030, 0.035], 7, 1.0),
                ([0.095, 0.055, -0.04], [0.042, 0.055], 7, 1.0),
                ([0.095, 0.050, 0.03], [0.044, 0.050], 7, 1.0),
                ([0.097, 0.035, 0.12], [0.048, 0.035], 7, 1.0),
                ([0.097, 0.028, 0.18], [0.030, 0.024], 7, 1.0),
            ],
        );
        let z = Vec3::Z;
        shirt.tube(
            2,
            z,
            side,
            &[
                ([0.10, 1.41, 0.0], [0.070, 0.060], 8, 1.0),
                ([0.17, 1.42, 0.0], [0.062, 0.060], 9, 0.5),
                ([0.23, 1.42, 0.0], [0.052, 0.050], 9, 1.0),
                ([0.32, 1.42, 0.0], [0.050, 0.048], 9, 1.0),
            ],
        );
        skin.tube(
            9,
            z,
            side,
            &[
                ([0.30, 1.42, 0.0], [0.040, 0.038], 9, 1.0),
                ([0.40, 1.42, 0.0], [0.037, 0.036], 10, 0.15),
                ([0.44, 1.42, 0.0], [0.036, 0.035], 10, 0.5),
                ([0.48, 1.42, 0.0], [0.036, 0.034], 10, 0.85),
                ([0.55, 1.42, 0.0], [0.034, 0.031], 10, 1.0),
                ([0.67, 1.42, 0.0], [0.026, 0.021], 11, 0.4),
                ([0.72, 1.42, 0.0], [0.040, 0.016], 11, 1.0),
                ([0.79, 1.42, 0.0], [0.043, 0.015], 11, 1.0),
                ([0.88, 1.42, 0.0], [0.030, 0.010], 11, 1.0),
            ],
        );
        // Le pouce, devant : on voit où regarde la paume.
        skin.tube(
            11,
            x,
            side,
            &[
                ([0.71, 1.42, 0.02], [0.016, 0.013], 11, 1.0),
                ([0.755, 1.415, 0.065], [0.013, 0.011], 11, 1.0),
                ([0.79, 1.41, 0.085], [0.007, 0.007], 11, 1.0),
            ],
        );
    }
    write(&parts, moves)
}

/// Une suite d'octets rangée dans le fichier ; renvoie le numéro de son accesseur.
#[derive(Default)]
struct File {
    bin: Vec<u8>,
    views: String,
    accessors: Vec<String>,
}

impl File {
    fn add(&mut self, bytes: &[u8], count: usize, kind: u32, shape: &str, more: &str) -> usize {
        while !self.bin.len().is_multiple_of(4) {
            self.bin.push(0);
        }
        let n = self.accessors.len();
        let comma = if n == 0 { "" } else { "," };
        let (at, long) = (self.bin.len(), bytes.len());
        let _ = write!(
            self.views,
            r#"{comma}{{"buffer":0,"byteOffset":{at},"byteLength":{long}}}"#
        );
        self.bin.extend_from_slice(bytes);
        (self.accessors).push(format!(
            r#"{{"bufferView":{n},"componentType":{kind},"count":{count},"type":"{shape}"{more}}}"#
        ));
        n
    }

    fn floats(&mut self, values: &[f32], shape: &str, each: usize, more: &str) -> usize {
        let bytes: Vec<u8> = values.iter().flat_map(|v| v.to_le_bytes()).collect();
        self.add(&bytes, values.len() / each, 5126, shape, more)
    }

    /// Des valeurs à des instants réguliers, sur `seconds` secondes : renvoie le bout de texte du
    /// « sampler ».
    fn sampler(&mut self, seconds: f32, values: &[f32], each: usize) -> String {
        let keys = values.len() / each;
        let times: Vec<f32> = (0..keys)
            .map(|k| seconds * k as f32 / (keys - 1) as f32)
            .collect();
        let input = self.floats(
            &times,
            "SCALAR",
            1,
            &format!(r#","min":[0],"max":[{seconds}]"#),
        );
        let output = self.floats(values, if each == 3 { "VEC3" } else { "VEC4" }, each, "");
        format!(r#"{{"input":{input},"output":{output}}}"#)
    }
}

fn write(parts: &[Skin; 4], moves: bool) -> Vec<u8> {
    let mut bones: Vec<(String, usize, Vec3)> = (CENTER.iter())
        .map(|(n, p, at)| (n.to_string(), *p, Vec3::from(*at)))
        .collect();
    for (side, x, shift) in [("Left", 1.0, 0), ("Right", -1.0, SIDE.len())] {
        for (name, parent, at) in SIDE {
            let parent = if parent >= 5 { parent + shift } else { parent };
            let at = Vec3::from(at) * Vec3::new(x, 1.0, 1.0);
            bones.push((format!("{side}{name}"), parent, at));
        }
    }
    let mut file = File::default();
    let mut primitives = Vec::new();
    for (i, part) in parts.iter().enumerate() {
        let n = part.positions.len();
        let ends = part
            .positions
            .iter()
            .fold((Vec3::INFINITY, Vec3::NEG_INFINITY), |(lo, hi), &p| {
                (lo.min(p.into()), hi.max(p.into()))
            });
        let ends = format!(
            r#","min":{:?},"max":{:?}"#,
            ends.0.to_array(),
            ends.1.to_array()
        );
        let p = file.floats(part.positions.as_flattened(), "VEC3", 3, &ends);
        let j = file.add(part.bones.as_flattened(), n, 5121, "VEC4", "");
        let w = file.floats(part.weights.as_flattened(), "VEC4", 4, "");
        let bytes: Vec<u8> = part.indices.iter().flat_map(|k| k.to_le_bytes()).collect();
        let k = file.add(&bytes, part.indices.len(), 5123, "SCALAR", "");
        primitives.push(format!(
            r#"{{"attributes":{{"POSITION":{p},"JOINTS_0":{j},"WEIGHTS_0":{w}}},"indices":{k},"material":{i}}}"#
        ));
    }
    let binds: Vec<f32> = (bones.iter())
        .flat_map(|(_, _, at)| {
            let mut m = [0.0f32; 16];
            [m[0], m[5], m[10], m[15]] = [1.0; 4];
            [m[12], m[13], m[14]] = [-at.x, -at.y, -at.z];
            m
        })
        .collect();
    let binds = file.floats(&binds, "MAT4", 16, "");

    // Les nœuds : le modèle, sa peau, puis les os.
    let mut nodes = vec![
        r#"{"name":"mannequin","children":[1,2]}"#.to_string(),
        r#"{"name":"corps","mesh":0,"skin":0}"#.to_string(),
    ];
    for (i, (name, parent, at)) in bones.iter().enumerate() {
        let from = bones.get(*parent).map_or(Vec3::ZERO, |b| b.2);
        let children: Vec<usize> = (0..bones.len())
            .filter(|&c| bones[c].1 == i)
            .map(|c| c + 2)
            .collect();
        let children = if children.is_empty() {
            String::new()
        } else {
            format!(r#","children":{children:?}"#)
        };
        let at = (*at - from).to_array();
        nodes.push(format!(
            r#"{{"name":"mixamorig:{name}","translation":{at:?}{children}}}"#
        ));
    }
    let mut animations = String::new();
    if moves {
        let turn = |axis: usize, degrees: f32| {
            let half = degrees.to_radians() * 0.5;
            let mut q = [0.0, 0.0, 0.0, half.cos()];
            q[axis] = half.sin();
            q
        };
        let mut clip = |name: &str, seconds: f32, tracks: &[(usize, &str, Vec<f32>)]| {
            let mut samplers = Vec::new();
            let mut channels = Vec::new();
            for (s, (bone, path, values)) in tracks.iter().enumerate() {
                let each = if *path == "rotation" { 4 } else { 3 };
                samplers.push(file.sampler(seconds, values, each));
                let node = bone + 2;
                channels.push(format!(
                    r#"{{"sampler":{s},"target":{{"node":{node},"path":"{path}"}}}}"#
                ));
            }
            format!(
                r#"{{"name":"{name}","samplers":[{}],"channels":[{}]}}"#,
                samplers.join(","),
                channels.join(",")
            )
        };
        let (left, right) = (5, 5 + SIDE.len());
        let arms = |a: f32| {
            [(left + 4, -a), (right + 4, a)]
                .map(|(b, a)| (b, "rotation", [turn(2, a), turn(2, a)].concat()))
        };
        let swing = |bone: usize, a: f32| {
            let keys = [a, 0.0, -a, 0.0, a].map(|d| turn(0, d));
            (bone, "rotation", keys.concat())
        };
        let hips = |z: f32| (0, "translation", vec![0.0, 0.95, 0.0, 0.0, 0.95, z]);
        let sway = [0.0, 25.0, 0.0, -25.0, 0.0].map(|d| turn(1, d)).concat();
        let list = [
            clip("Armature|Idle", 2.0, &arms(75.0)),
            clip(
                "Armature|Walk",
                1.0,
                &[
                    &arms(75.0)[..],
                    &[swing(left, 25.0), swing(right, -25.0), hips(1.4)],
                ]
                .concat(),
            ),
            clip("Armature|Danse", 1.5, &[(0, "rotation", sway)]),
        ];
        animations = format!(r#","animations":[{}]"#, list.join(","));
    }
    let joints: Vec<usize> = (2..bones.len() + 2).collect();
    let colors = [
        [0.62, 0.36, 0.22],
        [0.03, 0.32, 0.38],
        [0.07, 0.08, 0.13],
        [0.72, 0.17, 0.05],
    ];
    let materials: Vec<String> = (["peau", "haut", "pantalon", "chaussures"].iter().zip(colors))
        .map(|(name, [r, g, b])| {
            format!(
                r#"{{"name":"{name}","pbrMetallicRoughness":{{"baseColorFactor":[{r},{g},{b},1],"metallicFactor":0,"roughnessFactor":0.75}}}}"#
            )
        })
        .collect();
    let json = format!(
        r#"{{"asset":{{"version":"2.0","generator":"Forge (mannequin d'exemple)"}},
"scene":0,"scenes":[{{"nodes":[0]}}],"nodes":[{}],
"meshes":[{{"name":"mannequin","primitives":[{}]}}],
"skins":[{{"inverseBindMatrices":{binds},"joints":{joints:?}}}],
"materials":[{}],"accessors":[{}],"bufferViews":[{}],"buffers":[{{"byteLength":{}}}]{animations}}}"#,
        nodes.join(","),
        primitives.join(","),
        materials.join(","),
        file.accessors.join(","),
        file.views,
        file.bin.len().next_multiple_of(4)
    );
    file.bin.resize(file.bin.len().next_multiple_of(4), 0);
    glb(&json, &file.bin)
}
