"""La tenue ajustée (short, brassière) et le maillot de bain, découpés dans la peau : ils suivent donc exactement le corps.

En clair : on dessine sur le corps de référence une courbe (le bord du tissu), on coupe les triangles de la peau
le long de cette courbe, et on écarte le morceau obtenu de quelques millimètres. Un personnage n'est jamais montré
sans l'un ou l'autre : la peau qu'ils cachent est retirée des fichiers et effacée des images (voir pictures.py).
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
        self.tip = src.tail(P, 'breast.L')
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

    def briefs(self, P):
        """Le bas de maillot, ou slip de bain : une coupe sobre, qui couvre aussi tout le derrière."""
        x, y, z = np.abs(P[:, 0]), P[:, 1] - self.hip, P[:, 2]
        front = np.interp(x, [.2, .5, 1., 1.8], [-1.35, -.95, -.52, -.08])
        back = np.interp(x, [.2, .6, 1.2, 1.8], [-1.35, -1.12, -.78, -.08])
        side = smooth(.05, .45, z)
        return np.minimum(np.minimum(.34 + .28 * (1 - side) - y, y - front * side - back * (1 - side)), 3)

    def swim_top(self, P):
        """Le haut de maillot : un devant couvrant, en V, une bande sous la poitrine et dans le dos, deux bretelles."""
        x, y, z = np.abs(P[:, 0]), P[:, 1] - self.tip[1], P[:, 2]
        inner = x - np.interp(y, [-.3, .1, 1.05], [-.1, .2, .84])
        outer = np.interp(y, [-.6, .1, 1.05], [2, 1.86, 1.08]) - x
        cup = np.minimum(np.minimum(inner, outer), np.minimum(y + .68, 1.1 - y))
        cup = np.where(z > self.tip[2] - 1.5, cup, -1)
        band = .2 - np.abs(y + .5)
        # La bretelle passe sur l'épaule et rejoint la bande dans le dos.
        strap = np.minimum(.14 - np.abs(x - .96), y + .6)
        strap = np.where((z < self.tip[2] - 1.2) | (y > .8), strap, -1)
        return np.minimum(np.maximum(np.maximum(cup, band), strap), 3)

    def strap(self, P):
        """Les points de la peau autour des bretelles."""
        x, y = np.abs(P[:, 0]), P[:, 1]
        return (y > self.shoulder[1] - .5) & (y < self.neck + .3) & (x > .45) & (x < 1.6) & (self.trunk > KEEP)

    def under(self, P, top, bottom):
        """Les points de la peau que la tenue cache, d'après la découpe elle-même ; `top` : None pour un torse nu."""
        low = (bottom(P) > 0) & (self.trunk > KEEP) & (self.leg > KEEP)
        return low | ((top(P) > 0) & (self.trunk > KEEP)) if top else low


def refine(field, P, T, U, uvs, keep):
    """Coupe en deux les grands côtés près du bord du tissu : une bande fine n'y perd plus de morceaux. Un côté partagé
    est coupé pareil des deux côtés. Renvoie, pour chaque point, sa part de chacun des points de la peau."""
    mixes, P, keep = [{i: 1.} for i in range(len(P))], [*P], [*keep]
    # Les ongles, à part, n'ont pas de place dans l'image de la peau.
    corners = [([int(v) for v in t], [uvs[k] for k in u]) for t, u in zip(T, U) if all(keep[v] for v in t) and max(u) < len(uvs)]
    s = np.linspace(0, 1, 9)[:, None]
    for _ in range(3):
        middle = {}

        def half(a, b):
            """Le milieu de ce côté, s'il faut le couper."""
            key = (min(a, b), max(a, b))
            if key not in middle:
                A, B = P[key[0]], P[key[1]]
                near = np.linalg.norm(B - A) > .22 and np.abs(field(A * (1 - s) + B * s)).min() < .1
                middle[key] = len(P) if near else None
                if near:
                    share = {}
                    for v in key:
                        for i, w in mixes[v].items():
                            share[i] = share.get(i, 0) + w / 2
                    mixes.append(share), P.append((A + B) / 2), keep.append(True)
            return middle[key]

        after = []
        for t, u in corners:
            m = [half(t[k], t[(k + 1) % 3]) for k in range(3)]
            c = [(u[k] + u[(k + 1) % 3]) / 2 for k in range(3)]
            n = sum(x is not None for x in m)
            if n == 0:
                after.append((t, u))
            elif n == 3:
                after += [([t[k], m[k], m[k - 1]], [u[k], c[k], c[k - 1]]) for k in range(3)] + [(m, c)]
            else:
                # Le tour du triangle, avec ses milieux ; coupé en éventail depuis un milieu.
                ring = [x for k in range(3) for x in ([(t[k], u[k])] + ([(m[k], c[k])] if m[k] is not None else []))]
                first = next(i for i, x in enumerate(ring) if x[0] in m)
                ring = ring[first:] + ring[:first]
                after += [([ring[0][0], ring[k][0], ring[k + 1][0]], [ring[0][1], ring[k][1], ring[k + 1][1]]) for k in range(1, len(ring) - 1)]
        corners = after
    T = np.array([t for t, _ in corners])
    return mixes, np.array(P), T, np.arange(T.size).reshape(-1, 3), np.array([c for _, u in corners for c in u]), np.array(keep)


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


def garment(field, src, P, T, U, keep, firm=(.1, .8), fine=False):
    """Un vêtement ajusté, rangé comme ceux du catalogue : trois points de la peau par point du tissu, et un écart.
    `firm` : à quelle distance du bord le tissu commence à être tendu, puis l'est tout à fait.
    `fine` : ce vêtement a des bandes étroites."""
    N = src.normals_of(P)
    if fine:
        mixes, Q, T, U, uvs, keep = refine(field, P, T, U, src.uvs, keep)
        points, tri, uv = cut(field, Q, T, U, uvs, keep)
        refs, share = np.zeros((len(points), 3), int), np.zeros((len(points), 3))
        for i, (a, b, w) in enumerate(points):
            mix = {}
            for v, part in ((a, w), (b, 1 - w)):
                for k, m in mixes[v].items():
                    mix[k] = mix.get(k, 0) + m * part
            kept = sorted((k for k in mix if mix[k] > 1e-9), key=lambda k: -mix[k])
            refs[i] = (kept * 3)[:3]
            share[i, :len(kept)] = [mix[k] for k in kept]
    else:
        points, tri, uv = cut(field, P, T, U, src.uvs, keep)
        a, b, w = np.array([p[0] for p in points]), np.array([p[1] for p in points]), np.array([p[2] for p in points])
        refs = np.stack([a, b, a], 1)
        share = np.stack([w, 1 - w, np.zeros(len(w))], 1)
    at, out = ((X[refs] * share[..., None]).sum(1) for X in (P, N))
    out /= np.linalg.norm(out, axis=1, keepdims=True)
    # Le tissu est tendu : là où c'est dit ici, Forge arrondit ses reliefs une fois posé sur le corps (src/body.ts).
    tips = [src.tail(P, f'breast.{side}') for side in 'LR']
    taut = np.max([1 - smooth(.45, .95, np.linalg.norm((at - tip)[:, :2], axis=1)) for tip in tips], 0) * (at[:, 2] > 0) * smooth(*firm, field(at))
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
