//! La physique du mode jeu (14j) : Rapier, derrière cette façade.
//!
//! > En clair : quand la physique est allumée, chaque objet de la scène reçoit un corps dans le
//! > monde de Rapier. Les objets **mobiles** tombent, rebondissent, roulent et se font pousser ;
//! > les objets **fixes** ne bougent que si une règle les fait avancer (une plateforme) ; les
//! > **fantômes** se traversent mais sentent qu'on les touche. Le héros marche, monte les petites
//! > marches, tombe et saute ; un objet fixe qui poursuit ou fuit (14p) marche comme lui. Rapier calcule avec des nombres à virgule, mais toujours de la même
//! > façon (mode déterministe, et aucune fonction de la machine) : la même partie donne les mêmes
//! > positions, au bit près, sur chaque appareil. Elles sont ensuite ramenées en 1/60 de
//! > millimètre, comme sans physique.
//!
//! Rien de Rapier ne sort de ce fichier : le reste du moteur ne voit que des corps
//! ([`Body`]), en entiers.

use std::collections::BTreeSet;

use glam::{DVec3, I64Vec3, Quat, Vec3};
use rapier3d::control::{
    CharacterAutostep, CharacterCollision, CharacterLength, KinematicCharacterController,
};
use rapier3d::math::{Pose, Rotation, Vector};
use rapier3d::parry::query::{Ray, ShapeCastOptions};
use rapier3d::parry::shape::Shape;
use rapier3d::prelude::{
    ActiveCollisionTypes, CoefficientCombineRule, Collider, ColliderBuilder, ColliderHandle,
    LockedAxes, PhysicsWorld, QueryFilter, QueryPipeline, RigidBodyBuilder, RigidBodyHandle,
    ShapeType, SharedShape,
};

use super::{Body, FINE, LIMIT};
use crate::editor::{BodyKind, ObjectKind, stairs, treads};

/// La durée d'un pas, en secondes (60 pas par seconde, comme le reste du moteur).
const DT: f32 = 1.0 / 60.0;
/// Masse volumique des objets : celle de l'eau, en kg/m³ (une caisse de 50 cm pèse 125 kg).
const DENSITY: f32 = 1000.0;
/// 1/60 de millimètre par mètre.
const FINE_PER_M: f64 = FINE as f64 * 1000.0;
/// Ce qui marche garde cette distance aux obstacles (en mètres) : il ne s'y accroche pas.
const WALK_GAP: f32 = 0.005;
/// Il monte seul les marches de 20 cm au plus.
const WALK_STEP: f32 = 0.2;
/// Posé, il suit un sol qui descend d'au plus 5 cm par pas.
const WALK_SNAP: f32 = 0.05;
/// En marchant juste (14q-4), il pose le pied une marche plus bas (en mètres) au lieu de tomber.
const STRIDE_DOWN: f32 = 0.21;
/// Il monte et tient sur les pentes de 50 degrés au plus (le cosinus de cet angle).
const STEEPEST: f32 = 0.642;
/// Vu de côté (14p-3), ce qui marche peut dévier de tant (en mètres) avant que l'obstacle ne l'arrête :
/// bien moins que l'écart qu'il garde.
const LANE_SLIP: f32 = 0.001;
/// Un corps enfoncé d'au plus tant (en mètres) dans la plateforme qui monte est remis dessus.
const RIDE_LIFT: f32 = 0.25;
/// Une forme ronde « écrasée » (largeur, hauteur et profondeur différentes) est faite de tant de
/// côtés.
const SIDES: u32 = 16;

/// Sinus et cosinus calculés seulement avec `+ - × ÷` (exacts partout, selon la norme IEEE) :
/// les fonctions de la machine peuvent différer d'un appareil à l'autre au dernier chiffre.
pub(crate) fn sin_cos(x: f64) -> (f64, f64) {
    // π/2 en deux morceaux (le nombre de la machine, puis ce qui lui manque) : la réduction
    // garde toute la précision.
    const HALF_PI_LO: f64 = 6.123_233_995_736_766e-17;
    let k = (x / std::f64::consts::FRAC_PI_2).round();
    let r = (x - k * std::f64::consts::FRAC_PI_2) - k * HALF_PI_LO;
    let r2 = r * r;
    // Séries de Taylor sur [-π/4, π/4] : l'erreur reste sous 10⁻¹³.
    let sin = r
        * (1.0
            + r2 * (-1.0 / 6.0
                + r2 * (1.0 / 120.0
                    + r2 * (-1.0 / 5040.0
                        + r2 * (1.0 / 362_880.0
                            + r2 * (-1.0 / 39_916_800.0 + r2 * (1.0 / 6_227_020_800.0)))))));
    let cos = 1.0
        + r2 * (-0.5
            + r2 * (1.0 / 24.0
                + r2 * (-1.0 / 720.0
                    + r2 * (1.0 / 40_320.0
                        + r2 * (-1.0 / 3_628_800.0
                            + r2 * (1.0 / 479_001_600.0 + r2 * (-1.0 / 87_178_291_200.0)))))));
    match (k as i64).rem_euclid(4) {
        0 => (sin, cos),
        1 => (cos, -sin),
        2 => (-sin, -cos),
        _ => (-cos, sin),
    }
}

