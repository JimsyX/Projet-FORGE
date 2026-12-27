use std::sync::Arc;

use bevy_ecs::prelude::*;
use engine_core::camera::{Camera, Orbit};
use engine_core::frame::{
    DrawItem, Environment, FaceData, FrameData, MAX_POINT_LIGHTS, PointLightData, Quad, QuadKind,
};
use engine_core::rig::BoneRows;
use engine_core::step::FIXED_DT;
use glam::{Quat, Vec2, Vec3};

use crate::components::{
    Bones, Expression, Light, Material, Shape, Spin, Sprite, SpriteShape, Text, Transform, simplify,
};

/// Garde-fou : au-delà, la scène refuse de nouveaux objets (mémoire d'un téléphone).
pub const MAX_ENTITIES: usize = 50_000;

/// Identifiant d'un objet de la scène, stable tant que l'objet existe.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct EntityId(u64);

impl EntityId {
    pub fn to_bits(self) -> u64 {
        self.0
    }
}

/// Ce qu'on donne pour créer un objet : une position et les composants voulus.
#[derive(Debug, Clone, Default)]
pub struct EntityDesc {
    pub transform: Transform,
    pub spin: Option<Spin>,
    pub shape: Option<Shape>,
    /// Aspect de la forme ; matériau blanc mat par défaut.
    pub material: Option<Material>,
    /// La forme est une peau qui se plie : ses os.
    pub bones: Option<Bones>,
    /// Son visage exprime quelque chose.
    pub face: Option<FaceData>,
    pub light: Option<Light>,
    pub sprite: Option<Sprite>,
    pub text: Option<Text>,
}

impl EntityDesc {
    /// Une forme 3D.
    pub fn shape(shape: Shape, transform: Transform, material: Material) -> Self {
        Self {
            transform,
            shape: Some(shape),
            material: Some(material),
            ..Self::default()
        }
    }

    /// Une lumière ponctuelle à `position`.
    pub fn light(position: Vec3, light: Light) -> Self {
        Self {
            transform: Transform::at(position),
            light: Some(light),
            ..Self::default()
        }
    }

    /// Un sprite 2D centré en `center`.
    pub fn sprite(center: Vec2, sprite: Sprite) -> Self {
        Self {
            transform: Transform::at(center.extend(0.0)),
            sprite: Some(sprite),
            ..Self::default()
        }
    }

    /// Du texte 2D dont le coin en haut à gauche est `top_left`.
    pub fn text(top_left: Vec2, text: Text) -> Self {
        Self {
            transform: Transform::at(top_left.extend(0.0)),
            text: Some(text),
            ..Self::default()
        }
    }

    pub fn spinning(mut self, spin: Spin) -> Self {
        self.spin = Some(spin);
        self
    }
}

/// La forme la plus large que [`Scene::keep_width`] garde (un écran de cinéma fait 2,4).
pub const MAX_KEPT_ASPECT: f32 = 4.0;

/// Le point le plus lointain que la caméra peut viser, sur chaque axe (en mètres).
pub const MAX_AIM: f32 = 1_000.0;

/// La caméra de la scène : fixe, ou en orbite autour d'un point (doigt, souris).
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum SceneCamera {
    Fixed(Camera),
    Orbit(Orbit),
}

impl SceneCamera {
    pub fn camera(&self) -> Camera {
        match self {
            SceneCamera::Fixed(c) => *c,
            SceneCamera::Orbit(o) => o.camera(),
        }
    }
}

/// Marque les objets de la scène. Dans bevy_ecs, les ressources sont aussi des entités : seules
/// celles qui portent cette marque sont des objets du jeu.
#[derive(Component, Debug, Clone, Copy)]
struct Object;

/// Marque les objets entourés d'un contour (l'objet choisi dans l'éditeur).
#[derive(Component, Debug, Clone, Copy)]
struct Outlined;

/// Le temps du pas en cours, lu par les systèmes.
#[derive(Resource, Debug, Clone, Copy)]
struct StepTime {
    dt: f32,
}

