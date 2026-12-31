import { describe, expect, it } from 'vitest';
import { commitUrl, downloadSnapshot, gitBlobSha, rawUrl, treeUrl, type SnapshotTransport } from '../src/index.ts';

const REPO = 'JimsyX/Projet-FORGE';
const COMMIT = 'c'.repeat(40);
const TREE = 't'.repeat(0) + 'a'.repeat(40);
const enc = (s: string) => new TextEncoder().encode(s);

/** Un faux GitHub : commit, arbre et fichiers, avec les vraies empreintes Git. */
async function fakeGitHub(files: Record<string, string>, extra: Record<string, unknown>[] = [], opts: { truncated?: boolean; tamper?: string; status?: number } = {}) {
  const entries = await Promise.all(Object.entries(files).map(async ([path, text]) => ({ path, mode: '100644', type: 'blob', sha: await gitBlobSha(enc(text)), size: enc(text).byteLength })));
  const urls: string[] = [];
  const t: SnapshotTransport = {
    async get(url) {
      urls.push(url);
      if (opts.status) return { status: opts.status, text: '' };
      if (url === commitUrl(REPO, 'main')) return { status: 200, text: JSON.stringify({ sha: COMMIT, commit: { message: 'Phase 12b\n\ndétail', committer: { date: '2026-12-18T10:00:00Z' }, tree: { sha: TREE } } }) };
      if (url === treeUrl(REPO, TREE)) return { status: 200, text: JSON.stringify({ truncated: opts.truncated ?? false, tree: [...entries, ...extra] }) };
      const path = Object.keys(files).find((p) => rawUrl(REPO, COMMIT, p) === url);
      if (path === undefined) return { status: 404, text: '' };
      const text = path === opts.tamper ? `${files[path]}// ajouté\n` : files[path]!;
      return { status: 200, text, bytes: enc(text) };
    },
  };
  return { t, urls };
}

const builder = (p: string) => p.startsWith('studio/') || p === 'forge.zones.json';