/// La rotation d'un angle autour de l'axe vertical, en 1/60 de degré (calcul exact partout).
pub(crate) fn yaw_rotation(yaw: i64) -> Rotation {
    let half = yaw as f64 * (std::f64::consts::PI / (360.0 * FINE as f64));
    let (s, c) = sin_cos(half);
    Rotation::from_xyzw(0.0, s as f32, 0.0, c as f32)
}

/// Une orientation quelconque, gardée en entiers : chaque composante × 2³⁰.
pub(crate) const TILT_ONE: f64 = (1u32 << 30) as f64;

fn tilt_of(q: Rotation) -> [i32; 4] {
    // Une même orientation a deux écritures (q et -q) : on garde celle où w ≥ 0.
    let q = if q.w < 0.0 { -q } else { q };
    [q.x, q.y, q.z, q.w].map(|v| (f64::from(v) * TILT_ONE).round() as i32)
}

fn rotation_from_tilt(t: [i32; 4]) -> Rotation {
    let [x, y, z, w] = t.map(|v| (f64::from(v) / TILT_ONE) as f32);
    Rotation::from_xyzw(x, y, z, w).normalize()
}

/// L'orientation d'un corps pour Rapier.
fn rotation_of(body: &Body) -> Rotation {
    match body.tilt {
        Some(t) => rotation_from_tilt(t),
        None => yaw_rotation(body.yaw),
    }
}

/// La demi-hauteur d'un objet, en mètres : Rapier place les formes par leur milieu, le moteur
/// par le milieu du dessous.
fn half_height(body: &Body) -> f32 {
    body.object.size.y as f32 / 2000.0
}

/// La place d'un corps pour Rapier : le milieu de sa forme.
fn pose_of(body: &Body) -> Pose {
    let rotation = rotation_of(body);
    let bottom = body.position.as_dvec3() / FINE_PER_M;
    let bottom = Vector::new(bottom.x as f32, bottom.y as f32, bottom.z as f32);
    Pose::from_parts(
        bottom + rotation * Vector::new(0.0, half_height(body), 0.0),
        rotation,
    )
}

/// La place d'un corps selon son rôle : Rapier garde ce qui marche à `WALK_GAP` de tout obstacle,
/// alors sa forme est levée d'autant. Posé, il touche ainsi le sol à l'écran, au millimètre.
fn pose_for(role: Role, body: &Body) -> Pose {
    let mut pose = pose_of(body);
    if role == Role::Walker {
        pose.translation.y += WALK_GAP;
    }
    pose
}

/// Des points sur un cercle de rayon 1 (`SIDES` côtés), dans le plan horizontal.
fn circle() -> Vec<(f32, f32)> {
    (0..SIDES)
        .map(|k| {
            let (s, c) = sin_cos(f64::from(k) * std::f64::consts::TAU / f64::from(SIDES));
            (c as f32, s as f32)
        })
        .collect()
}

