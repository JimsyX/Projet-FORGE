/**
 * La fiche d'un jeu (14l-3b) : tout ce qu'un magasin demande pour le présenter (textes, images, page de
 * confidentialité, réponses à ses formulaires), dans un seul dossier, pour Google Play comme pour itch.io.
 *
 * En clair : Forge prépare, tu relis, tu envoies. Rien ne part d'ici : le dossier est un ZIP enregistré
 * sur l'appareil. Les textes proposés viennent du jeu lui-même (ses niveaux, son record, ses commandes),
 * sans IA. Tout ce que Forge répond à ta place est vrai pour tout jeu publié par Forge, et vérifié par ses
 * essais : ni Internet, ni compte, ni publicité, ni achat, ni autorisation demandée.
 *
 * Les tailles et les limites viennent de l'aide officielle de Google et d'itch.io (extraits trouvés par
 * recherche le 23/12/2026 ; écrans pliables : pages de Google lues le 24/12/2026) ; les adresses sont dans
 * le LISEZ-MOI du dossier.
 */
import { deviceStore, EFFECTS, keepsSave, playerHelp, writeZip, type DeviceStore, type Game, type ZipEntry } from '@eco/engine';

/** Ce que Google Play accepte, en caractères. */
export const LISTING_LIMITS = { title: 30, short: 80, full: 4000 } as const;
/**
 * Les formes d'écran d'un même instant du jeu (14o-3), faites d'un seul toucher. Les rapports sont exacts,
 * comme Google les demande. La première suffit à itch.io, et à Google jusqu'en avril 2027 ; ensuite, il
 * faut aussi celles des pliables (`fold`) : l'écran carré d'un pliable ouvert, l'écran 4:3 d'un autre, et
 * l'écran extérieur de ce dernier. Pour celui-là, une page de Google accepte l'image couchée ou debout,
 * une autre la veut debout : on fait les deux. Couchée (16:10), c'est aussi la forme d'une tablette.
 */
export const LISTING_SHAPES = [
  { id: 'ecran', label: 'Téléphone et ordinateur (16:9)', file: '16x9', width: 1920, height: 1080, fold: false },
  { id: 'carre', label: 'Pliable ouvert, carré (1:1)', file: 'carre', width: 1600, height: 1600, fold: true },
  { id: 'large', label: 'Pliable ouvert (4:3)', file: '4x3', width: 1920, height: 1440, fold: true },
  { id: 'tablette', label: 'Pliable fermé et tablette (16:10)', file: '16x10', width: 1920, height: 1200, fold: true },
  { id: 'debout', label: 'Pliable fermé, debout (10:16)', file: '10x16', width: 1200, height: 1920, fold: true },
] as const;
export type ListingShape = (typeof LISTING_SHAPES)[number]['id'];
const [SCREEN, ...OTHERS] = LISTING_SHAPES;
const FOLDS = LISTING_SHAPES.filter((s) => s.fold);

/** Un moment gardé : la même image du jeu dans chaque forme. D'avant 14o-3, il n'a que la première. */
export type MomentImages = { ecran: Uint8Array } & Partial<Record<ListingShape, Uint8Array>>;
export interface Moment {
  id: string;
  images: MomentImages;
}
/** Le moment a toutes les formes. */
export const isComplete = (images: MomentImages): boolean => LISTING_SHAPES.every((s) => images[s.id]);

/** Google Play en accepte huit par type d'appareil, et en demande deux au moins (trois pour être mis en avant). */
export const LISTING_PHOTOS = { max: 8, needed: 2, better: 3 } as const;

export const AUDIENCES = [
  { id: 'teens', label: '13 ans et plus (conseillé)', google: '13-15 ans, 16-17 ans, 18 ans et plus' },
  { id: 'adults', label: '18 ans et plus', google: '18 ans et plus' },
  { id: 'children', label: 'Les enfants aussi (moins de 13 ans)', google: 'les âges d’enfants que tu vises, puis 13 ans et plus s’il est aussi pour eux' },
] as const;
export type Audience = (typeof AUDIENCES)[number]['id'];

