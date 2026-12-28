import { MemoryStorage, QuestionnaireSession } from '@eco/core';
import { describe, expect, it } from 'vitest';
import {
  completeWithDefaults,
  createForge,
  FORGE_QUESTIONNAIRE,
  guessType,
  MAX_QUICK_QUESTIONS,
  nextQuickQuestion,
  PROJECT_TYPES,
  READY_TYPES,
  STARTERS,
  suggestName,
  understandIdea,
  validateProject,
} from '../src/index.ts';

/** Phrases qu'un débutant pourrait écrire, et le type de projet attendu. */
const IDEAS: [string, string][] = [
  // Jeux
  ['un jeu de plateforme en 2D', 'game'],
  ['Un jeu de plateforme où l’on joue une luciole qui éclaire la forêt', 'game'],
  ['je veux faire un jeu vidéo', 'game'],
  ['un petit jeu de course de voitures', 'game'],
  ['un RPG avec des quêtes et des donjons', 'game'],
  ['un jeu de réflexion avec des énigmes', 'game'],
  ['un jeu multijoueur en ligne entre amis', 'game'],
  ['un jeu mobile pour Android', 'game'],
  ['un jeu en 3D dans l’espace', 'game'],
  ['un jeu de gestion de ferme', 'game'],
  ['un visual novel romantique', 'game'],
  ['un tower defense avec des robots', 'game'],
  ['un shooter rétro en pixel art', 'game'],
  ['un jeu pour apprendre les tables de multiplication', 'game'],
  ['un escape game pour mes enfants', 'game'],
  ['JEU DE COMBAT', 'game'],
  ['un metroidvania sombre', 'game'],
  ['un jeu où les joueurs construisent une ville', 'game'],
  // Moteurs
  ['un moteur graphique en lancer de rayons', 'engine'],
  ['mon propre moteur de jeu 2D', 'engine'],
  ['un moteur de rendu temps réel avec des shaders', 'engine'],
  ['un game engine pour mes jeux', 'engine'],
  // Applications mobiles
  ['une appli pour suivre mes plantes', 'app-mobile'],
  ['une application mobile de recettes', 'app-mobile'],
  ['une appli pour noter mes dépenses', 'app-mobile'],
  ['une app Android pour mes entraînements', 'app-mobile'],
  ['une appli iPhone pour mes habitudes', 'app-mobile'],
  ['une application pour gérer mon budget', 'app-mobile'],
  ['une appli de rappels pour prendre mes médicaments', 'app-mobile'],
  ['une application pour organiser les sorties du club', 'app-mobile'],
  ['une app pour trouver des balades autour de moi', 'app-mobile'],
  ['une appli de liste de courses partagée', 'app-mobile'],
  ['une application smartphone pour mes randonnées', 'app-mobile'],
  ['une appli hors ligne pour mon carnet de voyage', 'app-mobile'],
  ['une application de messagerie pour ma famille', 'app-mobile'],
  ['une appli pour collectionner mes cartes', 'app-mobile'],
  // Applications web
  ['une application web pour gérer les réservations', 'app-web'],
  ['un tableau de bord pour suivre mes ventes', 'app-web'],
  ['une web app de prise de notes', 'app-web'],
  ['un SaaS de facturation', 'app-web'],
  ['une appli web pour planifier les repas', 'app-web'],
  ['un espace membres pour notre association', 'app-web'],
  // Applications de bureau
  ['un logiciel pour gérer mon stock', 'app-desktop'],
  ['une application de bureau pour classer mes photos', 'app-desktop'],
  ['une application Windows pour la caisse du magasin', 'app-desktop'],
  ['un logiciel de comptabilité', 'app-desktop'],
  // Sites
  ['un site pour mon restaurant', 'website'],
  ['un site vitrine pour mon entreprise', 'website'],
  ['un portfolio pour mes dessins', 'website'],
  ['un blog de cuisine', 'website'],
  ['une boutique en ligne de bijoux', 'website'],
  ['un site pour présenter mes photos de voyage, avec une carte', 'website'],
  ['un site web pour notre mariage', 'website'],
  ['une landing page pour mon livre', 'website'],
  ['un site e-commerce pour vendre mes bougies', 'website'],
  ['un site internet pour mon cabinet', 'website'],
  ['un site pour mon podcast', 'website'],
  ['un site de documentation pour mon logiciel', 'website'],
  ['un wiki… non, un site pour mon club de foot', 'website'],
  // Musique
  ['un morceau de musique électro', 'music'],
  ['un album de rap', 'music'],
  ['une chanson pour l’anniversaire de ma sœur', 'music'],
  ['composer une musique pour mon jeu', 'music'],
  ['des beats lofi', 'music'],
  ['une instru avec ma guitare', 'music'],
  ['la bande originale de mon film', 'music'],
  ['enregistrer ma voix sur un morceau', 'music'],
  ['un EP de jazz', 'music'],
  ['mixer et masteriser mon single', 'music'],
  // Vidéo
  ['un clip pour ma musique', 'video'],
  ['un clip musical', 'video'],
  ['une vidéo YouTube sur la cuisine', 'video'],
  ['un court métrage', 'video'],
  ['monter les vidéos de nos vacances', 'video'],
  ['un tutoriel vidéo avec capture d’écran', 'video'],
  ['un documentaire sur les abeilles', 'video'],
  ['des vidéos TikTok', 'video'],
  ['une bande annonce pour mon jeu', 'video'],
  ['un vlog de voyage', 'video'],
  // 3D
  ['un objet 3D à exposer', 'model3d'],
  ['un modèle 3D pour l’impression 3D', 'model3d'],
  ['modéliser ma maison', 'model3d'],
  ['un personnage en modèle 3D pour un jeu', 'model3d'],
  ['sculpter une figurine pour l’imprimante 3D', 'model3d'],
  ['modéliser des meubles', 'model3d'],
  // Animation
  ['une animation pour mon site', 'animation'],
  ['un dessin animé pour enfants', 'animation'],
  ['un logo animé', 'animation'],
  ['des sprites pour mon jeu', 'animation'],
  ['du motion design', 'animation'],
  ['animer mon personnage', 'animation'],
  // Podcast
  ['un podcast hebdomadaire', 'podcast'],
  ['un podcast avec des invités à distance', 'podcast'],
  ['une émission de radio', 'podcast'],
  ['un podcast à deux sur le cinéma', 'podcast'],
  ['un podcast sur les jeux vidéo', 'podcast'],
  ['une émission d’interviews', 'podcast'],
  ['un balado pour parler de science', 'podcast'],
  ['un podcast seul au micro', 'podcast'],
  ['une émission entre amis sur le sport', 'podcast'],
];

