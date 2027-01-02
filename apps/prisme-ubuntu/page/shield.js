'use strict';
// Shield : ton compte Prisme, la santé de l'écosystème, et la réparation.
let state = null, health = null, home = false;
const sure = () => `Deux sécurités : ton mot de passe d’Ubuntu, puis ${state.account.pin ? 'ton code Shield' : 'le code de ton application d’authentification'}.`;
const LINKS = ['prisme-hope'];
const nameOf = (id) => store.apps.find((a) => a.id === id)?.name ?? id;
const secret = (label) => field(label, { type: 'password', inputmode: 'numeric' });
const code = () => field(state.account.pin ? 'Ton code Shield, ou un code de secours' : 'Code à 6 chiffres, ou un code de secours', { type: 'password' });

store.redraw = () => home && draw();

function account() {
  if (state.broken) return card(warn(state.broken), soft('Rien n’a été effacé. Retrouve ton compte avec ta copie de secours.'), button('Ouvrir ma copie de secours', restore));
  const a = state.account;
  if (!a) return card(para('Un seul compte pour Prisme, Hope et la suite. Il reste sur cet ordinateur, chiffré : aucun serveur, aucun paiement.'), button('Créer mon compte', name), quiet('J’ai une copie de secours', restore));
  return card(para(`Connecté : ${a.name}`), soft(sure()),
    LINKS.filter((id) => store.apps.find((x) => x.id === id)?.version || a.apps.includes(id)).map((id) => a.apps.includes(id)
      ? link(`Déconnecter ${nameOf(id)}`, () => ask('relier', { app: id, oui: false }).then(load, (e) => say(e.message)))
      : quiet(`Relier ${nameOf(id)}`, () => both(`Relier ${nameOf(id)}`, `${nameOf(id)} verra ton nom, rien d’autre.`, 'Relier', (c) => ask('relier', { app: id, oui: true, code: c }).then(load)))),
    quiet('Copie de secours', copy),
    quiet(`Nouveaux codes de secours (${a.recovery} restants)`, () => both('Remplacer tes codes de secours', 'Les anciens ne marcheront plus.', 'Remplacer', async (c) => codes(await ask('codes', { code: c }), 'Les anciens codes ne marchent plus.'))),
    quiet(a.pin ? 'Changer mon code Shield' : 'Choisir un code Shield (sans autre application)', change),
    link('Retirer le compte de cet ordinateur', forget));
}

const both = (title, says, yes, go) => {
  home = false;
  form(title, { says: [para(says), soft(sure())], fields: [code()], yes, busy: 'Ubuntu te demande ton mot de passe…', go, back: draw });
};

const chosen = () => [secret('Ton code Shield, de 6 à 12 chiffres'), secret('Le même, encore une fois')];
const twice = (one, two) => {
  if (one !== two) throw new Error('Les deux codes ne sont pas pareils.');
};
const ANOTHER = 'Prends-en un autre que ton mot de passe d’Ubuntu : ce sont deux sécurités différentes.';

function name() {
  home = false;
  form('Ton compte Prisme', {
    says: [para('Comment veux-tu t’appeler ? Un prénom ou un surnom suffit : ni courriel, ni numéro.'),
      para('Choisis aussi ton code Shield. Il te sera demandé après ton mot de passe d’Ubuntu, pour chaque geste important.'), soft(ANOTHER)],
    fields: [field('Ton nom'), ...chosen()], yes: 'Créer mon compte', busy: 'Ubuntu te demande ton mot de passe…', back: draw,
    async go(nom, one, two) {
      twice(one, two);
      codes(await ask('creer', { nom, nouveau: one }), 'Ton compte est créé.');
    },
  });
}

function change() {
  home = false;
  form(state.account.pin ? 'Changer mon code Shield' : 'Choisir un code Shield', {
    says: [para(state.account.pin ? 'D’abord ton code actuel, puis le nouveau.' : 'D’abord le code de ton application, une dernière fois, puis celui que tu choisis.'), soft(ANOTHER)],
    fields: [code(), ...chosen()], yes: 'Garder ce code', busy: 'Ubuntu te demande ton mot de passe…', back: draw,
    async go(c, one, two) {
      twice(one, two);
      await ask('changer', { code: c, nouveau: one });
      await load();
      say('C’est ton nouveau code Shield. Refais une copie de secours.');
    },
  });
}

