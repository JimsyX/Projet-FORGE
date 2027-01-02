import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { isBreakdown, newRecipe, RecipeError, AssetLoadError, EditorError, EngineError, formatBytes, isSceneId, splitImport, toAssetLoadError, looksLikeTestScene, EFFECTS, isEffectId, PAPER, ORBIT_RADIANS_PER_PIXEL, pinchZoomFactor, wheelZoomFactor, probeGraphics, SAMPLE_MODEL_NAME, SCENE_BACKGROUND, startEngine, REST_MS, toEngineError, webgpuSelfTest, type AssetInfo, type EngineInfo, type EngineModule, type EngineStats, type RawEngine, type Scheduler } from '../src/index.ts';

const INFO: EngineInfo = { version: '0.1.0', api: 'webgpu', adapter: 'test', software: false, integrated: false, mobile: false, compute: true, quality: 'rt-quality', msaa: 4, maxTexture: 8192, format: 'Bgra8Unorm', maxEntities: 50000, assetLimits: { maxFileBytes: 64 << 20, maxImageSide: 4096, maxVertices: 2e6, maxSoundSeconds: 180, budgetBytes: 512 << 20 } };

const ASSET: AssetInfo = { id: 42, name: 'maison.glb', kind: 'model', format: 'glb', status: 'ready', progress: 1, bytes: 12345, key: '00ab-12', parts: 3, vertices: 70, triangles: 40, images: 1 };

function fakeRaw(overrides: Partial<RawEngine> = {}) {
  let frames = 0;
  const calls = { loads: [] as [string, number, string[], number][], shown: [] as number[], moves: [] as (string | undefined)[], released: [] as number[], resize: [] as number[][], freed: 0, counts: [] as number[], scenes: [] as string[], orbits: [] as number[][], zooms: [] as number[], aimed: [] as number[][], kept: [] as number[], views: [] as unknown[], effects: [] as [string, number][], recipes: [] as unknown[], editor: [] as string[], play: [] as string[] };
  const raw: RawEngine = {
    frame: () => (frames++, false),
    wake: () => {},
    resize: (w, h, r) => void calls.resize.push([w, h, r]),
    info: () => INFO,
    stats: (): EngineStats => ({ fps: 60, frameMs: 16.7, frames, skipped: 0, errors: 0, lost: false, width: 1, height: 1, entities: 1, updateMs: 0.1, steps: frames, droppedSteps: 0, scene: 'cubes', effect: 'aucun', intensity: 1, drawCalls: 1, assetsPending: 0, assetsBytes: 0, assetMs: 0, gpuMeshes: 0, gpuTextures: 0, gpuBytes: 0, shownAsset: 0, wantedAsset: 0 }),
    setEntityCount: (n) => (calls.counts.push(n), n),
    setScene: (id) => (calls.scenes.push(id), 7),
    orbit: (a, b) => (calls.orbits.push([a, b]), true),
    zoom: (f) => (calls.zooms.push(f), true),
    aim: (...at) => (calls.aimed.push(at), true),
    keepWidth: (a) => (calls.kept.push(a), true),
    lookFrom: (angle) => (calls.views.push(angle), true),
    showWidth: (m) => (calls.views.push(m), true),
    slide: (x, y) => (calls.views.push([x, y]), true),
    setEffect: (id, i) => void calls.effects.push([id, i]),
    setRecipes: (recipes) => void calls.recipes.push(recipes),
    free: () => void calls.freed++,
    capture: async (w, h) => new Uint8Array(w * h * 4).fill(7),
    loadAsset: (name, bytes, names, files) => {
      if (bytes.length > 10) throw new Error('file-too-large: fichier trop lourd : 1,0 Mo (au plus 0,5 Mo)');
      calls.loads.push([name, bytes.length, names, files.length]);
      return calls.loads.length;
    },
    loadSampleAsset: () => 42,
    sampleModelBytes: () => new Uint8Array([103, 108, 84, 70]),
    assetInfo: (id) => (id === 42 ? ASSET : null),
    assetList: () => [ASSET],
    showAsset: (id, real) => {
      if (id === 13) throw new Error('not-visual: un son ne s’affiche pas');
      calls.shown.push(real ? -id : id);
      return id === 42;
    },
    reshapeAsset: (bytes) => {
      if (bytes.length > 10) throw new Error('other-model: ce n’est pas le même modèle');
      calls.moves.push(`forme ${bytes.length}`);
    },
    closeAsset: (part) => void calls.moves.push(part ? `de près ${part}` : 'de loin'),
    portraitAsset: async (side) => new Uint8Array(side * side * 4).fill(9),
    aimAsset: (x) => (x > 1 ? new Float32Array() : new Float32Array([1, 2, 3, 0, 0, -1])),
    releaseAsset: (id) => void calls.released.push(id),
    editorPick: (x) => (x < 0 ? 3 : -1),
    editorSelect: (id) => (calls.editor.push(`select ${id}`), true),
    editorBegin: (id, tool, x, y) => (calls.editor.push(`begin ${id} ${tool} ${x} ${y}`), true),
    editorDrag: (x, y) => (calls.editor.push(`drag ${x} ${y}`), true),
    editorResizeBy: (f) => (calls.editor.push(`resize ${f}`), true),
    editorEnd: () => (calls.editor.push('end'), true),
    editorCancel: () => (calls.editor.push('cancel'), true),
    editorAdd: (kind) => {
      if (kind === 'plein') throw new Error('too-many-objects: La scène a déjà le nombre maximal d’objets.');
      calls.editor.push(`add ${kind}`);
      return 7;
    },
    editorAddAsset: (asset, realSize) => {
      if (asset === 1) throw new Error('not-a-model: seul un modèle 3D');
      calls.editor.push(`add-asset ${asset} ${realSize}`);
      return 8;
    },
    editorUpdate: (o) => void calls.editor.push(`update ${o.id}`),
    editorRemove: (id) => void calls.editor.push(`remove ${id}`),
    editorDuplicate: (id) => id + 1,
    editorUndo: () => true,
    editorRedo: () => false,
    editorSetSnap: (on) => void calls.editor.push(`snap ${on}`),
    editorState: () => ({ objects: [], selection: 5, chosen: [5], map: null, canUndo: true, canRedo: false, snap: true, revision: 3, gesture: false, missing: [] }),
    editorLoad: (objects) => objects.length,
    editorToggle: () => true,
    editorBind: () => true,
    editorRemoveChosen: () => true,
    editorDuplicateChosen: () => true,
    mapDraw: () => true,
    mapCancel: () => false,
    mapStarter: () => true,
    mapLowWalls: () => undefined,
    mapPlan: () => null,
    editorProject: (x, y) => new Float32Array([x / 10, y / 10]),
    playStart: (setup, luck) => {
      if (setup.rules.length > 1) throw new Error('unknown-group: Règle 2 : Aucun objet de la scène n’est dans ce groupe.');
      calls.play.push(`start ${setup.rules.length}${luck === undefined ? '' : ` hasard ${luck}`}`);
    },
    playStop: () => void calls.play.push('stop'),
    playRestart: () => void calls.play.push('restart'),
    playInput: (dx, dy) => void calls.play.push(`input ${dx} ${dy}`),
    playButton: () => void calls.play.push('button'),
    playTap: (x) => (x > 0 ? 4 : -1),
    playState: () => ({ steps: 3, counters: [], message: null, speaker: null, ended: null, acting: false, overloaded: false, hero: false, physics: false, revision: 1, fingerprint: '00' }),
    playSounds: () => ({ listener: [0, 1, 5, 0, 0, -1], music: null, sounds: [{ sound: 'ding', at: [1, 0, 0], step: 2 }], step: 3 }),
    moveAsset: (clip) => (calls.moves.push(clip), clip !== 'Absent'),
    faceAsset: (mood, text) => (calls.moves.push(`visage ${mood}|${text}`), true),
    assetMoving: () => calls.moves.length > 0,
    assetSound: (id) => (id === 42 ? { sampleRate: 8000, channels: 1, samples: new Float32Array([0, 0.5, -0.5]) } : null),
    ...overrides,
  };
  return { raw, calls, frames: () => frames };
}

