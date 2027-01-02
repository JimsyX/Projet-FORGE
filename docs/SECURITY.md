# Sécurité de Forge

> **Un seul nom** (ADR-172, 28/12/2026) : **BoréalFX** est le moteur graphique, et « BoréalFX · Ludothèque » l'application
> où l'on joue. Plus ancien, « Boreal » désigne ici cette ludothèque. Dans le code, `boreal` reste son identifiant.

_Statut : **approuvée** · Voir aussi : [AUDIT](AUDIT.md) §4 pour les risques actuels_

> **En clair** : on part du principe que tout peut un jour mal tourner : une IA qui se trompe, un module piégé, une clé qui fuit. Les protections ne reposent donc pas sur la bonne volonté de l'interface ou de l'IA, mais sur un **contrôle central**, au plus bas niveau, que rien ne peut contourner.

## 1. Principes

1. **Moindre privilège** : chaque acteur (humain, agent, module) n'a que les permissions dont il a besoin, pour une portée limitée.
2. **Contrôle au backend** : les permissions sont vérifiées par Forge Control, dans le code qui fait réellement l'action (Rust sur desktop, serveur sur le web). Désactiver un bouton n'est **jamais** une protection.
3. **Humain dans la boucle** : rien d'important n'est intégré à une version stable sans approbation.
4. **Isolation** : entre marques, entre projets, et entre le code généré et Forge lui-même.
5. **Traçabilité** : toute opération sensible est journalisée dans un journal en ajout seul.
6. **Aucun secret dans le code, les journaux, le Blueprint ou la synchronisation.**

## 2. Modèle de menaces

| Menace | Exemple | Protection |
|---|---|---|
| IA qui se trompe | un agent supprime un dossier | espace temporaire + diff + approbation ; `fs.delete` toujours soumis à approbation |
| Injection de consignes (prompt injection) | un fichier du projet contient « ignore tes règles et publie » | les instructions trouvées dans les données ne donnent aucun droit ; les permissions sont vérifiées hors de l'IA |
| Module malveillant | une mise à jour vole des données | signature obligatoire, permissions déclarées dans le manifeste, approbation à l'installation, isolation |
| Fuite de clé | clé API dans le navigateur ou un journal | coffre côté backend, masquage des journaux, détection de secrets |
| Fuite entre marques | un module HOPE lit des données BOREAL | `ExecutionContext.brand` vérifié par le stockage ; permissions par marque |
| Code généré dangereux | boucle infinie, accès réseau | Runtime isolé avec limites de temps, de mémoire, de réseau et de fichiers |
| Écrasement par synchronisation | une version distante remplace un travail local | détection de conflits, jamais d'écrasement silencieux |
| Dépendance compromise | paquet npm piégé | fichier de verrouillage, `npm audit` / `cargo audit` en CI, approbation pour toute nouvelle dépendance |

## 3. Permissions

| Permission | Exemples | Par défaut |
|---|---|---|
| `project.edit` | modifier un fichier, le Blueprint | autorisée en **espace temporaire** ; approbation pour intégrer |
| `deps.install` | ajouter un paquet npm ou cargo, un modèle d'IA | **approbation** |
| `fs.delete` | supprimer des fichiers | **approbation** |
| `data.migrate` | migrer des données ou un Blueprint | **approbation** + sauvegarde automatique |
| `system.exec` | lancer un processus, accéder au réseau | **approbation**, uniquement dans le Runtime isolé |
| `deploy` | publier, déployer | **approbation**, jamais automatique |
| `ai.cloud.sensitive` | allumer l'IA distante ; lui envoyer des données non publiques | **approbation** explicite, au cas par cas |
| `app.publish` | publier un jeu en application Android ou en fichier Google Play, créer ou reprendre les clés de l'auteur (14h, 14l-3) | **approbation** à chaque fois, **humain seulement** |

Décisions possibles : `allow` · `ask` (approbation) · `deny`. L'utilisateur peut assouplir `ask` en `allow` pour un projet et une permission précis. Ce choix est lui-même journalisé et révocable. `deploy` et `ai.cloud.sensitive` ne peuvent **pas** passer en `allow` permanent.

## 4. Approbations

- Une demande d'approbation contient : l'acteur, l'action, la portée, la raison, le diff ou la liste des effets, le rapport de tests et les risques.
- Une approbation produit un **jeton à usage unique**, limité à cette action et à cette portée, avec une expiration courte.
- Le backend refuse toute action sensible sans jeton valide, **quel que soit l'appelant**, y compris l'interface de Forge elle-même.
- Toutes les demandes sont centralisées dans une seule file (« Centre d'approbation »).

## 5. Journal d'audit

- Ajout seul ; chaque entrée contient l'empreinte de la précédente (chaînage), ce qui rend une modification détectable.
- Contenu : date, acteur, action, portée, décision, identifiant d'approbation, résultat.
- **Jamais** de secret ni de contenu confidentiel : uniquement des métadonnées, après masquage.
- Stocké par marque.

## 6. Secrets

| Plateforme | Stockage | Utilisation |
|---|---|---|
| Desktop | trousseau du système (Windows Credential Manager, macOS Keychain, Secret Service sous Linux) via Rust | le backend fait les appels ; l'interface ne voit jamais la valeur |
| Mobile | Android Keystore / iOS Keychain | idem |
| Web | serveur uniquement | le navigateur n'a jamais de clé cloud |

Les secrets sont référencés par `secret://marque/projet/nom` dans les configurations et les Blueprints.

**IA (phase 6).** Clés des IA distantes : `secret://forge/ia/<fournisseur>`, dans le trousseau. Pour chaque envoi, le backend Rust relit le contenu : un secret détecté bloque l'envoi ; des données personnelles (e-mail, téléphone, IBAN, n° de sécurité sociale, carte bancaire) le rendent confidentiel, et il faut alors un jeton d'autorisation à usage unique délivré par Forge Control (`ai.cloud.sensitive`, toujours demandé à un humain) ou l'accord donné dans une fenêtre du système. Le journal de l'IA ne garde que des métadonnées (modèle, durée, sensibilité), jamais le contenu ni la clé. La sensibilité réglée pour un projet s'applique à **toutes** ses données envoyées à l'IA, quel que soit le niveau qu'un agent leur déclare (correction du 16/12/2026, ADR-073 : avant, le Blueprint d'un projet confidentiel résumé par l'Analyste était envoyé comme « interne », donc sans demande d'accord).

