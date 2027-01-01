"""Quels os tiennent chaque point de la peau et des vêtements : quatre au plus, comme le veut la carte graphique.

Sur l'épaule, la hanche et le cou, le corps d'origine en demande jusqu'à huit. Garder les quatre plus forts ferait un
pli d'un centimètre entre deux points voisins qui n'en gardent pas les mêmes. On choisit donc les quatre qui suivent
le mieux les huit, sur des poses d'essai, et on recalcule leurs parts.
"""
import re

import numpy as np

MOST = 4
BIG = re.compile(r'(upperarm|upperleg|lowerarm|lowerleg)01')
# Ceux-là suivent leur voisin : le moteur ne les plie presque pas seuls.
STILL = re.compile(r'shoulder|upperarm02|upperleg02|lowerleg02|spine0[34]')


def turn(axis, angle):
    x, y, z = axis / np.linalg.norm(axis)
    K = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    return np.eye(3) + np.sin(angle) * K + (1 - np.cos(angle)) * K @ K


class Bones:
    def __init__(self, src, P, poses=8):
        rng = np.random.default_rng(1)
        heads = [src.head(P, b['name']) for b in src.bones]
        self.poses = np.zeros((poses, len(heads), 3, 4))
        for pose in self.poses:
            for k, bone in enumerate(src.bones):
                most = 1.2 if BIG.match(bone['name']) else .05 if STILL.match(bone['name']) else .3
                R = turn(rng.normal(size=3), most * rng.uniform(.5, 1))
                pose[k] = np.c_[R, heads[k] - R @ heads[k]]
                if bone['parent'] >= 0:
                    a = pose[bone['parent']]
                    pose[k] = np.c_[a[:, :3] @ pose[k][:, :3], a[:, :3] @ pose[k][:, 3] + a[:, 3]]

    def grips(self, W, at):
        """Les quatre os de chaque point, placé en `at`, et leur force en 255 parts."""
        W = W / np.maximum(W.sum(1, keepdims=True), 1e-9)
        for v in np.nonzero((W > 0).sum(1) > MOST)[0]:
            k = np.nonzero(W[v] > 0)[0]
            A = np.einsum('pkij,j->pik', self.poses[:, k], np.r_[at[v], 1]).reshape(-1, len(k))
            goal = A @ W[v, k]
            W[v] = 0
            while len(k) > MOST:
                x = min(range(len(k)), key=lambda x: shares(np.delete(A, x, 1), goal)[1])
                k, A = np.delete(k, x), np.delete(A, x, 1)
            W[v, k] = shares(A, goal)[0]
        j = np.argsort(-W, 1, kind='stable')[:, :MOST]
        w = np.round(np.take_along_axis(W, j, 1) * 255).astype(int)
        w[:, 0] += 255 - w.sum(1)
        return np.where(w > 0, j, 0).astype('u1'), w.astype('u1')


def shares(A, goal):
    """Les parts, jamais négatives et de somme 1, qui remettent le mieux le point à sa place ; et l'écart qui reste."""
    on = np.arange(A.shape[1])
    while True:
        B, m = A[:, on], len(on)
        K = np.ones((m + 1, m + 1))
        K[:m, :m] = B.T @ B + np.eye(m) * 1e-6
        K[m, m] = 0
        w = np.linalg.solve(K, np.r_[B.T @ goal, 1])[:m]
        if m == 1 or w.min() >= 0:
            break
        on = np.delete(on, w.argmin())
    out = np.zeros(A.shape[1])
    out[on] = w
    return out, float(((A @ out - goal) ** 2).sum())
