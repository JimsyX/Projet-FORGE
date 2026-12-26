import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { ALONE_PAGE, webAppBox } from '@eco/web-app/vite';

/**
 * Politique de sécurité du contenu de la version construite : aucune ressource externe, aucun
 * script en ligne. (Le mode développement en a besoin pour le rechargement à chaud.)
 * `wasm-unsafe-eval` (14g) : permet seulement de compiler le moteur WebAssembly de l'écosystème,
 * servi par Boreal lui-même ; aucun `eval` de texte n'est permis.
 */
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'";
function contentSecurityPolicy(): Plugin {
  return {
    name: 'boreal-csp',
    apply: 'build',
    transformIndexHtml: (html) => html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
  };
}

export default defineConfig({
  // La boîte des jeux web (15-1), la page d'un jeu web publié seul dans une application Android (15-2), et les
  // lecteurs des jeux Flash, LÖVE (B2) et Scratch (B3).
  plugins: [react(), contentSecurityPolicy(), webAppBox({ alone: { page: ALONE_PAGE }, players: true })],
  server: { port: 3100 },
  preview: { port: 4175 },
});
