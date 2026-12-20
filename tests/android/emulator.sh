#!/usr/bin/env bash
# 14h · critère de sortie, sur un émulateur Android (CI, .github/workflows/android.yml) :
# « Un APK publié depuis Android s'installe et se lance ».
#
# 1. Le code de publication de Forge (forge-apk, en Rust, compilé pour Android) tourne sur
#    l'appareil même : il range le jeu d'essai dans le lecteur modèle et signe l'APK.
# 2. L'APK est installé et lancé ; le journal du téléphone dit « prêt », et la capture d'écran
#    montre le cube rouge et la boule bleue du jeu.
# 3. « Retour » ferme le jeu.
# 4. Une nouvelle version, publiée avec la même clé (gardée dans un fichier, comme dans le
#    coffre-fort), s'installe par-dessus la première.
# 5. Boreal pour Android s'installe et ouvre sa ludothèque.
#
# Variables : FORGE_TEST_BIN (l'essai de publication compilé pour Android), LECTEUR (le lecteur
# modèle), JEU (le jeu .forgejeu), BOREAL_APK, OUT (dossier des captures et journaux),
# ANDROID_BUILD_TOOLS (apksigner, aapt2).
set -euo pipefail
# Avec pipefail, « … | grep -q » peut échouer alors que grep a trouvé (le premier programme est
# coupé) : ici, grep lit toujours tout (> /dev/null) au lieu de -q.
: "${FORGE_TEST_BIN:?}" "${LECTEUR:?}" "${JEU:?}" "${BOREAL_APK:?}" "${OUT:?}" "${ANDROID_BUILD_TOOLS:?}"
mkdir -p "$OUT"
dev=/data/local/tmp/forge

adb wait-for-device
adb shell getprop ro.build.version.release | sed 's/^/Android /'
adb shell "rm -rf $dev && mkdir -p $dev"
adb push "$FORGE_TEST_BIN" "$dev/publier" > /dev/null
adb push "$LECTEUR" "$dev/lecteur-modele.apk" > /dev/null
adb push "$JEU" "$dev/jeu.forgejeu" > /dev/null
adb shell chmod 755 "$dev/publier"

# Publie le jeu sur l'appareil (version $1) ; l'APK reste dans $dev/jeu-$1.apk.
publish() {
  local version=$1 log="$OUT/publication-$1.txt"
  adb shell "cd $dev && FORGE_CLE=$dev/cle-essai FORGE_VERSION=$version FORGE_LECTEUR_IN=$dev/lecteur-modele.apk FORGE_JEU_IN=$dev/jeu.forgejeu FORGE_APK_OUT=$dev/jeu-$version.apk ./publier --ignored --exact vrai_lecteur --nocapture" | tr -d '\r' | tee "$log"
  grep "test result: ok. 1 passed" "$log" > /dev/null
  adb pull "$dev/jeu-$version.apk" "$OUT/jeu-$version.apk" > /dev/null
  # Les outils officiels d'Android vérifient l'APK fait sur le téléphone.
  "$ANDROID_BUILD_TOOLS/apksigner" verify --verbose --min-sdk-version 24 "$OUT/jeu-$version.apk" > "$OUT/apksigner-$version.txt"
  grep "Verified using v2 scheme (APK Signature Scheme v2): true" "$OUT/apksigner-$version.txt" > /dev/null
  "$ANDROID_BUILD_TOOLS/zipalign" -c -P 16 4 "$OUT/jeu-$version.apk"
}

# Attend une ligne du journal du lecteur (étiquette ForgeLecteur), 90 secondes au plus.
wait_log() {
  local text=$1
  local log
  for _ in $(seq 1 90); do
    log="$(adb logcat -d -s ForgeLecteur:V | tr -d '\r')"
    if grep -a -F "$text" <<< "$log" > /dev/null; then return 0; fi
    if grep -a -F "forge-lecteur: échec" <<< "$log" > /dev/null; then break; fi
    sleep 1
  done
  adb logcat -d -s ForgeLecteur:V chromium:V | tail -50
  echo "Ligne attendue absente du journal : $text"
  return 1
}

launch() {
  local package=$1
  adb logcat -c
  activity="$(adb shell cmd package resolve-activity --brief "$package" | tr -d '\r' | tail -1)"
  echo "Lancement : $activity"
  adb shell am start -W -n "$activity" > /dev/null
}

focused() { adb shell dumpsys activity activities | tr -d '\r' | grep -m1 -E "topResumedActivity|mResumedActivity" || true; }

echo "== 1. Publication sur l'appareil (version 1.2.3)"
publish 1.2.3
package="$(sed -n 's/^forge-apk: package=\([^ ]*\) .*/\1/p' "$OUT/publication-1.2.3.txt")"
test -n "$package"

echo "== 2. Installation et lancement de $package"
adb shell pm install "$dev/jeu-1.2.3.apk"
adb shell dumpsys package "$package" | tr -d '\r' | grep -E "versionCode=1002003|versionName=1.2.3"
launch "$package"
wait_log "forge-lecteur: prêt"
adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee "$OUT/journal-jeu.txt"
sleep 3
adb exec-out screencap -p > "$OUT/jeu-1.2.3.png"
adb shell dumpsys window displays | tr -d '\r' | grep -m1 -oE "mCurrentRotation=[^ ]+|cur=[0-9]+x[0-9]+" || true
node --experimental-transform-types tests/android/check-screen.ts "$OUT/jeu-1.2.3.png"

echo "== 3. « Retour » ferme le jeu"
adb shell input keyevent KEYCODE_BACK
sleep 2
if focused | grep -F "$package" > /dev/null; then echo "Le jeu est resté ouvert après « retour »."; focused; exit 1; fi

echo "== 4. Mise à jour 1.2.4, même clé : installée par-dessus"
publish 1.2.4
grep -F "package=$package " "$OUT/publication-1.2.4.txt" > /dev/null
adb shell pm install -r "$dev/jeu-1.2.4.apk"
adb shell dumpsys package "$package" | tr -d '\r' | grep "versionName=1.2.4"
launch "$package"
wait_log "forge-lecteur: prêt"

echo "== 5. Boreal pour Android"
adb install -r "$BOREAL_APK"
launch app.ecosysteme.boreal
wait_log "forge-lecteur: ludothèque prête"
sleep 2
adb exec-out screencap -p > "$OUT/boreal.png"

# La clé d'essai ne quitte pas l'émulateur, et on l'efface.
adb shell "rm -f $dev/cle-essai"
echo "Tout est vérifié sur l'émulateur."
