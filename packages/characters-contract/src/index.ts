/**
 * @boreal/characters-core-contract — le contrat léger des personnages 3D (ADR BoréalFX/Forge).
 *
 * Forge ne garde que ceci : le manifeste `character.manifest.json`, ses types, et un chargeur qui ne tire le rendu
 * (BoréalFX : Three.js ou Rust/wgpu) qu'à la demande. Aucune dépendance, aucun import de `boreal/*` ni de `three`.
 */
export * from './manifest.ts';
export * from './renderer.ts';
export * from './loader.ts';