describe('Instantané du code de Forge (GitHub)', () => {
  it('empreinte Git identique à « git hash-object »', async () => {
    expect(await gitBlobSha(enc('hello\n'))).toBe('ce013625030ba8dba906f756967f9e9ca394464a');
  });

  it('copie les fichiers retenus, vérifiés, au commit précis', async () => {
    const { t, urls } = await fakeGitHub({ 'studio/a.ts': 'export const a = 1;\n', 'studio/é t.md': '# accent\n', 'core/src/kernel.ts': 'secret du noyau', 'forge.zones.json': '{}\n' });
    const progress: string[] = [];
    const snap = await downloadSnapshot(t, { repo: REPO, ref: 'main', select: builder, onProgress: (d, n) => progress.push(`${d}/${n}`) });
    expect(snap).toMatchObject({ commit: COMMIT, committedAt: '2026-12-18T10:00:00Z', message: 'Phase 12b', skipped: [] });
    expect(Object.keys(snap.tree)).toEqual(['forge.zones.json', 'studio/a.ts', 'studio/é t.md']);
    expect(progress.at(-1)).toBe('3/3');
    // Le noyau non retenu n'est même pas téléchargé ; chaque fichier est lu au commit précis.
    expect(urls.some((u) => u.includes('kernel'))).toBe(false);
    for (const u of urls.slice(2)) expect(u.startsWith(`https://raw.githubusercontent.com/${REPO}/${COMMIT}/`)).toBe(true);
    expect(urls).toContain(`https://raw.githubusercontent.com/${REPO}/${COMMIT}/studio/%C3%A9%20t.md`);
  });

  it('écarte liens, sous-modules, binaires, fichiers géants et chemins douteux, avec la raison', async () => {
    const big = 'x'.repeat(600 * 1024);
    const { t } = await fakeGitHub({ 'studio/ok.ts': 'ok', 'studio/logo.png': 'png', 'studio/big.ts': big }, [
      { path: 'studio/lien', mode: '120000', type: 'blob', sha: 'b'.repeat(40) },
      { path: 'studio/vendor', mode: '160000', type: 'commit', sha: 'd'.repeat(40) },
      { path: 'studio/../core/x.ts', mode: '100644', type: 'blob', sha: 'e'.repeat(40), size: 1 },
      { path: 'studio/dossier', mode: '040000', type: 'tree', sha: 'f'.repeat(40) },
    ]);
    const snap = await downloadSnapshot(t, { repo: REPO, ref: 'main', select: builder });
    expect(Object.keys(snap.tree)).toEqual(['studio/ok.ts']);
    expect(Object.fromEntries(snap.skipped.map((s) => [s.path, s.reason]))).toEqual({
      'studio/../core/x.ts': expect.stringMatching(/chemin non valide/),
      'studio/big.ts': 'trop volumineux (600 Ko)',
      'studio/lien': 'lien symbolique',
      'studio/logo.png': 'fichier binaire',
      'studio/vendor': 'sous-module',
    });
  });

  it('un modèle 3D ou un fichier illisible comme texte est dit et ignoré : tout le reste est copié', async () => {
    const { t, urls } = await fakeGitHub({ 'studio/a.ts': 'a', 'studio/homme.glb': 'glTF', 'studio/données.xyz': 'x', 'studio/b.ts': 'b' });
    const strange = rawUrl(REPO, COMMIT, 'studio/données.xyz');
    const seen: string[] = [];
    const snap = await downloadSnapshot(
      { get: async (url) => (url === strange ? { status: 200, text: '', binary: true } : t.get(url)) },
      { repo: REPO, ref: 'main', select: builder, onProgress: (d, n) => seen.push(`${d}/${n}`) },
    );
    expect(Object.keys(snap.tree)).toEqual(['studio/a.ts', 'studio/b.ts']);
    expect(snap.skipped).toEqual([{ path: 'studio/données.xyz', reason: 'fichier binaire' }, { path: 'studio/homme.glb', reason: 'fichier binaire' }]);
    // Un modèle 3D n'est même pas demandé, et le compte arrive au bout.
    expect(urls).not.toContain(rawUrl(REPO, COMMIT, 'studio/homme.glb'));
    expect(seen.at(-1)).toBe('3/3');
  });

  it('un seul fichier altéré : tout l’import est refusé', async () => {
    const { t } = await fakeGitHub({ 'studio/a.ts': 'a', 'studio/b.ts': 'b' }, [], { tamper: 'studio/b.ts' });
    await expect(downloadSnapshot(t, { repo: REPO, ref: 'main', select: builder })).rejects.toThrow(/Empreinte différente pour studio\/b\.ts/);
  });

  it('arbre tronqué, limite de GitHub ou paramètres douteux : refusé', async () => {
    await expect(downloadSnapshot((await fakeGitHub({ 'studio/a.ts': 'a' }, [], { truncated: true })).t, { repo: REPO, ref: 'main', select: builder })).rejects.toThrow(/incomplet/);
    await expect(downloadSnapshot((await fakeGitHub({}, [], { status: 403 })).t, { repo: REPO, ref: 'main', select: builder })).rejects.toThrow(/limite/);
    const { t } = await fakeGitHub({});
    await expect(downloadSnapshot(t, { repo: '../x', ref: 'main', select: builder })).rejects.toThrow(/dépôt invalide/);
    await expect(downloadSnapshot(t, { repo: REPO, ref: 'main?x=1', select: builder })).rejects.toThrow(/branche invalide/);
  });

  it('le contenu exact est vérifié, marque d’ordre des octets comprise', async () => {
    const withBom = '\uFEFFexport {};\n';
    const { t } = await fakeGitHub({ 'studio/bom.ts': withBom });
    const snap = await downloadSnapshot(t, { repo: REPO, ref: 'main', select: builder });
    expect(snap.tree['studio/bom.ts']).toBe(withBom);
  });

  it('adresses : seulement des caractères sûrs', () => {
    expect(rawUrl(REPO, COMMIT, "studio/a(b)!'*.ts")).toBe(`https://raw.githubusercontent.com/${REPO}/${COMMIT}/studio/a%28b%29%21%27%2A.ts`);
  });
});