/// La forme d'un objet pour Rapier, centrée sur son milieu. `round` : debout dans un cylindre, que
/// l'objet peut tourner sur lui-même sans entrer dans un mur.
fn shape_of(body: &Body, round: bool) -> SharedShape {
    let size = body.object.size;
    let h = Vector::new(size.x as f32, size.y as f32, size.z as f32) / 2000.0;
    let hull = |points: Vec<Vector>| {
        SharedShape::convex_hull(&points).unwrap_or_else(|| SharedShape::cuboid(h.x, h.y, h.z))
    };
    let turns_freely =
        size.x == size.z && matches!(body.object.kind, ObjectKind::Sphere | ObjectKind::Cylinder);
    if round && !turns_freely {
        return SharedShape::cylinder(h.y, (h.x + h.z) / 2.0);
    }
    match body.object.kind {
        // Un modèle importé est représenté par sa boîte (il y tient en entier).
        ObjectKind::Cube | ObjectKind::Plane | ObjectKind::Asset { .. } => {
            SharedShape::cuboid(h.x, h.y, h.z)
        }
        ObjectKind::Ramp => hull(
            [-h.x, h.x]
                .into_iter()
                .flat_map(|x| {
                    [(-h.y, h.z), (-h.y, -h.z), (h.y, -h.z)].map(|(y, z)| Vector::new(x, y, z))
                })
                .collect(),
        ),
        ObjectKind::Stairs => SharedShape::compound(
            treads(stairs(size.y))
                .map(|(middle, size)| {
                    let (at, half) = (middle.to_array(), size.to_array());
                    let whole = h * 2.0;
                    (
                        Pose::from_translation(Vector::from_array(at) * whole),
                        SharedShape::cuboid(half[0] * h.x, half[1] * h.y, half[2] * h.z),
                    )
                })
                .collect(),
        ),
        ObjectKind::Sphere if size.x == size.y && size.y == size.z => SharedShape::ball(h.x),
        ObjectKind::Sphere => {
            // Une boule écrasée : des cercles empilés, plus les deux pôles.
            let ring = circle();
            let mut points = vec![Vector::new(0.0, h.y, 0.0), Vector::new(0.0, -h.y, 0.0)];
            for k in 1..SIDES / 2 {
                let (s, c) = sin_cos(f64::from(k) * std::f64::consts::TAU / f64::from(SIDES));
                let (y, r) = (c as f32, s as f32);
                points.extend(
                    ring.iter()
                        .map(|&(x, z)| Vector::new(x * r * h.x, y * h.y, z * r * h.z)),
                );
            }
            hull(points)
        }
        ObjectKind::Cylinder if size.x == size.z => SharedShape::cylinder(h.y, h.x),
        ObjectKind::Cylinder => hull(
            circle()
                .iter()
                .flat_map(|&(x, z)| [-h.y, h.y].map(|y| Vector::new(x * h.x, y, z * h.z)))
                .collect(),
        ),
    }
}

/// Ce qu'un corps est pour Rapier.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Role {
    /// Ne bouge jamais.
    Fixed,
    /// Fixe, mais une règle peut le faire avancer ou tourner : il pousse ce qu'il rencontre.
    Moving,
    /// Tombe, rebondit, se fait pousser.
    Mobile,
    /// Marche contre les obstacles : le héros, un poursuivant (14p).
    Walker,
}

/// Ce qu'il faut savoir de chaque corps pour préparer son monde.
pub(crate) struct Cast<'a> {
    pub bodies: &'a [Body],
    /// Les objets fixes qu'une règle peut faire bouger.
    pub movable: &'a [bool],
    /// Ceux dont les contacts comptent pour une règle.
    pub watched: &'a [bool],
    /// Ceux qui marchent.
    pub walkers: &'a [bool],
    /// Ceux qui se tournent vers où ils vont.
    pub round: &'a [bool],
    /// Ceux qu'une règle fait tourner sur eux-mêmes.
    pub spun: &'a [bool],
    /// En mm/s².
    pub gravity: i32,
    /// Vu de côté (14p-3) : chacun garde sa profondeur (Z).
    pub side: bool,
    /// Marcher juste (14q-4) : les escaliers et les pentes se montent et se descendent à tout coup.
    pub strides: bool,
}

/// Ce qui s'est passé pour un corps qui marche pendant un pas.
pub(crate) struct Walked {
    /// Son déplacement, en 1/60 de millimètre.
    pub moved: I64Vec3,
    /// De combien le sol l'a porté en plus (14p-3).
    pub carried: I64Vec3,
    /// Posé sur quelque chose (il peut sauter).
    pub grounded: bool,
    /// En montant, il a heurté quelque chose de la tête.
    pub ceiling: bool,
    /// Le corps sur lequel il est posé.
    pub ground: Option<usize>,
    /// Les corps qu'il a heurtés.
    pub hit: Vec<usize>,
}

/// Le monde de Rapier d'une partie.
pub(crate) struct World {
    world: PhysicsWorld,
    handles: Vec<(RigidBodyHandle, ColliderHandle)>,
    roles: Vec<Role>,
    controller: KinematicCharacterController,
    /// Sur quoi ce qui marche était posé à la fin du pas d'avant.
    ground: Vec<Option<ColliderHandle>>,
    /// Le dessus de ces corps n'est pas plat : on s'y heurte en avançant (une pente, un escalier).
    uneven: Vec<bool>,
    side: bool,
    strides: bool,
}

