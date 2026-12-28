//! Le mode jeu (14i) vu de la page : lancer une partie avec ses règles, la manette, le bouton,
//! les objets touchés du doigt, et l'état à afficher (compteurs, texte, fin de partie).
//!
//! Les règles arrivent de la page en objets simples ; chacune est relue et vérifiée ici, même si
//! la page l'a déjà fait (ce sont des données, jamais du code).

use engine_core::face::Mood;
use engine_core::glam::{IVec3, Vec3};
use engine_scene::editor::ObjectId;
use engine_scene::play::{
    Action, Compare, Condition, CountOp, Counter, Follow, Gait, Hero, MAX_ACTIONS, MAX_CONDITIONS,
    MAX_COUNTERS, MAX_RULES, Physics, Play, PlaySetup, PlayView, Rule, RuleError, RuleProblem,
    Target, When,
};
use engine_scene::{Angle, Gesture, SceneCamera, shown_width};
use js_sys::{Array, Object as JsObject, Reflect};
use wasm_bindgen::prelude::*;

use crate::editor::parse_hex;
use crate::{Engine, fail, set};

/// Une partie en cours et ce qu'elle montre.
pub struct Playing {
    pub play: Play,
    pub view: PlayView,
    /// La caméra d'avant la partie, remise à la fin.
    pub camera: SceneCamera,
    /// La caméra reste où elle est et montre toute la scène (14p-2) ; sinon, elle suit le héros.
    pub still: bool,
    /// D'où l'on regarde (14p-3).
    pub angle: Angle,
    /// De côté, la caméra suit le héros sans sauter avec lui.
    pub follow: Follow,
}

fn bad(what: &str) -> JsError {
    fail("invalid-rules", format!("règles illisibles : {what}"))
}

fn rule_error(e: RuleError) -> JsError {
    fail(e.code(), e)
}

fn get(js: &JsValue, key: &str) -> JsValue {
    Reflect::get(js, &JsValue::from_str(key)).unwrap_or(JsValue::UNDEFINED)
}

/// Un nombre entier dans les bornes du type voulu.
fn integer<T: TryFrom<i64>>(v: &JsValue, what: &str) -> Result<T, JsError> {
    let n = v.as_f64().ok_or_else(|| bad(what))?;
    // Au-delà de 2⁵³, un nombre de la page n'est plus un entier exact.
    if n.fract() != 0.0 || n.abs() > 9_007_199_254_740_991.0 {
        return Err(bad(what));
    }
    T::try_from(n as i64).map_err(|_| bad(what))
}

fn int<T: TryFrom<i64>>(js: &JsValue, key: &str) -> Result<T, JsError> {
    integer(&get(js, key), key)
}

fn text(js: &JsValue, key: &str) -> Result<String, JsError> {
    get(js, key).as_string().ok_or_else(|| bad(key))
}

fn flag(js: &JsValue, key: &str) -> Result<bool, JsError> {
    get(js, key).as_bool().ok_or_else(|| bad(key))
}

/// Un nombre entier facultatif.
fn maybe<T: TryFrom<i64>>(js: &JsValue, key: &str) -> Result<Option<T>, JsError> {
    match get(js, key) {
        v if v.is_undefined() || v.is_null() => Ok(None),
        v => integer(&v, key).map(Some),
    }
}

/// Un oui ou non facultatif (absent : non).
fn option(js: &JsValue, key: &str) -> Result<bool, JsError> {
    if get(js, key).is_undefined() {
        return Ok(false);
    }
    flag(js, key)
}

/// Trois nombres entiers (X, Y, Z).
fn vector(js: &JsValue, key: &str) -> Result<IVec3, JsError> {
    let v = get(js, key);
    let a: &Array = v.dyn_ref().ok_or_else(|| bad(key))?;
    if a.length() != 3 {
        return Err(bad(key));
    }
    let c = |i: u32| integer::<i32>(&a.get(i), key);
    Ok(IVec3::new(c(0)?, c(1)?, c(2)?))
}

/// Une liste, refusée au-delà de `max` éléments (avant même de la lire).
fn list(js: &JsValue, key: &str, max: usize, problem: RuleProblem) -> Result<Array, JsError> {
    let v = get(js, key);
    if v.is_undefined() {
        return Ok(Array::new());
    }
    let a: Array = v.dyn_into().map_err(|_| bad(key))?;
    if a.length() as usize > max {
        return Err(rule_error(RuleError {
            rule: None,
            problem,
        }));
    }
    Ok(a)
}