/** Une boucle d'images pilotée à la main. */
function manualScheduler() {
  let next = 1;
  const pending = new Map<number, (t: number) => void>();
  const scheduler: Scheduler = {
    request: (cb) => (pending.set(next, cb), next++),
    cancel: (id) => void pending.delete(id),
  };
  const step = (t: number) => {
    const callbacks = [...pending.values()];
    pending.clear();
    callbacks.forEach((cb) => cb(t));
  };
  return { scheduler, step, pending };
}

/** Une fausse photo : le fond partout, un carré coloré au centre. */
function scene(width: number, height: number, cube = true, back: readonly number[] = SCENE_BACKGROUND) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const inside = cube && Math.abs(x - width / 2) < width / 5 && Math.abs(y - height / 2) < height / 5;
      data.set([...(inside ? [240, 110, 30] : back), 255], (y * width + x) * 4);
    }
  return { width, height, data };
}

const canvas = { clientWidth: 320, clientHeight: 180 } as HTMLCanvasElement;
const moduleWith = (raw: RawEngine, startSpy = vi.fn()): EngineModule => ({
  startEngine: async (...args) => (startSpy(...args), raw),
  webgpuSelfTest: async (w, h) => scene(w, h).data,
  engineVersion: () => '0.1.0',
});

describe('chargeur du moteur', () => {
  it('démarre, dessine une image par tour de boucle et suit la taille', async () => {
    const { raw, calls, frames } = fakeRaw();
    const loop = manualScheduler();
    const start = vi.fn();
    const handle = await startEngine(canvas, { load: async () => moduleWith(raw, start), scheduler: loop.scheduler, mobile: true, pixelRatio: () => 3 });
    expect(start).toHaveBeenCalledWith(canvas, false, true, undefined);
    expect(handle.info.api).toBe('webgpu');
    expect(calls.resize).toEqual([[320, 180, 3]]);
    loop.step(16);
    loop.step(32);
    expect(frames()).toBe(2);
    expect(handle.running).toBe(true);
    handle.resize(640, 360);
    expect(calls.resize.at(-1)).toEqual([640, 360, 3]);
  });

  it('au repos, ne regarde plus que quatre fois par seconde, et se réveille au premier ordre', async () => {
    let resting = true;
    let woken = 0;
    let frames = 0;
    const { raw } = fakeRaw({ frame: () => (frames++, resting), wake: () => void woken++ });
    const loop = manualScheduler();
    const naps: { callback: () => void; ms: number; on: boolean }[] = [];
    loop.scheduler.later = (callback, ms) => {
      const nap = { callback, ms, on: true };
      naps.push(nap);
      return () => void (nap.on = false);
    };
    const nap = () => naps.at(-1)!;
    const page = { ...canvas, dataset: {} } as HTMLCanvasElement;
    const handle = await startEngine(page, { load: async () => moduleWith(raw), scheduler: loop.scheduler });
    loop.step(16);
    expect([frames, loop.pending.size, nap().ms, nap().on]).toEqual([1, 0, REST_MS, true]);
    expect(handle.running, 'au repos, il tourne toujours').toBe(true);
    expect(page.dataset, 'la page le sait').toEqual({ resting: 'true' });

    // Regarder ne réveille pas.
    handle.stats();
    handle.editor.state();
    handle.editor.pick({ x: 0, y: 0 });
    handle.play.state();
    handle.assets();
    await handle.capture(4, 4);
    expect([loop.pending.size, nap().on]).toEqual([0, true]);

    // Un coup d'œil, puis il se rendort.
    nap().callback();
    expect(loop.pending.size).toBe(1);
    loop.step(300);
    expect([frames, naps.length, loop.pending.size]).toEqual([2, 2, 0]);

    // Chaque ordre réveille tout de suite, une seule fois.
    const orders: (() => unknown)[] = [
      () => handle.orbit(5, 0),
      () => handle.zoom(1.1),
      () => handle.resize(10, 10),
      () => handle.setScene('cubes'),
      () => handle.setEffect('anime', 1),
      () => handle.setRecipes([]),
      () => handle.showAsset(42),
      () => handle.releaseAsset(42),
      () => handle.editor.add('cube'),
      () => handle.editor.drag({ x: 0, y: 0 }),
      () => handle.editor.undo(),
      () => handle.play.start({ counters: [], rules: [] }),
      () => handle.play.stop(),
    ];
    for (const give of orders) {
      give();
      give();
      expect([loop.pending.size, nap().on], String(give)).toEqual([1, false]);
      loop.step(400);
      expect([loop.pending.size, nap().on], String(give)).toEqual([0, true]);
    }

    // Tant que quelque chose bouge, la boucle garde son rythme.
    resting = false;
    handle.orbit(1, 0);
    const before = naps.length;
    loop.step(500);
    loop.step(516);
    expect([naps.length, loop.pending.size]).toEqual([before, 1]);
    expect(page.dataset).toEqual({ resting: 'false' });

    // Page cachée pendant le repos, puis de retour : l'image est redessinée.
    resting = true;
    loop.step(532);
    handle.pause();
    expect([handle.running, nap().on, loop.pending.size]).toEqual([false, false, 0]);
    handle.orbit(1, 0);
    expect(loop.pending.size, 'en pause, un ordre ne relance rien').toBe(0);
    const already = woken;
    handle.resume();
    handle.resume();
    expect([woken - already, loop.pending.size]).toEqual([1, 1]);
    loop.step(600);
    handle.stop();
    expect([nap().on, loop.pending.size, handle.running]).toEqual([false, 0, false]);
  });

  it('se met en pause, reprend, puis s’arrête en libérant la mémoire une seule fois', async () => {
    const { raw, calls, frames } = fakeRaw();
    const loop = manualScheduler();
    const handle = await startEngine(canvas, { load: async () => moduleWith(raw), scheduler: loop.scheduler });
    handle.pause();
    loop.step(16);
    expect(frames()).toBe(0);
    expect(handle.running).toBe(false);
    handle.resume();
    handle.resume();
    expect(loop.pending.size).toBe(1);
    loop.step(32);
    expect(frames()).toBe(1);
    handle.stop();
    handle.stop();
    expect(calls.freed).toBe(1);
    expect(handle.stopped).toBe(true);
    handle.resume();
    loop.step(48);
    expect(frames()).toBe(1);
    expect(handle.stats().frames).toBe(1);
  });

  it('14n-3 · en pause, un canvas qui change de taille est redessiné une fois, sans avancer', async () => {
    const times: number[] = [];
    let woken = 0;
    const { raw } = fakeRaw({ frame: (now) => (times.push(now), false), wake: () => void woken++ });
    const loop = manualScheduler();
    const handle = await startEngine(canvas, { load: async () => moduleWith(raw), scheduler: loop.scheduler });
    loop.step(16);
    handle.pause();
    const before = woken;
    handle.resize(640, 360);
    // L'horloge est oubliée juste avant : cette image ne compte aucun temps.
    expect([times.length, woken - before, loop.pending.size, handle.running]).toEqual([2, 1, 0, false]);
    handle.resume();
    handle.resize(320, 180);
    expect([times.length, loop.pending.size]).toEqual([2, 1]);
    handle.stop();
  });

  it('un plantage pendant une image arrête le moteur et prévient l’interface', async () => {
    const { raw, calls } = fakeRaw({
      frame: () => {
        throw new Error('RuntimeError: unreachable');
      },
    });
    const loop = manualScheduler();
    const onError = vi.fn();
    const handle = await startEngine(canvas, { load: async () => moduleWith(raw), scheduler: loop.scheduler, onError });
    loop.step(16);
    expect(handle.stopped).toBe(true);
    expect(calls.freed).toBe(1);
    expect(onError.mock.calls[0]![0]).toBeInstanceOf(EngineError);
    expect(onError.mock.calls[0]![0].code).toBe('crashed');
    expect(loop.pending.size).toBe(0);
  });

  it('un moteur en panne, qui refuse tout ensuite, prévient quand même, une seule fois et avec la première cause', async () => {
    const jammed = () => {
      throw new Error('recursive use of an object detected which would lead to unsafe aliasing in rust');
    };
    for (const first of ['frame', 'assetInfo'] as const) {
      const { raw } = fakeRaw();
      const loop = manualScheduler();
      const onError = vi.fn();
      const handle = await startEngine(canvas, { load: async () => moduleWith(raw), scheduler: loop.scheduler, onError });
      // Comme le vrai : l'arrêt net laisse le moteur pris, et chaque appel suivant échoue, « free » compris.
      raw[first] = () => {
        Object.assign(raw, { stats: jammed, free: jammed, assetInfo: jammed, frame: jammed });
        throw new WebAssembly.RuntimeError('unreachable');
      };
      if (first === 'frame') loop.step(16);
      else expect(() => handle.assetInfo(1)).toThrow('unreachable');
      expect([handle.stopped, handle.running, loop.pending.size]).toEqual([true, false, 0]);
      expect(handle.assetInfo(1)).toBeNull();
      expect(onError).toHaveBeenCalledOnce();
      expect(onError.mock.calls[0]![0]).toMatchObject({ code: 'crashed', message: expect.stringContaining('(unreachable)') });
      handle.stop();
    }
    // Un refus n'est pas une panne : le moteur continue.
    expect(isBreakdown(new Error('not-a-model: seul un modèle 3D'))).toBe(false);
  });

  it('prend une photo de la scène, mais plus après l’arrêt', async () => {
    const handle = await startEngine(canvas, { load: async () => moduleWith(fakeRaw().raw), scheduler: manualScheduler().scheduler });
    const photo = await handle.capture(4.4, 0);
    expect([photo.width, photo.height, photo.data.length]).toEqual([4, 1, 16]);
    handle.stop();
    await expect(handle.capture(4, 4)).rejects.toMatchObject({ code: 'crashed' });
    const failing = await startEngine(canvas, { load: async () => moduleWith(fakeRaw({ capture: async () => Promise.reject(new Error('crashed: trop lent')) }).raw), scheduler: manualScheduler().scheduler });
    await expect(failing.capture(2, 2)).rejects.toThrow(/trop lent/);
  });

  it('refait une photo que la carte graphique a refusée (WebGL2), et ne rend jamais une image vide', async () => {
    /** Une carte graphique qui refuse les `refusals` prochaines photos ; `noise` : une erreur sans rapport. */
    const start = async (refusals: number, noise = 0) => {
      const pending: number[] = [];
      const gl = { NO_ERROR: 0, INVALID_FRAMEBUFFER_OPERATION: 0x506, OUT_OF_MEMORY: 0x505, getError: () => pending.shift() ?? 0 };
      let taken = 0;
      const { raw } = fakeRaw({
        info: () => ({ ...INFO, api: 'webgl2' }),
        capture: async (w, h) => {
          taken++;
          if (noise) pending.push(noise);
          if (refusals-- > 0) pending.push(0x506);
          return new Uint8Array(w * h * 4).fill(taken);
        },
      });
      const handle = await startEngine({ ...canvas, getContext: () => gl } as unknown as HTMLCanvasElement, { load: async () => moduleWith(raw), scheduler: manualScheduler().scheduler });
      return { handle, pending, taken: () => taken };
    };
    const once = await start(1);
    // Une erreur d'avant la photo ne compte pas contre elle.
    once.pending.push(0x506);
    expect((await once.handle.capture(1, 1)).data[0]).toBe(2);
    expect(once.taken()).toBe(2);
    // Une autre erreur, sans effet sur l'image, ne la fait pas refaire.
    const noisy = await start(0, 0x500);
    expect((await noisy.handle.capture(1, 1)).data[0]).toBe(1);
    const never = await start(9);
    await expect(never.handle.capture(1, 1)).rejects.toMatchObject({ code: 'no-photo' });
    expect(never.taken()).toBe(2);
  });

  it('transmet le choix de WebGL2 forcé', async () => {
    const start = vi.fn();
    await startEngine(canvas, { load: async () => moduleWith(fakeRaw().raw, start), scheduler: manualScheduler().scheduler, forceWebgl2: true });
    expect(start).toHaveBeenCalledWith(canvas, true, false, undefined);
  });

  it('traduit les erreurs du moteur en messages clairs', async () => {
    const noGpu: EngineModule = { startEngine: async () => Promise.reject(new Error('no-gpu: aucune carte graphique utilisable')), webgpuSelfTest: async () => Promise.reject(new Error('no-gpu: WebGPU absent')), engineVersion: () => '' };
    await expect(startEngine(canvas, { load: async () => noGpu })).rejects.toMatchObject({ code: 'no-gpu' });
    await expect(startEngine(canvas, { load: async () => Promise.reject(new EngineError('not-built')) })).rejects.toMatchObject({ code: 'not-built' });
    await expect(startEngine(canvas, { load: async () => Promise.reject(new Error('404')) })).rejects.toMatchObject({ code: 'load-failed' });
    expect(toEngineError(new Error('no-device: refus')).message).toContain('refus');
    expect(toEngineError('bizarre').code).toBe('crashed');
  });
});

