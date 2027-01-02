// Les zones appliquées au dépôt réel (phase 12a) : la carte, le classement attendu, et deux règles
// qui empêchent du code Builder d'agir avec les pouvoirs du Core.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseZoneMap, zoneOf } from '../../core/src/zones.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const FILES = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
const MAP = parseZoneMap(JSON.parse(readFileSync(join(ROOT, 'forge.zones.json'), 'utf8')));
const zone = (p: string) => zoneOf(p, MAP).zone;
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const SOURCE = /\.(ts|tsx|mts|cts|js|mjs|jsx)$/;
const isTest = (p: string) => /(^|\/)(test|tests|e2e)\//.test(p) || /\.test\.[a-z]+$/.test(p);

/** Les paquets du dépôt : nom → dossier. */
const PACKAGES = new Map(
  FILES.filter((f) => f.endsWith('/package.json')).map((f) => [JSON.parse(read(f)).name as string, f.slice(0, -'/package.json'.length)]),
);
/** Un paquet est Builder si son code source l'est. */
const builderPackage = (dir: string) => zone(`${dir}/src/quelconque.ts`) === 'builder';
/** Applications et tests assemblent Core et Builder : la règle d'import vise les paquets du Core. */
const SHELL = /^(apps|tests|brands)\//;

describe('Carte des zones du dépôt', () => {
  it('chaque entrée de la carte désigne quelque chose qui existe', () => {
    for (const entry of [...MAP.builder, ...MAP.core, ...MAP.protect].filter((e) => !e.startsWith('**/'))) {
      const found = entry.endsWith('/') ? FILES.some((f) => f.startsWith(entry)) : FILES.includes(entry);
      expect(found, `« ${entry} » n'existe pas dans le dépôt`).toBe(true);
    }
  });

  it('le coffre : permissions, clés, mises à jour, confidentialité, isolation, dépendances, garde', () => {
    for (const p of [
      'core/src/gate.ts',
      'packages/desktop-app/src/linux.ts',
      'core/src/secrets.ts',
      'core/src/updates.ts',
      'core/src/index.ts',
      'intelligence/hub/src/policy.ts',
      'intelligence/conductor/src/rules.ts',
      'intelligence/conductor/src/conductor.ts',
      'apps/forge-web/src/abilities.ts',
      'apps/forge-web/src/views/assistant/Actions.tsx',
      'intelligence/hub/src/router.ts',
      'intelligence/providers/src/transport.ts',
      'apps/forge-web/src/self-update.ts',
      'apps/forge-web/src/offline/worker.ts',
      'apps/forge-web/src/views/ForgeUpdate.tsx',
      'apps/forge-web/src/views/webgame/GameUpdate.tsx',
      'apps/forge-desktop/src-tauri/src/game_update.rs',
      'apps/forge-desktop/src-tauri/src/secrets.rs',
      'packages/web-app/src/box/network.ts',
      'packages/web-app/src/play.ts',
      'packages/web-app/src/vite.ts',
      'packages/site/package.json',
      'tests/zones/repo-zones.test.ts',
      'tests/e2e/forge.spec.ts',
      'brands/hope/apps/hope-home/services/geminiService.ts',
      'core/src/kernel.ts',
      'core/src/registry.ts',
      'core/src/zones.ts',
      'packages/control/src/control.ts',
      'packages/contracts/src/manifest.ts',
      'packages/evolution/src/evolution.ts',
      'packages/blueprint/src/index.ts',
      'sync/src/engine.ts',
      'runtime/host/src/index.ts',
      'intelligence/hub/src/classify.ts',
      'apps/forge-desktop/src-tauri/src/control.rs',
      'apps/forge-desktop/scripts/sign-android.sh',
      'apps/forge-web/src/control.ts',
      'apps/forge-web/src/forge.ts',
      'apps/forge-web/src/components/ApprovalDialog.tsx',
      'apps/forge-web/src/components/Diff.tsx',
      'apps/forge-web/src/views/Control.tsx',
      'apps/forge-web/src/views/Updates.tsx',
      'apps/forge-web/src/views/SelfForge.tsx',
      'apps/forge-web/src/self-project.ts',
      'apps/forge-web/src/self.ts',
      'packages/lab/src/lab.ts',
      'packages/lab/src/patch.ts',
      '.github/scripts/verify-lab-patch.ts',
      'intelligence/agents/src/toolbox.ts',
      'packages/forge-domain/src/index.ts',
      'studio/code/package.json',
      'forge.zones.json',
      'forge.blueprint.json',
      '.github/workflows/core-guard.yml',
      '.github/scripts/core-guard.ts',
      'pnpm-lock.yaml',
      'docs/SECURITY.md',
      // Skills dynamiques : le code qui les écrit, les exécute et les protège est Core ; leurs fichiers sont Builder.
      'packages/skills/src/create.ts',
      'packages/skills/src/sandbox.ts',
      'ARCHITECTURE.md',
      'docs/DECISIONS.md',
      'brands/hope/apps/hope-home/src/main.tsx',
      'tests/integration/device.ts',
      // 12e : le contrat et le chargeur des modules de Builder, le commit embarqué, les droits des agents.
      'modules/contract.ts',
      'apps/forge-web/src/builder-modules.ts',
      'apps/forge-web/src/builder-host.ts',
      'apps/forge-web/src/build-info.ts',
      'packages/contracts/src/builder-module.ts',
      'intelligence/agents/src/roles.ts',
      // 14a : dépendances du moteur, script de compilation exécuté par la CI, action de la CI.
      'engine/Cargo.toml',
      'engine/Cargo.lock',
      'engine/crates/engine-web/Cargo.toml',
      'engine/crates/engine-scene/Cargo.toml',
      'engine/crates/engine-assets/Cargo.toml',
      'packages/engine/package.json',
      'packages/engine/scripts/build.mjs',
      '.github/actions/engine/action.yml',
      // 14f : la fiche du paquet de l'IA architecte reste Core, comme toutes les fiches.
      'packages/architect/package.json',
      // 14q-3b : pareil pour celle du créateur de personnages.
      'boreal/characters/core/package.json',
      'apps/forge-desktop/src-tauri/Cargo.toml',
      // 14g : l'enregistrement d'un fichier binaire (bureau, Android), et Boreal qui lance les jeux.
      'apps/forge-desktop/src-tauri/capabilities/main.json',
      'apps/forge-web/src/platform.ts',
      'brands/boreal/apps/boreal-home/src/GamePlayer.tsx',
      'brands/boreal/apps/boreal-home/vite.config.ts',
      // 14h : assembler et signer un APK reste Core (la signature est une affaire de sécurité).
      'apps/forge-desktop/src-tauri/forge-apk/Cargo.toml',
      'apps/forge-desktop/src-tauri/forge-apk/src/v2.rs',
      'apps/forge-desktop/src-tauri/forge-apk/src/key.rs',
      'apps/forge-desktop/src-tauri/forge-apk/tests/sign.rs',
      '.github/workflows/android.yml',
      // 14h-2 : publier un jeu (manifeste, ressources), le lecteur Android et son pont, le jeu d'essai.
      'apps/forge-desktop/src-tauri/forge-apk/src/publish.rs',
      'apps/forge-desktop/src-tauri/forge-apk/src/res.rs',
      'apps/forge-desktop/src-tauri/forge-apk/src/google.rs',
      'apps/forge-desktop/src-tauri/forge-apk/src/upload_key.rs',
      'apps/player-android/app/build.gradle.kts',
      'apps/player-android/app/src/main/java/app/forge/lecteur/MainActivity.java',
      'apps/player-android/app/src/main/AndroidManifest.xml',
      'brands/boreal/apps/boreal-home/src/android.ts',
      'tests/android/shapes-game.ts',
      // 14l-2 : le programme donné aux joueurs (Windows, Linux) et ce qui y range un jeu.
      'apps/player-desktop/Cargo.toml',
      'apps/player-desktop/src/main.rs',
      'apps/player-desktop/src/windows.rs',
      '.github/workflows/lecteur-bureau.yml',
      // 14h : la clé de publication et sa copie de secours passent par ce panneau.
      'apps/forge-web/src/views/PublishApk.tsx',
      'apps/forge-web/src/views/PublishGoogle.tsx',
      'apps/forge-web/src/views/PublishKey.tsx',
      'apps/forge-desktop/src-tauri/src/publication.rs',
      'apps/forge-desktop/src-tauri/forge-apk/src/backup.rs',
      'apps/forge-desktop/src-tauri/gen/android/app/src/main/java/app/ecosysteme/forge/VaultPlugin.kt',
      // 14l-1 : ce qu'un jeu publié en page web a le droit de faire (sa politique de sécurité), et son lecteur.
      'brands/boreal/apps/boreal-home/web-page.html',
      'brands/boreal/apps/boreal-home/scripts/web-page.mjs',
      'brands/boreal/apps/boreal-home/src/web-page.ts',
    ]) {
      expect(zone(p), p).toBe('vault');
    }
  });

  it('le Core ouvert : ce que Forge peut proposer de modifier, sous le contrôle des tests', () => {
    for (const p of [
      'brands/boreal/apps/boreal-home/src/library.ts',
      'core/src/cache.ts',
      'core/src/saves.ts',
      'intelligence/hub/src/catalog.ts',
      'intelligence/hub/src/models.json',
      'intelligence/chat/src/chat.ts',
      'apps/forge-web/src/suggest.ts',
      'packages/site/src/render.ts',
      'packages/web-app/src/love.ts',
      'tests/e2e/chat.spec.ts',
    ]) {
      expect(zone(p), p).toBe('core');
    }
  });

  it('Forge Builder : interface, studios, agents, domaine, modules', () => {
    for (const p of [
      'apps/forge-web/src/App.tsx',
      'apps/forge-web/src/views/Projects.tsx',
      'apps/forge-web/src/views/AgentsTab.tsx',
      'apps/forge-web/src/components/ui.tsx',
      'studio/code/src/workspace.ts',
      'studio/visual/src/index.ts',
      'intelligence/agents/src/architect.ts',
      'packages/forge-domain/src/questionnaire.ts',
      'modules/README.md',
      'modules/exemple/index.ts',
      'modules/exemple/module.json',
      'intelligence/agents/src/developer.ts',
      'apps/forge-web/src/components/DeveloperPanel.tsx',
      'apps/forge-web/src/components/NewModule.tsx',
      'docs/ROADMAP.md',
      // 14a : le moteur graphique (Rust), son chargeur et BoréalFX.
      'engine/crates/engine-core/src/caps.rs',
      'engine/crates/engine-core/src/step.rs',
      'engine/crates/engine-core/src/frame.rs',
      'engine/crates/engine-core/src/camera.rs',
      'engine/crates/engine-scene/src/scene.rs',
      'engine/crates/engine-render/src/renderer.rs',
      'engine/crates/engine-render/src/scene.wgsl',
      'engine/crates/engine-render/src/overlay.wgsl',
      'engine/crates/engine-render/src/post.wgsl',
      'engine/crates/engine-render/src/font.rs',
      'engine/crates/engine-render/src/model.rs',
      'engine/crates/engine-assets/src/model.rs',
      'engine/crates/engine-assets/src/store.rs',
      'engine/crates/engine-assets/src/sample.rs',
      'engine/crates/engine-scene/src/model.rs',
      'engine/crates/engine-web/src/lib.rs',
      'engine/crates/engine-scene/src/editor/mod.rs',
      'engine/crates/engine-scene/src/editor/doc.rs',
      'engine/crates/engine-render/src/outline.wgsl',
      'engine/crates/engine-web/src/editor.rs',
      'packages/engine/src/editor.ts',
      'apps/forge-web/src/views/SceneEditor.tsx',
      'packages/engine/src/index.ts',
      'apps/forge-web/src/engine.ts',
      'apps/forge-web/src/views/EngineLab.tsx',
      'docs/ENGINE.md',
      // 14f : « ton IA architecte » et l'objet qu'elle écrit pour le moteur.
      'packages/architect/src/understand.ts',
      'packages/architect/src/families.ts',
      'packages/architect/src/glb.ts',
      'packages/architect/test/understand.test.ts',
      'engine/crates/engine-assets/tests/data/architecte-chaise.glb',
      // 14f-2 et 14f-3 : la page, sa collection, ce qu'elle apprend, la bibliothèque et la photo.
      'apps/forge-web/src/views/Conception.tsx',
      'apps/forge-web/src/views/ShapeLibrary.tsx',
      'apps/forge-web/src/views/conception/memory.ts',
      'apps/forge-web/src/views/conception/library.ts',
      'apps/forge-web/src/views/conception/photo.ts',
      'packages/architect/src/refine.ts',
      // 14g : le format .forgejeu, le lecteur universel, les modèles gardés et « ▶ Jouer ».
      'packages/engine/src/zip.ts',
      'packages/engine/src/game.ts',
      'packages/engine/src/player.ts',
      'packages/engine/src/device-store.ts',
      'apps/forge-web/src/views/engine/models.ts',
      'apps/forge-web/src/views/engine/game-export.ts',
      'apps/forge-web/src/views/Play.tsx',
      // 14q-3b : « Mes personnages » et sa bibliothèque.
      'apps/forge-web/src/views/Characters.tsx',
      'apps/forge-web/src/views/characters/Editor.tsx',
      'boreal/characters/core/src/recipe.ts',
      'boreal/characters/core/data/corps.bin',
      'skills/skills_registry.json',
    ]) {
      expect(zone(p), p).toBe('builder');
    }
  });

  it('ce qui n’est pas dans la carte est au coffre', () => {
    const builder = FILES.filter((f) => zone(f) === 'builder');
    expect(builder.length).toBeGreaterThan(0);
    // Hors des dossiers listés, rien n'est Builder par accident.
    for (const f of builder) expect(MAP.builder.some((e) => (e.endsWith('/') ? f.startsWith(e) : f === e)), f).toBe(true);
  });
});

