import { describe, expect, it } from 'vitest';
import { addressOf, isAddress, pathOf } from '../src/address.ts';
import { prepareModule, preparePage } from '../src/modules.ts';

const FILES = ['index.html', 'assets/a.js', 'assets/b.js', 'langues/fr.js', 'jeu/index.html', 'aide.html', 'été 1.png'];
const has = (path: string) => FILES.includes(path);
const root = { origin: 'https://boite.test', folders: ['boreal/', 'Mon-Jeu/'] };
const prepare = (code: string, path = 'assets/a.js') => prepareModule(code, path, root, has);

describe('les adresses d’un projet web', () => {
  const find = (address: string, from = 'https://boite.test/index.html') => pathOf(address, from, root, has);
  it('trouve un fichier comme un hébergeur', () => {
    expect(find('/assets/a.js')).toBe('assets/a.js');
    expect(find('./b.js?v=2#x', 'https://boite.test/assets/a.js')).toBe('assets/b.js');
    expect(find('/%C3%A9t%C3%A9%201.png')).toBe('été 1.png');
    expect(find('/')).toBe('index.html');
    expect(find('/jeu/')).toBe('jeu/index.html');
    expect(find('/jeu')).toBe('jeu/index.html');
    expect(find('/aide')).toBe('aide.html');
  });
  it('accepte le dossier de la boîte, et celui prévu à la construction', () => {
    expect(find('https://boite.test/boreal/assets/a.js')).toBe('assets/a.js');
    expect(find('/Mon-Jeu/assets/a.js')).toBe('assets/a.js');
  });
  it('dit ce qui est absent, et laisse le reste du monde au navigateur', () => {
    expect(find('/rien.png')).toBe('rien.png');
    expect(find('https://example.com/assets/a.js')).toBeUndefined();
    expect(find('data:text/plain,x')).toBeUndefined();
    expect(find('blob:null/123')).toBeUndefined();
    expect(find('http://[')).toBeUndefined();
  });
  it('écrit une adresse que le navigateur relit pareil', () => {
    expect(find(addressOf(root, 'été 1.png'))).toBe('été 1.png');
    expect([isAddress('./a.js'), isAddress('/a.js'), isAddress('https://x/a.js'), isAddress('three'), isAddress('@scope/x')]).toEqual([true, true, true, false, false]);
  });
});

describe('préparer un programme', () => {
  it('donne aux morceaux leur adresse complète, sans toucher au reste', () => {
    const code = `import{d as t}from"./b.js";import './rien.js';import T from "three";const s="import x from './b.js'";export*from'./b.js';`;
    const got = prepare(code);
    expect(got.code).toBe(`import{d as t}from"https://boite.test/assets/b.js";import 'https://boite.test/assets/rien.js';import T from "three";const s="import x from './b.js'";export*from'https://boite.test/assets/b.js';`);
    expect(got.uses).toEqual(['assets/b.js']);
  });
  it('cherche au moment de l’appel ce qui est appelé plus tard, même en rond', () => {
    expect(prepare('const x=()=>import("./b.js")').code).toBe('const x=()=>__boite.find(("./b.js"),"https://boite.test/assets/a.js")'.replace('__boite', 'import(__boite') + ')');
    expect(prepare('import("./b.js")').uses).toEqual([]);
  });
  it('entoure un nom calculé, et ce qu’il contient', () => {
    const got = prepare('import(new URL(`../langues/${l}.js`,import.meta.url).href)').code;
    expect(got).toBe('import(__boite.find((new URL(`../langues/${l}.js`,__boite.meta("https://boite.test/assets/a.js").url).href),"https://boite.test/assets/a.js"))');
  });
  it('laisse tel quel un programme sans appel, ou d’un autre genre', () => {
    for (const code of ['const a = 1;', 'importScripts("/x.js")', 'import from from from {{{']) expect(prepare(code)).toEqual({ code, uses: [] });
  });
  it('prépare aussi les programmes écrits dans la page, pas les autres', () => {
    const page = `<script>import("./x.js")</script><script type="module" src="./assets/a.js"></script><script type="module">import "./assets/b.js";</script>`;
    expect(preparePage(page, 'index.html', root, has)).toBe(page.replace('"./assets/b.js"', '"https://boite.test/assets/b.js"'));
  });
});
