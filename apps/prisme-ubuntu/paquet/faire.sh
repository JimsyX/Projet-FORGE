#!/bin/bash
# Fait les trois paquets pour Ubuntu : bash paquet/faire.sh <numéro de version> <dossier où les écrire>
# Avant : `cargo build --release` ici, sur l'Ubuntu le plus ancien pris en charge (22.04).
set -euo pipefail
version="${1:?numéro de version}" out="$(realpath -m "${2:?dossier}")"
[[ "$version" =~ ^[0-9]+(\.[0-9]+)+$ ]] || { echo "Numéro de version refusé : $version"; exit 1; }
cd "$(dirname "$0")/.."
program=target/release/prisme-ubuntu
test -x "$program"
mkdir -p "$out"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT

# Ce qu'Ubuntu demande avant de laisser faire. Toujours ton mot de passe, à chaque fois.
action() { # <numéro> <ce qu'il dit> <qui : auth_self (toi), auth_admin_keep (administrateur)> [programme]
  cat <<XML
  <action id="$1">
    <description>$2</description>
    <message>$2</message>
    <defaults><allow_any>$3</allow_any><allow_inactive>$3</allow_inactive><allow_active>$3</allow_active></defaults>
XML
  if [ -n "${4:-}" ]; then
    echo "    <annotate key=\"org.freedesktop.policykit.exec.path\">/usr/bin/$4</annotate>"
    echo "    <annotate key=\"org.freedesktop.policykit.exec.argv1\">installer</annotate>"
  fi
  echo "  </action>"
}

make() { # <paquet> <ce qu'il demande en plus> <résumé> <explication>
  local name="$1" box="$work/$1"
  mkdir -m 755 "$box"
  install -Dm755 "$program" "$box/usr/bin/$name"
  install -Dm644 -t "$box/usr/share/applications" "paquet/$name.desktop"
  install -Dm644 -t "$box/usr/share/icons/hicolor/scalable/apps" "paquet/$name.svg"
  if [ "$name" != prisme-hope ]; then
    local policy="$box/usr/share/polkit-1/actions/app.ecosysteme.$name.policy"
    mkdir -p "$(dirname "$policy")"
    {
      echo '<?xml version="1.0" encoding="UTF-8"?>'
      echo '<!DOCTYPE policyconfig PUBLIC "-//freedesktop//DTD PolicyKit Policy Configuration 1.0//EN" "http://www.freedesktop.org/standards/PolicyKit/1/policyconfig.dtd">'
      echo '<policyconfig>'
      if [ "$name" = prisme ]; then
        action app.ecosysteme.prisme.installer "Prisme veut installer une application de Prisme" auth_admin prisme
      else
        action app.ecosysteme.shield.installer "Shield veut installer ou réparer une application de Prisme" auth_admin prisme-shield
        action app.ecosysteme.shield.verifier "Shield veut vérifier que c'est bien toi" auth_self
      fi
      echo '</policyconfig>'
    } > "$policy"
  fi
  chmod -R u=rwX,go=rX "$box/usr"
  mkdir "$box/DEBIAN"
  cat > "$box/DEBIAN/control" <<CONTROL
Package: $name
Version: $version
Section: utils
Priority: optional
Architecture: amd64
Installed-Size: $(du -sk --apparent-size "$box/usr" | cut -f1)
Depends: libwebkit2gtk-4.1-0, libgtk-3-0, libsecret-1-0$2
Maintainer: Forge
Homepage: https://github.com/JimsyX/Projet-FORGE
Description: $3
 $4
CONTROL
  (cd "$box" && find usr -type f -print0 | sort -z | xargs -0 md5sum > DEBIAN/md5sums)
  dpkg-deb --build --root-owner-group -Zxz "$box" "$out/$name-ubuntu.deb" > /dev/null
}
make prisme ", pkexec, polkitd" "Ouvre et met à jour tout l'écosystème Prisme" "Installe Shield, Forge, BoréalFX et Hope, et les garde à jour."
make prisme-shield ", pkexec, polkitd, gnome-keyring" "Compte Prisme, sécurité et réparation" "Le compte reste sur cet ordinateur, chiffré, derrière deux sécurités."
make prisme-hope "" "Calendrier, tâches et épicerie" "Tout reste sur cet ordinateur, sans Internet, avec une copie de secours."
ls -l "$out"/prisme*.deb
