"""Les images du créateur : peaux, cheveux, tissus, yeux, dents. Allégées, sans emblème, et toujours habillées."""
import os

import numpy as np
from PIL import Image, ImageFilter

import details
import soldier
import strands

SMOOTH = Image.LANCZOS
SKIN = 1024


def _sheet(src, name):
    return Image.open(f'{src.root}/textures/{name}')


def _red(src):
    """L'intérieur de la bouche : les points rouge sombre de la peau de référence."""
    a = np.asarray(_sheet(src, 'skin_young_caucasian_female2.jpg').convert('RGB')).astype('f4')
    return (a[..., 0] > 110) & (a[..., 0] > 2 * a[..., 1])


def mouth(src, U=None):
    """Pour chaque triangle de la peau : est-il dans la bouche ?"""
    red = _red(src)
    h, w = red.shape
    c = src.uvs[src.U if U is None else U].mean(1)
    return red[np.clip(((1 - c[:, 1]) * h).astype(int), 0, h - 1), np.clip((c[:, 0] * w).astype(int), 0, w - 1)]


def _drawn(src, inside, size):
    """L'endroit de l'image où se trouvent ces triangles de la peau."""
    out = np.zeros((size, size), bool)
    for u in src.U[inside]:
        p = np.stack([src.uvs[u][:, 0] * size, (1 - src.uvs[u][:, 1]) * size], 1)
        x0, y0 = np.floor(p.min(0)).astype(int) - 1
        x1, y1 = np.ceil(p.max(0)).astype(int) + 1
        x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, size), min(y1, size)
        X, Y = np.meshgrid(np.arange(x0, x1) + .5, np.arange(y0, y1) + .5)
        a, b, c = p
        d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(d) < 1e-9:
            continue
        m = ((b[1] - c[1]) * (X - c[0]) + (c[0] - b[0]) * (Y - c[1])) / d
        n = ((c[1] - a[1]) * (X - c[0]) + (a[0] - c[0]) * (Y - c[1])) / d
        out[y0:y1, x0:x1] |= (m > -.1) & (n > -.1) & (m + n < 1.1)
    return out


