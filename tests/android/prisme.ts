/**
 * Prisme, Shield et Hope sur un téléphone simulé, au doigt, comme toi :
 *
 *   node --experimental-transform-types tests/android/prisme.ts <dossier des APK d'essai> <captures>
 *
 * Shield ne se laisse pas photographier : l'essai lit donc l'écran comme le fait un lecteur d'écran (uiautomator),
 * ce qui vérifie aussi que tout y est nommé.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const [apks, out] = process.argv.slice(2) as [string, string];
mkdirSync(out, { recursive: true });
/** Un téléphone simulé sans accélération est bien plus lent : ESSAI_LENT=4 multiplie les attentes. */
const slow = Number(process.env.ESSAI_LENT ?? 1);
const adb = (...args: string[]) => execFileSync('adb', args, { encoding: 'utf8', timeout: 90_000 * slow, maxBuffer: 1 << 26 });
const shell = (command: string) => adb('shell', command);
const check = (ok: unknown, what: string) => {
  if (!ok) throw new Error(`✗ ${what}`);
  console.log(`✓ ${what}`);
};

interface Node { text: string; says: string; checked: boolean; x: number; y: number; h: number }
const plain = (s: string) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function screen(): Node[] {
  try {
    shell('uiautomator dump /sdcard/ecran.xml >/dev/null');
  } catch {
    return []; // L'écran bougeait encore : on regardera de nouveau.
  }
  return [...shell('cat /sdcard/ecran.xml').matchAll(/<node [^>]*>/g)].map(([tag]) => {
    const of = (name: string) => plain(new RegExp(` ${name}="([^"]*)"`).exec(tag)?.[1] ?? '');
    const [l = 0, t = 0, r = 0, b = 0] = of('bounds').match(/\d+/g)?.map(Number) ?? [];
    return { text: of('text'), says: of('content-desc'), checked: of('checked') === 'true', x: (l + r) / 2, y: (t + b) / 2, h: b - t };
  });
}
const has = (n: Node, what: string | RegExp) => (typeof what === 'string' ? n.text === what || n.says === what : what.test(n.text) || what.test(n.says));
const words = (nodes: Node[]) => nodes.map((n) => n.text || n.says).filter(Boolean).join(' | ');

/** Attend que ce texte soit à l'écran, en faisant défiler s'il le faut. */
async function see(what: string | RegExp, { seconds = 20, scroll = true } = {}): Promise<Node> {
  const end = Date.now() + seconds * 1000 * slow;
  let last: Node[] = [];
  let down = true;
  let moved = '';
  for (let turn = 0; Date.now() < end; turn++) {
    last = screen();
    const found = last.find((n) => has(n, what) && n.h > 0);
    if (found) return found;
    // Deux regards sur place, puis un défilement : vers le bas d'abord, puis vers le haut dès que plus rien ne bouge.
    if (scroll && turn > 1) {
      const now = last.map((n) => `${n.text}${n.y}`).join('|');
      if (now && now === moved) down = !down;
      moved = now;
      shell(down ? 'input swipe 300 1100 300 600 300' : 'input swipe 300 400 300 1400 200');
    }
    await wait(400);
  }
  throw new Error(`✗ Pas trouvé : ${what}\n  À l'écran : ${words(last).slice(0, 1500)}`);
}
const tap = async (what: string | RegExp, options?: Parameters<typeof see>[1]) => {
  const n = await see(what, options);
  shell(`input tap ${n.x} ${n.y}`);
  await wait(500 * slow);
};
const write = async (field: string | RegExp, text: string) => {
  await tap(field);
  shell(`input text '${text.replaceAll(' ', '%s')}'`);
  await wait(400 * slow);
};
const open = async (app: string) => {
  shell(`am start -W -n app.ecosysteme.${app}/app.prisme.Home >/dev/null`);
  await wait(500 * slow);
};
const capture = () => execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 });
const photo = (name: string) => writeFileSync(join(out, `${name}.png`), capture());
const version = (app: string) => Number(/versionCode=(\d+)/.exec(shell(`dumpsys package app.ecosysteme.${app}`))?.[1] ?? 0);

const PIN = '1234';
/** Le code choisi dans Shield. */
const SECRET = '271828';
async function unlock() {
  // La fenêtre d'Android 14 ne nomme pas son champ : on la reconnaît à ce qui l'entoure.
  const LOCK = /PIN|cancel authentication/i;
  await see(LOCK, { scroll: false });
  await wait(1000 * slow);
  shell(`input text ${PIN}`);
  shell('input keyevent 66');
  for (let i = 0; i < 20 && screen().some((n) => has(n, LOCK)); i++) await wait(500 * slow);
  check(!screen().some((n) => has(n, LOCK)), 'le verrou du téléphone est demandé, puis accepté');
}

// ------------------------------------------------------------------ Les versions publiées, servies d'ici

