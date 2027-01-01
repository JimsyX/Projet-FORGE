"""Range la bibliothèque du créateur au plus serré (format 2), sans rien que le navigateur ne sache déjà ouvrir.

    python3 -I boreal/characters/core/tools/pack.py <corps.bin>    (refait le fichier, s'il est au format 1)

Trois idées, puis gzip. Les nombres à virgule deviennent des entiers de 16 bits, au centième de millimètre près pour
une position. Chaque nombre est remplacé par son écart au précédent, axe par axe : deux points voisins se ressemblent.
Les octets faibles et forts sont rangés à part. Pour chaque tableau, la façon la plus petite est gardée.
Mesuré le 31 décembre 2026 : à qualité égale, le codage meshopt ne fait pas mieux sur ces données, et demanderait
un programme de plus pour les lire (ADR-181).
"""
import gzip, json, sys, zlib
import numpy as np

SIZES = {'f4': 4, 'u2': 2, 'u1': 1, 'i1': 1}
# Un pas des silhouettes, en unités du corps (10 cm) : 0,05 mm.
STEP = 0.0005
# L'écart d'un vêtement à la peau : 0,02 mm ; sa part de chaque coin d'un triangle de peau (un centimètre) : 1/8192.
FINEST = {'o': 0.0002, 'w': 1 / 8192}


def spread(values, stride):
    """Des entiers → leurs écarts, axe par axe, petits et positifs, octets faibles puis octets forts."""
    v = values.astype('i4').reshape(-1, stride).T
    d = np.diff(v, axis=1, prepend=0).ravel().astype('i2').astype('i4')
    z = ((d << 1) ^ (d >> 31)).astype('<u2')
    return np.concatenate([z & 255, z >> 8]).astype('u1').tobytes()


def by_axis(values, stride):
    return values.reshape(-1, stride).T.tobytes()


def fresh_first(faces):
    """Des triangles dont les points sont numérotés dans l'ordre où ils servent : l'écart au prochain numéro neuf."""
    top = np.maximum.accumulate(np.concatenate([[-1], faces[:-1].astype('i4')])) + 1
    z = (top - faces.astype('i4')).astype('<u2')
    return np.concatenate([z & 255, z >> 8]).astype('u1').tobytes()


def size(data):
    return len(zlib.compress(data, 9))


def stride_of(name):
    last = name.rsplit('.', 1)[-1]
    return {'uv': 2, 'r': 3, 'w': 3, 'o': 3, 'j': 4, 'k': 4, 'bj': 4, 'bw': 4, 'base': 3, 'f': 3}.get(last, 3 if name.startswith('t:') else 1)


def pack(sheet, arrays):
    """La fiche et ses tableaux (format 1) → le fichier. Un tableau : [façon, début, longueur, côté, échelle]."""
    assert sheet['format'] == 1
    sheet, arrays = {**sheet, 'format': 2}, dict(arrays)
    # Les points de chaque forme, dans l'ordre où ses triangles les demandent.
    for name in [n for n in arrays if n.endswith('.f')]:
        base = name[:-2]
        used, first = np.unique(arrays[name], return_index=True)
        assert len(used) == len(arrays[base + '.v'])
        order = used[np.argsort(first)]
        place = np.empty(len(order), 'u2')
        place[order] = np.arange(len(order))
        arrays[name] = place[arrays[name]]
        arrays[base + '.v'] = arrays[base + '.v'][order]
        arrays[base + '.uv'] = arrays[base + '.uv'].reshape(-1, 2)[order].ravel()
    targets = []
    for name, dense, most in sheet['targets']:
        if dense:
            e = arrays['t:' + name]
            n = len(e) // 2
            v = np.cumsum((e[:n].astype('i4') | (e[n:].astype('i4') << 8)).astype('u2').astype('i8')).astype('u2').view('i2')
            arrays['t:' + name] = np.round(v * (most / 16383) / STEP).astype('i2')
            most = round(STEP * 16383, 6)
        targets.append([name, dense, most])
    sheet['targets'] = targets

    data, index = bytearray(), {}
    for name, a in arrays.items():
        # Une silhouette est déjà axe par axe : x de tous les points, puis y, puis z.
        stride, scale = 1 if a.dtype == np.int16 else stride_of(name), 0
        if a.dtype == np.float32:
            peak = float(np.abs(a).max()) or 1.
            # Les coordonnées d'image : au pas du fichier 3D (1/65535), sans rien perdre de plus.
            unit = 1 / 65535 if name.endswith('.uv') and a.min() >= 0 and peak <= 1 else max(peak / 32767, FINEST.get(name.rsplit('.', 1)[-1], 0))
            a, scale = np.round(a.astype('f8') / unit), unit
            a = a.astype('u2') if unit == 1 / 65535 else a.astype('i2')
            # Trois parts font toujours un : la dernière se retrouve.
            ways = [('S', spread(a.reshape(-1, 3)[:, :2].ravel(), 2))] if name.endswith('.w') else [('F', spread(a, stride))]
        elif a.dtype == np.int16:
            ways = [('I', spread(a, stride))]
        elif a.dtype == np.uint16:
            ways = [('u2', a.astype('<u2').tobytes()), ('U', spread(a, stride))]
            if name.endswith('.f'):
                ways.append(('T', fresh_first(a)))
        else:
            raw = a.dtype.str[1:]
            ways = [(raw, a.tobytes()), ({'u1': 'B', 'i1': 'C'}[raw], by_axis(a, stride))]
        way, best = min(ways, key=lambda w: size(w[1]))
        while way == 'u2' and len(data) % 2:
            data.append(0)
        index[name] = [way, len(data), int(a.size), stride, scale]
        data += best
    sheet['arrays'] = index
    fiche = json.dumps(sheet, separators=(',', ':'), ensure_ascii=False).encode()
    fiche += b' ' * (-len(fiche) % 4)
    return len(fiche).to_bytes(4, 'little') + fiche + bytes(data)


def read(raw):
    """Le format 1 : la fiche et ses tableaux."""
    n = int.from_bytes(raw[:4], 'little')
    sheet = json.loads(raw[4:4 + n])
    arrays = {k: np.frombuffer(raw, {'f4': '<f4', 'u2': '<u2', 'u1': 'u1', 'i1': 'i1'}[t], length, 4 + n + at) for k, (t, at, length) in sheet.pop('arrays').items()}
    return sheet, arrays


if __name__ == '__main__':
    path = sys.argv[1]
    with open(path, 'rb') as f:
        raw = gzip.decompress(f.read())
    packed = pack(*read(raw))
    out = gzip.compress(packed, 9, mtime=0)
    with open(sys.argv[2] if len(sys.argv) > 2 else path, 'wb') as f:
        f.write(out)
    print('%.2f Mo (%.2f Mo une fois ouvert)' % (len(out) / 1e6, len(packed) / 1e6))
