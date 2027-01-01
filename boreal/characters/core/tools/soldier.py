"""La tenue d'un soldat américain de 1944 (14q-3c-3) : veste de campagne, pantalon dans les guêtres, ceinturon à dix
poches, bretelles, gourde, et casque M1.

En clair : la veste à quatre poches et le pantalon viennent de MakeHuman (CC0). On ferme la veste, on l'allonge, on la
serre à la taille, on rentre le pantalon. Le reste est dessiné ici, posé par calcul sur ces formes : aucune photo,
aucune IA, et aucun insigne d'unité.
"""
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from details import blur
from fitted import smooth
from source import proxy, triangles

OUTFIT, HELMET, BOOTS = 'soldat1944', 'casque1944', 'brodequins1944'
FROM, SHOES = 'male_casualsuit05', 'shoes01'  # les modèles de MakeHuman
WAIST, HEM = 1.93, -1.15  # la taille et le bas de la veste
CALF = -4.95  # le haut des guêtres
GEAR = 512  # l'image de l'équipement

# Où est chaque dessin dans l'image de l'équipement : gauche, haut, largeur, hauteur.
SHEET = {'belt': (0, 0, 512, 46), 'strap': (0, 48, 512, 30), 'pouch': (0, 82, 96, 120), 'plain': (98, 82, 30, 120), 'canteen': (130, 82, 120, 130), 'aid': (252, 82, 120, 90), 'brass': (376, 82, 60, 60), 'iron': (440, 82, 60, 60), 'legging': (0, 216, 512, 296)}


# ---------------------------------------------------------------- outils

def cast(origin, direction, X, T, far=True):
    """La distance du triangle le plus lointain (ou le plus proche) touché par chaque rayon ; `nan` : aucun."""
    a, e, f = X[T[:, 0]], X[T[:, 1]] - X[T[:, 0]], X[T[:, 2]] - X[T[:, 0]]
    out = np.full(len(origin), np.nan)
    for i, (o, d) in enumerate(zip(origin, direction)):
        h = np.cross(d, f)
        det = (e * h).sum(1)
        with np.errstate(divide='ignore', invalid='ignore'):
            s = o - a
            u = (s * h).sum(1) / det
            q = np.cross(s, e)
            v = (q @ d) / det
            t = (f * q).sum(1) / det
            hit = t[(np.abs(det) > 1e-12) & (u >= -1e-6) & (v >= -1e-6) & (u + v <= 1 + 1e-6) & (t > 1e-4)]
        if len(hit):
            out[i] = hit.max() if far else hit.min()
    return out


def turn(a, b):
    return a[..., 0] * b[..., 1] - a[..., 1] * b[..., 0]


def taut(angle, radius):
    """Une sangle tendue : l'enveloppe convexe d'un contour donné par ses rayons (en angle)."""
    ok = ~np.isnan(radius)
    p = np.stack([np.cos(angle[ok]), np.sin(angle[ok])], 1) * radius[ok][:, None]
    order = np.lexsort((p[:, 1], p[:, 0]))
    p = p[order]

    def half(points):
        chain = []
        for q in points:
            while len(chain) > 1 and turn(chain[-1] - chain[-2], q - chain[-2]) <= 0:
                chain.pop()
            chain.append(q)
        return chain[:-1]

    hull = np.array(half(p) + half(p[::-1]))
    a, b = hull, np.roll(hull, -1, 0)
    out = np.zeros(len(angle))
    for i, t in enumerate(angle):
        d = np.array([np.cos(t), np.sin(t)])
        den = turn(d, b - a)
        with np.errstate(divide='ignore', invalid='ignore'):
            r, s = turn(a, b - a) / den, turn(a, d) / den
        r = r[(s >= -1e-9) & (s <= 1 + 1e-9) & (r > 0)]
        out[i] = r.max()
    return out


class Shape:
    """Une forme que l'on dessine : des points, leur place dans l'image, des triangles."""

    def __init__(self):
        self.X, self.T, self.UV, self.rigid = [], [], [], []

    def points(self, X, rigid=None):
        first = len(self.X)
        self.X += [np.asarray(x, float) for x in X]
        # Un objet dur ne se déforme pas : tous ses points suivent le même endroit du corps.
        self.rigid += [rigid] * len(X)
        return first

    def face(self, corners, uv):
        for k in range(1, len(corners) - 1):
            self.T.append([corners[0], corners[k], corners[k + 1]])
            self.UV.append([uv[0], uv[k], uv[k + 1]])

    def grid(self, X, UV, close=False, rigid=None):
        """Une nappe de points, rangée par rangée. `UV` a une colonne de plus quand la nappe fait le tour."""
        rows, cols = len(X), len(X[0])
        at = self.points([x for row in X for x in row], rigid)
        for i in range(rows - 1):
            for j in range(cols if close else cols - 1):
                k = (j + 1) % cols
                self.face([at + i * cols + j, at + i * cols + k, at + (i + 1) * cols + k, at + (i + 1) * cols + j], [UV[i][j], UV[i][j + 1], UV[i + 1][j + 1], UV[i + 1][j]])


def place(name, size=GEAR):
    """Une fonction : de 0–1 dans un dessin, à sa place dans l'image (l'axe vertical monte)."""
    x, y, w, h = SHEET[name]
    m = 1.5
    return lambda u, v: (float(x + m + u * (w - 2 * m)) / size, 1 - float(y + m + (1 - v) * (h - 2 * m)) / size)


