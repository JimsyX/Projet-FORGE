'use strict';
// Hope : un calendrier, les tâches et l'épicerie, qui restent sur cet ordinateur.
const TABS = [['calendrier', 'Calendrier'], ['taches', 'Tâches'], ['epicerie', 'Épicerie']];
let all, me = null, tab = 'calendrier', chosen = new Date(), month = new Date(chosen.getFullYear(), chosen.getMonth(), 1);
/** Ce qu'il y avait avant le dernier retrait, pour « Annuler ». */
let before = null, home = false;
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const long = (d) => cap(d.toLocaleDateString('fr-CA', { weekday: 'long', day: 'numeric', month: 'long' }));

/** Le fichier d'abord, l'écran ensuite : ce que l'écran montre est toujours enregistré. */
async function keep(where, list, undo = null) {
  const doc = { format: 1, [where === 'calendrier' ? 'events' : 'items']: list };
  await ask('garder', { page: where, doc });
  all[where] = doc;
  before = undo;
  draw();
}
const change = (...args) => keep(...args).catch((e) => say(e.message));

const tabs = () => el('div', { class: 'row', role: 'tablist' }, TABS.map(([id, name]) => {
  const b = button(name, () => {
    tab = id;
    before = null;
    draw();
  }, id === tab ? '' : 'quiet');
  b.setAttribute('role', 'tab');
  b.setAttribute('aria-selected', String(id === tab));
  return b;
}));

/** « lait, œufs, 2,5 kg de farine » : trois articles. Une virgule entre deux chiffres n'en sépare pas. */
const split = (typed) => typed.split(/[;\n]|,(?!\d)|(?<!\d),/).map((t) => t.trim()).filter(Boolean);

function list(where, title, label, empty) {
  const items = all[where].items;
  const typed = field(label);
  const add = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const texts = where === 'epicerie' ? split(typed.input.value) : [typed.input.value.trim()].filter(Boolean);
      if (!texts.length) return;
      await change(where, [...items, ...texts.map((text) => ({ id: crypto.randomUUID(), text, done: false }))]);
      main.querySelector('input').focus();
    },
  }, typed, el('button', { type: 'submit' }, 'Ajouter'));
  const row = (i) => el('div', { class: 'row' },
    el('label', { class: 'line' },
      el('input', { type: 'checkbox', checked: i.done, onchange: () => change(where, items.map((x) => (x === i ? { ...x, done: !x.done } : x))) }),
      el('span', { class: i.done ? 'done' : '' }, i.text)),
    Object.assign(button('✕', () => change(where, items.filter((x) => x !== i), items), 'link tight'), { ariaLabel: `Retirer ${i.text}` }));
  page(title, tabs(), trouble(), add,
    items.length ? card([...items.filter((i) => !i.done), ...items.filter((i) => i.done)].map(row)) : soft(empty),
    before && link('Annuler le retrait', () => change(where, before)),
    items.some((i) => i.done) && quiet('Retirer ce qui est coché', () => change(where, items.filter((i) => !i.done), items)));
}

const trouble = () => all.problem && card(warn(all.problem));

