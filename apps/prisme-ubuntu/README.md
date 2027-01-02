# Prisme, Shield et Hope pour Ubuntu

Un petit programme Rust, livré en trois paquets (ADR-190). Son nom (`prisme`, `prisme-shield`, `prisme-hope`) dit
laquelle des trois ouvrir. Il montre une page rangée en lui, avec le navigateur du système (WebKitGTK), comme la
ludothèque (`apps/library-desktop`).

| Fichier | Contenu |
|---|---|
| `src/main.rs` | La fenêtre, et les seules demandes que la page a le droit de faire |
| `src/hope.rs` | Calendrier, tâches, épicerie ; ce qu'une copie de secours ajoute |
| `src/shield.rs` | Le compte, chiffré par le trousseau d'Ubuntu ; les deux sécurités |
| `src/codes.rs` | Les calculs de sécurité, les mêmes que sur Android |
| `src/apps.rs` | Les applications, leurs mises à jour, leur santé, et l'installation en administrateur |
| `src/kept.rs` | Un fichier écrit en entier ou pas du tout |
| `page/` | Les trois pages, sans bibliothèque |
| `paquet/` | Les paquets `.deb` |

```bash
sudo apt install libwebkit2gtk-4.1-dev libsecret-1-dev
cargo test --release && cargo build --release
bash paquet/faire.sh 0.0.1 /tmp/paquets
node --experimental-transform-types ../../tests/linux/prisme.ts /tmp/paquets /tmp/captures 24.04   # il faut Docker
```

Tes données : `~/.local/share/prisme-hope` et `~/.local/share/prisme-shield`. Désinstaller les laisse en place.
