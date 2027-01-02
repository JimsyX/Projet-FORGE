//! La carte vue de la page : ses ordres, et son plan à dessiner.
//!
//! La page ne calcule aucun mur : elle envoie des rectangles de cases et reçoit le plan. Chaque valeur
//! est revérifiée ici.

use engine_core::glam::Vec3;
use engine_map::{Cell, Edge, Map, MapError, MapOp, Opening, Rect, Room, SIDE, Starter};
use engine_scene::{SceneCamera, Walls};
use js_sys::{Array, Object as JsObject, Reflect, Uint8Array};
use wasm_bindgen::prelude::*;

use crate::editor::{hex, parse_hex};
use crate::{Engine, fail, set};

fn bad(what: &str) -> JsError {
    fail("invalid-map", format!("ordre illisible : {what}"))
}

fn map_error(e: MapError) -> JsError {
    fail(e.code(), e)
}

/// Les octets d'une carte pour la page, ou `null`.
pub(crate) fn map_bytes(map: Option<&Map>) -> JsValue {
    map.and_then(Map::to_bytes)
        .map_or(JsValue::NULL, |b| Uint8Array::from(b.as_slice()).into())
}

fn get(js: &JsValue, key: &str) -> JsValue {
    Reflect::get(js, &JsValue::from_str(key)).unwrap_or(JsValue::UNDEFINED)
}

fn number<T: TryFrom<u32>>(v: &JsValue, what: &str) -> Result<T, JsError> {
    (v.as_f64())
        .filter(|n| n.fract() == 0.0 && (0.0..=f64::from(u16::MAX)).contains(n))
        .and_then(|n| T::try_from(n as u32).ok())
        .ok_or_else(|| bad(what))
}

fn cell(js: &JsValue, key: &str) -> Result<Cell, JsError> {
    let v = get(js, key);
    let pair: &Array = v.dyn_ref().ok_or_else(|| bad(key))?;
    Ok(Cell {
        x: number(&pair.get(0), key)?,
        z: number(&pair.get(1), key)?,
    })
}

fn color(js: &JsValue, key: &str) -> Result<[u8; 3], JsError> {
    (get(js, key).as_string())
        .and_then(|s| parse_hex(&s))
        .ok_or_else(|| bad(key))
}

fn op_from_js(js: &JsValue) -> Result<MapOp, JsError> {
    if !js.is_object() {
        return Err(bad("pas un objet"));
    }
    let rect = || {
        Ok::<_, JsError>(Rect {
            from: cell(js, "from")?,
            to: cell(js, "to")?,
        })
    };
    Ok(match get(js, "kind").as_string().as_deref() {
        Some("room") => MapOp::Room(rect()?),
        Some("block") => MapOp::Block(rect()?),
        Some("erase") => MapOp::Erase(rect()?),
        Some("open") => MapOp::Open(
            Edge {
                upright: get(js, "upright").as_bool().ok_or_else(|| bad("upright"))?,
                x: number(&get(js, "x"), "x")?,
                z: number(&get(js, "z"), "z")?,
            },
            match get(js, "opening") {
                v if v.is_undefined() => None,
                v => Some(
                    v.as_string()
                        .and_then(|s| Opening::parse(&s))
                        .ok_or_else(|| bad("opening"))?,
                ),
            },
        ),
        Some("paint") => MapOp::Paint(
            number(&get(js, "room"), "room")?,
            Room {
                floor: color(js, "floor")?,
                wall: color(js, "wall")?,
            },
        ),
        Some("height") => MapOp::Height(number(&get(js, "height"), "height")?),
        _ => return Err(bad("sorte")),
    })
}

