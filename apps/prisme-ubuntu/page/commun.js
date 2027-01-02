'use strict';
// Ce que les trois pages partagent : demander au programme, et dessiner. Aucun texte ne devient du code ici :
// tout passe par `textContent`.
const waiting = new Map();
let count = 0;
/** Demande au programme ; répond, ou échoue avec une phrase à montrer. */
const ask = (quoi, avec = {}) =>
  new Promise((ok, no) => {
    waiting.set(++count, [ok, no]);
    window.ipc.postMessage(JSON.stringify({ n: count, quoi, avec }));
  });
window.prismeRepond = (n, ok, value) => {
  const [yes, no] = waiting.get(n) ?? [];
  waiting.delete(n);
  if (ok) yes?.(value);
  else no?.(new Error(value));
};

const main = document.querySelector('main');
const el = (tag, what = {}, ...inside) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(what)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...inside.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
  return e;
};
const para = (text) => el('p', {}, text);
const soft = (text) => el('p', { class: 'soft' }, text);
const warn = (text) => el('p', { class: 'warn' }, text);
const card = (...inside) => el('section', { class: 'card' }, ...inside);
const button = (text, onclick, kind = '') => el('button', { type: 'button', class: kind, onclick }, text);
const quiet = (text, onclick) => button(text, onclick, 'quiet');
const link = (text, onclick) => button(text, onclick, 'link');
const field = (label, what = {}) => {
  const input = el(what.type === 'note' ? 'textarea' : 'input', { autocomplete: 'off', ...what, type: what.type === 'note' ? 'text' : (what.type ?? 'text') });
  return Object.assign(el('label', {}, label, input), { input });
};
const page = (title, ...inside) => {
  main.replaceChildren(el('h1', {}, title), ...inside.flat(Infinity).filter(Boolean));
  scrollTo(0, 0);
};

const bar = document.querySelector('.says');
let quietly;
const say = (text) => {
  bar.textContent = text;
  clearTimeout(quietly);
  quietly = setTimeout(() => (bar.textContent = ''), 6000);
};
const day = (seconds) => new Date(seconds * 1000).toLocaleDateString('fr-CA', { day: 'numeric', month: 'long', year: 'numeric' });
/** La date d'ici, « 2027-01-02 » : jamais celle de Londres. */
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Une page avec des champs, un bouton, et l'erreur écrite dessous. `go` reçoit les textes. */
function form(title, { says = [], fields = [], yes, busy, go, back }) {
  const wrong = el('p', { class: 'warn', role: 'alert' });
  const send = el('button', { type: 'submit' }, yes);
  const f = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      wrong.textContent = '';
      send.disabled = true;
      send.textContent = busy ?? yes;
      try {
        await go(...fields.map((x) => x.input.value));
      } catch (error) {
        wrong.textContent = error.message;
      }
      send.disabled = false;
      send.textContent = yes;
    },
  }, ...says, ...fields, wrong, send, back && quiet('Retour', back));
  page(title, f);
  fields[0]?.input.focus();
}

const PHRASE = 'Choisis une phrase de passe d’au moins 12 caractères. Sans elle, personne ne pourra ouvrir la copie, pas même moi : note-la bien.';
const phrases = () => [field('Phrase de passe', { type: 'password' }), field('La même, encore une fois', { type: 'password' })];
const same = (one, two) => {
  if ([...one].length < 12) throw new Error('Au moins 12 caractères.');
  if (one !== two) throw new Error('Les deux phrases ne sont pas les mêmes.');
};

/** La liste des applications, avec leur version et un seul bouton utile. Commune à Prisme et à Shield. */
const store = {
  apps: [], latest: null, problem: null, busy: null, percent: 0, message: null, redraw() {},
  async refresh() {
    this.apps = await ask('apps');
    this.latest = this.problem = null;
    this.redraw();
    try {
      this.latest = await ask('versions');
    } catch (e) {
      this.problem = e.message;
    }
    this.redraw();
  },
  late() {
    return this.apps.filter((a) => this.latest?.[a.id]?.late);
  },
  async install(a) {
    this.busy = a.id;
    this.percent = 0;
    this.message = null;
    this.redraw();
    try {
      this.message = await ask('installer', { app: a.id });
      if (a.id === document.documentElement.dataset.app) this.message += ' Ferme cette fenêtre et rouvre-la.';
    } catch (e) {
      this.message = e.message;
    }
    this.busy = null;
    await this.refresh();
  },
  progress() {
    return this.percent < 100 ? `Téléchargement : ${this.percent} %` : 'Vérification, puis Ubuntu te demande ton mot de passe…';
  },
  show(repair) {
    const out = [];
    if (this.message) out.push(card(el('p', { role: 'status' }, this.message)));
    if (this.problem) out.push(card(para('Je n’ai pas pu vérifier les mises à jour.'), soft(this.problem), quiet('Réessayer', () => this.refresh())));
    else if (!this.latest) out.push(soft('Je vérifie les mises à jour…'));
    for (const a of this.apps) {
      const r = this.latest?.[a.id];
      const version = a.version ? `Version ${a.version}${r?.late ? ` → ${r.version}` : r ? ' · à jour' : ''}` : 'Pas installée';
      const act = (text, kind) => Object.assign(button(text, () => this.install(a), kind), { disabled: !!this.busy });
      const self = a.id === document.documentElement.dataset.app;
      const c = card(
        el('h3', {}, a.name), soft(a.role), soft(version),
        this.busy === a.id ? el('p', { class: 'progress' }, this.progress()) : [
          r && (!a.version || r.late) && act(`${a.version ? 'Mettre à jour' : 'Installer'} ${a.name}`, ''),
          a.version && !self && quiet(`Ouvrir ${a.name}`, () => ask('ouvrir', { app: a.id }).catch((e) => say(e.message))),
          repair && r && a.version && !r.late && act(`Réparer ${a.name} (sans rien perdre)`, 'link'),
        ],
      );
      c.dataset.id = a.id;
      out.push(c);
    }
    return out;
  },
};
window.prismeAvance = (id, percent) => {
  store.percent = percent;
  const line = document.querySelector('.progress');
  if (line) line.textContent = store.progress();
};
// Une application n'est pas un site : pas de menu du clic droit, sauf pour écrire.
addEventListener('contextmenu', (e) => e.target.closest('input, textarea') || e.preventDefault());
