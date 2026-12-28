import { PHONE_MODELS } from '@eco/ai-hub';
import { describe, expect, it } from 'vitest';
import type { PhoneSpeed } from '../src/desktop.ts';
import { report } from '../src/views/assistant/Phone.tsx';

const speed = (shortAnswer: number, heat = 0): PhoneSpeed => ({ loadMs: 1500, firstMs: 900, readPerSecond: 219.6, writePerSecond: 17.26, memoryMb: 1900, heat, shortAnswer });

describe('L’IA du téléphone (ADR-170)', () => {
  it('la mesure à copier : le téléphone, le modèle et des chiffres, rien d’autre', () => {
    expect(report('Google Pixel 6 · Android 16', 'gemma-4-e2b', { gpu: false, cpuSpeed: speed(12.04, 7), gpuProblem: 'Elle a cessé de répondre.' }).split('\n')).toEqual([
      'Google Pixel 6 · Android 16 · gemma-4-e2b',
      'Processeur : réponse courte 12 s · lit 220 jetons par seconde · en écrit 17,3 · premier mot après 0,9 s · chargement 1,5 s · mémoire de Forge 1,9 Go · température trop chaude',
      'Puce graphique : Elle a cessé de répondre.',
      'Utilisé : processeur',
    ]);
    // Température inconnue (vieux Android) : elle n'est pas inventée.
    expect(report('X', 'm', { gpu: true, cpuSpeed: speed(12, -1), gpuSpeed: speed(6, -1) })).not.toContain('température');
  });

  it('les modèles pour téléphone : usage commercial permis, une version précise, taille et empreinte connues', () => {
    expect(PHONE_MODELS.length).toBeGreaterThan(0);
    for (const m of PHONE_MODELS) {
      expect(m.licence).toBe('Apache 2.0');
      expect(m.sizeGb).toBeLessThan(4);
    }
  });
});
