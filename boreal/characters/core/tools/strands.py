"""Les barbes et les cheveux en volume : des mèches et des boucles dessinées, posées sur le menton ou sur le crâne.

Rien n'est repris d'ailleurs : la forme suit la peau, et chaque mèche est tracée ici. Chaque point est attaché à trois
points de la peau : barbe et cheveux suivent donc la tête que l'on règle, et la mâchoire quand le personnage parle.
"""
import numpy as np
from PIL import Image, ImageDraw

import details
from source import normals

# L'axe de la tête : on y vise la peau, tout autour.
MIDDLE = .45
# Pour chaque barbe : sa longueur sous le menton, son épaisseur à la mâchoire, celle de la moustache, et comment sa
# longueur se partage entre le menton et les joues (petit : partout ; grand : surtout au menton).
BEARDS = {'pleine': (.36, .15, .06, .7), 'longue': (1.25, .17, .075, 1.5)}
HAIRS = ('crepus', 'boucles')
ROWS = 13


class Bag:
    """Des triangles posés sur la peau : trois points de la peau, un mélange, un écart, et la lumière de chaque point."""

    def __init__(self, src):
        self.src, self.P = src, src.adult(1)
        self.N = normals(self.P, src.T)
        self.rows = []
        self.T = []

    def point(self, at, X, uv, light):
        self.rows.append((at[0], at[1], X, uv, light / (np.linalg.norm(light) + 1e-9)))
        return len(self.rows) - 1

    def sheet(self, rows):
        for a, b in zip(rows, rows[1:]):
            for i in range(len(a) - 1):
                if None not in (a[i], a[i + 1], b[i], b[i + 1]):
                    self.T += [(a[i], b[i], a[i + 1]), (a[i + 1], b[i], b[i + 1])]

    def card(self, at, line, side, wide, cell, light):
        """Une mèche : une bande qui suit `line`, large de `wide`, avec sa case de l'image. La lumière la voit bombée."""
        u0, v0, u1, v1 = cell
        # Sa face est tournée vers la lumière qu'on lui donne : vue de dos, une surface est éclairée à l'envers.
        if np.cross(line[-1] - line[0], side) @ light(line[len(line) // 2]) < 0:
            side = -side
        rows = []
        for k, X in enumerate(line):
            t = k / (len(line) - 1)
            rows.append([self.point(at, X + side * s * wide / 2, (u0 + (u1 - u0) * (s + 1) / 2, v0 + (v1 - v0) * t), light(X) + side * s * .5) for s in (-1, 1)])
        self.sheet(rows)

    def piece(self, kind, name):
        refs, share, X, uv, light = (np.array(c) for c in zip(*self.rows))
        T = np.array(self.T)
        uv = np.stack([uv[:, 0], 1 - uv[:, 1]], 1)
        offset = X - (self.P[refs] * share[..., None]).sum(1)
        return {'kind': kind, 'id': name, 'T': T, 'UV': uv[T], 'refs': refs, 'share': share, 'offset': offset, 'light': light, 'scale': [], 'rough': .95}


class Skin:
    """Une partie de la peau, que l'on vise depuis l'intérieur de la tête."""

    def __init__(self, bag, near):
        self.P, self.N, self.T = bag.P, bag.N, bag.src.T[near[bag.src.T].all(1)]

    def hit(self, start, way):
        """Le triangle touché le plus loin (la peau du dehors), et où ; `None` s'il n'y en a pas."""
        a, b, c = (self.P[self.T[:, k]] for k in range(3))
        e, f = b - a, c - a
        h = np.cross(way, f)
        d = (e * h).sum(1)
        d = np.where(np.abs(d) < 1e-9, 1e-9, d)
        s = start - a
        u = (s * h).sum(1) / d
        q = np.cross(s, e)
        v, t = (q * way).sum(1) / d, (f * q).sum(1) / d
        ok = np.where((u >= -1e-6) & (v >= -1e-6) & (u + v <= 1 + 1e-6) & (t > .1))[0]
        if not len(ok):
            return None
        i = ok[t[ok].argmax()]
        return self.T[i], np.array([1 - u[i] - v[i], u[i], v[i]])

    def at(self, hit, V):
        return hit[1] @ V[hit[0]]


def beard(src, name):
    bag = Bag(src)
    P = bag.P
    zones = details.beard(type('S', (), {'P': P, 'src': src}))
    zone = np.maximum(zones[1], zones[2])
    near = (P[:, 1] > 6.3) & (P[:, 1] < 8.4) & (np.abs(P[:, 0]) < 1.1) & (P[:, 2] > -.4)
    # L'oreille n'en a pas : la barbe s'arrête juste devant.
    near &= (P[:, 1] < 7.3) | (P[:, 2] > np.where(np.abs(P[:, 0]) > .745, .62, .47))
    skin = Skin(bag, near)
    long, thick, lip, middle = BEARDS[name]
    rng = np.random.default_rng(3)
    light = lambda X: np.array([X[0], .12, X[2] - MIDDLE]) / (np.hypot(X[0], X[2] - MIDDLE) + 1e-9)
    wide = np.radians(89)
    columns = [column(skin, zone, angle, long, middle) for angle in np.linspace(-wide, wide, 27)]
    # Deux couches : le fond, plein ; puis des mèches écartées.
    for layer in (0, 1):
        grid = []
        for i, col in enumerate(columns):
            across = i / (len(columns) - 1)
            # Près de l'oreille, elle est fine. Aucune mèche n'a tout à fait la même longueur que sa voisine.
            depth = thick * (1 - .8 * abs(2 * across - 1) ** 5) * (.6 + .4 * layer)
            uneven = rng.uniform(-.08, .1) * long
            u = (layer + .02 + .96 * abs((across * 2 + (4 + 5 * layer) / 13) % 2 - 1)) / 3
            line = []
            for at, X, n, v, full in col or []:
                X = X + n * (.012 + depth * full) - [0, uneven * max(0, v - .3), 0]
                line.append(bag.point(at, X, (u, v * .98 + .01), light(X)))
            grid.append(line or [None] * ROWS)
        bag.sheet(list(zip(*grid)))
    # Des touffes par-dessus : elles cassent le contour, et chacune prend la lumière à sa façon.
    for _ in range(150):
        i, k = rng.integers(2, len(columns) - 2), rng.integers(1, 9)
        if not columns[i] or not columns[i][k]:
            continue
        across = i / (len(columns) - 1)
        depth = thick * (1 - .8 * abs(2 * across - 1) ** 5)
        turn = rng.normal(0, .5)
        size = rng.uniform(.8, 1.2)
        path = []
        for at, X, n, v, full in columns[i][k:k + 5]:
            s = len(path) / 4
            out = n * np.cos(turn) + np.cross([0, 1, 0], n) * np.sin(turn)
            path.append(X + n * (.012 + depth * full) + out * .05 * s ** 1.5 + np.array([out[0], -.6, out[2]]) * .05 * s)
        if len(path) < 5:
            continue
        side = np.cross([0, 1, 0], columns[i][k][2])
        side /= np.linalg.norm(side) + 1e-9
        bag.card(columns[i][k][0], path, side, .13 * size, wisp(rng), light)
    # Le bord du haut, sur les joues et autour de la bouche : de petites touffes inégales, jamais une ligne nette.
    for i in np.tile(np.arange(2, len(columns) - 2), 5):
        if not columns[i]:
            continue
        got = columns[i]
        j = i + (1 if rng.random() < .5 and columns[i + 1] else 0)
        mix = rng.random() if j != i else 0
        X = [got[k][1] * (1 - mix) + columns[j][k][1] * mix for k in range(4)]
        n = got[0][2]
        way = X[3] - X[0]
        way /= np.linalg.norm(way) + 1e-9
        top = X[0] - way * rng.uniform(.005, .05) + n * .012
        size = rng.uniform(.13, .22)
        side = np.cross(way, n)
        side = side / (np.linalg.norm(side) + 1e-9) + way * rng.normal(0, .15)
        bag.card(got[0][0], [top + way * size * s + n * (.004 + thick * .5 * s) for s in (0, .5, 1)], side, .085, wisp(rng), light)
    # La moustache : deux mèches qui partent du milieu et descendent vers les coins.
    for sign in (1, -1):
        for layer in (0, 1):
            rows = []
            for r in range(4):
                row = []
                for k in range(8):
                    x, down = -.012 + k / 7 * .425, k / 7
                    y = 7.52 - r / 3 * .135 - down ** 1.7 * .17
                    got = skin.hit(np.array([x * sign, y, 0.]), np.array([0, 0, 1.]))
                    if got is None:
                        row.append(None)
                        continue
                    puff = np.sin(np.pi * min(1, (r + .6) / 3.6)) * (1 - down ** 3 * .75)
                    n = skin.at(got, bag.N)
                    X = skin.at(got, P) + n * (.014 + lip * puff * (.6 + .4 * layer))
                    row.append(bag.point(got, X, ((layer + .02 + .3 * r / 3 + .2 * layer) / 3, .1 + down * .85), n))
                rows.append(row if sign > 0 else row[::-1])
            bag.sheet(rows)
        for _ in range(20):
            x = rng.uniform(.005, .34)
            got = skin.hit(np.array([x * sign, 7.5 - (x / .41) ** 1.7 * .15 - rng.uniform(0, .07), 0.]), np.array([0, 0, 1.]))
            if got is None:
                continue
            n, X = skin.at(got, bag.N), skin.at(got, P)
            way = np.array([sign * rng.uniform(.5, .9), -rng.uniform(.5, 1), 0]) * rng.uniform(.12, .17)
            path = [X + n * (.02 + lip * (1 - s * .5)) + way * s + n * .02 * s for s in np.linspace(0, 1, 3)]
            bag.card(got, path, np.array([-way[1], way[0], 0]) / np.linalg.norm(way), .075, wisp(rng), lambda X: n + way * 2)
    return bag.piece('beards', name)


def wisp(rng):
    """Une des quatre mèches seules, dans la troisième bande de l'image."""
    c = rng.integers(0, 4)
    u = (2 + c / 4 + .01, 2 + (c + 1) / 4 - .01)
    u = u if rng.random() < .5 else u[::-1]
    return (u[0] / 3, .01, u[1] / 3, .99)


def column(skin, zone, angle, long, middle):
    """De haut en bas : sur la peau jusqu'à la mâchoire, puis dans le vide jusqu'à la pointe."""
    way = np.array([np.sin(angle), 0, np.cos(angle)])
    ys = np.linspace(8.1, 6.62, 75)
    hits = [skin.hit(np.array([0, y, MIDDLE]), way) for y in ys]
    worth = np.array([0 if h is None else skin.at(h, zone) for h in hits])
    far = np.array([0 if h is None else (skin.at(h, skin.P) - [0, 0, MIDDLE]) @ way for h in hits])
    grown = np.where(worth > .35)[0]
    if len(grown) < 3:
        return None
    last = grown[-1]
    # Le bord de la mâchoire : là où la peau commence à rentrer vers le cou.
    first = max(g for g in [grown[0]] + [g for g, h in zip(grown[1:], grown) if g - h > 2])
    edge = first + int(np.argmax(np.where(np.arange(first, last + 1) > first + 1, far[first:last + 1] + ys[first:last + 1] * -.25, -9)))
    fall = .05 + long * max(0., np.cos(angle * .92)) ** middle
    line = []
    on = 6
    touched = np.array([i for i in range(first, last + 1) if hits[i]])
    for k in range(on):
        h = hits[touched[np.abs(touched - (first + (edge - first) * k / (on - 1))).argmin()]]
        line.append((h, skin.at(h, skin.P), skin.at(h, skin.N), k / (on - 1) * .3, (k / (on - 1)) ** .8))
    h, X, n, _, _ = line[-1]
    flat = n * [1, 0, 1]
    flat /= np.linalg.norm(flat) + 1e-9
    for k in range(1, ROWS - on + 1):
        t = k / (ROWS - on)
        # Elle tombe droit, se resserre vers le milieu et finit en pointe douce.
        at = X + [-X[0] * min(.5, long * .7) * t ** 1.5, -fall * t, (-.1 * t * t + .1 * t) * long]
        line.append((h, at, flat, .3 + .7 * t, 1 - .55 * t ** 2.5))
    return line


def hair(src, name):
    bag = Bag(src)
    P, N = bag.P, bag.N
    grown = details.scalp(src, P)
    T = src.T[(grown[src.T] > .02).any(1) & (src.weights[:, src.bone['head']][src.T] > .5).all(1)]
    centre = P[np.unique(T)].mean(0) * [0, 1, 1]
    light = lambda X: X - centre
    rng = np.random.default_rng(11)
    tight = name == 'crepus'
    high = lambda X, w: (.3 + .16 * np.clip((X[1] - centre[1]) / .7, -.4, 1) if tight else .12) * w ** .7
    # Le dessous : le crâne lui-même, un peu gonflé, d'une teinte sombre. Il bouche les trous.
    seen = {}
    for t in T:
        for v in t:
            if v not in seen:
                w = float(grown[v])
                # Il ne sort de la peau qu'un peu en arrière : le bord appartient aux petites touffes.
                X = P[v] + N[v] * (.62 * high(P[v], w) * min(1, (w - .3) / .4)) if w > .3 else P[v] - N[v] * .02
                seen[v] = bag.point((np.array([v, v, v]), np.array([1., 0, 0])), X, around(X - centre), light(X))
        bag.T.append(tuple(seen[v] for v in t))
    # Puis des touffes, également réparties, un peu penchées dans tous les sens.
    area = np.linalg.norm(np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]]), axis=1) * (grown[T].mean(1) > .12)
    spots = spread(P, T, area, 520 if tight else 420, rng)
    # Et une lisière de petites touffes, plus serrées, plaquées et inégales : sans elle, on dirait un bonnet.
    edge = np.linalg.norm(np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]]), axis=1) * (grown[T].max(1) > .1) * (grown[T].min(1) < .75)
    spots += [(t, m, True) for t, m in spread(P, T, edge, 260 if tight else 220, rng)]
    for t, m, *small in spots:
        at = (T[t], m)
        w = float(m @ grown[T[t]])
        if w < (rng.uniform(.1, .3) if small else .3):
            continue
        X, n = m @ P[T[t]], m @ N[T[t]]
        n /= np.linalg.norm(n)
        a = np.cross(n, rng.normal(size=3))
        a /= np.linalg.norm(a)
        b = np.cross(n, a)
        size = (.36 if tight else .3) * rng.uniform(.8, 1.15) * (.65 + .35 * w)
        lean = np.radians(rng.uniform(15, 60))
        if small:
            size *= .55
            lean = np.radians(rng.uniform(5, 40))
        up = b * np.cos(lean) + n * np.sin(lean)
        start = X + n * high(X, w) * (rng.uniform(.2, .5) if small else rng.uniform(.62, .85)) - up * size * .5
        c = rng.integers(0, 8)
        cell = np.array([c % 4, c // 4, c % 4 + 1, c // 4 + 1]) / 4 + [.004, .004, -.004, -.004]
        bag.card(at, [start + up * size * s + n * .05 * np.sin(np.pi * s) for s in (0, .5, 1)], a, size, cell[[0, 3, 2, 1]], light)
    return bag.piece('hair', name)


def around(way):
    """Où le dessous des cheveux prend l'image (sa moitié basse) : du front à la nuque, puis du sommet au bas."""
    x, y, z = way / np.linalg.norm(way)
    return .01 + .98 * abs(np.arctan2(x, z)) / np.pi, .51 + .48 * np.arccos(y) / np.pi * 1.3 % .48


def spread(P, T, area, count, rng):
    """`count` endroits bien écartés les uns des autres."""
    many = count * 12
    t = rng.choice(len(T), many, p=area / area.sum())
    r, s = np.sqrt(rng.random(many)), rng.random(many)
    m = np.stack([1 - r, r * (1 - s), r * s], 1)
    X = (P[T[t]] * m[..., None]).sum(1)
    kept, far = [0], np.linalg.norm(X - X[0], axis=1)
    for _ in range(count - 1):
        i = int(far.argmax())
        kept.append(i)
        far = np.minimum(far, np.linalg.norm(X - X[i], axis=1))
    return [(t[i], m[i]) for i in kept]


def beard_picture(size=512, seed=5):
    """Les mèches de la barbe, en gris (la couleur vient du réglage) : le fond, des mèches écartées, quatre mèches seules."""
    rng = np.random.default_rng(seed)
    big = size * 2
    out = Image.new('LA', (big, big), (0, 0))
    third = big // 3
    for band, count in enumerate((1000, 260)):
        tile = Image.new('LA', (third, big), (0, 0))
        draw = ImageDraw.Draw(tile)
        for i in range(count):
            top = rng.uniform(0, .05 if band == 0 else .5) * big
            end = min(1, (.62 if band == 0 else .5) + .4 * rng.random() ** .7) * big * .99
            shade = rng.uniform(100, 200) if band == 0 else rng.uniform(150, 255)
            for shift in (-third, 0, third):
                strand(draw, rng.random() * third if shift == -third else None, shift, top, end, shade, 4, big, rng)
        out.paste(tile, (band * third, 0))
    for c in range(4):
        tile = Image.new('LA', (third // 4, big), (0, 0))
        draw = ImageDraw.Draw(tile)
        w = third // 4
        clumps = rng.uniform(0, 6)
        for _ in range(46):
            x0, x1 = w * rng.uniform(.12, .88), w * (.5 + rng.normal(0, .12))
            # Les racines des bords partent plus bas : une touffe finit en pointe des deux côtés.
            y = np.linspace(abs(x0 / w - .5) * .75 + rng.uniform(0, .1), rng.uniform(.6, .99), 40) * big
            t = np.linspace(0, 1, 40)
            wave = w * .07 * np.sin(rng.random() * 6 + t * rng.uniform(5, 9))
            xs = x0 + (x1 - x0) * t ** 1.3 + wave * t
            # De petits paquets de poils clairs et sombres, et des racines dans l'ombre : même blanche, elle a du relief.
            shade = rng.uniform(180, 275) * (.85 + .15 * np.sin(clumps + x0 / w * 16))
            for k in range(39):
                draw.line((xs[k], y[k], xs[k + 1], y[k + 1]), fill=(int(min(255, shade * (.5 + .5 * min(1, y[k] / big * 2.6)))), 255), width=max(1, int(round(4 - 2.5 * t[k] ** 2))))
        out.paste(tile, (2 * third + c * w, 0))
    return out.resize((size, size), Image.Resampling.LANCZOS)


KEPT = {}


def strand(draw, x, shift, top, end, shade, wide, big, rng):
    """Une mèche qui tombe, dessinée aussi de l'autre côté du bord : l'image se répète sans couture."""
    if x is not None:
        y = np.linspace(top, end, 40)
        t = (y - top) / (end - top)
        KEPT['line'] = (x + rng.normal(0, 14) * t + rng.uniform(3, 11) * np.sin(rng.random() * 6.3 + t * rng.uniform(6, 14)) * (.3 + t), y, t)
    xs, y, t = KEPT['line']
    for k in range(39):
        light = shade * (.55 + .45 * min(1, y[k] / big * 2.2))
        draw.line((xs[k] + shift, y[k], xs[k + 1] + shift, y[k + 1]), fill=(int(light), 255), width=max(1, int(round(wide * (1.2 - t[k] ** 3 * .9)))))


def hair_picture(name, size=512, seed=7):
    """Huit touffes de boucles, puis, dans la moitié basse, le dessous : des boucles partout, dans l'ombre."""
    rng = np.random.default_rng(seed)
    big = size * 2
    out = Image.new('LA', (big, big), (0, 0))
    cell = big // 4
    tight = name == 'crepus'
    for c in range(8):
        tile = Image.new('LA', (cell, cell), (0, 0))
        count = 150 if tight else 60
        a, r = rng.random(count) * 6.3, np.sqrt(rng.random(count)) * (.34 if tight else .3) * cell
        out_ = np.stack([np.cos(a), np.sin(a)], 1)
        curls(ImageDraw.Draw(tile), out_ * r[:, None] + [cell / 2, cell * .52], out_, tight, 85, 215, rng)
        out.paste(tile, (c % 4 * cell, c // 4 * cell))
    under = Image.new('LA', (big, big // 2), (45, 255))
    count = 5200 if tight else 1500
    curls(ImageDraw.Draw(under), rng.random((count, 2)) * [big, big // 2], np.zeros((count, 2)), tight, 35, 150, rng)
    out.paste(under, (0, big // 2))
    return out.resize((size, size), Image.Resampling.LANCZOS)


def curls(draw, at, away, tight, dark, clear, rng):
    """Des boucles, du fond (sombres) vers le dessus (claires)."""
    for i, (x, y) in enumerate(at):
        turn = rng.uniform(4, 8) if tight else rng.uniform(9, 20)
        loops = rng.uniform(1.2, 2.6)
        drift = rng.normal(0, turn * 1.3, 2) + away[i] * turn * .8
        s = np.linspace(0, 1, 34)
        phase, flat, tilt = rng.random() * 6.3, rng.uniform(.45, 1), rng.random() * 3.1
        px, py = np.cos(phase + s * loops * 6.3) * turn, np.sin(phase + s * loops * 6.3) * turn * flat
        xs, ys = x + px * np.cos(tilt) - py * np.sin(tilt) + drift[0] * s, y + px * np.sin(tilt) + py * np.cos(tilt) + drift[1] * s
        for k in range(33):
            shine = (dark + (clear - dark) * i / len(at)) * (1 + .5 * np.sin(phase + s[k] * loops * 6.3 + 1))
            draw.line((xs[k], ys[k], xs[k + 1], ys[k + 1]), fill=(int(min(255, shine)), 255), width=4 if tight else 5)