/// Fait tourner les objets qui ont un [`Spin`].
fn spin(time: Res<StepTime>, mut query: Query<(&mut Transform, &Spin)>) {
    let dt = time.dt;
    for (mut transform, spin) in &mut query {
        let turn = Quat::from_axis_angle(spin.axis, spin.speed * dt);
        transform.rotation = (turn * transform.rotation).normalize();
    }
}

/// Une scène : le monde de l'ECS, les systèmes du pas fixe, la caméra et l'éclairage d'ensemble.
pub struct Scene {
    world: World,
    fixed_update: Schedule,
    count: usize,
    elapsed: f64,
    steps: u64,
    camera: SceneCamera,
    environment: Environment,
    overlay_area: Vec2,
    /// La couche 2D, avant d'être rangée par calques (mémoire réutilisée d'une image à l'autre).
    quads: Vec<Quad>,
    /// Les os de chaque personnage, et où ils commencent dans l'image.
    bones: Vec<(Arc<[BoneRows]>, u32)>,
    /// Les visages qui expriment quelque chose, un par personnage.
    faces: Vec<FaceData>,
}

impl Default for Scene {
    fn default() -> Self {
        Self::new()
    }
}

impl Scene {
    pub fn new() -> Self {
        let mut world = World::new();
        world.insert_resource(StepTime { dt: FIXED_DT });
        let mut fixed_update = Schedule::default();
        // Un seul fil d'exécution : identique sur le web, l'ordinateur et Android.
        fixed_update.set_executor(bevy_ecs::schedule::SingleThreadedExecutor::new());
        fixed_update.add_systems(spin);
        Self {
            world,
            fixed_update,
            count: 0,
            elapsed: 0.0,
            steps: 0,
            camera: SceneCamera::Fixed(engine_core::demo::camera()),
            environment: Environment::default(),
            overlay_area: engine_core::frame::DEFAULT_OVERLAY_AREA,
            quads: Vec::new(),
            bones: Vec::new(),
            faces: Vec::new(),
        }
    }

    /// Crée un objet. Renvoie `None` si la scène est pleine ([`MAX_ENTITIES`]).
    pub fn spawn(&mut self, desc: EntityDesc) -> Option<EntityId> {
        if self.len() >= MAX_ENTITIES {
            return None;
        }
        let mut entity = self.world.spawn((Object, desc.transform));
        if let Some(spin) = desc.spin {
            entity.insert(spin);
        }
        if let Some(shape) = desc.shape {
            entity.insert((shape, desc.material.unwrap_or_default()));
        } else if let Some(material) = desc.material {
            entity.insert(material);
        }
        if let Some(bones) = desc.bones {
            entity.insert(bones);
        }
        if let Some(face) = desc.face {
            entity.insert(Expression(face));
        }
        if let Some(light) = desc.light {
            entity.insert(light);
        }
        if let Some(sprite) = desc.sprite {
            entity.insert(sprite);
        }
        if let Some(text) = desc.text {
            entity.insert(text);
        }
        let id = EntityId(entity.id().to_bits());
        self.count += 1;
        Some(id)
    }

    fn entity(&self, id: EntityId) -> Option<Entity> {
        let entity = Entity::try_from_bits(id.0)?;
        self.world.get::<Object>(entity).is_some().then_some(entity)
    }

    /// Retire un objet. Renvoie `false` s'il n'existait pas (ou plus).
    pub fn despawn(&mut self, id: EntityId) -> bool {
        match self.entity(id) {
            Some(entity) if self.world.despawn(entity) => {
                self.count -= 1;
                true
            }
            _ => false,
        }
    }

    pub fn contains(&self, id: EntityId) -> bool {
        self.entity(id).is_some()
    }

