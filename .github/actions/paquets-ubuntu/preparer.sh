#!/usr/bin/env bash
# Prépare apt (voir action.yml) : preparer.sh <dossier des paquets gardés>
# Ne remplace jamais la vérification des paquets : seuls l'ordre des serveurs déjà déclarés sur la
# machine et le dossier de téléchargement changent.
set -euo pipefail
dossier="$1"
serveurs="${APT_SERVEURS:-/etc/apt/apt-mirrors.txt}"
reglage="${APT_REGLAGE:-/etc/apt/apt.conf.d/zz-paquets-gardes}"

mkdir -p "$dossier"
printf 'Dir::Cache::Archives "%s/";\nAPT::Keep-Downloaded-Packages "true";\n' "$dossier" | sudo tee "$reglage"
echo "machine=${ImageOS:-ubuntu}-${ImageVersion:-inconnue}" >> "${GITHUB_OUTPUT:-/dev/stdout}"

[ -s "$serveurs" ] || { echo "Pas de liste de serveurs sur cette machine : apt garde ses réglages."; exit 0; }
. /etc/os-release
# Vitesse de chacun (octets par seconde) sur un petit fichier que tous ont ; 0 s'il ne répond pas.
classement="$(
  while read -r url _; do
    [ -n "$url" ] || continue
    vitesse="$(curl -fsS -o /dev/null --connect-timeout 3 --max-time 6 -w '%{speed_download}' "${url%/}/dists/$VERSION_CODENAME/main/binary-amd64/Packages.gz" 2>/dev/null || true)"
    printf '%s %s\n' "${vitesse:-0}" "$url"
  done < "$serveurs" | sort -s -t ' ' -k1,1 -rn
)"
echo "$classement" | awk '{ printf "%6d Ko/s  %s\n", $1 / 1000, $2 }'
echo "$classement" | awk '{ printf "%s\tpriority:%d\n", $2, NR }' | sudo tee "$serveurs" > /dev/null
