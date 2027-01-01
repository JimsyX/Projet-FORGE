"""Les détails de la peau : relief selon l'âge, veines, poils, barbe rase, taches de rousseur, rougeurs.

Tout est dessiné sur la surface du corps, en trois dimensions, puis posé dans l'image de la peau : un poil ou une
veine ne se coupe pas là où l'image est cousue. Méthodes classiques (bruit, traits, flou), aucune IA. Les mêmes
images servent à tous les corps : la peau de MakeHuman a toujours le même patron.
"""
import numpy as np

from source import normals

SIZE = 1024


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def blur(a, r):
    """Flou gaussien, axe après axe."""
    n = int(3 * r + 1)
    k = np.exp(-.5 * (np.arange(-n, n + 1) / r) ** 2).astype('f4')
    k /= k.sum()
    for ax in (0, 1):
        p = np.pad(a, [(n, n) if q == ax else (0, 0) for q in (0, 1)], mode='edge')
        out = np.zeros_like(a)
        for t, w in enumerate(k):
            out += w * (p[t:t + a.shape[0]] if ax == 0 else p[:, t:t + a.shape[1]])
        a = out
    return a


def noise(X, seed):
    """Un bruit lisse dans l'espace, de -1 à 1, une bosse par unité."""
    grid = np.random.default_rng(seed).uniform(-1, 1, (32, 32, 32)).astype('f4')
    i = np.floor(X).astype(int)
    f = (X - i).astype('f4')
    f = f * f * (3 - 2 * f)
    out = 0
    for c in range(8):
        d = [(c >> k) & 1 for k in range(3)]
        w = np.prod([f[..., k] if d[k] else 1 - f[..., k] for k in range(3)], 0)
        out = out + w * grid[tuple((i[..., k] + d[k]) % 32 for k in range(3))]
    return out * 1.6


