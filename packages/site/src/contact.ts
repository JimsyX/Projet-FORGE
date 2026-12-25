/** Les liens des boutons « Appeler », « Écrire » et « Itinéraire » ; `undefined` : le texte écrit n'en permet pas. */

/** Un numéro tel qu'on l'écrit (« 06 12 34 56 78 », « +33 (0)6… », « 514 555-1234 poste 12 ») devient un lien d'appel. */
export function phoneLink(text: string): string | undefined {
  // Le poste ne se compose pas tout seul : le bouton appelle le numéro principal.
  const main = text.trim().replace(/[\s,;-]*(?:poste|extension|ext\.?|#)\s*\d+$/i, '');
  if (!/^\+?[\d\s().\-/\u00a0\u202f]+$/.test(main)) return undefined;
  const digits = (main.startsWith('+') ? main.replace(/\(0\)/g, '') : main).replace(/\D/g, '');
  return digits.length >= 3 && digits.length <= 15 ? `tel:${main.startsWith('+') ? '+' : ''}${digits}` : undefined;
}

export function mailLink(text: string): string | undefined {
  const mail = text.trim();
  return /^[^\s@<>"(),;:]+@[^\s@<>"(),;:.]+(?:\.[^\s@<>"(),;:.]+)*\.[^\s@<>"(),;:.\d]{2,}$/.test(mail) ? `mailto:${encodeURIComponent(mail).replace('%40', '@')}` : undefined;
}

/** L'itinéraire vers une adresse : l'application de cartes du téléphone s'ouvre, sinon son site. Rien n'est demandé avant le clic. */
export function routeLink(text: string): string | undefined {
  const address = text.trim();
  return address ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}` : undefined;
}