fn kind(js: &JsValue) -> Result<String, JsError> {
    if !js.is_object() {
        return Err(bad("pas un objet"));
    }
    text(js, "kind")
}

fn target(js: &JsValue) -> Result<Target, JsError> {
    Ok(match kind(js)?.as_str() {
        "object" => Target::Object(ObjectId(int(js, "id")?)),
        "group" => Target::Group(text(js, "name")?),
        "hero" => Target::Hero,
        "it" => Target::It,
        _ => return Err(bad("cible")),
    })
}

fn when(js: &JsValue) -> Result<When, JsError> {
    Ok(match kind(js)?.as_str() {
        "start" => When::Start,
        // `to` (14p-2) : un temps au hasard, de `ms` à `to`.
        "every" => When::Every {
            ms: int(js, "ms")?,
            to: maybe(js, "to")?,
        },
        "after" => When::After { ms: int(js, "ms")? },
        "button" => When::Button,
        "tap" => When::Tap {
            target: target(&get(js, "target"))?,
        },
        "touch" => When::Touch {
            a: target(&get(js, "a"))?,
            b: target(&get(js, "b"))?,
        },
        "land" => When::Land {
            target: target(&get(js, "target"))?,
        },
        "counter" => When::Counter {
            counter: int(js, "counter")?,
            cmp: Compare::parse(&text(js, "cmp")?).ok_or_else(|| bad("cmp"))?,
            value: int(js, "value")?,
        },
        _ => return Err(bad("déclencheur")),
    })
}

/// « Seulement si… » (14p-2).
fn condition(js: &JsValue) -> Result<Condition, JsError> {
    Ok(match kind(js)?.as_str() {
        "counter" => Condition::Counter {
            counter: int(js, "counter")?,
            cmp: Compare::parse(&text(js, "cmp")?).ok_or_else(|| bad("cmp"))?,
            value: int(js, "value")?,
        },
        "chance" => Condition::Chance { of: int(js, "of")? },
        _ => return Err(bad("condition")),
    })
}

fn action(js: &JsValue) -> Result<Action, JsError> {
    let t = || target(&get(js, "target"));
    Ok(match kind(js)?.as_str() {
        "hide" => Action::Hide(t()?),
        "show" => Action::Show(t()?),
        "move" => Action::Move {
            target: t()?,
            velocity: vector(js, "velocity")?,
        },
        "spin" => Action::Spin {
            target: t()?,
            speed: int(js, "speed")?,
        },
        "return" => Action::Return(t()?),
        "resume" => Action::Resume {
            target: t()?,
            at: target(&get(js, "at"))?,
        },
        "color" => Action::Color {
            target: t()?,
            color: parse_hex(&text(js, "color")?).ok_or_else(|| bad("color"))?,
        },
        "count" => Action::Count {
            counter: int(js, "counter")?,
            op: match text(js, "op")?.as_str() {
                "add" => CountOp::Add,
                "set" => CountOp::Set,
                _ => return Err(bad("op")),
            },
            value: int(js, "value")?,
        },
        "say" => Action::Say {
            text: text(js, "text")?,
            ms: int(js, "ms")?,
            // Qui le dit (14q-2), et avec quelle voix : facultatifs.
            who: match get(js, "who") {
                v if v.is_undefined() || v.is_null() => None,
                v => Some(target(&v)?),
            },
            voice: match get(js, "voice") {
                v if v.is_undefined() || v.is_null() => None,
                v => Some(v.as_string().ok_or_else(|| bad("voice"))?),
            },
        },
        // Une expression (14q-2) ; « calm » : plus aucune.
        "feel" => Action::Feel {
            target: t()?,
            mood: match text(js, "mood")?.as_str() {
                "calm" => None,
                id => Some(Mood::parse(id).ok_or_else(|| bad("mood"))?),
            },
            ms: int(js, "ms")?,
        },
        "end" => Action::End {
            win: flag(js, "win")?,
            text: text(js, "text")?,
        },
        "restart" => Action::Restart,
        "jump" => Action::Jump {
            target: t()?,
            height: int(js, "height")?,
        },
        // Les sons (14j) : `target` et `sound` sont facultatifs (sans lieu ; arrêter la musique).
        "sound" => Action::Sound {
            sound: text(js, "sound")?,
            at: match get(js, "target") {
                v if v.is_undefined() || v.is_null() => None,
                v => Some(target(&v)?),
            },
        },
        "music" => Action::Music(match get(js, "sound") {
            v if v.is_undefined() || v.is_null() => None,
            v => Some(v.as_string().ok_or_else(|| bad("sound"))?),
        }),
        // Se conduire tout seul (14p) : `range` (absent : toujours) et `turn` sont facultatifs.
        k @ ("chase" | "flee") => Action::Follow {
            target: t()?,
            goal: target(&get(js, "goal"))?,
            speed: int(js, "speed")?,
            away: k == "flee",
            range: maybe(js, "range")?.unwrap_or(0),
            turn: option(js, "turn")?,
        },
        "patrol" => Action::Patrol {
            target: t()?,
            by: vector(js, "by")?,
            speed: int(js, "speed")?,
            turn: option(js, "turn")?,
        },
        // Apparaître (14p-2) : `spread` et `velocity` (absente : les ordres du modèle) sont
        // facultatifs.
        "spawn" => Action::Spawn {
            what: target(&get(js, "what"))?,
            at: target(&get(js, "at"))?,
            spread: option(js, "spread")?,
            velocity: if get(js, "velocity").is_undefined() {
                IVec3::ZERO
            } else {
                vector(js, "velocity")?
            },
            most: int(js, "most")?,
        },
        "gesture" => Action::Gesture {
            target: t()?,
            gesture: Gesture::parse(&text(js, "gesture")?).ok_or_else(|| bad("gesture"))?,
        },
        _ => return Err(bad("action")),
    })
}