impl std::fmt::Debug for World {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("World")
            .field("bodies", &self.handles.len())
            .finish_non_exhaustive()
    }
}

impl World {
    /// Un corps pour chaque objet.
    pub(crate) fn new(cast: &Cast<'_>) -> Self {
        let Cast {
            bodies,
            movable,
            watched,
            walkers,
            round,
            spun,
            gravity,
            side,
            strides,
        } = *cast;
        let mut world = PhysicsWorld {
            gravity: Vector::new(0.0, -(gravity as f32) / 1000.0, 0.0),
            ..Default::default()
        };
        world.integration_parameters.dt = DT;
        // Des contacts deux fois plus fermes que par défaut : une pile de cubes s'écrase de moins
        // d'un millimètre (au lieu de deux), sans trembler.
        world
            .integration_parameters
            .contact_softness
            .natural_frequency = 60.0;
        let mut handles = Vec::with_capacity(bodies.len());
        let mut roles = Vec::with_capacity(bodies.len());
        for (i, body) in bodies.iter().enumerate() {
            let role = if walkers[i] {
                Role::Walker
            } else {
                match body.object.body {
                    BodyKind::Mobile => Role::Mobile,
                    _ if movable[i] => Role::Moving,
                    _ => Role::Fixed,
                }
            };
            let builder = match role {
                Role::Fixed => RigidBodyBuilder::fixed(),
                Role::Moving | Role::Walker => RigidBodyBuilder::kinematic_position_based(),
                // Vu de côté, il tombe et roule dans le plan du jeu, sans partir vers le fond.
                Role::Mobile if side => RigidBodyBuilder::dynamic().locked_axes(
                    LockedAxes::TRANSLATION_LOCKED_Z
                        | LockedAxes::ROTATION_LOCKED_X
                        | if spun[i] {
                            LockedAxes::empty()
                        } else {
                            LockedAxes::ROTATION_LOCKED_Y
                        },
                ),
                Role::Mobile => RigidBodyBuilder::dynamic(),
            };
            let mut collider =
                ColliderBuilder::new(shape_of(body, role == Role::Walker && round[i]))
                    .density(DENSITY)
                    .restitution(f32::from(body.object.bounce) / 100.0)
                    // Le rebond de la balle compte, même sur un sol qui ne rebondit pas.
                    .restitution_combine_rule(CoefficientCombineRule::Max)
                    .user_data(i as u128);
            if body.object.body == BodyKind::Ghost && role != Role::Walker {
                collider = collider.sensor(true);
            }
            if watched[i] {
                // Les contacts entre corps qui ne tombent pas (le héros et une pièce fixe…)
                // ne sont cherchés que s'ils comptent pour une règle.
                collider = collider.active_collision_types(ActiveCollisionTypes::all());
            }
            // Les modèles et leurs copies en réserve (14p-2) naissent éteints. Les éteindre après
            // coup planterait Rapier 0.36 : son premier pas renumérote les groupes de corps, mais lit
            // encore les anciens numéros, qui comptaient toute la réserve.
            let builder = builder
                .pose(pose_for(role, body))
                .enabled(body.visible)
                .user_data(i as u128);
            let handle = world.bodies.insert(builder);
            let collider = world
                .colliders
                .insert_with_parent(collider, handle, &mut world.bodies);
            handles.push((handle, collider));
            roles.push(role);
        }
        // Un pas sans durée range les formes dans la recherche de contacts : sans lui, le héros ne
        // verrait pas le sol au premier pas et s'y enfoncerait.
        world.integration_parameters.dt = 0.0;
        world.step();
        world.integration_parameters.dt = DT;
        let controller = KinematicCharacterController {
            offset: CharacterLength::Absolute(WALK_GAP),
            // Celui de Rapier reste parfois coincé devant une marche : voir `climb`.
            autostep: (!strides).then_some(CharacterAutostep {
                max_height: CharacterLength::Absolute(WALK_STEP),
                min_width: CharacterLength::Absolute(0.05),
                include_dynamic_bodies: false,
            }),
            // Le suivi du sol est fait à la main (voir `walk`).
            snap_to_ground: None,
            ..Default::default()
        };
        Self {
            world,
            handles,
            roles,
            controller,
            ground: vec![None; bodies.len()],
            uneven: (bodies.iter())
                .map(|b| matches!(b.object.kind, ObjectKind::Ramp | ObjectKind::Stairs))
                .collect(),
            side,
            strides,
        }
    }

