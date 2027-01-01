import { PROPOSED_MODELS } from '@eco/ai-hub';
import { describe, expect, it, vi } from 'vitest';
import { readDevice, suggest, type DeviceReport } from '../src/suggest.ts';

const base: DeviceReport = { gpu: true, phone: false, engine: true, downloader: true, installed: [], updateAvailable: false, memoryGb: 8, cores: 8 };
const ids = (r: DeviceReport) => suggest(r, PROPOSED_MODELS).map((s) => s.id);

describe('améliorations proposées par Forge', () => {
  it('le catalogue a trois niveaux, tous sous licence commerciale', () => {
    expect(PROPOSED_MODELS.map((m) => m.tier).filter(Boolean)).toEqual(expect.arrayContaining(['light', 'balanced', 'strong']));
  });
  it('une mise à jour passe avant tout', () => {
    expect(ids({ ...base, updateAvailable: true })[0]).toBe('update');
  });
  it('sans moteur : installer Ollama ; sans modèle : le léger ; avec le léger : l’équilibré', () => {
    expect(ids({ ...base, engine: false, downloader: false })).toContain('engine');
    expect(ids(base)).toEqual(['model-light']);
    expect(ids({ ...base, installed: ['qwen3.5:4b'] })).toEqual(['model-balanced']);
  });
  it('un autre moteur local ne permet pas de télécharger les modèles Ollama', () => {
    const suggestions = suggest({ ...base, downloader: false, installed: ['qwen3.5:4b'] }, PROPOSED_MODELS);
    expect(suggestions.map((s) => s.id)).toEqual(['engine']);
    expect(suggestions[0]?.why).toContain('Un autre moteur local répond');
  });
  it('choisit un modèle léger adapté à la mémoire connue, ou aucun si rien ne tient', () => {
    expect(suggest({ ...base, memoryGb: 4 }, PROPOSED_MODELS).find((s) => s.id === 'model-light')?.action).toEqual({ kind: 'install-model', model: 'qwen3.5:4b' });
    expect(suggest({ ...base, memoryGb: 3 }, PROPOSED_MODELS).find((s) => s.id === 'model-light')?.action).toEqual({ kind: 'install-model', model: 'qwen3:1.7b' });
    expect(suggest({ ...base, memoryGb: 2 }, PROPOSED_MODELS).some((s) => s.action?.kind === 'install-model')).toBe(false);
    expect(suggest({ ...base, memoryGb: undefined }, PROPOSED_MODELS).find((s) => s.id === 'model-light')?.action).toEqual({ kind: 'install-model', model: 'qwen3.5:4b' });
  });
  it('ne propose pas le modèle moyen quand le plus fort est déjà installé', () => {
    expect(ids({ ...base, installed: ['qwen3-coder:30b'] })).not.toContain('model-balanced');
  });
  it('le plus gros seulement avec le moyen installé et une carte graphique', () => {
    const r = { ...base, installed: ['qwen3.5:4b', 'qwen2.5-coder:14b'] };
    expect(ids(r)).toEqual(['model-strong']);
    expect(ids({ ...r, gpu: false })).not.toContain('model-strong');
  });
  it('ne déduit pas la carte graphique de la présence ou absence de WebGPU', () => {
    try {
      for (const navigator of [{ gpu: {} }, {}]) {
        vi.stubGlobal('navigator', navigator);
        const report = readDevice({ engine: true, downloader: true, installed: ['qwen2.5-coder:14b'], phone: false, updateAvailable: false });
        expect(report.gpu).toBeUndefined();
        expect(ids({ ...report, memoryGb: 8 })).not.toContain('model-strong');
        expect(ids(report)).not.toContain('need-gpu');
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('dit ses besoins quand l’appareil est limité, et ne propose rien de lourd', () => {
    const s = suggest({ ...base, gpu: false, memoryGb: 2, cores: 2, installed: ['qwen3.5:4b'] }, PROPOSED_MODELS);
    expect(s.filter((x) => x.need).map((x) => x.id)).toEqual(['need-gpu', 'need-memory', 'need-cores']);
    expect(s.some((x) => x.action?.kind === 'install-model')).toBe(false);
  });
  it('téléphone : pas de moteur ni de modèle proposés', () => {
    expect(ids({ ...base, phone: true, engine: false })).toEqual([]);
  });
});