/// Lit tout ce qu'il faut pour jouer : `{ hero?, physics?, seed?, angle?, lively?, counters, rules }`.
pub fn setup_from_js(js: &JsValue) -> Result<PlaySetup, JsError> {
    if !js.is_object() {
        return Err(bad("pas un objet"));
    }
    let hero = match get(js, "hero") {
        v if v.is_undefined() || v.is_null() => None,
        v => Some(Hero {
            object: ObjectId(int(&v, "object")?),
            speed: int(&v, "speed")?,
            turn: option(&v, "turn")?,
        }),
    };
    // La physique (14j) : `{ gravity }` en mm/s² ; absente, la partie se joue comme en 14i.
    let physics = match get(js, "physics") {
        v if v.is_undefined() || v.is_null() => None,
        v => Some(Physics {
            gravity: int(&v, "gravity")?,
        }),
    };
    let counters = list(js, "counters", MAX_COUNTERS, RuleProblem::TooManyCounters)?
        .iter()
        .map(|c| {
            Ok(Counter {
                id: int(&c, "id")?,
                name: text(&c, "name")?,
                start: int(&c, "start")?,
                shown: flag(&c, "shown")?,
            })
        })
        .collect::<Result<Vec<_>, JsError>>()?;
    let rules = list(js, "rules", MAX_RULES, RuleProblem::TooManyRules)?
        .iter()
        .map(|r| {
            let only = list(&r, "if", MAX_CONDITIONS, RuleProblem::TooManyConditions)?;
            let actions = list(&r, "actions", MAX_ACTIONS, RuleProblem::TooManyActions)?;
            Ok(Rule {
                when: when(&get(&r, "when"))?,
                only: only
                    .iter()
                    .map(|c| condition(&c))
                    .collect::<Result<_, JsError>>()?,
                actions: actions
                    .iter()
                    .map(|a| action(&a))
                    .collect::<Result<_, JsError>>()?,
            })
        })
        .collect::<Result<Vec<_>, JsError>>()?;
    Ok(PlaySetup {
        hero,
        physics,
        counters,
        rules,
        seed: maybe(js, "seed")?,
        angle: match get(js, "angle") {
            v if v.is_undefined() => Angle::Slant,
            v => (v.as_string().as_deref())
                .and_then(Angle::parse)
                .ok_or_else(|| bad("angle"))?,
        },
        lively: option(js, "lively")?,
        // Comment on marche (14q-4) ; absent, comme avant.
        gait: match get(js, "gait") {
            v if v.is_undefined() => None,
            v => Some(
                (v.as_string().as_deref())
                    .and_then(Gait::parse)
                    .ok_or_else(|| bad("gait"))?,
            ),
        },
    })
}

impl Engine {
    /// Remet la scène à jour d'après la partie, et la caméra sur le héros.
    pub(crate) fn sync_play(&mut self, assets_changed: bool) {
        let Some(p) = &mut self.playing else {
            return;
        };
        p.view
            .sync(&p.play, &mut self.scene, &self.models, assets_changed);
        if !p.still
            && let Some(hero) = p.play.hero()
            && let SceneCamera::Orbit(mut orbit) = self.scene.camera()
        {
            orbit.target = if p.angle == Angle::Side {
                let height = shown_width(&orbit) * 9.0 / 16.0;
                (p.follow).aim(hero, p.play.hero_rests(), p.play.steps(), height)
            } else {
                hero.center_m() + Vec3::Y * p.play.hero_index().map_or(0.0, |i| p.view.rise(i))
            };
            self.scene.set_camera(SceneCamera::Orbit(orbit));
        }
    }

