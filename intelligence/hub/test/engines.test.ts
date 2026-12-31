import { describe, expect, it } from 'vitest';
import { engineAddress, LOCAL_ENGINES } from '../src/index.ts';

describe('moteurs d’IA locale', () => {
  it('ne mène qu’à des sites en https, avec des identifiants uniques', () => {
    expect(new Set(LOCAL_ENGINES.map((e) => e.id)).size).toBe(LOCAL_ENGINES.length);
    for (const e of LOCAL_ENGINES) expect(new URL(e.url).protocol).toBe('https:');
  });

  it('ne donne une adresse à régler que pour un moteur compatible OpenAI, toujours sur cette machine', () => {
    const addresses = LOCAL_ENGINES.map(engineAddress).filter(Boolean);
    expect(addresses.length).toBeGreaterThan(0);
    for (const a of addresses) expect(a).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(engineAddress(LOCAL_ENGINES.find((e) => e.link === 'app')!)).toBeNull();
    expect(engineAddress(LOCAL_ENGINES.find((e) => e.id === 'ollama')!)).toBeNull();
  });
});
