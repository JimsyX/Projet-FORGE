#!/usr/bin/env bash
# Aligne et signe des APK (version « release », non signée).
#
#   sign-android.sh <apk-non-signé> <apk-signé> [<apk-non-signé> <apk-signé>…]
#
# Plusieurs APK en un seul appel ont la même clé, même temporaire : Prisme, Shield et Hope se reconnaissent à elle.
#
# Variables attendues :
#   ANDROID_BUILD_TOOLS        dossier des build-tools (zipalign, apksigner)
#   ANDROID_KEYSTORE_BASE64    (facultatif) clé de signature permanente, encodée en base64
#   ANDROID_KEYSTORE_PASSWORD  mot de passe du fichier de clés (obligatoire avec la clé permanente)
#   ANDROID_KEY_ALIAS          (facultatif) nom de la clé dans le fichier, « forge » par défaut
#   ANDROID_KEY_PASSWORD       (facultatif) mot de passe de la clé, sinon celui du fichier
#
# Sans clé permanente, une clé temporaire est créée pour cette construction seulement :
# l'APK s'installe, mais une version suivante ne pourra pas le remplacer (désinstaller d'abord).
# Aucun secret n'est jamais affiché : les mots de passe passent par des variables d'environnement.
set -euo pipefail

: "${1:?APK non signé attendu}" "${2:?chemin de sortie attendu}"
[ $(($# % 2)) = 0 ] || { echo "Chaque APK non signé a besoin d'un chemin de sortie."; exit 2; }
bt="${ANDROID_BUILD_TOOLS:?ANDROID_BUILD_TOOLS doit désigner le dossier des build-tools}"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

if [ -n "${ANDROID_KEYSTORE_BASE64:-}" ]; then
  : "${ANDROID_KEYSTORE_PASSWORD:?ANDROID_KEYSTORE_PASSWORD manquant}"
  # Espaces, tabulations et retours à la ligne ajoutés par un copier-coller sont retirés.
  trim() { printf '%s' "$1" | tr -d '\r\n' | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//'; }
  if ! printf '%s' "$ANDROID_KEYSTORE_BASE64" | tr -d ' \t\r\n' | base64 -d > "$work/release.jks" 2>/dev/null; then
    echo "::error::ANDROID_KEYSTORE_BASE64 n'est pas du base64 valide : colle uniquement la longue valeur en base64 du fichier de clés, en entier."
    exit 2
  fi
  keystore="$work/release.jks"
  alias="$(trim "${ANDROID_KEY_ALIAS:-forge}")"
  export SIGN_STORE_PASS="$(trim "$ANDROID_KEYSTORE_PASSWORD")"
  export SIGN_KEY_PASS="$(trim "${ANDROID_KEY_PASSWORD:-$ANDROID_KEYSTORE_PASSWORD}")"
  mode="permanente"

  # Vérification préalable, avec un message clair (aucun secret n'est affiché).
  if ! check="$(keytool -list -keystore "$keystore" -storetype PKCS12 -storepass:env SIGN_STORE_PASS -alias "$alias" 2>&1)"; then
    case "$check" in
      *"password was incorrect"*)
        echo "::error::Le fichier de clés refuse le mot de passe. Vérifie le secret ANDROID_KEYSTORE_PASSWORD : il doit contenir uniquement le mot de passe (sans « Mot de passe : » ni guillemets). Si c'est bien le cas, c'est ANDROID_KEYSTORE_BASE64 qui ne correspond pas à ce mot de passe : recolle en entier la longue valeur en base64 du fichier de clés." ;;
      *"does not exist"*)
        echo "::error::Le fichier de clés ne contient pas de clé portant ce nom : supprime le secret ANDROID_KEY_ALIAS (le nom « forge » est alors utilisé) ou corrige-le." ;;
      *)
        echo "::error::ANDROID_KEYSTORE_BASE64 ne contient pas un fichier de clés lisible : recolle en entier la longue valeur en base64 du fichier de clés." ;;
    esac
    exit 2
  fi
else
  export SIGN_STORE_PASS="$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')"
  export SIGN_KEY_PASS="$SIGN_STORE_PASS"
  keystore="$work/temporaire.jks"
  alias="forge-temporaire"
  keytool -genkeypair -noprompt -keystore "$keystore" -storetype PKCS12 -alias "$alias" \
    -keyalg RSA -keysize 3072 -validity 365 -dname "CN=Forge (construction de test)" \
    -storepass:env SIGN_STORE_PASS -keypass:env SIGN_KEY_PASS > /dev/null
  mode="temporaire"
fi

while [ $# -gt 0 ]; do
  unsigned="$1" out="$2"
  shift 2
  mkdir -p "$(dirname "$out")"
  # Alignement sur 16 Ko : exigé pour les bibliothèques natives des appareils récents (Android 15+).
  "$bt/zipalign" -P 16 -f 4 "$unsigned" "$work/aligned.apk"
  "$bt/apksigner" sign --ks "$keystore" --ks-key-alias "$alias" \
    --ks-pass env:SIGN_STORE_PASS --key-pass env:SIGN_KEY_PASS \
    --out "$out" "$work/aligned.apk"
  rm -f "$out.idsig"
  "$bt/apksigner" verify --verbose "$out" | grep -E '^Verified using v[0-9]' || true
  "$bt/zipalign" -c -P 16 4 "$out"
done

echo "Signature : clé $mode"
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  echo "mode=$mode" >> "$GITHUB_OUTPUT"
fi
