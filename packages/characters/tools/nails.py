"""Les ongles : le corps de MakeHuman en a vingt, modelés mais fondus dans la peau. Ce fichier les retrouve."""
import numpy as np

SIDE = .26 / 400
# Côté gauche : un point au-dessus de l'ongle, la direction du dessus, puis le milieu et les demi-tailles de l'ongle,
# relevés sur un dessin de 400 points de côté (« SIDE » : la taille d'un de ces points). Le côté droit est son miroir.
HANDS = {
    'finger1': ((4.45, 2.0, 3.35), (-.51, .72, .47), 220, 165, 110, 102),
    'finger2': ((5.2, 1.52, 3.72), (.72, .37, .58), 195, 118, 90, 106),
    'finger3': ((5.49, 1.24, 3.51), (.85, .4, .35), 197, 165, 78, 96),
    'finger4': ((5.64, 1.11, 3.19), (.89, .32, .32), 201, 152, 92, 106),
    'finger5': ((5.58, 1.18, 2.77), (.96, .14, .23), 187, 192, 68, 52),
}
FEET = {
    'toe1': ((1.755, -7.97, 2.037), (0, .9, .43), 200, 200, 125, 100),
    'toe2': ((1.96, -7.98, 2.01), (0, .95, .3), 213, 285, 84, 66),
    'toe3': ((2.13, -8.0, 1.98), (0, .96, .29), 190, 194, 60, 52),
    'toe4': ((2.27, -8.0, 1.84), (0, .92, .4), 197, 205, 62, 42),
    'toe5': ((2.41, -8.02, 1.72), (0, .92, .4), 195, 187, 54, 48),
}


def find(P, T):
    """Pour un corps d'homme adulte moyen : les triangles des ongles, et la place de leurs coins dans l'image d'un
    ongle (de 0 à 1 ; le bas est la racine, le haut le bord libre)."""
    half = len(T) // 2
    assert (T[:half, 0] == T[half:, 0]).all() and (T[:half, 2] == T[half:, 1]).all(), 'des carrés coupés en deux'
    quad = np.concatenate([T[:half], T[half:, 2:]], 1)
    X = P[quad]
    n = np.cross(X[:, 2] - X[:, 0], X[:, 3] - X[:, 1])
    n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-12
    middle = X.mean(1)
    chosen, places = [], []
    for name, (at, up, x, y, wide, long) in {**HANDS, **FEET}.items():
        for mirror in (1, -1):
            flip = np.array([mirror, 1, 1.])
            up_ = np.array(up) / np.linalg.norm(up)
            along = np.array([0, 0, 1.]) if name in FEET else np.array([.05, -.24, .17])
            along = along - up_ * (along @ up_)
            along /= np.linalg.norm(along)
            side = np.cross(up_, along)
            here = np.array(at) + side * (x - 200) * SIDE + along * (y - 200) * SIDE
            d = middle * flip - here
            u, v = d @ side / (wide * SIDE), d @ along / (long * SIDE)
            corners = X * flip - here
            across, down = np.ptp(corners @ side, axis=1) / (wide * SIDE), np.ptp(corners @ along, axis=1) / (long * SIDE)
            # Autour de l'ongle, la peau fait un bourrelet : des carrés étroits, qui n'en font pas partie.
            fold = ((np.abs(u) > .55) & (across < .3)) | ((v < -.6) & (down < .24))
            fits = (u ** 4 + v ** 4 < 1) & ((n * flip) @ up_ > .6) & (np.abs(d @ up_) < .12) & ~fold
            i = _plate(np.where(fits)[0], quad, n, middle, np.linalg.norm(d, axis=1))
            chosen.append(i)
            c = corners[i]
            places.append(np.stack([c @ side / (wide * SIDE), c @ along / (long * SIDE)], -1) * .46 + .5)
    i, place = np.concatenate(chosen), np.clip(np.concatenate(places), 0, 1)
    return np.concatenate([i, i + half]), np.concatenate([place[:, [0, 1, 2]], place[:, [0, 2, 3]]])


def _plate(i, quad, n, middle, far):
    """D'un seul tenant autour du milieu, sans les languettes du bord."""
    inside = set(i.tolist())
    edges = {}
    for q in inside:
        for k in range(4):
            edges.setdefault(tuple(sorted((quad[q][k], quad[q][(k + 1) % 4]))), []).append(q)
    near = {q: set() for q in inside}
    for pair in edges.values():
        # On ne passe pas un creux : c'est là que l'ongle s'arrête.
        if len(pair) == 2 and (n[pair[0]] @ n[pair[1]] > .97 or (middle[pair[1]] - middle[pair[0]]) @ n[pair[0]] < 0):
            near[pair[0]].add(pair[1])
            near[pair[1]].add(pair[0])
    flat = {q for q in inside if len(near[q]) < 2}
    while flat:
        for q in flat:
            inside.discard(q)
            for other in near.pop(q):
                near[other].discard(q)
        flat = {q for q in inside if len(near[q]) < 2}
    seed = min(inside, key=lambda q: far[q])
    seen, todo = {seed}, [seed]
    while todo:
        for other in near[todo.pop()]:
            if other not in seen:
                seen.add(other)
                todo.append(other)
    return np.array(sorted(seen))
