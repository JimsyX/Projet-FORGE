import { AI_MODES, type AIMode, type Sensitivity } from '@eco/contracts';
import type { HubStatus } from '@eco/ai-hub';
import { GateRefusedError } from '@eco/core';
import { useEffect, useState } from 'react';
import { Badge, Card } from '../components/ui.tsx';
import { MODE_LABELS, reloadIntelligence, type Intelligence } from '../intelligence.ts';
import { isDesktop, isMobileApp, loadDesktop } from '../platform.ts';

const explain = (e: unknown) => (e instanceof GateRefusedError ? 'Refusé : rien n’a été modifié.' : e instanceof Error ? e.message : String(e));
const LEVELS: Record<string, string> = { public: 'publiques', internal: 'internes', confidential: 'confidentielles', secret: 'secrètes' };
const AGENT_LABELS: Record<string, string> = { assistant: 'Assistant', architect: 'Architecte', analyst: 'Analyste' };
const OUTCOME: Record<string, [string, 'ok' | 'warn' | 'danger' | 'neutral']> = {
  ok: ['Réponse', 'ok'],
  cached: ['Cache', 'neutral'],
  refused: ['Refusé', 'warn'],
  failed: ['Échec', 'danger'],
};

/** Réglages et état de l'Intelligence Hub : mode, moteurs, modèles, journal (sans contenu). */
export default function HubPanel({ intel }: { intel: Intelligence; projectId?: string }) {
  const policy = intel.policy.get();
  const [status, setStatus] = useState<HubStatus>();
  const [error, setError] = useState<string>();
  const [rev, setRev] = useState(0);

  useEffect(() => {
    let alive = true;
    void intel.hub.status(rev > 0).then((s) => alive && setStatus(s));
    return () => {
      alive = false;
    };
  }, [intel, rev]);

  const change = async (patch: { mode?: AIMode; allowCloudFor?: Sensitivity[] }) => {
    setError(undefined);
    try {
      await intel.policy.set(patch);
    } catch (e) {
      setError(explain(e));
    }
  };
  const toggleCloud = (level: 'public' | 'internal', on: boolean) =>
    change({ allowCloudFor: on ? [...new Set([...policy.allowCloudFor, level])] : policy.allowCloudFor.filter((l) => l !== level) });

  const anyLocal = status?.providers.some((p) => p.location === 'local' && p.available);

  return (
    <>
      <Card title="Intelligence Hub" icon="🧠" actions={<button className="btn btn-small" onClick={() => setRev((r) => r + 1)}>Actualiser</button>}>
        <label className="field">
          <span>Où l’IA peut-elle fonctionner ?</span>
          <select aria-label="Mode de l’IA" value={policy.mode} onChange={(e) => void change({ mode: e.target.value as AIMode })}>
            {AI_MODES.map((m) => <option key={m} value={m}>{MODE_LABELS[m]}</option>)}
          </select>
        </label>
        <p className="muted">Données qui peuvent partir vers une IA distante, si tu en configures une :</p>
        <div className="row">
          <label className="toggle"><input type="checkbox" checked={policy.allowCloudFor.includes('public')} onChange={(e) => void toggleCloud('public', e.target.checked)} /><span>publiques</span></label>
          <label className="toggle"><input type="checkbox" checked={policy.allowCloudFor.includes('internal')} onChange={(e) => void toggleCloud('internal', e.target.checked)} /><span>internes</span></label>
        </div>
        <p className="muted">
          Les données <strong>confidentielles</strong> (e-mail, téléphone, IBAN…) restent sur ta machine, sauf si tu l’acceptes au cas par cas dans Forge Control.
          Un <strong>secret</strong> (clé, mot de passe) n’est jamais envoyé.
        </p>
        {error && <p className="error" role="alert">{error}</p>}

        <h3>Moteurs</h3>
        {!status ? (
          <p className="muted">Recherche des moteurs…</p>
        ) : (
          <ul className="engines">
            {status.providers.map((p) => (
              <li key={p.id}>
                <Badge tone={p.available ? 'ok' : 'neutral'}>{p.available ? 'Disponible' : 'Absent'}</Badge> {p.location === 'local' ? '💻' : '☁️'} {p.label}
              </li>
            ))}
          </ul>
        )}
        {status && status.models.length > 0 && (
          <table aria-label="Modèles disponibles">
            <thead><tr><th>Modèle</th><th>Où</th><th>Niveau</th><th>Contexte</th></tr></thead>
            <tbody>
              {status.models.map((m) => (
                <tr key={`${m.provider}/${m.name}`}>
                  <td>{m.name}{m.stability === 'preview' && <> <Badge tone="warn">aperçu</Badge></>}</td>
                  <td>{m.location === 'local' ? 'Cette machine' : 'Distant'}</td>
                  <td>{'★'.repeat(m.quality)}</td>
                  <td>{Math.round(m.contextTokens / 1000)} k</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {status && !anyLocal && (
          <p className="muted">
            Aucun moteur local n’est lancé. Pour une IA qui fonctionne hors ligne : installe <strong>Ollama</strong>, puis télécharge un modèle
            (par exemple <code>ollama pull qwen2.5:3b</code> ; 3 milliards de paramètres ou plus pour l’Architecte).
          </p>
        )}
      </Card>

      {isDesktop && !isMobileApp && <CloudProviders onChange={() => void reloadIntelligence().then(() => setRev((r) => r + 1))} />}
      {isMobileApp && (
        <Card title="IA distantes" icon="☁️">
          <p className="muted">
            Sur téléphone, les IA distantes se configurent pour l’instant sur l’ordinateur. Le coffre-fort du téléphone (Keystore Android)
            garde déjà ta clé de publication ; aucune clé n’est jamais enregistrée en clair.
          </p>
        </Card>
      )}

      <Card title="Journal de l’IA" icon="🧾">
        <p className="muted">Ce que Forge retient de chaque demande : qui, quel modèle, où, combien de temps. Jamais le contenu.</p>
        {intel.log.length === 0 ? (
          <p className="muted">Aucune demande pour l’instant.</p>
        ) : (
          <table aria-label="Journal de l’IA">
            <thead><tr><th>Heure</th><th>Qui</th><th>Résultat</th><th>Modèle</th><th>Données</th><th>Détail</th></tr></thead>
            <tbody>
              {intel.log.slice(0, 15).map((e, i) => (
                <tr key={i}>
                  <td>{new Date(e.at).toLocaleTimeString('fr-FR')}</td>
                  <td>{AGENT_LABELS[e.agent] ?? e.agent}</td>
                  <td><Badge tone={OUTCOME[e.outcome]![1]}>{OUTCOME[e.outcome]![0]}</Badge></td>
                  <td>{e.model ? `${e.location === 'cloud' ? '☁️' : '💻'} ${e.model}` : '—'}</td>
                  <td>{LEVELS[e.sensitivity] ?? e.sensitivity}</td>
                  <td className="muted">{e.durationMs !== undefined ? `${(e.durationMs / 1000).toFixed(1)} s · ` : ''}{e.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}

type CloudList = Awaited<ReturnType<Awaited<ReturnType<typeof loadDesktop>>['listCloudProviders']>>;

/** IA distantes (ordinateur uniquement) : la clé va dans le trousseau du système, jamais dans la page. */
function CloudProviders({ onChange }: { onChange: () => void }) {
  const [list, setList] = useState<CloudList>();
  const [form, setForm] = useState({ id: '', label: '', baseUrl: 'https://', model: '', quality: 4, contextTokens: 128000, key: '' });
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [rev, setRev] = useState(0);

  useEffect(() => {
    void loadDesktop().then((d) => d.listCloudProviders()).then(setList, (e: unknown) => setError(explain(e)));
  }, [rev]);

  const act = async (fn: (d: Awaited<ReturnType<typeof loadDesktop>>) => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    try {
      await fn(await loadDesktop());
      onChange();
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
      setRev((r) => r + 1);
    }
  };

  const save = () =>
    act(async (d) => {
      const secretRef = `secret://forge/ia/${form.id}`;
      await d.saveCloudProvider({
        id: form.id,
        label: form.label,
        baseUrl: form.baseUrl.replace(/\/+$/, ''),
        secretRef,
        models: [{ name: form.model, quality: form.quality, contextTokens: form.contextTokens }],
      });
      if (form.key) await d.saveSecret(secretRef, form.key);
      setForm((f) => ({ ...f, key: '' }));
    });

  return (
    <Card title="IA distantes" icon="☁️">
      <p className="muted">
        Facultatif. Tout service compatible avec l’API « chat/completions ». La clé est rangée dans le trousseau de ton système ;
        le backend l’ajoute lui-même à chaque envoi et revérifie que rien de confidentiel ne part sans ton accord.
      </p>
      {list && list.length > 0 && (
        <ul className="engines">
          {list.map((p) => (
            <li key={p.id}>
              <Badge tone={p.hasKey ? 'ok' : 'warn'}>{p.hasKey ? 'Clé enregistrée' : 'Clé manquante'}</Badge> {p.label} · {p.models.map((m) => m.name).join(', ')}{' '}
              <button className="btn btn-small" disabled={busy} onClick={() => void act(async (d) => {
                await d.removeCloudProvider(p.id);
                if (p.hasKey) await d.deleteSecret(p.secretRef);
              })}>Retirer</button>
            </li>
          ))}
        </ul>
      )}
      <form className="grid-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label className="field"><span>Identifiant (minuscules)</span><input value={form.id} onChange={(e) => setForm({ ...form, id: e.target.value.toLowerCase() })} pattern="[a-z][a-z0-9-]{1,30}" required /></label>
        <label className="field"><span>Nom</span><input value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} required /></label>
        <label className="field"><span>Adresse (https)</span><input value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} pattern="https://.+" required /></label>
        <label className="field"><span>Modèle</span><input value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} required /></label>
        <label className="field"><span>Clé d’API</span><input type="password" autoComplete="off" value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} /></label>
        <button className="btn btn-primary" disabled={busy}>Enregistrer</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
    </Card>
  );
}
