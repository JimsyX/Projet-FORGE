# Lecteur pour ordinateur (phase 14l-2)

Une petite application **Windows et Linux** qui ne fait qu'une chose : ouvrir une fenêtre et y montrer la
page d'un jeu publié par Forge, la même que « Publier en page web » (14l-1). C'est le pendant du lecteur
Android ([`apps/player-android`](../player-android/README.md)).

GitHub la construit **sans jeu** (`.github/workflows/lecteur-bureau.yml`), et Forge l'emporte dans son
interface (`lecteur/lecteur-windows.bin`, `lecteur/lecteur-linux.bin`, moins de 1 Mo chacun). Quand tu
publies, Forge y range le jeu sur ton appareil ([`packages/desktop-app`](../../packages/desktop-app)),
même depuis un téléphone.

Un **jeu web** apporté à Forge (15-2) y entre aussi, avec trois morceaux de plus : la page de sa boîte (`BOIT`),
ses fichiers (`JEUW`) et la forme de sa fenêtre (`ECRA`). La page demande alors deux fichiers à ce programme,
`boite.html` et `jeu.forgeweb`, et c'est tout ([`packages/web-app`](../../packages/web-app/README.md)).

| Fichier | Rôle |
|---|---|
| `src/main.rs` | La fenêtre, la page et ce qu'elle a le droit de faire |
| `src/pack.rs` | Relire le jeu rangé dans le programme, et tout vérifier |
| `src/windows.rs` | Windows : le jeu est une ressource du `.exe` ; navigateur WebView2 |
| `src/linux.rs` | Linux : le jeu est à la fin du programme ; navigateur WebKitGTK 4.1 |

Il est fait avec **wry** et **tao**, les deux briques sur lesquelles Tauri, donc Forge pour ordinateur, est
construit. Rien d'autre : pas de Tauri entier, car il n'y a ni commande ni réglage à donner à la page.

## Sécurité

- **Une seule page**, celle du jeu, à une adresse que seul ce programme connaît (`jeu://localhost/`).
  Toute autre adresse est refusée, comme les nouvelles fenêtres. La page garde sa propre règle, qui lui
  ferme le réseau (`connect-src 'none'`). Pour un jeu web, une page de plus : sa boîte fermée.
- En se fermant, il laisse à un jeu web le temps de garder sa partie (une seconde et demie au plus). La
  fenêtre, elle, disparaît tout de suite.
- **Aucun pont** vers l'ordinateur : la page ne peut ni lire un fichier, ni lancer un programme. Seule
  sortie : une photo du jeu (📷), faite par la page elle-même, qui va dans « Téléchargements ».
- **Une armoire par jeu** pour la partie du joueur : `%LOCALAPPDATA%\Jeux Forge\<numéro>` ou
  `~/.local/share/jeux-forge/<numéro>`. Le numéro est une empreinte (16 chiffres), jamais un chemin.
- Un paquet abîmé est refusé en entier, avec un message.
- Aucun droit d'administrateur.
- `FORGE_LECTEUR_ESSAI` (Linux) laisse l'outil d'essai du système (WebDriver) lire la page. Il faut
  l'écrire soi-même au lancement ; sans elle, rien ne change.

## Construire

```bash
cd apps/player-desktop
cargo test
cargo build --release
# Pour essayer « Publier » dans Forge sur cet ordinateur (Linux ici) :
mkdir -p ../forge-web/public/lecteur
cp target/release/lecteur-bureau ../forge-web/public/lecteur/lecteur-linux.bin
```

Sous Linux, il faut `libwebkit2gtk-4.1-dev` et `libgtk-3-dev`. Sous Windows, le programme emporte la
bibliothèque C de Microsoft (`.cargo/config.toml`) : le joueur n'a rien à installer.

## Vérifier un jeu publié

`tests/desktop/play.ts` lance l'application publiée comme un joueur : gagnée au clavier, plein écran,
photo, fermeture, reprise. `tests/desktop/play-web.ts` fait de même pour un jeu web : ses essais de
technologies, le clavier, le plein écran, et la partie gardée en partant. La CI le fait sur un vrai Windows et un vrai Linux.