    /// Le corps n° `i` tombe-t-il (mobile) ? Sa place vient alors de Rapier.
    pub(crate) fn is_mobile(&self, i: usize) -> bool {
        self.roles[i] == Role::Mobile
    }

    /// Ce corps qui marche essaie de se déplacer de `wanted` (en 1/60 de mm, pour ce pas). `rides` :
    /// de combien chaque corps vient d'avancer à ce pas ; posé sur l'un d'eux, il est porté (14p-3).
    pub(crate) fn walk(
        &mut self,
        i: usize,
        body: &Body,
        wanted: DVec3,
        rides: Option<&[I64Vec3]>,
    ) -> Walked {
        let (handle, collider) = self.handles[i];
        let shape = self.world.colliders[collider].shared_shape().clone();
        let pose = pose_for(Role::Walker, body);
        let desired = wanted / FINE_PER_M;
        let desired = Vector::new(desired.x as f32, desired.y as f32, desired.z as f32);
        let mut collisions: Vec<CharacterCollision> = Vec::new();
        let mut blocked: Vec<ColliderHandle> = Vec::new();
        // Ceux qui marchent (14p) ne se bloquent pas entre eux : ils se touchent, et c'est tout.
        let roles = &self.roles;
        let solid = |_: ColliderHandle, c: &Collider| roles[c.user_data as usize] != Role::Walker;
        let filter = QueryFilter::default()
            .exclude_sensors()
            .exclude_rigid_body(handle)
            .predicate(&solid);
        // Deux mouvements : d'abord la marche (Rapier fait glisser le long des murs et monter
        // les marches), puis la montée ou la chute, que nous calculons nous-mêmes : le
        // contrôleur de Rapier laisse parfois passer un pas de chute sur un grand sol (plus de
        // 10 m), et le héros s'enfoncerait de 3 mm.
        let (walk, fall) = {
            let queries = self.world.query_pipeline_with_filter(filter);
            let flat = Vector::new(desired.x, 0.0, desired.z);
            // Une plateforme le portera ensuite (voir `ride`) : sans cela, le contrôleur de Rapier y
            // ajoute parfois son propre entraînement.
            let floor = self.ground[i].filter(|&g| rides.is_some() && self.carries(g));
            let walls = match floor {
                Some(g) => filter.exclude_collider(g),
                None => filter,
            };
            let mut walk = self.controller.move_shape(
                DT,
                &self.world.query_pipeline_with_filter(walls),
                &*shape,
                &pose,
                flat,
                |c| collisions.push(c),
            );
            // Vu de côté (14p-3), un obstacle tourné ne le fait pas glisser vers le fond : il s'arrête
            // là où il était encore sur son chemin.
            if self.side && desired.z == 0.0 && walk.translation.z != 0.0 {
                if walk.translation.z.abs() > LANE_SLIP {
                    walk.translation = (collisions.iter().rev())
                        .map(|c| c.translation_applied)
                        .find(|t| t.z.abs() <= LANE_SLIP)
                        .unwrap_or(Vector::ZERO);
                }
                walk.translation.z = 0.0;
            }
            let dy = desired.y;
            let rests = dy < 0.0 && self.ground[i].is_some();
            if self.strides
                && rests
                && let Some(up) = self.climb(&queries, &*shape, &pose, flat, walk.translation)
            {
                walk.translation = up;
                collisions.clear();
            }
            let after = Pose::from_translation(walk.translation) * pose;
            // Posé au pas d'avant, il suit le sol qui descend doucement (jusqu'à 5 cm par pas), ou
            // d'une marche.
            let reach = if rests {
                (-dy).max(if self.strides { STRIDE_DOWN } else { WALK_SNAP })
            } else {
                dy.abs()
            };
            let dir = if dy > 0.0 { Vector::Y } else { -Vector::Y };
            // Jusqu'au contact exact, puis on garde l'écart : Rapier sait aussi garder un écart
            // tout seul, mais il se trompe alors de quelques millimètres sur les grandes formes.
            let options = ShapeCastOptions {
                target_distance: 0.0,
                max_time_of_impact: reach + WALK_GAP,
                stop_at_penetration: true,
                compute_impact_geometry_on_penetration: false,
            };
            let hit = if dy == 0.0 {
                None
            } else {
                queries.cast_shape(&after, dir, &*shape, options)
            };
            match hit {
                Some((handle, hit)) if hit.time_of_impact - WALK_GAP <= reach => {
                    blocked.push(handle);
                    let go = (hit.time_of_impact - WALK_GAP).max(0.0);
                    (walk.translation, (dir * go, dy < 0.0))
                }
                _ => (walk.translation, (Vector::new(0.0, dy, 0.0), false)),
            }
        };
        let (fall, grounded) = fall;
        let ground = blocked.first().copied().filter(|_| grounded);
        let ceiling = desired.y > 0.0 && !blocked.is_empty();
        self.ground[i] = ground;
        // Il pousse les objets mobiles qu'il rencontre.
        let mass = self.world.colliders[collider].volume() * DENSITY;
        {
            let w = &mut self.world;
            let mut queries = w.broad_phase.as_query_pipeline_mut(
                w.narrow_phase.query_dispatcher(),
                &mut w.bodies,
                &mut w.colliders,
                filter,
            );
            self.controller.solve_character_collision_impulses(
                DT,
                &mut queries,
                &*shape,
                mass,
                &collisions,
            );
        }
        let fine = |t: Vector| {
            (DVec3::new(f64::from(t.x), f64::from(t.y), f64::from(t.z)) * FINE_PER_M)
                .round()
                .as_i64vec3()
        };
        let t = walk + fall;
        let carried = match (ground, rides) {
            (Some(ground), Some(rides)) => {
                let at = Pose::from_translation(t) * pose;
                fine(self.ride(handle, &*shape, at, ground, rides))
            }
            _ => I64Vec3::ZERO,
        };
        let ground = ground.map(|g| self.world.colliders[g].user_data as usize);
        let moved = fine(t);
        let mut hit: Vec<usize> = collisions
            .iter()
            .map(|c| c.handle)
            .chain(blocked)
            .filter_map(|h| self.world.colliders.get(h))
            .map(|c| c.user_data as usize)
            .collect();
        hit.sort_unstable();
        hit.dedup();
        Walked {
            moved,
            carried,
            grounded,
            ceiling,
            ground,
            hit,
        }
    }