def nearest(X, P, T):
    """Pour chaque point, le triangle de la peau le plus proche : ses trois points et leurs parts."""
    A, B, C = P[T[:, 0]], P[T[:, 1]], P[T[:, 2]]
    ab, ac = B - A, C - A
    d00, d01, d11 = (ab * ab).sum(1), (ab * ac).sum(1), (ac * ac).sum(1)
    den = np.where(np.abs(d00 * d11 - d01 * d01) < 1e-12, 1e-12, d00 * d11 - d01 * d01)
    middle = (A + B + C) / 3
    refs, share = np.zeros((len(X), 3), int), np.zeros((len(X), 3))
    for i, x in enumerate(X):
        close = np.argpartition(((middle - x) ** 2).sum(1), 40)[:40]
        ap = x - A[close]
        d20, d21 = (ap * ab[close]).sum(1), (ap * ac[close]).sum(1)
        v = (d11[close] * d20 - d01[close] * d21) / den[close]
        w = (d00[close] * d21 - d01[close] * d20) / den[close]
        s = np.clip(np.stack([1 - v - w, v, w], 1), 0, None)
        s /= s.sum(1, keepdims=True)
        far = ((A[close] * s[:, :1] + B[close] * s[:, 1:2] + C[close] * s[:, 2:] - x) ** 2).sum(1)
        k = far.argmin()
        refs[i], share[i] = T[close[k]], s[k]
    return refs, share


# ---------------------------------------------------------------- la tenue

def bump(x, a, b, c, d):
    """0 avant a, 1 de b à c, 0 après d."""
    return smooth(a, b, x) * (1 - smooth(c, d, x))


