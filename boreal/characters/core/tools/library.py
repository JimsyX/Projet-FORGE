"""Fabrique la bibliothèque du créateur de personnages (14q-3b) : corps, réglages, vêtements, os, mouvements du visage.

    python3 -I boreal/characters/core/tools/library.py <dossier « assets » d'ara3d-data> boreal/characters/core/data [corps|images]

Méthodes classiques seulement (numpy, Pillow), aucune IA. Adultes seulement : les cibles d'enfant ne sont pas lues.
Les données viennent de MakeHuman (CC0) ; celles de sa communauté ne sont pas utilisées. Voir ../data/README.md.
"""
import gzip
import json
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import fitted  # noqa: E402
import nails  # noqa: E402
import pack  # noqa: E402
import pictures  # noqa: E402
import soldier  # noqa: E402
import strands  # noqa: E402
from bones import Bones  # noqa: E402
from lighten import decimate  # noqa: E402
from source import Source, normals, proxy, triangles  # noqa: E402

# Les tenues qui s'arrêtent avant la peau que l'on dessine.
SHORT = {'female_sportsuit01'}

# Les mouvements du visage que Forge sait nommer (engine-assets/src/face.rs).
SIDED = (('eye', 'closure'), ('eye', 'slit'), ('eye', 'opened-up'), ('eyebrows', 'up'), ('eyebrows', 'inner-up'), ('eyebrows', 'extern-up'), ('eyebrows', 'down'), ('nose', 'elevation'))
FACE = ['mouth-corner-puller', 'mouth-part-later', 'mouth-open', 'mouth-retraction', 'mouth-upward-retraction', 'mouth-depression', 'mouth-compression', 'mouth-pursing', 'mouth-protusion'] + [f'{a}-{s}-{b}' for a, b in SIDED for s in ('left', 'right')]
WEAR = {
    'outfits': ['female_casualsuit01', 'female_casualsuit02', 'female_elegantsuit01', 'female_sportsuit01', 'male_casualsuit01', 'male_casualsuit02', 'male_casualsuit03', 'male_casualsuit04', 'male_casualsuit05', 'male_casualsuit06', 'male_elegantsuit01', 'male_worksuit01'],
    'shoes': [f'shoes0{i}' for i in range(1, 7)],
    'hats': ['fedora01'],
    'hair': ['bob01', 'bob02', 'braid01', 'long01', 'ponytail01', 'short01', 'short02', 'short03', 'short04'],
    'eyebrows': ['eyebrow001', 'eyebrow004', 'eyebrow007', 'eyebrow009'],
    'eyelashes': ['eyelashes01', 'eyelashes04'],
}
MOST = {'outfits': 3400, 'shoes': 900, 'hats': 700, 'hair': 6000}
BODY = 12500
start = time.time()


def log(*a):
    print('%6.1f s ' % (time.time() - start), *a, flush=True)


class Writer:
    """Les tableaux de nombres, les uns après les autres ; la fiche dit où est chacun."""

    def __init__(self):
        self.bytes, self.index = bytearray(), {}

    def put(self, name, a):
        while len(self.bytes) % 4:
            self.bytes.append(0)
        a = np.ascontiguousarray(a)
        self.index[name] = [a.dtype.str[1:], len(self.bytes), int(a.size)]
        self.bytes += a.tobytes()


def covered(I, P, N, X, T):
    """Ces points de la peau sont-ils sous le tissu ? Un rayon part de chacun, vers l'extérieur."""
    O, D = P[I].astype('f8') - N[I] * .15, N[I].astype('f8')
    A = X[T[:, 0]]
    E1, E2, out = X[T[:, 1]] - A, X[T[:, 2]] - A, np.zeros(len(I), bool)
    for s in range(0, len(I), 64):
        o, d = O[s:s + 64, None], D[s:s + 64, None]
        p = np.cross(d, E2[None])
        det = (E1 * p).sum(-1)
        inv = 1 / np.where(np.abs(det) < 1e-12, 1e-12, det)
        t = o - A
        u = (t * p).sum(-1) * inv
        q = np.cross(t, E1[None])
        v, z = (d * q).sum(-1) * inv, (E2 * q).sum(-1) * inv
        out[s:s + 64] |= ((u >= -1e-3) & (v >= -1e-3) & (u + v <= 1.001) & (z > 0) & (z < .5)).any(1)
    return out