/** Ce que l'auteur écrit. */
export interface Listing {
  title: string;
  short: string;
  full: string;
  /** Le nom d'auteur affiché par le magasin. */
  author: string;
  /** L'adresse publique pour joindre l'auteur. */
  email: string;
  audience: Audience;
  /** La photo choisie pour les images (la première sinon). */
  main?: string;
}

/** La phrase du brouillon que seul l'auteur peut écrire. */
export const TO_WRITE = '[Raconte ton jeu ici, en deux ou trois phrases : qui est le héros, que cherche-t-il, pourquoi est-ce amusant ?]';

/** Un texte sans espaces inutiles, compté comme le magasin le comptera. */
const tidy = (text: string) => text.normalize('NFC').replace(/\r\n?/g, '\n').trim();
export const lengthOf = (text: string): number => tidy(text).length;

const cut = (text: string, max: number) => {
  if (text.length <= max) return text;
  const short = text.slice(0, max + 1);
  const at = short.lastIndexOf(' ');
  return short.slice(0, at > max / 2 ? at : max).trim();
};

/** Un premier texte, tiré du jeu. Sans jeu lisible (une règle à reprendre…), il ne dit que ce qui est sûr. */
export function draftListing(name: string, game?: Game): Pick<Listing, 'title' | 'short' | 'full'> {
  const title = tidy(name) || 'Mon jeu';
  const levels = game?.scenes.length ?? 1;
  const played = game?.scenes.some((s) => s.play) ?? true;
  const setup = game?.scenes.find((s) => s.play)?.play;
  const style = EFFECTS.find((e) => e.id !== 'aucun' && game?.scenes.some((s) => s.look?.style === e.id));
  const what = `${played ? 'un jeu' : 'une balade'} en 3D${levels > 1 ? ` ${played ? 'en' : 'dans'} ${levels} ${played ? 'niveaux' : 'lieux'}` : ''}`;
  const facts = [
    'Se joue sans Internet et sans compte.',
    ...(game && keepsSave(game) ? [game.record && levels > 1 ? 'Ta partie et ton record sont gardés sur ton appareil.' : game.record ? 'Ton record est gardé sur ton appareil.' : 'Ta partie est gardée sur ton appareil.'] : []),
    ...(style ? [`Une image au style ${style.label.toLowerCase()}.`] : []),
  ];
  return {
    title: cut(title, LISTING_LIMITS.title),
    short: cut(`${what[0]!.toUpperCase()}${what.slice(1)}, à ${played ? 'jouer' : 'explorer'} même sans Internet.`, LISTING_LIMITS.short),
    full: [`${title} est ${what}.`, TO_WRITE, `Comment jouer\n${playerHelp(setup)}`, `Bon à savoir\n${facts.map((f) => `- ${f}`).join('\n')}`].join('\n\n'),
  };
}

export const newListing = (name: string, game?: Game): Listing => ({ ...draftListing(name, game), author: '', email: '', audience: 'teens' });

/* ------------------------------------------------------------------------------------------ */
/* Ce qui manque                                                                              */
/* ------------------------------------------------------------------------------------------ */

export interface ListingNote {
  /** `missing` : le magasin refuserait. `advice` : à revoir, mais rien ne l'empêche. */
  kind: 'missing' | 'advice';
  text: string;
}

export const isEmail = (text: string): boolean => /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"'.]{2,}$/.test(text.trim());

const counted = (label: string, text: string, max: number): ListingNote[] => {
  const n = lengthOf(text);
  if (n === 0) return [{ kind: 'missing', text: `${label} est à écrire.` }];
  return n > max ? [{ kind: 'missing', text: `${label} est trop ${label.startsWith('La') ? 'longue' : 'long'} : ${n} caractères, ${max} au plus.` }] : [];
};

/**
 * Ce qui manque encore à la fiche, puis les conseils. Vide : tout est prêt. `photos` : les moments gardés,
 * et parmi eux, ceux qui ont toutes les formes d'écran.
 */