class Surface:
    """La peau dépliée : pour chaque point de l'image, où il est sur le corps."""

    def __init__(self, src, P, size=SIZE):
        self.src, self.P, self.size = src, P, size
        self.N = normals(P, src.T)
        self.tri = np.full((size, size), -1, int)
        self.at = np.zeros((size, size, 3), 'f4')
        uv = np.stack([src.uvs[:, 0] * size, (1 - src.uvs[:, 1]) * size], 1)
        self.uv = uv
        for t, u in enumerate(src.U):
            p = uv[u]
            x0, y0 = np.maximum(np.floor(p.min(0)).astype(int) - 2, 0)
            x1, y1 = np.minimum(np.ceil(p.max(0)).astype(int) + 2, size)
            a, b, c = p
            d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
            if abs(d) < 1e-9 or x1 <= x0 or y1 <= y0:
                continue
            X, Y = np.meshgrid(np.arange(x0, x1) + .5, np.arange(y0, y1) + .5)
            m = ((b[1] - c[1]) * (X - c[0]) + (c[0] - b[0]) * (Y - c[1])) / d
            n = ((c[1] - a[1]) * (X - c[0]) + (a[0] - c[0]) * (Y - c[1])) / d
            inside = (m >= 0) & (n >= 0) & (m + n <= 1)
            # Autour, une marge : une image réduite ne doit pas prendre la couleur du vide.
            near = (m > -.6) & (n > -.6) & (m + n < 1.6) & (self.tri[y0:y1, x0:x1] < 0)
            k = inside | near
            self.tri[y0:y1, x0:x1][k] = t
            self.at[y0:y1, x0:x1][k] = np.stack([m, n, 1 - m - n], -1)[k]
        self.on = self.tri >= 0
        self.inside = self.on & (self.at.min(-1) >= 0)
        self.X = self.spread(P)
        n = self.spread(self.N)
        self.n = n / (np.linalg.norm(n, axis=-1, keepdims=True) + 1e-9)

    def spread(self, v):
        """Une valeur connue aux points du corps, étalée sur l'image."""
        v = np.asarray(v, 'f4')
        c = v[self.src.T[np.maximum(self.tri, 0)]]
        w = self.at if v.ndim == 1 else self.at[..., None]
        return (c * w).sum(2) * (self.on if v.ndim == 1 else self.on[..., None])

    def part(self, *names):
        """À quel point chaque endroit appartient à ces os, de 0 à 1."""
        W = self.src.weights
        return self.spread(W[:, [i for n, i in self.src.bone.items() if n.startswith(names)]].sum(1))

    def strokes(self, where, count, long, flow, seed, wide=.75, spread=.5):
        """Des poils : `count` traits, là où `where` (une valeur par point du corps) le demande, couchés dans le sens
        de `flow` (une direction par point)."""
        src, P, rng = self.src, self.P, np.random.default_rng(seed)
        T = src.T
        area = np.linalg.norm(np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]]), axis=1)
        w = area * where[T].mean(1)
        t = rng.choice(len(T), count, p=w / w.sum())
        r = np.sqrt(rng.random(count))
        s = rng.random(count)
        m = np.stack([1 - r, r * (1 - s), r * s], 1)
        kept = rng.random(count) < (where[T[t]] * m).sum(1) / np.maximum(where[T[t]].max(1), 1e-6)
        t, m = t[kept], m[kept]
        big = self.size * 2
        a, b, c = (P[T[t, k]] for k in range(3))
        ua, ub, uc = (self.uv[src.U[t, k]] * 2 for k in range(3))
        n = (self.N[T[t]] * m[..., None]).sum(1)
        d = (flow[T[t]] * m[..., None]).sum(1) + rng.normal(0, spread, (len(t), 3))
        d -= n * (d * n).sum(1, keepdims=True)
        d *= long * rng.uniform(.6, 1.2, (len(t), 1)) / (np.linalg.norm(d, axis=1, keepdims=True) + 1e-9)
        # La direction dans l'image, d'après le triangle.
        e1, e2 = b - a, c - a
        g11, g12, g22 = (e1 * e1).sum(1), (e1 * e2).sum(1), (e2 * e2).sum(1)
        h1, h2, det = (d * e1).sum(1), (d * e2).sum(1), 0
        det = g11 * g22 - g12 * g12 + 1e-12
        p, q = (h1 * g22 - h2 * g12) / det, (h2 * g11 - h1 * g12) / det
        go = (ub - ua) * p[:, None] + (uc - ua) * q[:, None]
        start = ua * m[:, :1] + ub * m[:, 1:2] + uc * m[:, 2:]
        curl = rng.normal(0, .18, len(t))[:, None]
        out = np.zeros((big, big), 'f4')
        steps = int(np.ceil(np.percentile(np.linalg.norm(go, axis=1), 95))) + 2
        ink = rng.uniform(.55, 1, len(t))
        for k in np.linspace(0, 1, steps):
            at = start + go * k + np.stack([-go[:, 1], go[:, 0]], 1) * curl * k * k
            x, y = at[:, 0] - .5, at[:, 1] - .5
            i, j = np.floor(x).astype(int), np.floor(y).astype(int)
            fx, fy = x - i, y - j
            for dx in (0, 1):
                for dy in (0, 1):
                    ok = (i + dx >= 0) & (i + dx < big) & (j + dy >= 0) & (j + dy < big)
                    v = ink * (1 - k * .6) * (fx if dx else 1 - fx) * (fy if dy else 1 - fy) * wide
                    np.maximum.at(out, (j[ok] + dy, i[ok] + dx), v[ok])
        return out.reshape(self.size, 2, self.size, 2).mean((1, 3)) * 1.6


def _along(src, P, *ways):
    """Pour chaque point du corps, le sens où descendent ses poils."""
    flow = np.zeros((len(P), 3), 'f4')
    flow[:, 1] = -1
    for names, a, b in ways:
        for side in 'LR':
            d = src.head(P, f'{b}.{side}') - src.head(P, f'{a}.{side}')
            w = src.weights[:, [i for n, i in src.bone.items() if n.startswith(names) and n.endswith(side)]].sum(1)
            flow += w[:, None] * (d / np.linalg.norm(d) - flow)
    return flow


