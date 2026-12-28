/**
 * Fabrique les personnages d'un jeu avec l'atelier de Forge : `node scripts/personnages-d-un-jeu.mjs <dossier> [id…]`.
 *
 * Le dossier contient la fiche du jeu (`personnages.json`). Chaque place qui a une recette (`recipe`) et l'adresse de
 * son modèle (`model`) reçoit son fichier, fait par le même code que « Mes personnages » (l'atelier dessine la peau
 * avec un navigateur : celui de Playwright). Les mouvements du visage et les dents, que ces jeux n'emploient pas, sont
 * retirés.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const folder = path.resolve(process.argv[2] ?? '.');
const only = process.argv.slice(3);
const { slots } = JSON.parse(await readFile(path.join(folder, 'personnages.json'), 'utf8'));

/** Le même fichier .glb, sans les mouvements du visage ni les dents. */
function lighter(glb) {
  const length = new DataView(glb.buffer, glb.byteOffset, glb.byteLength).getUint32(12, true);
  const doc = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + length)));
  const bin = glb.subarray(28 + length);

  /** Refait une liste avec ce qui sert ; rend les nouveaux numéros. */
  const sort = (name, wanted) => {
    const kept = (doc[name] ?? []).flatMap((_, i) => (wanted.has(i) ? [i] : []));
    if (doc[name]) doc[name] = kept.map((i) => doc[name][i]);
    return new Map(kept.map((old, i) => [old, i]));
  };
  /** Toutes les images qu'emploie une matière (`{ index: 3 }`). */
  const pictures = (value, use) => {
    if (typeof value !== 'object' || value === null) return;
    if (typeof value.index === 'number') use(value);
    Object.values(value).forEach((v) => pictures(v, use));
  };

  const teeth = doc.meshes.findIndex((m) => m.name === 'Dents');
  const meshes = sort('meshes', new Set(doc.meshes.keys().filter((i) => i !== teeth)));
  for (const node of doc.nodes) {
    if (node.mesh === undefined) continue;
    if (meshes.has(node.mesh)) node.mesh = meshes.get(node.mesh);
    else delete node.mesh, delete node.skin;
    delete node.weights;
  }
  const primitives = doc.meshes.flatMap((mesh) => {
    delete mesh.weights;
    delete mesh.extras;
    return mesh.primitives;
  });
  for (const p of primitives) delete p.targets;

  const materials = sort('materials', new Set(primitives.map((p) => p.material)));
  for (const p of primitives) p.material = materials.get(p.material);
  const seen = new Set();
  pictures(doc.materials, (t) => seen.add(t.index));
  const textures = sort('textures', seen);
  pictures(doc.materials, (t) => (t.index = textures.get(t.index)));
  const images = sort('images', new Set(doc.textures.map((t) => t.source)));
  for (const t of doc.textures) t.source = images.get(t.source);

  const accessors = sort('accessors', new Set([...primitives.flatMap((p) => [p.indices, ...Object.values(p.attributes)]), ...doc.skins.map((s) => s.inverseBindMatrices)]));
  for (const p of primitives) {
    p.indices = accessors.get(p.indices);
    for (const key in p.attributes) p.attributes[key] = accessors.get(p.attributes[key]);
  }
  for (const s of doc.skins) s.inverseBindMatrices = accessors.get(s.inverseBindMatrices);
  const views = sort('bufferViews', new Set([...doc.accessors, ...doc.images].map((x) => x.bufferView)));
  for (const x of [...doc.accessors, ...doc.images]) x.bufferView = views.get(x.bufferView);

  let size = 0;
  const parts = doc.bufferViews.map((view) => {
    const from = view.byteOffset ?? 0;
    const part = { at: size, bytes: bin.subarray(from, from + view.byteLength) };
    view.byteOffset = size;
    size += (view.byteLength + 3) & ~3;
    return part;
  });
  doc.buffers = [{ byteLength: size }];

  const json = new TextEncoder().encode(JSON.stringify(doc));
  const start = 20 + ((json.length + 3) & ~3);
  const out = new Uint8Array(start + 8 + size);
  out.fill(0x20, 20, start);
  out.set(json, 20);
  const head = new DataView(out.buffer);
  [0x46546c67, 2, out.length, start - 20, 0x4e4f534a].forEach((v, i) => head.setUint32(i * 4, v, true));
  head.setUint32(start, size, true);
  head.setUint32(start + 4, 0x004e4942, true);
  for (const p of parts) out.set(p.bytes, start + 8 + p.at);
  return out;
}

const server = await createServer({ root: path.resolve(import.meta.dirname, '..'), server: { host: '127.0.0.1' }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(server.resolvedUrls.local[0]);
  for (const { id, name, model, recipe } of slots) {
    if (!recipe || !/^[\w-]+\/[\w-]+\.glb$/.test(model ?? '') || (only.length && !only.includes(id))) continue;
    const base64 = await page.evaluate(
      async (character) => {
        const { characterFile } = await import('/src/views/characters/studio.ts');
        const { bytes } = await characterFile(character);
        const reader = new FileReader();
        await new Promise((done) => ((reader.onload = done), reader.readAsDataURL(new Blob([bytes]))));
        return reader.result.split(',')[1];
      },
      { name, recipe },
    );
    const file = lighter(new Uint8Array(Buffer.from(base64, 'base64')));
    await mkdir(path.dirname(path.join(folder, model)), { recursive: true });
    await writeFile(path.join(folder, model), file);
    console.log(`${name} : ${Math.round(file.length / 1024)} ko`);
  }
} finally {
  await browser.close();
  await server.close();
}
