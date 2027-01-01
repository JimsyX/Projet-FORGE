import { PROPOSED_MODELS } from '@eco/ai-hub';
import { describe, expect, it } from 'vitest';
import { suggest, type DeviceReport } from '../src/suggest.ts';

const base: DeviceReport = { gpu: true, phone: false, engine: true, installed: [], updateAvailable: false, memoryGb: 8, cores: 8 };
const ids = (r: DeviceReport) => suggest(r, PROPOSED_MODELS).map((s) => s.id);

describe('améliorations proposées par Forge', () => {
  it('le catalogue a trois niveaux, tous sous licence commerciale', () => {
    expect(PROPOSED_MODELS.map((m) => m.tier).filter(Boolean)).toEqual(expect.arrayContaining(['light', 'balanced', 'strong']));
  });
  it('une mise à jour passe avant tout', () => {
    expect(ids({ ...base, updateAvailable: true })[0]).toBe('update');
  });
  it('sans moteur : installer Ollama ; sans modèle : le léger ; avec le léger : l’équilibré', () => {
    expect(ids({ ...base, engine: false })).toContain('engine');
    expect(ids(base)).toEqual(['model-light']);
    expect(ids({ ...base, installed: ['qwen3.5:4b'] })).toEqual(['model-balanced']);
  });
  it('le plus gros seulement avec le moyen installé et une carte graphique', () => {
    const r = { ...base, installed: ['qwen3.5:4b', 'qwen2.5-coder:14b'] };
    expect(ids(r)).toEqual(['model-strong']);
    expect(ids({ ...r, gpu: false })).not.toContain('model-strong');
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