describe('effets d’image et styles graphiques', () => {
  it('chaque effet a un nom et une explication, et le moteur connaît exactement les mêmes', () => {
    const rust = readFileSync(new URL('../../../engine/crates/engine-render/src/style.rs', import.meta.url), 'utf8');
    const known = [...rust.matchAll(/PostEffect::\w+ => "([a-z-]+)"/g)].map((m) => m[1]!);
    expect(known).toHaveLength(6);
    expect(EFFECTS.map((e) => e.id).sort()).toEqual([...known].sort());
    for (const e of EFFECTS) {
      expect(e.label.length, e.id).toBeGreaterThan(3);
      expect(e.hint, e.id).toMatch(/^[A-ZÀ-Ý].{15,}\.$/);
    }
    expect(isEffectId('comics')).toBe(true);
    expect(isEffectId('Comics')).toBe(false);
  });
});

describe('diagnostic WebGPU', () => {
  it('reconnaît la scène d’essai sur une photo', () => {
    expect(looksLikeTestScene(scene(40, 30))).toBe(true);
    expect(looksLikeTestScene(scene(40, 30, false))).toBe(false);
    expect(looksLikeTestScene({ width: 40, height: 30, data: new Uint8Array(40 * 30 * 4) })).toBe(false);
    expect(looksLikeTestScene({ width: 40, height: 30, data: new Uint8Array(10) })).toBe(false);
    // En crayonné, le fond doit être du papier.
    expect(looksLikeTestScene(scene(40, 30, true, PAPER), 'crayonne')).toBe(true);
    expect(looksLikeTestScene(scene(40, 30), 'crayonne')).toBe(false);
    expect(looksLikeTestScene(scene(40, 30, false, PAPER), 'crayonne')).toBe(false);
    expect(looksLikeTestScene(scene(40, 30), 'comics')).toBe(true);
  });

  it('renvoie la photo et son verdict, ou une erreur claire', async () => {
    const result = await webgpuSelfTest(async () => moduleWith(fakeRaw().raw), 32, 20);
    expect([result.width, result.height, result.ok]).toEqual([32, 20, true]);
    const asked = vi.fn(async (w: number, h: number) => scene(w, h, true, PAPER).data);
    const styled = await webgpuSelfTest(async () => ({ ...moduleWith(fakeRaw().raw), webgpuSelfTest: asked }), 32, 20, 'crayonne');
    expect(styled.ok).toBe(true);
    expect(asked).toHaveBeenCalledWith(32, 20, 'crayonne', undefined, undefined);
    const absent: EngineModule = { ...moduleWith(fakeRaw().raw), webgpuSelfTest: async () => Promise.reject(new Error('no-gpu: WebGPU absent')) };
    await expect(webgpuSelfTest(async () => absent)).rejects.toMatchObject({ code: 'no-gpu' });
    await expect(webgpuSelfTest(async () => Promise.reject(new EngineError('not-built')))).rejects.toMatchObject({ code: 'not-built' });
  });
});

