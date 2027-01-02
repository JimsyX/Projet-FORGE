#!/bin/bash
# Fait le paquet pour Ubuntu : bash paquet/faire.sh <numéro de version> <fichier .deb à écrire>
# Avant : `cargo build --release` ici, et `pnpm --filter @eco/boreal build` pour la page.
# À lancer sur l'Ubuntu le plus ancien pris en charge (22.04) : ce qui est demandé s'y lit.
set -euo pipefail
version="${1:?numéro de version}" out="$(realpath -m "${2:?fichier à écrire}")"
[[ "$version" =~ ^[0-9]+(\.[0-9]+)+$ ]] || { echo "Numéro de version refusé : $version"; exit 1; }
cd "$(dirname "$0")/.."
web=../../brands/boreal/apps/boreal-home/dist
program=target/release/borealfx-ludotheque
test -x "$program" && test -f "$web/index.html" && test -f "$web/boite.html"

box="$(mktemp -d)"
trap 'rm -rf -- "$box"' EXIT
chmod 755 "$box"
share="$box/usr/share"
install -Dm755 "$program" "$box/usr/bin/borealfx-ludotheque"
install -Dm644 -t "$share/applications" paquet/borealfx-ludotheque.desktop
install -Dm644 -t "$share/icons/hicolor/scalable/apps" paquet/borealfx-ludotheque.svg
mkdir -p "$share/borealfx-ludotheque"
cp -R "$web" "$share/borealfx-ludotheque/web"
chmod -R u=rwX,go=rX "$share"
mkdir "$box/DEBIAN"
# L'empreinte de chaque fichier : Shield s'en sert pour dire si l'application est intacte.
(cd "$box" && find usr -type f -print0 | sort -z | xargs -0 md5sum > DEBIAN/md5sums)
cat > "$box/DEBIAN/control" <<CONTROL
Package: borealfx-ludotheque
Version: $version
Section: games
Priority: optional
Architecture: amd64
Installed-Size: $(du -sk --apparent-size "$box/usr" | cut -f1)
Depends: libwebkit2gtk-4.1-0, libgtk-3-0
Recommends: fonts-noto-color-emoji, gstreamer1.0-plugins-good, gstreamer1.0-libav
Maintainer: Forge
Homepage: https://github.com/JimsyX/Projet-FORGE
Description: Ludothèque des jeux créés avec Forge
 BoréalFX · Ludothèque range et lance les jeux créés avec Forge, avec le même
 moteur graphique, et tes jeux web, Flash, LÖVE et Scratch. Tout reste sur
 l'ordinateur et marche sans Internet.
CONTROL
dpkg-deb --build --root-owner-group -Zxz "$box" "$out" > /dev/null
ls -l "$out"
