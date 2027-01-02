# Forge améliore Forge (dogfooding)

_Phase 12 · Statut : **terminée**, Core ouvert le 01/01/2027 (ADR-183) · Décisions D-1 à D-6 approuvées le 17/12/2026 · Voir aussi : [SECURITY](SECURITY.md), [DECISIONS](DECISIONS.md) (ADR-076 à ADR-080)_

> **En clair** : Forge peut améliorer presque tout ce qui le compose, toujours avec ton accord et si tous les tests passent. Seul **le coffre** lui reste fermé : les permissions, les clés, les mises à jour, la confidentialité, l'isolation, et la garde elle-même. Le coffre n'évolue que par la voie de développement habituelle (toi et Claude Code), dans une demande à part, relue. **Forge Lab** éprouve chaque amélioration avant de te la présenter ; comme un arbitre, il est dans le coffre.

## 1. Les trois zones de Forge

| Zone | Contenu | Forge peut-il la modifier ? |
|---|---|---|
| **Forge Builder** | Écrans, outils de création, Code Studio, modules | Oui, par une proposition éprouvée par le Lab et approuvée par toi |
| **Core ouvert** (ADR-183) | Ce qui fait fonctionner Forge sans décider de sa sécurité : sites, jeux web, conversation avec l'IA et choix des modèles, parcours d'essai… | Oui, de la même façon, **dans l'application installée** ; chaque fichier est signalé pour relecture, et aucun test du Core ne peut disparaître |
| **Le coffre** | Permissions, clés, mises à jour, confidentialité, isolation, synchronisation, dépendances, backend Rust, publication, GitHub, Forge Lab et la garde | **Jamais** |

## 2. La carte des zones : `forge.zones.json`

La carte est à la racine du dépôt ; elle est elle-même au coffre. Sa logique est dans `core/src/zones.ts` (sans aucune dépendance).

- **Tout est au coffre par défaut.** Seuls les chemins listés dans `builder` et `core` sont ouverts. Un nouveau dossier, un fichier inconnu, Hope : au coffre.
- **`builder`** et **`core`** : `dossier/` (tout son contenu) ou un chemin exact. La casse compte : `Studio/code/` n'est pas `studio/code/`.
- **`protect`** : toujours au coffre, même dans un dossier ouvert (`chemin exact`, `dossier/` ou `**/nom` à n'importe quelle profondeur). La comparaison **ignore la casse** : un fichier `security.md` ne peut pas remplacer `SECURITY.md` sur un disque qui ne distingue pas les majuscules (macOS, Windows).
- **Chemins mal formés** (absolu, `..`, `.`, segment vide, barre oblique inverse, caractère de contrôle, point ou espace final, dossier `.git`) : au coffre.
- **Renommage** : l'ancien et le nouveau chemin doivent être ouverts.

**Classement actuel** (vérifié par `tests/zones/repo-zones.test.ts`) :

| Zone | Contenu |
|---|---|
| Builder | Écrans de l'interface (`views/`, `components/`, `editor/`, `App.tsx`, `main.tsx`, `router.ts`, `styles.css`), Code Studio, Visual Studio, agents IA, domaine Forge (questionnaire, catalogues, modèles de projets), `modules/`, documents d'architecture, de feuille de route, de technologies et de conventions |
| Core ouvert | `packages/site`, `web-app` (sauf la boîte isolée), `characters-contract` ; `intelligence/chat`, et dans le Hub le catalogue, les modèles et les niveaux ; dans `core/src` : questionnaire, résolution, règles, parties gardées, cache, file d'attente ; `chat.ts`, `suggest.ts`, `recovery.ts` ; la ludothèque BoréalFX ; `tests/e2e/` (sauf les parcours qui prouvent la sécurité) ; `README.md` |
| Coffre, même dans un dossier ouvert | Fenêtre d'approbation, affichage des différences, pages Contrôle, Hub IA, Synchronisation, Mises à jour, Améliorer Forge (l'humain s'y fie pour décider) ; écrans qui installent une mise à jour de Forge ou d'un jeu ; identité et outils des agents ; la boîte isolée des jeux web ; tous les `package.json`, `tsconfig.json`, configurations de Vite, Vitest et Playwright, `.npmrc` (dépendances et outils) |
| Coffre | Tout le reste : permissions, versions, secrets et zones dans `core/`, `packages/contracts`, `control`, `evolution`, `lab`, `blueprint`, `sync/`, `runtime/`, la confidentialité et les fournisseurs d'IA, le backend Rust, `packages/desktop-app` et la publication (ils fabriquent des programmes donnés à d'autres personnes), le branchement de la sécurité dans l'interface, `tests/zones`, `.github/`, les scripts de signature, le lockfile, `forge.blueprint.json`, `SECURITY.md`, `DECISIONS.md`, Hope |

