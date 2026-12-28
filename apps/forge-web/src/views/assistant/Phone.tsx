import { PHONE_MODELS } from '@eco/ai-hub';
import { GateRefusedError } from '@eco/core';
import { useRef, useState } from 'react';
import { measure, removeModel, useChat, usePhone } from '../../chat.ts';
import { Badge, Card } from '../../components/ui.tsx';
import type { PhoneSpeed, PhoneState, PhoneTuning } from '../../desktop.ts';
import { Copy } from './Exchange.tsx';
import { ProposedModels } from './ModelGuide.tsx';

/**
 * L'IA du téléphone (ADR-170) : ce qu'il peut faire, le modèle à télécharger, et sa vitesse mesurée ici, pas
 * promise ailleurs.
 */

const number = (n: number, digits = 1) => n.toLocaleString('fr-FR', { maximumFractionDigits: digits });
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const HEAT = ['normale', 'tiède', 'chaude', 'trop chaude'] as const;

/** Avant le téléchargement : ce qui manque, ce que ça pèse, ou pourquoi ce téléphone ne peut pas. */
export function PhoneGuide() {
  const { phone, error } = usePhone();
  const { download } = useChat();
  if (error) return <p className="error" role="alert">{error}</p>;
  if (!phone) return <p className="muted">Forge regarde ce que ton téléphone peut faire…</p>;
  const problems = [...new Set(phone.models.flatMap((m) => m.problem ?? []))];
  if (!download && problems.length === phone.models.length) return problems.map((p) => <p key={p}>{p}</p>);
  return (
    <>
      <p>L’IA peut fonctionner dans ton téléphone, sans compte ni abonnement. Il manque son modèle, c’est lui qui répond. Une fois téléchargé, il fonctionne sans Internet.</p>
      <ProposedModels models={PHONE_MODELS} installed={[]} received={Object.fromEntries(phone.models.map((m) => [m.name, m.received]))} />
      <p className="muted">Mets-toi en Wi-Fi et garde Forge ouvert. Si le téléchargement se coupe, il reprendra où il en était.</p>
    </>
  );
}

/** Dans les réglages : la vitesse mesurée, la puce graphique, et supprimer le modèle. */
export function PhoneCard() {
  const { phone, refresh } = usePhone();
  if (!phone?.models.some((m) => m.ready)) return null;
  return (
    <Card title="L’IA de ton téléphone" icon="📱">
      <p className="muted">
        Tout se calcule ici, rien ne sort. Si tu quittes Forge, la réponse s’arrête et le téléphone retrouve sa mémoire. La première
        réponse est plus longue : le modèle se prépare. Moteur : LiteRT-LM, de Google (licence Apache 2.0).
      </p>
      {phone.models.filter((m) => m.ready).map((m) => <PhoneModel key={m.name} phone={phone} model={m} refresh={refresh} />)}
    </Card>
  );
}

function PhoneModel({ phone, model, refresh }: { phone: PhoneState; model: PhoneState['models'][number]; refresh: () => void }) {
  const { live } = useChat();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const controller = useRef<AbortController>(undefined);
  const { tuning } = model;
  const speed = tuning.gpu ? tuning.gpuSpeed : tuning.cpuSpeed;
  const size = PHONE_MODELS.find((m) => m.name === model.name)?.sizeGb;

  const act = async (doing: string, work: (signal: AbortSignal) => Promise<unknown>) => {
    const { signal } = (controller.current = new AbortController());
    setBusy(doing);
    setError(undefined);
    try {
      await work(signal);
    } catch (e) {
      if (!signal.aborted) setError(e instanceof GateRefusedError ? 'Refusé : rien n’a été supprimé.' : why(e));
    } finally {
      setBusy(undefined);
      refresh();
    }
  };

  return (
    <section aria-label={`Vitesse de ${model.name}`}>
      {speed ? (
        <>
          <p>
            <strong>Une réponse courte prend environ {number(speed.shortAnswer, 0)} s</strong> avec {tuning.gpu ? 'la puce graphique' : 'le processeur'} de ce téléphone.{' '}
            <Copy text={report(phone.device, model.name, tuning)} />
          </p>
          <p className="muted">{details(speed)}</p>
        </>
      ) : (
        <p>Mesure la vitesse réelle de ce téléphone : deux questions, environ une minute.</p>
      )}
      <GpuNote tuning={tuning} />
      {busy ? (
        <p role="status">
          {busy} <button className="btn btn-small" onClick={() => controller.current?.abort()}>Annuler</button>
        </p>
      ) : (
        <div className="row">
          <button className="btn btn-small" disabled={!!live} onClick={() => void act('Mesure en cours…', (s) => measure(model.name, false, s))}>
            {speed ? 'Mesurer à nouveau' : 'Mesurer la vitesse'}
          </button>
          {tuning.cpuSpeed && !tuning.gpuProblem && (
            <button className="btn btn-small" disabled={!!live} onClick={() => void act('Essai de la puce graphique…', (s) => measure(model.name, true, s))}>
              Essayer la puce graphique
            </button>
          )}
          <button className="btn btn-small btn-danger" disabled={!!live} onClick={() => void act('Suppression…', () => removeModel(model.name))}>
            Supprimer le modèle{size ? ` (${number(size)} Go)` : ''}
          </button>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

function GpuNote({ tuning: { gpu, cpuSpeed, gpuSpeed, gpuProblem } }: { tuning: PhoneTuning }) {
  if (gpuProblem) return <p className="muted">Puce graphique : pas utilisée. {gpuProblem} Le processeur répond.</p>;
  if (gpu) return <p><Badge tone="ok">Puce graphique</Badge> utilisée : elle va plus vite, et ses réponses sont justes.</p>;
  if (gpuSpeed) return <p className="muted">Puce graphique : essayée ({number(gpuSpeed.shortAnswer, 0)} s), pas assez rapide pour changer. Le processeur répond.</p>;
  if (cpuSpeed) return <p className="muted">La puce graphique peut aller plus vite. Sur certains téléphones, l’essai ferme Forge : rien n’est perdu, et Forge ne la proposera plus.</p>;
  return null;
}

function details(s: PhoneSpeed): string {
  return [
    `lit ${number(s.readPerSecond, 0)} jetons par seconde`,
    `en écrit ${number(s.writePerSecond)}`,
    `premier mot après ${number(s.firstMs / 1000)} s`,
    `chargement ${number(s.loadMs / 1000)} s`,
    `mémoire de Forge ${number(s.memoryMb / 1000)} Go`,
    ...(s.heat >= 0 ? [`température ${HEAT[Math.min(s.heat, 3)]}`] : []),
  ].join(' · ');
}

/** À coller dans une conversation : ni nom, ni contenu, seulement le modèle du téléphone et ses mesures. */
export function report(device: string, model: string, { cpuSpeed, gpuSpeed, gpuProblem, gpu }: PhoneTuning): string {
  const line = (name: string, s?: PhoneSpeed) => (s ? [`${name} : réponse courte ${number(s.shortAnswer)} s · ${details(s)}`] : []);
  return [
    `${device} · ${model}`,
    ...line('Processeur', cpuSpeed),
    ...line('Puce graphique', gpuSpeed),
    ...(gpuProblem ? [`Puce graphique : ${gpuProblem}`] : []),
    `Utilisé : ${gpu ? 'puce graphique' : 'processeur'}`,
  ].join('\n');
}
