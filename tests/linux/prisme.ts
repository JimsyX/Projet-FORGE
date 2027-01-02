/**
 * Prisme, Shield et Hope pour Ubuntu, essayés comme le ferait une personne, sur un Ubuntu neuf (ubuntu.ts) :
 *
 *   node --experimental-transform-types tests/linux/prisme.ts <dossier des trois paquets> <dossier des captures> [version d'Ubuntu]
 *
 * Installer Prisme, qui installe Shield et Hope avec le vrai mot de passe d'Ubuntu ; remplir Hope, en faire une copie
 * de secours, tout perdre, tout retrouver ; créer le compte Prisme avec ses deux sécurités, relier Hope, le copier, le
 * retirer, le retrouver ; abîmer une application et la réparer ; mettre Prisme à jour ; désinstaller sans rien perdre.
 */
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { freshUbuntu, until, wait, type Page } from './ubuntu.ts';

const [folder = '', shots = '', ubuntu = '24.04'] = process.argv.slice(2);
if (!folder || !shots) throw new Error('usage : prisme.ts <dossier des paquets> <dossier des captures> [version d’Ubuntu]');
const IDS = ['prisme', 'prisme-shield', 'prisme-hope'];
const SHIELD = { program: 'prisme-shield', title: 'Shield' };
const HOPE = { program: 'prisme-hope', title: 'Hope' };
const PASSWORD = 'mot-de-passe-de-camille';
const PHRASE = 'une phrase assez longue';

// Le site des versions, sur cette machine : la même liste que la publication (android.yml).
const debs = new Map(IDS.map((id) => [`${id}-ubuntu.deb`, readFileSync(join(folder, `${id}-ubuntu.deb`))]));
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const field = (file: string, name: string) => execFileSync('dpkg-deb', ['-f', join(folder, file), name], { encoding: 'utf8' }).trim();
const list = { format: 1, apps: [...debs].map(([file, b]) => ({ id: field(file, 'Package'), version: field(file, 'Version'), file, sha256: sha(b), bytes: b.length })) };
let bent = '';
const site = createServer((ask, answer) => {
  const file = (ask.url ?? '').slice(1);
  if (file === 'prisme-update.json') return void answer.end(JSON.stringify(list));
  const deb = debs.get(file);
  if (!deb) return void answer.writeHead(404).end();
  answer.end(file === bent ? Buffer.concat([deb.subarray(0, -1), Buffer.from('x')]) : deb);
});
await new Promise<void>((done) => site.listen(0, '127.0.0.1', done));
const at = `http://127.0.0.1:${(site.address() as { port: number }).port}/`;

const { version, say, root, camille, leave, install, photo, inside, open, finish } = await freshUbuntu({
  deb: join(folder, 'prisme-ubuntu.deb'), shots, ubuntu, program: 'prisme', packageName: 'prisme', title: 'Prisme', pilot: `PRISME_ESSAI=1 PRISME_ESSAI_SOURCE=${at}`,
});
// Ce qu'un Ubuntu de bureau a déjà : des comptes avec mot de passe, et le trousseau ouvert avec la session.
root(`echo 'camille:${PASSWORD}' | chpasswd; usermod -aG sudo camille; apt-get install -y --no-install-recommends gnome-keyring libsecret-tools util-linux; mkdir -p /run/dbus; dbus-daemon --system --fork; setsid $(ls /usr/libexec/polkitd /usr/lib/polkit-1/polkitd 2>/dev/null | head -1) --no-debug > /tmp/polkit.txt 2>&1 &`);
// Depuis la 26.04, c'est le système (systemd) qui ouvre la vérification du mot de passe : un conteneur ne l'a pas.
if (Number(ubuntu.slice(0, 2)) >= 26) root('mkdir -p /run/polkit; setsid systemd-socket-activate --accept --inetd -l /run/polkit/agent-helper.socket /usr/lib/polkit-1/polkit-agent-helper-1 --socket-activated > /tmp/verifie.txt 2>&1 & sleep 1; chmod 666 /run/polkit/agent-helper.socket');
camille(`printf '${PASSWORD}' | gnome-keyring-daemon --unlock --components=secrets --daemonize`);
for (const id of IDS.slice(0, 1)) root(`desktop-file-validate /usr/share/applications/${id}.desktop; test -s /usr/share/icons/hicolor/scalable/apps/${id}.svg`);