    /// Une partie avec un héros (la caméra le suit), une vue fixe, de côté ou de dessus : on ne la fait
    /// plus tourner.
    pub(crate) fn camera_locked(&self) -> bool {
        self.playing
            .as_ref()
            .is_some_and(|p| p.still || p.angle != Angle::Slant || p.play.hero().is_some())
    }
}

#[wasm_bindgen]
impl Engine {
    /// Lance une partie de la scène de l'éditeur avec ces règles (`{ hero?, counters, rules, view?,
    /// angle?, lively?, gait? }`).
    /// Tout est vérifié : une seule valeur fausse, et la partie ne démarre pas (l'erreur dit
    /// quelle règle et pourquoi). `luck` : le nombre d'où part le hasard (14p-2) ; le même donne la
    /// même partie.
    #[wasm_bindgen(js_name = playStart)]
    pub fn play_start(&mut self, setup: JsValue, luck: Option<u32>) -> Result<(), JsError> {
        if !self.editing() {
            return Err(fail(
                "not-editing",
                "une partie se joue dans la scène « éditeur »",
            ));
        }
        let still = match get(&setup, "view") {
            v if v.is_undefined() => false,
            v if v.as_string().as_deref() == Some("scene") => true,
            _ => return Err(bad("vue")),
        };
        let setup = setup_from_js(&setup)?;
        self.play_stop();
        let camera = self.scene.camera();
        // De côté ou de dessus (14p-3), l'angle est celui du jeu, quoi que montre l'éditeur.
        if setup.angle != Angle::Slant {
            self.turn_camera(|orbit| setup.angle.apply(orbit));
        }
        let yaw = match camera {
            SceneCamera::Orbit(o) => o.yaw.to_degrees().round() as i32,
            SceneCamera::Fixed(_) => 0,
        };
        let luck = u64::from(luck.unwrap_or(0));
        let mut play = Play::with_luck(self.editor.doc(), &setup, yaw, luck).map_err(rule_error)?;
        for key in play.voices().map(str::to_owned).collect::<Vec<_>>() {
            if let Some(voice) = self.voices.get(&key) {
                play.hear(&key, voice.clone());
            }
        }
        self.editor_view.clear(&mut self.scene);
        self.playing = Some(Playing {
            play,
            view: PlayView::new(),
            camera,
            still,
            angle: setup.angle,
            follow: Follow::default(),
        });
        self.lay_floor();
        self.sync_play(false);
        self.collect();
        Ok(())
    }

    /// Arrête la partie : la scène de l'éditeur et la caméra reviennent telles qu'avant.
    #[wasm_bindgen(js_name = playStop)]
    pub fn play_stop(&mut self) {
        let Some(mut p) = self.playing.take() else {
            return;
        };
        p.view.clear(&mut self.scene);
        self.scene.set_camera(p.camera);
        self.lay_floor();
        self.refresh_editor(false);
        self.collect();
    }

    /// La partie repart du début (bouton « Rejouer »).
    #[wasm_bindgen(js_name = playRestart)]
    pub fn play_restart(&mut self) {
        if let Some(p) = &mut self.playing {
            p.play.restart();
            self.sync_play(false);
            self.collect();
        }
    }

    /// La manette : `dx` (-1 à gauche, 1 à droite) et `dy` (1 vers le haut de l'écran).
    #[wasm_bindgen(js_name = playInput)]
    pub fn play_input(&mut self, dx: i32, dy: i32) {
        if let Some(p) = &mut self.playing {
            p.play.set_input(dx, dy);
        }
    }

    /// Le bouton d'action (espace, ou le bouton à l'écran).
    #[wasm_bindgen(js_name = playButton)]
    pub fn play_button(&mut self) {
        if let Some(p) = &mut self.playing {
            p.play.press();
        }
    }

    /// Le joueur touche l'écran en ce point (coordonnées normalisées, de -1 à 1) : renvoie
    /// l'objet touché (`-1` : aucun).
    #[wasm_bindgen(js_name = playTap)]
    pub fn play_tap(&mut self, x: f32, y: f32) -> i32 {
        let Some(ray) = self.ray(x, y) else {
            return -1;
        };
        self.playing
            .as_mut()
            .and_then(|p| p.play.tap(&ray))
            .map_or(-1, |id| id.0 as i32)
    }

