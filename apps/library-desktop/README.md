# BoréalFX · Ludothèque pour Ubuntu (ADR-174)

> **En clair** : télécharger un fichier, l'installer, et la ludothèque est dans le menu des applications. On y
> ajoute ses jeux, on y joue, sans Internet.

```bash
cd ~/Téléchargements
sudo apt install ./borealfx-ludotheque-ubuntu.deb   # une version plus récente s'installe de la même façon, par-dessus
sudo apt remove borealfx-ludotheque                 # enlève le programme ; les jeux et les parties restent
```

Le fichier : `https://github.com/JimsyX/Projet-FORGE/releases/download/ubuntu-latest/borealfx-ludotheque-ubuntu.deb`
(publié depuis `main` par `.github/workflows/android.yml`). Ubuntu 22.04, 24.04 ou 26.04, 64 bits, Intel ou AMD.

- **Fenêtre blanche** : clic droit sur l'icône, « Ouvrir en affichage simple ».
- **Manette** : elle marche sur 22.04 et 24.04. Le navigateur interne d'Ubuntu 26.04 est construit sans.
- **Où sont les jeux** : `~/.local/share/borealfx-ludotheque`. Forge n'y touche jamais.

| Fichier | Rôle |
|---|---|
| `src/main.rs` | La fenêtre, la page et ce qu'elle a le droit d'ouvrir |
| `src/files.rs` | Donner à la page les fichiers installés, et rien d'autre |
| `paquet/` | L'icône, l'entrée du menu, et `faire.sh`, qui fait le `.deb` |

La page est celle de [`brands/boreal/apps/boreal-home`](../../brands/boreal/apps/boreal-home/README.md), la même
que sur Android et sur le web. Le programme est fait avec **wry** et **tao**, comme le
[lecteur pour ordinateur](../player-desktop/README.md).

## Construire et essayer

```bash
pnpm --filter @eco/boreal build
cd apps/library-desktop && cargo test && cargo build --release
bash paquet/faire.sh 0.0.1 ludotheque.deb       # sur Ubuntu 22.04 : construit plus récent, il n'y ouvre pas
# Sur un Ubuntu neuf, dans Docker (depuis la racine du dépôt) :
node --experimental-transform-types tests/linux/make-games.ts jeux
node --experimental-transform-types tests/linux/ludotheque.ts apps/library-desktop/ludotheque.deb jeux captures 24.04
```

`FORGE_LECTEUR_ESSAI` laisse l'outil d'essai du système (WebDriver) lire la page. Il faut l'écrire soi-même au
lancement ; sans elle, rien ne change.
