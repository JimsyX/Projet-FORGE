//! Le visage d'un modèle glTF (14q-2) : les déplacements de la peau rangés dans le fichier (« morph
//! targets », « shape keys » dans Blender), et la partie de chaque forme qu'ils font bouger.
//!
//! Un visage illisible n'empêche jamais de charger le modèle : il reste sans expression, comme avant.

use std::collections::HashMap;

use engine_core::face::{Face, Morph, Shift};
use engine_core::glam::Vec3;
use gltf::accessor::sparse::IndexType;
use gltf::accessor::{DataType, Dimensions};

use crate::AssetError;
use crate::model::{MeshPart, f32_at, read_floats, u16_at, view_bytes};
use crate::skeleton::Hold;

/// Au-delà, ce ne sont plus des expressions.
const MAX_SHIFTS: usize = 1024;
/// Un déplacement plus petit que cette part de la forme ne se voit pas.
const TINY: f32 = 1e-5;

/// Les noms des déplacements d'un maillage, comme les écrivent tous les logiciels
/// (`extras.targetNames`).
fn target_names(mesh: &gltf::Mesh) -> Vec<String> {
    let names = || {
        let extras = mesh.extras().as_ref()?;
        let json: gltf::json::Value = gltf::json::deserialize::from_str(extras.get()).ok()?;
        let names = json.get("targetNames")?.as_array()?.iter();
        Some(
            names
                .take(MAX_SHIFTS)
                .map(|n| n.as_str().unwrap_or_default().to_owned())
                .collect(),
        )
    };
    names().unwrap_or_default()
}

/// Ce que sait faire le visage du modèle, et pour chaque maillage, à quoi sert chacun de ses
/// déplacements.
pub(crate) type Known = (Face, Vec<Vec<Option<u16>>>);

/// Cherche un visage dans tout le fichier. `None` : aucun nom connu.
pub(crate) fn find(gltf: &gltf::Gltf) -> Option<Known> {
    let meshes: Vec<Vec<String>> = gltf.meshes().map(|m| target_names(&m)).collect();
    let mut names: Vec<String> = Vec::new();
    for name in meshes.iter().flatten() {
        if names.len() < MAX_SHIFTS && !names.contains(name) {
            names.push(name.clone());
        }
    }
    let (face, slots) = Face::find(&names)?;
    let slot = |name: &String| slots[names.iter().position(|n| n == name)?];
    let uses = (meshes.iter())
        .map(|names| names.iter().map(slot).collect())
        .collect();
    Some((face, uses))
}

/// De combien bouge chaque sommet : les seuls qui bougent. Ces listes sont souvent « clairsemées » : le
/// fichier n'écrit que les sommets qui bougent.
fn moves(
    accessor: &gltf::Accessor,
    buffers: &[Vec<u8>],
    count: usize,
    tiny: f32,
) -> Result<(Vec<u32>, Vec<[f32; 3]>), AssetError> {
    if accessor.count() != count || accessor.dimensions() != Dimensions::Vec3 {
        return Err(AssetError::corrupt("expression mal rangée"));
    }
    let mut all: Vec<(u32, Vec3)> = match accessor.view() {
        Some(_) => {
            let view = read_floats(accessor, buffers, Dimensions::Vec3)?;
            (0..)
                .zip(view)
                .map(|(i, [x, y, z, _])| (i, Vec3::new(x, y, z)))
                .collect()
        }
        None => Vec::new(),
    };
    if let Some(sparse) = accessor.sparse() {
        let (n, indices, values) = (sparse.count(), sparse.indices(), sparse.values());
        let size = match indices.index_type() {
            IndexType::U8 => 1,
            IndexType::U16 => 2,
            IndexType::U32 => 4,
        };
        let slice = |view: gltf::buffer::View, offset: usize, each: usize| {
            let from = view_bytes(&view, buffers)?.get(offset..);
            let long = n.checked_mul(each);
            (from.zip(long).and_then(|(b, long)| b.get(..long)))
                .ok_or_else(|| AssetError::corrupt("expression hors des données"))
        };
        if n > count || accessor.data_type() != DataType::F32 {
            return Err(AssetError::corrupt("expression mal rangée"));
        }
        let at = slice(indices.view(), indices.offset(), size)?;
        let by = slice(values.view(), values.offset(), 12)?;
        for i in 0..n {
            let index = match size {
                1 => u32::from(at[i]),
                2 => u32::from(u16_at(at, i)),
                _ => u32::from_le_bytes([at[i * 4], at[i * 4 + 1], at[i * 4 + 2], at[i * 4 + 3]]),
            };
            if index as usize >= count {
                return Err(AssetError::corrupt(
                    "une expression vise un sommet inexistant",
                ));
            }
            let v = Vec3::from(std::array::from_fn(|k| f32_at(by, i * 3 + k)));
            match all.get_mut(index as usize) {
                Some(there) => there.1 = v,
                None => all.push((index, v)),
            }
        }
        // Sans liste de départ, les sommets arrivent dans l'ordre du fichier, parfois deux fois.
        all.sort_by_key(|m| m.0);
        all.dedup_by_key(|m| m.0);
    }
    if all.iter().any(|(_, v)| !v.is_finite()) {
        return Err(AssetError::corrupt("expression invalide"));
    }
    all.retain(|(_, v)| v.abs().max_element() > tiny);
    Ok(all.into_iter().map(|(i, v)| (i, v.to_array())).unzip())
}