function calendar() {
  const events = all.calendrier.events;
  const today = iso(new Date());
  const on = (d) => events.filter((e) => e.date === d).sort((a, b) => (a.time ?? '').localeCompare(b.time ?? '') || a.title.localeCompare(b.title));
  const move = (n) => {
    month = new Date(month.getFullYear(), month.getMonth() + n, 1);
    const now = new Date();
    chosen = now.getFullYear() === month.getFullYear() && now.getMonth() === month.getMonth() ? now : month;
    draw();
  };
  const arrow = (sign, says, n) => Object.assign(quiet(sign, () => move(n)), { ariaLabel: says });
  // Des semaines entières, du lundi au dimanche.
  const start = new Date(month.getFullYear(), month.getMonth(), 1 - ((month.getDay() + 6) % 7));
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
  const cells = [];
  for (let d = start; d <= last || cells.length % 7; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    const key = iso(d), n = on(key).length, mine = d;
    const b = button('', () => {
      chosen = mine;
      month = new Date(mine.getFullYear(), mine.getMonth(), 1);
      before = null;
      draw();
    }, `${d.getMonth() === month.getMonth() ? '' : 'other'} ${key === today ? 'today' : ''}`);
    b.append(String(d.getDate()), el('br'), n ? '•' : '\u00a0');
    b.dataset.day = key;
    b.setAttribute('aria-pressed', String(key === iso(chosen)));
    b.ariaLabel = long(d) + (key === today ? ', aujourd’hui' : '') + (n ? `, ${n} événement${n > 1 ? 's' : ''}` : '');
    cells.push(b);
  }
  page(cap(month.toLocaleDateString('fr-CA', { month: 'long', year: 'numeric' })), tabs(), trouble(),
    el('div', { class: 'row' }, arrow('‹', 'Mois précédent', -1), quiet('Aujourd’hui', () => {
      chosen = new Date();
      month = new Date(chosen.getFullYear(), chosen.getMonth(), 1);
      draw();
    }), arrow('›', 'Mois suivant', 1)),
    card(el('div', { class: 'grid' }, ['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((d) => el('span', { class: 'soft', 'aria-hidden': 'true' }, d)), cells)),
    el('h2', {}, long(chosen)),
    on(iso(chosen)).map((e) => card(el('h3', {}, e.title), soft(e.time ?? 'Toute la journée'), e.note && para(e.note), link('Modifier', () => edit(e)))),
    !on(iso(chosen)).length && soft('Rien de prévu.'),
    before && link('Annuler la suppression', () => change('calendrier', before)),
    button('Ajouter un événement', () => edit(null)),
    account(), copies());
}

/** « 9h30 », « 9:30 », « 9 » ou rien. */
function hour(typed) {
  if (!typed.trim()) return null;
  const m = /^(\d{1,2})\s*(?:[h:]\s*(\d{2})?)?$/i.exec(typed.trim());
  if (!m || m[1] > 23 || (m[2] ?? 0) > 59) throw new Error('L’heure : écris-la comme 9h30 ou 14:00, ou laisse vide.');
  return `${m[1].padStart(2, '0')}:${m[2] ?? '00'}`;
}

function edit(old) {
  home = false;
  const events = all.calendrier.events;
  const date = iso(chosen);
  form(old ? 'Modifier' : 'Nouvel événement', {
    says: [soft(long(chosen))],
    fields: [field('Quoi ?', { value: old?.title ?? '' }), field('À quelle heure ? (vide : toute la journée)', { value: old?.time ?? '' }), field('Une note, si tu veux', { type: 'note' })],
    yes: 'Enregistrer',
    back: draw,
    async go(title, time, note) {
      if (!title.trim()) throw new Error('Écris au moins un mot.');
      const at = hour(time);
      const e = { ...old, id: old?.id ?? crypto.randomUUID(), date, title: title.trim(), note: note.trim() };
      delete e.time;
      if (at) e.time = at;
      await keep('calendrier', [...events.filter((x) => x !== old), e]);
    },
  });
  if (!old) return;
  main.querySelector('textarea').value = old.note ?? '';
  main.querySelector('form').append(link('Supprimer', () => change('calendrier', events.filter((x) => x !== old), events)));
}

const account = () => soft(me ? `Connecté à ton compte Prisme : ${me}` : 'Compte Prisme : ouvre Shield pour relier Hope. Tout marche très bien sans.');

// ---------------------------------------------------------------- La copie de secours
const copies = () => card(el('h3', {}, 'Copie de secours'),
  all.copy ? soft(`La dernière : ${day(all.copy)}.`) : warn('Pas encore de copie : si cet ordinateur tombe en panne, tout est perdu.'),
  quiet('Faire une copie', copy), quiet('Ouvrir une copie', restore));

function copy() {
  home = false;
  form('Copie de secours', {
    says: [para('Ton calendrier, tes tâches et ton épicerie, dans un seul fichier fermé. Il s’ouvre aussi dans Hope sur Android. Range-le ailleurs qu’ici : une clé USB, par exemple.'), para(PHRASE)],
    fields: phrases(), yes: 'Choisir où la ranger', busy: 'Je ferme la copie…', back: draw,
    async go(one, two) {
      same(one, two);
      if (!(await ask('copie', { phrase: one, nom: `hope-${iso(new Date())}.prisme` }))) return;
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
    says: [para('Ce que la copie a de plus s’ajoute ici. Rien n’est remplacé ni effacé.')],
    fields: [field('Phrase de passe', { type: 'password' })], yes: 'Ouvrir la copie', busy: 'J’ouvre la copie…', back: draw,
    async go(phrase) {
      const n = await ask('retrouver', { phrase });
      await load();
      say(n ? `Retrouvé : ${n} élément${n > 1 ? 's' : ''} ajouté${n > 1 ? 's' : ''}.` : 'Tout était déjà ici.');
    },
  });
}

function draw() {
  home = true;
  if (tab === 'taches') list('taches', 'Tâches', 'Une tâche à faire', 'Tout est fait.');
  else if (tab === 'epicerie') list('epicerie', 'Épicerie', 'Lait, œufs, pain…', 'Rien à acheter.');
  else calendar();
}
async function load() {
  all = await ask('lire');
  me = await ask('compte');
  draw();
}
addEventListener('focus', async () => {
  me = await ask('compte');
  // Le jour a pu changer. Une liste, elle, garde ce que tu étais en train d'écrire.
  if (home && tab === 'calendrier') draw();
});
load().catch((e) => page('Hope', warn(e.message), quiet('Réessayer', () => location.reload())));
