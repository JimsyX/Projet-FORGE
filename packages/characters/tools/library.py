"""Fabrique la bibliothèque du créateur de personnages (14q-3b) : corps, réglages, vêtements, os, mouvements du visage.

    python3 -I packages/characters/tools/library.py <dossier « assets » d'ara3d-data> packages/characters/data [corps|images]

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
import pictures  # noqa: E402
from lighten import decimate  # noqa: E402
from source import Source, grips, normals, proxy, triangles  # noqa: E402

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
    T, U = decimate(P, src.T, src.U, BODY, worth)
    log('corps', len(src.T), '->', len(T), 'triangles ; mains', int(hands[T].all(1).sum()), 'pieds', int(feet[T].all(1).sum()))

    # ---- la tenue ajustée, découpée dans cette peau-là
    fit = fitted.Fitted(src, P)
    made = []
    for name, field, keep, split in (('ajustee', 'both', None, 0), ('short', 'shorts', None, 0)):
        low = fitted.garment(fit.shorts, src, P, T, U, (fit.trunk > fitted.KEEP) & (fit.leg > fitted.KEEP))
        high = fitted.garment(fit.bra, src, P, T, U, fit.trunk > fitted.KEEP) if field == 'both' else None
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
        pieces.append({'kind': 'outfits', 'id': name, 'T': t, **g, 'scale': [], 'rough': .85, 'X': X, 'under': fit.under(P, high is not None), 'split': len(high['T']) if high else 0})
    # Chaque vêtement est indépendant : ils sont préparés en même temps.
    with ProcessPoolExecutor(mp_context=get_context('fork')) as pool:
        pieces += pool.map(prepare, [(kind, name) for kind, names in WEAR.items() for name in names] + [('eyes', 'eyes'), ('teeth', 'teeth')])
    log('morceaux', len(pieces))

    # Quelle que soit la tenue, la peau que la tenue ajustée cacherait n'est jamais dessinée : même si un tissu est
    # mal posé sur un corps extrême, on ne voit rien. Seul « short » laisse voir le torse (réservé aux hommes).
    for d in pieces:
        if d['kind'] == 'outfits':
            d['under'] |= fit.under(P, d['id'] != 'short')

    # ---- la peau que toutes les tenues cachent n'est jamais visible : elle n'est pas dans le fichier
    always = np.all([d['under'][T].all(1) for d in pieces if d['kind'] == 'outfits'], 0)
    T, U = T[~always], U[~always]
    log('peau jamais visible', int(always.sum()), 'triangles retirés, reste', len(T))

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

    # ---- la peau : les triangles de l'intérieur de la bouche à la fin
    inside = pictures.mouth(src, U)
    order = np.argsort(inside, kind='stable')
    T, U, inside = T[order], U[order], inside[order]

    def mesh(name, T, UV, local):
        key = np.concatenate([T.reshape(-1, 1), np.round(UV.reshape(-1, 2) * 1e6)], 1)
        q, inverse = np.unique(key, axis=0, return_inverse=True)
        w.put(name + '.v', local[q[:, 0].astype(int)].astype('<u2'))
        w.put(name + '.uv', np.stack([q[:, 1] / 1e6, 1 - q[:, 2] / 1e6], 1).astype('<f4'))
        w.put(name + '.f', inverse.ravel().astype('<u2'))

    mesh('body', T, src.uvs[U], at)
    j, k = grips(src.weights[V])
    w.put('bj', j)
    w.put('bw', k)
    meta = {
        'format': 1, 'units': FACE, 'zones': list(dict.fromkeys(s['z'] for s in sliders)), 'sliders': sliders, 'targets': targets, 'mouth': int((~inside).sum()), 'count': len(V),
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
        j, k = grips(np.clip((src.weights[d['refs'][v]] * d['share'][v][..., None]).sum(1), 0, None))
        w.put(n + '.j', j)
        w.put(n + '.k', k)
        if d.get('taut') is not None and d['taut'].any():
            w.put(n + '.t', (d['taut'][v] * 255).round().astype('u1'))
        if d['kind'] == 'teeth':
            w.put(n + '.low', (jaw(d)[v] * 255).round().astype('u1'))
        if 'under' in d:
            w.put(n + '.h', np.packbits(d['under'][T].all(1), bitorder='little'))
            # Les points à rentrer sous le tissu. La tenue ajustée n'en a pas besoin : elle est taillée dans la peau.
            if 'taut' not in d:
                u = np.zeros(src.count, bool)
                u[np.unique(T)] = d['under'][np.unique(T)]
                w.put(n + '.u', np.packbits(u[V], bitorder='little'))
        meta['pieces'].append({'k': d['kind'], 'id': d['id'], 'r': d['rough'], 'tri': len(d['T']), 'split': d.get('split', len(d['T'])), 'sc': [[int(at[a]), int(at[b]), float(c)] for a, b, c in d['scale']]})
    meta['arrays'] = w.index
    fiche = json.dumps(meta, separators=(',', ':'), ensure_ascii=False).encode()
    fiche += b' ' * (-len(fiche) % 4)
    raw = len(fiche).to_bytes(4, 'little') + fiche + bytes(w.bytes)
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