    /// Nombre d'objets dans la scène.
    pub fn len(&self) -> usize {
        self.count
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Retire tous les objets (la caméra et l'éclairage d'ensemble restent).
    pub fn clear(&mut self) {
        let mut query = self.world.query_filtered::<Entity, With<Object>>();
        let all: Vec<Entity> = query.iter(&self.world).collect();
        for entity in all {
            self.world.despawn(entity);
        }
        self.count = 0;
    }

    pub fn transform(&self, id: EntityId) -> Option<Transform> {
        self.world.get::<Transform>(self.entity(id)?).copied()
    }

    pub fn set_transform(&mut self, id: EntityId, transform: Transform) -> bool {
        let Some(entity) = self.entity(id) else {
            return false;
        };
        match self.world.get_mut::<Transform>(entity) {
            Some(mut t) => {
                *t = transform;
                true
            }
            None => false,
        }
    }

    /// Donne à une peau ses os du moment. Renvoie `false` si l'objet n'existe pas.
    pub fn set_bones(&mut self, id: EntityId, bones: Bones) -> bool {
        let Some(entity) = self.entity(id) else {
            return false;
        };
        self.world.entity_mut(entity).insert(bones);
        true
    }

    /// Change ce qu'exprime un visage ; `None` : il est au repos. Renvoie `false` si l'objet n'existe pas.
    pub fn set_face(&mut self, id: EntityId, face: Option<FaceData>) -> bool {
        let Some(entity) = self.entity(id) else {
            return false;
        };
        let mut e = self.world.entity_mut(entity);
        match face {
            Some(face) => {
                e.insert(Expression(face));
            }
            // Un personnage au repos ne change rien : la plupart n'ont pas de visage.
            None if e.contains::<Expression>() => {
                e.remove::<Expression>();
            }
            None => {}
        }
        true
    }

    /// Entoure (ou non) un objet d'un contour. Renvoie `false` si l'objet n'existe pas.
    pub fn set_outlined(&mut self, id: EntityId, on: bool) -> bool {
        let Some(entity) = self.entity(id) else {
            return false;
        };
        let mut e = self.world.entity_mut(entity);
        if on {
            e.insert(Outlined);
        } else {
            e.remove::<Outlined>();
        }
        true
    }

    pub fn camera(&self) -> SceneCamera {
        self.camera
    }

    pub fn set_camera(&mut self, camera: SceneCamera) {
        self.camera = camera;
    }

    /// Tourne la caméra si elle est en orbite (sinon, rien). Angles en radians.
    pub fn orbit(&mut self, d_yaw: f32, d_pitch: f32) -> bool {
        match &mut self.camera {
            SceneCamera::Orbit(o) => {
                o.rotate(d_yaw, d_pitch);
                true
            }
            SceneCamera::Fixed(_) => false,
        }
    }

    /// Rapproche (`factor` < 1) ou éloigne la caméra en orbite.
    pub fn zoom(&mut self, factor: f32) -> bool {
        match &mut self.camera {
            SceneCamera::Orbit(o) => {
                o.zoom(factor);
                true
            }
            SceneCamera::Fixed(_) => false,
        }
    }

    /// La caméra en orbite regarde ce point (en mètres), sans changer son angle ni sa distance. Renvoie
    /// `false` pour une caméra fixe ou un point impossible.
    pub fn aim(&mut self, point: Vec3) -> bool {
        match &mut self.camera {
            SceneCamera::Orbit(o) if point.is_finite() && point.abs().max_element() <= MAX_AIM => {
                o.target = point;
                true
            }
            _ => false,
        }
    }

    /// Garde visible, sur un écran plus étroit, toute la largeur que montre un écran de forme `aspect`
    /// (largeur / hauteur ; 0 : rien à garder). Renvoie `false` pour une caméra fixe ou une valeur
    /// impossible.
    pub fn keep_width(&mut self, aspect: f32) -> bool {
        match &mut self.camera {
            SceneCamera::Orbit(o) if (0.0..=MAX_KEPT_ASPECT).contains(&aspect) => {
                o.keep_aspect = aspect;
                true
            }
            _ => false,
        }
    }

    pub fn environment(&self) -> Environment {
        self.environment
    }

    pub fn set_environment(&mut self, environment: Environment) {
        self.environment = environment;
    }

    /// Zone de la couche 2D toujours visible (largeur, hauteur en unités), centrée sur l'origine.
    pub fn set_overlay_area(&mut self, area: Vec2) {
        if area.is_finite() && area.cmpgt(Vec2::ZERO).all() {
            self.overlay_area = area;
        }
    }

    /// Exécute un pas de jeu de durée [`FIXED_DT`].
    pub fn fixed_update(&mut self) {
        self.world.resource_mut::<StepTime>().dt = FIXED_DT;
        self.fixed_update.run(&mut self.world);
        self.steps += 1;
        self.elapsed += f64::from(FIXED_DT);
    }

    /// Temps de jeu écoulé (somme des pas), en secondes.
    pub fn elapsed(&self) -> f64 {
        self.elapsed
    }

    /// Nombre de pas exécutés.
    pub fn steps(&self) -> u64 {
        self.steps
    }

    /// Remplit `out` avec tout ce qu'il faut dessiner (le contenu précédent est remplacé ; la
    /// mémoire déjà réservée est réutilisée d'une image à l'autre). Renvoie vrai si quelque chose a
    /// changé par rapport à ce que `out` contenait, **le temps mis à part** : sinon, inutile de
    /// redessiner (14m), sauf pour les matières qui bougent toutes seules.
    pub fn frame(&mut self, out: &mut FrameData) -> bool {
        let camera = self.camera.camera();
        let mut changed = (out.camera, out.environment, out.overlay_area)
            != (camera, self.environment, self.overlay_area);
        out.camera = camera;
        out.time = self.elapsed;
        out.environment = self.environment;
        out.overlay_area = self.overlay_area;

        // Les os de l'image, une seule fois par personnage : ses morceaux se suivent.
        self.bones.clear();
        let mut skinned = self.world.query::<&Bones>();
        for bones in skinned.iter(&self.world) {
            if (self.bones.last()).is_none_or(|(b, _)| !Arc::ptr_eq(b, &bones.0)) {
                let next = self.bones.last().map_or(0, |(b, at)| at + b.len() as u32);
                self.bones.push((bones.0.clone(), next));
            }
        }
        let all = &self.bones;
        let rows = all.iter().flat_map(|(b, _)| b.iter().copied());
        changed |= refill(&mut out.bones, rows);

        // Les visages, de même.
        self.faces.clear();
        let mut faces = self.world.query::<&Expression>();
        for Expression(face) in faces.iter(&self.world) {
            if !self.faces.iter().any(|f| f.who == face.who) {
                self.faces.push(face.clone());
            }
        }
        if self.faces != out.faces {
            out.faces.clone_from(&self.faces);
            changed = true;
        }
        let faces = &self.faces;

        type Drawn<'a> = (
            &'a Transform,
            &'a Shape,
            &'a Material,
            Option<&'a Bones>,
            Option<&'a Expression>,
        );
        let mut last = 0;
        let mut item = |(t, shape, material, bones, face): Drawn| DrawItem {
            model: t.matrix(),
            mesh: shape.mesh(),
            material: material.0,
            bones: bones.and_then(|bones| {
                let same = |&i: &usize| (all.get(i)).is_some_and(|(b, _)| Arc::ptr_eq(b, &bones.0));
                last = Some(last)
                    .filter(same)
                    .or_else(|| (0..all.len()).find(same))?;
                Some(all[last].1)
            }),
            face: face.and_then(|Expression(f)| {
                let at = faces.iter().position(|other| other.who == f.who)?;
                Some(at as u32)
            }),
        };
        let mut shapes = self.world.query::<Drawn>();
        changed |= refill(&mut out.items, shapes.iter(&self.world).map(&mut item));

        let mut outlined = self.world.query_filtered::<Drawn, With<Outlined>>();
        changed |= refill(&mut out.outlined, outlined.iter(&self.world).map(&mut item));

        let mut lights = self.world.query::<(&Transform, &Light)>();
        changed |= refill(
            &mut out.lights,
            lights
                .iter(&self.world)
                .take(MAX_POINT_LIGHTS)
                .map(|(t, l)| PointLightData {
                    position: t.translation,
                    color: l.color * l.intensity,
                    range: l.range,
                }),
        );

        self.quads.clear();
        let mut sprites = self.world.query::<(&Transform, &Sprite)>();
        for (t, s) in sprites.iter(&self.world) {
            self.quads.push(Quad {
                center: t.translation.truncate(),
                size: s.size * t.scale.truncate(),
                rotation: t.angle_2d(),
                color: s.color,
                kind: match s.shape {
                    SpriteShape::Rect => QuadKind::Rect,
                    SpriteShape::Ellipse => QuadKind::Ellipse,
                },
                layer: s.layer,
            });
        }
        let mut texts = self.world.query::<(&Transform, &Text)>();
        for (t, text) in texts.iter(&self.world) {
            layout_text(t.translation.truncate(), text, &mut self.quads);
        }
        // Du calque le plus bas au plus haut ; à calque égal, l'ordre de création.
        self.quads.sort_by_key(|q| q.layer);
        changed | refill(&mut out.quads, self.quads.iter().copied())
    }
}