**Conversation et IA distante (ADR-169).** L'IA distante est **éteinte au départ**, et une ancienne politique repart éteinte. Dans l'application, l'interrupteur est gardé par le backend Rust (`ai_cloud_enable`, table `switches`) : l'allumer demande l'accord d'un humain et s'inscrit au journal (`ai.cloud.on`, `ai.cloud.off`) ; éteint, tout envoi est refusé, quoi que dise la page. Allumée, seul ce qui est public part sans être redemandé ; les données d'un projet, internes ou confidentielles, demandent un jeton à usage unique **à chaque envoi**. Les modèles « cloud » d'Ollama sont écartés deux fois (page et backend). Un modèle ne se télécharge que s'il est dans la liste de Forge, avec un jeton `net.download` pour ce modèle. Un message qui contient un secret n'est ni gardé, ni envoyé, même à l'IA de l'appareil. Les réponses de l'IA sont affichées comme du texte : ni lien à toucher, ni image, ni HTML.

**IA du téléphone (ADR-171).** Tout se calcule dans le téléphone ; aucune permission de plus. Le modèle vient d'une adresse et d'une version écrites dans Forge, en HTTPS, avec un jeton `net.download` à usage unique ; son SHA-256 est vérifié avant qu'il serve, sinon il est effacé. Le supprimer demande l'accord `fs.delete` ; les deux s'inscrivent au journal (`ai.model.installed`, `ai.model.removed`). Le greffon `BrainPlugin` n'est joignable que par le backend : aucune capacité ne l'ouvre à la page. Il n'écrit rien dans le journal d'Android. La mesure à copier ne contient que le nom du téléphone et des chiffres.

## 7. Runtime

Le code généré ou importé s'exécute **hors** du processus principal, avec des limites explicites : temps, mémoire, réseau (aucun ou liste autorisée) et fichiers (dossier du projet, en lecture seule par défaut). Arrêt forcé garanti. Voir [ARCHITECTURE](ARCHITECTURE.md) §4.5.

