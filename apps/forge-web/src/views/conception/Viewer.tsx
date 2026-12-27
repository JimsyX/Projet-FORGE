import { ENGINE_MESSAGES, followPage, startEngine, type AssetFile, type EffectId, type EngineHandle } from '@eco/engine';
import { useEffect, useRef, useState } from 'react';
import { attachOrbit, engineBuilt, loadEngine, mobileDevice } from '../../engine.ts';
import { ModelPreview, type PreviewState } from './preview.ts';

/* ------------------------------------------------------------------------------------------ */
/* La vue 3D                                                                                   */
/* ------------------------------------------------------------------------------------------ */

/**
 * La vue 3D de l'objet : le moteur de Forge (scène « ressources ») en orbite, au doigt ou à la
 * souris. Il démarre à la première création et s'arrête quand on quitte la page.
 */
export function Viewer({ file, effect, intensity }: { file: AssetFile | null; effect: EffectId; intensity: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [engine, setEngine] = useState<EngineHandle>();
  const [problem, setProblem] = useState<string>(() => (engineBuilt ? '' : ENGINE_MESSAGES['not-built']));
  const [state, setState] = useState<PreviewState>('empty');
  /** L'objet montré a des morceaux qui bougent (14p-4). */
  const [lively, setLively] = useState(false);
  const preview = useRef<ModelPreview>(undefined);
  const started = useRef(false);
  const alive = useRef(true);

  // Démarrage, une seule fois (React rejoue les effets au montage en mode développement).
  useEffect(() => {
    alive.current = true;
    if (!started.current && engineBuilt && canvas.current) {
      started.current = true;
      startEngine(canvas.current, { load: loadEngine, mobile: mobileDevice, onError: (e) => (setProblem(e.message), setEngine(undefined)) }).then(
        (handle) => {
          if (!alive.current) return handle.stop();
          handle.setScene('ressources');
          setEngine(handle);
        },
        (e: unknown) => alive.current && setProblem(e instanceof Error ? e.message : String(e)),
      );
    }
    return () => {
      alive.current = false;
    };
  }, []);

  // Suivi de la page, caméra en orbite, aperçu ; tout s'arrête avec la page.
  useEffect(() => {
    const target = canvas.current;
    if (!engine || !target) return;
    const unfollow = followPage(engine, target);
    const unorbit = attachOrbit(engine, target);
    const shown = new ModelPreview(engine);
    preview.current = shown;
    const timer = setInterval(() => {
      setState(shown.settle());
      setLively(shown.lively);
    }, 150);
    return () => {
      clearInterval(timer);
      unorbit();
      unfollow();
      shown.clear();
      preview.current = undefined;
      engine.stop();
    };
  }, [engine]);

  // Un nouveau fichier (une correction) : il remplace l'ancien dès qu'il est prêt. Les corrections
  // rapprochées (un curseur qu'on fait glisser) sont regroupées.
  useEffect(() => {
    const shown = preview.current;
    if (!engine || !shown || !file) return;
    const timer = setTimeout(() => {
      try {
        setState(shown.show(file));
      } catch (e) {
        setProblem(e instanceof Error ? e.message : String(e));
      }
    }, 60);
    return () => clearTimeout(timer);
  }, [engine, file]);

  useEffect(() => engine?.setEffect(effect, intensity), [engine, effect, intensity]);

  const overlay = problem ? '' : !engine ? 'Démarrage de la vue 3D…' : state === 'pending' || state === 'empty' ? 'Construction…' : '';
  return (
    <div className="engine-view conception-view" data-preview={state} data-testid="conception-view">
      <canvas ref={canvas} className="engine-canvas engine-orbit" aria-label="Vue 3D de l’objet : glisser pour tourner, pincer ou molette pour zoomer" data-engine-api={engine?.info.api ?? ''} />
      {overlay && <div className="engine-overlay">{overlay}</div>}
      {engine && lively && !overlay && (
        <button type="button" className="btn btn-small conception-move" onClick={() => engine.moveAsset()} title="Il marche sur place, saute et salue, comme dans un jeu" data-testid="conception-move">
          ▶ Voir bouger
        </button>
      )}
      {problem && (
        <div className="engine-overlay conception-problem" role="status">
          <p>
            {problem}
            <br />
            <small>Le plan, les mesures et l’export .glb restent disponibles.</small>
          </p>
        </div>
      )}
    </div>
  );
}
