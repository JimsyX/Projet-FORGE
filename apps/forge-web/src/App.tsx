import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { ApprovalDialog } from './components/ApprovalDialog.tsx';
import { CommandPalette, usePaletteShortcut } from './components/CommandPalette.tsx';
import { ForgeMark, Icon } from './components/Icon.tsx';
import PageGuard from './components/PageGuard.tsx';
import { useControl } from './control.ts';
import { forge, startForge } from './forge.ts';
import { useMotionMode } from './motion.ts';
import { groupedDestinations, isCurrent, PRIMARY, type Destination } from './nav.ts';
import { isDesktop, loadDesktop } from './platform.ts';
import { href, useRoute, type Route } from './router.ts';
import Create from './views/Create.tsx';
import { dropDone } from './views/project/progress.ts';

// Les vues secondaires sont chargées à la demande.
const NewProject = lazy(() => import('./views/NewProject.tsx'));
const Coulisses = lazy(() => import('./views/Coulisses.tsx'));
const Projects = lazy(() => import('./views/Projects.tsx'));
const ProjectView = lazy(() => import('./views/ProjectView.tsx'));
const Updates = lazy(() => import('./views/Updates.tsx'));
const UpcomingView = lazy(() => import('./views/upcoming/Upcoming.tsx'));
const Docs = lazy(() => import('./views/Docs.tsx'));
const Assistant = lazy(() => import('./views/Assistant.tsx'));
const ControlView = lazy(() => import('./views/Control.tsx'));
const SyncView = lazy(() => import('./views/Sync.tsx'));
const SelfForge = lazy(() => import('./views/SelfForge.tsx'));
const EngineLab = lazy(() => import('./views/EngineLab.tsx'));
const Play = lazy(() => import('./views/Play.tsx'));
const SiteStudio = lazy(() => import('./views/SiteStudio.tsx'));
const Conception = lazy(() => import('./views/Conception.tsx'));
const Characters = lazy(() => import('./views/Characters.tsx'));
const ShapeLibrary = lazy(() => import('./views/ShapeLibrary.tsx'));

/** Les onglets du téléphone, et ce qui est rangé dans la feuille « Plus ». */
const TABS = PRIMARY.slice(0, 4);
const GROUPS = groupedDestinations();
const SHEET_GROUPS = groupedDestinations(TABS);
const SHEET = SHEET_GROUPS.flatMap((g) => g.items);

/** Clé d'une page : change quand on change de page (pas d'onglet), pour rejouer l'entrée en douceur. */
// Chaque projet a sa page, et sa scène dans BoréalFX (14g) : changer de projet relance la page.
const pageKey = (r: Route) => (r.name === 'projet' ? `projet:${r.id}` : r.name === 'moteur' && r.project ? `moteur:${r.project}` : r.name === 'jouer' && r.project ? `jouer:${r.project}:${r.level ?? ''}` : r.name === 'site' ? `site:${r.project}` : r.name);