## 3. La protection en trois couches

1. **Dans Forge** : deux contrôles d'Evolution, bloquants, que l'auteur soit un agent ou toi, sans bouton « forcer » (D-2).
   - « Zones (coffre fermé) » (`zonesCheck`) refuse un fichier du coffre ajouté, modifié ou supprimé. Un fichier du Core ouvert est signalé.
   - « Tests du Core gardés » (`coreTestsCheck`) refuse un test du Core supprimé ou désactivé (`skip`, `only`, `todo`, mis en commentaire…).
2. **Sur GitHub** : la **Garde du noyau** (`.github/workflows/core-guard.yml`). Une demande de fusion venant de Forge (branche `forge/…` ou auteur listé dans `guard.forgeAuthors`) qui touche le coffre, ou qui retire ou désactive un test du Core, est **refusée**. Une **copie du dépôt** faite par quelqu'un d'autre n'a droit qu'à Builder. Les autres demandes passent, avec la liste des fichiers à relire.
   - Elle se lance quand la CI d'une demande de fusion démarre (`workflow_run`) : le fichier de la garde, la carte et la logique viennent **toujours de `main`**. Une demande ne peut donc pas affaiblir la garde qui la juge.
   - Son verdict est publié sur le dernier commit de la demande, sous le nom **« Garde du noyau »** (seule écriture qu'elle peut faire). Au moindre doute (API indisponible, carte invalide, liste de plus de 3 000 fichiers), elle **refuse**.
   - Elle ne lit que la **liste** des fichiers et de leurs différences (API GitHub) : le code proposé n'est ni récupéré ni exécuté, aucune dépendance n'est installée, permissions en lecture seule.
   - Les noms de fichiers ne sont jamais écrits dans le journal (un nom piégé pourrait y imiter une commande GitHub), seulement dans le résumé, échappés.
   - Elle est lancée pour de vrai, contre un faux GitHub, par `tests/zones/garde.test.ts` : sans cela, une erreur n'apparaîtrait qu'après la fusion.
3. **Dans le code** (tests de `tests/zones`) :
   - le code **exécuté** du coffre et du Core n'importe jamais Builder ;
   - ce qui décide, chiffre ou isole ne dépend d'**aucune** pièce ouverte, à travers tous les paquets : sinon, on pourrait le changer sans y toucher ;
   - ni Builder ni le Core ouvert ne contiennent d'appel privilégié : décider d'une approbation, changer une règle, consommer une autorisation, parler au nom de l'humain, appeler directement le backend du système, exécuter du texte comme du code.

## 4. Limites connues (honnêtement)

- **Dans la page web, tout le code partage le même contexte.** Un code ouvert, malveillant et habilement déguisé pourrait contourner la recherche d'appels privilégiés, qui n'est qu'un filet. Les vraies garanties restent : la Garde du noyau, la relecture humaine sur GitHub, et sur ordinateur et Android, Control appliqué en Rust (au coffre).
- **« Aucun test retiré » n'est pas « aucun test affaibli ».** La garde compte les tests et repère ceux qu'on désactive ; elle ne comprend pas ce qu'ils vérifient. Un test vidé de son sens, ou un fichier du Core cassé d'une façon qu'aucun test ne regarde, ne se voit qu'à la relecture. C'est pourquoi chaque fichier du Core ouvert t'est signalé avant la fusion.
- **Quand Forge pousse lui-même une branche (12d)** : une construction déclenchée par l'envoi d'une branche utilise le fichier de workflow **de cette branche**, avec les secrets du dépôt. Les clés de signature restent hors de portée **sans être déplacées** (N-2) : le jeton de Forge n'a pas le droit « Workflows » (GitHub refuse alors tout envoi qui modifie `.github/workflows/`), aucune construction qui utilise un secret ne se lance sur `forge/**` (vérifié par `tests/zones/workflows.test.ts`), et les branches `forge/lab/…` ne construisent que l'application séparée « Forge Lab », signée avec une clé temporaire. Un environnement GitHub réservé à `main` reste une protection en plus, possible plus tard.
- **Les résultats des tests du niveau 2 viennent du code proposé lui-même** : une modification malveillante pourrait tenter de fausser ses propres résultats. Ce sont des indices, pas des preuves ; les garanties restent la Garde du noyau, ta relecture et ta fusion.
- **Le Blueprint du dépôt** (`forge.blueprint.json`) reste au coffre : son numéro de version relève du gestionnaire des versions. Dans le projet « Forge », il est copié en **lecture seule** pour le contexte, et une proposition n'augmente jamais la version d'elle-même (12b). Décrire un ajout de Builder dans le Blueprint passera par Forge Lab (12c), qui le présentera avec la proposition.
- **Modules de Builder (12e)** : leur vérification (imports, réseau, stockage, `eval`…) se fait sur le texte du code. Elle attrape les erreurs et les tentatives visibles ; dans la page web, un module actif partage le contexte de la page. Les garanties restent la Garde du noyau, ta relecture, ta fusion, puis ton accord pour l'activer, pour ce contenu exact.
- **« Installée » (12e)** se lit sur l'ordinateur : l'application compare le commit à partir duquel elle a été construite avec le commit de ta fusion. L'APK Android n'est pas suivi depuis le téléphone (le niveau 2 y est absent) ; son commit est affiché dans « Coulisses ».
- **Stockage du navigateur** : Evolution garde l'arbre complet à chaque version. Sur ordinateur et Android (SQLite) c'est sans souci ; dans un navigateur, l'espace (`localStorage`, quelques Mo) limite le nombre de mises à jour conservées du code de Forge (environ 5 Mo). Forge Builder le remplit déjà presque : c'est pourquoi le Core ouvert n'est copié que dans l'application installée.

## 5. La boucle d'amélioration et les étapes

1. Ouvrir « Forge » dans Forge (le code de `main` à un commit précis) — **12b ✅**.
2. Modifier avec les outils de Builder ; le contrôle des zones s'applique — **12b ✅**.
3. Forge Lab, niveau 1 : copie de travail, contrôles instantanés, analyse d'impact, rapport, autorisation, proposition exportée en `.patch` que tu transmets à Claude Code — **12c ✅**.
4. Forge Lab, niveau 2 : branche `forge/lab/…`, suite complète sur GitHub (machines jetables et isolées : le code proposé ne s'exécute jamais chez toi), comparaison avec le commit de départ (un test qui passait et échoue bloque ; un test supprimé ou désactivé est signalé, et bloque s'il protège le Core), APK « Forge Lab » installé à côté de Forge — **12d ✅** (voir §5 quater).
5. Builder complet : modules créés avec Forge dans `modules/`, agent Développeur, suivi jusqu'à la nouvelle version installée — **12e ✅** (voir §5 quinquies).

L'intégration finale reste la fusion sur GitHub, par toi : la Garde du noyau et les tests sont exigés.

## 5 bis. Étape 12b : Forge ouvre son propre code

Page **« Améliorer Forge »** (menu 🛠️). Ce qui se passe, dans l'ordre :

1. **Ton accord d'abord.** Le bouton « Télécharger depuis GitHub » demande l'autorisation **« Télécharger depuis Internet »** (nouvelle permission `net.download`, toujours demandée par défaut). Refusé : rien n'est contacté.
2. **Seulement le dépôt de Forge.**
   - Sur ordinateur et Android, la page n'a toujours pas accès à Internet (CSP inchangée) : c'est le backend Rust (au coffre) qui télécharge, et seulement trois formes d'adresses du dépôt public `JimsyX/Projet-FORGE` (le commit de `main`, l'arbre de ce commit, un fichier **à ce commit précis**). Ton accord ouvre une fenêtre de 10 minutes, refermée dès la fin de l'import ; l'autorisation est à usage unique et consommée par le backend lui-même.
   - Sur le web, la page lit uniquement ces mêmes adresses, sans cookies ni redirection.