SHARED = {}


def hidden(X, t, known=()):
    """Les points de la peau cachés par ce vêtement."""
    src, P = SHARED['src'], SHARED['P']
    I = np.unique(SHARED['T'])
    I = I[P[I, 1] < SHARED['low']]
    under = np.zeros(src.count, bool)
    under[I] = covered(I, P, SHARED['N'], X.astype('f8'), t)
    if len(known):
        under[known] = True
    return under


def unseen(under, t):
    """La peau que l'on n'a pas à dessiner. Par un col, une manche ou une ceinture, on voit un peu plus loin que le
    bord du tissu : deux rangées de plus y restent."""
    out = under.copy()
    for _ in range(2):
        out[t[~out[t].all(1)]] = False
    return out


def covers(piece, t):
    """Les triangles de la peau que l'on ne dessine pas sous ce vêtement."""
    if 'never' not in piece:
        return piece['under'][t].all(1)
    return piece['never'][t].all(1) | piece['shown'][t].all(1)


def lining(piece, high, low, src, P):
    """Un haut court ou une taille basse : là où l'on verrait un trou, la tenue ajustée se voit dessous, jamais la
    peau qu'elle cache. Ailleurs, elle est rentrée sous le tissu, et presque toute retirée."""
    down = lower(piece['T'], piece['X'], src.head(P, 'upperleg01.L')[1])
    size = np.array([abs(P[a][k] - P[b][k]) / d for k, (a, b, d) in enumerate(piece['scale'])])
    for g, bottom in ((high, False), (low, True)):
        inside = (piece['under'][g['refs']] * g['share']).sum(1) > .5
        keep = ~inside
        for _ in range(2):
            keep[g['T'][keep[g['T']].any(1)]] = True
        t = g['T'][keep[g['T']].all(1)]
        plain = piece['UV'][down == bottom][0, 0]
        offset = g['offset'] * np.where(inside, -.8 if bottom else .5, 1)[:, None]
        X = (P[g['refs']] * g['share'][..., None]).sum(1) + offset
        piece['T'] = np.vstack([piece['T'], t + len(piece['X'])])
        piece['UV'] = np.vstack([piece['UV'], np.broadcast_to(plain, (len(t), 3, 2))])
        down = np.concatenate([down, np.full(len(t), bottom)])
        for key, more in (('refs', g['refs']), ('share', g['share']), ('offset', offset / size), ('X', X)):
            piece[key] = np.vstack([piece[key], more])
    order = np.argsort(down, kind='stable')
    piece['T'], piece['UV'], piece['split'] = piece['T'][order], piece['UV'][order], int((~down).sum())


def prepare(job):
    """Un vêtement (ou les yeux, les dents) du catalogue, allégé."""
    kind, name = job
    src = SHARED['src']
    if kind == 'eyes':
        file, material = src.catalog['eyeMesh'], src.catalog['eyes'][0]['material']
    else:
        it = src.catalog['teeth'][0] if kind == 'teeth' else next(x for x in src.catalog[kind] if x['id'] == name)
        file, material = it['file'], it['material']
    m, a = src.piece(file)
    whole, u = triangles(a)
    X, t = proxy(m, a, SHARED['P']), whole
    if len(t) > MOST.get(kind, 9999):
        t, u = decimate(X, t, u, MOST[kind])
    piece = {'kind': kind, 'id': name, 'T': t, 'UV': a['uvs'].reshape(-1, 2)[u], 'refs': a['refs'].reshape(-1, 3).astype(int), 'share': a['weights'].reshape(-1, 3), 'offset': a['offsets'].reshape(-1, 3), 'scale': m['scale'], 'rough': material.get('roughness', .8), 'X': X}
    if kind in ('outfits', 'shoes'):
        piece['under'] = hidden(X, whole, a['deleteVerts'])
    elif kind == 'eyes':
        piece['T'], piece['UV'] = lighter(piece, 700)
    elif kind == 'teeth':
        front(piece, 3000)
    return piece


