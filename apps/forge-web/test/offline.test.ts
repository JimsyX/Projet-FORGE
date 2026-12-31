import { describe, expect, it } from 'vitest';
import { firstFiles, forBrowser } from '../offline.ts';
import { offlineAllowed } from '../src/offline/index.ts';
import { answerFor, outdated, worthKeeping } from '../src/offline/rules.ts';

const SCOPE = 'https://forge.exemple/app/';
const FILES = new Set(['index.html', 'boite.html', 'favicon.svg', 'assets/index-a1.js']);
const ask = (path: string, mode = 'cors', method = 'GET') => answerFor({ method, url: path.startsWith('http') ? path : SCOPE + path, mode }, SCOPE, FILES);
const answer = (type = 'basic', ok = true, kind = 'text/javascript') => ({ ok, type, headers: { get: () => kind } });

describe('Forge hors connexion : ce que fait le worker', () => {
  it('l’accueil et les pages viennent toujours du réseau d’abord : une ancienne version ne dure pas', () => {
    for (const path of ['', '?x=1', 'index.html', '#/personnages']) expect(ask(path, 'navigate'), path).toEqual({ from: 'network', key: 'index.html' });
    expect(ask('boite.html', 'navigate')).toEqual({ from: 'network', key: 'boite.html' });
    expect(ask('favicon.svg')).toEqual({ from: 'network', key: 'favicon.svg' });
  });

  it('un fichier à empreinte est pris sur l’appareil, même celui d’une version plus récente', () => {
    expect(ask('assets/index-a1.js')).toEqual({ from: 'kept', key: 'assets/index-a1.js' });
    expect(ask('assets/index-b2.js?v')).toEqual({ from: 'kept', key: 'assets/index-b2.js' });
  });

  it('ne touche ni aux autres sites, ni aux envois, ni aux adresses inconnues', () => {
    expect(ask('https://api.github.com/repos/x')).toBeNull();
    expect(ask('https://forge.exemple/ailleurs/assets/a.js')).toBeNull();
    expect(ask('https://forge.exemple.pirate/app/assets/a.js')).toBeNull();
    expect(ask('assets/index-a1.js', 'cors', 'POST')).toBeNull();
    expect(ask('api/secret')).toBeNull();
    expect(ask('inconnu', 'navigate')).toBeNull();
  });

  it('ne garde jamais une page d’erreur, ni l’accueil rendu à la place d’un fichier disparu', () => {
    expect(worthKeeping('assets/a.js', answer())).toBe(true);
    expect(worthKeeping('assets/a.js', answer('basic', false))).toBe(false);
    expect(worthKeeping('assets/a.js', answer('basic', true, 'text/html; charset=utf-8'))).toBe(false);
    expect(worthKeeping('index.html', answer('basic', true, 'text/html'))).toBe(true);
    expect(worthKeeping('assets/a.js', answer('opaque'))).toBe(false);
  });

  it('retire les fichiers des versions passées', () => {
    expect(outdated(['index.html', 'assets/index-a1.js', 'assets/index-a0.js'], FILES)).toEqual(['assets/index-a0.js']);
  });
});

describe('Forge hors connexion : où', () => {
  it('jamais dans l’application installée, ni en développement', () => {
    expect(offlineAllowed(true, false, true, true)).toBe(true);
    const no: [boolean, boolean, boolean, boolean][] = [[false, false, true, true], [true, true, true, true], [true, false, false, true], [true, false, true, false]];
    for (const [built, desktop, secure, able] of no) expect(offlineAllowed(built, desktop, secure, able)).toBe(false);
    for (const target of ['linux', 'windows', 'darwin', 'android', 'androideabi', 'ios']) expect(forBrowser(target)).toBe(false);
    expect(forBrowser('')).toBe(true);
  });

  it('l’accueil est gardé avec tout ce qu’il demande, et rien de plus', () => {
    const css = (...names: string[]) => ({ importedCss: new Set(names) });
    expect(
      firstFiles({
        'assets/index.js': { type: 'chunk', isEntry: true, imports: ['assets/react.js', 'assets/commun.js'], viteMetadata: css('assets/index.css') },
        'assets/commun.js': { type: 'chunk', imports: ['assets/react.js', 'assets/index.js'], viteMetadata: css('assets/commun.css') },
        'assets/react.js': { type: 'chunk' },
        'assets/Studio.js': { type: 'chunk', imports: ['assets/index.js'] },
        'assets/index.css': { type: 'asset' },
      }),
    ).toEqual(['assets/commun.css', 'assets/commun.js', 'assets/index.css', 'assets/index.js', 'assets/react.js', 'index.html']);
  });
});
