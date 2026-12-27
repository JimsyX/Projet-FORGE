import type { AssetRig, EditorObject } from '@eco/engine';
import { describe, expect, it } from 'vitest';
import { motionChoices, motionHint, rigSummary, withAlive, withMood, withMotion } from '../src/views/engine/motion.ts';

const rig = (extra: Partial<AssetRig> = {}): AssetRig => ({ human: true, walks: false, bones: 68, clips: [], ...extra });
const CLIPS = [{ name: 'Walk', seconds: 1 }, { name: 'Danse', seconds: 2.4 }];
const model: EditorObject = { id: 1, name: 'Léa', kind: 'asset', asset: 'lea', position: [0, 0, 0], yaw: 0, size: [476, 1599, 313], color: '#ffffff' };

describe('ce qui fait bouger un personnage à squelette (14q)', () => {
  it('ne propose que ce qui marche vraiment', () => {
    expect(motionChoices(rig()).usual.map((c) => c.value)).toEqual(['auto', 'forge', '']);
    // Un animal : Forge ne sait faire marcher que les corps humains.
    expect(motionChoices(rig({ human: false })).usual.map((c) => c.value)).toEqual(['auto', '']);
    expect(motionChoices(rig({ clips: CLIPS })).clips).toEqual([
      { value: 'clip:Walk', label: 'Walk (1,0 s)' },
      { value: 'clip:Danse', label: 'Danse (2,4 s)' },
    ]);
  });

  it('dit ce que veut dire le choix', () => {
    expect(motionHint(rig(), 'auto')).toContain('Forge s’en charge');
    expect(motionHint(rig({ walks: true, clips: CLIPS }), 'auto')).toContain('mouvements de son fichier');
    expect(motionHint(rig({ human: false, clips: [CLIPS[1]!] }), 'auto')).toContain('choisis un de ses mouvements');
    expect(motionHint(rig({ clips: CLIPS }), 'clip:Danse')).toContain('se répète');
    expect(motionHint(rig(), 'clip:Danse')).toContain('n’est pas dans ce fichier');
    expect(motionHint(rig(), undefined)).toContain('sans bouger');
  });

  it('« Immobile » ne laisse aucune trace dans la scène', () => {
    expect(withMotion(model, 'forge')).toEqual({ ...model, motion: 'forge' });
    expect(withMotion(withMotion(model, 'clip:Danse'), '')).toEqual(model);
  });

  it('son visage : une expression au départ, vivant ou pas ; immobile, il n’en a plus', () => {
    const moving = withMotion(model, 'auto');
    expect(withMood(moving, 'angry')).toEqual({ ...moving, mood: 'angry' });
    expect(withMood(withMood(moving, 'angry'), '')).toEqual(moving);
    expect(withAlive(moving, true)).toEqual({ ...moving, alive: true });
    expect(withAlive(withAlive(moving, true), false)).toEqual(moving);
    const guard = withAlive(withMood(moving, 'angry'), true);
    expect(withMotion(guard, 'forge')).toEqual({ ...guard, motion: 'forge' });
    expect(withMotion(guard, '')).toEqual(model);
  });

  it('résume un squelette, ou dit pourquoi il ne bouge pas', () => {
    expect(rigSummary({})).toBeUndefined();
    expect(rigSummary({ rig: rig() })).toBe('squelette de 68 os, corps humain · aucun mouvement dans le fichier');
    expect(rigSummary({ rig: rig({ human: false, clips: CLIPS }) })).toBe('squelette de 68 os · 2 mouvements');
    expect(rigSummary({ rig: rig(), face: true })).toContain(' · visage expressif');
    expect(rigSummary({ stiff: 'pas encore pris en charge : trop d’os' })).toContain('ne sait pas faire bouger (pas encore');
  });
});