def main(assets, out, only=''):
    src = Source(assets)
    P = (src.adult(0) + src.adult(1)) / 2
    if only != 'corps':
        log('images : %.2f Mo' % (pictures.make(src, P, fitted.Fitted(src, P), f'{out}/images') / 1e6))
    if only == 'images':
        return
    N = normals(P, src.T)
    skin = np.unique(src.T)
    top = P[skin][:, 1].max()

    # ---- le corps : plus de triangles là où on regarde (visage, bouche, mains, pieds)
    moving = np.zeros(src.count)
    for u in FACE:
        i, d = src.target(f'expression/units/caucasian/{u}')
        np.maximum.at(moving, i, np.abs(d).max(1))
    part = lambda *names: src.weights[:, [i for n, i in src.bone.items() if n.startswith(names)]].sum(1)
    worth = 1 + np.clip(moving / .05, 0, 1) * 60
    worth[P[:, 1] > top - 2.6] *= 4
    hands, feet = part('finger', 'wrist') > .5, (part('foot') > .5) & (P[:, 2] > .55)
    worth[hands] *= 7
    worth[feet] *= 7
    pocket = pictures.mouth(src)
    worth[np.unique(src.T[pocket])] *= 5
    # Sous une bretelle, la peau garde ses petits triangles : un grand y laisserait une encoche.
    fit = fitted.Fitted(src, P)
    worth[fit.strap(P)] *= 400
    # Les ongles ont leur propre image : chaque coin a sa place à lui, et l'allègement ne déplace donc aucun point.
    plate, place = nails.find(src.adult(1), src.T)
    first = len(src.uvs)
    uvs, U = np.vstack([src.uvs, place.reshape(-1, 2)]), src.U.copy()
    U[plate] = first + np.arange(len(plate) * 3).reshape(-1, 3)
    T, U = decimate(P, src.T, U, BODY, worth)
    log('corps', len(src.T), '->', len(T), 'triangles ; mains', int(hands[T].all(1).sum()), 'pieds', int(feet[T].all(1).sum()))

    # ---- la tenue ajustée et le maillot de bain, découpés dans cette peau-là
    made, cuts = [], {'ajustee': (fit.bra, fit.shorts), 'short': (None, fit.shorts), 'bikini': (fit.swim_top, fit.briefs), 'slip': (None, fit.briefs)}
    for name, (top_cut, low_cut) in cuts.items():
        swim = name in ('bikini', 'slip')
        low = fitted.garment(low_cut, src, P, T, U, (fit.trunk > fitted.KEEP) & (fit.leg > fitted.KEEP), fine=swim)
        high = fitted.garment(top_cut, src, P, T, U, fit.trunk > fitted.KEEP, (.05, .4) if swim else (.1, .8), swim) if top_cut else None
        made.append((name, high, low))
        log('tenue', name, 'haut', len(high['T']) if high else 0, 'bas', len(low['T']))

    low_neck = src.head(P, 'neck01')[1] + .9
    SHARED.update(src=src, P=P, N=N, T=T, low=low_neck)
    pieces = []
    for name, high, low in made:
        both = [x for x in (high, low) if x]
        shift, t = 0, []
        for g in both:
            t.append(g['T'] + shift)
            shift += len(g['refs'])
        g = {k: np.vstack([x[k] for x in both]) for k in ('refs', 'share', 'offset', 'UV')}
        g['taut'] = np.concatenate([x['taut'] for x in both])
        t = np.vstack(t)
        X = (P[g['refs']] * g['share'][..., None]).sum(1) + g['offset']
        pieces.append({'kind': 'outfits', 'id': name, 'T': t, **g, 'scale': [], 'rough': .85, 'X': X, 'under': fit.under(P, *cuts[name]), 'split': len(high['T']) if high else 0})
    # Les barbes et les cheveux en volume, dessinés par nos outils.
    for piece in [strands.beard(src, name) for name in strands.BEARDS] + [strands.hair(src, name) for name in strands.HAIRS]:
        piece['X'] = (P[piece['refs']] * piece['share'][..., None]).sum(1) + piece['offset']
        pieces.append(piece)
        log('mèches', piece['id'], len(piece['T']), 'triangles')
    # La tenue et le casque de 1944.
    uniform = soldier.Uniform(src, P, decimate).piece(MOST['outfits'])
    uniform['under'] = hidden(*uniform.pop('first'))
    pieces += [uniform, soldier.helmet(src, P)]
    log('soldat', len(uniform['T']), 'triangles, dont', len(uniform['T']) - uniform['gear'], "d'équipement ; casque", len(pieces[-1]['T']))
    # Chaque vêtement est indépendant : ils sont préparés en même temps.
    with ProcessPoolExecutor(mp_context=get_context('fork')) as pool:
        pieces += pool.map(prepare, [(kind, name) for kind, names in WEAR.items() for name in names] + [('eyes', 'eyes'), ('teeth', 'teeth')])
    pieces.append({**next(d for d in pieces if d['id'] == soldier.SHOES), 'id': soldier.BOOTS})
    log('morceaux', len(pieces))

    # Quelle que soit la tenue, la peau que la tenue ajustée cacherait n'est jamais dessinée : même si un tissu est
    # mal posé sur un corps extrême, on ne voit rien. Le short, le slip et le maillot cachent ce que leur propre
    # découpe couvre ; ceux qui laissent voir le torse sont réservés aux hommes.
    for d in pieces:
        if d['id'] in SHORT:
            lining(d, *made[0][1:], src, P)
        if d['kind'] == 'outfits':
            d['never'] = fit.under(P, *cuts.get(d['id'], cuts['ajustee']))
            d['shown'] = d['under'] if 'taut' in d else unseen(d['under'], T)
            d['under'] |= d['never']

    # ---- garder aussi la peau qui serait cachée par toutes les tenues : l'éditeur peut montrer le corps nu.
    always = np.zeros(len(T), bool)
    T, U = T[~always], U[~always]
    log('peau conservée pour la nudité', len(T), 'triangles')

    # ---- seuls les points utiles de la peau sont gardés
    use = set(np.unique(T).tolist())
    for d in pieces:
        d['v'] = np.unique(d['T'])
        use |= set(np.unique(d['refs'][d['v']]).tolist())
        for a, b, _ in d['scale']:
            use |= {int(a), int(b)}
    for b in src.bones:
        use |= {int(x) for x in b['head']}
    V = np.array(sorted(use))
    at = np.full(src.count, -1)
    at[V] = np.arange(len(V))
    log('points', len(V), 'sur', src.count)

    w = Writer()
    w.put('base', src.rest[V].astype('<f4'))
    targets = []

    def target(names, name, dense=False):
        D = np.zeros((src.count, 3), 'f4')
        for n in names:
            i, d = src.target(n)
            D[i] += d
        D = D[V]
        most = float(np.abs(D).max()) or 1.
        if dense:
            # Chaque point, en 16 bits : l'écart au point d'avant, octets faibles puis octets forts (se compresse bien).
            a = np.round(D / most * 16383).astype('<i2').T.ravel()
            e = np.diff(a, prepend=np.int16(0)).astype('<i2').view('u1').reshape(-1, 2)
            w.put('t:' + name, np.concatenate([e[:, 0], e[:, 1]]))
        else:
            i = np.where(np.abs(D).max(1) > max(2e-4, most / 254))[0]
            w.put('i:' + name, i.astype('<u2'))
            w.put('t:' + name, np.round(D[i] / most * 127).astype('i1'))
        targets.append([name, int(dense), round(most, 6)])

    for g in ('female', 'male'):
        for d in ('young', 'old'):
            for r in ('caucasian', 'asian', 'african'):
                target([f'macrodetails/{r}-{g}-{d}'], f'{r}-{g}-{d}', True)
            for m in ('min', 'average', 'max'):
                for f in ('min', 'average', 'max'):
                    target([f'macrodetails/universal-{g}-{d}-{m}muscle-{f}weight'], f'u-{g}-{d}-{m}-{f}', True)
            for h in ('min', 'max'):
                target([f'macrodetails/height/{g}-{d}-averagemuscle-averageweight-{h}height'], f'h-{g}-{d}-{h}', True)
            target([f'macrodetails/proportions/{g}-{d}-averagemuscle-averageweight-idealproportions'], f'p-{g}-{d}-ideal', True)
    for u in FACE:
        target([f'expression/units/caucasian/{u}'], 'e:' + u)

    sliders = []
    for zone, rows in json.load(open(f'{HERE}/sliders.json')).items():
        for sid, label, less, more in rows:
            base, _, pair = sid.partition(' ')
            lo, hi = pair.split('|') if pair else ('decr', 'incr')
            sides = lambda x: [x] + ([x.replace('/r-', '/l-')] if '/r-' in x else [])
            key = base.split('/')[-1].removeprefix('r-') + ('' if not pair or 'decr' in pair else '-' + hi)
            one = zone == 'visage'
            target([base] if one else sides(f'{base}-{hi}'), '+' + key)
            if not one:
                target(sides(f'{base}-{lo}'), '-' + key)
            sliders.append({'k': key, 'z': zone, 'l': label, 'a': less, 'b': more, 'lo': not one})
    log('réglages', len(sliders), 'cibles', len(targets))

    # ---- la peau, puis les ongles, puis l'intérieur de la bouche
    nail = U[:, 0] >= first
    group = np.where(nail, 1, 2 * pictures.mouth(src, np.where(nail[:, None], 0, U)))
    order = np.argsort(group, kind='stable')
    T, U, group = T[order], U[order], group[order]
    log('ongles', int((group == 1).sum()), 'triangles')

    def mesh(name, T, UV, local):
        key = np.concatenate([T.reshape(-1, 1), np.round(UV.reshape(-1, 2) * 1e6)], 1)
        q, inverse = np.unique(key, axis=0, return_inverse=True)
        w.put(name + '.v', local[q[:, 0].astype(int)].astype('<u2'))
        w.put(name + '.uv', np.stack([q[:, 1] / 1e6, 1 - q[:, 2] / 1e6], 1).astype('<f4'))
        w.put(name + '.f', inverse.ravel().astype('<u2'))

    mesh('body', T, uvs[U], at)
    hold = Bones(src, P)
    j, k = hold.grips(src.weights[V], P[V])
    w.put('bj', j)
    w.put('bw', k)
    meta = {
        'format': 1, 'units': FACE, 'zones': list(dict.fromkeys(s['z'] for s in sliders)), 'sliders': sliders, 'targets': targets, 'nails': int((group < 1).sum()), 'mouth': int((group < 2).sum()), 'count': len(V),
        'bones': [{'n': b['name'], 'p': b['parent'], 'v': [int(x) for x in at[b['head']]]} for b in src.bones], 'pieces': [],
    }
    thigh = src.head(P, 'upperleg01.L')[1]
    for d in pieces:
        n, v = f"{d['kind']}:{d['id']}", d['v']
        local = np.full(len(d['refs']), -1)
        local[v] = np.arange(len(v))
        if d['kind'] == 'outfits' and 'split' not in d:
            low = lower(d['T'], d['X'], thigh)
            o = np.argsort(low, kind='stable')
            d['T'], d['UV'], d['split'] = d['T'][o], d['UV'][o], int((~low).sum())
        mesh(n, d['T'], d['UV'], local)
        w.put(n + '.r', at[d['refs'][v]].astype('<u2'))
        w.put(n + '.w', d['share'][v].astype('<f4'))
        w.put(n + '.o', d['offset'][v].astype('<f4'))
        j, k = hold.grips(np.clip((src.weights[d['refs'][v]] * d['share'][v][..., None]).sum(1), 0, None), d['X'][v])
        w.put(n + '.j', j)
        w.put(n + '.k', k)
        if d.get('taut') is not None and d['taut'].any():
            w.put(n + '.t', (d['taut'][v] * 255).round().astype('u1'))
        if 'light' in d:
            w.put(n + '.n', (d['light'][v] * 127).round().astype('i1'))
        if d['kind'] == 'teeth':
            w.put(n + '.low', (jaw(d)[v] * 255).round().astype('u1'))
        if 'under' in d:
            w.put(n + '.h', np.packbits(covers(d, T), bitorder='little'))
            if d['kind'] == 'outfits':
                covered = covers(d, T)
                halves = (d['T'][:d['split']], d['T'][d['split']:d.get('gear', len(d['T']))])
                under_halves = [hidden(d['X'], triangles) if len(triangles) else np.zeros(src.count, bool) for triangles in halves]
                for suffix, under_half in zip(('.ht', '.hb'), under_halves):
                    w.put(n + suffix, np.packbits(covered & under_half[T].all(1), bitorder='little'))
            # Les points à rentrer sous le tissu. La tenue de sport n'en a pas besoin : elle est taillée dans la peau.
            # Le bord échancré d'un maillot, lui, passe au milieu de grands triangles de peau.
            if d['id'] not in ('ajustee', 'short'):
                u = np.zeros(src.count, bool)
                u[np.unique(T)] = d['under'][np.unique(T)]
                w.put(n + '.u', np.packbits(u[V], bitorder='little'))
                if d['kind'] == 'outfits':
                    for suffix, under_half in zip(('.ut', '.ub'), under_halves):
                        split = np.zeros(src.count, bool)
                        points = np.unique(T)
                        split[points] = d['under'][points] & under_half[points]
                        w.put(n + suffix, np.packbits(split[V], bitorder='little'))
        meta['pieces'].append({'k': d['kind'], 'id': d['id'], 'r': d['rough'], 'tri': len(d['T']), 'split': d.get('split', len(d['T'])), **({'gear': d['gear']} if 'gear' in d else {}), 'sc': [[int(at[a]), int(at[b]), float(c)] for a, b, c in d['scale']]})
    meta['arrays'] = w.index
    fiche = json.dumps(meta, separators=(',', ':'), ensure_ascii=False).encode()
    fiche += b' ' * (-len(fiche) % 4)
    raw = len(fiche).to_bytes(4, 'little') + fiche + bytes(w.bytes)
    # Rangé au plus serré (format 2), le seul que Forge lit.
    raw = pack.pack(*pack.read(raw))
    os.makedirs(out, exist_ok=True)
    with open(f'{out}/corps.bin', 'wb') as f:
        f.write(gzip.compress(raw, 9, mtime=0))
    log('corps.bin : %.2f Mo, %.2f Mo une fois ouvert' % (os.path.getsize(f'{out}/corps.bin') / 1e6, len(raw) / 1e6))