class Uniform:
    def __init__(self, src, P, reduce):
        self.src, self.P = src, P
        item = next(x for x in src.catalog['outfits'] if x['id'] == FROM)
        self.meta, a = src.piece(item['file'])
        self.whole, u = triangles(a)
        self.X0 = proxy(self.meta, a, P)
        self.dropped = a['deleteVerts']
        self.refs, self.share = a['refs'].reshape(-1, 3).astype(int), a['weights'].reshape(-1, 3).astype(float)
        self.uvs = a['uvs'].reshape(-1, 2)
        self.size = np.array([abs(P[i][k] - P[j][k]) / d for k, (i, j, d) in enumerate(self.meta['scale'])])
        part = lambda *names: src.weights[:, [i for n, i in src.bone.items() if n.startswith(names)]].sum(1)
        arms, head = part('upperarm', 'lowerarm', 'wrist', 'finger', 'clavicle', 'shoulder'), part('head')
        self.trunk = src.T[(part('upperarm', 'lowerarm', 'wrist', 'finger')[src.T].max(1) < .5) & (head[src.T].max(1) < .5)]
        self.sleeve = (arms[self.refs] * self.share).sum(1)

        own = self.groups(self.whole)
        kinds = {c: self.X0[np.unique(self.whole[own == c])] for c in np.unique(own)}
        low = [c for c, x in kinds.items() if x[:, 1].min() < -5]
        jacket = max((c for c in kinds if c not in low), key=lambda c: (own == c).sum())
        collar = [c for c, x in kinds.items() if x[:, 1].min() > 3 and c != jacket]
        self.of = np.where(np.isin(own, low), 3, np.where(own == jacket, 0, np.where(np.isin(own, collar), 1, 2)))
        self.X = self.X0.astype(float).copy()
        self.close()
        self.lengthen()
        self.cinch()
        self.shirt()
        self.gear = Shape()
        self.belt()
        first = len(self.gear.X)
        self.straps()
        self.strap = np.arange(first, len(self.gear.X))
        self.leggings()
        self.reduce = reduce
        self.u = u

    def groups(self, T):
        own = np.arange(len(self.X0))
        while True:
            least, before = own[T].min(1), own.copy()
            for k in range(3):
                np.minimum.at(own, T[:, k], least)
            if (own == before).all():
                return own[T[:, 0]]

    def points_of(self, *kinds):
        out = np.zeros(len(self.X), bool)
        out[np.unique(self.whole[np.isin(self.of, kinds)])] = True
        return out

    def close(self):
        """Les deux bords de la veste se rejoignent sous les revers ; au-dessus, le col reste ouvert."""
        X, body = self.X, self.points_of(0)
        front = body & (X[:, 2] > .4) & (np.abs(X[:, 0]) < 1.3) & (self.sleeve < .3)
        ys = np.linspace(-.3, 3.4, 24)
        for side in (1, -1):
            f = front & (self.X0[:, 0] * side > 0)
            gap = np.array([np.min(np.abs(X[f & (np.abs(X[:, 1] - y) < .22)][:, 0]), initial=9) for y in ys])
            gap = np.where(gap > 1, np.interp(ys, ys[gap < 1], gap[gap < 1]), gap)
            y, x = X[f][:, 1], X[f][:, 0] * side
            g = (np.interp(y, ys, gap) + (.14 if side > 0 else -.02)) * (1 - smooth(2.7, 3.5, y))
            X[f, 0] = side * (x - g * np.clip(1 - (x - g) / (1.3 - g), 0, 1))
            # Le pan gauche passe sur le droit.
            if side > 0:
                X[f, 2] += .035 * (1 - smooth(.0, .35, x - g)) * (1 - smooth(2.7, 3.5, y))

    def shirt(self):
        """La chemise ne se voit que par le col : ailleurs elle est retirée, et rentrée près des revers."""
        X, v = self.X, np.where(self.points_of(2))[0]
        ahead = np.tile([0., 0, 1], (len(v), 1))
        jacket = self.whole[np.isin(self.of, (0, 1))]
        behind = np.zeros(len(X), bool)
        behind[v] = ~np.isnan(cast(X[v] - ahead * .35, ahead, X, jacket)) & (X[v, 2] > .5)
        self.bare = behind[self.whole].all(1) & (self.of == 2)
        X[behind, 2] -= .10

    def lengthen(self):
        X, cloth = self.X, self.points_of(0, 2) & (self.sleeve < .3)
        y = X[:, 1]
        start, end = WAIST - .35, y[self.points_of(0) & (self.sleeve < .3)].min()
        k = (start - HEM) / (start - end)
        low = cloth & (y < start)
        self.low = low
        X[low, 1] = start - (start - y[low]) * k
        # Le bas s'évase un peu, et passe toujours devant le pantalon.
        middle = np.array([0, 0, .1])
        away = X[low] - middle
        X[low] += away * [1, 0, 1] * (.10 * smooth(start, HEM, X[low, 1]))[:, None]

    def center(self, y):
        """Le milieu du corps à cette hauteur."""
        return np.stack([np.zeros_like(y), y, np.full_like(y, .12)], 1)

    def around(self, y, angle, T, X=None, far=True):
        """Le rayon de la forme, à cette hauteur, dans chaque direction (0 : devant ; un quart de tour : à sa gauche)."""
        y = np.broadcast_to(y, angle.shape).astype(float)
        d = np.stack([np.sin(angle), np.zeros_like(angle), np.cos(angle)], 1)
        return cast(self.center(y), d, self.X if X is None else X, T, far)

    def torso(self, *kinds):
        """Les triangles du buste, sans les manches."""
        t = self.whole[np.isin(self.of, kinds)]
        return t[(self.sleeve[t] < .45).all(1) & (np.abs(self.X[t][:, :, 0]) < 2.4).all(1)]

    def cinch(self):
        """La veste est serrée à la taille par le ceinturon."""
        X = self.X
        f = self.points_of(0, 2) & (self.sleeve < .3)
        y = X[:, 1]
        amount = bump(y, WAIST - 1.2, WAIST - .2, WAIST + .2, WAIST + 1.1) * f
        q = np.where(amount > .01)[0]
        a = np.arctan2(X[q, 0], X[q, 2] - .12)
        skin = self.around(y[q], a, self.trunk, self.P)
        # Une poche et le tissu qui est derrière rentrent d'autant : elle garde son épaisseur.
        r = self.around(y[q], a, self.torso(0), far=False)
        r = np.where(np.isnan(r), np.hypot(X[q, 0], X[q, 2] - .12), r)
        goal = np.where(np.isnan(skin), r, np.minimum(r, skin + .13 + (r - skin) * .22))
        k = 1 + (goal / r - 1) * amount[q]
        X[q, 0] *= k
        X[q, 2] = .12 + (X[q, 2] - .12) * k

    # -------- l'équipement

    def belt(self):
        g, n = self.gear, 72
        angle = np.linspace(-np.pi, np.pi, n, endpoint=False)
        T = self.torso(0, 2)
        low, high = WAIST - .26, WAIST + .26
        r = np.max([taut(angle, self.around(y, angle, T)) for y in (low, WAIST, high)], 0) + .045
        self.ring = lambda a: np.interp(a, angle, r, period=2 * np.pi)
        at = lambda a, y, out=0.: np.stack([np.sin(a) * (self.ring(a) + out), np.broadcast_to(y, np.shape(a)), .12 + np.cos(a) * (self.ring(a) + out)], -1)
        # La longueur le long du ceinturon, depuis la boucle.
        fine = np.linspace(0, np.pi, 400)
        arc = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(at(fine, 0.), axis=0), axis=1))])
        self.angle = lambda s: np.sign(s) * np.interp(np.abs(s), arc, fine)
        half = arc[-1]
        some = np.linspace(-np.pi, np.pi, 33)[:-1]
        P, rows = place('belt'), []
        ends = np.append(some, np.pi)
        u = np.interp(np.abs(ends), fine, arc) / half
        profile = [(low + .02, -.035, 0), (low, .0, .03), (high, .0, .97), (high - .02, -.035, 1)]
        g.grid([at(some, y, o) for y, o, _ in profile], [[P(k, v) for k in u] for _, _, v in profile], close=True)

        def frame(s, out=0., heights=()):
            a = float(self.angle(s))
            # Ce qui pend au ceinturon reste devant la veste, même là où elle s'évase.
            wide = [self.around(y, np.array([a - .25, a, a + .25]), T).max() for y in heights]
            out += max(0., max(wide, default=0.) - float(self.ring(a)))
            d = at(np.array([a - .02, a + .02]), 0.)
            side = (d[1] - d[0]) / np.linalg.norm(d[1] - d[0])
            return at(np.array(a), 0., out), side, np.cross(np.array([0, 1., 0]), side) * -1

        # Dix poches à chargeurs, cinq de chaque côté de la boucle.
        for side in (-1, 1):
            for i in range(5):
                self.box(frame(side * (.62 + i * .70)), .32, low - .17, high + .10, .25, 'pouch')
        self.buckle(frame(0.))
        # La trousse de secours, devant à gauche ; la gourde, derrière à droite.
        self.box(frame(1.72, .02, (WAIST - .5, WAIST - 1)), .42, low - .80, low - .13, .22, 'aid')
        self.canteen(frame(-3.35, -.04, (WAIST - .6, WAIST - 1.2, WAIST - 1.6)))

    def box(self, frame, w, low, high, deep, image):
        """Une poche de toile pleine : bombée, le rabat devant."""
        g, (at, side, out) = self.gear, frame
        out = out if np.dot(out, at - [0, at[1], .12]) > 0 else -out
        P, Q = place(image), place('plain')
        h = high - low
        profile = [(0, 0, 0), (.06, .72, .05), (.35, 1, .35), (.68, .98, .68), (.90, .72, .90), (1, .06, 1)]
        name = f'{image}{at.round(2)}'
        cols = [(-1, .0), (-.88, 1.), (0, 1.1), (.88, 1.), (1, .0)]
        X = [[at + side * w * c + out * deep * d * k + [0, low + h * y, 0] for c, k in cols[1:4]] for y, d, _ in profile]
        g.grid(X, [[P(.5 + c * .5, v) for c in (-1, 0, 1)] for _, _, v in profile], rigid=name)
        for c, sign in ((cols[1][0], -1), (cols[3][0], 1)):
            edge = [at + side * w * c + out * deep * d + [0, low + h * y, 0] for y, d, _ in profile]
            back = [at + side * w * sign + [0, low + h * y, 0] for y, _, _ in profile]
            row = [back, edge] if sign < 0 else [edge, back]
            X = [[row[0][k], row[1][k]] for k in range(len(profile))]
            g.grid(X, [[Q(0, v), Q(1, v)] for _, _, v in profile], rigid=name)

    def buckle(self, frame):
        g, (at, side, out) = self.gear, frame
        out = np.array([0, 0, 1.])
        P = place('brass')
        for x in (-.14, .14):
            X = [[at + side * (x + dx) + out * dz + [0, WAIST + y, 0] for dx, dz in ((-.13, .0), (-.10, .05), (.10, .05), (.13, .0))] for y in (-.25, .25)]
            g.grid(X, [[P(u, v) for u in (0, .15, .85, 1)] for v in (0, 1)], rigid='buckle')

    def canteen(self, frame):
        g, (at, side, out) = self.gear, frame
        out = out if np.dot(out, at - [0, at[1], .12]) > 0 else -out
        P, n = place('canteen'), 14
        top, low = WAIST - .30, WAIST - 1.62
        rows, uv = [], []
        for v, w, d in ((0, .30, .10), (.04, .42, .20), (.2, .50, .27), (.55, .50, .28), (.8, .44, .24), (.93, .26, .17), (1, .13, .11)):
            y = low + (top - low) * v
            a = np.linspace(-np.pi, np.pi, n, endpoint=False)
            # Une gourde a la forme d'un haricot : le dos suit la hanche.
            rows.append([at + side * np.sin(t) * w + out * (.20 + d * np.sign(np.cos(t)) * abs(np.cos(t)) ** .7) + [0, y, 0] for t in a])
            uv.append([P(.5 + .5 * np.sin(t) * (w / .5) if abs(t) < np.pi / 2 + .01 else .5 + .5 * np.sin(t) * (w / .5), v) for t in np.append(a, np.pi)])
        g.grid(rows, uv, close=True, rigid='canteen')
        base = g.points(rows[0], 'canteen')
        g.face([base + k for k in range(n)][::-1], [P(.5, .02)] * n)

    def straps(self):
        """Les bretelles : tendues du ceinturon à l'épaule, puis dans le dos."""
        g, T = self.gear, self.torso(0, 1, 2)
        shoulder = self.whole[np.isin(self.of, (0, 1)) & (np.abs(self.X[self.whole][:, :, 0]) < 2.2).all(1)]
        P = place('strap')
        for sign in (-1, 1):
            phi = np.linspace(-1.05, np.pi + 1.35, 92)
            # De côté : large à l'épaule, plus serré dans le dos.
            x = np.interp(phi, [-1.05, .5, 1.5, 2.2, np.pi + 1.15], [.88, 1.12, 1.30, 1.10, .40])
            edges = []
            for e in (-1, 1):
                origin = np.stack([sign * (x + e * .16), np.full_like(phi, 3.9), np.full_like(phi, -.05)], 1)
                d = np.stack([np.zeros_like(phi), np.sin(phi), np.cos(phi)], 1)
                r = cast(origin, d, self.X, shoulder)
                r = taut(phi, r) + .045
                edges.append(origin + d * r[:, None])
            # Elle s'arrête au ceinturon ; ses points sont ensuite répartis régulièrement.
            keep = np.minimum(edges[0][:, 1], edges[1][:, 1]) > WAIST - .02
            a, b = (e[keep] for e in edges[::sign])
            long = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff((a + b) / 2, axis=0), axis=1))])
            u = np.linspace(0, 1, 25)
            even = lambda e: np.stack([np.interp(u * long[-1], long, e[:, k]) for k in range(3)], 1)
            a, b = even(a), even(b)
            g.grid([[p, q] for p, q in zip(a, b)], [[P(k, 0), P(k, 1)] for k in u])

    def leggings(self):
        """Les guêtres de toile, lacées sur le côté : du mollet au-dessus de la chaussure. Le pantalon y est rentré."""
        g, src, n = self.gear, self.src, 20
        boots = next(x for x in src.catalog['shoes'] if x['id'] == SHOES)
        m, a = src.piece(boots['file'])
        S, s = proxy(m, a, self.P), triangles(a)[0]
        ankle, knee = src.head(self.P, 'foot.L'), src.head(self.P, 'lowerleg01.L')
        P = place('legging')
        angle = np.linspace(-np.pi, np.pi, n, endpoint=False)
        X, legs = self.X, self.points_of(3)
        for sign in (1, -1):
            flip = np.array([sign, 1, 1])
            leg = src.T[(self.P[src.T][:, :, 0] * sign > .3).all(1) & (self.P[src.T][:, :, 1] < -3).all(1)]
            boot = s[(S[s][:, :, 0] * sign > 0).all(1)]
            axis = lambda y: ankle + (knee - ankle) * ((y - ankle[1]) / (knee[1] - ankle[1]))[:, None]

            def radius(y):
                y = np.broadcast_to(y, angle.shape).astype(float)
                o = axis(y) * flip
                d = np.stack([np.sin(angle) * sign, np.zeros_like(angle), np.cos(angle)], 1)
                r = np.fmax(cast(o, d, self.P, leg), cast(o, d, S, boot))
                return o, d, np.fmin(r, 1.15)

            rows, uv = [], []
            # Le bas remonte sur le cou-de-pied.
            bottom = -7.72 + .30 * smooth(.2, 1, np.cos(angle))
            for v in (0, .05, .13, .24, .38, .54, .70, .85, 1):
                y = bottom + (CALF - bottom) * v
                o, d, r = radius(y)
                r = taut(angle, np.where(np.isnan(r), np.nanmedian(r), r)) + .06 + .16 * (1 - smooth(.08, .36, v))
                rows.append(o + d * r[:, None])
                uv.append([P(k / n, v) for k in range(n + 1)])
                if v == 1:
                    top = r
            if sign < 0:
                # L'autre jambe est tournée dans l'autre sens ; le laçage reste à l'extérieur.
                rows = [np.roll(r[::-1], 1, 0) for r in rows]
                uv = [[(P(1 - k / n, 0)[0], row[k][1]) for k in range(n + 1)] for row in uv]
            g.grid(rows, uv, close=True)
            # ---- le pantalon : serré dans la guêtre, bouffant juste au-dessus
            q = np.where(legs & (X[:, 0] * sign > 0) & (X[:, 1] < CALF + 1.6))[0]
            o = axis(X[q, 1]) * flip
            dx, dz = (X[q, 0] - o[:, 0]) * sign, X[q, 2] - o[:, 2]
            r = np.hypot(dx, dz)
            hold = np.interp(np.arctan2(dx, dz), angle, top, period=2 * np.pi) - .05
            y = X[q, 1]
            # Il retombe un peu sur le haut de la guêtre.
            full = np.maximum(r, hold + .17)
            goal = np.where(y < CALF + .3, hold - .12 + .29 * smooth(CALF - .22, CALF + .1, y), hold + .17 + (full - hold - .17) * smooth(CALF + .3, CALF + 1.4, y))
            X[q, 0], X[q, 2] = o[:, 0] + dx * sign * goal / r, o[:, 2] + dz * goal / r
        self.tucked = CALF - .30

    # -------- le tout

    def piece(self, most):
        X, src, P = self.X, self.src, self.P
        T, u, of = self.whole, self.u, self.of
        # Ce que la veste fermée et les guêtres cachent n'est pas gardé.
        y = X[T][:, :, 1]
        keep = ~self.bare & ~((of == 2) & (y.max(1) < 2.6)) & ~((of == 3) & (y.max(1) < self.tucked))
        T, u, of = T[keep], u[keep], of[keep]
        T, u = self.reduce(X, T, u, most)
        low = np.zeros(len(X), bool)
        low[np.unique(self.whole[self.of == 3])] = True
        bottom = low[T[:, 0]]
        order = np.argsort(bottom, kind='stable')
        T, u = T[order], u[order]
        refs, share = self.refs.copy(), self.share.copy()
        # La veste allongée suit les hanches et les cuisses, là où elle est maintenant.
        moved = np.where(np.linalg.norm(X - self.X0, axis=1) > .02)[0]
        refs[moved], share[moved] = nearest(X[moved], P, self.trunk)
        G = np.array(self.gear.X)
        gr, gs = nearest(G, P, self.trunk)
        # Les bretelles suivent la veste elle-même. Forge les pose ensuite dessus, pour chaque corps (`lay`, src/body.ts).
        cloth = np.where(self.points_of(0, 1) & (self.sleeve < .45))[0]
        for i in self.strap:
            j = cloth[((X[cloth] - G[i]) ** 2).sum(1).argmin()]
            gr[i], gs[i] = refs[j], share[j]
        for name in {r for r in self.gear.rigid if r}:
            q = np.array([r == name for r in self.gear.rigid])
            gr[q], gs[q] = nearest(G[q].mean(0)[None], P, self.trunk)
        t = np.vstack([T, np.array(self.gear.T) + len(X)])
        uv = np.vstack([self.uvs[u], np.array(self.gear.UV)])
        refs, share, X = np.vstack([refs, gr]), np.vstack([share, gs]), np.vstack([X, G])
        offset = (X - (P[refs] * share[..., None]).sum(1)) / self.size
        return {'kind': 'outfits', 'id': OUTFIT, 'T': t, 'UV': uv, 'refs': refs, 'share': share, 'offset': offset, 'scale': self.meta['scale'], 'rough': .9, 'X': X, 'split': int((~bottom).sum()), 'gear': len(T), 'first': (self.X0, self.whole, self.dropped)}