def _fill(a, hole):
    """Remplit un trou avec la couleur de ce qui l'entoure, de proche en proche."""
    a, done = a.copy(), ~hole
    h, w = hole.shape
    for r in (1, 3, 8, 20, 60, 200):
        small = (max(1, w // (2 * r + 1)), max(1, h // (2 * r + 1)))
        blur = lambda x: np.asarray(Image.fromarray(x.astype('f4')).resize(small, Image.BOX).resize((w, h), Image.BILINEAR))
        W = blur((~hole).astype('f4'))
        k = (W > 1e-3) & ~done
        for q in range(a.shape[2]):
            C = blur(a[..., q] * ~hole)
            a[..., q][k] = C[k] / W[k]
        done |= k
    return a


def grow(m, r):
    """La même zone, agrandie de `r` points."""
    return np.asarray(Image.fromarray((m * 255).astype('u1')).filter(ImageFilter.MaxFilter(2 * r + 1))) > 0


def _edge(cover):
    """1 sous la tenue, 0 loin d'elle ; fondu entre les deux."""
    soft = np.asarray(Image.fromarray((grow(cover, 12) * 255).astype('u1')).filter(ImageFilter.GaussianBlur(3))).astype('f4') / 255
    return np.where(grow(cover, 6), 1, soft)


def _erase(a, cover, skin, dark):
    """Efface une zone de la peau : la couleur unie de la peau voisine, fondue. Rien ne reste de l'image d'origine."""
    # Le bord d'un morceau de peau est parfois sombre : il ne sert pas de modèle.
    model = skin & ~grow(~skin, 5) & ~grow(cover, 18) & ~grow(dark, 8)
    plain = _fill(a, ~model)
    soft = np.asarray(Image.fromarray(np.clip(plain, 0, 255).astype('u1')).filter(ImageFilter.GaussianBlur(9))).astype('f4')
    edge = _edge(cover)[..., None]
    a = a * (1 - edge) + soft * edge
    # Hors de la peau du personnage (morceaux d'image dont Forge ne se sert pas) : une couleur unie.
    a[~grow(skin, 6)] = np.median(a[model], 0)
    return a


def _nails():
    """Un ongle naturel : rosé, la lune plus claire à la racine (en bas), le bord libre ivoire (en haut)."""
    y, x = np.mgrid[:256, :256] / 255
    x = np.abs(x - .5) * 2
    moon = 1 - details.smooth(.75, 1.15, np.sqrt((x / .62) ** 2 + ((y - 1.02) / .26) ** 2))
    edge = 1 - details.smooth(.085, .135, y - .05 * x ** 2)
    a = np.ones((256, 256, 3), 'f4') * (238, 196, 182)
    for amount, color in ((moon * .55, (246, 224, 214)), (edge * .9, (244, 236, 222))):
        a += (np.array(color) - a) * amount[..., None]
    # De fines stries dans la longueur, un peu plus sombre sur les côtés.
    lines = np.random.default_rng(4).normal(0, 1, 256)
    lines = np.convolve(lines, np.ones(5) / 5, 'same')
    a *= (1 + lines[None, :, None] * .014) * (1 - .1 * x ** 4)[..., None]
    return Image.fromarray(np.clip(a, 0, 255).astype('u1'))


def _details(src, save, covers, lips):
    """Le relief de la peau, et ce que l'on peint dessus : trois dessins par image."""
    s = details.Surface(src, src.adult(1), SKIN)
    rgb = lambda *c: Image.fromarray((np.clip(np.stack(c, -1), 0, 1) * 255).round().astype('u1'))
    limbs, torso = details.body_hair(s)
    zones = details.beard(s)
    down = np.zeros_like(s.P)
    down[:, 0], down[:, 1] = np.sign(s.P[:, 0]) * .25, -1
    beard = [s.strokes(m, n, .05, down, 80 + i, spread=.3) for i, (m, n) in enumerate(zip(zones, (2600, 3200, 9000)))]
    full = {'quality': 82, 'subsampling': 0}
    rim = grow(~s.inside, 4) | grow(lips, 3)
    save(rgb(details.veins(s), limbs, details.freckles(s)), 'detail-a.jpg', **full)
    save(rgb(*beard), 'detail-b.jpg', **full)
    save(rgb(details.blush(s), torso, s.spread(details.scalp(src, s.P))), 'detail-c.jpg', **full)
    for g in ('female', 'male'):
        for age in ('young', 'old'):
            a = np.asarray(_sheet(src, f'skin_{age}_caucasian_{g}{"2" if age == "young" else ""}.jpg').convert('RGB').resize((SKIN, SKIN), SMOOTH)).astype('f4')
            # Au bord d'un morceau de peau, et autour des lèvres, la photo a un trait sombre qui n'est pas un creux.
            h = details.height(_fill(a, rim) / 255)
            # Sous la tenue ajustée, aucun relief : comme la couleur, il n'en reste rien.
            # Le relief s'éteint au bord de chaque morceau : deux morceaux cousus ne font pas de marche.
            h = h * (1 - covers[g]) * (1 - details.smooth(.15, .85, details.blur(grow(~s.inside, 2).astype('f4'), 3)))
            save(Image.fromarray(np.clip(128 + h * 80, 0, 255).round().astype('u1')), f'relief-{g}-{age}.jpg', quality=80)


def _bleed(im):
    """Sous les mèches transparentes, la couleur de la mèche voisine : pas de bord clair."""
    a = np.asarray(im).astype('f4')
    filled = _fill(a[..., :1], a[..., 1] < 128)
    return Image.fromarray(np.stack([np.clip(filled[..., 0], 0, 255), a[..., 1]], -1).astype('u1'), 'LA')


# L'emblème imprimé sur la poitrine de certaines tenues : où il est dans l'image.
EMBLEM = {'female_casualsuit01': (.7925, .235), 'female_casualsuit02': (.7925, .235), 'male_casualsuit02': (.565, .17), 'male_casualsuit04': (.565, .17), 'male_casualsuit06': (.55, .16)}


def _plain(d, name):
    if name not in EMBLEM:
        return d
    a = np.asarray(d).astype('f4').copy()
    h, w = a.shape
    y, x = np.mgrid[:h, :w]
    r = np.hypot(x / w - EMBLEM[name][0], y / h - EMBLEM[name][1])
    around = np.median(a[(r > .085) & (r < .105)])
    t = np.clip((.085 - r) / .012, 0, 1)
    grain = np.random.default_rng(1).normal(0, 3, a.shape)
    return Image.fromarray(np.clip(a * (1 - t) + (around + grain) * t, 0, 255).astype('u1'))


def _teeth(src):
    a = np.asarray(_sheet(src, 'teeth_teeth_base.png').convert('RGB').resize((512, 512), SMOOTH)).astype('f4').copy()
    empty = a[..., 2] > 1.15 * a[..., 0] + 4
    gum = (a[..., 0] > 1.35 * a[..., 1]) & ~empty
    a[gum] *= .33
    a[~gum] = np.minimum(255, a[~gum] * 1.12)
    # Le fond bleu et le noir entre les dents prennent la couleur de la dent voisine.
    hole = empty | (~gum & (a.mean(-1) < 95))
    g = np.pad(hole, 1, constant_values=True)
    hole = g[:-2, 1:-1] | g[2:, 1:-1] | g[1:-1, :-2] | g[1:-1, 2:] | hole
    return Image.fromarray(np.clip(_fill(a, hole), 0, 255).astype('u1'))


def make(src, P, fit, out):
    os.makedirs(out, exist_ok=True)
    save = lambda im, name, **k: im.save(f'{out}/{name}', **k)
    red = _red(src)
    # Sous le maillot de bain, la plus petite des tenues (et un centimètre autour), la peau est unie : aucune image
    # de Forge ne montre un corps nu.
    trunk = fit.trunk[src.T].min(1) > .3
    whole = _drawn(src, np.ones(len(src.T), bool), SKIN)
    lips = np.asarray(Image.fromarray(red).resize((SKIN, SKIN)))
    low = _drawn(src, (fit.briefs(P)[src.T].min(1) > .1) & trunk & (fit.leg[src.T].min(1) > .3), SKIN)
    top = _drawn(src, (fit.swim_top(P)[src.T].min(1) > .1) & trunk, SKIN)
    # Les cheveux de la photo touchent presque la hanche, dans l'image : leur couleur ne sert pas à remplir le corps.
    head = _drawn(src, P[src.T][..., 1].min(1) > fit.neck, SKIN)
    for g in ('female', 'male'):
        for age in ('young', 'old'):
            for r in ('african', 'asian', 'caucasian'):
                name = f'skin_{age}_{r}_{g}' + ('2' if (age, r) == ('young', 'caucasian') else '')
                a = np.asarray(_sheet(src, name + '.jpg').convert('RGB')).astype('f4').copy()
                inside = red if red.shape == a.shape[:2] else np.asarray(Image.fromarray(red).resize(a.shape[1::-1]))
                a[inside] = (24, 8, 8)
                a = np.asarray(Image.fromarray(a.astype('u1')).resize((SKIN, SKIN), SMOOTH)).astype('f4')
                a = _erase(a, low | top if g == 'female' else low, whole, lips | head)
                save(Image.fromarray(np.clip(a, 0, 255).astype('u1')), f'peau-{g}-{age}-{r}.jpg', quality=84)
    _details(src, save, {'female': _edge(low | top), 'male': _edge(low)}, lips)
    save(_nails(), 'ongles.jpg', quality=92)
    save(_bleed(strands.beard_picture()), 'barbe.png', optimize=True)
    for k in strands.HAIRS:
        save(_bleed(strands.hair_picture(k)), f'cheveux-{k}.png', optimize=True)
    for k in ('bob01', 'bob02', 'braid01', 'long01', 'ponytail01', 'short01', 'short02', 'short03', 'short04'):
        alpha = _sheet(src, f'hair_{k}.png').convert('RGBA').split()[3]
        dye = _sheet(src, f'hair_{k}_dye.png').convert('RGBA').convert('L')
        dye = dye if dye.size == alpha.size else dye.resize(alpha.size, SMOOTH)
        save(_bleed(Image.merge('LA', (dye, alpha)).resize((512, 512), SMOOTH)), f'cheveux-{k}.png', optimize=True)
    for k in ('eyebrow001', 'eyebrow004', 'eyebrow007', 'eyebrow009', 'eyelashes01', 'eyelashes04'):
        alpha = _sheet(src, ('eyebrows_' if 'brow' in k else 'eyelashes_') + k + '.png').convert('RGBA').split()[3].resize((256, 256), SMOOTH)
        save(Image.merge('LA', (Image.new('L', alpha.size, 255), alpha)), f'poil-{k}.png', optimize=True)
    for k in ('female_casualsuit01', 'female_casualsuit02', 'female_elegantsuit01', 'female_sportsuit01', 'male_casualsuit01', 'male_casualsuit02', 'male_casualsuit03', 'male_casualsuit04', 'male_casualsuit05', 'male_casualsuit06', 'male_elegantsuit01', 'male_worksuit01'):
        save(_plain(_sheet(src, f'outfit_{k}_dye.jpg').convert('L'), k).resize((512, 512), SMOOTH), f'tenue-{k}.jpg', quality=84)
    # Le tissu de la tenue ajustée : une maille fine, dessinée ici.
    y, x = np.mgrid[:256, :256]
    knit = 214 + 7 * np.sin(x * np.pi / 2) * np.sin(y * np.pi / 2) + np.random.default_rng(2).normal(0, 4, (256, 256))
    fabric = Image.fromarray(np.clip(knit, 0, 255).astype('u1')).filter(ImageFilter.GaussianBlur(.6))
    save(fabric, 'tenue-ajustee.jpg', quality=84)
    for i in range(1, 7):
        save(_sheet(src, f'outfit_shoes0{i}.jpg').convert('RGB').resize((256, 256), SMOOTH), f'chaussures-shoes0{i}.jpg', quality=82)
    save(_sheet(src, 'outfit_fedora01.jpg').convert('RGB').resize((256, 256), SMOOTH), 'chapeau-fedora01.jpg', quality=82)
    for k in ('blue', 'brown', 'darkbrown', 'green', 'grey', 'brownlight'):
        save(_sheet(src, f'eyes_{k}.png').convert('RGBA').resize((256, 256), SMOOTH).quantize(128, method=Image.Quantize.FASTOCTREE), f'yeux-{k}.png', optimize=True)
    save(_teeth(src), 'dents.jpg', quality=82)
    save(soldier.cloth_picture(src), f'tenue-{soldier.OUTFIT}.jpg', quality=80)
    save(soldier.boots_picture(src), f'chaussures-{soldier.BOOTS}.jpg', quality=84)
    save(soldier.gear_picture(), f'equipement-{soldier.OUTFIT}.jpg', quality=84)
    save(soldier.helmet_picture(), f'chapeau-{soldier.HELMET}.jpg', quality=84)
    return sum(os.path.getsize(f'{out}/{f}') for f in os.listdir(out))
