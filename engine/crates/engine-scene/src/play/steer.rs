//! Les objets qui se conduisent tout seuls (14p) : poursuivre, fuir, faire des allers-retours, et
//! se tourner vers où l'on va.
//!
//! > En clair : à chaque pas, un ennemi regarde où est celui qu'il poursuit et avance **tout
//! > droit** vers lui, à sa vitesse. Il ne réfléchit pas : avec la physique, un mur l'arrête ou le
//! > fait glisser, mais il ne cherche pas de chemin autour. Il touche le héros sans le bloquer, et
//! > les ennemis d'une même bande s'écartent les uns des autres. Rien n'est deviné ni tiré au hasard :
//! > les calculs n'utilisent que `+ - × ÷` et la racine carrée (exacts partout), puis reviennent en
//! > 1/60 de millimètre. La même partie donne les mêmes poursuites sur chaque appareil.

use glam::I64Vec3;

use super::{Body, FULL_TURN};

/// Au plus tant d'angle par pas, en 1/60 de degré : un demi-tour prend un quart de seconde.
const TURN_PER_STEP: i64 = 12 * super::FINE;
/// Il faut tant de pas (un septième de seconde) pour partir ou s'arrêter en douceur (14q-4)…
const EASE_STEPS: f64 = 9.0;
/// … et un de plus tous les tant de mm/s au-delà de la marche : on ne lance pas une course d'un coup.
const EASE_WALK: f64 = 1500.0;
const EASE_MORE: f64 = 500.0;

/// Comment un corps se conduit, jusqu'à nouvel ordre.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Steer {
    /// Va vers le corps `goal`, ou s'en éloigne.
    Follow {
        goal: usize,
        /// En mm/s, c'est-à-dire en 1/60 de mm par pas.
        speed: i64,
        away: bool,
        /// Seulement à moins de cette distance (en 1/60 de mm) ; 0 : toujours.
        range: i64,
        turn: bool,
    },
    /// Va d'un bout à l'autre, et revient.
    Patrol {
        ends: [I64Vec3; 2],
        /// Le bout vers lequel il va.
        to: usize,
        speed: i64,
        turn: bool,
    },
}

/// Ce qu'un corps veut faire à ce pas.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(super) struct Pace {
    /// En 1/60 de mm.
    pub step: I64Vec3,
    /// Sa vitesse (0 : il ne se conduit pas tout seul).
    pub speed: i64,
    /// Il se tourne vers où il va.
    pub turn: bool,
    /// Après ce pas, il est au bout de son aller-retour.
    pub arrived: bool,
    /// Le chemin qui lui reste avant le demi-tour, en 1/60 de mm (0 : il ne fait pas d'aller-retour).
    left: i64,
}

impl Pace {
    /// En douceur, un aller-retour ralentit avant son demi-tour.
    pub fn brake(&self, way: I64Vec3) -> I64Vec3 {
        let slow = (self.left as f64 / (6.0 * self.speed.max(1) as f64)).max(0.2);
        if self.left > 0 && slow < 1.0 {
            (way.as_dvec3() * slow).round().as_i64vec3()
        } else {
            way
        }
    }
}

/// Partir et s'arrêter en douceur (14q-4) : l'élan `now` s'approche de ce qu'il veut faire (`to`), d'autant
/// qu'un vrai corps le peut en un pas. `top` : sa vitesse ordinaire.
pub(super) fn ease(now: &mut I64Vec3, to: I64Vec3, top: i64) -> I64Vec3 {
    let d = to - *now;
    let len = length(d);
    let top = (top as f64).max(1.0);
    let most = top / (EASE_STEPS + (top - EASE_WALK).clamp(0.0, 6.0 * EASE_MORE) / EASE_MORE);
    *now = if len <= most {
        to
    } else {
        *now + (d.as_dvec3() * (most / len)).round().as_i64vec3()
    };
    *now
}