# ---------------------------------------------------------------- le casque

def helmet(src, P):
    """Le casque M1 : une coque d'acier, son bord, l'intérieur sombre, et la jugulaire de cuir sur la visière."""
    head = src.weights[:, src.bone['head']] > .9
    skin = np.unique(src.T)
    q = skin[head[skin]]
    H = P[q]
    top = q[H[:, 1].argmax()]
    back = q[H[:, 2].argmin()]
    upper = q[(H[:, 1] > H[:, 1].max() - .75)]
    front = upper[P[upper][:, 2].argmax()]
    wide = {s: upper[(P[upper][:, 0] * s).argmax()] for s in (1, -1)}
    cz = (P[front][2] + P[back][2]) / 2
    rx, rz = abs(P[wide[1]][0]) + .27, (P[front][2] - P[back][2]) / 2 + .34
    peak = P[top][1] + .30
    n, g = 32, Shape()
    angle = np.linspace(-np.pi, np.pi, n, endpoint=False)
    c = np.cos(angle)
    # Le bord : haut devant, il couvre le haut des oreilles, et descend sur la nuque.
    rim = P[top][1] - np.interp(c, [-1, -.5, 0, .55, 1], [1.24, 1.22, 1.12, .90, .80])
    region = {'shell': (0, .30, 1, 1), 'inside': (0, 0, .5, .14), 'leather': (.5, 0, 1, .14), 'web': (0, .15, .5, .28), 'edge': (.5, .15, 1, .28)}

    def uv(name, a, b):
        x0, y0, x1, y1 = region[name]
        return (x0 + (x1 - x0) * (.02 + .96 * a), y0 + (y1 - y0) * (.03 + .94 * b))

    def shell(v, out=0.):
        """v : 0 au bord, 1 au sommet."""
        flat = (1 - v ** 2.35) ** (1 / 1.95) if v < 1 else 0.
        flare = .055 * (1 - smooth(0, .16, v)) + .10 * np.clip(c, 0, 1) ** 3 * (1 - smooth(0, .22, v)) + .03 * np.clip(-c, 0, 1) ** 2 * (1 - smooth(0, .2, v))
        x = np.sin(angle) * ((rx + out) * flat + flare)
        z = cz + c * ((rz + out) * flat + flare) + .04 * np.clip(c, 0, 1) * flat
        y = rim + (peak + out - rim) * v
        return np.stack([x, y, z], 1)

    steps = [0, .035, .12, .25, .40, .56, .71, .84, .94]
    rows = [shell(v) for v in steps]
    # L'image de la coque part du sommet et s'étale jusqu'au bord : ni couture, ni étirement.
    side = np.array([r[0] for r in rows] + [[0, peak, cz]])
    long = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(side, axis=0), axis=1))])
    away = 1 - long / long[-1]
    over = lambda i: [uv('shell', .5 + .5 * away[i] * np.sin(t), .5 + .5 * away[i] * np.cos(t)) for t in np.append(angle, np.pi)]
    g.grid(rows, [over(i) for i in range(len(rows))], close=True)
    crown = g.points([[0, peak, cz]])
    last = len(g.X) - 1 - n
    for k in range(n):
        g.face([last + k, last + (k + 1) % n, crown], [over(len(rows) - 1)[k], over(len(rows) - 1)[k + 1], uv('shell', .5, .5)])
    # Le bord roulé, puis l'intérieur : la doublure est sombre.
    edge = [shell(0), shell(0) - [0, .02, 0] - np.stack([np.sin(angle), 0 * c, c], 1) * .045, shell(.05, -.07)]
    g.grid(edge[::-1], [[uv('edge', k / n, 1 - j / 2) for k in range(n + 1)] for j in range(3)], close=True)
    lined = [shell(v, -.07) for v in (.05, .3, .55)]
    g.grid(lined[::-1], [[uv('inside', k / n, j / 2) for k in range(n + 1)] for j in range(3)], close=True)
    # La jugulaire de cuir de la doublure, posée sur la visière.
    some = np.abs(angle) < 1.45
    a, b = shell(.10, .022)[some], shell(.155, .022)[some]
    m = some.sum()
    g.grid([a, b], [[uv('leather', k / (m - 1), j) for k in range(m)] for j in range(2)])
    X = np.array(g.X)
    # Une coque d'acier ne se déforme pas : tous ses points suivent les mêmes trois points du crâne, et sa taille celle de la tête.
    three = [int(front), int(wide[1]), int(wide[-1])]
    refs = np.tile(three, (len(X), 1))
    share = np.full((len(X), 3), 1 / 3)
    ear = q[np.abs(P[q][:, 1] - (P[top][1] - 1.1)).argmin()]
    scale = [[int(wide[1]), int(wide[-1]), float(abs(P[wide[1]][0] - P[wide[-1]][0]))], [int(top), int(ear), float(P[top][1] - P[ear][1])], [int(front), int(back), float(P[front][2] - P[back][2])]]
    return {'kind': 'hats', 'id': HELMET, 'T': np.array(g.T), 'UV': np.array(g.UV), 'refs': refs, 'share': share, 'offset': X - (P[refs] * share[..., None]).sum(1), 'scale': scale, 'rough': .8, 'X': X}