const apk = (name: string) => readFileSync(join(apks, name));
/** Ce que « GitHub » annonce pour Hope, et ce qu'il donne vraiment. */
const genuine = { body: apk('hope-2.apk'), sha256: '' };
let offer = genuine;
const asked: string[] = [];
const server = createServer((req, res) => {
  asked.push(req.url!);
  if (req.url === '/prisme-update.json') {
    const sha256 = offer.sha256 || createHash('sha256').update(offer.body).digest('hex');
    res.end(JSON.stringify({ format: 1, apps: [{ id: 'app.ecosysteme.hope', version: '0.1.2', build: 2, file: 'hope-android.apk', sha256, bytes: offer.body.length }] }));
  } else if (req.url === '/hope-android.apk') res.end(offer.body);
  else res.writeHead(404).end();
}).listen(8099, '127.0.0.1');

async function main() {
  for (const app of ['prisme', 'shield', 'hope']) shell(`pm uninstall app.ecosysteme.${app} >/dev/null 2>&1 || true`);
  adb('reverse', 'tcp:8099', 'tcp:8099');
  shell('settings put global window_animation_scale 0; settings put global transition_animation_scale 0; settings put global animator_duration_scale 0');
  shell('svc power stayon true; input keyevent 82');
  shell(`locksettings set-pin ${PIN}`);

  console.log('\n1. Une fausse Hope, signée par quelqu’un d’autre, n’obtient rien.');
  adb('install', join(apks, 'shield.apk'));
  adb('install', join(apks, 'hope-faux.apk'));
  await open('hope');
  await see(/installe Shield pour te connecter/);
  await open('shield');
  await see(/Hope n'est pas signée avec la clé de Prisme/);
  check(true, 'Shield voit la fausse application, qui ne se voit proposer aucun compte');
  adb('uninstall', 'app.ecosysteme.hope');

  console.log('\n2. Hope : calendrier, tâches, épicerie.');
  adb('install', join(apks, 'hope.apk'));
  adb('install', join(apks, 'prisme.apk'));
  check(!/requested permissions/.test(shell('dumpsys package app.ecosysteme.hope')), 'Hope ne demande aucune permission');
  await open('hope');
  await tap('Ajouter un événement');
  await write('Quoi ?', 'Dentiste');
  await tap('Enregistrer');
  await see(/^Dentiste/);
  photo('hope-calendrier');
  await tap('Épicerie');
  await write(/^Lait, œufs/, 'lait, pain,2,5 kg de farine');
  await tap('Ajouter');
  for (const item of ['lait', 'pain', '2,5 kg de farine']) await see(item);
  await tap('pain');
  check((await see('pain')).checked, 'toucher un article le coche');
  photo('hope-epicerie');
  await tap('Retirer ce qui est coché');
  await see('Annuler le retrait');
  check(!screen().some((n) => n.text === 'pain'), 'ce qui est coché se retire');
  await tap('Annuler le retrait');
  await see('pain');
  await tap('Tâches');
  await write('Une tâche à faire', 'Appeler Marie, puis Paul');
  await tap('Ajouter');
  await see('Appeler Marie, puis Paul');
  check(!screen().some((n) => n.text === 'lait'), 'les tâches et l’épicerie ne se mélangent pas');
  photo('hope-taches');

  // Une copie de secours, puis tout est perdu, puis tout revient.
  await tap('Calendrier');
  await tap('Faire une copie');
  await write('Phrase de passe', 'phrase de copie');
  await write('La même, encore une fois', 'phrase de copie');
  await tap('Choisir où la ranger');
  await tap(/^(SAVE|ENREGISTRER)$/i, { scroll: false });
  await see(/^La dernière/);
  shell('pm clear app.ecosysteme.hope');
  await open('hope');
  await see('Rien de prévu.');
  await tap('Ouvrir une copie');
  await tap(/^hope-.*\.prisme$/, { scroll: false });
  await write('Phrase de passe', 'phrase de copie');
  await tap('Ouvrir la copie');
  await see(/^Dentiste/);
  await see('5 éléments retrouvés.');
  check(true, 'la copie de secours rend le calendrier, les tâches et l’épicerie');

  console.log('\n3. Shield : le compte, avec ses deux sécurités.');
  await open('shield');
  await tap('Créer mon compte');
  await unlock();
  await write('Ton nom', 'Alex');
  await tap('Continuer');
  await write('Ton code Shield', '123456');
  await write('Le même, encore une fois', '123456');
  await tap('Créer mon compte');
  await see('Choisis ton code');
  // Les deux champs sont bien remplis : c'est le code lui-même qui est refusé.
  check(screen().filter((n) => /^[•\d]{6}$/.test(n.text)).length === 2, 'un code trop facile est refusé');
  await open('shield'); // Revenir à Shield ne perd pas la fiche.
  await tap('Retour');
  await tap('Créer mon compte');
  await unlock();
  await write('Ton nom', 'Alex');
  await tap('Continuer');
  await write('Ton code Shield', SECRET);
  await write('Le même, encore une fois', SECRET);
  await tap('Créer mon compte');
  const recovery = (await see(/\n/)).text.split('\n');
  check(recovery.length === 8, 'huit codes de secours sont donnés');
  await tap('Je les ai notés');
  await tap('Terminer');
  await see('Connecté : Alex');
  check(capture().length < 60_000, 'Shield ne se laisse pas photographier');

  console.log('\n3 bis. La copie de secours du compte : faite, compte retiré, puis retrouvé.');
  await see(/Ton compte n'a pas de copie de secours/); // « À faire : … » devant
  await tap('Copie de secours');
  await unlock();
  await write('Ton code Shield', '314159');
  await tap('Valider');
  await see("Ce code n'est pas le bon.");
  await write('Ton code Shield', SECRET);
  await tap('Valider');
  await write('Phrase de passe', 'phrase de copie');
  await write('La même, encore une fois', 'phrase de copie');
  await tap('Choisir où la ranger');
  await tap(/^(SAVE|ENREGISTRER)$/i, { scroll: false });
  await see(/Ton compte a une copie de secours/);
  check(true, 'le bouton « Copie de secours » mène jusqu’au fichier, relu et vérifié');
  await tap('Retirer le compte de ce téléphone');
  await unlock();
  await write('Ton code Shield', SECRET);
  await tap('Valider');
  await tap("J'ai une copie de secours");
  await tap(/^compte-prisme-.*\.prisme$/, { scroll: false });
  await write('Phrase de passe', 'phrase de copie');
  await tap('Ouvrir la copie');
  await unlock();
  await see('Connecté : Alex');
  check(true, 'le compte retiré revient avec sa copie de secours');

  console.log('\n4. Hope se connecte, seulement avec ton accord.');
  await open('hope');
  await tap('Calendrier');
  await tap('Me connecter avec mon compte Prisme');
  await see('Connecter Hope ?');
  await tap('Refuser');
  await tap('Me connecter avec mon compte Prisme');
  await tap('Accepter');
  await unlock();
  // Code oublié : un de secours le remplace, une seule fois.
  await tap("J'ai oublié mon code");
  await write('Code de secours', recovery[0]!);
  await tap('Valider');
  await see('Connecté à ton compte Prisme : Alex');
  check(true, 'Hope connaît le nom du compte, après les deux sécurités');
  check(!shell('content query --uri content://app.ecosysteme.shield.compte/moi 2>&1 || true').includes('Alex'), 'une autre application n’apprend pas le nom du compte');

  console.log('\n5. Prisme met Hope à jour, et refuse ce qui n’est pas bon.');
  shell('appops set app.ecosysteme.prisme REQUEST_INSTALL_PACKAGES allow');
  const refused = async (what: string, next: typeof offer, says: RegExp) => {
    offer = next;
    shell('am force-stop app.ecosysteme.prisme');
    await open('prisme');
    await tap('Mettre à jour Hope');
    const said = (await see(says)).text;
    check(version('hope') === 1, `${what} : refusé (« ${said} »)`);
  };
  await refused('un fichier modifié en route', { ...genuine, sha256: '0'.repeat(64) }, /n'est pas celui qui a été publié/);
  await refused('une application signée par quelqu’un d’autre', { body: apk('hope-faux.apk'), sha256: '' }, /pas signé avec la clé de Prisme/);
  offer = genuine;
  shell('am force-stop app.ecosysteme.prisme');
  await open('prisme');
  await see(/1 mise à jour t'attend/);
  photo('prisme');
  await tap('Mettre à jour Hope');
  await tap(/^(Update|Install|Mettre à jour|Installer)$/i, { scroll: false, seconds: 40 });
  await see(/Hope.*(à jour|installée?)/i, { seconds: 40 });
  check(version('hope') === 2, 'Hope est passée de la version 1 à la version 2');
  await open('hope');
  await see(/^Dentiste/);
  await tap('Épicerie');
  await see('lait');
  check(true, 'rien n’est perdu : le rendez-vous et l’épicerie sont toujours là');

  console.log('\n6. Retirer la connexion, dans Shield.');
  await open('shield');
  await tap('Déconnecter Hope');
  await open('hope');
  await tap('Calendrier');
  await see('Me connecter avec mon compte Prisme');
  check(true, 'Hope ne connaît plus le compte');
  check(asked.every((u) => ['/prisme-update.json', '/hope-android.apk'].includes(u)), 'rien d’autre n’a été demandé au serveur');
}

try {
  await main();
  console.log('\nPrisme, Shield et Hope : tout est bon.');
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  photo('echec');
  const log = shell('logcat -d -t 800');
  writeFileSync(join(out, 'journal.txt'), log);
  // Un toucher sans effet se comprend ici : quelle fenêtre était devant, et ce qu'Android a fait du geste.
  console.error(log.split('\n').filter((l) => /InputDispatcher|ActivityTaskManager|WindowManager|AndroidRuntime/.test(l)).slice(-40).join('\n'));
  process.exitCode = 1;
} finally {
  shell(`locksettings clear --old ${PIN} >/dev/null 2>&1 || true`);
  server.close();
}
