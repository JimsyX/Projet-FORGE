'use strict';
// Prisme : toutes tes applications au même endroit, et leurs mises à jour.
let me = null;
store.redraw = () => {
  const shield = store.apps.find((a) => a.id === 'prisme-shield');
  const late = store.late().length;
  page('Prisme',
    soft(me ? `Connecté : ${me}` : shield?.version ? 'Ton compte Prisme se crée dans Shield.' : 'Ton compte Prisme se crée dans Shield : installe-la ci-dessous.'),
    late > 0 && para(late === 1 ? '1 mise à jour t’attend.' : `${late} mises à jour t’attendent.`),
    store.show(false));
};
const again = async () => {
  me = await ask('compte');
  store.redraw();
};
addEventListener('focus', () => store.busy || again());
again().then(() => store.refresh());