# ---------------------------------------------------------------- les images

def _noise(shape, seed, soft=0.):
    a = np.random.default_rng(seed).normal(0, 1, shape).astype('f4')
    if soft:
        a = blur(a, soft)
        a = a / a.std()
    return a


def _canvas(w, h, color, seed, step=3):
    """Une toile de coton : ses fils, ses usures."""
    y, x = np.mgrid[:h, :w]
    k = 1 + .035 * np.sin(x * 2 * np.pi / step) * np.sin(y * 2 * np.pi / step) + .025 * _noise((h, w), seed) + .045 * _noise((h, w), seed + 1, 9)
    return np.array(color, 'f4') * k[..., None]


def _spread(a, sure):
    """Étend un dessin au-delà de ses morceaux sûrs, de proche en proche."""
    out, done = a * sure, sure.copy()
    for r in (1, 2, 4, 8):
        w = blur(sure, r)
        near = np.where(w > .02, blur(a * sure, r) / np.maximum(w, .02), 0)
        out, done = np.where((done == 0) & (w > .02), near, out), np.where(w > .02, 1, done)
    return np.where(done > 0, out, a)


def cloth_picture(src):
    """La veste et le pantalon : le dessin de MakeHuman, sans les rayures de la chemise ni l'usure du jean."""
    a = np.asarray(Image.open(f'{src.root}/textures/outfit_{FROM}_dye.jpg').convert('L')).astype('f4')
    n = a.shape[0]
    y, x = np.mgrid[:n, :n] / n
    # Le bord de chaque morceau est repris de l'intérieur du tissu : sinon une ligne sombre et dentelée suit les coutures.
    sure = np.asarray(Image.fromarray(((a > 120) * 255).astype('u1')).filter(ImageFilter.MinFilter(5)), 'f4') / 255
    a, piece = _spread(a, sure), a > 84
    # Sous les poches, la veste d'origine a des trous noirs.
    hole = (y > .67) & (x > .60) & (a < 84) & (blur(piece.astype('f4'), 40) > .45)
    a = np.where(blur(hole.astype('f4'), 4) > .02, 192, a)
    legs = piece & (y > .55) & (x < .60)
    wool = 176 + (blur(a, 2) - blur(a, 26)) * .55
    a = np.where(legs, np.clip(wool, 90, 235), a)
    # Une laine serrée : de fines diagonales.
    fine = np.sin((x + y) * n * 2 * np.pi / 5) * 3.5
    a = np.where(legs, a + fine, a)
    shirt = np.zeros_like(piece)
    for x0, y0, x1, y1 in ((.58, 0, .69, .31), (.83, .25, .96, .56), (0, .12, .158, .167), (0, .175, .21, .23), (.60, .55, .81, .64)):
        shirt |= (x > x0) & (x < x1) & (y > y0) & (y < y1)
    a = np.where(shirt, 150 + (blur(a, 9) - 150) * .12, a)
    a = np.where(~legs & ~shirt & piece, 196 + (a - 196) * 1.45, a)
    a += _noise(a.shape, 3) * 3 + _noise(a.shape, 5, 14) * 4
    # Le fond, et l'adresse imprimée dans un coin, prennent la couleur du tissu : un bord mal caché ne se voit pas.
    a = np.where(~piece & ~shirt | (y < .03) & (x > .8), 188, a)
    rgb = np.stack([a] * 3, -1)
    rgb[shirt] *= np.array([1.0, .86, .62], 'f4')
    return Image.fromarray(np.clip(rgb, 0, 255).astype('u1'))