def veins(s):
    """Un réseau de lignes, étirées dans le sens du membre."""
    src, P = s.src, s.P
    X = s.X * np.where(s.X[..., :1] < 0, np.array([-1, 1, 1.]), 1)  # le même dessin des deux côtés, à peu près
    X = X + np.where(s.X[..., :1] < 0, .37, 0)
    ways = [(('lowerarm', 'upperarm'), 'lowerarm01', 'wrist'), (('wrist', 'finger'), 'wrist', 'finger3-1'), (('lowerleg',), 'lowerleg01', 'foot')]
    total = np.zeros(X.shape[:2], 'f4')
    back = np.array([.77, .63, .06])
    outer = (s.n * np.where(s.X[..., :1] < 0, np.array([-1, 1, 1.]), 1)) @ back
    force = {
        'lowerarm': s.part('lowerarm') * .85 + s.part('upperarm02') * .5 * smooth(-.1, .5, s.n[..., 2]),
        'wrist': (s.part('wrist') + s.part('finger') * .5) * smooth(-.1, .5, outer),
        'lowerleg': s.part('lowerleg') * .3,
        'foot': s.part('foot') * smooth(.1, .6, s.n[..., 1]) * smooth(1.75, 1.4, s.X[..., 2]),
        'temple': smooth(.45, .6, np.abs(s.X[..., 0])) * smooth(7.9, 8.1, s.X[..., 1]) * smooth(8.75, 8.5, s.X[..., 1]) * smooth(.75, .95, s.X[..., 2]) * .8,
        'neck': s.part('neck') * smooth(.2, .45, np.abs(s.X[..., 0])) * smooth(.1, .4, s.n[..., 2]) * .45,
    }
    axes = {'lowerarm': ('lowerarm01', 'wrist'), 'wrist': ('wrist', 'finger3-1'), 'lowerleg': ('lowerleg01', 'foot'), 'foot': (None, np.array([0, -.3, 1.])), 'temple': (None, np.array([0, .8, -.5])), 'neck': (None, np.array([0, 1., .1]))}
    size = {'lowerarm': 2.6, 'wrist': 4.2, 'lowerleg': 1.7, 'foot': 3.6, 'temple': 6., 'neck': 2.4}
    for i, (name, amount) in enumerate(force.items()):
        a, b = axes[name]
        d = b if a is None else src.head(P, f'{b}.L') - src.head(P, f'{a}.L')
        d = d / np.linalg.norm(d)
        f = size[name]
        q = X * f
        q = q - d * (q @ d)[..., None] * .72  # étiré le long du membre
        q = q + .55 * np.stack([noise(X * f * .9 + 7 * k, 40 + i * 5 + k) for k in range(3)], -1)
        v = np.abs(noise(q + 11 * i, 20 + i))
        # L'épaisseur en points de l'image, puis des coupures : une veine plonge et réapparaît.
        line = 1 - smooth(0, .085, v)
        seen = smooth(-.25, .35, noise(X * f * .55 + 3 * i, 60 + i))
        total = np.maximum(total, line * seen * amount)
    return blur(np.clip(total, 0, 1), .8)