    /// Arrêté par une marche ou une pente (`walked` : jusqu'où il est allé), il lève le pied, avance et
    /// le repose plus haut. `None` : cela ne le mène pas plus loin, c'est un mur.
    fn climb(
        &self,
        queries: &QueryPipeline,
        shape: &dyn Shape,
        at: &Pose,
        flat: Vector,
        walked: Vector,
    ) -> Option<Vector> {
        let ahead = |t: Vector| t.x * flat.x + t.z * flat.z;
        let whole = flat.length_squared();
        if whole == 0.0 || ahead(walked) >= 0.99 * whole {
            return None;
        }
        let cast = |from: Vector, dir: Vector, reach: f32| {
            let options = ShapeCastOptions {
                target_distance: 0.0,
                max_time_of_impact: reach + WALK_GAP,
                stop_at_penetration: true,
                compute_impact_geometry_on_penetration: false,
            };
            queries.cast_shape(&(Pose::from_translation(from) * *at), dir, shape, options)
        };
        // Un cheveu plus haut que la marche, pour ne pas s'y accrocher.
        let lift = WALK_STEP + 0.002;
        let lift = match cast(Vector::ZERO, Vector::Y, lift) {
            Some((_, hit)) => (hit.time_of_impact - WALK_GAP).clamp(0.0, lift),
            None => lift,
        };
        let up = Vector::Y * lift;
        let over = Pose::from_translation(up) * *at;
        let mut over = self
            .controller
            .move_shape(DT, queries, shape, &over, flat, |_| {})
            .translation;
        if self.side && flat.z == 0.0 {
            if over.z.abs() > LANE_SLIP {
                return None;
            }
            over.z = 0.0;
        }
        if ahead(over) < ahead(walked) + 0.1 * whole {
            return None;
        }
        let (ground, hit) = cast(up + over, Vector::NEG_Y, lift + over.y.max(0.0))?;
        // Il ne monte ni sur ce qui se fait pousser, ni sur ce qui est trop raide.
        let role = self.roles[self.world.colliders[ground].user_data as usize];
        if role == Role::Mobile || hit.normal1.y < STEEPEST {
            return None;
        }
        let to = up + over - Vector::Y * (hit.time_of_impact - WALK_GAP);
        (to.y > 0.0).then_some(to)
    }

    /// Est-ce une plateforme : un objet qu'une règle fait avancer, au dessus plat ?
    fn carries(&self, ground: ColliderHandle) -> bool {
        self.world.colliders.get(ground).is_some_and(|c| {
            self.roles[c.user_data as usize] == Role::Moving
                && !self.uneven[c.user_data as usize]
                && c.shape().shape_type() != ShapeType::Ball
        })
    }

