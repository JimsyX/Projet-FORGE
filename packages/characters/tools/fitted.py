"""La tenue ajustée (short, brassière), découpée dans la peau : elle suit donc exactement le corps.

En clair : on dessine sur le corps de référence une courbe (le bord du tissu), on coupe les triangles de la peau
le long de cette courbe, et on écarte le morceau obtenu de quelques millimètres. Un personnage n'est jamais montré
sans elle : la peau qu'elle cache est retirée des fichiers et effacée des images (voir pictures.py).
"""
import numpy as np

THICK = .055  # 5,5 mm
KEEP = .3  # en dessous, le point appartient à un bras ou à la tête


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


class Fitted:
    def __init__(self, src, P):
        self.P = P
        h = lambda b: src.head(P, b)
        self.hip, self.waist, self.knee = h('upperleg01.L')[1], h('spine04')[1], h('lowerleg01.L')[1]
        self.chest, self.neck, self.shoulder = h('spine01')[1], h('neck01')[1], h('upperarm01.L')
        W = src.weights
        part = lambda *names: W[:, [i for n, i in src.bone.items() if n.startswith(names)]].sum(1)
        # Un point des mains ou des bras n'est jamais sous la tenue, même s'il est à la même hauteur.
        self.trunk = 1 - part('upperarm', 'lowerarm', 'wrist', 'finger', 'head') * 1.6
        self.leg = part('upperleg', 'lowerleg', 'pelvis', 'spine05', 'root', 'spine04')

    def shorts(self, P):
        """Positif sous le short, négatif dehors ; en dizaines de centimètres."""
        y = P[:, 1]
        top = self.waist + .1 - y
        hem = y - (self.hip - .27 * (self.hip - self.knee)) - .1 * np.abs(P[:, 0])
        return np.minimum(np.minimum(top, hem), 3)

    def bra(self, P):
        x, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]
        under = y - (self.chest - .78)
        # L'encolure : un arrondi, plus creux devant que derrière.
        deep = .42 + .2 * smooth(-.2, .5, z)
        neckline = np.sqrt((x / .78) ** 2 + ((y - self.neck + .1) / (self.neck - self.chest + .1 - deep + .3)) ** 2)
        neckline = np.where(y > self.neck - 3, (neckline - 1) * .75, 1)
        # L'emmanchure : le tissu passe sous le bras, puis la bretelle se resserre bien avant l'épaule.
        arm = np.interp(y, [self.chest - .1, self.shoulder[1] - .35, self.shoulder[1] + .1, self.neck], [1.75, 1.18, 1.06, 1.0]) - x
        return np.minimum(np.minimum(under, neckline), np.minimum(arm, 3))

    def strap(self, P):
        """Les points de la peau autour des bretelles."""
        x, y = np.abs(P[:, 0]), P[:, 1]
        return (y > self.shoulder[1] - .5) & (y < self.neck + .3) & (x > .45) & (x < 1.6) & (self.trunk > KEEP)

    def under(self, P, top=True):
        """Les points de la peau que la tenue cache, d'après la découpe elle-même."""
        low = (self.shorts(P) > 0) & (self.trunk > KEEP) & (self.leg > KEEP)
        return low | ((self.bra(P) > 0) & (self.trunk > KEEP)) if top else low