def beard(s):
    """Où pousse la barbe (une valeur par point du corps) : moustache, menton, joues et mâchoire."""
    P = s.P
    x, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]
    head = s.src.weights[:, [i for n, i in s.src.bone.items() if n.startswith(('head', 'jaw', 'neck'))]].sum(1) > .5
    # Les lèvres et l'intérieur de la bouche n'en ont pas.
    lips = np.sqrt((x / .3) ** 2 + ((y - 7.325) / np.where(y > 7.325, .115, .13)) ** 2)
    free = smooth(.95, 1.15, lips) * head * (z > -.05)
    face = smooth(.75, 1., z)
    moustache = smooth(7.33, 7.4, y) * smooth(7.6, 7.53, y) * smooth(.4, .3, x) * smooth(1.25, 1.4, z)
    corner = smooth(.24, .3, x) * smooth(.45, .38, x) * smooth(7.06, 7.14, y) * smooth(7.5, 7.4, y) * smooth(1.05, 1.2, z)
    chin = smooth(.4, .27, x) * smooth(7.22, 7.12, y) * smooth(6.72, 6.84, y) * smooth(.7, 1., z)
    # La ligne des joues descend de la patte, devant l'oreille, vers le coin de la bouche.
    line = np.interp(z, [.3, .55, .8, 1.1, 1.35, 1.6], [8.05, 7.95, 7.62, 7.42, 7.32, 7.25])
    under = np.interp(z, [.3, .6, .9, 1.2], [7.35, 7.1, 6.8, 6.7])
    sides = smooth(line + .06, line - .1, y) * smooth(under - .14, under + .1, y) * smooth(.36, .5, z) * smooth(.24, .36, x + (z < 1.1) * .2)
    return [np.maximum(moustache, corner * .85) * free, chin * free, sides * free * np.maximum(face, .9) * (1 - np.clip(chin, 0, 1) * .6)]


def scalp(src, P):
    """Là où poussent les cheveux : là où les coiffures sont posées."""
    X = P
    y, z = X[:, 1], X[:, 2]
    head = src.weights[:, src.bone['head']] > .5
    front = np.interp(np.abs(X[:, 0]), [0, .45, .62, .8], [8.62, 8.58, 8.3, 8.05])
    top = smooth(front - .06, front + .12, y + np.clip(.95 - z, 0, 1.2) * 1.1)
    return top * head


def freckles(s):
    rng = np.random.default_rng(5)
    P = s.P
    x, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]
    W = lambda *n: s.src.weights[:, [i for k, i in s.src.bone.items() if k.startswith(n)]].sum(1)
    cheeks = smooth(7.35, 7.6, y) * smooth(8.0, 7.86, y) * smooth(1., 1.25, z) * (W('head') > .5)
    where = cheeks * 9 + (W('head') > .5) * smooth(.7, 1.1, z) * 1.2 + W('clavicle', 'shoulder') * 1.2 + W('lowerarm') * .9 + W('wrist') * .5 + W('upperarm') * .5 + W('spine01') * .3
    T = s.src.T
    area = np.linalg.norm(np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]]), axis=1)
    w = area * where[T].mean(1)
    n = 3400
    t = rng.choice(len(T), n, p=w / w.sum())
    r, q = np.sqrt(rng.random(n)), rng.random(n)
    m = np.stack([1 - r, r * (1 - q), r * q], 1)
    at = (s.uv[s.src.U[t]] * m[..., None]).sum(1)
    out = np.zeros((s.size, s.size), 'f4')
    size = rng.gamma(2.5, .13, n) + .34
    ink = rng.uniform(.35, 1, n)
    for (u, v), a, b in zip(at, size, ink):
        x0, y0 = int(u) - 4, int(v) - 4
        X, Y = np.meshgrid(np.arange(x0, x0 + 9), np.arange(y0, y0 + 9))
        k = (X >= 0) & (X < s.size) & (Y >= 0) & (Y < s.size)
        d = np.exp(-((X + .5 - u) ** 2 + (Y + .5 - v) ** 2) / (2 * a * a)) * b
        np.maximum.at(out, (Y[k], X[k]), d[k])
    return out


