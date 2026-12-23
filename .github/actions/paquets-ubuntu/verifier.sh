#!/usr/bin/env bash
# Vérifie les paquets gardés (voir action.yml) : verifier.sh <dossier des paquets gardés>
# apt vérifie l'empreinte de ce qu'il télécharge, mais seulement la taille de ce qui est déjà là. On ne
# garde donc que les paquets dont l'empreinte SHA-256 est dans les listes signées par Ubuntu ; les
# autres (abîmés, ou remplacés par une version plus récente) sont retirés, et apt les retélécharge.
set -euo pipefail
shopt -s nullglob
paquets=("$1"/*.deb)
[ ${#paquets[@]} -gt 0 ] || { echo "Aucun paquet gardé : première fois sur cette branche."; exit 0; }

sudo -E apt-get update -qq
connues="$(mktemp)"
apt-cache dumpavail | awk '$1 == "SHA256:" { print $2 }' | sort -u > "$connues"
retires=0
while read -r empreinte fichier; do
  grep -qxF "$empreinte" "$connues" && continue
  echo "Retiré : ${fichier##*/}"
  sudo rm -f -- "$fichier"
  retires=$((retires + 1))
done < <(sha256sum -- "${paquets[@]}")
echo "$((${#paquets[@]} - retires)) paquets gardés et vérifiés, $retires retirés."