def cut(field, P, T, U, uvs, keep):
    """Les triangles où le champ est positif, coupés le long du bord. Renvoie les nouveaux points (deux points de la
    peau et leur mélange), les triangles, et leurs coordonnées d'image."""
    F = field(P)
    points, index, tri, uv = [], {}, [], []

    def corner(a, b, w):
        key = (a, b, round(w, 6)) if a != b else (a, a, 1.)
        if key not in index:
            index[key] = len(points)
            points.append((a, b, w))
        return index[key]

    def crossing(a, b):
        # Le bord exact entre deux points : le champ n'est pas droit, on le cherche par moitiés.
        lo, hi = 0., 1.
        for _ in range(18):
            m = (lo + hi) / 2
            if field((P[a] * (1 - m) + P[b] * m)[None])[0] > 0:
                lo = m
            else:
                hi = m
        return lo

    for t, u in zip(T, U):
        if not all(keep[v] for v in t):
            continue
        inside = [F[v] > 0 for v in t]
        if not any(inside):
            continue
        poly = []
        for k in range(3):
            a, b = int(t[k]), int(t[(k + 1) % 3])
            ua, ub = uvs[u[k]], uvs[u[(k + 1) % 3]]
            if inside[k]:
                poly.append((corner(a, a, 1.), ua))
            if inside[k] != inside[(k + 1) % 3]:
                m = crossing(a, b) if inside[k] else crossing(b, a)
                c = corner(a, b, 1 - m) if inside[k] else corner(b, a, 1 - m)
                poly.append((c, ua * (1 - m) + ub * m if inside[k] else ub * (1 - m) + ua * m))
        for k in range(1, len(poly) - 1):
            tri.append([poly[0][0], poly[k][0], poly[k + 1][0]])
            uv.append([poly[0][1], poly[k][1], poly[k + 1][1]])
    return points, np.array(tri), np.array(uv)


def garment(field, src, P, T, U, keep):
    """Un vêtement ajusté, rangé comme ceux du catalogue : trois points de la peau par point du tissu, et un écart."""
    N = src.normals_of(P)
    points, tri, uv = cut(field, P, T, U, src.uvs, keep)
    a, b, w = np.array([p[0] for p in points]), np.array([p[1] for p in points]), np.array([p[2] for p in points])
    at = P[a] * w[:, None] + P[b] * (1 - w)[:, None]
    out = N[a] * w[:, None] + N[b] * (1 - w)[:, None]
    out /= np.linalg.norm(out, axis=1, keepdims=True)
    refs = np.stack([a, b, a], 1)
    share = np.stack([w, 1 - w, np.zeros(len(w))], 1)
    # Le tissu est tendu : là où c'est dit ici, Forge arrondit ses reliefs une fois posé sur le corps (src/body.ts).
    tips = [src.tail(P, f'breast.{side}') for side in 'LR']
    taut = np.max([1 - smooth(.45, .95, np.linalg.norm((at - tip)[:, :2], axis=1)) for tip in tips], 0) * (at[:, 2] > 0) * smooth(.1, .8, field(at))
    cloth = at + out * THICK
    # Le bord est replié vers la peau : le tissu a une épaisseur, et on ne voit pas dessous.
    count = {}
    for t in tri:
        for q in range(3):
            e = (t[q], t[(q + 1) % 3])
            count[tuple(sorted(e))] = count.get(tuple(sorted(e)), 0) + 1
    rim, hem, hem_uv = {}, [], []
    extra_refs, extra_share, extra_at = [], [], []

    def turned(i):
        if i not in rim:
            rim[i] = len(cloth) + len(extra_at)
            extra_refs.append(refs[i]), extra_share.append(share[i]), extra_at.append(at[i] - out[i] * .02)
        return rim[i]

    for t, c in zip(tri, uv):
        for q in range(3):
            i, j = int(t[q]), int(t[(q + 1) % 3])
            if count[tuple(sorted((i, j)))] == 1:
                hem += [[j, i, turned(i)], [j, turned(i), turned(j)]]
                hem_uv += [[c[(q + 1) % 3], c[q], c[q]], [c[(q + 1) % 3], c[q], c[(q + 1) % 3]]]
    at_all = np.vstack([cloth, np.array(extra_at)])
    refs, share = np.vstack([refs, extra_refs]), np.vstack([share, extra_share])
    offset = at_all - (P[refs] * share[..., None]).sum(1)
    return {'refs': refs.astype(int), 'share': share, 'offset': offset, 'T': np.vstack([tri, hem]), 'UV': np.vstack([uv, hem_uv]), 'taut': np.concatenate([taut, np.zeros(len(extra_at))])}
