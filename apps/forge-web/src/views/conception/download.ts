import { saveBytes } from '../../platform.ts';

/**
 * Enregistre un fichier créé sur l'appareil (rien ne part sur le réseau) : téléchargement dans un
 * navigateur, fenêtre « Enregistrer » du système dans l'application (ordinateur et Android, 14g :
 * un lien de téléchargement n'y faisait rien). Renvoie `false` si tu as annulé ou si c'est impossible.
 */
export async function downloadFile(name: string, content: Uint8Array | string, type: string): Promise<boolean> {
  try {
    return await saveBytes(name, content, type);
  } catch (e) {
    console.error('Enregistrement impossible :', e);
    return false;
  }
}
