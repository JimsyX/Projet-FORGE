import { defineConfig, devices } from '@playwright/test';

// Tests de bout en bout : vérifient les parcours réels dans un navigateur.
// Lancer : pnpm test:e2e (construit Forge, Hope et Boreal puis les sert en local).

/** Le navigateur des tests du moteur : WebGPU par le rendu logiciel SwiftShader, sans carte graphique. */
const ENGINE_USE = {
  ...devices['Desktop Chrome'],
  viewport: { width: 1360, height: 900 },
  launchOptions: { args: ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-unsafe-swiftshader'] },
};

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:4173/',
    trace: 'off',
    // Chaque test part d'un navigateur neuf : garder Forge hors connexion ne servirait à rien (sauf dans offline.spec.ts).
    serviceWorkers: 'block',
  },
  projects: [
    { name: 'desktop', testIgnore: /(engine|browsers)\.spec\.ts$/, use: { ...devices['Desktop Chrome'], viewport: { width: 1360, height: 900 } } },
    // Moteur graphique (14a) : WebGPU par le rendu logiciel SwiftShader, sans carte graphique.
    { name: 'engine', testMatch: /engine\.spec\.ts$/, grepInvert: /@budget/, use: ENGINE_USE },
    // Les mesures de temps (@budget) tournent seules, une fois les autres tests finis : avec la carte
    // logicielle, un autre test qui dessine en même temps prendrait le calcul et fausserait la mesure.
    // Pour lancer un seul fichier sans tout le reste : ajouter --no-deps.
    { name: 'budget', testMatch: /engine\.spec\.ts$/, grep: /@budget/, dependencies: ['desktop', 'engine'], use: ENGINE_USE },
    // Un jeu publié en page web (14l-1), ouvert aussi dans Firefox et WebKit. À part : il lui faut un
    // écran (« xvfb-run -a pnpm test:e2e:browsers ») et ces deux navigateurs.
    ...(process.env.E2E_BROWSERS ? [{ name: 'browsers', testMatch: /browsers\.spec\.ts$/, use: ENGINE_USE }] : []),
  ],
  webServer: [
    {
      command: 'pnpm build:forge && pnpm --filter @eco/forge-app exec vite preview --port 4173 --strictPort',
      url: 'http://localhost:4173/',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: 'pnpm --filter @eco/hope build && pnpm --filter @eco/hope exec vite preview --port 4174 --strictPort',
      url: 'http://localhost:4174/',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: 'pnpm --filter @eco/boreal build && pnpm --filter @eco/boreal exec vite preview --port 4175 --strictPort',
      url: 'http://localhost:4175/',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