/// La moitié de la largeur d'un corps, vu de dessus (en 1/60 de mm) : la plus petite, ou la moyenne.
fn half_width(b: &Body, smallest: bool) -> f64 {
    let (x, z) = (f64::from(b.object.size.x), f64::from(b.object.size.z));
    let width = if smallest { x.min(z) } else { (x + z) / 2.0 };
    width * super::FINE as f64 / 2.0
}

fn length(d: I64Vec3) -> f64 {
    let d = d.as_dvec3();
    (d.x * d.x + d.y * d.y + d.z * d.z).sqrt()
}

/// Un pas de `speed` le long de `d` (de longueur `len`, plus grande que zéro).
fn along(d: I64Vec3, len: f64, speed: i64) -> I64Vec3 {
    (d.as_dvec3() * speed as f64 / len).round().as_i64vec3()
}

/// Comment un corps se déplace.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Way {
    /// Sans physique : il poursuit à sa hauteur (le héros ne monte ni ne descend), mais un
    /// aller-retour peut monter.
    Slide,
    /// Avec la physique, une plateforme ou un fantôme : rien ne l'arrête, il va aussi en hauteur.
    Fly,
    /// Avec la physique, ce qui marche ou roule : la pesanteur décide de la hauteur.
    Ground,
}

/// Ce que le corps `i` veut faire à ce pas.
pub(super) fn pace(bodies: &[Body], i: usize, way: Way) -> Pace {
    let b = &bodies[i];
    let flat = |d: I64Vec3| I64Vec3::new(d.x, 0, d.z);
    match b.steer {
        None => Pace::default(),
        Some(Steer::Follow {
            goal,
            speed,
            away,
            range,
            turn,
        }) => {
            let g = &bodies[goal];
            // Caché, on n'est plus poursuivi, et on ne poursuit plus personne.
            if goal == i || !g.visible || !b.visible {
                return Pace::default();
            }
            let d = g.position - b.position;
            let d = if way == Way::Fly { d } else { flat(d) };
            let len = length(d);
            if range > 0 && len > range as f64 {
                return Pace::default();
            }
            let step = if away {
                // Exactement au même endroit : il faut bien partir quelque part.
                if len == 0.0 {
                    I64Vec3::new(0, 0, speed)
                } else {
                    along(-d, len, speed)
                }
            } else {
                // Il s'arrête à moitié sur celui qu'il poursuit : ils se touchent alors sans arrêt,
                // et « quand … touche … » ne se déclenche qu'une fois.
                let near = (half_width(b, true) + half_width(g, true)) / 2.0;
                let left = (len - near).floor();
                if left < 1.0 {
                    return Pace::default();
                }
                along(d, len, speed.min(left as i64))
            };
            Pace {
                step,
                speed,
                turn,
                arrived: false,
                left: 0,
            }
        }
        Some(Steer::Patrol {
            ends,
            to,
            speed,
            turn,
        }) => {
            let d = ends[to] - b.position;
            let d = if way == Way::Ground { flat(d) } else { d };
            let len = length(d);
            let arrived = len <= speed as f64;
            Pace {
                step: if arrived { d } else { along(d, len, speed) },
                speed,
                turn,
                arrived,
                left: len.ceil() as i64,
            }
        }
    }
}