describe('détection des capacités', () => {
  it('reconnaît WebGPU et WebGL2', async () => {
    const env = { navigator: { gpu: { requestAdapter: async () => ({}) } }, createCanvas: () => ({ getContext: (k: string) => (k === 'webgl2' ? {} : null) }) };
    expect(await probeGraphics(env)).toEqual({ webgpu: true, webgl2: true });
  });

  it('un appareil sans rien, ou qui lève une erreur, n’a ni l’un ni l’autre', async () => {
    expect(await probeGraphics({ navigator: {}, createCanvas: () => null })).toEqual({ webgpu: false, webgl2: false });
    const broken = { navigator: { gpu: { requestAdapter: async () => Promise.reject(new Error('x')) } }, createCanvas: () => ({ getContext: () => { throw new Error('y'); } }) };
    expect(await probeGraphics(broken)).toEqual({ webgpu: false, webgl2: false });
  });

  it('WebGPU présent sans adaptateur compte comme absent (cas de certains navigateurs)', async () => {
    expect((await probeGraphics({ navigator: { gpu: { requestAdapter: async () => null } }, createCanvas: () => null })).webgpu).toBe(false);
  });
});

describe('scène (ECS)', () => {
  it('change le nombre d’objets, borné entre 1 et le maximum du moteur', async () => {
    const { raw, calls } = fakeRaw();
    const handle = await startEngine(canvas, { load: async () => moduleWith(raw), scheduler: manualScheduler().scheduler });
    expect(handle.setEntityCount(1000)).toBe(1000);
    expect(handle.setEntityCount(0)).toBe(1);
    expect(handle.setEntityCount(2.6)).toBe(3);
    expect(handle.setEntityCount(1e9)).toBe(50000);
    expect(handle.setEntityCount(Number.NaN)).toBe(1);
    expect(calls.counts).toEqual([1000, 1, 3, 50000, 1]);
    handle.stop();
    expect(handle.setEntityCount(10)).toBe(0);
    expect(calls.counts).toHaveLength(5);
  });

  it('un plantage pendant le changement de scène arrête le moteur proprement', async () => {
    const onError = vi.fn();
    const { raw, calls } = fakeRaw({
      setEntityCount: () => {
        throw new Error('crashed: mémoire');
      },
    });
    const handle = await startEngine(canvas, { load: async () => moduleWith(raw), scheduler: manualScheduler().scheduler, onError });
    expect(handle.setEntityCount(10)).toBe(0);
    expect(handle.stopped).toBe(true);
    expect(calls.freed).toBe(1);
    expect(onError.mock.calls[0]?.[0]).toBeInstanceOf(EngineError);
  });

  it('change de scène, tourne et zoome la caméra, choisit l’effet d’image', async () => {
    const { raw, calls } = fakeRaw();
    const handle = await startEngine(canvas, { load: async () => moduleWith(raw), scheduler: manualScheduler().scheduler });
    expect(handle.setScene('objets')).toBe(7);
    expect(handle.setScene('inconnue' as 'plan')).toBe(0);
    expect(calls.scenes).toEqual(['objets']);
    expect(handle.orbit(10, -5)).toBe(true);
    expect(calls.orbits[0]![0]).toBeCloseTo(-10 * ORBIT_RADIANS_PER_PIXEL);
    expect(calls.orbits[0]![1]).toBeCloseTo(-5 * ORBIT_RADIANS_PER_PIXEL);
    expect(handle.orbit(Number.NaN, 1)).toBe(false);
    expect(handle.zoom(0.9)).toBe(true);
    expect(handle.zoom(0)).toBe(false);
    expect(handle.zoom(Number.POSITIVE_INFINITY)).toBe(false);
    expect(calls.zooms).toEqual([0.9]);
    // La largeur gardée (14o) : 0 veut dire « rien à garder » ; une valeur impossible n'arrive pas au moteur.
    expect([handle.aim(1, 2.5, -3), handle.aim(0, Number.NaN, 0)]).toEqual([true, false]);
    expect([1.5, 0, -1, Number.NaN, Number.POSITIVE_INFINITY].map((a) => handle.keepWidth(a))).toEqual([true, true, false, false, false]);
    expect(calls.kept).toEqual([1.5, 0]);
    // Les vues (14p-3) : le glissement part en pixels, et arrive en parts de l'écran, vers le haut.
    expect([handle.lookFrom('side'), handle.showWidth(9), handle.showWidth(0), handle.showWidth(Number.NaN)]).toEqual([true, true, false, false]);
    expect([handle.slide(canvas.clientWidth / 2, canvas.clientHeight / 4), handle.slide(Number.NaN, 0)]).toEqual([true, false]);
    expect(calls.views).toEqual(['side', 9, [1, -0.5]]);
    handle.setEffect('noir-et-blanc', 1.7);
    handle.setEffect('noir-et-blanc', Number.NaN);
    handle.setEffect('crayonné' as 'aucun', 0.5);
    handle.setEffect('crayonne', 0.5);
    expect(calls.effects).toEqual([
      ['noir-et-blanc', 1],
      ['noir-et-blanc', 0],
      ['crayonne', 0.5],
    ]);
    handle.stop();
    expect(handle.setScene('plan')).toBe(0);
    expect(handle.orbit(1, 1)).toBe(false);
  });

  it('donne les recettes au moteur une fois vérifiées ; un refus n’arrête pas le moteur, un plantage si', async () => {
    let answer: string | undefined;
    const { raw, calls } = fakeRaw({
      setRecipes: (recipes) => {
        if (answer) throw new Error(answer);
        calls.recipes.push(recipes);
      },
    });
    const handle = await startEngine(canvas, { load: async () => moduleWith(raw), scheduler: manualScheduler().scheduler, onError: vi.fn() });
    const marble = newRecipe([], 'marble');
    handle.setRecipes([marble]);
    expect(calls.recipes).toEqual([[marble]]);
    expect(() => handle.setRecipes([{ ...marble, id: 0 }])).toThrow(RecipeError);
    answer = 'recipe-too-heavy: trop de motifs';
    expect(() => handle.setRecipes([marble])).toThrow(new RecipeError('trop de motifs'));
    expect(handle.stopped).toBe(false);
    expect(calls.recipes).toHaveLength(1);
    answer = 'unreachable';
    handle.setRecipes([marble]);
    expect(handle.stopped).toBe(true);
  });

  it('un plantage pendant l’orbite arrête le moteur proprement', async () => {
    const onError = vi.fn();
    const { raw } = fakeRaw({
      orbit: () => {
        throw new Error('crashed: orbite');
      },
    });
    const handle = await startEngine(canvas, { load: async () => moduleWith(raw), scheduler: manualScheduler().scheduler, onError });
    expect(handle.orbit(3, 3)).toBe(false);
    expect(handle.stopped).toBe(true);
    expect(onError).toHaveBeenCalledOnce();
  });

  it('calcule le zoom de la molette et du pincement', () => {
    expect(wheelZoomFactor(0)).toBe(1);
    expect(wheelZoomFactor(100)).toBeGreaterThan(1);
    expect(wheelZoomFactor(-100)).toBeLessThan(1);
    expect(wheelZoomFactor(1e9)).toBe(wheelZoomFactor(500));
    expect(wheelZoomFactor(Number.NaN)).toBe(1);
    expect(pinchZoomFactor(100, 200)).toBe(0.5);
    expect(pinchZoomFactor(200, 100)).toBe(2);
    expect(pinchZoomFactor(100, 110)).toBeCloseTo(100 / 110);
    expect(pinchZoomFactor(0, 100)).toBe(1);
    expect(isSceneId('plan')).toBe(true);
    expect(isSceneId('autre')).toBe(false);
  });
});

