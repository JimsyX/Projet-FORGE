import { useEffect } from 'react';

/**
 * Animations d'ambiance (phase 13a, décision U-2) : elles s'arrêtent quand l'appareil demande moins
 * d'animations, quand la fenêtre est cachée, quand la batterie est faible (et ne charge pas), quand
 * l'économie de données est active ou quand une IA de l'appareil répond. L'interface reste identique, seul le mouvement s'arrête.
 */
export interface MotionSignals {
  reducedMotion: boolean;
  hidden: boolean;
  battery?: { level: number; charging: boolean };
  saveData?: boolean;
  /** L'appareil calcule une réponse : sans carte graphique, l'ambiance lui prendrait un cœur entier. */
  computing?: boolean;
}

export const LOW_BATTERY = 0.2;

export function motionMode(s: MotionSignals): 'live' | 'still' {
  if (s.reducedMotion || s.hidden || s.saveData || s.computing) return 'still';
  if (s.battery && !s.battery.charging && s.battery.level <= LOW_BATTERY) return 'still';
  return 'live';
}

interface BatteryLike extends EventTarget {
  level: number;
  charging: boolean;
}

let computing = 0;
let apply = () => {};

/** Arrête l'ambiance pendant un gros calcul de l'appareil, et la relance quand tous sont finis. */
export async function whileStill<T>(work: () => Promise<T>): Promise<T> {
  computing++;
  apply();
  try {
    return await work();
  } finally {
    computing--;
    apply();
  }
}

/** Tient à jour `data-motion` sur la page (« live » ou « still ») ; les feuilles de style s'en servent. */
export function useMotionMode(): void {
  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryLike>; connection?: { saveData?: boolean } };
    let battery: BatteryLike | undefined;
    apply = () => {
      root.dataset.motion = motionMode({
        reducedMotion: media.matches,
        hidden: document.visibilityState === 'hidden',
        battery: battery ? { level: battery.level, charging: battery.charging } : undefined,
        saveData: nav.connection?.saveData === true,
        computing: computing > 0,
      });
    };
    const listener = () => apply();
    apply();
    media.addEventListener('change', listener);
    document.addEventListener('visibilitychange', listener);
    let closed = false;
    void nav.getBattery?.().then(
      (b) => {
        if (closed) return;
        battery = b;
        b.addEventListener('levelchange', listener);
        b.addEventListener('chargingchange', listener);
        apply();
      },
      () => undefined,
    );
    return () => {
      closed = true;
      apply = () => {};
      media.removeEventListener('change', listener);
      document.removeEventListener('visibilitychange', listener);
      battery?.removeEventListener('levelchange', listener);
      battery?.removeEventListener('chargingchange', listener);
    };
  }, []);
}
