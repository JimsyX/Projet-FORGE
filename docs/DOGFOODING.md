# Forge améliore Forge (dogfooding)

_Phase 12 · Statut : **12a terminée** (zones et garde du noyau) · Décisions D-1 à D-6 approuvées le 17/12/2026 · Voir aussi : [SECURITY](SECURITY.md), [DECISIONS](DECISIONS.md) (ADR-076 à ADR-080)_

> **En clair** : Forge peut maintenant savoir quelles parties de lui-même il a le droit d'améliorer. Ses outils de création (**Builder**) peuvent l'être, toujours avec ton accord. Son noyau (**Core**) ne peut jamais l'être depuis Forge : il n'évolue que par la voie de développement habituelle (toi et Claude Code). Entre les deux, **Forge Lab** est l'arbitre qui éprouve chaque amélioration avant de te la présenter ; comme un arbitre, il est protégé.

## 1. Les trois parties de Forge

| Partie | Rôle | Forge peut-il la modifier ? |
|---|---|---|
| **Forge Core** | Le moteur principal, la gestion des modules, les mécanismes de sécurité, le système de sauvegardes, le gestionnaire des versions | **Jamais** |
| **Forge Builder** | Créer des modules, modifier des fonctionnalités, générer du code, tester des améliorations (en les envoyant au Lab), préparer des mises à jour | Oui, par une proposition éprouvée par le Lab et approuvée par toi |
| **Forge Lab** | 1. créer une copie de travail · 2. appliquer l'amélioration · 3. exécuter les tests · 4. vérifier que l'existant fonctionne encore · 5. présenter les résultats · 6. attendre ton autorisation | **Non** : le moteur du Lab est protégé comme le Core (seul l'écran des résultats pourra être amélioré) |

## 2. La carte des zones : `forge.zones.json`

La carte est à la racine du dépôt ; elle fait elle-même partie du Core. Sa logique est dans `core/src/zones.ts` (sans aucune dépendance).

- **Tout est Core par défaut.** Seuls les chemins listés dans `builder` sont Builder. Un nouveau dossier, un fichier inconnu, Hope ou Boreal : Core.
- **`builder`** : `dossier/` (tout son contenu) ou un chemin exact. La casse compte : `Studio/code/` n'est pas `studio/code/`.
- **`protect`** : toujours Core, même dans un dossier Builder (`chemin exact`, `dossier/` ou `**/nom` à n'importe quelle profondeur). La comparaison **ignore la casse** : un fichier `security.md` ne peut pas remplacer `SECURITY.md` sur un disque qui ne distingue pas les majuscules (macOS, Windows).
- **Chemins mal formés** (absolu, `..`, `.`, segment vide, barre oblique inverse, caractère de contrôle, point ou espace final, dossier `.git`) : Core.
- **Renommage** : l'ancien et le nouveau chemin doivent être Builder.

**Classement actuel** (vérifié par `tests/zones/repo-zones.test.ts`) :

| Zone | Contenu |
|---|---|
| Builder | Écrans de l'interface (`views/`, `components/`, `editor/`, `App.tsx`, `main.tsx`, `router.ts`, `styles.css`), Code Studio, Visual Studio, agents IA, domaine Forge (questionnaire, catalogues, modèles de projets), `modules/` (futurs modules), documents d'architecture, de feuille de route, de technologies et de conventions |
| Core (protégé dans Builder) | Fenêtre d'approbation, affichage des différences, pages Contrôle, Hub IA, Synchronisation, Mises à jour et Améliorer Forge (l'humain s'y fie pour décider) ; identité et outils des agents (`roles.ts`, `toolbox.ts`) ; `forge-domain/src/index.ts` (il transmet la garde au noyau, qui sans elle laisserait tout passer) ; tous les `package.json`, `tsconfig.json`, configurations de Vite, Vitest et Playwright, `.npmrc` (dépendances et outils) |
| Core | Tout le reste : `core/`, `packages/contracts`, `control`, `evolution`, `lab` (Forge Lab), `blueprint`, `sync/`, `runtime/`, `intelligence/hub` et `providers`, le backend Rust, le branchement de la sécurité dans l'interface (`control.ts`, `desktop.ts`, `platform.ts`, `forge.ts`, `evolution.ts`, `intelligence.ts`, `sync*.ts`, `self*.ts`, `runtime/`), les tests transversaux (`tests/`), `.github/`, les scripts de signature, le lockfile, `forge.blueprint.json`, `SECURITY.md`, `DECISIONS.md`, Hope et Boreal |

## 3. Protection du noyau en trois couches

1. **Dans Forge** : le contrôle « Zones (noyau protégé) » d'Evolution (`zonesCheck`). Pour le projet « Forge » (étape 12b), un fichier Core ajouté, modifié ou supprimé est une **erreur bloquante**, que l'auteur soit un agent ou toi. Il n'existe pas de bouton « forcer » (D-2).
2. **Sur GitHub** : la **Garde du noyau** (`.github/workflows/core-guard.yml`). Une demande de fusion venant de Forge (branche `forge/…`, auteur listé dans `guard.forgeAuthors`, ou copie du dépôt) qui touche le Core est **refusée**. Les autres demandes passent, avec la liste des fichiers Core à relire.
   - Elle se lance quand la CI d'une demande de fusion démarre (`workflow_run`) : le fichier de la garde, la carte et la logique viennent **toujours de `main`**. Une demande ne peut donc pas affaiblir la garde qui la juge.
   - Son verdict est publié sur le dernier commit de la demande, sous le nom **« Garde du noyau »** (seule écriture qu'elle peut faire). Au moindre doute (API indisponible, carte invalide), elle publie un échec.
   - Elle ne lit que la **liste** des fichiers (API GitHub) : le code proposé n'est ni récupéré ni exécuté, aucune dépendance n'est installée, permissions en lecture seule.
   - Au moindre doute (carte invalide, API indisponible, liste de plus de 3 000 fichiers), elle **refuse**.
   - Les noms de fichiers ne sont jamais écrits dans le journal (un nom piégé pourrait y imiter une commande GitHub), seulement dans le résumé, échappés.
3. **Dans le code** (tests de `tests/zones`) :
   - le code **exécuté** du Core n'importe jamais Builder (ses tests peuvent lire Builder : l'arbitre inspecte le joueur, jamais l'inverse) ;
   - le code Builder ne contient aucun appel privilégié : décider d'une approbation, changer une règle, consommer une autorisation, parler au nom de l'humain, appeler directement le backend du système, exécuter du texte comme du code.

## 4. Limites connues (honnêtement)

- **Dans la page web, tout le code partage le même contexte.** Un code Builder malveillant et habilement déguisé pourrait contourner la recherche d'appels privilégiés, qui n'est qu'un filet. Les vraies garanties restent : la Garde du noyau, la relecture humaine sur GitHub, et sur ordinateur et Android, Control appliqué en Rust (Core).
- **Quand Forge pousse lui-même une branche (12d)** : une construction déclenchée par l'envoi d'une branche utilise le fichier de workflow **de cette branche**, avec les secrets du dépôt. Les clés de signature restent hors de portée **sans être déplacées** (N-2) : le jeton de Forge n'a pas le droit « Workflows » (GitHub refuse alors tout envoi qui modifie `.github/workflows/`), aucune construction qui utilise un secret ne se lance sur `forge/**` (vérifié par `tests/zones/workflows.test.ts`), et les branches `forge/lab/…` ne construisent que l'application séparée « Forge Lab », signée avec une clé temporaire. Un environnement GitHub réservé à `main` reste une protection en plus, possible plus tard.
- **Les résultats des tests du niveau 2 viennent du code proposé lui-même** : une modification de Builder malveillante pourrait tenter de fausser ses propres résultats. Ce sont des indices, pas des preuves ; les garanties restent la Garde du noyau, ta relecture et ta fusion.
- **Le Blueprint du dépôt** (`forge.blueprint.json`) reste Core : son numéro de version relève du gestionnaire des versions. Dans le projet « Forge », il est copié en **lecture seule** pour le contexte, et une proposition n'augmente jamais la version d'elle-même (12b). Décrire un ajout de Builder dans le Blueprint passera par Forge Lab (12c), qui le présentera avec la proposition.
- **Modules de Builder (12e)** : leur vérification (imports, réseau, stockage, `eval`…) se fait sur le texte du code. Elle attrape les erreurs et les tentatives visibles ; dans la page web, un module actif partage le contexte de la page. Les garanties restent la Garde du noyau, ta relecture, ta fusion, puis ton accord pour l'activer, pour ce contenu exact.
- **« Installée » (12e)** se lit sur l'ordinateur : l'application compare le commit à partir duquel elle a été construite avec le commit de ta fusion. L'APK Android n'est pas suivi depuis le téléphone (le niveau 2 y est absent) ; son commit est affiché dans « Coulisses ».
- **Stockage du navigateur** : Evolution garde l'arbre complet à chaque version. Sur ordinateur et Android (SQLite) c'est sans souci ; dans un navigateur, l'espace (`localStorage`, quelques Mo) limite le nombre de mises à jour conservées du code de Forge (environ 0,5 Mo chacune).

## 5. La boucle d'amélioration et les étapes

1. Ouvrir « Forge » dans Forge (le code de `main` à un commit précis) — **12b ✅**.
2. Modifier avec les outils de Builder ; le contrôle des zones s'applique — **12b ✅**.
3. Forge Lab, niveau 1 : copie de travail, contrôles instantanés, analyse d'impact, rapport, autorisation, proposition exportée en `.patch` que tu transmets à Claude Code — **12c ✅**.
4. Forge Lab, niveau 2 : branche `forge/lab/…`, suite complète sur GitHub (machines jetables et isolées : le code proposé ne s'exécute jamais chez toi), comparaison avec le commit de départ (un test qui passait et échoue bloque ; un test supprimé ou désactivé est signalé), APK « Forge Lab » installé à côté de Forge — **12d ✅** (voir §5 quater).
5. Builder complet : modules créés avec Forge dans `modules/`, agent Développeur, suivi jusqu'à la nouvelle version installée — **12e ✅** (voir §5 quinquies).

L'intégration finale reste la fusion sur GitHub, par toi : la Garde du noyau et les tests sont exigés.

## 5 bis. Étape 12b : Forge ouvre son propre code

Page **« Améliorer Forge »** (menu 🛠️). Ce qui se passe, dans l'ordre :

1. **Ton accord d'abord.** Le bouton « Télécharger depuis GitHub » demande l'autorisation **« Télécharger depuis Internet »** (nouvelle permission `net.download`, toujours demandée par défaut). Refusé : rien n'est contacté.
2. **Seulement le dépôt de Forge.**
   - Sur ordinateur et Android, la page n'a toujours pas accès à Internet (CSP inchangée) : c'est le backend Rust (Core) qui télécharge, et seulement trois formes d'adresses du dépôt public `JimsyX/Projet-FORGE` (le commit de `main`, l'arbre de ce commit, un fichier **à ce commit précis**). Ton accord ouvre une fenêtre de 10 minutes, refermée dès la fin de l'import ; l'autorisation est à usage unique et consommée par le backend lui-même.
   - Sur le web, la page lit uniquement ces mêmes adresses, sans cookies ni redirection.
3. **Vérifié fichier par fichier.** L'arbre complet du commit est lu (refusé s'il est tronqué), puis chaque fichier retenu est comparé à son **empreinte Git** (SHA-1 de l'objet). Une seule différence : tout l'import est refusé. Sont écartés, avec la raison affichée : liens symboliques, sous-modules, fichiers binaires, fichiers de plus de 512 Ko, chemins douteux.
4. **Seulement Forge Builder** est copié, plus deux fichiers Core pour le contexte, en lecture seule : `forge.blueprint.json` et `forge.zones.json`. Le reste du Core n'est même pas téléchargé.
5. **La carte des zones qui décide est celle de l'application installée**, intégrée à sa construction, jamais celle du code téléchargé : une copie modifiée ne peut pas élargir ce que Forge peut toucher.
6. **Le Core est verrouillé à trois endroits** :
   - le brouillon refuse d'écrire, créer, supprimer ou renommer un fichier Core (même par un chemin détourné comme `views/../self.ts`) ;
   - l'éditeur ouvre ces fichiers en lecture seule, avec l'étiquette « 🔒 Forge Core » ;
   - le contrôle « Zones » d'Evolution bloque toute proposition qui toucherait le Core.
7. **Rien ne s'exécute.** Le code téléchargé n'est jamais lancé ; l'onglet « Exécuter » n'existe pas dans ce projet. Les tests de Forge seront lancés par Forge Lab (12c), puis sur GitHub (12d).
8. **Mettre à jour** relit `main` (nouvel accord à chaque fois) : la version de référence avance, ton brouillon est conservé, un fichier changé des deux côtés t'est présenté comme un conflit.

Le projet « Forge » est rangé à part (`eco:forge:self`, identifiant `forge.self`) : il n'apparaît pas dans « Projets » et n'est pas synchronisé entre appareils.

## 5 ter. Étape 12c : Forge Lab, niveau 1

Dans « Améliorer Forge », après « Proposer », la proposition apparaît dans la carte **Forge Lab** 🧪.

1. **Éprouver dans Forge Lab** : les six étapes s'affichent, chacune ✅ réussie, ⚠️ à surveiller, ❌ bloquante ou ⏳ en attente.
   - *Copie de travail* : depuis le commit de Forge téléchargé. Une proposition préparée sur une version plus ancienne est bloquée : il faut la refaire sur la version actuelle.
   - *Application* : seulement des fichiers de Forge Builder, aux noms simples, en texte.
   - *Contrôles* : zones, secrets, syntaxe. **Les tests de Forge ne sont pas lancés sur ton appareil** : ils tourneront sur GitHub au niveau 2 (12d).
   - *Fonctionnalités existantes* : les parties de Forge touchées et les suites de tests à exécuter, d'après le Blueprint.
   - *Résultats*, puis *ton autorisation*.
2. **Autoriser et exporter le .patch** : la fenêtre de Forge Control « Approuver une amélioration de Forge » montre le commit de départ et la liste des fichiers. Cette permission est toujours demandée, et seul toi peux la demander. Refusé : aucun fichier n'est produit.
3. Le fichier `forge-lab-AAAA-MM-JJ-titre.patch` est enregistré. Il contient un en-tête lisible et une **empreinte** : la moindre modification après l'export est détectée.
4. **Tu me l'envoies dans la conversation.** Je le vérifie depuis `main` (`node .github/scripts/verify-lab-patch.ts fichier.patch` : en-tête, empreinte, seulement Forge Builder), je l'applique sur le commit annoncé, puis je l'envoie sur une branche `forge/lab/…` et j'ouvre une demande de fusion. La Garde du noyau la traite comme une demande de Forge. **Toi seul fusionnes, sans auto-merge.**
5. Après la fusion, « Mettre à jour depuis GitHub » ramène la nouvelle version ; « Abandonner » retire la proposition.

Le projet « Forge » n'a pas de bouton « Intégrer » : sa version de référence est `main` sur GitHub.

## 5 quater. Forge Lab, niveau 2 : envoyer sur GitHub (12d)

Dans l'application **pour ordinateur** (Linux, Windows). Sur Android et dans le navigateur, le niveau 1 (`.patch`) reste disponible : le jeton doit vivre dans le trousseau du système.

1. **Une fois : le jeton.** Sur GitHub : *Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token*.
   - *Repository access* : **Only select repositories** → `JimsyX/Projet-FORGE`.
   - *Permissions* : **Contents** (Read and write), **Pull requests** (Read and write). Rien d'autre, et surtout **pas « Workflows »**.
   - *Expiration* : 90 jours.
   Dans « Améliorer Forge », carte **GitHub (Forge Lab, niveau 2)** : colle-le, puis « Enregistrer le jeton ». Il part dans le trousseau du système ; l'interface ne peut jamais le relire. Forge vérifie qu'il permet d'écrire dans le dépôt.
2. **Autoriser** l'amélioration (niveau 1), puis **« Envoyer sur GitHub »**. La fenêtre de Forge Control « Envoyer une amélioration sur GitHub » montre la branche, le commit de départ, les fichiers et l'**empreinte** de l'envoi. Cette permission est toujours demandée, et seul toi peux la donner. Le backend recalcule l'empreinte : il refuse d'envoyer autre chose que ce que tu as vu.
3. Le backend crée seulement : les fichiers, un commit sur le commit de départ, la branche `forge/lab/<titre>-<empreinte>` (jamais une branche existante, jamais `main`), puis la demande de fusion vers `main`. Tout est journalisé, sans le jeton.
4. Sur GitHub, la construction **Forge Lab** (`forge-lab.yml`, aucun secret, lecture seule) lance les tests unitaires et les parcours complets **sur l'amélioration et sur son commit de départ**, puis les compare avec le script de `main` : un test qui passait et échoue, ou un nouveau test en échec, **bloque** ; un test supprimé ou désactivé est **signalé**. Elle construit aussi l'**APK « Forge Lab »** (`app.ecosysteme.forge.lab`) : une application séparée, avec ses propres données, signée avec une clé temporaire, à télécharger dans « Artifacts ».
5. Dans Forge, le **suivi** (bouton « Actualiser ») montre : Garde du noyau, tests et parcours, comparaison, APK, puis **ta décision**. Toi seul fusionnes, sur GitHub, sans fusion automatique.

## 5 quinquies. Builder complet (12e)

**Modules créés avec Forge.** Chaque module vit dans `modules/<nom>/` :

| Fichier | Rôle |
|---|---|
| `module.json` | La fiche (manifeste v2) : identifiant `builder.<nom>`, application `forge`, **aucune permission**, dépendances seulement vers d'autres modules de Builder, notice et tests déclarés |
| `index.ts` | Le module : `export default { setup(ctx) { … } }`. Il n'importe que ses propres fichiers et les types de `modules/contract.ts` |
| `README.md` | La notice |
| `<nom>.test.ts` | Au moins un test (lancé par `pnpm test` et par Forge Lab) |

- Dans « Améliorer Forge », l'assistant **« Nouveau module »** prépare ces quatre fichiers dans le brouillon. Le contrôle **« Modules de Builder »** les vérifie à chaque proposition, puis Forge Lab les éprouve.
- Après ta fusion et la nouvelle version, le module apparaît dans **Coulisses › Modules créés avec Forge**, **désactivé**. « Activer » demande ton accord, **« Activer un module créé avec Forge »** (toujours demandée, humaine seulement). Cet accord vaut pour la version et l'**empreinte exacte** du code : si le module change, il s'arrête et redemande.
- Un module actif reçoit un **contexte restreint** : son propre stockage, des messages à son nom (`builder.<nom>:…`), les modules de Builder dont il dépend. Il n'a ni réseau, ni fichiers, ni autres modules de Forge, ni Forge Control, ni secrets. Son code n'est chargé qu'à l'activation. « Désactiver » ne demande rien.
- Le contrat (`modules/contract.ts`) et le chargeur (`apps/forge-web/src/builder-modules.ts`) sont **Core** : ajouter un module ne les touche jamais.

**L'agent Développeur.** Il est dans l'onglet *Agents* de chaque projet, et dans « Améliorer Forge » pour Forge lui-même.
1. Tu lui montres des fichiers et tu décris la modification.
2. Il demande à l'IA, locale d'abord, selon les règles de confidentialité du projet.
3. Sa proposition est vérifiée : seulement des fichiers montrés ou nouveaux, jamais un fichier de dépendances ou de configuration, jamais Forge Core, rien de vidé, aucun secret, JSON lisible.
4. Tu relis les différences, puis **« Mettre dans le brouillon »**.
5. Ensuite viennent le Code Studio, « Proposer », et Forge Lab comme d'habitude.

Il n'intègre jamais, n'exécute rien et ne peut plus demander d'installer une dépendance.

**Suivi jusqu'à la nouvelle version.** Le suivi d'une amélioration envoyée (niveau 2) continue après ta fusion :
1. **Nouvelle version construite** : l'APK Android est construit sur le commit de fusion.
2. **Installée** : cette application contient le commit de fusion. Chaque construction embarque le commit d'où elle vient, affiché dans « Coulisses ».

C'est le tour complet : modifier, éprouver, fusionner, construire, installer.

## 6. Version

L'application est en **0.0.1** (D-3). Les mises à jour Android ne dépendent pas de ce numéro (numéro de construction + 1000, toujours croissant). Le numéro de version est Core : une proposition de Forge ne peut pas le changer.

## 7. Activer la protection de `main` (D-4)

À faire **après la fusion** de la phase 12a : la Garde du noyau n'apparaît dans la liste des vérifications qu'après avoir tourné une première fois sur une demande de fusion.

1. Sur GitHub : **Settings → Rules → Rulesets → New ruleset → New branch ruleset**.
2. Nom : `Protection de main` · Enforcement status : **Active** · Target branches : **Add target → Include default branch**.
3. Cocher :
   - **Restrict deletions** et **Block force pushes** ;
   - **Require a pull request before merging** (nombre d'approbations : **0**, tu travailles seul) ;
   - **Require status checks to pass** → **Add checks** : `Garde du noyau` et `Web · types, tests, build, parcours complets`.
4. **Create**.

Les vérifications « Desktop » peuvent être ajoutées aussi (plus longues) ; « APK Android » non, car elle ne tourne pas quand seule la documentation change.

### Premier démarrage de la garde (18/12/2026)

À ses deux premières exécutions (demande n°4), GitHub a refusé de **démarrer** la garde (« startup_failure », aucune tâche lancée, aucun message affiché). Ce n'était pas un refus de la demande. Diagnostic :

- Le même contenu, déclenché par un envoi de branche, démarre normalement : le contenu des étapes n'est pas en cause.
- Les réglages Actions du dépôt sont corrects (toutes les actions permises, SHA complet non exigé, jeton en lecture seule).
- Correction appliquée : plus de réglage d'annulation des doublons (`concurrency`), aucune permission par défaut, la lecture accordée seulement à la tâche.
- Un **témoin temporaire** (`guard-ping.yml`, même déclencheur, aucune permission, n'exécute rien) dit à la demande de fusion suivante si GitHub démarre ce déclencheur dans ce dépôt. Les deux démarrent : réparé, le témoin est retiré. Seul le témoin démarre : le contenu de la garde est encore en cause. Aucun ne démarre : la garde sera relancée après la CI (`workflow_run`, toujours prise sur `main`).

Résultat (demande n°6) : ni la garde ni le témoin n'ont démarré. GitHub refuse donc le déclencheur `pull_request_target` lui-même dans ce dépôt.

**Plan B (approuvé le 18/12/2026, ADR-089)** : la garde se lance quand la CI d'une demande démarre (`workflow_run`). GitHub prend alors toujours le fichier de la garde sur `main`. Elle récupère depuis `main` la carte, la logique et le script, retrouve la demande par son dernier commit, lit la liste des fichiers modifiés et publie son verdict sur ce commit (statut « Garde du noyau » : en cours, puis réussite ou échec). Si un nouvel envoi a remplacé le commit, la garde ne juge rien : la CI du nouvel envoi la relancera.

Résultat (fusion de la demande n°7) : GitHub démarre bien ce déclencheur. Le témoin a été retiré.

En attendant une première réussite sur une demande de fusion, la garde n'est **pas** exigée par « Protection de main ». Quand « Garde du noyau » aura réussi sur une demande :

1. **Settings → Rules → Rulesets → Protection de main**.
2. **Require status checks to pass** → **Add checks** → taper `Garde du noyau` et choisir la proposition (source : GitHub Actions).
3. **Save changes**.

Si le plan B ne démarre pas non plus, la garde sera ajoutée dans la CI normale : moins sûre, car une demande pourrait alors modifier la garde qui la juge (la relecture humaine reste la protection).