/// Remplace le contenu de `out`, élément par élément. Renvoie vrai s'il a changé.
fn refill<T: PartialEq>(out: &mut Vec<T>, items: impl Iterator<Item = T>) -> bool {
    let (mut n, mut changed) = (0, false);
    for item in items {
        match out.get_mut(n) {
            Some(old) if *old == item => {}
            Some(old) => {
                *old = item;
                changed = true;
            }
            None => {
                out.push(item);
                changed = true;
            }
        }
        n += 1;
    }
    changed |= n < out.len();
    out.truncate(n);
    changed
}

/// Hauteur d'une ligne de texte, en tailles de lettre (un peu d'air entre les lignes).
pub const LINE_HEIGHT: f32 = 1.25;

/// Place les lettres d'un texte (police à chasse fixe) : une lettre par carré de `size` de côté,
/// de gauche à droite, ligne par ligne à partir du coin
/// haut gauche ; l'espace avance sans rien dessiner.
fn layout_text(top_left: Vec2, text: &Text, out: &mut Vec<Quad>) {
    let size = if text.size.is_finite() && text.size > 0.0 {
        text.size
    } else {
        return;
    };
    for (row, line) in text.content.lines().enumerate() {
        let mut col = 0usize;
        let mut put = |c: char, col: &mut usize| {
            if c != ' ' {
                out.push(Quad {
                    center: top_left
                        + Vec2::new(
                            (*col as f32 + 0.5) * size,
                            -(row as f32 * LINE_HEIGHT + 0.5) * size,
                        ),
                    size: Vec2::splat(size),
                    rotation: 0.0,
                    color: text.color,
                    kind: QuadKind::Glyph(c),
                    layer: text.layer,
                });
            }
            *col += 1;
        };
        for c in line.chars() {
            match simplify(c) {
                "" => put(c, &mut col),
                s => s.chars().for_each(|c| put(c, &mut col)),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use glam::Vec4;
    use std::f32::consts::PI;

    fn cube(at: Vec3) -> EntityDesc {
        EntityDesc::shape(Shape::Cube, Transform::at(at), Material::default())
    }

    #[test]
    fn a_still_scene_says_nothing_changed() {
        let mut scene = Scene::new();
        let mut out = FrameData::default();
        crate::demo::load(&mut scene, crate::demo::Demo::Flat);
        assert!(scene.frame(&mut out));
        let mut still = Scene::new();
        still.spawn(cube(Vec3::ZERO));
        let id = still.spawn(cube(Vec3::X)).unwrap();
        let words = |layer, content: &str| Text {
            content: content.into(),
            layer,
            size: 0.5,
            color: Vec4::ONE,
        };
        // Créés dans l'ordre inverse de leurs calques : ils sont rangés à chaque image.
        for (layer, content) in [(4, "devant"), (1, "derrière")] {
            still.spawn(EntityDesc {
                text: Some(words(layer, content)),
                ..Default::default()
            });
        }
        assert!(still.frame(&mut out));
        for _ in 0..3 {
            still.fixed_update();
            assert!(
                !still.frame(&mut out),
                "le temps seul ne change pas l'image"
            );
        }
        assert!(out.time > 0.0);
        // Un objet de moins, puis un de plus, une caméra ou une lumière : l'image change.
        assert!(still.despawn(id));
        assert!(still.frame(&mut out) && !still.frame(&mut out));
        assert_eq!(out.items.len(), 1);
        still.spawn(cube(Vec3::Z));
        assert!(still.frame(&mut out) && !still.frame(&mut out));
        still.set_camera(SceneCamera::Fixed(engine_core::camera::Camera::flat(3.0)));
        assert!(still.frame(&mut out) && !still.frame(&mut out));
    }

    #[test]
    fn a_turning_object_changes_every_image() {
        let mut scene = Scene::new();
        crate::demo::fill(&mut scene, 1);
        let mut out = FrameData::default();
        scene.frame(&mut out);
        for _ in 0..5 {
            scene.fixed_update();
            assert!(scene.frame(&mut out));
        }
    }

    fn frame(scene: &mut Scene) -> FrameData {
        let mut out = FrameData::default();
        scene.frame(&mut out);
        out
    }

    #[test]
    fn spawn_despawn_and_ids() {
        let mut scene = Scene::new();
        assert!(scene.is_empty());
        let a = scene.spawn(cube(Vec3::X)).unwrap();
        let b = scene.spawn(cube(Vec3::Y)).unwrap();
        assert_ne!(a, b);
        assert_eq!(scene.len(), 2);
        assert_eq!(scene.transform(a).unwrap().translation, Vec3::X);
        assert!(scene.despawn(a));
        assert!(!scene.despawn(a), "un objet ne disparaît qu'une fois");
        assert!(!scene.contains(a));
        assert_eq!(scene.transform(a), None);
        assert!(scene.contains(b));
        assert_eq!(scene.len(), 1);
        // Un identifiant fabriqué ne désigne rien.
        assert!(!scene.contains(EntityId(u64::MAX)));
        scene.clear();
        assert!(scene.is_empty());
    }

    #[test]
    fn set_transform_changes_only_that_object() {
        let mut scene = Scene::new();
        let a = scene.spawn(cube(Vec3::ZERO)).unwrap();
        let b = scene.spawn(cube(Vec3::ZERO)).unwrap();
        assert!(scene.set_transform(a, Transform::at(Vec3::Z).with_scale(2.0)));
        assert_eq!(scene.transform(a).unwrap().scale, Vec3::splat(2.0));
        assert_eq!(scene.transform(b).unwrap(), Transform::default());
        scene.despawn(a);
        assert!(!scene.set_transform(a, Transform::default()));
    }

    #[test]
    fn spin_turns_by_speed_times_time() {
        let mut scene = Scene::new();
        let id = scene
            .spawn(cube(Vec3::ZERO).spinning(Spin::new(Vec3::Y, PI)))
            .unwrap();
        let still = scene.spawn(cube(Vec3::ZERO)).unwrap();
        for _ in 0..60 {
            scene.fixed_update();
        }
        // π rad/s pendant une seconde : un demi-tour.
        let r = scene.transform(id).unwrap().rotation;
        let expected = Quat::from_rotation_y(PI);
        assert!(r.dot(expected).abs() > 0.9999, "{r:?}");
        assert_eq!(scene.transform(still).unwrap().rotation, Quat::IDENTITY);
        assert_eq!(scene.steps(), 60);
        assert!((scene.elapsed() - 1.0).abs() < 1e-4);
    }

    #[test]
    fn the_same_steps_give_the_same_scene() {
        let run = || {
            let mut scene = Scene::new();
            crate::demo::fill(&mut scene, 500);
            for _ in 0..120 {
                scene.fixed_update();
            }
            frame(&mut scene)
        };
        assert_eq!(run(), run());
    }

    #[test]
    fn only_shapes_are_drawn_with_a_default_material() {
        let mut scene = Scene::new();
        scene.spawn(EntityDesc {
            shape: Some(Shape::Sphere),
            ..Default::default()
        });
        scene.spawn(EntityDesc::default());
        let f = frame(&mut scene);
        assert_eq!(f.items.len(), 1);
        assert_eq!(f.items[0].material.color, Vec3::ONE);
        assert_eq!(f.items[0].mesh, engine_core::frame::MeshKind::Sphere);
    }

    #[test]
    fn lights_are_limited_and_scaled_by_intensity() {
        let mut scene = Scene::new();
        for i in 0..6 {
            scene.spawn(EntityDesc::light(
                Vec3::X * i as f32,
                Light::point(Vec3::new(1.0, 0.5, 0.0), 2.0, 5.0),
            ));
        }
        let f = frame(&mut scene);
        assert_eq!(f.lights.len(), MAX_POINT_LIGHTS);
        assert_eq!(f.lights[0].color, Vec3::new(2.0, 1.0, 0.0));
        assert_eq!(f.lights[0].range, 5.0);
        assert_eq!(scene.len(), 6, "les lumières sont des objets de la scène");
    }

    #[test]
    fn sprites_and_text_are_sorted_by_layer() {
        let mut scene = Scene::new();
        let sprite = |layer| Sprite {
            size: Vec2::new(2.0, 1.0),
            color: Vec4::ONE,
            shape: SpriteShape::Ellipse,
            layer,
        };
        scene.spawn(EntityDesc::sprite(Vec2::ZERO, sprite(5)));
        scene.spawn(EntityDesc::text(
            Vec2::new(-1.0, 1.0),
            Text {
                content: "Été œ\nA".into(),
                size: 0.5,
                color: Vec4::ONE,
                layer: 3,
            },
        ));
        scene.spawn(EntityDesc::sprite(Vec2::ONE, sprite(-1)));
        let f = frame(&mut scene);
        let layers: Vec<i32> = f.quads.iter().map(|q| q.layer).collect();
        assert!(layers.windows(2).all(|w| w[0] <= w[1]), "{layers:?}");
        let glyphs: Vec<(char, Vec2)> = f
            .quads
            .iter()
            .filter_map(|q| match q.kind {
                QuadKind::Glyph(c) => Some((c, q.center)),
                _ => None,
            })
            .collect();
        // « Été œ » : É t é (espace) o e ; puis « A » à la ligne.
        let letters: String = glyphs.iter().map(|g| g.0).collect();
        assert_eq!(letters, "ÉtéoeA");
        assert_eq!(glyphs[0].1, Vec2::new(-0.75, 0.75));
        assert_eq!(
            glyphs[3].1,
            Vec2::new(-1.0 + 4.5 * 0.5, 0.75),
            "l'espace compte"
        );
        assert_eq!(glyphs[5].1, Vec2::new(-0.75, 0.125), "deuxième ligne");
    }

    #[test]
    fn sprites_follow_scale_and_rotation() {
        let mut scene = Scene::new();
        let mut desc = EntityDesc::sprite(
            Vec2::new(1.0, 2.0),
            Sprite {
                size: Vec2::new(2.0, 1.0),
                color: Vec4::ONE,
                shape: SpriteShape::Rect,
                layer: 0,
            },
        );
        desc.transform = desc
            .transform
            .with_size(Vec3::new(2.0, 3.0, 1.0))
            .with_rotation(Quat::from_rotation_z(0.5));
        scene.spawn(desc);
        let q = frame(&mut scene).quads[0];
        assert_eq!(q.size, Vec2::new(4.0, 3.0));
        assert!((q.rotation - 0.5).abs() < 1e-5);
        assert_eq!(q.center, Vec2::new(1.0, 2.0));
    }

    #[test]
    fn the_orbit_camera_turns_only_when_asked() {
        let mut scene = Scene::new();
        assert!(!scene.orbit(0.5, 0.0), "caméra fixe : rien ne bouge");
        let start = Orbit::looking_at(Vec3::new(0.0, 1.0, 4.0), Vec3::ZERO, 45.0);
        scene.set_camera(SceneCamera::Orbit(start));
        assert!(scene.orbit(0.5, 0.1));
        assert!(scene.zoom(0.5));
        let SceneCamera::Orbit(o) = scene.camera() else {
            panic!("orbite attendue");
        };
        assert!((o.yaw - start.yaw - 0.5).abs() < 1e-5);
        assert!(o.distance < start.distance);
        assert_eq!(frame(&mut scene).camera, o.camera());
    }

    #[test]
    fn the_orbit_camera_can_look_somewhere_else() {
        let mut scene = Scene::new();
        assert!(
            !scene.aim(Vec3::ONE),
            "caméra fixe : elle ne vise rien d'autre"
        );
        let start = Orbit::looking_at(Vec3::new(0.0, 1.0, 4.0), Vec3::ZERO, 45.0);
        scene.set_camera(SceneCamera::Orbit(start));
        for wrong in [f32::NAN, f32::INFINITY, MAX_AIM + 1.0] {
            assert!(!scene.aim(Vec3::new(0.0, wrong, 0.0)), "{wrong}");
        }
        assert_eq!(scene.camera(), SceneCamera::Orbit(start));
        let point = Vec3::new(1.0, 2.5, -3.0);
        assert!(scene.aim(point));
        let expected = Orbit {
            target: point,
            ..start
        };
        assert_eq!(scene.camera(), SceneCamera::Orbit(expected));
    }

    #[test]
    fn a_kept_width_only_opens_the_image_of_narrower_screens() {
        let mut scene = Scene::new();
        assert!(!scene.keep_width(1.5), "caméra fixe : rien à garder");
        let start = Orbit::looking_at(Vec3::new(0.0, 1.0, 4.0), Vec3::ZERO, 45.0);
        scene.set_camera(SceneCamera::Orbit(start));
        for wrong in [-1.0, MAX_KEPT_ASPECT + 0.1, f32::NAN, f32::INFINITY] {
            assert!(!scene.keep_width(wrong), "{wrong}");
        }
        assert!(scene.keep_width(1.5));
        let SceneCamera::Orbit(o) = scene.camera() else {
            panic!("orbite attendue");
        };
        assert_eq!(
            (o.keep_aspect, o.yaw, o.distance),
            (1.5, start.yaw, start.distance)
        );
        // Zéro : comme avant, rien à garder.
        assert!(scene.keep_width(0.0));
        assert_eq!(scene.camera(), SceneCamera::Orbit(start));
    }

    #[test]
    fn the_scene_has_a_limit() {
        let mut scene = Scene::new();
        for _ in 0..MAX_ENTITIES {
            scene.spawn(EntityDesc::default()).unwrap();
        }
        assert_eq!(scene.spawn(EntityDesc::default()), None);
        assert_eq!(scene.len(), MAX_ENTITIES);
    }

    #[test]
    fn invalid_values_are_made_safe() {
        let s = Spin::new(Vec3::ZERO, f32::NAN);
        assert_eq!(s.axis, Vec3::Y);
        assert_eq!(s.speed, 0.0);
        let l = Light::point(Vec3::ONE, f32::NAN, -1.0);
        assert_eq!((l.intensity, l.range), (0.0, 1.0));
        let mut scene = Scene::new();
        scene.set_overlay_area(Vec2::new(f32::NAN, 2.0));
        scene.set_overlay_area(Vec2::new(4.0, 0.0));
        assert_eq!(frame(&mut scene).overlay_area, Vec2::new(16.0, 10.0));
    }
}