describe('Le Core n’importe jamais Builder', () => {
  const builderNames = new Set([...PACKAGES].filter(([, dir]) => builderPackage(dir)).map(([name]) => name));
  const coreDirs = [...PACKAGES.values()].filter((dir) => !SHELL.test(`${dir}/`) && !builderPackage(dir));
  const SPEC = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+|\brequire\s*\(\s*)['"]([^'"]+)['"]/gm;

  it('les paquets Builder sont bien reconnus', () => {
    expect([...builderNames].sort()).toEqual(['@boreal/characters-core', '@boreal/characters-import', '@boreal/characters-rig', '@boreal/characters-three', '@eco/ai-agents', '@eco/architect', '@eco/code-studio', '@eco/engine', '@eco/forge', '@eco/visual-studio']);
    expect(coreDirs).toEqual(expect.arrayContaining(['core', 'packages/control', 'packages/evolution', 'sync', 'runtime/host', 'intelligence/hub']));
  });

  // Le code exécuté du Core ne dépend jamais de Builder. Ses TESTS, eux, peuvent lire Builder
  // (dépendance de développement) : l'arbitre inspecte le joueur, l'inverse est interdit.
  it('aucun fichier exécuté d’un paquet du Core ne dépend d’un paquet ou d’un fichier Builder', () => {
    const violations: string[] = [];
    for (const file of FILES.filter((f) => SOURCE.test(f) && !isTest(f) && coreDirs.some((d) => f.startsWith(`${d}/`)))) {
      for (const [, spec] of read(file).matchAll(SPEC)) {
        if (!spec) continue;
        const pkg = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
        if (pkg && builderNames.has(pkg)) violations.push(`${file} → ${spec}`);
        if (spec.startsWith('.') && zone(posix.normalize(posix.join(posix.dirname(file), spec))) === 'builder') violations.push(`${file} → ${spec}`);
      }
    }
    for (const dir of coreDirs) {
      const pkg = JSON.parse(read(`${dir}/package.json`)) as Record<string, Record<string, string> | undefined>;
      for (const dep of Object.keys({ ...pkg['dependencies'], ...pkg['peerDependencies'], ...pkg['optionalDependencies'] })) {
        if (builderNames.has(dep)) violations.push(`${dir}/package.json → ${dep}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('Builder n’apparaît dans le Core qu’en dépendance de test', () => {
    const devOnly = coreDirs.filter((dir) => Object.keys((JSON.parse(read(`${dir}/package.json`)) as { devDependencies?: Record<string, string> }).devDependencies ?? {}).some((d) => builderNames.has(d)));
    expect(devOnly.sort()).toEqual(['packages/blueprint', 'packages/control']);
  });
});

/** Les fichiers dont un fichier a vraiment besoin pour tourner (imports de types exclus), à travers les paquets. */
const IMPORT = /(?:^|\n)\s*(import|export)\s+(type\s+)?([^'";]*?)\s*from\s*['"]([^'"]+)['"]/g;
const namesOf = (what: string): string[] | null => {
  const m = /\{([^}]*)\}/s.exec(what);
  return m ? m[1]!.split(',').map((x) => x.trim()).filter((x) => x && !x.startsWith('type ')).map((x) => x.split(/\s+as\s+/)[0]!) : null;
};
const near = (file: string, spec: string) => posix.normalize(posix.join(posix.dirname(file), spec));
const KNOWN = new Set(FILES);
/** Le fichier d'un paquet qui définit vraiment ce nom (les « index.ts » ne font que le transmettre). */
function definedIn(file: string, name: string, seen = new Set<string>()): string | null {
  if (!KNOWN.has(file) || seen.has(file)) return null;
  seen.add(file);
  const text = read(file);
  if (new RegExp(`export\\s+(?:async\\s+)?(?:const|let|function\\*?|(?:abstract\\s+)?class|enum)\\s+${name}\\b`).test(text)) return file;
  for (const [, kind, type, what, spec] of text.matchAll(IMPORT)) {
    if (kind !== 'export' || type || !spec!.startsWith('.')) continue;
    if (what!.trim() !== '*' && !namesOf(what!)?.includes(name)) continue;
    const found = definedIn(near(file, spec!), name, seen);
    if (found) return found;
  }
  return null;
}
function needs(file: string): string[] {
  return [...read(file).matchAll(IMPORT)].flatMap(([, , type, what, spec]) => {
    const names = namesOf(what!);
    if (type || (names && !names.length)) return [];
    if (spec!.startsWith('.')) return KNOWN.has(near(file, spec!)) ? [near(file, spec!)] : [];
    const dir = PACKAGES.get(spec!.split('/').slice(0, 2).join('/'));
    return dir ? (names ?? []).map((n) => definedIn(`${dir}/src/index.ts`, n) ?? `${dir}/src/index.ts`) : [];
  });
}

describe('Le coffre ne dépend pas du code que Forge peut modifier', () => {
  // Ce qui décide (permissions, versions, garde, Forge Lab), chiffre ou isole : si une de ses pièces était
  // ouverte, on pourrait le changer sans y toucher.
  const DECIDES = /^(core\/src|packages\/(control|contracts|evolution|lab)\/src|sync\/src|runtime\/host\/src|packages\/web-app\/src\/box|\.github\/scripts)\//;

  it('toutes leurs pièces sont au coffre aussi', () => {
    // « core/src/index.ts » transmet tout le paquet : ses pièces ouvertes sont suivies nom par nom, pas par lui.
    const roots = FILES.filter((f) => DECIDES.test(f) && /\.ts$/.test(f) && zone(f) === 'vault' && f !== 'core/src/index.ts');
    expect(roots.length).toBeGreaterThan(40);
    const open = new Map<string, string>();
    const seen = new Set(roots);
    for (const queue = [...roots]; queue.length; ) {
      const file = queue.shift()!;
      for (const dep of needs(file)) {
        if (seen.has(dep) || !/\.ts$/.test(dep)) continue;
        seen.add(dep);
        queue.push(dep);
        if (zone(dep) !== 'vault') open.set(dep, file);
      }
    }
    expect([...open].map(([dep, by]) => `${dep} ← ${by}`)).toEqual([]);
  });
});

describe('Le code que Forge peut modifier n’agit jamais avec les pouvoirs du coffre', () => {
  // Approuver, changer une règle, consommer une autorisation, parler au nom de l'humain,
  // appeler directement le backend du système, ou exécuter du texte comme du code.
  const FORBIDDEN: [RegExp, string][] = [
    [/\.\s*(decide|setRule|removeRule|consume)\s*\(/, 'décision réservée à Forge Control'],
    [/\bLOCAL_USER\b|humain:local|kind\s*:\s*['"]human['"]/, 'identité de l’humain'],
    [/control_(grant|set_rule|authorize)|setControlRule|secret_(set|delete)|ai_cloud_(save|remove)/, 'commande sensible du backend'],
    [/['"]@tauri-apps\//, 'accès direct au backend du système'],
    [/\beval\s*\(|\bnew\s+Function\s*\(|\bFunction\s*\(\s*['"`]/, 'exécution de texte comme du code'],
  ];

  it('aucun appel privilégié dans Builder ni dans le Core ouvert (hors tests)', () => {
    const violations: string[] = [];
    for (const file of FILES.filter((f) => SOURCE.test(f) && zone(f) !== 'vault' && !isTest(f))) {
      const text = read(file);
      for (const [re, why] of FORBIDDEN) if (re.test(text)) violations.push(`${file} : ${why}`);
    }
    expect(violations).toEqual([]);
  });

  it('les appels privilégiés existent bien, mais seulement au coffre', () => {
    // Garde-fou du test lui-même : si ces motifs ne trouvaient plus rien nulle part, ils seraient devenus inutiles.
    const hits = FILES.filter((f) => SOURCE.test(f) && !isTest(f) && FORBIDDEN.slice(0, 3).some(([re]) => re.test(read(f))));
    expect(hits).toEqual(expect.arrayContaining(['apps/forge-web/src/components/ApprovalDialog.tsx', 'apps/forge-web/src/views/Control.tsx', 'apps/forge-web/src/desktop.ts']));
    for (const f of hits) expect(zone(f), f).toBe('vault');
  });
});

describe('La garde GitHub ne peut pas être contournée par la demande qu’elle juge', () => {
  const workflow = read('.github/workflows/core-guard.yml');
  const PRIVILEGED = /^\s*(pull_request_target|workflow_run):/m;
  it('elle tourne avec la version de main et n’exécute jamais le code proposé', () => {
    expect(workflow).toMatch(/^\s*workflow_run:/m);
    expect(workflow).not.toMatch(/^\s*pull_request(_target)?:/m);
    expect(workflow).toMatch(/ref:\s*\$\{\{\s*github\.event\.repository\.default_branch\s*\}\}/);
    expect(workflow).not.toMatch(/head_(sha|branch|repository)|head\.(sha|ref)|github\.head_ref|merge_commit_sha|refs\/pull/);
    expect(workflow).toMatch(/persist-credentials:\s*false/);
    expect(workflow).not.toMatch(/(pnpm|npm|yarn)\s+(install|ci|run)/);
    expect(workflow).toMatch(/node \.github\/scripts\/core-guard\.ts/);
  });
  it('tout flux privilégié (« pull_request_target », « workflow_run ») n’écrit que des statuts et n’exécute jamais le code proposé', () => {
    const flows = FILES.filter((f) => /^\.github\/workflows\/.+\.ya?ml$/.test(f)).map((f) => [f, read(f)] as const).filter(([, t]) => PRIVILEGED.test(t));
    expect(flows.map(([f]) => f)).toContain('.github/workflows/core-guard.yml');
    for (const [f, t] of flows) {
      const writes = [...t.matchAll(/^\s+([a-z-]+):\s*write\s*$/gm)].map((m) => m[1]);
      expect(writes.filter((w) => w !== 'statuses'), f).toEqual([]);
      expect(t, f).not.toMatch(/write-all/);
      expect(t, f).not.toMatch(/head_(sha|branch|repository)|head\.(sha|ref)|github\.head_ref|merge_commit_sha|refs\/pull/);
      expect(t, f).not.toMatch(/secrets\./);
      expect(t, f).not.toMatch(/(pnpm|npm|yarn)\s+(install|ci|run)/);
    }
  });
  it('ses permissions : lecture, et seulement l’écriture du verdict (statut de commit)', () => {
    const perms = [...workflow.matchAll(/^\s+([a-z-]+):\s*(read|write|none)\s*$/gm)].map((m) => `${m[1]}:${m[2]}`);
    expect(perms.length).toBeGreaterThan(0);
    expect(perms.filter((p) => p.endsWith(':write'))).toEqual(['statuses:write']);
    expect(workflow).toMatch(/^permissions:\s*\{\}\s*$/m);
  });
});