/// Ceux qui marchent d'eux-mêmes ne se gênent pas : de quoi écarter le corps `i` des autres
/// (`walkers`), d'au plus `most` pour ce pas. Un calcul simple entre des ronds vus de dessus : la
/// physique, elle, coûterait vingt fois plus à les faire se pousser.
pub(super) fn apart(bodies: &[Body], walkers: &[usize], i: usize, most: i64) -> I64Vec3 {
    let b = &bodies[i];
    let height = |b: &Body| i64::from(b.object.size.y) * super::FINE;
    let (mut x, mut z) = (0.0, 0.0);
    for &j in walkers {
        let o = &bodies[j];
        let above = b.position.y >= o.position.y + height(o);
        let below = o.position.y >= b.position.y + height(b);
        if j == i || !o.visible || above || below {
            continue;
        }
        let d = b.position - o.position;
        let (dx, dz) = (d.x as f64, d.z as f64);
        let room = half_width(b, false) + half_width(o, false);
        let len = (dx * dx + dz * dz).sqrt();
        if len >= room {
            continue;
        }
        // Chacun fait la moitié du chemin ; au même endroit exactement, l'un va à droite, l'autre à
        // gauche.
        let push = (room - len) / 2.0;
        if len == 0.0 {
            x += if i > j { push } else { -push };
        } else {
            x += dx / len * push;
            z += dz / len * push;
        }
    }
    let len = (x * x + z * z).sqrt();
    let cut = if len > most as f64 {
        most as f64 / len
    } else {
        1.0
    };
    I64Vec3::new((x * cut).round() as i64, 0, (z * cut).round() as i64)
}

/// Un aller-retour repart vers l'autre bout.
pub(super) fn turn_back(b: &mut Body) {
    if let Some(Steer::Patrol { to, .. }) = &mut b.steer {
        *to = 1 - *to;
    }
}

/// L'arc tangente, avec seulement `+ - × ÷` (exacts partout) : celle de la machine peut différer
/// d'un appareil à l'autre au dernier chiffre. Pour `x` de 0 à 1.
fn atan(x: f64) -> f64 {
    // atan(x) = π/4 + atan((x - 1)/(x + 1)) : la série se calcule sur au plus 0,4143.
    let (base, r) = if x > 0.414 {
        (std::f64::consts::FRAC_PI_4, (x - 1.0) / (x + 1.0))
    } else {
        (0.0, x)
    };
    let r2 = r * r;
    // Le dernier terme gardé est r²⁵/25 : l'erreur reste sous 10⁻¹¹.
    let series = (0..=12)
        .rev()
        .fold(0.0, |sum, k| 1.0 / f64::from(2 * k + 1) - r2 * sum);
    base + r * series
}

/// L'angle (en 1/60 de degré, de 0 à 359°59') d'un objet tourné vers `way`, vu de dessus. À 0°, le
/// devant d'un objet regarde vers +Z, comme dans les modèles glTF.
pub(super) fn heading(way: I64Vec3) -> i64 {
    let (x, z) = (way.x as f64, way.z as f64);
    let (ax, az) = (x.abs(), z.abs());
    // L'angle depuis l'axe Z, dans le premier quart de tour.
    let first = if ax <= az {
        atan(ax / az)
    } else {
        std::f64::consts::FRAC_PI_2 - atan(az / ax)
    };
    let half = std::f64::consts::PI;
    let up = if z < 0.0 { half - first } else { first };
    let angle = if x < 0.0 { -up } else { up };
    ((angle * (FULL_TURN as f64 / 2.0) / half).round() as i64).rem_euclid(FULL_TURN)
}

/// L'angle après un pas, en se tournant vers `way` par le plus court côté. Sans direction (vu de
/// dessus), l'angle ne change pas.
///
/// `side` : vu de côté (14p-3), il se retourne toujours en passant de face, jamais de dos. `soft` : il
/// finit son tour en douceur (14q-4).
pub(super) fn turned(yaw: i64, way: I64Vec3, side: bool, soft: bool) -> i64 {
    if way.x == 0 && way.z == 0 {
        return yaw;
    }
    // De -180° (compris) à 180° : la face est à 0°, le dos aux deux bouts.
    let signed = |a: i64| (a + FULL_TURN / 2).rem_euclid(FULL_TURN) - FULL_TURN / 2;
    let left = if side {
        signed(heading(way)) - signed(yaw)
    } else {
        signed(heading(way) - yaw)
    };
    let most = if soft {
        TURN_PER_STEP.min(left.abs() / 4 + super::FINE)
    } else {
        TURN_PER_STEP
    };
    (yaw + left.clamp(-most, most)).rem_euclid(FULL_TURN)
}