const press = (page: Page, text: string, within = 'main') => page.read(`(async () => {
  for (let i = 0; i < 100; i++) {
    const b = [...document.querySelectorAll(${JSON.stringify(`${within} button`)})].find((b) => b.textContent.startsWith(${JSON.stringify(text)}) && !b.disabled);
    if (b) return b.click(), 1;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Pas de bouton « ${text} » : ' + document.body.innerText);
})()`).then((r) => assert.equal(r, 1, String(r)));
const text = (page: Page) => page.read<string>('document.body.innerText');
const shows = (page: Page, what: string, ms = 30_000) => until(`« ${what} »`, async () => {
  const t = await text(page);
  if (t.includes(what)) return true;
  throw new Error(t.slice(0, 900));
}, ms);
/** Écrit dans les champs de la page, dans l'ordre. */
const fill = (page: Page, ...values: string[]) => page.read(`(() => { const all = [...document.querySelectorAll('main input:not([type=checkbox]), main textarea')]; ${JSON.stringify(values)}.forEach((v, i) => (all[i].value = v)); return all.length; })()`);
/** La fenêtre d'Ubuntu qui demande le mot de passe, tenue par Camille pour ce programme. */
const password = async (program: string, typed = PASSWORD) => {
  const pid = camille(`pgrep -o -f ^/usr/bin/${program}$`);
  const agent = leave(`(sleep 2; while sleep 1; do echo '${typed}'; done) | timeout 90 script -qec 'pkttyagent --process ${pid}' /tmp/agent-${Date.now()}.txt`);
  await wait(1500);
  return () => void agent.kill();
};
/** La fenêtre « Enregistrer » ou « Ouvrir » du système : le chemin, au clavier. */
const choose = async (path: string, saving = false) => {
  await until('la fenêtre pour choisir un fichier', async () => Number(camille('wmctrl -l | wc -l')) === 2, 40_000);
  await wait(1500);
  // Le nom proposé est remplacé ; dans « Ouvrir », écrire un chemin suffit.
  camille(`${saving ? 'xdotool key ctrl+a; ' : ''}xdotool type --delay 30 ${path}; sleep 0.6; xdotool key Return`);
  await until('le fichier choisi', async () => Number(camille('wmctrl -l | wc -l')) === 1, 15_000);
};
const store = (page: Page, id: string, button: string) => press(page, button, `main section[data-id="${id}"]`);

// ---------------------------------------------------------------- Prisme installe les autres
let page = await open();
await shows(page, '1 mise à jour t’attend');
assert.ok(!(await text(page)).includes('[object'));
assert.equal(await page.read(`fetch('https://example.com/').then(() => 'lu', () => 'refusé')`), 'refusé');
await until('Prisme dessinée', async () => inside('prisme') > 40);
let done = await password('prisme');
// Un fichier changé en route n'est pas installé.
bent = 'prisme-hope-ubuntu.deb';
await store(page, 'prisme-hope', 'Installer');
await shows(page, 'Rien n’a été installé');
bent = '';
for (const [id, name] of [['prisme-hope', 'Hope'], ['prisme-shield', 'Shield']] as const) {
  await store(page, id, 'Installer');
  await shows(page, `${name} ${version} est installé.`, 120_000);
  assert.equal(root(`dpkg-query -W -f '\${Version}' ${id}`), version);
  root(`desktop-file-validate /usr/share/applications/${id}.desktop; test -s /usr/share/icons/hicolor/scalable/apps/${id}.svg`);
}
done();
say('Hope et Shield installées par Prisme, avec le mot de passe d’Ubuntu ; un fichier abîmé refusé');
await page.close();

// ---------------------------------------------------------------- Hope, et sa copie de secours
page = await open(false, HOPE);
await shows(page, 'Rien de prévu');
await press(page, 'Ajouter un événement');
await fill(page, 'Dentiste', '9h30', 'Étage 2');
await press(page, 'Enregistrer');
await shows(page, 'Dentiste');
assert.match(await text(page), /09:30[\s\S]*Étage 2/);
await until('Hope dessinée', async () => inside('hope') > 40);
await press(page, 'Épicerie');
await fill(page, 'lait, œufs, 2,5 kg de farine');
await press(page, 'Ajouter');
await shows(page, '2,5 kg de farine');
assert.equal(await page.read(`document.querySelectorAll('.card .line').length`), 3);
await page.read(`(document.querySelector('.card .line input').click(), 1)`);
await until('le lait coché', async () => page.read<boolean>(`document.querySelector('.done')?.textContent === 'lait'`));
photo('hope-epicerie');
await press(page, 'Calendrier');
await press(page, 'Faire une copie');
await fill(page, PHRASE, 'une autre phrase');
await press(page, 'Choisir où la ranger');
await shows(page, 'ne sont pas les mêmes');
await fill(page, PHRASE, PHRASE);
await press(page, 'Choisir où la ranger');
await choose('/home/camille/hope.prisme', true);
await shows(page, 'relue et vérifiée');
await page.close();
// L'ordinateur tombe en panne : il ne reste que la copie, fermée.
assert.equal(camille('grep -c Dentiste hope.prisme || true'), '0');
assert.equal(camille('stat -c %a hope.prisme .local/share/prisme-hope/calendrier.json | xargs'), '600 600');
camille('mv .local/share/prisme-hope perdu');
page = await open(false, HOPE);
await shows(page, 'Rien de prévu');
await press(page, 'Ouvrir une copie');
await choose('/home/camille/hope.prisme');
await shows(page, 'Rien n’est remplacé');
await fill(page, 'mauvaise phrase');
await press(page, 'Ouvrir la copie');
await shows(page, 'Phrase de passe incorrecte');
await fill(page, PHRASE);
await press(page, 'Ouvrir la copie');
await shows(page, 'Dentiste');
await press(page, 'Épicerie');
await shows(page, '2,5 kg de farine');
await page.close();
say('Hope : calendrier et épicerie perdus, puis retrouvés avec la copie de secours');