def gear_picture():
    k = 2
    im = Image.new('RGB', (GEAR * k, GEAR * k), (120, 108, 78))
    khaki, dark, olive = (158, 142, 100), (112, 100, 68), (122, 118, 82)

    def patch(name, color, seed, draw=None, step=3):
        x, y, w, h = (v * k for v in SHEET[name])
        a = _canvas(w, h, color, seed, step)
        # Les bords sont plus sombres : l'ombre des coutures.
        yy, xx = np.mgrid[:h, :w]
        near = np.minimum(np.minimum(xx, w - 1 - xx) if name not in ('belt', 'strap', 'legging') else 1e9, np.minimum(yy, h - 1 - yy))
        a *= (1 - .38 * np.exp(-near / (5 * k)))[..., None]
        p = Image.fromarray(np.clip(a, 0, 255).astype('u1'))
        if draw:
            draw(ImageDraw.Draw(p), w, h, p)
        im.paste(p, (x, y))

    def ribs(d, w, h, p):
        a = np.asarray(p).astype('f4')
        y = np.arange(h)[:, None, None]
        p.paste(Image.fromarray(np.clip(a * (1 + .10 * np.sin(y * 2 * np.pi / (5 * k))), 0, 255).astype('u1')))
        for i in range(24):
            for v in (.2, .8):
                cx, cy = (i + .5) * w / 24, v * h
                d.ellipse([cx - 4 * k, cy - 3 * k, cx + 4 * k, cy + 3 * k], outline=(70, 60, 36), fill=(40, 34, 22), width=k)

    def stitch(d, points, color=(214, 200, 158)):
        for (x0, y0), (x1, y1) in zip(points, points[1:]):
            n = max(1, int(np.hypot(x1 - x0, y1 - y0) / (3 * k)))
            for i in range(n):
                a, b = i / n, (i + .55) / n
                d.line([x0 + (x1 - x0) * a, y0 + (y1 - y0) * a, x0 + (x1 - x0) * b, y0 + (y1 - y0) * b], fill=color, width=1)

    def snap(d, x, y, r=5):
        r *= k
        d.ellipse([x - r - k, y - r, x + r, y + r + k * 1.5], fill=(66, 56, 34))
        d.ellipse([x - r, y - r, x + r, y + r], fill=(116, 98, 52), outline=(84, 70, 38))
        d.ellipse([x - r * .55, y - r * .65, x + r * .15, y + r * .05], fill=(186, 166, 108))

    def flap(at, points):
        def draw(d, w, h, p):
            line = [(0, at * h), (w * .5, at * h + 5 * k), (w, at * h)]
            d.line([(x, y + 3 * k) for x, y in line], fill=(74, 64, 42), width=4 * k)
            d.line(line, fill=(186, 170, 126), width=k)
            stitch(d, [(x, y - 5 * k) for x, y in line])
            stitch(d, [(5 * k, 0), (5 * k, h)]), stitch(d, [(w - 5 * k, 0), (w - 5 * k, h)])
            for x, y in points:
                snap(d, x * w, y * h)
        return draw

    def canteen(d, w, h, p):
        d.line([(w / 2, 0), (w / 2, h)], fill=(96, 84, 54), width=4 * k)
        stitch(d, [(w / 2 - 4 * k, 0), (w / 2 - 4 * k, h)]), stitch(d, [(w / 2 + 4 * k, 0), (w / 2 + 4 * k, h)])
        line = [(0, .16 * h), (w * .3, .34 * h), (w * .7, .34 * h), (w, .16 * h)]
        d.line([(x, y + 3 * k) for x, y in line], fill=(74, 64, 42), width=4 * k)
        d.line(line, fill=(186, 170, 126), width=k)
        snap(d, .33 * w, .26 * h, 6), snap(d, .67 * w, .26 * h, 6)

    def legging(d, w, h, p):
        # Le laçage est au quart de tour : à l'extérieur de la jambe. Le milieu de l'image est devant.
        x = .75 * w
        d.rectangle([x - 13 * k, 0, x + 13 * k, h], fill=(124, 110, 76))
        d.line([(x + 13 * k, 0), (x + 13 * k, h)], fill=(70, 60, 40), width=3 * k)
        d.line([(x - 13 * k, 0), (x - 13 * k, h)], fill=(92, 80, 54), width=2 * k)
        rows = [i * h / 9 + h / 18 for i in range(9)]
        for y in rows:
            for s in (-1, 1):
                d.ellipse([x + s * 9 * k - 4 * k, y - 4 * k, x + s * 9 * k + 4 * k, y + 4 * k], fill=(46, 38, 24), outline=(150, 130, 78), width=k)
            d.line([(x - 9 * k, y), (x + 9 * k, y)], fill=(206, 192, 150), width=3 * k)
        for a, b in zip(rows, rows[1:]):
            d.line([(x + 9 * k, a), (x - 9 * k, b)], fill=(196, 182, 140), width=3 * k)
        for u in (.25, .5):
            d.line([(u * w, 0), (u * w, h)], fill=(118, 104, 70), width=2 * k)
            stitch(d, [(u * w + 4 * k, 0), (u * w + 4 * k, h)])
        stitch(d, [(0, 6 * k), (w, 6 * k)]), stitch(d, [(0, h - 7 * k), (w, h - 7 * k)])

    def metal(color):
        def draw(d, w, h, p):
            a = np.array(color, 'f4') * (.8 + .5 * np.exp(-((np.mgrid[:h, :w][0] / h - .35) / .18) ** 2) + .03 * _noise((h, w), 9))[..., None]
            p.paste(Image.fromarray(np.clip(a, 0, 255).astype('u1')))
            d.rectangle([0, 0, w - 1, h - 1], outline=tuple(int(c * .45) for c in color), width=3 * k)
        return draw

    patch('belt', khaki, 1, ribs)
    patch('strap', olive, 5, lambda d, w, h, p: (stitch(d, [(0, 4 * k), (w, 4 * k)]), stitch(d, [(0, h - 5 * k), (w, h - 5 * k)])))
    patch('pouch', khaki, 9, flap(.52, [(.5, .43)]))
    patch('plain', dark, 13)
    patch('canteen', olive, 17, canteen)
    patch('aid', olive, 21, flap(.55, [(.5, .44)]))
    patch('brass', khaki, 25, metal((112, 94, 52)))
    patch('iron', khaki, 29, metal((96, 94, 86)))
    patch('legging', (172, 156, 114), 33, legging)
    return im.resize((GEAR, GEAR), Image.LANCZOS)