function codes(list, done) {
  // Pas de « retour » ici : ces codes ne sont montrés qu'une fois.
  const kept = el('input', { type: 'checkbox' });
  const end = button('Terminer', () => (kept.checked ? load() : say('Note-les d’abord.')));
  page('Tes codes de secours',
    para(`${done} Si tu n’as plus ton code, un de ceux-ci le remplace, une seule fois chacun. Écris-les sur papier : ils ne seront plus jamais affichés.`),
    card(el('div', { class: 'codes' }, list.map((c) => el('div', {}, c)))),
    el('label', { class: 'line' }, kept, 'Je les ai notés'), end);
}

function copy() {
  home = false;
  form('Copie de secours', {
    says: [para('Ton compte, dans un fichier fermé. Il s’ouvre aussi dans Shield sur Android. Range-le ailleurs qu’ici : une clé USB, par exemple.'), para(PHRASE), soft(sure())],
    fields: [...phrases(), code()], yes: 'Choisir où la ranger', busy: 'Ubuntu te demande ton mot de passe…', back: draw,
    async go(one, two, c) {
      same(one, two);
      if (!(await ask('copie', { phrase: one, code: c, nom: `compte-prisme-${iso(new Date())}.prisme` }))) return;
      await load();
      say('Copie enregistrée, relue et vérifiée.');
    },
  });
}

async function restore() {
  try {
    if (!(await ask('choisir'))) return;
  } catch (e) {
    say(e.message);
    return;
  }
  home = false;
  form('Ta copie de secours', {
    fields: [field('Phrase de passe', { type: 'password' })], yes: 'Retrouver mon compte', busy: 'J’ouvre la copie…', back: draw,
    async go(phrase) {
      await ask('retrouver', { phrase });
      await load();
    },
  });
}

function forget() {
  if (state.account.backup) return both('Retirer ton compte de cet ordinateur', 'Ta copie de secours permettra de le retrouver.', 'Retirer', (c) => ask('oublier', { code: c }).then(load));
  home = false;
  page('D’abord une copie de secours', para('Sans copie de secours, ton compte serait perdu pour toujours. Fais-en une, puis reviens ici.'), button('Faire la copie', copy), quiet('Retour', draw));
}

// ---------------------------------------------------------------- La santé et le journal
function checks() {
  const out = [...(health ?? [])];
  if (store.latest) {
    const n = store.late().length;
    out.push(n ? { ok: false, says: n === 1 ? '1 mise à jour t’attend' : `${n} mises à jour t’attendent`, fix: 'Les boutons sont juste en dessous.' } : { ok: true, says: 'Tout est à jour' });
  }
  const a = state.account;
  if (a) {
    out.push(a.backup ? { ok: true, says: 'Ton compte a une copie de secours' } : { ok: false, says: 'Ton compte n’a pas de copie de secours', fix: 'Si tu perds cet ordinateur, tu perds ce compte. Fais-en une ci-dessus.' });
    if (a.recovery < 3) out.push({ ok: false, says: `Il ne te reste que ${a.recovery} codes de secours`, fix: 'Fais-en de nouveaux ci-dessus.' });
  }
  return out;
}
const line = (n) => `${new Date(n.at * 1000).toLocaleString('fr-CA', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · ${n.what}`;
const report = () => [
  'Rapport Shield pour Ubuntu',
  ...store.apps.map((a) => `${a.name} : ${a.version ?? 'absente'}`),
  ...checks().map((c) => `${c.ok ? '[ok]' : '[à faire]'} ${c.says}`),
  ...(store.problem ? [`Mises à jour : ${store.problem}`] : []),
  // Le nom du compte est entre guillemets dans le journal : il n'a rien à faire dans un rapport.
  ...state.journal.slice(-30).map((n) => line(n).replace(/« .* »/g, '« … »')),
].join('\n');

function draw() {
  home = true;
  const top = scrollY;
  page('Shield',
    el('h2', {}, 'Ton compte'), account(),
    el('h2', {}, 'Santé de Prisme'),
    card(!health && soft('Je regarde…'), checks().map((c) => [c.ok ? para(`✓  ${c.says}`) : warn(`!  ${c.says}`), c.fix && soft(c.fix)])),
    el('h2', {}, 'Applications et réparation'), store.show(true),
    el('h2', {}, 'Journal'),
    card(state.journal.length ? state.journal.slice(-5).reverse().map((n) => soft(line(n))) : soft('Rien pour l’instant.'),
      link('Copier le rapport de dépannage', () => ask('presse-papiers', { texte: report() }).then(() => say('Copié'))),
      soft('Les versions, la santé et le journal. Ni ton nom, ni tes codes.')));
  scrollTo(0, top);
}
async function load() {
  state = await ask('etat');
  if (!store.apps.length) store.apps = await ask('apps');
  draw();
  health = await ask('sante');
  store.redraw();
}
load().then(() => store.refresh());