describe('ressources importées', () => {
  it('choisit le fichier principal parmi ceux sélectionnés', () => {
    const f = (name: string) => ({ name });
    expect(splitImport([f('a.png'), f('scene.gltf'), f('scene.bin')])).toEqual({ main: f('scene.gltf'), extra: [f('a.png'), f('scene.bin')] });
    expect(splitImport([f('photo.JPG')])).toEqual({ main: f('photo.JPG'), extra: [] });
    expect(splitImport([f('notes.txt'), f('bruit.ogg')])).toEqual({ main: f('bruit.ogg'), extra: [] });
    // Un GLB se suffit : les autres fichiers ne l'accompagnent pas.
    expect(splitImport([f('x.png'), f('m.glb')])).toEqual({ main: f('m.glb'), extra: [] });
    expect(splitImport([f('seul.bin'), f('lisez-moi.md')])).toBeNull();
    expect(splitImport([])).toBeNull();
  });

  it('écrit les tailles lisiblement', () => {
    expect(formatBytes(0)).toBe('0 o');
    expect(formatBytes(900)).toBe('900 o');
    expect(formatBytes(1536)).toBe('1,5 Ko');
    expect(formatBytes(64 << 20)).toBe('64 Mo');
    expect(formatBytes(-1)).toBe('—');
    expect(formatBytes(Number.NaN)).toBe('—');
  });

  it('traduit les refus du moteur', () => {
    const e = toAssetLoadError(new Error('unknown-format: format inconnu (formats acceptés : PNG…)'));
    expect(e).toBeInstanceOf(AssetLoadError);
    expect(e.code).toBe('unknown-format');
    expect(e.message).toBe('format inconnu (formats acceptés : PNG…)');
    expect(toAssetLoadError('bizarre').code).toBe('failed');
  });

  it('importe, montre et oublie une ressource', async () => {
    const { raw, calls } = fakeRaw();
    const handle = await startEngine(canvas, { load: async () => moduleWith(raw), scheduler: manualScheduler().scheduler });
    const bytes = new Uint8Array([1, 2, 3]);
    expect(handle.loadAsset({ name: 'scene.gltf', bytes }, [{ name: 'scene.bin', bytes: new Uint8Array(4) }])).toBe(1);
    expect(calls.loads).toEqual([['scene.gltf', 3, ['scene.bin'], 1]]);
    expect(() => handle.loadAsset({ name: 'gros.glb', bytes: new Uint8Array(11) })).toThrow(AssetLoadError);
    try {
      handle.loadAsset({ name: 'gros.glb', bytes: new Uint8Array(11) });
    } catch (e) {
      expect((e as AssetLoadError).code).toBe('file-too-large');
    }
    expect(handle.loadSampleAsset()).toBe(42);
    expect(handle.assetInfo(42)?.name).toBe('maison.glb');
    // Un son décodé par le moteur (14j) : ses échantillons, pour Web Audio.
    expect(handle.assetSound(42)).toMatchObject({ sampleRate: 8000, channels: 1 });
    expect(handle.assetSound(7)).toBeNull();
    // Les octets de l'exemple, pour le garder sur l'appareil et le mettre dans un jeu (14g).
    expect(handle.sampleModel()).toEqual({ name: SAMPLE_MODEL_NAME, bytes: new Uint8Array([0x67, 0x6c, 0x54, 0x46]) });
    expect(handle.assets()).toHaveLength(1);
    expect(handle.showAsset(42)).toBe(true);
    expect(handle.showAsset(7)).toBe(false);
    expect(() => handle.showAsset(13)).toThrow('un son ne s’affiche pas');
    // « Voir bouger » : la démonstration, ou un mouvement du fichier (14q).
    expect([handle.moveAsset(), handle.moveAsset('Danse'), handle.moveAsset('Absent')]).toEqual([true, true, false]);
    expect(calls.moves).toEqual([undefined, 'Danse', 'Absent']);
    // Son visage (14q-2) : une expression, ou une phrase.
    expect([handle.faceAsset({ mood: 'joy' }), handle.faceAsset({ text: 'Oh !' })]).toEqual([true, true]);
    expect(calls.moves.slice(3)).toEqual(['visage joy|', 'visage |Oh !']);
    handle.releaseAsset(42);
    expect(calls.released).toEqual([42]);
    // Un refus n'arrête pas le moteur.
    expect(handle.stopped).toBe(false);
    handle.stop();
    expect(handle.assets()).toEqual([]);
    expect(handle.assetInfo(42)).toBeNull();
    expect(handle.assetSound(42)).toBeNull();
    expect(() => handle.loadSampleAsset()).toThrow(AssetLoadError);
    handle.releaseAsset(42);
    expect(calls.released).toEqual([42]);
  });

  it('modèle un personnage sans le recharger, s’approche, vise et photographie son visage (14q-3b)', async () => {
    const { raw, calls } = fakeRaw();
    const handle = await startEngine(canvas, { load: async () => moduleWith(raw), scheduler: manualScheduler().scheduler });
    expect(handle.showAsset(42, { real: true })).toBe(true);
    expect(calls.shown).toEqual([-42]);
    handle.reshapeAsset(new Uint8Array(4));
    handle.closeAsset('face');
    handle.closeAsset('hand');
    handle.closeAsset(null);
    expect(calls.moves).toEqual(['forme 4', 'de près face', 'de près hand', 'de loin']);
    // Un autre personnage : refusé clairement, le moteur continue.
    let refused: unknown;
    try {
      handle.reshapeAsset(new Uint8Array(11));
    } catch (e) {
      refused = e;
    }
    expect(refused).toBeInstanceOf(AssetLoadError);
    expect((refused as AssetLoadError).code).toBe('other-model');
    expect(handle.aimAsset(0, 0)).toEqual({ from: [1, 2, 3], toward: [0, 0, -1] });
    expect(handle.aimAsset(2, 0)).toBeNull();
    const photo = await handle.portraitAsset(16);
    expect([photo.width, photo.height, photo.data.length, photo.data[0]]).toEqual([16, 16, 1024, 9]);
    handle.stop();
    handle.closeAsset('face');
    expect(calls.moves).toHaveLength(4);
    expect(handle.aimAsset(0, 0)).toBeNull();
    expect(() => handle.reshapeAsset(new Uint8Array(4))).toThrow(AssetLoadError);
    await expect(handle.portraitAsset(16)).rejects.toThrow(EngineError);
  });

  it('connaît la scène « ressources »', () => {
    expect(isSceneId('ressources')).toBe(true);
  });

  it('transmet les ordres de l’éditeur et traduit ses refus', async () => {
    const { raw, calls } = fakeRaw();
    const handle = await startEngine(canvas, { load: async () => moduleWith(raw), scheduler: manualScheduler().scheduler });
    const ed = handle.editor;
    expect(isSceneId('editeur')).toBe(true);
    expect(ed.pick({ x: -0.5, y: 0 })).toBe(3);
    expect(ed.pick({ x: 0.5, y: 0 })).toBeNull();
    expect(ed.pick({ x: Number.NaN, y: 0 })).toBeNull();
    expect(ed.add('cube')).toBe(7);
    expect(ed.begin(7, 'move', { x: 0.1, y: 0.2 })).toBe(true);
    ed.drag({ x: 0.3, y: 0.2 });
    ed.drag({ x: Number.POSITIVE_INFINITY, y: 0 });
    ed.resizeBy(-1);
    ed.end();
    ed.select(null);
    expect(calls.editor).toEqual(['add cube', 'begin 7 move 0.1 0.2', 'drag 0.3 0.2', 'end', 'select -1']);
    expect(ed.selection()).toBe(5);
    expect(ed.project(1, 0, 0)?.x).toBeCloseTo(0.1, 6);
    // Un refus du moteur devient une erreur lisible ; le moteur continue.
    expect(() => ed.add('plein' as 'cube')).toThrow(EditorError);
    expect(() => ed.addAsset(1)).toThrow('Seul un modèle 3D');
    // Un modèle de la Conception 3D garde ses vraies dimensions ; un modèle importé est ramené à 1,6 m.
    expect(ed.addAsset(2, { realSize: true })).toBe(8);
    expect(ed.addAsset(3)).toBe(8);
    expect(calls.editor.slice(-2)).toEqual(['add-asset 2 true', 'add-asset 3 false']);
    expect(handle.stopped).toBe(false);
    handle.stop();
    expect(ed.state().objects).toEqual([]);
    expect(ed.add('cube')).toBe(-1);
    expect(ed.pick({ x: -0.5, y: 0 })).toBeNull();
  });
});

