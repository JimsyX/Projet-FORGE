/**
 * @boreal/characters-three — rendu Three.js des personnages BoréalFX.
 * Le point d'entrée pour Forge est `createThreeRenderer`, chargé par `import()` (voir `loadRenderer` du contrat).
 */
export { cameraFor, CAMERA_PRESETS, type CameraPose } from './camera.ts';
export { renderSettings, type RenderSettings } from './profile.ts';
export { FrameMeter } from './stats.ts';
export { createThreeRenderer } from './renderer.ts';
export default async function factory() {
  return (await import('./renderer.ts')).createThreeRenderer;
}