    /// De combien le sol `ground` porte celui qui est posé dessus en `at` (14p-3) : il avance avec
    /// lui, tant que rien d'autre ne l'arrête.
    fn ride(
        &self,
        rider: RigidBodyHandle,
        shape: &dyn Shape,
        at: Pose,
        ground: ColliderHandle,
        rides: &[I64Vec3],
    ) -> Vector {
        let collider = &self.world.colliders[ground];
        let g = collider.user_data as usize;
        let ride = rides[g].as_dvec3() / FINE_PER_M;
        let mut ride = Vector::new(ride.x as f32, ride.y as f32, ride.z as f32);
        if self.side {
            ride.z = 0.0;
        }
        // Une plateforme qui monte l'a rattrapé en l'air : ses pieds y sont un peu entrés.
        if self.carries(ground) {
            let top = collider.compute_aabb().maxs.y + WALK_GAP;
            let feet = shape.compute_aabb(&at).mins.y;
            let lift = top - feet;
            // Au millimètre : en dessous, c'est l'arrondi des calculs.
            if lift > 0.001 && lift <= RIDE_LIFT {
                ride.y += lift;
            }
        }
        let far = ride.length();
        if far == 0.0 {
            return Vector::ZERO;
        }
        let roles = &self.roles;
        let solid = |_: ColliderHandle, c: &Collider| roles[c.user_data as usize] != Role::Walker;
        let filter = QueryFilter::default()
            .exclude_sensors()
            .exclude_rigid_body(rider)
            .exclude_collider(ground)
            .predicate(&solid);
        let options = ShapeCastOptions {
            target_distance: 0.0,
            max_time_of_impact: far + WALK_GAP,
            stop_at_penetration: false,
            compute_impact_geometry_on_penetration: false,
        };
        let dir = ride / far;
        let queries = self.world.query_pipeline_with_filter(filter);
        match queries.cast_shape(&at, dir, shape, options) {
            Some((_, hit)) if hit.time_of_impact - WALK_GAP <= far => {
                dir * (hit.time_of_impact - WALK_GAP).max(0.0)
            }
            _ => ride,
        }
    }

    /// La hauteur de ce qui porterait un pied sous ce point (14q-4), en mètres. `None` : rien, ou le point est
    /// déjà dans quelque chose.
    pub(crate) fn floor_under(&self, from: Vec3, reach: f32) -> Option<f32> {
        let roles = &self.roles;
        let solid = |_: ColliderHandle, c: &Collider| roles[c.user_data as usize] != Role::Walker;
        let filter = QueryFilter::default().exclude_sensors().predicate(&solid);
        let ray = Ray::new(Vector::from_array(from.to_array()), Vector::NEG_Y);
        let (_, far) = self
            .world
            .query_pipeline_with_filter(filter)
            .cast_ray(&ray, reach, true)?;
        (far > 0.0).then_some(from.y - far)
    }

    /// Un corps qui ne tombe pas (le héros, une plateforme) sera à cette place à la fin du pas.
    pub(crate) fn drive(&mut self, i: usize, body: &Body) {
        let (handle, _) = self.handles[i];
        self.world.bodies[handle].set_next_kinematic_position(pose_for(self.roles[i], body));
    }

    /// Un corps est remis à cette place tout de suite, sans vitesse (« revenir », « recommencer »).
    pub(crate) fn place(&mut self, i: usize, body: &Body) {
        let (handle, _) = self.handles[i];
        let rb = &mut self.world.bodies[handle];
        rb.set_position(pose_for(self.roles[i], body), true);
        if self.roles[i] == Role::Mobile {
            rb.set_linvel(Vector::ZERO, true);
            rb.set_angvel(Vector::ZERO, true);
        }
    }

    /// Un corps sort de la réserve (14p-2) à cette place.
    pub(crate) fn arrive(&mut self, i: usize, body: &Body) {
        self.place(i, body);
        self.ground[i] = None;
        self.show(i, true);
    }

    /// Un objet mobile est lancé à cette vitesse (mm/s, sur chaque axe).
    ///
    /// Sans vitesse verticale demandée, l'objet garde la sienne : il continue de tomber (ou de
    /// monter, s'il vient de sauter) pendant qu'il avance.
    pub(crate) fn launch(&mut self, i: usize, velocity: DVec3) {
        let (handle, _) = self.handles[i];
        let rb = &mut self.world.bodies[handle];
        let v = velocity / 1000.0;
        let up = if velocity.y == 0.0 {
            rb.linvel().y
        } else {
            v.y as f32
        };
        let away = if self.side { 0.0 } else { v.z as f32 };
        rb.set_linvel(Vector::new(v.x as f32, up, away), true);
    }