3. **Vérifié fichier par fichier.** L'arbre complet du commit est lu (refusé s'il est tronqué), puis chaque fichier retenu est comparé à son **empreinte Git** (SHA-1 de l'objet). Une seule différence : tout l'import est refusé. Sont écartés, avec la raison affichée : liens symboliques, sous-modules, fichiers binaires, fichiers de plus de 512 Ko, chemins douteux.
4. **Forge Builder** est copié, et le **Core ouvert** dans l'application installée (Ubuntu, Windows, Android), plus deux fichiers du coffre pour le contexte, en lecture seule : `forge.blueprint.json` et `forge.zones.json`. Le reste du coffre n'est même pas téléchargé.
5. **La carte des zones qui décide est celle de l'application installée**, intégrée à sa construction, jamais celle du code téléchargé : une copie modifiée ne peut pas élargir ce que Forge peut toucher.
6. **Le coffre est verrouillé à trois endroits** :
   - le brouillon refuse d'écrire, créer, supprimer ou renommer un fichier du coffre (même par un chemin détourné comme `views/../self.ts`) ;
   - l'éditeur ouvre ces fichiers en lecture seule, avec l'étiquette « 🔒 Coffre » ;
   - le contrôle « Zones » d'Evolution bloque toute proposition qui toucherait le coffre.
7. **Rien ne s'exécute.** Le code téléchargé n'est jamais lancé ; l'onglet « Exécuter » n'existe pas dans ce projet. Les tests de Forge seront lancés par Forge Lab (12c), puis sur GitHub (12d).
8. **Mettre à jour** relit `main` (nouvel accord à chaque fois) : la version de référence avance, ton brouillon est conservé, un fichier changé des deux côtés t'est présenté comme un conflit.

Le projet « Forge » est rangé à part (`eco:forge:self`, identifiant `forge.self`) : il n'apparaît pas dans « Projets » et n'est pas synchronisé entre appareils.

## 5 ter. Étape 12c : Forge Lab, niveau 1

Dans « Améliorer Forge », après « Proposer », la proposition apparaît dans la carte **Forge Lab** 🧪.

1. **Éprouver dans Forge Lab** : les six étapes s'affichent, chacune ✅ réussie, ⚠️ à surveiller, ❌ bloquante ou ⏳ en attente.
   - *Copie de travail* : depuis le commit de Forge téléchargé. Une proposition préparée sur une version plus ancienne est bloquée : il faut la refaire sur la version actuelle.
   - *Application* : aucun fichier du coffre ; des noms simples, du texte. Un fichier du Core ouvert met l'étape en ⚠️.
   - *Contrôles* : zones, secrets, syntaxe. **Les tests de Forge ne sont pas lancés sur ton appareil** : ils tourneront sur GitHub au niveau 2 (12d).
   - *Fonctionnalités existantes* : les parties de Forge touchées et les suites de tests à exécuter, d'après le Blueprint.
   - *Résultats*, puis *ton autorisation*.
2. **Autoriser et exporter le .patch** : la fenêtre de Forge Control « Approuver une amélioration de Forge » montre le commit de départ et la liste des fichiers. Cette permission est toujours demandée, et seul toi peux la demander. Refusé : aucun fichier n'est produit.
3. Le fichier `forge-lab-AAAA-MM-JJ-titre.patch` est enregistré. Il contient un en-tête lisible et une **empreinte** : la moindre modification après l'export est détectée.
4. **Tu me l'envoies dans la conversation.** Je le vérifie depuis `main` (`node .github/scripts/verify-lab-patch.ts fichier.patch` : en-tête, empreinte, aucun fichier du coffre), je l'applique sur le commit annoncé, puis je l'envoie sur une branche `forge/lab/…` et j'ouvre une demande de fusion. La Garde du noyau la traite comme une demande de Forge. **Toi seul fusionnes, sans auto-merge.**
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
4. Sur GitHub, la construction **Forge Lab** (`forge-lab.yml`, aucun secret, lecture seule) lance les tests unitaires et les parcours complets **sur l'amélioration et sur son commit de départ**, puis les compare avec le script de `main` : un test qui passait et échoue, ou un nouveau test en échec, **bloque** ; un test supprimé ou désactivé est **signalé**, et **bloque** s'il protège le Core. Elle construit aussi l'**APK « Forge Lab »** (`app.ecosysteme.forge.lab`) : une application séparée, avec ses propres données, signée avec une clé temporaire, à télécharger dans « Artifacts ».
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
- Le contrat (`modules/contract.ts`) et le chargeur (`apps/forge-web/src/builder-modules.ts`) sont **au coffre** : ajouter un module ne les touche jamais.

**L'agent Développeur.** Il est dans l'onglet *Agents* de chaque projet, et dans « Améliorer Forge » pour Forge lui-même.
1. Tu lui montres des fichiers et tu décris la modification.
2. Il demande à l'IA, locale d'abord, selon les règles de confidentialité du projet.
3. Sa proposition est vérifiée : seulement des fichiers montrés ou nouveaux, jamais un fichier de dépendances ou de configuration, jamais le coffre, rien de vidé, aucun secret, JSON lisible.
4. Tu relis les différences, puis **« Mettre dans le brouillon »**.
5. Ensuite viennent le Code Studio, « Proposer », et Forge Lab comme d'habitude.

Il n'intègre jamais, n'exécute rien et ne peut plus demander d'installer une dépendance.

**Suivi jusqu'à la nouvelle version.** Le suivi d'une amélioration envoyée (niveau 2) continue après ta fusion :
1. **Nouvelle version construite** : l'APK Android est construit sur le commit de fusion.
2. **Installée** : cette application contient le commit de fusion. Chaque construction embarque le commit d'où elle vient, affiché dans « Coulisses ».

C'est le tour complet : modifier, éprouver, fusionner, construire, installer.

## 6. Version

L'application est en **0.0.1** (D-3). Les mises à jour Android ne dépendent pas de ce numéro (numéro de construction + 1000, toujours croissant). Le numéro de version est au coffre : une proposition de Forge ne peut pas le changer.

## 7. Activer la protection de `main` (D-4)

À faire **après la fusion** de la phase 12a : la Garde du noyau n'apparaît dans la liste des vérifications qu'après avoir tourné une première fois sur une demande de fusion.

1. Sur GitHub : **Settings → Rules → Rulesets → New ruleset → New branch ruleset**.
2. Nom : `Protection de main` · Enforcement status : **Active** · Target branches : **Add target → Include default branch**.
3. Cocher :
   - **Restrict deletions** et **Block force pushes** ;
   - **Require a pull request before merging** (nombre d'approbations : **0**, tu travailles seul) ;
   - **Require status checks to pass** → **Add checks** : `Garde du noyau` et `Web · types, tests, build, parcours complets`.
4. **Create**.

**Depuis que le Core est ouvert (ADR-183)**, ajoute aussi `Moteur · Rust (format, analyse, tests de rendu)`, `Desktop · ubuntu-22.04` et `Desktop · windows-latest` : sans cela, GitHub laisserait fusionner une demande qui les fait échouer. Ces vérifications tournent déjà à chaque demande et restent gratuites tant que le dépôt est public ; « APK Android » non, car elle ne tourne pas quand seule la documentation change.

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
