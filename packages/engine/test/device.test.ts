import { describe, expect, it, vi } from 'vitest';
import { cardName, drawnBy, strongestCard } from '../src/device.ts';

describe('ce qui dessine (ADR-177)', () => {
  it('demande la carte la plus puissante et dit ce que le navigateur en sait', async () => {
    const requestAdapter = vi.fn(async () => ({ info: { vendor: 'intel', architecture: 'gen-12lp', description: '' } }));
    expect(await strongestCard({ requestAdapter })).toBe('intel gen-12lp');
    expect(requestAdapter).toHaveBeenCalledWith({ powerPreference: 'high-performance' });
  });

  it('se passe d’un navigateur qui ne dit rien, refuse ou n’a pas WebGPU', async () => {
    expect(await strongestCard({ requestAdapter: async () => null })).toBeUndefined();
    expect(await strongestCard({ requestAdapter: async () => ({}) })).toBeUndefined();
    expect(await strongestCard({ requestAdapter: async () => Promise.reject(new Error('non')) })).toBeUndefined();
    expect(await strongestCard(undefined)).toBeUndefined();
  });

  it('le processeur passe avant tout autre indice', () => {
    expect(drawnBy({ software: false, integrated: false, adapter: 'Mali-G78' })).toBe('carte');
    expect(drawnBy({ software: false, integrated: true, adapter: 'Intel UHD' })).toBe('integree');
    expect(drawnBy({ software: true, integrated: true, adapter: '' })).toBe('processeur');
  });

  it('n’annonce pas une carte quand le navigateur cache qui dessine', () => {
    const webkit = { software: false, integrated: false, adapter: 'Apple GPU' };
    expect(drawnBy(webkit, 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)')).toBe('inconnu');
    expect(drawnBy(webkit, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15')).toBe('carte');
    expect(drawnBy({ ...webkit, adapter: '' }, 'Macintosh')).toBe('inconnu');
  });

  it('écrit le nom de la carte comme sur sa boîte', () => {
    for (const [adapter, name] of [
      ['ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 (0x00002786) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'NVIDIA GeForce RTX 4070'],
      ['ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00005917) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'Intel UHD Graphics 620'],
      ['ANGLE (AMD, AMD Radeon RX 6600 Direct3D11 vs_5_0 ps_5_0, D3D11)', 'AMD Radeon RX 6600'],
      ['ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)', 'Apple M2'],
      ['ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6)', 'Mesa Intel UHD Graphics 620 (KBL GT2)'],
      ['Adreno (TM) 830', 'Adreno 830'],
      ['Mali-G78', 'Mali-G78'],
      ['', ''],
    ] as const)
      expect(cardName(adapter)).toBe(name);
  });
});