export default function App() {
  const route = useRoute();
  const { pending } = useControl();
  const [status, setStatus] = useState<'loading' | 'ready' | string>('loading');
  const [palette, setPalette] = useState(false);
  const [more, setMore] = useState(false);
  const openPalette = useCallback(() => {
    setMore(false);
    setPalette(true);
  }, []);
  useMotionMode();
  usePaletteShortcut(openPalette);

  useEffect(() => {
    startForge().then(
      () => {
        setStatus('ready');
        if (isDesktop) {
          const modules = forge.kernel.registry.list((m) => m.apps?.includes('forge') ?? false);
          void loadDesktop().then((d) => d.reportReady({ modules: { active: modules.filter((m) => m.status === 'active').length, total: modules.length } }, { engine: () => import('./engine.ts').then((e) => e.engineState()), site: () => import('./views/site/smoke.tsx').then((s) => s.trySite()), webGame: (zip) => import('./views/webgame/smoke.ts').then((s) => s.tryWebGame(zip)) }));
        }
      },
      (e: unknown) => setStatus(e instanceof Error ? e.message : String(e)),
    );
  }, []);

  // Un projet supprimé emporte ses niveaux (14n-1), sa fiche et ses photos (14l-3b), le brouillon et les
  // photos de son site (15-3a), l'historique de ses versions, son brouillon de code et ses cases cochées.
  // Chaque partie part à part : si l'une résiste, les autres partent quand même.
  useEffect(
    () =>
      forge.kernel.bus.on('forge:project:removed', ({ id }) => {
        void import('./views/engine/levels.ts').then(({ levelShelf }) => levelShelf().remove(id)).catch((e: unknown) => console.warn('Niveaux du projet pas retirés :', e));
        void import('./views/engine/listing.ts').then(({ listingShelf }) => listingShelf().remove(id)).catch((e: unknown) => console.warn('Fiche du projet pas retirée :', e));
        void import('./views/webgame/shelf.ts').then(({ webGames }) => webGames().remove(id)).catch((e: unknown) => console.warn('Jeu web du projet pas retiré :', e));
        void import('./views/site/store.ts').then(({ removeSite }) => removeSite(id)).catch((e: unknown) => console.warn('Site du projet pas retiré :', e));
        void import('./evolution.ts').then(({ dropProject }) => dropProject(id)).catch((e: unknown) => console.warn('Historique du projet pas retiré :', e));
        dropDone(id);
      }),
    [],
  );

  // Changer de page referme la feuille « Plus » (la route est comparée par son adresse).
  const where = href(route);
  useEffect(() => setMore(false), [where]);

  // La feuille « Plus » se referme avec Échap, et le focus revient sur le bouton qui l’a ouverte.
  const moreButton = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!more) return;
    sheet.current?.querySelector<HTMLElement>('a, button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      setMore(false);
      moreButton.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [more]);

  const count = pending.length;
  // Sur téléphone, quatre onglets ; « Plus » reste en évidence quand la page ouverte est rangée dans la feuille.
  const inSheet = SHEET.some((d) => isCurrent(d, route));
  const link = (d: Destination, variant: 'rail' | 'tab' | 'sheet') => (
    <a key={d.label} href={href(d.route)} className={isCurrent(d, route) ? 'active' : undefined} aria-current={isCurrent(d, route) ? 'page' : undefined}>
      <Icon name={d.icon} size={variant === 'rail' ? 22 : 24} />
      <span className="nav-label">{variant === 'tab' ? (d.short ?? d.label) : d.label}</span>
      {variant === 'sheet' && <small>{d.hint}</small>}
      {d.route.name === 'controle' && count > 0 && <span className="nav-count" aria-label={`${count} demande(s) en attente`}>{count}</span>}
    </a>
  );

  return (
    <div className="shell">
      <div className="ambient" aria-hidden>
        <span className="aura aura-forge" />
        <span className="aura aura-hope" />
        <span className="aura aura-boreal" />
        <span className="ember" />
        <span className="ember" />
        <span className="ember" />
      </div>

      <aside className="rail">
        <a className="brand" href="#/" aria-label="Forge, créer sans coder">
          <ForgeMark size={42} />
          <span className="brand-name">Forge</span>
        </a>
        <nav aria-label="Navigation principale" className="rail-nav">
          {GROUPS.map((g) => (
            <div key={g.id} role="group" aria-label={g.label} className="nav-group">
              <p className="nav-group-title" aria-hidden>
                {g.label}
              </p>
              {g.items.map((d) => link(d, 'rail'))}
            </div>
          ))}
        </nav>
        <button className="rail-search" onClick={openPalette} title="Rechercher (Ctrl K)">
          <Icon name="search" size={20} />
          <span className="visually-hidden">Rechercher</span>
          <kbd>Ctrl K</kbd>
        </button>
        <ul className="eco" aria-label="Écosystème">
          <li className="eco-forge" aria-current="true" title="Forge : créer sans coder">Forge</li>
          <li className="eco-hope" title="Hope : bien-être (application à part)">Hope</li>
          <li className="eco-boreal" title="BoréalFX : le moteur graphique, et sa ludothèque de jeux (application à part)">BoréalFX</li>
        </ul>
      </aside>

      <header className="topbar">
        <a className="brand" href="#/" aria-label="Forge, créer sans coder">
          <ForgeMark size={34} />
          <span className="brand-name">Forge</span>
        </a>
        <button className="icon-btn" onClick={openPalette} aria-label="Rechercher">
          <Icon name="search" size={22} />
        </button>
      </header>

      <main className="content">
        {status === 'loading' && <p className="empty">Démarrage du cerveau…</p>}
        {status !== 'loading' && status !== 'ready' && <p className="error">Forge n’a pas pu démarrer : {status}</p>}
        {status === 'ready' && (
          <div key={pageKey(route)} className="page-enter">
            <PageGuard>
              <Suspense fallback={<p className="empty">Chargement…</p>}>
              {route.name === 'creer' && <Create />}
              {route.name === 'questions' && <NewProject />}
              {route.name === 'coulisses' && <Coulisses />}
              {route.name === 'projets' && <Projects />}
              {route.name === 'projet' && <ProjectView id={route.id} tab={route.tab} />}
              {route.name === 'mises-a-jour' && <Updates />}
              {route.name === 'prochaines-sorties' && <UpcomingView />}
              {route.name === 'documentation' && <Docs page={route.page} />}
              {route.name === 'assistant' && <Assistant />}
              {route.name === 'controle' && <ControlView />}
              {route.name === 'synchronisation' && <SyncView />}
              {route.name === 'forge' && <SelfForge />}
              {route.name === 'moteur' && <EngineLab scene={route.scene} project={route.project} level={route.level} />}
              {route.name === 'jouer' && <Play project={route.project} level={route.level} />}
              {route.name === 'site' && <SiteStudio id={route.project} />}
              {route.name === 'conception' && <Conception id={route.id} />}
              {route.name === 'personnages' && <Characters id={route.id} />}
              {route.name === 'formes' && <ShapeLibrary family={route.family} />}
              </Suspense>
            </PageGuard>
          </div>
        )}
      </main>

      <nav className="tabbar" aria-label="Navigation (téléphone)">
        {TABS.map((d) => link(d, 'tab'))}
        <button ref={moreButton} className={`tab-more ${more || inSheet ? 'active' : ''}`} aria-expanded={more} aria-controls="feuille-plus" onClick={() => setMore((m) => !m)}>
          <Icon name="more" size={22} />
          <span className="nav-label">Plus</span>
          {count > 0 && <span className="nav-count" aria-label={`${count} demande(s) en attente`}>{count}</span>}
        </button>
      </nav>

      {more && (
        <div className="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && setMore(false)}>
          <nav ref={sheet} id="feuille-plus" className="sheet" aria-label="Plus">
            <div className="sheet-head">
              <strong>Plus</strong>
              <button className="icon-btn" onClick={() => setMore(false)} aria-label="Fermer">
                <Icon name="close" size={22} />
              </button>
            </div>
            {SHEET_GROUPS.map((g) => (
              <div key={g.id} role="group" aria-label={g.label}>
                <p className="nav-group-title" aria-hidden>
                  {g.label}
                </p>
                <div className="sheet-links">{g.items.map((d) => link(d, 'sheet'))}</div>
              </div>
            ))}
            <ul className="eco eco-row" aria-label="Écosystème">
              <li className="eco-forge" aria-current="true">Forge</li>
              <li className="eco-hope">Hope</li>
              <li className="eco-boreal">BoréalFX</li>
            </ul>
          </nav>
        </div>
      )}

      <CommandPalette open={palette} onClose={() => setPalette(false)} />
      <ApprovalDialog />
    </div>
  );
}
