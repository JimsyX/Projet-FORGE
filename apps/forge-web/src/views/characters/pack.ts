/**
 * Où lire le paquet de données des personnages (BoréalFX). Jamais importé par un module : toujours une adresse,
 * lue au moment d'en avoir besoin. Un build sans paquet (par défaut ; `BOREAL_PACK=1` l'ajoute) le dit clairement.
 */
declare const __BOREAL_PACK__: boolean | undefined;

export const packAvailable = (): boolean => typeof __BOREAL_PACK__ !== 'boolean' || __BOREAL_PACK__;

export const PACK_MISSING = 'Les données des personnages 3D (BoréalFX) ne sont pas dans cette version de Forge.';

/** L'adresse d'un fichier du paquet (`corps.bin`, `images/yeux-blue.png`, `presets/ines.jpg`, `ready/lea.glb`). */
export const packUrl = (name: string): string => `${import.meta.env.BASE_URL}boreal/characters/${name.split('/').map(encodeURIComponent).join('/')}`;