def blush(s):
    """Les endroits plus roses : joues, nez, oreilles, coudes, genoux, phalanges, talons ; et un teint jamais uni."""
    x, y, z = np.abs(s.X[..., 0]), s.X[..., 1], s.X[..., 2]
    P, src = s.P, s.src
    spot = lambda at, r: np.exp(-((x - abs(at[0])) ** 2 + (y - at[1]) ** 2 + (z - at[2]) ** 2) / (2 * r * r))
    head = s.part('head')
    out = np.maximum.reduce([
        spot((.45, 7.6, 1.3), .21) * .62 * head, spot((0, 7.68, 1.68), .13) * .55 * head, spot((0, 7.02, 1.5), .13) * .3,
        smooth(.72, .84, x) * smooth(7.3, 7.6, y) * smooth(8.3, 8.1, y) * smooth(-.1, .1, z) * smooth(.75, .55, z) * .6 * head,
        spot(src.head(P, 'lowerarm01.L') + [0.05, 0, -.3], .4) * .5,
        spot(src.head(P, 'lowerleg01.L') + [0, .1, .45], .5) * .2,
        spot(src.head(P, 'foot.L') + [0, -.45, -.45], .34) * .6,
    ])
    for f in range(1, 6):
        for k in (1, 2, 3):
            out = np.maximum(out, spot(src.head(P, f'finger{f}-{k}.L'), .1) * .42)
        out = np.maximum(out, spot(src.tail(P, f'finger{f}-3.L'), .12) * .4)
    patches = .5 + .5 * noise(s.X * 1.3, 90) * .6 + noise(s.X * 3.4, 91) * .2
    return np.clip(out * .85 + np.clip(patches, 0, 1) * .2, 0, 1) * s.on


def body_hair(s):
    """Les poils des bras et des jambes, puis ceux du torse (pour une silhouette masculine)."""
    src, P = s.src, s.P
    W = lambda *n: src.weights[:, [i for k, i in src.bone.items() if k.startswith(n)]].sum(1)
    flow = _along(src, P, (('upperarm', 'lowerarm'), 'lowerarm01', 'wrist'), (('wrist',), 'wrist', 'finger3-1'), (('upperleg', 'lowerleg'), 'lowerleg01', 'foot'))
    n = s.N
    outside = np.where(P[:, :1] < 0, -1, 1) * n[:, :1]
    # Au poignet et à la cheville, ils s'éclaircissent.
    away = lambda bone, r: smooth(.15, r, np.linalg.norm(P * np.where(P[:, :1] < 0, [-1, 1, 1], 1) - src.head(P, bone), axis=1))
    limbs = away('wrist.L', 1.3) * away('foot.L', 1.6) * (W('lowerarm') * smooth(-.5, .5, outside[:, 0] + n[:, 1] * .5 - n[:, 2] * .2) + W('upperarm02') * .12 + W('lowerleg') * .95 + W('upperleg02') * .5 + W('wrist') * smooth(.2, .7, n @ np.array([0, .63, 0]) + np.abs(n[:, 0]) * .7) * .12)
    x, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]
    trunk = np.clip(1 - W('upperarm', 'lowerarm', 'wrist', 'finger', 'head', 'neck'), 0, 1) * smooth(.1, .5, n[:, 2])
    chest = trunk * smooth(1.35, .3, x) * smooth(3.7, 4.4, y) * smooth(5.95, 5.5, y)
    line = trunk * smooth(.34, .1, x) * smooth(4.6, 4.2, y) * smooth(.9, 1.1, y) * .9
    inward = flow.copy()
    inward[:, 0] = -np.sign(P[:, 0]) * .7
    return s.strokes(limbs, 30000, .13, flow, 71, wide=.6, spread=.3), s.strokes(np.maximum(chest, line), 8000, .15, inward, 72, wide=.6, spread=.6)


def height(a):
    """Les creux et les bosses, lus dans les ombres fines de la photo de peau (de 0 à 1) : une ride est plus sombre."""
    size = len(a)
    # En logarithme, une peau claire et une peau foncée se valent.
    g = np.log(.08 + a[..., 1] * .7 + a[..., 0] * .3)
    k = size / 2048
    out = np.zeros_like(g)
    for low, high, amount in ((.7, 3, .8), (3, 9, 1.25), (9, 24, .9)):
        d = blur(g, max(low * k, .3)) - blur(g, high * k)
        out += amount * .05 * np.tanh(d / .05) * high * k  # un poil ou une ombre franche ne creuse pas plus
    return out
