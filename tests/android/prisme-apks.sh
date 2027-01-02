#!/usr/bin/env bash
# Les versions d'essai de Prisme, Shield et Hope, pour tests/android/prisme.ts :
#
#   ANDROID_BUILD_TOOLS=… bash tests/android/prisme-apks.sh <dossier>
#
# Elles lisent les mises à jour sur l'ordinateur de l'essai, et sont signées par des clés jetables, jamais par la
# vraie : aucun secret n'est lu ici.
set -euo pipefail
mkdir -p "${1:?dossier attendu}"
out="$(cd "$1" && pwd)"
unset ANDROID_KEYSTORE_BASE64 ANDROID_KEYSTORE_PASSWORD
cd "$(dirname "$0")/../.."
sign=apps/forge-desktop/scripts/sign-android.sh
built=apps/prisme-android/app/build/outputs/apk
gradle() { (cd apps/prisme-android && ./gradlew --no-daemon -q "$@"); }
unsigned() { echo "$built/$1/release/app-$1-release-unsigned.apk"; }

gradle assembleRelease -Pprisme.source=http://127.0.0.1:8099/ -Pprisme.versionCode=1
mkdir -p "$out/brut"
for app in prisme shield hope; do cp "$(unsigned "$app")" "$out/brut/$app.apk"; done
gradle assembleHopeRelease -Pprisme.versionCode=2
bash "$sign" "$out/brut/prisme.apk" "$out/prisme.apk" "$out/brut/shield.apk" "$out/shield.apk" \
  "$out/brut/hope.apk" "$out/hope.apk" "$(unsigned hope)" "$out/hope-2.apk"
# La même Hope, signée par quelqu'un d'autre.
bash "$sign" "$(unsigned hope)" "$out/hope-faux.apk"