**En place (phase 9).**
- **Moteur** : QuickJS compilé en WebAssembly, dans un worker dédié à une seule exécution, détruit ensuite. Le moteur n'a pas d'API réseau, de stockage, de DOM, de minuterie, de processus ni de pont vers Tauri : ce n'est pas un blocage ajouté, ces objets **n'existent pas** dans le moteur. Le worker lui-même ne reçoit que le code et une copie des fichiers (ni clé, ni stockage, ni jeton).
- **Imports** : seulement les fichiers fournis, résolus dans le projet ; adresses, modules du système, paquets externes, chemins absolus ou sortant du projet sont refusés avec une explication.
- **Accès** : réseau aucun (`allowlist` refusé tant qu'il n'existe pas de liste vérifiée) ; fichiers `none` ou `project-readonly` (copie, jamais réécrite) ; `project-rw` refusé : le code exécuté ne modifie jamais le projet, les changements passent par le Code Studio et Evolution.
- **Limites** : temps 5 s par défaut (60 s au plus), mémoire 64 Mo (256 Mo au plus), sortie 256 Ko (2 Mo au plus), pile 512 Ko ; valeurs demandées ramenées dans ces bornes. Au-delà, le moteur s'interrompt ; s'il ne le fait pas, l'hôte détruit le worker 1,5 s plus tard.
- **Approbation** : chaque exécution demande `system.exec` (toujours « demander », humain compris, web et Rust), avec fichiers, isolation et limites dans la demande. Un refus n'exécute rien.
- **Journal** : 100 dernières exécutions, métadonnées seulement (projet, fichiers, statut, durée, nombre de tests), jamais le code ni la sortie.
- **Faux résultats** : la seule fonction de l'hôte (`__forge_emit`) est retirée de l'objet global avant le code du projet ; le module de tests la reçoit une seule fois, et hors mode « tests » elle n'est pas transmise. Les commandes internes du module (lancer les tests, rattacher un résultat à un fichier) sont remises une seule fois au démarrage, avant le chargement des fichiers de tests. Le code ne peut donc ni inventer de résultats en dehors des tests qu'il déclare, ni relancer les tests (vérifié par les tests d'évasion).
- **CSP du desktop** : `script-src 'self' 'wasm-unsafe-eval'`. Ce mot-clé permet de compiler du WebAssembly, **pas** `eval()` (toujours refusé, vérifié dans la vraie fenêtre). Sans lui, un moteur Chromium (WebView2 sous Windows) bloquerait le moteur ; un test Playwright sert le worker avec cette CSP pour le garantir (ADR-050).
- **Limites connues** : pas de limite de CPU distincte du temps ; un moteur WebAssembly reste un logiciel (une faille de QuickJS serait contenue par le worker, puis par la page et la CSP) ; pas encore de processus natif ni de réseau sur liste autorisée.

## 8. Synchronisation

Règle : **ne pas synchroniser automatiquement les secrets ou données sensibles ; ne jamais écraser silencieusement des modifications locales.** Voir [ARCHITECTURE](ARCHITECTURE.md) §4.6.

**En place (phase 10).**
- **Rien d'automatique** : la synchronisation se fait par paquet, créé et ouvert par l'humain. Aucun serveur, aucun envoi réseau.
- **Jamais transmis** : réglages et journal de Forge Control, politique de l'IA, conversations avec Forge AI, journaux d'exécution, clés et secrets (le coffre-fort reste sur l'appareil). Tout élément dont le contenu ressemble à un secret est exclu à l'envoi, et un paquet modifié à la main qui en contiendrait est **refusé** à la réception.
- **Confidentiel** : exclu par défaut ; inclus seulement après une approbation `data.migrate` (Forge Control) ; sensibilité `secret` : jamais. Si la politique de l'IA est illisible, tout est traité comme confidentiel.
- **Pas d'écrasement silencieux** : un élément modifié des deux côtés est un conflit, tranché par l'humain ; l'application est refusée si l'appareil a changé depuis le plan ; tout ce qui est remplacé est sauvegardé d'abord (annulation possible) ; chaque réception demande `data.migrate`.
- **Paquet** : chiffré par défaut (AES-256-GCM, PBKDF2-SHA-256 600 000 itérations, sel et vecteur aléatoires) ; un mauvais mot de passe ne révèle rien. Chaque élément est vérifié (empreinte, marque, forme) avant d'être proposé ; un projet reçu est validé comme un projet créé dans Forge.
- **Éléments non envoyés** : le paquet indique combien et pourquoi, mais **sans les nommer** (« Un projet », « Un historique de versions »…) : le nom d'un projet confidentiel est lui-même confidentiel (ADR-074).
- **Journal** : 50 dernières opérations (envoi, réception, annulation) avec des nombres, jamais le contenu. Un enregistrement annulé n'est pas noté comme « paquet créé ».
- **Limites connues** : un paquet non chiffré se lit avec n'importe quel éditeur de texte ; la sécurité d'un paquet chiffré dépend du mot de passe choisi ; la détection des secrets repose sur des motifs connus (comme les contrôles d'Evolution).

## 9. Mobile et marques

**En place (phase 11).**
- **Isolation des marques** : voir [ARCHITECTURE](ARCHITECTURE.md) §5 ; vérifiée par des tests (même stockage pour Forge, HOPE et BOREAL ; permissions et paquets de synchronisation refusés d'une marque à l'autre).
- **Android** : même backend Rust que l'ordinateur (Control, journal chaîné, approbations dans une fenêtre du système). Coffre-fort du téléphone depuis 14h (ADR-125) : une clé **AES-256-GCM du Keystore Android** (créée dedans, jamais exportable) chiffre chaque secret dans un fichier du dossier de Forge que la sauvegarde Google n'emporte pas ; la référence du secret est liée au chiffrement ; le greffon Kotlin (`VaultPlugin`) n'est joignable que par le backend (aucune capacité ne l'ouvre à la page) ; rien n'est journalisé (ni valeur, ni référence). Il garde la **clé de publication** ; les IA distantes se configurent encore sur l'ordinateur. iOS : pas de coffre (enregistrer une clé est refusé, aucun repli en clair). Le greffon `fs` de Tauri n'est utilisé que par le backend pour écrire le fichier choisi par l'humain ; aucune de ses commandes n'est ouverte à la page (aucune capacité ne les liste). Trafic en clair interdit dans la version de publication (`usesCleartextTraffic=false`). L'APK est construit par GitHub Actions (`.github/workflows/android.yml`) : signé avec la clé permanente rangée dans les secrets du dépôt si elle existe, sinon avec une clé temporaire créée pour cette seule construction ; la clé n'est jamais versionnée ni affichée (mots de passe passés par variables d'environnement), et le workflow refuse tout APK qui demanderait une autre permission qu'Internet (ADR-071). La publication du lien direct est faite par une tâche séparée, seule à avoir le droit d'écrire (`contents: write`), qui ne fait que télécharger l'APK déjà vérifié et le publier, sur `main` et avec la clé permanente seulement (ADR-075).
- **Hope et Boreal** : aucune ressource externe ; CSP stricte (`default-src 'self'`, aucun script en ligne, images `data:` seulement) ; la clé de l'IA de Hope reste côté serveur. Boreal n'accepte que des archives de jeux de Forge, vérifiées (format, version, type, taille), et des jeux web, joués dans leur boîte (§15) ; un résumé qui ressemble à un secret n'est pas enregistré.
- **Limites connues** : la CSP de Hope et Boreal est posée par une balise `<meta>` (un hébergeur devra la reprendre en en-tête HTTP, avec `frame-ancestors`) ; l'IA de Hope n'est pas encore passée par l'Intelligence Hub (S7).

## 10. Chaîne d'approvisionnement

- Fichier de verrouillage versionné ; installations reproductibles.
- Audit des dépendances à chaque intégration (npm, et cargo quand Rust arrivera).
- Modules téléchargés : signature vérifiée avant installation.
- Ressources tierces (polices, icônes, scripts) intégrées localement plutôt que chargées depuis un CDN.
- Desktop : politique de sécurité du contenu (CSP) stricte et permissions Tauri minimales (« capabilities »).
- **Forge pour Ubuntu** (ADR-173) : construit par GitHub Actions depuis `main`, avec son empreinte SHA-256. Le paquet n'exécute **aucun script** à l'installation et ne demande que des bibliothèques d'Ubuntu, qu'Ubuntu met à jour. Il n'est pas signé : c'est GitHub, en HTTPS, qui garantit d'où il vient. Le désinstaller ne touche pas aux créations.
- **BoréalFX · Ludothèque pour Ubuntu** (ADR-174) : la fenêtre n'ouvre que sa page et la boîte fermée des jeux web ; toute autre adresse est refusée, Internet compris. Le programme ne donne à la page que les fichiers installés avec lui (ni `..`, ni lien qui en sort), et **aucun pont** : un jeu n'entre que choisi par la personne, dans la fenêtre du système. Seule sortie : la photo d'un jeu, dans « Téléchargements ». Même construction et même empreinte que Forge pour Ubuntu, aucun script à l'installation.

## 11. Actions immédiates issues de l'audit

| Réf. | Action | Priorité |
|---|---|---|
| S1 | Retirer la clé Gemini du bundle de Hope ; révoquer la clé si elle a été publiée | ✅ **Corrigée** : relais serveur ; historique Git vérifié (aucune clé versionnée). Révocation : la propriétaire de la clé indique l'avoir supprimée dans Google AI Studio (16/12/2026) |
| S2 | Passer à Vitest 5 | ✅ **Corrigée** (Vitest 5.1.2, `pnpm audit` : 0 faille) |
| S3 | Signer les paquets de modules et vérifier la signature avant installation | Avant tout téléchargement de module (phase 4) |
| S4 | Mettre en place Forge Control avant toute IA capable d'agir | Phase 2 |
| S5 | Intégrer localement les ressources CDN de Hope | ✅ **Corrigée** (phase 11) : Tailwind construit localement, police, icônes et avatars embarqués, plus d'import map vers esm.sh ; CSP stricte sur la version construite ; test Playwright : aucune requête externe |
| S6 | Remplacer localStorage par IndexedDB / SQLite pour les projets | ✅ **Desktop** : SQLite (phase 5). Web : localStorage, quota limité ; Sync (phase 10) permet de déplacer un projet vers l'ordinateur, chiffré pendant le transport. IndexedDB sur le web : à faire |
| S7 | Passer les modèles « preview » par le routeur et le registre de modèles | ✅ **Forge** : tout appel d'IA passe par le Hub ; un modèle « preview » est refusé par le routeur sauf autorisation explicite (`allowPreview`). Hope : à faire lors de sa migration vers le Hub |

## 12. Forge modifie Forge (coffre fermé)

Détail : [DOGFOODING](DOGFOODING.md) · ADR-076 à ADR-089, ADR-104 à ADR-110, ADR-183.

- **Zones** : `forge.zones.json` (au coffre) sépare **le coffre**, que Forge ne modifie jamais, du **Core ouvert** et de **Forge Builder**. Tout ce qui n'est pas explicitement ouvert est au coffre, y compris ce qui n'existe pas encore. Un test suit les imports : ce qui décide, chiffre ou isole ne dépend d'aucune pièce ouverte.
- **Dans Forge** : le contrôle « Zones » d'Evolution bloque toute proposition du projet « Forge » qui touche le coffre, et « Tests du Core gardés » toute proposition qui retire ou désactive un test du Core, quel que soit l'auteur, sans dérogation.
- **Sur GitHub** : la Garde du noyau (`workflow_run` au démarrage de la CI, version de `main`, lecture seule sauf la publication de son verdict, aucun code de la demande exécuté) refuse toute demande venant de Forge qui touche le coffre ou retire un test du Core, et toute copie du dépôt qui sort de Builder. La protection de `main` doit l'exiger (réglage GitHub, voir DOGFOODING §7).
- **Dans le code** : le code exécuté du Core et du coffre n'importe jamais Builder ; ni Builder ni le Core ouvert ne contiennent aucun appel privilégié (approbation, règle, autorisation, identité de l'humain, commande sensible du backend, `eval`).
- **Forge ouvre son propre code (12b)** : permission « Télécharger depuis Internet » (`net.download`), demandée à chaque fois. Sur ordinateur et Android, seul le backend Rust télécharge, uniquement trois formes d'adresses du dépôt public de Forge, pendant 10 minutes après une autorisation à usage unique qu'il consomme lui-même ; la CSP de la page ne change pas. Chaque fichier est vérifié par son empreinte Git (un seul écart annule l'import). Seuls Builder, le Core ouvert (application installée) et deux fichiers de contexte en lecture seule sont copiés ; la carte des zones utilisée est celle de l'application installée. Le brouillon refuse toute écriture au coffre ; rien de ce code n'est exécuté. Un fichier qui n'est pas du texte (un modèle 3D, une image) est laissé de côté et compté comme tel : il n'arrête plus l'import.
- **Forge hors connexion, dans un navigateur (ADR-179)** : le « service worker » est un fichier de Forge, permis par `script-src 'self'` ; la CSP n'a pas changé. Il ne répond qu'aux lectures de sa propre adresse, ne garde que les fichiers de Forge (jamais un projet, une clé ou une réponse d'un autre site), et s'efface de lui-même des anciennes versions. L'accueil vient du réseau d'abord : un correctif de sécurité s'ouvre au premier rechargement. L'application installée n'en a pas.
- **Forge Lab (12c)** : une amélioration de Forge passe six étapes sans qu'aucun code proposé ne s'exécute sur l'appareil. Seule l'autorisation « Approuver une amélioration de Forge » (`lab.approve`, toujours demandée, humaine seulement, TS et Rust) produit un `.patch` ; son empreinte SHA-256 couvre l'en-tête et les différences, et `verify-lab-patch.ts` refuse un patch modifié, un fichier du coffre, un renommage, un changement de mode ou un binaire. Le patch part sur une branche `forge/lab/…`, jugée par la Garde du noyau ; l'humain seul fusionne.
- **Limite** : dans la page web, tout le code partage le même contexte ; la recherche d'appels privilégiés est un filet, pas une garantie. Les garanties sont la Garde du noyau, la relecture humaine et Control en Rust.
- **Forge écrit sur GitHub (12d)** : jeton à accès limité (ce dépôt, « Contents » et « Pull requests », **sans « Workflows »**), dans le trousseau du système, lu seulement par le backend Rust ; jamais renvoyé à l'interface, jamais dans une erreur ni dans le journal. Envoi seulement après la permission « Envoyer une amélioration sur GitHub » (toujours demandée, humaine seulement), donnée pour l'empreinte exacte de l'envoi et recalculée par le backend ; aucun fichier du coffre (carte des zones embarquée) ; seulement créer (branche `forge/lab/…`, jamais écraser, jamais `main`). Aucune construction qui utilise un secret ne se lance sur `forge/**` (test du dépôt) ; la construction Forge Lab n'a ni secret ni droit d'écriture, et son APK est une application séparée, signée avec une clé temporaire. Les résultats des tests viennent du code proposé : ce sont des indices, les garanties restent la Garde, la relecture et la fusion humaine.
- **Modules de Builder (12e)** : fiche vérifiée par le Core (`builder.<nom>`, aucune permission, dépendances seulement vers Builder, pas d'import extérieur ni d'accès au réseau, au stockage du navigateur, au backend, pas d'`eval`) ; désactivés au départ ; permission « Activer un module créé avec Forge » (`module.enable`, toujours demandée, humaine seulement, TS et Rust) pour la version et l'empreinte exactes ; registre et bus à part, contexte restreint (stockage propre, messages à son nom). Le contrat et le chargeur sont au coffre.
- **Agent Développeur (12e)** : écrit seulement dans le brouillon, après le clic de l'humain ; jamais de fichier de dépendances ou de configuration (refusé par la boîte à outils, au coffre) ; pour Forge, jamais le coffre (brouillon verrouillé) ; `deps.install` retiré de ses permissions possibles ; fichiers montrés soumis à la politique de confidentialité (IA locale d'abord).
- **Suivi (12e)** : lecture seule ; le commit embarqué dans l'application n'est pas un secret.

## 13. Interface (phase 13)

- **Fenêtre d'autorisation** : elle reste opaque, sobre et au-dessus de tout (y compris de la palette d’actions et du menu). Aucune animation d’ambiance ne la traverse (ADR-091, ADR-092).
- **Palette d'actions (Ctrl K)** : elle ne fait que naviguer (pages et projets) ; elle ne déclenche aucune action sensible et ne s'ouvre pas pendant une demande d'autorisation.
- **Aucune ressource externe** : les polices sont embarquées dans l'application ; un parcours complet vérifie qu'aucune requête ne sort vers Internet (ADR-093).
- **Création rapide (13b)** : la phrase saisie est analysée **sur l'appareil** par des règles locales ; elle n'est envoyée à aucune IA ni à aucun service (ADR-095). Elle devient l'idée du projet (« pitch »), comme dans le questionnaire complet. Le relais vers « Toutes les questions » reste en mémoire et ne sert qu'une fois ; rien n'est écrit sur le disque avant la création du projet. Créer un projet passe par le même chemin que le questionnaire (`core.projects.create`), avec les mêmes contrôles.
- **Projet simplifié (13c)** : le mode Débutant / Expert est un **affichage**, pas une permission ; toutes les opérations sensibles (enregistrer une version, revenir en arrière, intégrer, exécuter) passent par les mêmes contrôles dans les deux modes. La progression cochée reste sur l'appareil (aucun secret, aucune donnée du projet), n'est pas synchronisée et ne crée aucune version (ADR-099).
- **Finition (13d)** : le passage au tutoiement ne change que des textes, aucun contrôle ni permission ; le découpage de React ne change ni la CSP ni l'origine des fichiers (tout vient de l'application) ; le test de démarrage vérifie aussi qu'aucun éditeur n'est chargé sans être ouvert.

## 14. Moteur graphique (phase 14)

- **Aucun code d'utilisateur** dans le moteur. La logique de jeu (14i, ADR-126) est faite de **règles en données** (« Quand … alors … »), vérifiées en entier à l'ouverture (types, bornes, objets et compteurs existants) et jouées avec des limites fixes (règles, actions, effets et déclenchements par pas bornés) : un jeu refusé l'est avec sa raison, rien n'est exécuté. Des scripts, s'ils viennent un jour, n'iraient que dans la bulle isolée du Runtime (ADR-114). Le moteur ne lit ni fichiers, ni réseau, ni secrets. La physique et les sons (14j, ADR-127) sont des données de la même liste fermée : gravité, corps et rebond bornés, sons désignés par la clé de leur fichier (jamais un chemin ni une adresse), vérifiés trois fois ; les sons ne viennent que des fichiers importés par l'humain (vérifiés par le moteur) ou du `.forgejeu` (vérifiés par empreinte), sans réseau ni micro ; le son ne part qu'après un geste du joueur et se coupe d'un toucher.
- **CSP** : elle autorisait déjà le WebAssembly (`script-src 'self' 'wasm-unsafe-eval'`), mais pas la lecture du fichier du moteur, qui ne démarrait donc pas dans l'application installée. Depuis 14l-1, `connect-src` accepte `'self'` : **les fichiers livrés avec l'application**, en plus du pont vers le backend (`ipc:`). Internet reste fermé à la page (vérifié : une adresse extérieure est refusée) ; `eval()` aussi.
- **Jeu publié en page web (14l-1, ADR-137)** : la page porte sa CSP, `default-src 'none'` : un seul programme et un seul style permis (par leur empreinte SHA-256), WebAssembly, images de la page, et **`connect-src 'none'`** : elle ne peut rien envoyer ni recevoir. Le jeu et le moteur sont des données ; le jeu est revérifié à l'ouverture (empreintes, limites). Le nom du jeu est échappé, et aucun contenu ne peut prendre la place d'un autre dans la page modèle. Rien de Forge n'y entre : ni clé, ni compte, ni identifiant du projet (seulement une empreinte, pour retrouver la partie). La publication en page web n'est qu'un **fichier enregistré**, par le même chemin que « 🎮 Exporter le jeu » (tu choisis où, l'opération est journalisée) ; la mettre en ligne reste ton geste. Limite : une balise `<meta>` ne peut pas interdire l'affichage dans le cadre d'un autre site ; c'est voulu, itch.io s'en sert.
- **Jeu publié pour Windows et Linux (14l-2, ADR-138)** : la même page, avec la même CSP, dans un petit programme à nous (`apps/player-desktop`). Il n'ouvre **qu'elle** : toute autre adresse, toute nouvelle fenêtre et tout téléchargement qui ne vient pas de la page sont refusés, et **aucun pont** ne relie la page à l'ordinateur. Il ne demande aucun droit d'administrateur, et range la partie dans un dossier propre au jeu, dont le nom est une empreinte (jamais un chemin). Le paquet rangé dans le programme est relu avec des bornes : coupé ou trafiqué, il est refusé en entier. Aucune clé ni secret n'intervient, et le programme n'est **pas signé** : Windows le dit au joueur, et Forge explique cet avertissement sans pousser à baisser ses protections (la page web est proposée quand Windows bloque). Le lecteur est construit par GitHub à partir du dépôt, jamais versionné. Lecteur, fabrication et construction sont en **Core**.
- **Construction en Core** : `Cargo.toml`, `Cargo.lock`, `packages/engine/scripts/` et `.github/actions/engine` ne peuvent pas être modifiés par Forge lui-même. `build.mjs` vérifie la version de `wasm-bindgen` et la taille, et note l'empreinte SHA-256 du résultat. L'outil d'allègement (`wasm-opt`, 14q-3a) a sa version et son empreinte fixées dans `pnpm-lock.yaml`. En CI, un moteur déjà construit n'est repris que si tous les fichiers qui le composent sont identiques ; il est rangé avant les tests, et son empreinte est revérifiée.
- **Publication d'APK (14h, ADR-125)** : la clé de publication est créée **seulement au clic** de l'humain (« 🔑 Créer ma clé de publication »), jamais remplacée, rangée dans le coffre-fort de l'appareil (trousseau ; Keystore sur Android) et **jamais renvoyée à la page** (auteur, date et empreinte seulement) ni synchronisée. Copie de secours `.forgecle` chiffrée par un mot de passe (PBKDF2-SHA256 600 000 tours, AES-256-GCM ; mauvais mot de passe et fichier trafiqué donnent le même refus) ; le mot de passe n'est ni gardé ni journalisé. Permission **`app.publish`** : toujours demandée, humain seulement (IA, module et système refusés), en TS et en Rust ; créer, copier, reprendre et publier sont journalisés. Un APK publié = le lecteur modèle (sans permission, sans code natif, page limitée aux fichiers de l'APK) + le jeu (des données), signé v2 et revérifié. Les tests utilisent des **clés jetables** ; aucun secret du dépôt n'est utilisé par la vérification sur émulateur. Le panneau « Publier en APK » est protégé (Core).
- **Fichier Google Play (14l-3, ADR-139)** : une deuxième clé (RSA 2048), créée **seulement au clic** de l'humain, aux mêmes conditions que la première : permission `app.publish` (humain seulement), coffre-fort, jamais montrée à la page, jamais remplacée, jamais journalisée (seulement son empreinte, publique). La brique `rsa` (0.10 ou plus : avant, RUSTSEC-2023-0071) ne sert qu'à la créer, avec le hasard du système ; `ring` signe. La copie de secours contient les deux clés, chiffrées ensemble ; reprendre une copie n'ajoute que ce qui manque, et refuse tout si une clé différente est déjà là. **Rien n'est envoyé à Google** : Forge n'a ni compte, ni accès, ni adresse de Google. L'icône du jeu est relue (PNG carré, borné, sommes de contrôle) avant d'entrer dans l'application. Le fichier fini est revérifié (chaque empreinte, aucun fichier en trop, signature).
- **Secrets longs dans le coffre-fort (14l-3)** : au-delà de 1 200 caractères, un secret est rangé en morceaux (Windows refuse plus de 1 280), puis une fiche avec leur nombre et leur empreinte, écrite en dernier. Un morceau absent ou changé donne une **erreur**, jamais « aucun secret » : Forge ne crée pas une autre clé à la place. Les secrets courts restent rangés comme avant.
- **Fiche du jeu (14l-3b, ADR-140)** : faite dans la page, sans réseau. Le courriel et le nom d'auteur que l'humain y écrit sont **destinés à être publics** (Forge le dit et conseille une adresse réservée aux jeux) ; ils restent sur l'appareil, ne sont ni synchronisés ni journalisés, et ne sortent que dans le dossier qu'il enregistre. Dans la page de confidentialité, tout ce qui est écrit par l'humain est échappé. La phrase « ce jeu n'envoie rien » s'appuie sur les vérifications de la CI : aucune permission Android dans les jeux publiés, partie jamais copiée dans la sauvegarde en ligne du téléphone (`allowBackup="false"`), aucune demande au réseau dans la page.

## 15. Projets web : la boîte fermée (phase 15)

Un jeu web, lui, **exécute du code écrit ailleurs**. La règle : on ne trie pas ce code, on l'enferme (`@eco/web-app`, ADR-145).

- **Le cadre** : `sandbox` sans `allow-same-origin`, qui n'y sera jamais. Pour le navigateur, le projet vient d'ailleurs : il ne peut lire ni la page de Forge ou de Boreal, ni leur stockage, ni celui d'un autre projet. Pas de nouvelle fenêtre, pas de téléchargement ; ni caméra, ni micro, ni position.
- **Pas d'Internet** : la page de la boîte porte `default-src 'none'` ; seul ce qui est déjà en mémoire se charge. `form-action 'none'` ferme les formulaires. Une page peut encore **s'en aller** vers une adresse et y emporter quelque chose (`location.href = …`), et la boîte ne peut pas se l'interdire : l'application qui la contient porte donc `frame-src 'self'`. Elle ramène le projet à sa page, et l'arrête à la quatrième fuite de suite.
- **Ce qu'il garde** : 5 Mo de texte (`localStorage`) et 50 Mo de bases de données au plus, rangés par l'application sous le numéro du projet. Le projet ne choisit ni ce numéro ni l'endroit, et ne reçoit que sa propre part.
- **Ses bases de données** (B1, ADR-148) : `indexedDB` est, dans la boîte, une base **en mémoire** ; le projet n'atteint jamais celle du navigateur, où l'application range ses jeux. Demander « eco-boreal-games » lui en ouvre une à lui, vide. L'application reçoit des copies, les pèse, et ne lit pas ce qu'elles contiennent : ce sont des données, jamais du code.
- **Les lecteurs de Boreal** (B2 et B3, ADR-150 et ADR-152) : pour un jeu Flash, LÖVE ou Scratch, le lecteur (Ruffle, love.js, TurboWarp) est mis **dans** la boîte avec le jeu ; il n'a donc pas plus de droits que lui, et une faille du lecteur s'arrête au même mur. Il est rangé dans l'application, jamais pris sur Internet. D'un programme Windows (`.exe`), Boreal tire le jeu qu'il contient ; il ne lance jamais le programme. Les versions sont fixées (`pnpm-lock.yaml`), sans script d'installation, et aucun jeu publié par Forge ne les contient. Une extension ajoutée à Scratch est un programme : seule celle qui est rangée dans le projet est chargée, dans la boîte ; jamais une adresse d'Internet.
- **Les touches à l'écran** (B4, ADR-153) sont dessinées dans la boîte du jeu, sans droit de plus. Elle ne peut demander à Boreal que deux choses, « montre ou cache » et « choisir » ; toute autre demande est ignorée. Un jeu malveillant pourrait donc, au pire, ouvrir ce choix. Les touches se devinent en lisant ses fichiers, jamais en les exécutant.
- **À l'entrée** : le `.zip` est lu avec des bornes (150 Mo, 5 000 fichiers, 250 Mo dépliés ; sommes de contrôle), et ses noms de fichiers restent des étiquettes : rien n'est écrit dans un dossier. Un fichier compressé d'avance (Unity) ou un `.zip` rangé dans le `.zip` compte dans les mêmes bornes, et s'arrête dès qu'il les dépasse. Une **clé d'accès oubliée dans le code** (Google, OpenAI…) est retirée de la copie, sans être affichée ni journalisée, et Forge conseille de la remplacer.
- **Android** : le pont `ForgeAndroid` est offert par Android à tous les cadres. La seule demande qui agit (ranger une photo) veut un mot de passe neuf à chaque ouverture, donné à la seule page de Boreal.
- **Forge installé** (15-1e, ADR-146) : Tauri donne son pont à tous les cadres de sa page (Windows, Android). La boîte n'y est donc jamais ouverte dans la fenêtre de Forge :
  - **ordinateur** : une fenêtre à part. Aucune capacité ne la cite, donc le backend lui refuse toutes les commandes, même si le jeu trouve comment les demander. Elle ne va qu'à deux pages (`jeu.html` et la boîte), n'ouvre pas de fenêtre et ne télécharge rien ;
  - **Android** : un écran à part, un navigateur sans pont, que seul Forge peut ouvrir (`exported="false"`), et qui ne reçoit que ces deux pages, données par Forge depuis sa mémoire ; toute autre adresse est refusée ;
  - `jeu.html`, écrite par Forge, a l'adresse de Forge pour trouver le jeu et ranger sa progression. Elle n'exécute que son propre programme (empreinte dans sa règle) et ne reçoit du jeu que ce qu'il garde ; le jeu, lui, est dans la boîte, sans adresse ;
  - le gel d'`Object.prototype` protège toujours la page de Forge (le test de fumée échoue sinon), mais pas la fenêtre du jeu.
- **Publié** (15-2, ADR-147) : dans son APK, son `.exe` ou son archive Linux, le jeu est dans la **même boîte**, ouverte par une page à nous (`jeu-web.html`) qui n'exécute que son propre programme (empreinte dans sa règle).
  - L'application ne donne que **trois fichiers** : cette page, la boîte et le jeu. Tout le reste est refusé (403 ou 404), même ce que l'APK contient d'autre, et toute adresse d'Internet.
  - **Android** : aucun pont, donc rien à demander au téléphone ; aucune permission, aucun code natif. **Windows et Linux** : aucun pont non plus ; la fenêtre ne va qu'à ces deux pages.
  - Le fichier du jeu est refait par Forge à partir de ce qu'il a déjà vérifié : une clé d'accès retirée à l'entrée n'y est pas. Le lecteur le relit avec des bornes, et `forge-apk` refuse un fichier qui n'est pas de cette forme.
  - Publier demande la même permission (`app.publish`, humain seulement) et les mêmes clés qu'un jeu de Forge.
- **Mis à jour depuis Forge** (16-2, ADR-170) : la fiche d'un jeu vient d'ailleurs, elle ne peut donc que **proposer** une adresse.
  - Le backend n'accepte qu'un dépôt GitHub, une publication et un nom de fichier bien écrits, et seulement après l'accord « net.download » qui nomme ce dépôt. Il ne télécharge que le fichier qu'il vient de regarder (150 Mo au plus) et le refuse si sa taille ou son empreinte SHA-256 n'est pas celle annoncée ; la page le relit ensuite avec les bornes habituelles.
  - La **clé de lecture** d'un dépôt privé est dans le coffre-fort ; elle ne part que vers `api.github.com`, pas vers l'adresse où GitHub renvoie, et ne revient jamais à la page. Forge conseille une clé en lecture seule, pour ce dépôt.
  - **Android** : l'application du jeu reçoit le droit de lire un seul fichier, le temps de l'envoi. Android lui dit qui envoie ; à elle de refuser toute autre application que Forge, et de demander.
- **Vérifié** par un jeu hostile, dans Chrome, Firefox et WebKit (`tests/e2e/web-app.engine.spec.ts` et `web-app.browsers.spec.ts`) : il essaie de lire la page et son stockage, d'appeler un vrai serveur voisin de douze façons (demandes, images, workers, formulaire, départ de la page…) et de ranger une photo. Rien ne passe, et le serveur n'a rien reçu. Le même jeu, **publié** par les boutons de Forge puis ouvert comme par son joueur, n'obtient rien de plus (`tests/e2e/web-publish.engine.spec.ts`).
- **Limites connues** : `WebRTC` est retiré à l'ouverture, mais ce n'est pas un verrou du navigateur : un projet écrit exprès pour nuire pourrait le retrouver par un cadre intérieur, et dire à l'extérieur ce que **lui** sait (jamais les données de Forge ou de Boreal, qu'il n'a pas). Un projet peut aussi ralentir l'appareil (calculs sans fin) : fermer l'onglet l'arrête. N'ajoute que des jeux dont tu connais l'origine.

### Un site fait dans Forge (15-3, ADR-149 et ADR-151)

- **Des données, jamais du code** : un site est relu avec soin (`readSite`) avant chaque usage, même venu d'une synchronisation : pages, blocs, thèmes et adresses inconnus sont retirés, les textes bornés. Le nom d'un fichier publié n'a que des lettres simples, des chiffres et des tirets, quel que soit le nom de la page. Tout ce qui est écrit est échappé.
- **L'éditeur** montre la page dans un cadre dont la règle interdit tout programme (`default-src 'none'`). Ce cadre n'a **pas** d'attribut `sandbox` : WebKit empêcherait alors Forge d'y écouter les gestes. Le verrou est donc double : l'échappement, puis la règle.
- **Chaque page publiée** porte la même interdiction : ni programme, ni formulaire, ni cookie, ni demande à un autre site. Le menu et la galerie n'en ont pas besoin.
- **L'adresse du site** n'est écrite dans les pages que si c'est une adresse `http` ou `https` ordinaire, sans nom ni mot de passe dedans.
- **Les photos** sont redessinées sur l'appareil : la position GPS, la date et le modèle du téléphone n'y sont plus. Elles ne sont ni envoyées, ni synchronisées, ni journalisées.
- **Ce qui devient public** : ce que l'humain écrit (nom, téléphone, adresse) est destiné à l'être ; Forge le rappelle avant de publier. Rien n'est mis en ligne par Forge : l'humain donne lui-même le fichier à son hébergeur.
- **Vérifié** (`tests/e2e/site.spec.ts`, `site-pages.spec.ts`, `site.browsers.spec.ts`) : un site piégé reste du texte dans l'éditeur ; le nom d'appareil caché dans une photo ne se retrouve ni sur l'appareil, ni dans les fichiers publiés ; la page s'ouvre hors ligne sans rien demander.

## 16. Prisme, Shield et Hope sur Android (ADR-189)

| Risque | Réponse |
|---|---|
| Une fausse mise à jour | Empreinte, identifiant et clé de signature vérifiés avant de la proposer ; une version plus ancienne est refusée ; Android demande ton accord |
| Une application qui se fait passer pour une autre | Shield lit le nom et la signature donnés par Android, pas ce que l'application dit d'elle-même |
| Un téléphone prêté ou volé | Verrou du téléphone **et** code Shield (6 à 12 chiffres, les plus faciles sont refusés) ; attente de plus en plus longue après des erreurs ; un code de secours ne sert qu'une fois |
| La clé du compte copiée | Chiffrée par le coffre du téléphone (Android Keystore), jamais sauvegardée ailleurs, écrans de Shield non photographiables |
| Le code Shield retrouvé dans un fichier | Il n'est jamais écrit : Shield ne garde qu'une empreinte lente (PBKDF2, 100 000 tours, avec du sel), elle-même chiffrée (ADR-191) |
| Une application qui en sait trop | Hope n'a aucune permission ; une application connectée ne reçoit que le nom du compte, et se déconnecte d'un toucher |

Pas couvert : un téléphone déjà piraté (« root »), et la perte du téléphone sans codes de secours. Rien n'est envoyé : il n'y a pas de serveur.

### Sur Ubuntu (ADR-190)

| Risque | Réponse |
|---|---|
| Un fichier changé entre sa vérification et son installation | La partie administrateur le recopie dans un dossier fermé, puis vérifie elle-même son empreinte, son nom et sa version |
| Installer autre chose par ce chemin | Seuls les cinq paquets de Prisme sont acceptés, jamais une version plus ancienne, et Ubuntu demande ton mot de passe à chaque fois |
| La clé du compte copiée | Elle est dans le trousseau d'Ubuntu, pas à côté du compte chiffré |
| Une page qui sort de son rôle | Ni Internet, ni fichier, ni code venu d'ailleurs (`default-src 'none'`) ; le programme refuse toute demande non prévue pour son application |
| Une copie de secours perdue ou volée | Fermée par ta phrase de passe (12 caractères au moins, 600 000 tours de PBKDF2, AES-256-GCM), puis relue aussitôt écrite |

Pas couvert : un programme malveillant déjà ouvert dans ta session, qui peut lire tes fichiers et le trousseau ouvert. Les données de Hope ne sont pas chiffrées sur l'ordinateur (fichiers fermés aux autres comptes) ; sa copie l'est.