describe('mode jeu de la façade (14i)', () => {
  it('relaie les ordres, borne la manette et traduit les refus', async () => {
    const { raw, calls } = fakeRaw();
    const module: EngineModule = { startEngine: async () => raw, webgpuSelfTest: async () => new Uint8Array(), engineVersion: () => '0.1.0' };
    const handle = await startEngine({} as HTMLCanvasElement, { load: async () => module, scheduler: manualScheduler().scheduler, pixelRatio: () => 1 });
    handle.play.start({ counters: [], rules: [{ when: { kind: 'start' }, actions: [{ kind: 'restart' }] }] });
    handle.play.input(5, -0.4);
    handle.play.input(Number.NaN, -1);
    handle.play.button();
    expect(handle.play.tap({ x: 0.5, y: 0 })).toBe(4);
    expect(handle.play.tap({ x: -0.5, y: 0 })).toBeNull();
    expect(handle.play.tap({ x: Number.NaN, y: 0 })).toBeNull();
    expect(handle.play.state()).toMatchObject({ steps: 3, fingerprint: '00' });
    // Les sons du moment (14j), tels que le moteur les donne.
    expect(handle.play.sounds()).toEqual({ listener: [0, 1, 5, 0, 0, -1], music: null, sounds: [{ sound: 'ding', at: [1, 0, 0], step: 2 }], step: 3 });
    handle.play.restart();
    handle.play.stop();
    handle.play.start({ counters: [], rules: [] }, 7);
    expect(calls.play.pop()).toBe('start 0 hasard 7');
    expect(calls.play).toEqual(['start 1', 'input 1 0', 'input 0 -1', 'button', 'restart', 'stop']);
    const two = { counters: [], rules: [{ when: { kind: 'start' as const }, actions: [{ kind: 'restart' as const }] }, { when: { kind: 'button' as const }, actions: [{ kind: 'restart' as const }] }] };
    expect(() => handle.play.start(two)).toThrow(expect.objectContaining({ name: 'PlayError', code: 'unknown-group', rule: 1 }));
    handle.stop();
    expect(handle.play.state()).toBeNull();
    expect(handle.play.sounds()).toBeNull();
    handle.play.input(1, 1);
    expect(calls.play).toHaveLength(6);
  });
});
