"""Lit les données de base de MakeHuman (CC0), telles que les range le paquet npm « ara3d-data » 1.4.0.

Unité : 10 cm. Le corps est un maillage de référence, déformé par des « cibles » (des déplacements de points).
"""
import gzip
import json
import struct

import numpy as np

TYPES = {'Uint32Array': '<u4', 'Uint8Array': 'u1', 'Float32Array': '<f4', 'Uint16Array': '<u2'}
# Le squelette allégé : les os du visage, des orteils et des paumes suivent l'os utile le plus proche.
DROPPED = ('levator', 'oculi', 'orbicularis', 'oris', 'risorius', 'special', 'temporalis', 'toe', 'tongue', 'breast', 'metacarpal')


def load(path):
    """Un paquet : une fiche JSON, puis des tableaux de nombres."""
    b = gzip.decompress(open(path, 'rb').read())
    n = struct.unpack('<I', b[4:8])[0]
    h = json.loads(b[8:8 + n])
    return h['meta'], {a['name']: np.frombuffer(b, TYPES[a['type']], a['length'], 8 + n + a['offset']) for a in h['arrays']}


def triangles(arr):
    """Les faces en triangles : numéros des points, et de leurs coordonnées d'image."""
    fv, fu = arr['faceVerts'], arr['faceUVs']
    if 'faceSizes' in arr:
        n = arr['faceSizes'].astype(int)
        start = np.arange(len(n)) * 4 if len(fv) == 4 * len(n) else np.concatenate([[0], np.cumsum(n)[:-1]])
        t = [(s, s + q, s + q + 1) for s, k in zip(start, n) for q in range(1, k - 1)]
        t = np.array(t)
        return fv[t], fu[t]
    fv, fu = fv.reshape(-1, 4), fu.reshape(-1, 4)
    return np.concatenate([fv[:, [0, 1, 2]], fv[:, [0, 2, 3]]]), np.concatenate([fu[:, [0, 1, 2]], fu[:, [0, 2, 3]]])


def normals(P, T):
    N = np.zeros_like(P)
    n = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    for k in range(3):
        np.add.at(N, T[:, k], n)
    size = np.linalg.norm(N, axis=1, keepdims=True)
    return N / np.where(size == 0, 1, size)


def grips(W):
    """Les quatre os qui tiennent chaque point, et leur force en 255 parts."""
    j = np.argsort(-W, 1, kind='stable')[:, :4]
    w = np.take_along_axis(W, j, 1)
    total = w.sum(1, keepdims=True)
    w = np.round(w / np.where(total == 0, 1, total) * 255).astype(int)
    w[:, 0] += 255 - w.sum(1)
    return np.where(w > 0, j, 0).astype('u1'), w.astype('u1')


def proxy(meta, arr, P):
    """Un vêtement posé sur un corps : chaque point suit trois points de la peau."""
    ref, w, off = (arr[k].reshape(-1, 3) for k in ('refs', 'weights', 'offsets'))
    size = np.array([abs(P[a][k] - P[b][k]) / d for k, (a, b, d) in enumerate(meta['scale'])], 'f4')
    return (P[ref] * w[..., None]).sum(1) + off * size


class Source:
    def __init__(self, root):
        self.root = root
        self.meta, self.base = load(f'{root}/base.pack')
        targets, self.moves = load(f'{root}/targets.pack')
        self.targets = targets['targets']
        self.catalog = json.load(open(f'{root}/catalog.json'))
        self.count = self.meta['vertexCount']
        self.rest = self.base['positions'].reshape(-1, 3).astype('f4')
        self.uvs = self.base['uvs'].reshape(-1, 2)
        self.T, self.U = triangles({'faceVerts': self.base['faceVerts'], 'faceUVs': self.base['faceUVs']})
        self._skeleton()

    def _skeleton(self):
        bones = self.meta['bones']
        parent = {b['name']: b['parent'] for b in bones}

        def up(name):
            while name and name.startswith(DROPPED):
                name = parent[name]
            return name

        order = []

        def visit(name):
            if name in order:
                return
            if parent[name] and up(parent[name]):
                visit(up(parent[name]))
            order.append(name)

        for b in bones:
            if not b['name'].startswith(DROPPED):
                visit(b['name'])
        index = {n: i for i, n in enumerate(order)}
        by = {b['name']: b for b in bones}
        self.bones = [{'name': n, 'parent': index[up(parent[n])] if parent[n] and up(parent[n]) else -1, 'head': self.meta['joints'][by[n]['head']]} for n in order]
        self.bone = index
        follow = np.array([index[up(b['name'])] for b in bones])
        start, W = self.base['wOff'], np.zeros((self.count, len(order)), 'f4')
        owner = np.repeat(np.arange(self.count), np.diff(start[:self.count + 1].astype(int)))
        np.add.at(W, (owner, follow[self.base['wBone'][:len(owner)]]), self.base['wVal'][:len(owner)])
        self.weights = W

    def head(self, P, bone, end='head'):
        return P[self.meta['joints'][next(b[end] for b in self.meta['bones'] if b['name'] == bone)]].mean(0)

    def tail(self, P, bone):
        return self.head(P, bone, 'tail')

    def normals_of(self, P):
        return normals(P, self.T)

    def target(self, name):
        """Une cible : les points déplacés, et leur déplacement."""
        s, c, k = self.targets[name]
        i = np.cumsum(self.moves['idx'][s:s + c].astype('i8'))
        axis = lambda a: np.cumsum(self.moves[a + 'lo'][s:s + c].astype('u4') | (self.moves[a + 'hi'][s:s + c].astype('u4') << 8)).astype('<u2').astype('<i2').astype('f4')
        return i, np.stack([axis('x'), axis('y'), axis('z')], 1) * k

    def adult(self, male, ideal=.5):
        """Un corps adulte moyen, femme (0) ou homme (1)."""
        P = self.rest.copy()

        def add(name, w):
            if abs(w) > 1e-4:
                i, d = self.target(name)
                P[i] += d * w

        for g, share in (('female', 1 - male), ('male', male)):
            for r in ('caucasian', 'asian', 'african'):
                add(f'macrodetails/{r}-{g}-young', share / 3)
            add(f'macrodetails/universal-{g}-young-averagemuscle-averageweight', share)
            add(f'macrodetails/proportions/{g}-young-averagemuscle-averageweight-idealproportions', share * (2 * ideal - 1))
        return P

    def piece(self, file):
        return load(f'{self.root}/{file}')