/// Les déplacements utiles d'une forme. `uses` : à quoi sert chacun.
pub(crate) fn shifts(
    prim: &gltf::Primitive,
    uses: &[Option<u16>],
    buffers: &[Vec<u8>],
    positions: &[[f32; 3]],
    room: &mut u64,
) -> Result<Vec<Shift>, AssetError> {
    let (low, high) = (positions.iter()).fold((Vec3::MAX, Vec3::MIN), |(lo, hi), &p| {
        (lo.min(p.into()), hi.max(p.into()))
    });
    let tiny = (high - low).max_element() * TINY;
    let mut out = Vec::new();
    for (target, name) in prim.morph_targets().zip(uses) {
        let (Some(name), Some(accessor)) = (*name, target.positions()) else {
            continue;
        };
        let (at, by) = moves(&accessor, buffers, positions.len(), tiny)?;
        *room = (room.checked_sub(at.len() as u64))
            .ok_or_else(|| AssetError::Unsupported("expressions trop détaillées".into()))?;
        if !at.is_empty() {
            out.push(Shift { name, at, by });
        }
    }
    Ok(out)
}

/// Une liste, sans les éléments qui ne servent pas. `slots` : la nouvelle place de chacun.
fn kept<T: Copy>(list: &[T], slots: &[Option<u32>]) -> Vec<T> {
    (list.iter().zip(slots))
        .filter_map(|(v, slot)| slot.map(|_| *v))
        .collect()
}

/// Une forme et ce qui tient ses sommets, sans les autres triangles.
fn only(
    part: &MeshPart,
    hold: Option<&Vec<Hold>>,
    triangles: &[&[u32; 3]],
) -> (MeshPart, Option<Vec<Hold>>, Vec<Option<u32>>) {
    let mut slots = vec![None; part.positions.len()];
    for &i in triangles.iter().copied().flatten() {
        slots[i as usize] = Some(0);
    }
    for (new, slot) in (0..).zip(slots.iter_mut().flatten()) {
        *slot = new;
    }
    let place = |i: &u32| slots[*i as usize].unwrap_or(0);
    let own = MeshPart {
        positions: kept(&part.positions, &slots),
        normals: kept(&part.normals, &slots),
        uvs: kept(&part.uvs, &slots),
        indices: triangles.iter().copied().flatten().map(place).collect(),
        material: part.material,
        grips: Vec::new(),
        morph: None,
    };
    let hold = hold.map(|all| {
        (all.iter().zip(&slots))
            .filter_map(|(h, slot)| slot.map(|_| h.clone()))
            .collect()
    });
    (own, hold, slots)
}

/// Sépare d'une forme ce que les expressions font bouger, pour ne recalculer que cela. Renvoie la partie
/// qui bouge, puis le reste s'il y en a un.
pub(crate) fn split(
    part: MeshPart,
    hold: Option<Vec<Hold>>,
    shifts: Vec<Shift>,
) -> Vec<(MeshPart, Option<Vec<Hold>>)> {
    let mut points: HashMap<[u32; 3], usize> = HashMap::new();
    let place: Vec<usize> = (part.positions.iter())
        .map(|p| {
            let next = points.len();
            *points.entry(p.map(f32::to_bits)).or_insert(next)
        })
        .collect();
    let mut touched = vec![false; points.len()];
    for &i in shifts.iter().flat_map(|s| &s.at) {
        touched[place[i as usize]] = true;
    }
    let triangles = part.indices.as_chunks::<3>().0;
    let touches = |t: &[u32; 3], touched: &[bool]| t.iter().any(|&i| touched[place[i as usize]]);
    // Une rangée de triangles en plus : au bord, la lumière reste exactement celle du reste.
    let mut wide = touched.clone();
    for t in triangles.iter().filter(|t| touches(t, &touched)) {
        t.iter().for_each(|&i| wide[place[i as usize]] = true);
    }
    let (moving, still): (Vec<_>, Vec<_>) = triangles.iter().partition(|t| touches(t, &wide));
    if shifts.is_empty() || moving.is_empty() {
        return vec![(part, hold)];
    }
    let (mut own, own_hold, slots) = only(&part, hold.as_ref(), &moving);
    let shifts = (shifts.into_iter())
        .map(|s| {
            let (at, by) = (s.at.iter().zip(&s.by))
                .filter_map(|(&i, by)| Some((slots[i as usize]?, *by)))
                .unzip();
            Shift { at, by, ..s }
        })
        .filter(|s| !s.at.is_empty())
        .collect();
    own.morph = Morph::new(&own.positions, &own.normals, &own.indices, shifts).map(Into::into);
    let mut out = vec![(own, own_hold)];
    if !still.is_empty() {
        let (rest, rest_hold, _) = only(&part, hold.as_ref(), &still);
        out.push((rest, rest_hold));
    }
    out
}