def boots_picture(src):
    """Un cuir de service, plus sombre que la chaussure de ville d'origine."""
    a = np.asarray(Image.open(f'{src.root}/textures/outfit_{SHOES}.jpg').convert('RGB').resize((256, 256), Image.LANCZOS)).astype('f4')
    grey = a.mean(-1, keepdims=True)
    return Image.fromarray(np.clip((grey + (a - grey) * .62) * (.66, .64, .60), 0, 255).astype('u1'))


def helmet_picture():
    """L'acier peint, granuleux (du liège était mêlé à la peinture), un peu usé."""
    n = 512
    y, x = np.mgrid[:n, :n] / n
    a = np.ones((n, n, 3), 'f4') * (86, 86, 62)
    a *= (1 + .10 * _noise((n, n), 41, 1.1) + .05 * _noise((n, n), 42, 22))[..., None]
    v = 1 - y
    shell = v > .29
    r = np.hypot((x - .5) / .5, (v - .65) / .35)
    # Des éclats clairs près du bord, là où la peinture part.
    chip = np.clip((_noise((n, n), 43, 2.2) - 2.1) * 1.6, 0, 1) * smooth(.72, .98, r) * shell
    a += (np.array((142, 138, 122), 'f4') - a) * (chip * .8)[..., None]
    for name, (x0, y0, x1, y1), color in (('inside', (0, 0, .5, .145), (58, 52, 38)), ('leather', (.5, 0, 1, .145), (84, 50, 30)), ('web', (0, .145, .5, .29), (150, 134, 94)), ('edge', (.5, .145, 1, .29), (70, 70, 52))):
        q = (x >= x0) & (x < x1) & (v >= y0) & (v < y1)
        k = 1 + .05 * _noise((n, n), len(name), 1.2)
        if name == 'leather':
            t = (v - y0) / (y1 - y0)
            k = k * (1 - .45 * np.exp(-np.minimum(t, 1 - t) / .10)) * (1 + .15 * np.exp(-((t - .5) / .2) ** 2))
        a[q] = (np.array(color, 'f4') * k[..., None])[q]
    return Image.fromarray(np.clip(a, 0, 255).astype('u1')).resize((256, 256), Image.LANCZOS)