impl Engine {
    /// Montre la carte pour la caméra du moment : avant chaque image, dans l'éditeur et pendant une partie.
    pub(crate) fn sync_map(&mut self) {
        if !self.editing() {
            return;
        }
        let aimed = match self.scene.camera() {
            SceneCamera::Orbit(o) => o.target,
            SceneCamera::Fixed(_) => Vec3::ZERO,
        };
        let walls = match &self.playing {
            Some(p) => Walls::Around(p.play.hero().map_or(aimed, |h| h.center_m())),
            None if self.low_walls => Walls::Low,
            None => Walls::Around(aimed),
        };
        self.map_view
            .sync(&mut self.scene, self.editor.doc().map(), walls);
    }
}

#[wasm_bindgen]
impl Engine {
    /// Un ordre sur la carte : `{ kind: 'room' | 'block' | 'erase', from: [x, z], to: [x, z] }`, `{ kind: 'open',
    /// upright, x, z, opening?: 'door' | 'window' | 'gap' }`, `{ kind: 'paint', room, floor, wall }` ou
    /// `{ kind: 'height', height }` (mm). `more` : le doigt trace encore ; le prochain ordre remplace celui-ci.
    #[wasm_bindgen(js_name = mapDraw)]
    pub fn map_draw(&mut self, op: JsValue, more: bool) -> Result<bool, JsError> {
        let op = op_from_js(&op)?;
        let drawn = self.editor.draw_map(op, more);
        self.refresh_editor(false);
        drawn.map_err(map_error)
    }

    /// Abandonne le tracé en cours.
    #[wasm_bindgen(js_name = mapCancel)]
    pub fn map_cancel(&mut self) -> bool {
        let cancelled = self.editor.cancel_map();
        self.refresh_editor(false);
        cancelled
    }

    /// Remplace la carte par une carte prête (« room », « home », « arena », « halls »), ou l'enlève.
    #[wasm_bindgen(js_name = mapStarter)]
    pub fn map_starter(&mut self, id: Option<String>) -> Result<bool, JsError> {
        let map = match id {
            None => None,
            Some(id) => Some(Map::starter(
                Starter::parse(&id).ok_or_else(|| bad("carte prête"))?,
            )),
        };
        let done = self.editor.set_map(map);
        self.refresh_editor(false);
        Ok(done)
    }

    /// Dans l'éditeur : tous les murs coupés, ou seulement ceux qui gênent.
    #[wasm_bindgen(js_name = mapLowWalls)]
    pub fn map_low_walls(&mut self, low: bool) {
        self.low_walls = low;
        self.collect();
    }

    /// Le plan à dessiner, ou `null` sans carte : `{ side, height, cells, rooms: [{ floor, wall }], openings:
    /// [{ upright, x, z, opening }], bounds: [x0, z0, x1, z1] }` (`bounds` : cases, bouts compris).
    #[wasm_bindgen(js_name = mapPlan)]
    pub fn map_plan(&self) -> JsValue {
        let Some((map, b)) = (self.editor.doc().map()).and_then(|m| Some((m, m.bounds()?))) else {
            return JsValue::NULL;
        };
        let o = JsObject::new();
        set(&o, "side", SIDE);
        set(&o, "height", map.height());
        set(&o, "cells", Uint8Array::from(map.cells()));
        let rooms: Array = (map.rooms().iter())
            .map(|r| {
                let js = JsObject::new();
                set(&js, "floor", hex(r.floor));
                set(&js, "wall", hex(r.wall));
                JsValue::from(js)
            })
            .collect();
        set(&o, "rooms", rooms);
        let openings: Array = map
            .openings()
            .map(|(e, opening)| {
                let js = JsObject::new();
                set(&js, "upright", e.upright);
                set(&js, "x", e.x);
                set(&js, "z", e.z);
                set(&js, "opening", opening.id());
                JsValue::from(js)
            })
            .collect();
        set(&o, "openings", openings);
        let bounds: Array = [b.from.x, b.from.z, b.to.x, b.to.z]
            .iter()
            .map(|v| JsValue::from(*v))
            .collect();
        set(&o, "bounds", bounds);
        o.into()
    }
}