    /// Un objet mobile tourne sur lui-même à cette vitesse (degrés par seconde).
    pub(crate) fn twirl(&mut self, i: usize, degrees: i32) {
        let (handle, _) = self.handles[i];
        let w = f64::from(degrees) * (std::f64::consts::PI / 180.0);
        self.world.bodies[handle].set_angvel(Vector::new(0.0, w as f32, 0.0), true);
    }

    /// Un objet mobile saute : sa vitesse vers le haut devient celle qui le monte à `height` mm.
    pub(crate) fn hop(&mut self, i: usize, height: i32) {
        // v² = 2 g h, plus g·dt/2n : Rapier coupe chaque pas en n morceaux.
        let g = -f64::from(self.world.gravity.y);
        let n = self.world.integration_parameters.num_solver_iterations as f64;
        let up = (2.0 * g * f64::from(height) / 1000.0).sqrt() + g * f64::from(DT) / (2.0 * n);
        let (handle, _) = self.handles[i];
        let rb = &mut self.world.bodies[handle];
        let v = rb.linvel();
        rb.set_linvel(Vector::new(v.x, up as f32, v.z), true);
    }

    /// Un objet caché ne touche plus rien et ne bloque plus rien ; montré, il revient.
    pub(crate) fn show(&mut self, i: usize, visible: bool) {
        let (handle, _) = self.handles[i];
        let rb = &mut self.world.bodies[handle];
        if rb.is_enabled() != visible {
            rb.set_enabled(visible);
        }
    }

    /// Avance le monde d'un pas.
    pub(crate) fn step(&mut self) {
        self.world.step();
    }

    /// Relit la place des objets mobiles après le pas. Renvoie `true` si l'un d'eux a bougé.
    /// Un objet qui sort de la zone permise (500 m) s'arrête là.
    pub(crate) fn read(&mut self, bodies: &mut [Body]) -> bool {
        let mut moved = false;
        for (i, body) in bodies.iter_mut().enumerate() {
            if self.roles[i] != Role::Mobile {
                continue;
            }
            let (handle, _) = self.handles[i];
            let rb = &self.world.bodies[handle];
            if !rb.is_enabled() {
                continue;
            }
            let pose = rb.position();
            let rotation = pose.rotation;
            let bottom = pose.translation - rotation * Vector::new(0.0, half_height(body), 0.0);
            let fine = (DVec3::new(
                f64::from(bottom.x),
                f64::from(bottom.y),
                f64::from(bottom.z),
            ) * FINE_PER_M)
                .round();
            let position = if fine.is_finite() {
                fine.as_i64vec3()
            } else {
                body.position
            };
            let tilt = Some(tilt_of(rotation));
            if position != body.position || tilt != body.tilt {
                moved = true;
                body.position = position.clamp(I64Vec3::splat(-LIMIT), I64Vec3::splat(LIMIT));
                body.tilt = tilt;
            }
            if position.abs().max_element() > LIMIT {
                self.world.bodies[handle].set_enabled(false);
            }
        }
        moved
    }

    /// Les paires de corps qui se touchent après le pas (la plus petite d'abord), parmi ceux
    /// qui comptent (`watched`) et sont visibles.
    pub(crate) fn touching(&self, keep: impl Fn(usize) -> bool) -> BTreeSet<(usize, usize)> {
        let index = |c: ColliderHandle| self.world.colliders.get(c).map(|c| c.user_data as usize);
        let mut now = BTreeSet::new();
        let mut add = |a: ColliderHandle, b: ColliderHandle| {
            if let (Some(i), Some(j)) = (index(a), index(b))
                && i != j
                && keep(i)
                && keep(j)
            {
                now.insert((i.min(j), i.max(j)));
            }
        };
        for pair in self.world.narrow_phase.contact_pairs() {
            if pair.has_any_active_contact() {
                add(pair.collider1, pair.collider2);
            }
        }
        for (a, b, touching) in self.world.narrow_phase.intersection_pairs() {
            if touching {
                add(a, b);
            }
        }
        now
    }
}

/// La rotation (pour l'affichage) d'une orientation gardée en entiers.
pub(crate) fn tilt_quat(t: [i32; 4]) -> Quat {
    let [x, y, z, w] = t.map(|v| (f64::from(v) / TILT_ONE) as f32);
    Quat::from_xyzw(x, y, z, w).normalize()
}