export function listingNotes(listing: Listing, { photos, complete }: { photos: number; complete: number }): ListingNote[] {
  const { title, short, full } = listing;
  const shown = `${title}\n${short}`;
  const letters = title.replace(/[^\p{L}]/gu, '');
  const notes: ListingNote[] = [
    ...counted('Le nom', title, LISTING_LIMITS.title),
    ...counted('Le résumé', short, LISTING_LIMITS.short),
    ...counted('La description', full, LISTING_LIMITS.full),
    ...(full.includes(TO_WRITE) ? [{ kind: 'missing', text: 'Dans la description, remplace la phrase entre crochets par la tienne.' } as const] : []),
    ...(tidy(listing.author) ? [] : [{ kind: 'missing', text: 'Ton nom d’auteur manque : la page de confidentialité doit dire de qui vient le jeu.' } as const]),
    ...(isEmail(listing.email) ? [] : [{ kind: 'missing', text: listing.email.trim() ? 'Cette adresse de courriel n’est pas complète.' : 'Une adresse de courriel manque : les joueurs doivent pouvoir te joindre.' } as const]),
    ...(photos < LISTING_PHOTOS.needed ? [{ kind: 'missing', text: `Il faut au moins ${LISTING_PHOTOS.needed} photos du jeu (${photos || 'aucune'} pour l’instant).` } as const] : photos < LISTING_PHOTOS.better ? [{ kind: 'advice', text: `Avec ${LISTING_PHOTOS.better} photos ou plus, Google Play peut mettre ton jeu en avant.` } as const] : []),
  ];
  const advice = (text: string) => notes.push({ kind: 'advice', text });
  if (photos > 0 && complete === 0) advice('Tes photos n’ont que la forme d’un téléphone. À partir d’avril 2027, Google Play demandera aussi celles des écrans pliables : garde un nouveau moment avec 📸, toutes les formes se font d’un coup.');
  if (/\p{Extended_Pictographic}/u.test(shown)) advice('Google Play refuse souvent les emojis dans le nom et le résumé.');
  if (letters.length > 3 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) advice('Évite un nom tout en majuscules, sauf si c’est ta marque.');
  if (/(?<!\p{L})(?:n\s?[°ºo]|#|num[ée]ro|top)\s?\d|\bmeilleur|\bpopulaire/iu.test(shown)) advice('Google Play interdit de dire que ton jeu est « le meilleur », « n° 1 » ou « populaire » dans le nom et le résumé.');
  if (/\bgratuit|\bpromo|\bsoldes?\b|-\s?\d+\s?%/iu.test(shown)) advice('Google Play interdit de parler de prix ou de promotion (« gratuit », « -50 % ») dans le nom et le résumé.');
  if (listing.audience === 'children') advice('Un jeu pour les enfants suit les règles « Familles » de Google, plus strictes : lis-les avant d’envoyer.');
  return notes;
}

/* ------------------------------------------------------------------------------------------ */
/* Le dossier                                                                                 */
/* ------------------------------------------------------------------------------------------ */

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * La page de confidentialité à mettre en ligne, en français puis en anglais (les magasins la relisent dans
 * le monde entier). Elle ne dit que ce qui est vrai de tout jeu publié par Forge ; le jeu en dit autant
 * dans son écran de pause (`GAME_PRIVACY`).
 */
export function privacyPage(listing: Pick<Listing, 'title' | 'author' | 'email'>, date: Date): string {
  const [title, author, email] = [listing.title, listing.author, listing.email].map((t) => escape(tidy(t)));
  // Ce qui manque se voit dans la page, plutôt qu'un blanc que personne ne remarquerait.
  const [game, by] = [title || '[NOM DU JEU]', author || '[TON NOM D’AUTEUR]'];
  const day = date.toISOString().slice(0, 10);
  const contact = email ? `<a href="mailto:${email}">${email}</a>` : '[TON COURRIEL]';
  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Politique de confidentialité · Privacy policy – ${game}</title>
<style>body{max-width:42rem;margin:2rem auto;padding:0 1rem;font:1.05rem/1.6 system-ui,sans-serif;color:#1b1a24;background:#fff}h1{font-size:1.6rem;line-height:1.25}h2{font-size:1.15rem;margin-top:1.6rem}hr{margin:2.5rem 0;border:0;border-top:1px solid #ccc}</style>
</head>
<body>
<main>
<h1>Politique de confidentialité de « ${game} »</h1>
<p>« ${game} » est un jeu de ${by}. En vigueur depuis le ${day}.</p>
<h2>Aucune donnée collectée ni partagée</h2>
<p>Ce jeu ne collecte, n’envoie et ne partage aucune donnée personnelle, avec personne. Il n’utilise pas Internet, et ne contient ni publicité, ni mesure d’audience, ni compte, ni achat.</p>
<h2>Ce qui reste sur ton appareil</h2>
<p>Ta partie, tes records et tes réglages, si le jeu en garde, restent sur ton appareil. Si tu prends une photo du jeu, elle est enregistrée sur ton appareil. L’auteur n’y a jamais accès.</p>
<h2>Durée et effacement</h2>
<p>Ces données restent tant que tu les gardes. Pour les effacer, désinstalle le jeu ou efface ses données (dans un navigateur : les données du site). Tes photos s’effacent comme les autres images de ton appareil.</p>
<h2>Les magasins et les sites</h2>
<p>Le magasin ou le site où tu trouves le jeu a sa propre politique, que l’auteur ne contrôle pas.</p>
<h2>Nous joindre</h2>
<p>Une question sur la confidentialité : ${by}, ${contact}.</p>
<hr>
<div lang="en">
<h1>Privacy policy for “${game}”</h1>
<p>“${game}” is a game by ${by}. Effective ${day}.</p>
<h2>No data collected or shared</h2>
<p>This game does not collect, send or share any personal data with anyone. It does not use the Internet, and contains no ads, analytics, accounts or purchases.</p>
<h2>What stays on your device</h2>
<p>Your progress, records and settings, if the game keeps any, stay on your device. If you take a picture of the game, it is saved on your device. The author never has access to any of it.</p>
<h2>Retention and deletion</h2>
<p>This data stays for as long as you keep it. To delete it, uninstall the game or clear its data (in a browser: the site’s data). Pictures are deleted like any other image on your device.</p>
<h2>Stores and websites</h2>
<p>The store or website where you get the game has its own policy, which the author does not control.</p>
<h2>Contact</h2>
<p>Any privacy question: ${by}, ${contact}.</p>
</div>
</main>
</body>
</html>
`;
}

const TITLE_RULE = '='.repeat(60);
const block = (title: string, text: string) => `${TITLE_RULE}\n${title}\n${TITLE_RULE}\n${text}\n`;

/** Les textes, à copier un par un. */
const textsFile = (l: Listing) =>
  [
    block(`NOM DU JEU (${lengthOf(l.title)} caractères, ${LISTING_LIMITS.title} au plus)`, tidy(l.title)),
    block(`RÉSUMÉ (${lengthOf(l.short)} caractères, ${LISTING_LIMITS.short} au plus)\nGoogle Play : « Description courte ». itch.io : « Short description ».`, tidy(l.short)),
    block(`DESCRIPTION (${lengthOf(l.full)} caractères, ${LISTING_LIMITS.full} au plus)\nGoogle Play : « Description complète ». itch.io : « Details ».`, tidy(l.full)),
    block('AUTEUR ET ADRESSE PUBLIQUE', `${tidy(l.author)}\n${l.email.trim()}`),
  ].join('\n');

/** Les réponses aux formulaires de Google Play. Celles qui dépendent du jeu sont laissées à l'auteur. */
const answersFile = (l: Listing) => {
  const audience = AUDIENCES.find((a) => a.id === l.audience)!;
  return `RÉPONSES POUR LES FORMULAIRES DE GOOGLE PLAY
Relis chaque réponse : c'est toi qui la signes. Les noms des écrans peuvent changer un peu.

${block(
  'CE QUI EST VRAI DE TOUT JEU PUBLIÉ PAR FORGE',
  `Règles de confidentialité : l'adresse de ta page confidentialite.html, une fois en ligne.
Accès à l'application : tout est accessible, sans compte ni code.
Annonces : non, le jeu ne contient pas de publicité.
Sécurité des données : non, le jeu ne collecte et ne partage aucune donnée.
Création de compte : non.
Identifiant publicitaire : non, le jeu ne l'utilise pas.
Application gouvernementale : non.
Fonctionnalités financières : aucune.
Fonctionnalités de santé : aucune.
Achats dans l'application : aucun.`,
)}
${block(
  'CE QUI DÉPEND DE TON JEU',
  `Cible et contenu : ${audience.google}.
${l.audience === 'children' ? 'Attention : Google applique alors ses règles « Familles », plus strictes.\n' : 'Si ton jeu plaît surtout à de jeunes enfants, choisis plutôt leurs âges : Google le vérifie.\n'}Classification du contenu : catégorie « Jeu ». Réponds selon ce qu'on voit dans TON jeu
(violence, peur, langage, jeux d'argent). Vrai pour tous les jeux de Forge : les joueurs ne se
parlent pas, ne partagent rien, et leur position n'est pas utilisée.
Catégorie : « Jeu », puis le genre le plus proche (aventure, réflexion, arcade...).
Prix : à toi de choisir. Pour gagner de l'argent sur Google Play, il faut un compte de paiement,
et Google affiche alors ton adresse complète.`,
)}`;
};

/** Le mode d'emploi du dossier. */
function readmeFile(l: Listing, notes: readonly ListingNote[], count: Record<'phone' | 'fold' | 'tablet', number>): string {
  const missing = notes.filter((n) => n.kind === 'missing');
  const advice = notes.filter((n) => n.kind === 'advice');
  const list = (items: readonly ListingNote[]) => items.map((n) => `- ${n.text}`).join('\n');
  return `LA FICHE DE « ${tidy(l.title) || 'Mon jeu'} »
Préparée par Forge. Rien n'a été envoyé : c'est toi qui publies.

${missing.length ? `${block('À COMPLÉTER AVANT D’ENVOYER (dans Forge, puis refais le dossier)', list(missing))}\n` : ''}${advice.length ? `${block('CONSEILS', list(advice))}\n` : ''}${block(
    'CE QUE CONTIENT LE DOSSIER',
    `textes.txt                      le nom, le résumé et la description, à copier
images/telephone/               ${count.phone} photo(s) 16:9 : téléphone, ordinateur (Chromebook) et itch.io
images/pliable/                 ${count.fold} photo(s) : écrans pliables : 1:1, 4:3, 16:10 et 10:16
images/tablette/                ${count.tablet} photo(s) 16:10 : tablettes de 7 et de 10 pouces
images/icone-512.png            Google Play : icône de l'application
images/banniere-1024x500.jpg    Google Play : image de présentation
images/itch-630x500.jpg         itch.io : image de couverture (« Cover image »)
confidentialite.html            la page de confidentialité, à mettre en ligne
reponses-google-play.txt        quoi répondre aux formulaires de Google`,
  )}
${block(
    'SUR ITCH.IO (gratuit)',
    `1. Crée un compte sur https://itch.io, puis un nouveau projet.
2. Dans Forge, 🚀 Publier -> 🌐 Page web -> « Enregistrer pour un site » : envoie ce ZIP et choisis
   le type « HTML ». Tu peux ajouter l'APK et les versions Windows et Linux.
3. Copie les textes, ajoute l'image itch-630x500.jpg et les photos du dossier « telephone ».
4. Regarde ta page avant de la rendre publique.
Guide officiel : https://itch.io/docs/creators/getting-started`,
  )}
${block(
    'SUR GOOGLE PLAY (compte à 25 $, une seule fois)',
    `1. Mets confidentialite.html en ligne : Google demande une adresse publique en https, que tout le
   monde peut ouvrir sans compte. Un PDF ou un fichier à télécharger ne convient pas.
2. Dans Forge, 🚀 Publier -> ▶️ Google Play : prépare le fichier du jeu (.aab).
3. Dans la Play Console, crée l'application, copie les textes et ajoute les images. Chaque dossier de
   photos va dans la case qui porte son nom ; la photo 1 est celle que tu as choisie dans Forge.
4. Réponds aux formulaires avec reponses-google-play.txt.
5. Un compte personnel récent doit d'abord faire essayer le jeu par 12 testeurs, 14 jours de suite.
Google affiche ton nom légal, ton pays et ton courriel de développeur : prends une adresse
réservée à tes jeux.
À partir d'avril 2027, Google demande au moins 3 photos d'écran pliable, en plus de celles de
téléphone : une carrée (1:1), une 4:3 et une de l'écran extérieur (16:10 couchée ou 10:16 debout,
selon ses pages). Le dossier « pliable » contient les quatre.
Images : https://support.google.com/googleplay/android-developer/answer/9866151
Confidentialité : https://support.google.com/googleplay/android-developer/answer/10144311
Testeurs : https://support.google.com/googleplay/android-developer/answer/14151465
Écrans pliables : https://developer.android.com/blog/posts/elevating-game-quality-foldables-large-screens-google-play
Tailles : https://developer.android.com/google/play/requirements/screenshots-android-cli`,
  )}
D'après les aides officielles de Google et d'itch.io, le 24/12/2026. Vérifie toujours sur leurs pages.
`;
}

export interface ListingImages {
  icon: Uint8Array;
  banner: Uint8Array;
  itch: Uint8Array;
  /** Les moments du jeu, le plus beau d'abord. */
  moments: readonly MomentImages[];
}

/**
 * Les photos, rangées par case de la Play Console. Google en accepte huit par case : pour les écrans
 * pliables, les premiers moments y sont dans toutes leurs formes.
 */
export function photoFiles(moments: readonly MomentImages[]): { phone: ZipEntry[]; fold: ZipEntry[]; tablet: ZipEntry[] } {
  const file = (folder: string, i: number, bytes: Uint8Array | undefined, shape = '') => (bytes ? [{ path: `images/${folder}/photo-${i + 1}${shape}.jpg`, bytes }] : []);
  return {
    phone: moments.flatMap((m, i) => file('telephone', i, m.ecran)),
    fold: moments.flatMap((m, i) => FOLDS.flatMap((s) => file('pliable', i, m[s.id], `-${s.file}`))).slice(0, LISTING_PHOTOS.max),
    tablet: moments.flatMap((m, i) => file('tablette', i, m.tablette)),
  };
}

const text = (content: string) => new TextEncoder().encode(content);

/** Le dossier de la fiche, dans un ZIP. */
export function listingZip(listing: Listing, images: ListingImages, date = new Date()): Uint8Array {
  const files = photoFiles(images.moments);
  const [phone, fold, tablet] = [files.phone.length, files.fold.length, files.tablet.length];
  const notes = listingNotes(listing, { photos: images.moments.length, complete: images.moments.filter(isComplete).length });
  // Des fins de ligne que le Bloc-notes de Windows comprend aussi.
  const note = (content: string) => text(content.replace(/\n/g, '\r\n'));
  const entries: ZipEntry[] = [
    { path: 'LISEZ-MOI.txt', bytes: note(readmeFile(listing, notes, { phone, fold, tablet })) },
    { path: 'textes.txt', bytes: note(textsFile(listing)) },
    { path: 'reponses-google-play.txt', bytes: note(answersFile(listing)) },
    { path: 'confidentialite.html', bytes: text(privacyPage(listing, date)) },
    { path: 'images/icone-512.png', bytes: images.icon },
    { path: 'images/banniere-1024x500.jpg', bytes: images.banner },
    { path: 'images/itch-630x500.jpg', bytes: images.itch },
    ...files.phone,
    ...files.fold,
    ...files.tablet,
  ];
  // 64 Mo : ce que l'application accepte d'enregistrer d'un coup. 24 photos de 2 Mo au plus (photoJpeg) y tiennent.
  return writeZip(entries, { maxEntries: 32, maxTotalBytes: 64 * 1024 * 1024, maxPathChars: 80 });
}

/* ------------------------------------------------------------------------------------------ */
/* Sur l'appareil                                                                             */
/* ------------------------------------------------------------------------------------------ */

export const LISTINGS_DB = 'forge-listings';

const isText = (v: unknown): v is string => typeof v === 'string';

/** Relit une fiche gardée ; `undefined` si elle est illisible (elle repart alors d'un brouillon). */
export function readListing(stored: unknown): Listing | undefined {
  if (!isText(stored)) return undefined;
  try {
    const l = JSON.parse(stored) as Record<string, unknown>;
    const { title, short, full, author, email, audience, main } = l;
    if (![title, short, full, author, email].every(isText)) return undefined;
    return { title, short, full, author, email, audience: AUDIENCES.some((a) => a.id === audience) ? audience : 'teens', ...(isText(main) ? { main } : {}) } as Listing;
  } catch {
    return undefined;
  }
}

/** Les fiches et leurs photos, sur l'appareil : rien n'est envoyé ni synchronisé. */
export class ListingShelf {
  #last: Promise<unknown> = Promise.resolve();
  #ids = 0;

  constructor(private readonly store: DeviceStore<string | Uint8Array> = deviceStore<string | Uint8Array>(LISTINGS_DB)) {}

  async get(project: string): Promise<Listing | undefined> {
    return readListing(await this.store.get(project));
  }

  /** Garde la fiche ; les écritures se suivent, la dernière gagne. */
  save(project: string, listing: Listing): Promise<void> {
    const next = this.#last.then(
      () => this.store.put(project, JSON.stringify(listing)),
      () => this.store.put(project, JSON.stringify(listing)),
    );
    this.#last = next.catch(() => undefined);
    return next;
  }

  /** Les noms des moments d'un projet, du plus ancien au plus récent (les autres formes ont un nom plus long). */
  async #moments(project: string): Promise<string[]> {
    return (await this.store.keys()).filter((k) => k.startsWith(`${project}/`) && !k.includes('/', project.length + 1)).sort();
  }

  /** Combien de moments sont gardés, sans relire leurs images. */
  async count(project: string): Promise<number> {
    return (await this.#moments(project)).length;
  }

  /** Les moments d'un projet, du plus ancien au plus récent. */
  async moments(project: string): Promise<Moment[]> {
    const read = async (key: string) => {
      const bytes = await this.store.get(key);
      return bytes instanceof Uint8Array ? bytes : undefined;
    };
    const all = await Promise.all(
      (await this.#moments(project)).map(async (id) => {
        const ecran = await read(id);
        if (!ecran) return undefined;
        const others = await Promise.all(OTHERS.map(async (s) => [s.id, await read(`${id}/${s.id}`)] as const));
        return { id, images: { ecran, ...Object.fromEntries(others.filter(([, bytes]) => bytes)) } };
      }),
    );
    return all.filter((m) => m !== undefined);
  }

  /** Ajoute un moment ; renvoie combien il y en a, ou `null` si la fiche est déjà pleine. */
  async addMoment(project: string, images: MomentImages): Promise<number | null> {
    const count = await this.count(project);
    if (count >= LISTING_PHOTOS.max) return null;
    // Rangés dans l'ordre : l'heure, puis un numéro pour deux moments au même instant.
    const id = `${project}/${Date.now().toString().padStart(15, '0')}-${String(this.#ids++).padStart(4, '0')}`;
    try {
      // L'image principale en dernier : sans elle, un moment n'existe pas, et n'est donc jamais montré à moitié.
      for (const { id: shape } of OTHERS) if (images[shape]) await this.store.put(`${id}/${shape}`, images[shape]);
      await this.store.put(id, images[SCREEN.id]);
    } catch (e) {
      await this.removeMoment(id).catch(() => undefined);
      throw e;
    }
    return count + 1;
  }

  /** Retire un moment, dans toutes ses formes. */
  async removeMoment(id: string): Promise<void> {
    await Promise.all([id, ...OTHERS.map((s) => `${id}/${s.id}`)].map((key) => this.store.delete(key)));
  }

  /** Retire tout ce qu'un projet supprimé avait gardé ici. */
  async remove(project: string): Promise<void> {
    const own = (await this.store.keys()).filter((k) => k === project || k.startsWith(`${project}/`));
    await Promise.all(own.map((k) => this.store.delete(k)));
  }
}

let shelf: ListingShelf | undefined;
export const listingShelf = (): ListingShelf => (shelf ??= new ListingShelf());
