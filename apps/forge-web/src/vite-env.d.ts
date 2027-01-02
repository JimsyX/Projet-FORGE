/// <reference types="vite/client" />

/** Commit Git à partir duquel cette application a été construite (vite.config.ts › define ; 12e). */
declare const __FORGE_COMMIT__: string | undefined;

/** Numéro de cette construction, 0 hors d'un installateur publié (vite.config.ts › define). */
declare const __FORGE_BUILD__: number | undefined;

/** Construction pour un navigateur : elle a un « service worker » (offline.ts ; ADR-179). */
declare const __FORGE_OFFLINE__: boolean | undefined;
