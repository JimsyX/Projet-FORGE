/**
 * Ce qui dessine (ADR-177) : la carte graphique, celle rangée dans le processeur, ou le processeur seul.
 *
 * En clair : le moteur demande toujours la carte la plus puissante. Sans carte, il dessine quand même, plus
 * doucement, et la page le dit au lieu de laisser croire à une panne.
 */

/** Ce que WebGPU dit d'une carte ; chaque navigateur en remplit ce qu'il veut. */
interface CardInfo {
  vendor?: string;
  architecture?: string;
  description?: string;
}
export interface GpuApi {
  requestAdapter(options?: { powerPreference?: 'high-performance' | 'low-power' }): Promise<unknown>;
}

/** Ce que WebGPU dit de la carte la plus puissante, ou `undefined` : le moteur s'en passe. */
export async function strongestCard(gpu = (globalThis as { navigator?: { gpu?: GpuApi } }).navigator?.gpu): Promise<string | undefined> {
  try {
    const adapter = (await gpu?.requestAdapter({ powerPreference: 'high-performance' })) as { info?: CardInfo } | null | undefined;
    const { vendor, architecture, description } = adapter?.info ?? {};
    return [vendor, architecture, description].filter(Boolean).join(' ') || undefined;
  } catch {
    return undefined;
  }
}

/** `inconnu` : le navigateur cache qui dessine. */
export type DrawnBy = 'carte' | 'integree' | 'processeur' | 'inconnu';

/**
 * Qui dessine, d'après le moteur démarré.
 *
 * WebKit répond « Apple GPU » partout, même sous Ubuntu sans carte graphique (constaté dans Forge installé) :
 * ailleurs que sur un appareil Apple, ce nom ne dit rien, et on ne l'annonce pas.
 */
export function drawnBy(info: { software: boolean; integrated: boolean; adapter: string }, browser = (globalThis as { navigator?: { userAgent?: string } }).navigator?.userAgent ?? ''): DrawnBy {
  if (info.software) return 'processeur';
  if (info.integrated) return 'integree';
  const hidden = !info.adapter.trim() || (info.adapter.trim() === 'Apple GPU' && !/Mac|iPhone|iPad/.test(browser));
  return hidden ? 'inconnu' : 'carte';
}

/** Le nom de la carte tel qu'on le lit sur une boîte : « ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 (0x2786) Direct3D11…) » → « NVIDIA GeForce RTX 4070 ». */
export function cardName(adapter: string): string {
  const angle = /^ANGLE \([^,]*, (.*)\)$/.exec(adapter.trim())?.[1];
  const name = (angle ?? adapter)
    .replace(/^(Vulkan [\d.]+ \(|ANGLE Metal Renderer: )/, '')
    .replace(/ (Direct3D|OpenGL|D3D1)[\d ].*$/, '')
    .replace(/\s*\(0x[0-9a-f]+\).*$/i, '')
    .replace(/,.*$/, '')
    .replace(/\((R|TM|C)\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return name.slice(0, 60);
}