// ---------------------------------------------------------------- Shield, et les deux sécurités
page = await open(false, SHIELD);
await shows(page, 'Créer mon compte');
await shows(page, 'Hope est intacte');
assert.ok(!(await text(page)).includes('[object'));
await press(page, 'Créer mon compte');
await fill(page, 'Camille');
done = await password('prisme-shield');
await press(page, 'Continuer');
await shows(page, 'Photographie ce carré', 60_000);
const key = (await page.read<string>(`document.querySelector('.key').textContent`)).replaceAll(' ', '');
photo('shield-deuxieme-securite');
/** L'application d'authentification du téléphone (RFC 6238). */
const code = () => {
  const bits = [...key].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const secret = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const h = createHmac('sha1', secret).update(step).digest();
  return String((h.readUInt32BE(h[19]! & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
};
await fill(page, '12345');
await press(page, 'Créer mon compte');
await shows(page, 'Ce code n’est pas le bon');
await fill(page, code());
await press(page, 'Créer mon compte');
await shows(page, 'Tes codes de secours');
const codes = (await page.read<string>(`document.querySelector('.codes').innerText`)).split('\n').filter(Boolean);
assert.equal(codes.length, 8);
await page.read(`(document.querySelector('main input[type=checkbox]').click(), 1)`);
await press(page, 'Terminer');
await shows(page, 'Connecté : Camille');
await press(page, 'Relier Hope');
await fill(page, codes[0]!);
await press(page, 'Relier');
await shows(page, 'Déconnecter Hope', 60_000);
await press(page, 'Copie de secours');
await fill(page, PHRASE, PHRASE, codes[1]!);
await press(page, 'Choisir où la ranger');
await choose('/home/camille/compte.prisme', true);
await shows(page, 'relue et vérifiée');
await shows(page, 'Ton compte a une copie de secours');
await until('Shield dessinée', async () => inside('shield') > 40);
// Ni le secret, ni sa clé ne sont lisibles dans les fichiers.
assert.equal(camille(`grep -r -l -e '${key}' .local/share/prisme .local/share/prisme-shield compte.prisme || true`), '');
await press(page, 'Retirer le compte');
await fill(page, codes[0]!);
await press(page, 'Retirer');
await shows(page, 'il a déjà servi', 60_000);
await fill(page, codes[2]!);
await press(page, 'Retirer');
await shows(page, 'J’ai une copie de secours', 60_000);
await press(page, 'J’ai une copie de secours');
await choose('/home/camille/compte.prisme');
await fill(page, PHRASE);
await press(page, 'Retrouver mon compte');
await shows(page, 'Connecté : Camille', 60_000);
await shows(page, '6 restants');
say('Shield : compte créé, relié, copié, retiré, retrouvé, avec les deux sécurités');

// Une application abîmée se voit, et se répare.
root('rm /usr/share/icons/hicolor/scalable/apps/prisme-hope.svg');
await page.close();
page = await open(false, SHIELD);
await shows(page, 'Connecté : Camille');
await shows(page, 'Des fichiers de Hope ont changé');
done();
done = await password('prisme-shield');
await store(page, 'prisme-hope', 'Réparer Hope');
await shows(page, `Hope ${version} est installé.`, 120_000);
root('test -s /usr/share/icons/hicolor/scalable/apps/prisme-hope.svg');
done();
await page.close();

// Sans la confirmation d'Ubuntu, rien ne s'ouvre.
page = await open(false, SHIELD);
await shows(page, 'Connecté : Camille');
await press(page, 'Nouveaux codes');
await fill(page, codes[3]!);
await press(page, 'Remplacer');
await shows(page, 'Rien n’a changé', 60_000).catch(() => shows(page, 'ne peut pas demander ton mot de passe', 1000));
await page.close();
say('Une application abîmée est réparée ; sans le mot de passe d’Ubuntu, Shield refuse');

// ---------------------------------------------------------------- Mise à jour et désinstallation
install('neuf.deb');
page = await open(true);
await shows(page, `Version ${version} · à jour`);
await shows(page, 'Connecté : Camille');
await page.close();
root(`apt-get remove -y ${IDS.join(' ')}`);
assert.equal(root('ls /usr/bin/prisme* /usr/share/polkit-1/actions/app.ecosysteme.* 2>/dev/null || true'), '');
camille('test -s .local/share/prisme-hope/calendrier.json; test -s .local/share/prisme-shield/compte.bin');
say('mise à jour, puis désinstallé ; tes données restent');
finish();