    /// Les sons à jouer depuis le dernier appel, et de quoi les placer (14j), ou `null` hors partie :
    /// `{ listener: [x, y, z, avant x, y, z], music: clé | null, sounds: [{ sound, at: [x, y, z] |
    /// null, step }], step: pas actuel }`, en mètres. La page appelle ceci à chaque image (un son
    /// resté trop longtemps en attente, page cachée par exemple, n'est plus joué).
    #[wasm_bindgen(js_name = playSounds)]
    pub fn play_sounds(&mut self) -> JsValue {
        let camera = self.scene.camera().camera();
        let Some(p) = &mut self.playing else {
            return JsValue::NULL;
        };
        let o = JsObject::new();
        let forward = (camera.target - camera.eye).normalize_or(engine_core::glam::Vec3::NEG_Z);
        let listener: Array = [camera.eye, forward]
            .iter()
            .flat_map(|v| v.to_array())
            .map(|n| JsValue::from(f64::from(n)))
            .collect();
        set(&o, "listener", listener);
        match p.play.music() {
            Some(m) => set(&o, "music", m),
            None => set(&o, "music", JsValue::NULL),
        }
        let sounds: Array = p
            .play
            .take_sounds()
            .into_iter()
            .map(|cue| {
                let js = JsObject::new();
                set(&js, "sound", cue.sound.as_str());
                match cue.at {
                    Some(at) => {
                        let a: Array = at
                            .to_array()
                            .iter()
                            .map(|n| JsValue::from(f64::from(*n)))
                            .collect();
                        set(&js, "at", a);
                    }
                    None => set(&js, "at", JsValue::NULL),
                }
                set(&js, "step", cue.step as f64);
                JsValue::from(js)
            })
            .collect();
        set(&o, "sounds", sounds);
        set(&o, "step", p.play.steps() as f64);
        o.into()
    }

    /// L'état de la partie à afficher, ou `null` hors partie : `{ steps, counters: [{ id, name,
    /// value, shown }], message, speaker: null | { name, x?, y? }, ended: null | { win, text }, acting, overloaded, hero, physics,
    /// revision, fingerprint }`. `revision` change avec ce qu'il faut afficher. `acting` : quelqu'un fait un
    /// geste (14p-4) ; à la fin, la page attend qu'il ait fini pour montrer l'écran de fin.
    #[wasm_bindgen(js_name = playState)]
    pub fn play_state(&self) -> JsValue {
        let Some(p) = &self.playing else {
            return JsValue::NULL;
        };
        let play = &p.play;
        let o = JsObject::new();
        set(&o, "steps", play.steps() as f64);
        let counters: Array = play
            .counters()
            .map(|(c, value)| {
                let js = JsObject::new();
                set(&js, "id", c.id);
                set(&js, "name", c.name.as_str());
                set(&js, "value", value as f64);
                set(&js, "shown", c.shown);
                JsValue::from(js)
            })
            .collect();
        set(&o, "counters", counters);
        match play.message() {
            Some(m) => set(&o, "message", m),
            None => set(&o, "message", JsValue::NULL),
        }
        // Celui qui le dit (14q-2) : son nom, et où est le dessus de sa tête sur l'image (de -1 à 1), s'il est
        // devant la caméra. La bulle le suit : à relire à chaque image, même si `revision` n'a pas changé.
        match play.speaker() {
            Some(who) => {
                let js = JsObject::new();
                set(&js, "name", who.object.name.as_str());
                let camera = self.scene.camera().camera();
                if let Some(at) = camera.project(who.top_m(), self.aspect()) {
                    set(&js, "x", at.x);
                    set(&js, "y", at.y);
                }
                set(&o, "speaker", js);
            }
            None => set(&o, "speaker", JsValue::NULL),
        }
        match play.ending() {
            Some(e) => {
                let js = JsObject::new();
                set(&js, "win", e.win);
                set(&js, "text", e.text.as_str());
                set(&o, "ended", js);
            }
            None => set(&o, "ended", JsValue::NULL),
        }
        set(&o, "acting", play.acting());
        set(&o, "overloaded", play.overloaded());
        set(&o, "hero", play.hero().is_some());
        set(&o, "physics", play.has_physics());
        set(&o, "revision", play.hud_revision() as f64);
        set(&o, "fingerprint", format!("{:016x}", play.fingerprint()));
        o.into()
    }
}
