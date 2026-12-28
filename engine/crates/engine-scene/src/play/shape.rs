//! Quand deux objets se touchent-ils ? (14i, sans physique : celle-ci viendra en 14j.)
//!
//! > En clair : vu de dessus, une boîte (cube, dalle, modèle importé) est un rectangle tourné
//! > comme l'objet, une sphère ou un cylindre est un disque. Deux objets se touchent quand ces
//! > formes se chevauchent **et** que leurs hauteurs se croisent. Le calcul n'utilise que des
//! > opérations exactes en virgule flottante (le même résultat sur chaque appareil).

use glam::DVec2;

use super::Body;
use crate::editor::ObjectKind;

/// La forme d'un objet vue de dessus, en millimètres.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Flat {
    /// Un rectangle : son centre, ses deux axes (unitaires) et ses demi-mesures le long d'eux.
    Rect {
        center: DVec2,
        u: DVec2,
        v: DVec2,
        half: DVec2,
    },
    Disc {
        center: DVec2,
        radius: f64,
    },
}

/// Un objet prêt pour le test : sa forme, sa hauteur (bas, haut) et le rayon qui l'entoure.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Footprint {
    flat: Flat,
    low: f64,
    high: f64,
    reach: f64,
}

impl Footprint {
    pub(crate) fn of(body: &Body) -> Self {
        let p = body.position.as_dvec3() / super::FINE as f64;
        let size = body.object.size.as_dvec3();
        let center = DVec2::new(p.x, p.z);
        let flat = match body.object.kind {
            ObjectKind::Sphere | ObjectKind::Cylinder => Flat::Disc {
                center,
                radius: size.x.min(size.z) * 0.5,
            },
            ObjectKind::Cube
            | ObjectKind::Plane
            | ObjectKind::Ramp
            | ObjectKind::Stairs
            | ObjectKind::Asset { .. } => {
                let (sin, cos) = super::yaw_radians(body.yaw).sin_cos();
                Flat::Rect {
                    center,
                    // L'axe X de l'objet tourné autour de Y, puis son axe Z (vus de dessus).
                    u: DVec2::new(cos, -sin),
                    v: DVec2::new(sin, cos),
                    half: DVec2::new(size.x, size.z) * 0.5,
                }
            }
        };
        let reach = match flat {
            Flat::Rect { half, .. } => half.length(),
            Flat::Disc { radius, .. } => radius,
        };
        Self {
            flat,
            low: p.y,
            high: p.y + size.y,
            reach,
        }
    }

    pub(crate) fn center(&self) -> DVec2 {
        match self.flat {
            Flat::Rect { center, .. } | Flat::Disc { center, .. } => center,
        }
    }

    /// Le bord gauche et le bord droit (en X) du disque qui entoure l'objet.
    pub(crate) fn x_range(&self) -> (f64, f64) {
        let x = self.center().x;
        (x - self.reach, x + self.reach)
    }

    /// Les deux objets se chevauchent-ils (le simple contact ne compte pas) ?
    pub(crate) fn overlaps(&self, other: &Footprint) -> bool {
        if !(self.low < other.high && other.low < self.high) {
            return false;
        }
        let gap = other.center() - self.center();
        let reach = self.reach + other.reach;
        if gap.length_squared() >= reach * reach {
            return false;
        }
        match (self.flat, other.flat) {
            (Flat::Disc { radius: a, .. }, Flat::Disc { radius: b, .. }) => {
                gap.length_squared() < (a + b) * (a + b)
            }
            (rect @ Flat::Rect { .. }, Flat::Disc { center, radius })
            | (Flat::Disc { center, radius }, rect @ Flat::Rect { .. }) => {
                rect_disc(rect, center, radius)
            }
            (a @ Flat::Rect { .. }, b @ Flat::Rect { .. }) => rect_rect(a, b),
        }
    }
}

/// Le point du rectangle le plus proche du centre du disque est-il dans le disque ?
fn rect_disc(rect: Flat, disc: DVec2, radius: f64) -> bool {
    let Flat::Rect { center, u, v, half } = rect else {
        return false;
    };
    let d = disc - center;
    let local = DVec2::new(d.dot(u), d.dot(v));
    let closest = local.clamp(-half, half);
    (local - closest).length_squared() < radius * radius
}

/// Deux rectangles tournés : ils se chevauchent s'il n'existe aucun axe qui les sépare (on essaie
/// les côtés de chacun).
fn rect_rect(a: Flat, b: Flat) -> bool {
    let (
        Flat::Rect {
            center: ca,
            u: ua,
            v: va,
            half: ha,
        },
        Flat::Rect {
            center: cb,
            u: ub,
            v: vb,
            half: hb,
        },
    ) = (a, b)
    else {
        return false;
    };
    let gap = cb - ca;
    [ua, va, ub, vb].into_iter().all(|axis| {
        let ra = ha.x * ua.dot(axis).abs() + ha.y * va.dot(axis).abs();
        let rb = hb.x * ub.dot(axis).abs() + hb.y * vb.dot(axis).abs();
        gap.dot(axis).abs() < ra + rb
    })
}