const forge = createForge({ storage: new MemoryStorage() });
await forge.start();
const core = forge.core();

describe('Création rapide — comprendre une idée (B-1)', () => {
  it(`reconnaît le type de projet dans ${IDEAS.length} phrases de débutant`, () => {
    expect(IDEAS.length).toBeGreaterThanOrEqual(100);
    const wrong = IDEAS.filter(([text, type]) => guessType(text)?.type !== type).map(([text, type]) => `${text} → ${guessType(text)?.type ?? '?'} (attendu ${type})`);
    expect(wrong).toEqual([]);
  });

  it('ne propose que ce qui va jusqu’au bout, et le dit pour le reste (ADR-168)', () => {
    expect(READY_TYPES.map((t) => t.id)).toEqual(['game', 'website', 'model3d']);
    expect(FORGE_QUESTIONNAIRE.questions.find((q) => q.id === 'type')?.options?.map((o) => o.value)).toEqual(['game', 'website', 'model3d']);
    // Les onze types restent connus : les projets d'avant gardent leur nom et leur icône.
    expect(PROJECT_TYPES).toHaveLength(11);
    const ready = new Set<string>(READY_TYPES.map((t) => t.id));
    for (const [text, type] of IDEAS) {
      const u = understandIdea(text);
      if (ready.has(type)) {
        expect(u, text).toMatchObject({ typeFound: true, answers: { type } });
        expect(u.notYet, text).toBeUndefined();
      } else {
        // Reconnue, mais pas encore faisable : aucune réponse n'est remplie à la place de la personne.
        expect(u.notYet, text).toMatchObject({ question: 'type', value: type });
        expect(u, text).toMatchObject({ typeFound: false, answers: {}, findings: [] });
        expect(nextQuickQuestion(u.answers, [])).toBe('type');
      }
    }
  });

  it('dit ce que l’idée demande et que Forge ne sait pas encore faire', () => {
    const missing = (t: string) => understandIdea(t).missing;
    expect(missing('un jeu multijoueur en ligne entre amis')).toEqual(['le multijoueur en ligne']);
    expect(missing('un jeu en 3D sur Android et iPhone')).toEqual(['la version iPhone']);
    expect(missing('un site pour présenter mes photos de voyage, avec une carte')).toEqual(['la carte géographique dans la page']);
    expect(missing('un modèle 3D pour l’impression 3D')).toEqual(['l’impression 3D']);
    // Rien d'inventé : une phrase simple, ou un refus clair, ne donne aucun message.
    for (const t of ['un jeu de plateforme en 2D', 'un jeu pas multijoueur', 'un site pour mon restaurant', 'un objet 3D à exposer', 'un jeu de cartes', 'un soldat avec son casque dans un jeu', 'un site pour mon club, avec la carte du restaurant']) expect(missing(t), t).toEqual([]);
  });

  it('ne devine rien quand la phrase ne dit rien du type', () => {
    for (const text of ['', '   ', 'un truc sympa', 'quelque chose de beau', 'aide-moi']) {
      const u = understandIdea(text);
      expect(u.typeFound).toBe(false);
      expect(u.answers.type).toBeUndefined();
      expect(nextQuickQuestion(u.answers, [])).toBe('type');
    }
  });

  it('ignore les accents, les majuscules et la ponctuation', () => {
    expect(guessType('UNE APPLI POUR SUIVRE MES PLANTES !!!')?.type).toBe('app-mobile');
    expect(guessType('un jeu video')?.type).toBe('game');
    expect(guessType('un jeu vidéo')?.type).toBe('game');
  });

  it('déduit aussi les réponses utiles, et dit pourquoi', () => {
    const u = understandIdea('un site pour présenter mes photos de voyage, avec une carte');
    expect(u.answers).toMatchObject({ type: 'website', site_kind: 'portfolio' });
    expect(u.findings.map((f) => f.question)).toEqual(['type', 'site_kind']);
    expect(u.findings[0]).toMatchObject({ value: 'website', because: 'site' });

    expect(understandIdea('un jeu de plateforme en 2D').answers).toMatchObject({ game_dimension: '2d', game_genre: 'platformer' });
    expect(understandIdea('un jeu en 3D sur Android et Windows').answers).toMatchObject({ game_dimension: '3d', platforms: ['android', 'windows'] });
    expect(understandIdea('une boutique en ligne de bijoux').answers).toMatchObject({ type: 'website', site_kind: 'shop' });
  });

  it('comprend la négation (« sans », « pas »)', () => {
    expect(understandIdea('un jeu en 3D, pas sur Android').answers).toMatchObject({ game_dimension: '3d' });
    expect(understandIdea('un jeu en 3D, pas sur Android').answers.platforms).toBeUndefined();
    expect(understandIdea('un jeu sans multijoueur').missing).toEqual([]);
  });

  it('garde la phrase comme idée du projet, et seulement des réponses valides', () => {
    for (const [text] of IDEAS) {
      const u = understandIdea(text);
      if (!u.notYet) expect(u.answers.pitch).toBe(text);
      const session = new QuestionnaireSession(FORGE_QUESTIONNAIRE, u.answers);
      expect(session.getAnswers()).toEqual(u.answers);
      for (const f of u.findings) expect(u.answers[f.question]).toBeDefined();
    }
  });

  it('reste rapide (tout se passe sur l’appareil)', () => {
    const start = performance.now();
    for (const [text] of IDEAS) understandIdea(text);
    expect((performance.now() - start) / IDEAS.length).toBeLessThan(20);
  });
});

