import type { ModuleInfo } from '@eco/core';
import { FORGE_MODULES as M } from '@eco/forge';
import { BUILD_COMMIT } from '../build-info.ts';
import { BuilderModules } from '../components/BuilderModules.tsx';
import { Badge, maturityTone } from '../components/ui.tsx';
import { forge, useAsync, useForgeTick } from '../forge.ts';
import { href } from '../router.ts';
import { ModeSwitch } from './project/ModeSwitch.tsx';

const STATUS: Record<string, { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' }> = {
  active: { label: 'actif', tone: 'ok' },
  activating: { label: 'démarrage', tone: 'warn' },
  registered: { label: 'en veille', tone: 'neutral' },
  inactive: { label: 'arrêté', tone: 'neutral' },
  failed: { label: 'erreur', tone: 'danger' },
};

function ModuleCard({ info, compact }: { info: ModuleInfo; compact?: boolean }) {
  const m = info.manifest;
  const s = STATUS[info.status] ?? STATUS.registered!;
  return (
    <a className={`module ${compact ? 'module-compact' : ''}`} href={href({ name: 'documentation', page: `module.${m.id}` })}>
      <div className="module-head">
        <span className="module-icon" aria-hidden>{m.icon}</span>
        <strong>{m.name}</strong>
        <Badge tone="accent">v{m.version}</Badge>
      </div>
      {!compact && <p>{m.description}</p>}
      <div className="module-foot">
        <Badge tone={s.tone}>{s.label}</Badge>
        {info.activatedInMs !== undefined && <small>{info.activatedInMs} ms</small>}
        {info.error && <small className="error">{info.error}</small>}
      </div>
    </a>
  );
}

export default function Coulisses() {
  useForgeTick();
  const registry = forge.kernel.registry;
  const modules = registry.list((m) => m.apps?.includes('forge') ?? false);
  const top = modules.filter((m) => !m.manifest.parent && m.manifest.id !== M.ai);
  const ai = modules.find((m) => m.manifest.id === M.ai);
  const subs = modules.filter((m) => m.manifest.parent === M.ai);
  const tools = forge.core().catalogs.tools.all();
  const projects = useAsync(() => forge.core().projects.list(), []);
  const updates = useAsync(() => forge.update().check(), []);
  const problems = registry.validate();

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Coulisses</h1>
          <p className="lead">Ce qui fait tourner Forge : modules, outils et mises à jour. Rien à régler ici pour créer ; chaque module se met à jour séparément, sans rien casser.</p>
        </div>
        <a className="btn btn-primary" href="#/">Créer un projet</a>
      </header>

      <section className="card mode-card" aria-labelledby="titre-mode">
        <div>
          <h3 id="titre-mode">Mode d’affichage</h3>
          <p className="muted">Débutant : l’essentiel de chaque projet, pas à pas. Expert : toutes les sections (Blueprint, architecture, code…).</p>
        </div>
        <ModeSwitch />
      </section>

      <div className="stats">
        <div className="stat"><strong>{modules.filter((m) => m.status === 'active').length}/{modules.length}</strong><span>modules actifs</span></div>
        <div className="stat"><strong>{tools.length}</strong><span>outils</span></div>
        <div className="stat"><strong>{projects.data?.length ?? '…'}</strong><span>projets</span></div>
        <a className="stat" href="#/mises-a-jour"><strong>{updates.data?.length ?? '…'}</strong><span>mises à jour disponibles</span></a>
        <div className="stat" title="Le commit de Forge à partir duquel cette application a été construite">
          <strong><code>{BUILD_COMMIT ? BUILD_COMMIT.slice(0, 7) : '—'}</code></strong><span>version du code</span>
        </div>
      </div>

      {problems.length > 0 && (
        <div className="alert alert-danger">
          {problems.map((p) => <p key={p.message}>{p.message}</p>)}
        </div>
      )}

      <h2>Modules</h2>
      <div className="modules">
        {top.map((m) => <ModuleCard key={m.manifest.id} info={m} />)}
        {ai && (
          <div className="module-group">
            <ModuleCard info={ai} />
            <div className="submodules">
              {subs.map((m) => <ModuleCard key={m.manifest.id} info={m} compact />)}
            </div>
          </div>
        )}
      </div>

      <BuilderModules />

      <h2>Outils</h2>
      <p className="muted">Les studios avec lesquels tu crées. Tous fonctionnent ; un « prototype » s’améliore encore. Le reste est dans les <a href={href({ name: 'prochaines-sorties' })}>prochaines sorties</a>.</p>
      <div className="tools">
        {tools.map((t) => (
          <div className="tool" key={t.id} title={t.description}>
            <span aria-hidden>{t.icon}</span>
            <span className="tool-name">{t.name}</span>
            <Badge tone={maturityTone(t.maturity)}>{t.maturity}</Badge>
            <small className="muted">v{t.version}</small>
          </div>
        ))}
      </div>
    </div>
  );
}