def lighter(d, most):
    """Allège un morceau qui a déjà ses coordonnées d'image par coin de triangle."""
    flat = d['UV'].reshape(-1, 2)
    uvs, u = np.unique(np.round(flat, 6), axis=0, return_inverse=True)
    t, u = decimate(d['X'], d['T'], u.reshape(-1, 3), most)
    return t, uvs[u]


def front(d, most):
    """Les dents : le côté qu'on ne voit jamais est retiré, puis elles sont allégées."""
    X, t = d['X'], d['T']
    n = np.cross(X[t[:, 1]] - X[t[:, 0]], X[t[:, 2]] - X[t[:, 0]])
    keep = n[:, 2] / (np.linalg.norm(n, axis=1) + 1e-9) > -.35
    d['T'], d['UV'] = t[keep], d['UV'][keep]
    d['T'], d['UV'] = lighter(d, most)


def groups(T, count):
    """Les morceaux séparés d'une forme."""
    own = np.arange(count)
    while True:
        least = own[T].min(1)
        before = own.copy()
        for k in range(3):
            np.minimum.at(own, T[:, k], least)
        if (own == before).all():
            return own


def lower(T, X, thigh):
    """Le bas d'une tenue (pantalon, jupe) : les morceaux de tissu sous la taille."""
    own = groups(T, len(X))[T[:, 0]]
    low = np.zeros(len(T), bool)
    for c in np.unique(own):
        q = own == c
        y = X[np.unique(T[q])][:, 1]
        low[q] = y.max() < thigh + 1.6 and y.min() < thigh - 1
    return low


def jaw(d):
    """1 : une dent du bas, qui suit la mâchoire ; 0 : une dent du haut."""
    own, y = groups(d['T'], len(d['X'])), d['X'][:, 1]
    out, top = np.zeros(len(y)), y.max()
    for c in np.unique(own):
        s = own == c
        out[s] = float(y[s].mean() < top - .15) if s.sum() < 200 else np.clip((top - .17 - y[s]) / .09, 0, 1)
    return out


if __name__ == '__main__':
    main(*sys.argv[1:4])