describe('Création rapide — trois questions au plus (B-2)', () => {
  it('ne pose jamais plus de 3 questions, ni une question déjà réglée', () => {
    const cases = [...IDEAS.map(([t]) => understandIdea(t).answers), {}, ...STARTERS.map((s) => s.answers)];
    for (const start of cases) {
      let answers = { ...start };
      const asked: string[] = [];
      for (let id = nextQuickQuestion(answers, asked); id; id = nextQuickQuestion(answers, asked)) {
        expect(answers[id]).toBeUndefined();
        expect(asked).not.toContain(id);
        asked.push(id);
        const value = id === 'type' ? 'game' : completeWithDefaults({ type: answers.type ?? 'game', ...answers }).answers[id] ?? [];
        answers = { ...answers, [id]: value };
      }
      expect(asked.length).toBeLessThanOrEqual(MAX_QUICK_QUESTIONS);
    }
  });

  it('pose d’abord le type quand il est inconnu', () => {
    expect(nextQuickQuestion({}, [])).toBe('type');
    expect(nextQuickQuestion({ type: 'game' }, ['type'])).toBe('game_genre');
  });

  it('chaque type de projet devient complet avec les valeurs par défaut', () => {
    for (const t of READY_TYPES) {
      const { answers, defaulted } = completeWithDefaults({ type: t.id });
      expect(new QuestionnaireSession(FORGE_QUESTIONNAIRE, answers).isComplete()).toBe(true);
      expect(defaulted).not.toContain('type');
      expect(answers.experience).toBe('beginner');
      expect(() => core.blueprint(answers)).not.toThrow();
    }
  });

  it('ne remplace jamais une réponse déjà donnée', () => {
    const { answers, defaulted } = completeWithDefaults({ type: 'game', game_dimension: '3d', budget: 'open' });
    expect(answers).toMatchObject({ game_dimension: '3d', budget: 'open' });
    expect(defaulted).not.toContain('game_dimension');
    expect(defaulted).not.toContain('budget');
  });

  it('refuse de compléter sans type de projet', () => {
    expect(() => completeWithDefaults({})).toThrow(/type/);
  });
});

