# @eco/desktop-app

Faire une application pour ordinateur à partir d'une page web (14l-2), **sans compilateur ni outil** : le
programme existe déjà ([`apps/player-desktop`](../../apps/player-desktop/README.md)), et ce paquet y range
la page, le nom, la version et l'icône. Ce n'est que de l'écriture d'octets : cela marche dans un
navigateur, sur un ordinateur et sur un téléphone, sans Internet.

```ts
const exe = makeWindowsApp(lecteur, { name, id, page, version: '1.2.3', fileName: 'Mon jeu.exe', icons, bigIcon });
const archive = await makeLinuxApp(lecteur, { name, id, page, fileName: 'Mon jeu', icon });
```

- **Windows** (`pe.ts`, `windows.ts`) : une section de ressources est ajoutée au `.exe` : la page, l'icône
  en plusieurs tailles, le nom et la version (« Propriétés → Détails »), et une fiche qui dit à Windows
  qu'aucun droit d'administrateur n'est demandé. Le programme lui-même n'est pas touché.
- **Linux** (`linux.ts`) : la page est ajoutée à la fin du programme, le tout dans une archive `.tar.gz`,
  la seule forme simple qui garde le droit de lancer un programme.
- **Un projet web** (15-2) ajoute `web: { frame, files, screen }` : la page de sa boîte, ses fichiers rangés par
  [`@eco/web-app`](../web-app/README.md), et la forme de sa fenêtre.
- **Rien de propre aux jeux** ici : une page, un nom, une icône. Un autre type de création pourra s'en
  servir (15-4), avec son propre test.
- Les mêmes entrées donnent les mêmes octets sous Windows.

Forge Core : ce code fabrique un programme donné à d'autres personnes. Forge ne peut pas le modifier.
