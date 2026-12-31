import { AI_MODES, type AIMode, type AIPolicyPatch } from '@eco/contracts';
import { nonCommercial, type HubStatus } from '@eco/ai-hub';
import { GateRefusedError } from '@eco/core';
import { useEffect, useState } from 'react';
import { Badge, Card } from '../components/ui.tsx';
import { MODE_LABELS, reloadIntelligence, type Intelligence } from '../intelligence.ts';
import { useChat } from '../chat.ts';
import { isAndroidApp, isDesktop, isMobileApp, loadDesktop } from '../platform.ts';
import { OtherEngines, ProposedModels } from './assistant/ModelGuide.tsx';
import { PhoneCard } from './assistant/Phone.tsx';

const explain = (e: unknown) => (e instanceof GateRefusedError ? 'Refusé : rien n’a été modifié.' : e instanceof Error ? e.message : String(e));
const LEVELS: Record<string, string> = { public: 'publiques', internal: 'internes', confidential: 'confidentielles', secret: 'secrètes' };
const AGENT_LABELS: Record<string, string> = { assistant: 'Conversation', architect: 'Architecte', analyst: 'Analyste' };
const OUTCOME: Record<string, [string, 'ok' | 'warn' | 'danger' | 'neutral']> = {
  ok: ['Réponse', 'ok'],
  cached: ['Cache', 'neutral'],
  refused: ['Refusé', 'warn'],
  failed: ['Échec', 'danger'],
};

/** Une IA distante demande le coffre et la vérification du backend : application d'ordinateur seulement. */
const canGoRemote = isDesktop && !isMobileApp;

/** Réglages et état de l'Intelligence Hub : mode, moteurs, modèles, journal (sans contenu). */
export default function HubPanel({ intel }: { intel: Intelligence }) {
  const policy = intel.policy.get();
  const { download } = useChat();
  const [status, setStatus] = useState<HubStatus>();
  const [error, setError] = useState<string>();
  const [rev, setRev] = useState(0);
  const installing = download !== null;

  useEffect(() => {
    let alive = true;
    void intel.hub.status(true).then((s) => alive && setStatus(s));
    return () => {
      alive = false;
    };
  }, [intel, rev, installing]);

  const change = async (patch: AIPolicyPatch) => {
    setError(undefined);
    try {
      await intel.policy.set(patch);
    } catch (e) {
      setError(explain(e));
    }
  };
  const prefer = (id: string) => {
    const { assistant: _before, ...others } = policy.preferredModels ?? {};
    return change({ preferredModels: id ? { ...others, assistant: id } : others });
  };

  const engine = status?.providers.some((p) => p.location === 'local' && p.available);
  const talkers = status?.models.filter((m) => m.capabilities.includes('chat')) ?? [];
  const preferred = policy.preferredModels?.assistant ?? '';

  return (
    <>
      <Card title="Modèles" icon="🧠" actions={<button className="btn btn-small" onClick={() => setRev((r) => r + 1)}>Actualiser</button>}>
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
        {talkers.length > 0 && (
          <>
            <label className="field">
              <span>Modèle pour la conversation</span>
              <select aria-label="Modèle pour la conversation" value={talkers.some((m) => m.id === preferred) ? preferred : ''} onChange={(e) => void prefer(e.target.value)}>
                <option value="">Forge choisit le meilleur</option>
                {talkers.map((m) => <option key={m.id} value={m.id}>{m.location === 'cloud' ? '☁️ ' : ''}{m.name}</option>)}
              </select>
            </label>
            <table aria-label="Modèles disponibles">
              <thead><tr><th>Modèle</th><th>Où</th><th>Niveau</th></tr></thead>
              <tbody>
                {talkers.map((m) => (
                  <tr key={m.id}>
                    <td>
                      {m.name}
                      {m.stability === 'preview' && <> <Badge tone="warn">aperçu</Badge></>}
                      {nonCommercial(m.name) && <> <Badge tone="warn">pas pour un projet à vendre</Badge></>}
                    </td>
                    <td>{m.location === 'local' ? 'Cet appareil' : 'Distant'}</td>
                    <td><span role="img" aria-label={`${m.quality} sur 5`}>{'★'.repeat(m.quality)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        {status?.providers.some((p) => p.id === 'ollama' && p.available) && talkers.length > 0 && <ProposedModels installed={talkers.map((m) => m.name)} />}
        {status && !engine && !isAndroidApp && <p className="muted">Aucun moteur local n’est lancé sur cet appareil.</p>}
        {!isAndroidApp && <OtherEngines />}
      </Card>
      {isAndroidApp && <PhoneCard />}

      {canGoRemote && (
        <Card title="Confidentialité" icon="🔒">
          <label className="field">
            <span>Où l’IA peut-elle fonctionner ?</span>
            <select aria-label="Mode de l’IA" value={policy.mode} onChange={(e) => void change({ mode: e.target.value as AIMode })}>
              {AI_MODES.map((m) => <option key={m} value={m}>{MODE_LABELS[m]}</option>)}
            </select>
          </label>
          {policy.mode !== 'local-only' && (
            <label className="toggle">
              <input type="checkbox" checked={policy.allowCloudFor.includes('public')} onChange={(e) => void change({ allowCloudFor: e.target.checked ? ['public'] : [] })} />
              <span>Envoyer sans me redemander ce que j’écris hors d’un projet</span>
            </label>
          )}
          <p className="muted">
            Tout ce qui touche un <strong>projet</strong>, et les données <strong>personnelles</strong> (e-mail, téléphone, IBAN…), demande ton accord à chaque
            envoi. Un <strong>secret</strong> (clé, mot de passe) n’est jamais envoyé.
          </p>
        </Card>
      )}
      {error && <p className="error" role="alert">{error}</p>}

      {canGoRemote && <CloudProviders onChange={() => void reloadIntelligence().then(() => setRev((r) => r + 1))} />}
      <Card title="Journal de l’IA" icon="🧾">
        <p className="muted">Ce que Forge retient de chaque demande : qui, quel modèle, où, combien de temps. Jamais le contenu.</p>
        {intel.log.length === 0 ? (
          <p className="muted">Aucune demande pour l’instant.</p>
        ) : (
          <div className="table-scroll">
            <table className="ai-log" aria-label="Journal de l’IA">
              <thead><tr><th>Heure</th><th>Qui</th><th>Résultat</th><th>Modèle</th><th>Données</th><th>Détail</th></tr></thead>
              <tbody>
                {intel.log.slice(0, 15).map((e, i) => (
                  <tr key={i}>
                    <td>{new Date(e.at).toLocaleTimeString('fr-FR')}</td>
                    <td>{AGENT_LABELS[e.agent] ?? e.agent}</td>
                    <td><Badge tone={OUTCOME[e.outcome]![1]}>{OUTCOME[e.outcome]![0]}</Badge></td>
                    <td>{e.model ? `${e.location === 'cloud' ? '☁️' : '💻'} ${e.model}` : '—'}</td>
                    <td>{LEVELS[e.sensitivity] ?? e.sensitivity}</td>
                    <td className="muted">{e.durationMs !== undefined ? `${(e.durationMs / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} s · ` : ''}{e.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
        Facultatif, et inutilisé tant que le réglage ci-dessus dit « Sur cet appareil seulement ». Tout service compatible avec l’API « chat/completions ». La clé est rangée dans le trousseau de ton système ;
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