describe('Création rapide — modèles (B-3)', () => {
  it('propose un modèle par type qui marche', () => {
    expect(STARTERS.map((s) => s.answers.type).sort()).toEqual(READY_TYPES.map((t) => t.id).sort());
    expect(new Set(STARTERS.map((s) => s.id)).size).toBe(STARTERS.length);
  });

  it.each(STARTERS.map((s) => [s.name, s] as const))('« %s » produit un projet valide sans aucune question', async (_name, s) => {
    expect(nextQuickQuestion(s.answers, [])).toBeNull();
    const { answers } = completeWithDefaults({ ...s.answers, pitch: s.pitch });
    const bp = core.blueprint(answers);
    expect(bp.projectType).toBe(s.answers.type);
    expect(bp.tools.length).toBeGreaterThan(0);
    const project = await core.projects.create(s.projectName, bp);
    expect(validateProject(project)).toBeNull();
  });
});

describe('Création rapide — nom proposé (B-5)', () => {
  it.each([
    ['une appli pour suivre mes plantes', 'Mes plantes'],
    ['un site pour mon restaurant', 'Mon restaurant'],
    ['une application de bureau pour gérer mon stock', 'Mon stock'],
    ['Un jeu de plateforme où l’on joue une luciole qui éclaire la forêt', 'Luciole'],
    ['un podcast sur le cinéma', 'Cinéma'],
    ['un site pour présenter mes photos de voyage, avec une carte', 'Mes photos de voyage'],
    ['un jeu avec un renard', 'Renard'],
    ['un jeu vidéo', 'Mon jeu'],
    ['un truc sympa', 'Mon projet'],
    ['', 'Mon projet'],
  ])('« %s » → « %s »', (idea, name) => {
    expect(understandIdea(idea).name).toBe(name);
  });

  it('reste court', () => {
    expect(suggestName('une appli pour suivre absolument toutes les plantes vertes de la maison et du jardin').length).toBeLessThanOrEqual(40);
  });
});
