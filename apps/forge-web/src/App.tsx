import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { ApprovalDialog } from './components/ApprovalDialog.tsx';
import { CommandPalette, usePaletteShortcut } from './components/CommandPalette.tsx';
import { Icon } from './components/Icon.tsx';
import PageGuard from './components/PageGuard.tsx';
import { useControl } from './control.ts';
import { forge, startForge } from './forge.ts';
import { useMotionMode } from './motion.ts';
import { isDesktop, loadDesktop } from './platform.ts';
import { href, navigate, useRoute, type Route } from './router.ts';
import { dropDone } from './views/project/progress.ts';

// Les vues secondaires sont chargées à la demande.
const NewProject = lazy(() => import('./views/NewProject.tsx'));
const Coulisses = lazy(() => import('./views/Coulisses.tsx'));
const Projects = lazy(() => import('./views/Projects.tsx'));
const ProjectView = lazy(() => import('./views/ProjectView.tsx'));
const Updates = lazy(() => import('./views/Updates.tsx'));
const UpcomingView = lazy(() => import('./views/upcoming/Upcoming.tsx'));
const Docs = lazy(() => import('./views/Docs.tsx'));
/** Demandés dès le départ, sans retenir l'affichage : l'accueil et le menu suivent le cadre de la page de près. */
const home = import('./views/Assistant.tsx');
const menuPart = import('./components/Menu.tsx');
home.catch(() => undefined);
menuPart.catch(() => undefined);
const Assistant = lazy(() => home);
const Menu = lazy(() => menuPart.then((m) => ({ default: m.Menu })));
const Create = lazy(() => import('./views/Create.tsx'));
const AISettings = lazy(() => import('./views/assistant/Settings.tsx'));
const ControlView = lazy(() => import('./views/Control.tsx'));
const SyncView = lazy(() => import('./views/Sync.tsx'));
const SelfForge = lazy(() => import('./views/SelfForge.tsx'));
const EngineLab = lazy(() => import('./views/EngineLab.tsx'));
const Play = lazy(() => import('./views/Play.tsx'));
const SiteStudio = lazy(() => import('./views/SiteStudio.tsx'));
const Conception = lazy(() => import('./views/Conception.tsx'));
const Characters = lazy(() => import('./views/Characters.tsx'));
const LibraryView = lazy(() => import('./views/library/LibraryView.tsx'));
const ShapeLibrary = lazy(() => import('./views/ShapeLibrary.tsx'));

/** Clé d'une page : change quand on change de page (pas d'onglet), pour rejouer l'entrée en douceur. */
// Chaque projet a sa page, et sa scène dans BoréalFX (14g) : changer de projet relance la page.
const pageKey = (r: Route) => (r.name === 'projet' ? `projet:${r.id}` : r.name === 'moteur' && r.project ? `moteur:${r.project}` : r.name === 'jouer' && r.project ? `jouer:${r.project}:${r.level ?? ''}` : r.name === 'site' ? `site:${r.project}` : r.name);

export default function App() {
  const route = useRoute();
  const { pending } = useControl();
  const [status, setStatus] = useState<'loading' | 'ready' | string>('loading');
  const [palette, setPalette] = useState(false);
  const [menu, setMenu] = useState(false);
  /** Change à chaque « Nouvelle conversation » : l'accueil repart de zéro. */
  const [fresh, setFresh] = useState(0);
  const openPalette = useCallback(() => {
    setMenu(false);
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

  // Changer de page referme le menu (la route est comparée par son adresse).
  const where = href(route);
  useEffect(() => setMenu(false), [where]);

  // Refermé, le menu rend le focus au bouton qui l'a ouvert.
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeMenu = useCallback(() => {
    setMenu(false);
    requestAnimationFrame(() => menuButton.current?.focus());
  }, []);
  const startFresh = () => {
    setMenu(false);
    setFresh((n) => n + 1);
    navigate({ name: 'accueil' });
  };
  const count = pending.length;
  const talking = route.name === 'accueil' || route.name === 'assistant';

  return (
    <div className="shell" data-talking={talking || undefined}>
      <div className="ambient" aria-hidden>
        <span className="aura aura-forge" />
        <span className="aura aura-hope" />
        <span className="aura aura-boreal" />
        <span className="ember" />
        <span className="ember" />
        <span className="ember" />
      </div>

      <header className="topbar" inert={menu}>
        <button ref={menuButton} className="bare-btn" aria-label="Ouvrir le menu" aria-expanded={menu} aria-controls="menu" onClick={() => setMenu(true)}>
          <Icon name="menu" />
          {count > 0 && <span className="nav-count" aria-label={`${count} demande(s) en attente`}>{count}</span>}
        </button>
        <button className="bare-btn" aria-label="Nouvelle conversation" onClick={startFresh}>
          <Icon name="plus" />
        </button>
      </header>

      <main className="content" inert={menu}>
        {status === 'loading' && <p className="empty">Démarrage du cerveau…</p>}
        {status !== 'loading' && status !== 'ready' && <p className="error">Forge n’a pas pu démarrer : {status}</p>}
        {status === 'ready' && (
          <div key={talking ? `conversation:${fresh}` : pageKey(route)} className="page-enter">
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
              {talking && <Assistant fresh={route.name === 'accueil'} id={route.name === 'assistant' ? route.id : undefined} />}
              {route.name === 'ia' && <AISettings />}
              {route.name === 'controle' && <ControlView />}
              {route.name === 'synchronisation' && <SyncView />}
              {route.name === 'forge' && <SelfForge />}
              {route.name === 'moteur' && <EngineLab scene={route.scene} project={route.project} level={route.level} />}
              {route.name === 'jouer' && <Play project={route.project} level={route.level} />}
              {route.name === 'site' && <SiteStudio id={route.project} />}
              {route.name === 'conception' && <Conception id={route.id} />}
              {route.name === 'personnages' && <Characters id={route.id} />}
              {route.name === 'ludotheque' && <LibraryView />}
              {route.name === 'formes' && <ShapeLibrary family={route.family} />}
              </Suspense>
            </PageGuard>
          </div>
        )}
      </main>

      {menu && (
        <PageGuard key="menu">
          <Suspense fallback={null}>
            <Menu route={route} pending={count} onClose={closeMenu} onFresh={startFresh} onSearch={openPalette} />
          </Suspense>
        </PageGuard>
      )}

      <CommandPalette open={palette} onClose={() => setPalette(false)} />
      <ApprovalDialog />
    </div>
  );
}
