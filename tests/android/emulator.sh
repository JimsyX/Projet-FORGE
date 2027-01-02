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
#    5 bis. 15-1 : un jeu web, ajouté au doigt, s'y joue et garde sa progression ; puis (B2, B3) un jeu Flash, un jeu LÖVE et un projet Scratch.
#    5 ter. 15-1e : dans Forge installé, le même jeu devient un projet et se joue dans son écran à part.
#    5 ter (suite). 16-2 : Forge envoie ce jeu à son application installée (tests/android/receveur), et le sait.
#    5 ter bis. 14q-3b : dans Forge installé, un personnage se crée (son visage modelé d'un vrai doigt, son corps
#    en direct), et il est toujours là quand Forge est rouvert.
#    5 quater. 15-2 · critère de sortie : le même jeu, publié sur l'appareil, est une application à part
#    entière. Elle garde sa partie quand on la ferme, et une nouvelle version la reprend.
# 6. 14i · critère de sortie : le jeu des trois pièces (des règles, sans code), publié en mise à
#    jour 1.3.0, se gagne au doigt sur la croix : le journal dit le même score et la même fin que
#    dans le navigateur (« partie : Score=3 · fin : gagné (Gagné !) »).
# 7. 14j · critère de sortie : la scène de référence de la physique (mise à jour 1.4.0) se joue
#    seule et finit avec la même empreinte qu'en Rust natif et que dans le navigateur ; puis le jeu
#    des sons (1.5.0) décode ses sons sur le téléphone et va jusqu'au bout, sans erreur.
#    7 ter. 14p : la scène de référence des ennemis (1.5.1 : poursuivre, fuir, faire sa ronde) finit elle
#    aussi avec le même compte et la même empreinte.
#    7 quater. 14p-2 : celle des apparitions et du hasard (1.5.2) aussi : le téléphone tire au sort comme le
#    moteur natif.
# 8. 14k-2 · critère de sortie : le jeu du début, avec le style « crayonné » choisi dans Forge (mise
#    à jour 1.6.0), est dessiné sur du papier sur le téléphone aussi, à l'écran et en photo.
# 9. 14k-3 · critère de sortie : le même jeu, le cube en lave et la boule en eau (mise à jour 1.7.0),
#    montre ses matières sur le téléphone aussi, à l'écran et en photo.
# 10. 14k-3b · critère de sortie : le même jeu, le cube en damier (une matière faite soi-même, mise à
#    jour 1.8.0), le montre sur le téléphone aussi, à l'écran et en photo.
# 11. 14n-1 · critère de sortie : un jeu à trois niveaux (mise à jour 1.9.0) se joue au doigt jusqu'au
#    bout : « Suivant » passe d'un niveau à l'autre sans relancer le jeu, et le score continue.
# 12. 14n-2 · critère de sortie : le même jeu avec un record (mise à jour 2.0.0) retrouve la partie de la
#    version d'avant ; puis, arrêté de force juste après une victoire, il se reprend au niveau atteint,
#    avec le score de son début, et le record est battu.
# 13. 14n-3 · critère de sortie : le même jeu (mise à jour 2.1.0) se joue en entier à la manette. Elle est
#    branchée au niveau du système (uinput), comme une vraie : Android et la WebView la reconnaissent.
#    Le jeu se met en pause au doigt, à la manette, et tout seul quand une autre application passe devant.
# 14. 14l-3 · critère de sortie : le jeu tiré du fichier Google Play (AAB) fait par Forge, par l'outil
#    officiel de Google, s'installe à côté de l'APK, se lance, et montre l'icône du jeu dans les réglages du
#    téléphone. La clé Google Play et le fichier se font aussi sur l'appareil même. 14l-3b : son écran de
#    pause, ouvert au doigt, dit ce que le jeu fait des données du joueur.
# 15. 14o-2 · critère de sortie : en pleine partie, l'appareil se déplie, se tourne, partage son écran avec
#    une autre application, puis se replie. Le jeu remplit la place qu'il a, le doigt y touche ce qu'il voit,
#    et c'est toujours la même partie : ni la page ni le moteur ne redémarrent.
#
# Variables : FORGE_TEST_BIN (l'essai de publication compilé pour Android), LECTEUR (le lecteur
# modèle), JEU (le jeu .forgejeu), ICONE (son icône), LECTEUR_GOOGLE (le complément Google Play du lecteur),
# JEU_GOOGLE (l'application tirée du fichier Google Play), JEU_WEB (un jeu web en .zip),
# JEU_WEB_RANGE (le même, rangé par Forge pour être publié), BOREAL_APK, FORGE_APK (Forge, construit pour
# l'émulateur), MODELE_ESSAI (un petit modèle d'IA de LiteRT-LM), OUT (dossier des captures et journaux),
# ANDROID_BUILD_TOOLS (apksigner, aapt2).
set -Eeuo pipefail
# Avec pipefail, « … | grep -q » peut échouer alors que grep a trouvé (le premier programme est
# coupé) : ici, grep lit toujours tout (> /dev/null) au lieu de -q.
: "${ICONE:?}" "${LECTEUR_GOOGLE:?}" "${JEU_GOOGLE:?}" "${JEU_WEB:?}" "${JEU_WEB_RANGE:?}" "${FORGE_APK:?}" "${MODELE_ESSAI:?}"
: "${FORGE_TEST_BIN:?}" "${LECTEUR:?}" "${JEU:?}" "${BOREAL_APK:?}" "${OUT:?}" "${ANDROID_BUILD_TOOLS:?}"
mkdir -p "$OUT"
dev=/data/local/tmp/forge

# Chaque commande envoyée au téléphone a une limite de temps (tests/android/bin/adb) : sans réponse, elle est
# coupée et nommée. « ADB_LIMITE=30 adb … » change la limite d'une commande.
ADB_REEL="$(command -v adb)"
ADB_COUPEES="$OUT/adb-sans-reponse.txt"
export ADB_REEL ADB_COUPEES PATH="$PWD/tests/android/bin:$PATH"
: > "$ADB_COUPEES"

adb wait-for-device
adb shell getprop ro.build.version.release | sed 's/^/Android /'
adb shell "rm -rf $dev && mkdir -p $dev"
adb push "$FORGE_TEST_BIN" "$dev/publier" > /dev/null
adb push "$LECTEUR" "$dev/lecteur-modele.apk" > /dev/null
adb push "$JEU" "$dev/jeu.forgejeu" > /dev/null
adb push "$ICONE" "$dev/icone.png" > /dev/null
adb push "$LECTEUR_GOOGLE" "$dev/lecteur-google.bin" > /dev/null
node --experimental-transform-types tests/android/make-game.ts "$OUT/pieces.forgejeu" pieces
adb push "$OUT/pieces.forgejeu" "$dev/pieces.forgejeu" > /dev/null
for game in physique meute averse traversee parade balade rencontre montee concert crayonne matieres recette aventure record; do
  node --experimental-transform-types tests/android/make-game.ts "$OUT/$game.forgejeu" "$game"
  adb push "$OUT/$game.forgejeu" "$dev/$game.forgejeu" > /dev/null
done
# L'empreinte de la scène de référence (packages/engine/test/physics.ts, engine-scene : REFERENCE_PRINT).
print="$(node --experimental-transform-types -e "import('./packages/engine/test/physics.ts').then((m) => console.log(m.PHYSICS_PRINT))")"
[ -n "$print" ]
# La même chose pour la scène de référence des ennemis (14p) : toute la ligne attendue.
steered="$(node --experimental-transform-types -e "import('./tests/android/steer-game.ts').then((m) => console.log(m.STEER_END))")"
[ -n "$steered" ]
# Et pour celle des apparitions et du hasard (14p-2).
appeared="$(node --experimental-transform-types -e "import('./tests/android/appear-game.ts').then((m) => console.log(m.APPEAR_END))")"
[ -n "$appeared" ]
# Et pour celle de la vue de côté (14p-3).
crossed="$(node --experimental-transform-types -e "import('./tests/android/side-game.ts').then((m) => console.log(m.SIDE_END))")"
[ -n "$crossed" ]
# Et pour celle des personnages animés (14p-4).
paraded="$(node --experimental-transform-types -e "import('./tests/android/lively-game.ts').then((m) => console.log(m.LIVELY_END))")"
[ -n "$paraded" ]
# Et pour celle des vrais corps, à squelette (14q).
strolled="$(node --experimental-transform-types -e "import('./tests/android/human-game.ts').then((m) => console.log(m.HUMAN_END))")"
[ -n "$strolled" ]
# Et pour celle des visages (14q-2).
met="$(node --experimental-transform-types -e "import('./tests/android/face-game.ts').then((m) => console.log(m.FACE_END))")"
[ -n "$met" ]
# Et pour celle de la marche (14q-4).
climbed="$(node --experimental-transform-types -e "import('./tests/android/gait-game.ts').then((m) => console.log(m.GAIT_END))")"
[ -n "$climbed" ]
adb shell chmod 755 "$dev/publier"
# La première fois qu'une application passe en plein écran, Android montre une fois le message
# « Affichage en plein écran — balayez vers le bas pour quitter » (le joueur appuie sur « OK ») ; ici
# il cacherait le jeu sur la capture : on le dit déjà vu.
adb shell settings put secure immersive_mode_confirmations confirmed
# Le journal d'Android est petit et tourne en rond : à l'étape 12, il avait déjà perdu les lignes du jeu,
# arrêté 20 secondes plus tôt (vu sur la CI, 14n-2). On lui donne de la place.
adb logcat -G 16M || echo "(Journal d'Android : taille inchangée.)"
adb logcat -g | tr -d '\r' | head -3 || true
# « Démarré » ne veut pas dire « au calme » : on laisse Android finir d'annoncer son démarrage à toutes ses
# applications (2 minutes au plus), sinon l'écran d'accueil lui-même peut ne plus répondre.
timeout 120 adb shell am wait-for-broadcast-idle > /dev/null 2>&1 || echo "(Android est encore occupé : on continue.)"

# Publie le jeu sur l'appareil (version $1, jeu $2, par défaut celui des formes, autres réglages $3) ; l'APK
# reste dans $dev/jeu-$1.apk.
publish() {
  local version=$1 game=${2:-$dev/jeu.forgejeu} log="$OUT/publication-$1.txt"
  adb shell "cd $dev && FORGE_CLE=$dev/cle-essai FORGE_VERSION=$version FORGE_LECTEUR_IN=$dev/lecteur-modele.apk FORGE_JEU_IN=$game FORGE_ICONE_IN=$dev/icone.png FORGE_APK_OUT=$dev/jeu-$version.apk ${3:-} ./publier --ignored --exact vrai_lecteur --nocapture" | tr -d '\r' | tee "$log"
  grep "test result: ok. 1 passed" "$log" > /dev/null
  adb pull "$dev/jeu-$version.apk" "$OUT/jeu-$version.apk" > /dev/null
  # Les outils officiels d'Android vérifient l'APK fait sur le téléphone.
  "$ANDROID_BUILD_TOOLS/apksigner" verify --verbose --min-sdk-version 24 "$OUT/jeu-$version.apk" > "$OUT/apksigner-$version.txt"
  grep "Verified using v2 scheme (APK Signature Scheme v2): true" "$OUT/apksigner-$version.txt" > /dev/null
  "$ANDROID_BUILD_TOOLS/zipalign" -c -P 16 4 "$OUT/jeu-$version.apk"
}

# Attend une ligne du journal du lecteur (étiquette ForgeLecteur ; ForgeJeu dans Forge installé), 90 secondes au plus.
wait_log() {
  local text=$1
  local log
  for _ in $(seq 1 90); do
    log="$(adb logcat -d -s ForgeLecteur:V ForgeJeu:V | tr -d '\r')"
    if grep -a -F "$text" <<< "$log" > /dev/null; then return 0; fi
    if grep -a -F "forge-lecteur: échec" <<< "$log" > /dev/null; then break; fi
    sleep 1
  done
  adb logcat -d -s ForgeLecteur:V ForgeJeu:V chromium:V | tail -50
  echo "Ligne attendue absente du journal : $text"
  # Le jeu est-il encore là ? (Sinon, son processus est mort : la raison est plus bas, au diagnostic.)
  if [ -n "${package:-}" ] && ! adb shell pidof "$package" > /dev/null 2>&1; then
    echo "Le jeu ne tourne plus : son processus s'est arrêté."
    if killed_with_gms; then echo "Raison : Android l'a arrêté avec les services Google (com.google.android.gms), qui se sont arrêtés d'eux-mêmes."; fi
  fi
  return 1
}

# Android arrête aussi les applications qui se servent d'un processus qui meurt. Sur l'émulateur, les
# services Google (com.google.android.gms) s'arrêtent parfois d'eux-mêmes dans les minutes qui suivent
# le démarrage ; la WebView du jeu leur demande une police (FontsProvider), et Android arrête alors le
# jeu avec eux (« depends on provider … in dying proc com.google.android.gms »). Ce n'est pas le jeu qui
# a échoué. Vu deux fois sur la CI (14j), à des étapes différentes.
killed_with_gms() {
  adb logcat -d | tr -d '\r' | grep -a -F "Killing " | grep -a -F ":$package/" | grep -a -F "depends on provider" | grep -a -F "in dying proc com.google.android.gms" > /dev/null
}

# Lance le jeu et attend $1 dans son journal. Une seule relance, et seulement si Android a arrêté le jeu
# avec les services Google (ci-dessus) : toute autre panne reste une panne.
play_until() {
  local text=$1
  launch "$package"
  if wait_log "$text"; then return 0; fi
  if ! killed_with_gms; then return 1; fi
  echo "⚠ Android a arrêté le jeu avec les services Google, qui se sont arrêtés d'eux-mêmes : ce n'est pas le jeu qui a échoué. Nouvel essai (une seule fois)."
  launch "$package"
  wait_log "$text"
}

launch() {
  local package=$1
  adb logcat -c
  activity="$(adb shell cmd package resolve-activity --brief "$package" | tr -d '\r' | tail -1)"
  echo "Lancement : $activity"
  open_screen -n "$activity"
}

# Ouvre un écran, et attend qu'Android annonce qu'il est ouvert (« am start -W »). Cette attente-là n'a pas de
# limite dans Android : si l'annonce se perd, elle dure toujours. On la coupe à 60 s (5 d'habitude) et on
# continue : chaque ouverture est suivie d'un contrôle de ce qui est vraiment là (journal du jeu ou image).
open_screen() {
  local code=0
  ADB_LIMITE=60 adb shell am start -W "$@" > /dev/null || code=$?
  [ "$code" = 124 ] || return "$code"
  echo "⚠ Android n'a pas annoncé l'ouverture de l'écran : on regarde s'il est là quand même."
}

focused() { adb shell dumpsys activity activities | tr -d '\r' | grep -m1 -E "topResumedActivity|mResumedActivity" || true; }

# Ce qu'Android voit à l'écran (XML). Son outil, uiautomator, plante parfois tout seul en se fermant (« Bad
# file descriptor », vu sur la CI, 14n-2, sur un jeu qui s'affichait bien) : trois essais, et chacun part
# d'un fichier vide, pour ne jamais relire l'écran d'avant. C'est l'instrument qu'on relance, pas le jeu.
screen_xml() {
  local xml
  for _ in 1 2 3; do
    adb shell ": > /sdcard/ecran.xml" || true
    if ADB_LIMITE=30 adb shell uiautomator dump /sdcard/ecran.xml > /dev/null 2>&1; then
      xml="$(adb shell cat /sdcard/ecran.xml | tr -d '\r')" || xml=""
      if grep -a -F "<hierarchy" <<< "$xml" > /dev/null; then
        printf '%s\n' "$xml"
        return 0
      fi
    fi
    # Resté bloqué sur le téléphone, il empêcherait l'essai suivant : Android n'en accepte qu'un à la fois.
    adb shell "pkill -f '[c]om.android.commands.uiautomator'" > /dev/null 2>&1 || true
    echo "(L'outil d'Android qui décrit l'écran n'a pas répondu : nouvel essai.)" >&2
    sleep 1
  done
  echo "L'outil d'Android qui décrit l'écran (uiautomator) a échoué trois fois." >&2
  return 1
}

# Un texte est-il à l'écran ? Rend son milieu, « x y » ($1 : une expression, cherchée dans les textes et les
# descriptions ; la page d'une WebView y est aussi).
find_text() {
  local xml box
  xml="$(screen_xml)" || return 1
  box="$(grep -oE '<node [^>]*>' <<< "$xml" | grep -a -E "(text|content-desc)=\"[^\"]*($1)" | grep -oE 'bounds="[^"]*"' | head -1 | tr -c '0-9\n' ' ')" || return 1
  # shellcheck disable=SC2086
  set -- $box
  [ $# = 4 ] || return 1
  echo "$((($1 + $3) / 2)) $((($2 + $4) / 2))"
}

# Touche ce texte, en l'attendant ($2 essais, 15 par défaut).
tap_text() {
  local wanted=$1 at
  for _ in $(seq 1 "${2:-15}"); do
    if at="$(find_text "$wanted")"; then
      echo "« $wanted » touché en $at"
      # shellcheck disable=SC2086
      adb shell input tap $at
      return 0
    fi
    sleep 1
  done
  echo "« $wanted » n'est pas à l'écran."
  return 1
}

# Attend ce texte, sans le toucher ($2 essais) : le doigt, posé sur un message proche du menu du bas, changeait de page.
wait_text() {
  local wanted=$1 at
  for _ in $(seq 1 "$2"); do
    if at="$(find_text "$wanted")"; then
      echo "« $wanted » à l'écran en $at"
      return 0
    fi
    sleep 1
  done
  echo "« $wanted » n'est pas à l'écran."
  return 1
}

# Touche ce texte dans une page longue : on fait défiler avec le doigt jusqu'à le voir, loin des bords (le menu
# de Forge est en bas). Au bout de la page, il ne monte plus : on le touche là où il est, s'il est au-dessus du
# menu (15 % du bas). Un bouton posé tout en bas passait à 2 points près, puis plus du tout (14p-1).
scroll_and_tap() {
  local wanted=$1 at height y before=""
  height="$(adb shell wm size | tr -d '\r' | grep -oE '[0-9]+$' | tail -1)"
  for _ in $(seq 1 30); do
    at="$(find_text "$wanted")" || at=""
    y="${at#* }"
    if [ -n "$at" ] && [ "$y" -gt $((height / 10)) ] && { [ "$y" -lt $((height * 4 / 5)) ] || { [ "$at" = "$before" ] && [ "$y" -lt $((height * 17 / 20)) ]; }; }; then
      echo "« $wanted » touché en $at"
      # shellcheck disable=SC2086
      adb shell input tap $at
      return 0
    fi
    before=$at
    adb shell input swipe 540 $((height * 7 / 10)) 540 $((height * 9 / 20)) 400
    sleep 1
  done
  echo "« $wanted » n'est pas à l'écran, même en faisant défiler la page (vu en dernier : ${before:-nulle part})."
  return 1
}

# Choisit le jeu web d'essai (ou $1) dans l'écran « choisir un fichier » d'Android, ouvert par le bouton $2. Le fichier
# est dans « Récents », la première liste ; sur une machine lente, elle se remplit après son ouverture : on l'attend.
# Sinon : « Téléchargements », par le menu ; et Android demande parfois d'abord avec quelle application choisir.
# Vu une fois sur la CI (n°71) : cette liste-là restait vide, même des fichiers déjà choisis, et y rester ne changeait
# rien. On ferme alors cet écran d'Android et on le rouvre, comme le ferait le joueur.
pick_web_game() {
  local wanted="${1:-essai-web[.]zip}" opener="${2:-＋ Ajouter un jeu}" round
  for round in 1 2 3; do
    if [ "$round" -gt 1 ]; then
      echo "La liste d'Android n'a pas le fichier. Ceux qu'il connaît : $(known_downloads). On rouvre « choisir un fichier » (essai $round sur 3)."
      close_picker
      scroll_and_tap "$opener" || return 1
    fi
    if tap_text "$wanted" 6; then return 0; fi
    tap_text 'Files"' 1 || { tap_text "Show roots" 1 && sleep 1 && tap_text "Downloads" 2; } || true
    if tap_text "$wanted" 6; then return 0; fi
  done
  return 1
}
# Les fichiers qu'Android a recensés dans « Téléchargements ».
known_downloads() {
  adb shell content query --uri content://media/external/downloads --projection _display_name 2> /dev/null | tr -d '\r' | grep -oE '_display_name=.*' | cut -d= -f2 | paste -sd ' ' || true
}
# Ferme les écrans d'Android ouverts par-dessus l'application (« retour », cinq fois au plus : le menu, un dossier, la liste).
close_picker() {
  for _ in 1 2 3 4 5; do
    focused | grep -E "documentsui|intentresolver|photopicker" > /dev/null || return 0
    adb shell input keyevent KEYCODE_BACK || true
    sleep 1
  done
}

# Le cadre de la page du jeu : « gauche haut droite bas », en pixels.
webview_bounds() {
  local xml
  xml="$(screen_xml)" || return 1
  grep -o 'class="android.webkit.WebView"[^>]*' <<< "$xml" | grep -o 'bounds="[^"]*"' | head -1 | tr -c '0-9\n' ' '
}

# En cas d'échec : ce qui est devant, les textes à l'écran, et les messages de la WebView.
diagnose() {
  trap - ERR
  echo "== Diagnostic"
  # Les commandes coupées par leur limite, et si le téléphone répond encore : sinon, rien à lui demander.
  if [ -s "$ADB_COUPEES" ]; then cat "$ADB_COUPEES"; fi
  export ADB_LIMITE=20
  if ! adb shell echo "Le téléphone simulé répond."; then
    echo "Le téléphone simulé ne répond plus du tout : l'émulateur est figé, le journal du jeu n'est plus lisible."
    return 0
  fi
  focused
  adb shell dumpsys window | tr -d '\r' | grep -m2 -E "mCurrentFocus|mFocusedApp" || true
  if screen_xml > "$OUT/ecran.xml"; then
    grep -oE '(text|content-desc|class|package)="[^"]+"' "$OUT/ecran.xml" | sort | uniq -c | sort -rn | head -40 || true
  fi
  # La forme de l'écran, et la place qu'y ont les fenêtres (étape 15).
  adb shell "wm size; wm density; dumpsys window windows" | tr -d '\r' | grep -a -E "^(Physical|Override)|Window #| frame=" | cut -c1-220 | sed -n 1,40p || true
  adb logcat -d | tr -d '\r' | grep -a -E "ForgeLecteur|ForgeJeu|chromium|cr_Aw|AndroidRuntime|FATAL" | grep -a -v Cronet | tail -80 || true
  # Qui a fermé quoi : le journal des écrans dit la raison d'une tâche retirée (« remove task », vu en B4, sans explication).
  echo "== Diagnostic : écrans ouverts et fermés"
  adb logcat -d -b events | tr -d '\r' | grep -a -E "wm_(task_removed|finish_activity|create_activity|restart_activity|task_to_front)|am_(kill|proc_died|low_memory|crash|anr)" | tail -40 || true
  # Un processus mort : plantage natif (libc, crash_dump, DEBUG), mémoire (lmkd), ou ce qu'en dit
  # Android (ActivityManager). Le journal complet est rangé avec les captures.
  echo "== Diagnostic : processus arrêtés, plantages, mémoire"
  adb logcat -d | tr -d '\r' | grep -a -E "Fatal signal|crash_dump|DEBUG +:|libc +:|lmkd|lowmemorykiller|has died|died|Killing|ANR in|EGL|gralloc|goldfish|libGLES" | tail -60 || true
  adb shell cat /proc/meminfo | tr -d '\r' | head -3 || true
  if [ -f "$OUT/manette.txt" ]; then
    echo "== Diagnostic : la manette (étape 13)"
    head -c 2000 "$OUT/manette.txt"
    adb shell dumpsys input | tr -d '\r' | grep -a -A 14 -F "Manette Forge" | head -40 || true
  fi
  # Un journal trop bavard efface ses vieilles lignes : qui écrit le plus, et depuis quand il se souvient.
  echo "== Diagnostic : le journal lui-même"
  adb logcat -d -b main -v brief | tr -d '\r' | cut -d'(' -f1 | sort | uniq -c | sort -rn | head -8 || true
  adb logcat -d -b main | tr -d '\r' | sed -n 2p || true
  adb logcat -d > "$OUT/journal-complet.txt" 2>&1 || true
}
trap diagnose ERR

# Sur un émulateur chargé, Android peut dire qu'une AUTRE application ne répond pas (vu sur la CI :
# « Pixel Launcher isn't responding ») ; son message couvre le jeu. Comme le ferait le joueur, on touche
# « Attendre ». Si c'est le jeu qui ne répond pas, c'est une panne : on n'y touche pas.
cleared=0
clear_dialogs() {
  local xml button
  cleared=0
  for _ in 1 2 3; do
    xml="$(screen_xml)" || return 0
    button="$(grep -oE '<node [^>]*resource-id="android:id/aerr_wait"[^>]*>' <<< "$xml" | grep -oE 'bounds="[^"]*"' | head -1 | tr -c '0-9\n' ' ' || true)"
    [ -n "$button" ] || return 0
    if adb logcat -d | tr -d '\r' | grep -a -F "ANR in $package" > /dev/null; then
      echo "Le jeu lui-même ne répond pas."
      return 1
    fi
    echo "⚠ Android dit : $(grep -oE 'text="[^"]+"' <<< "$xml" | head -1). Ce n'est pas le jeu : « Attendre »."
    # shellcheck disable=SC2086
    set -- $button
    adb shell input tap $((($1 + $3) / 2)) $((($2 + $4) / 2)) || return 1
    cleared=1
    sleep 2
  done
}

# 📷 Photo : touche le bouton (en bas à droite du jeu, qui remplit la WebView), puis
# récupère la photo rangée dans « Images/<nom du jeu> ». La photo est dessinée par le moteur hors
# écran : elle montre ce que le moteur dessine, même si l'affichage à l'écran avait un défaut.
take_photo() {
  local shot=$1 x y file=""
  adb shell rm -rf /sdcard/Pictures/* > /dev/null 2>&1 || true
  read -r x y <<< "$(photo_point)"
  [ -n "$y" ] || return 1
  echo "📷 touché en $x,$y"
  adb shell input tap "$x" "$y" || return 1
  # Un peu plus que la patience du moteur (30 s) : s'il renonce, son message est à l'écran.
  for _ in $(seq 1 40); do
    file="$(adb shell "find /sdcard/Pictures -name '*.png'" 2> /dev/null | tr -d '\r' | head -1)"
    [ -n "$file" ] && break
    sleep 1
  done
  [ -n "$file" ] || { echo "Aucune photo dans Images."; return 1; }
  echo "Photo : $file"
  sleep 1
  adb exec-out "cat '$file'" > "$shot" || return 1
  node --experimental-transform-types tests/android/check-screen.ts "$shot" --dump "${@:2}"
}

# Ce que l'appareil cache sur les bords du jeu (la caméra), dit par la page : « haut droite bas gauche », en px CSS.
edges() { adb logcat -d -s ForgeLecteur:V | tr -d '\r' | sed -n 's/.*forge-lecteur: bords : //p' | tail -1; }

# Un point de l'écran de jeu : $1 × sa largeur + $2 px CSS, $3 × sa hauteur + $4 px CSS (un pixel CSS vaut
# densité/160 pixels). La page ne se voit pas d'ici, mais le jeu remplit toute la WebView (14o) ; compté
# depuis un bord (0 ou 1), un point s'écarte de la caméra comme les boutons du jeu (14o-2). Les mêmes
# points sont vérifiés dans le navigateur (tests/e2e/play.engine.spec.ts et levels.engine.spec.ts).
game_point() {
  local bounds density hidden
  hidden="$(edges)"
  [ -n "$hidden" ] || { echo "Le jeu n'a pas dit ses bords." >&2; return 1; }
  bounds="$(webview_bounds)" || bounds=""
  density="$(adb shell wm density | tr -d '\r' | grep -oE '[0-9]+' | tail -1)"
  [ -n "$bounds" ] && [ -n "$density" ] || { echo "WebView introuvable à l'écran." >&2; return 1; }
  awk -v b="$bounds" -v d="$density" -v h="$hidden" -v fx="$1" -v dx="$2" -v fy="$3" -v dy="$4" 'BEGIN {
    gsub(/^ +| +$/, "", b); split(b, v, " +"); split(h, e, " "); px = d / 160;
    dx += fx == 0 ? e[4] : fx == 1 ? -e[2] : 0; dy += fy == 0 ? e[1] : fy == 1 ? -e[3] : 0;
    printf "%d %d\n", v[1] + fx * (v[3] - v[1]) + dx * px, v[2] + fy * (v[4] - v[2]) + dy * px }'
}
# Le bouton 📷 : à 0,6 rem du coin bas droit, environ 44 × 32 px CSS.
photo_point() { game_point 1 -31.6 1 -25.6; }
# La croix (14i) : 132 px CSS, à 16 px du coin bas gauche de l'écran (packages/engine/src/play-ui.ts) ; le
# doigt se pose à droite, à 90 % du rayon.
pad_point() { game_point 0 141.4 1 -82; }
# « Suivant » (14n-1) : en bas au milieu dans un niveau sans fin ; au milieu de l'écran de fin sinon.
next_point() { game_point 0.5 0 1 -32; }
end_next_point() { game_point 0.5 0 0.5 0; }
# Le premier bouton de l'écran d'ouverture d'un jeu déjà commencé (14n-2 : « Continuer », ou « Recommencer
# du début » si le jeu était fini) est presque au milieu : 3 px plus haut, le point est dedans avec ou sans
# la ligne du record (vérifié dans tests/e2e/saves.engine.spec.ts).
opening_point() { game_point 0.5 0 0.5 -3; }

# Regarde l'écran du jeu, avec les options de check-screen.ts s'il y en a (le rendu se fait sans carte graphique : on lui laisse un peu de temps).
check_game_screen() {
  local shot=$1
  for attempt in 1 2 3 4; do
    adb exec-out screencap -p > "$shot"
    if [ "$attempt" = 4 ]; then
      node --experimental-transform-types tests/android/check-screen.ts "$shot" --dump "${@:2}"
      return
    fi
    if node --experimental-transform-types tests/android/check-screen.ts "$shot" "${@:2}"; then return 0; fi
    sleep 5
  done
}

# Lance le jeu, attend $1 dans son journal, puis regarde sa photo et son écran ($2 : leur nom ; le reste :
# les options de check-screen.ts). Même règle que play_until : une seule relance, et seulement si Android
# a arrêté le jeu avec les services Google pendant qu'on le regardait (vu sur la CI, 14k-3b).
show() {
  local text=$1 name=$2
  shift 2
  play_until "$text"
  if look_at "$name" "$@"; then return 0; fi
  if ! killed_with_gms; then
    echo "La photo ou l'écran du jeu ($name) ne montre pas ce qui est attendu."
    return 1
  fi
  echo "⚠ Android a arrêté le jeu avec les services Google pendant qu'on le regardait : ce n'est pas le jeu qui a échoué. Nouvel essai (une seule fois)."
  play_until "$text"
  look_at "$name" "$@"
}

# La photo d'abord (elle dit ce que le moteur dessine), puis l'écran, regardé même si la photo manque.
look_at() {
  local name=$1 ok=1
  shift
  sleep 3
  focused
  clear_dialogs || return 1
  take_photo "$OUT/photo-$name.png" "$@" || ok=0
  clear_dialogs || return 1
  # Le message d'une autre application est revenu couvrir le jeu : le toucher n'a pas atteint 📷.
  if [ "$ok" = 0 ] && [ "$cleared" = 1 ]; then
    ok=1
    take_photo "$OUT/photo-$name.png" "$@" || ok=0
    clear_dialogs || return 1
  fi
  check_game_screen "$OUT/$name.png" "$@" || ok=0
  [ "$ok" = 1 ]
}

echo "== 1. Publication sur l'appareil (version 1.2.3)"
publish 1.2.3
package="$(sed -n 's/^forge-apk: package=\([^ ]*\) .*/\1/p' "$OUT/publication-1.2.3.txt")"
test -n "$package"

echo "== 2. Installation et lancement de $package"
adb shell pm install "$dev/jeu-1.2.3.apk"
adb shell dumpsys package "$package" | tr -d '\r' | grep -E "versionCode=1002003|versionName=1.2.3"
show "forge-lecteur: prêt" jeu-1.2.3
adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee "$OUT/journal-jeu.txt"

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

echo "== 5 bis. 15-1 : un jeu web s'ajoute à Boreal au doigt, se joue dans sa boîte, et garde sa progression"
adb push "$JEU_WEB" /sdcard/Download/essai-web.zip > /dev/null
# Android ne montre un fichier dans « Téléchargements » qu'après l'avoir recensé.
adb shell content call --uri content://media --method scan_file --arg /sdcard/Download/essai-web.zip > /dev/null 2>&1 || true
tap_text "＋ Ajouter un jeu"
pick_web_game
wait_log "forge-lecteur: jeu web ajouté"
play_button="Jouer à «|▶ Jouer"
tap_text "$play_button"
wait_log "forge-lecteur: essais du jeu web : tous réussis sur"
wait_log "ouverture n° 1"
adb exec-out screencap -p > "$OUT/web.png"
# « Retour » ferme le jeu, pas Boreal.
adb shell input keyevent KEYCODE_BACK
wait_log "forge-lecteur: jeu web fermé"
focused | grep -F app.ecosysteme.boreal > /dev/null
adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee "$OUT/journal-web.txt"
# Boreal arrêté puis rouvert : le jeu est toujours là, et retrouve ce qu'il avait gardé.
adb shell am force-stop app.ecosysteme.boreal
launch app.ecosysteme.boreal
wait_log "forge-lecteur: ludothèque prête"
tap_text "$play_button"
wait_log "ouverture n° 2"
# Il n'a rien pu ranger dans les images du téléphone. (« fini » : le dossier, souvent, n'existe pas, et le
# téléphone doit avoir répondu.)
[ "$(adb shell "ls -d /sdcard/Pictures/Bor* 2> /dev/null; echo fini" | tr -d '\r')" = fini ]
adb shell am force-stop app.ecosysteme.boreal

echo "== 5 bis (suite). B2, B3 : un jeu Flash, un jeu LÖVE et un projet Scratch se jouent dans Boreal, au doigt, au clavier et avec les touches à l'écran (B4), et gardent leur partie"
played() { node --experimental-transform-types tests/android/played-games.ts "$@"; }
# Attend les carrés dits ; « spot » : où toucher le jeu.
wait_squares() {
  for _ in $(seq 1 30); do
    adb exec-out screencap -p > "$OUT/$1.png"
    if seen="$(played voir "$OUT/$1.png" "${@:2}" 2> "$OUT/carres.txt")"; then spot="$seen"; return 0; fi
    sleep 1
  done
  cat "$OUT/carres.txt"
  adb logcat -d -s ForgeLecteur:V chromium:V | tail -30
  # Ce que le jeu a reçu et dessiné, puis ce que l'écran en montre.
  node --experimental-transform-types tests/android/inside.ts "${spot% *}" "${spot#* }" || true
  adb exec-out screencap -p > "$OUT/$1-ensuite.png"
  played voir "$OUT/$1-ensuite.png" "${@:2:1}" clic touche || true
  return 1
}
# Appuie sur une touche à l'écran, le temps d'un vrai doigt. Android la trouve par son nom ; sinon, en bas à droite, sa place.
press_key() {
  local at=""
  for _ in $(seq 1 5); do at="$(find_text "$1")" && break; sleep 1; done
  echo "Touche « $1 » : ${at:-pas trouvée par son nom, appuyée à sa place}"
  # shellcheck disable=SC2086
  adb shell input swipe ${at:-890 2100} ${at:-890 2100} 250
}
played ecrire "$OUT"
missed=""
for game in carres.swf carres.love carres.sb3; do
  adb push "$OUT/$game" "/sdcard/Download/$game" > /dev/null
  adb shell content call --uri content://media --method scan_file --arg "/sdcard/Download/$game" > /dev/null 2>&1 || true
  # Une ludothèque vide : un seul bouton « Jouer ». Vider une application retire son écran, puis Android tue tout
  # ce qui porte son nom, avec un retard d'environ une seconde : même ce qu'on vient de rouvrir (« remove task », vu
  # deux fois sur la CI, 14q-2 et 14q-3a : Boreal rouvert 0,2 s trop tôt, plus rien à l'écran). On le ferme donc
  # d'abord, et on laisse passer ce retard avant de le rouvrir.
  adb shell am force-stop app.ecosysteme.boreal
  adb shell pm clear app.ecosysteme.boreal > /dev/null
  sleep 3
  launch app.ecosysteme.boreal
  wait_log "forge-lecteur: ludothèque prête"
  tap_text "＋ Ajouter un jeu"
  pick_web_game "${game/./[.]}"
  wait_log "forge-lecteur: jeu web ajouté"
  tap_text "$play_button"
  spot="540 1170"
  # Un jeu qui échoue n'empêche pas d'essayer les autres : le contrôle dit tout en une fois.
  wait_squares "$game" 1 || { missed+=" $game"; continue; }
  # Un doigt posé un court instant, comme un vrai ; puis une touche.
  # shellcheck disable=SC2086
  adb shell input swipe $spot $spot 250
  wait_squares "$game" 1 clic || { missed+=" $game"; continue; }
  adb shell input keyevent KEYCODE_SPACE
  wait_squares "$game" 1 clic touche || { missed+=" $game"; continue; }
  adb shell input keyevent KEYCODE_BACK
  wait_log "forge-lecteur: jeu web fermé"
  tap_text "$play_button"
  wait_squares "$game" 2 || { missed+=" $game"; continue; }
  # B4 : la même touche, cette fois à l'écran. Flash ne dit pas ses touches : la languette les fait venir.
  [ "$game" != carres.swf ] || tap_text "Montrer les touches" 5 || adb shell input tap 40 690
  press_key "Espace"
  wait_squares "$game" 2 touche || { missed+=" $game (touche à l'écran)"; continue; }
  echo "$game : joué au doigt, au clavier et avec la touche à l'écran, partie gardée." | tee -a "$OUT/journal-lecteurs.txt"
done
if [ -n "$missed" ]; then echo "Pas joué jusqu'au bout :$missed"; exit 1; fi
adb shell am force-stop app.ecosysteme.boreal

echo "== 5 ter. 15-1e : dans Forge installé, le même jeu web se joue dans son écran à part"
adb install -r "$FORGE_APK" > /dev/null
launch app.ecosysteme.forge
for _ in $(seq 1 60); do if find_text "Ouvrir le menu" > /dev/null; then break; fi; sleep 1; done
tap_text "Ouvrir le menu"
tap_text "Créer"
scroll_and_tap "Choisir le fichier du jeu"
pick_web_game "essai-web[.]zip" "Choisir le fichier du jeu"
scroll_and_tap "Créer le projet"
tap_text "▶ Jouer"
wait_log "forge-lecteur: essais du jeu web : tous réussis sur"
wait_log "ouverture n° 1"
focused | grep -F GameActivity
adb exec-out screencap -p > "$OUT/forge-web.png"
# « Retour » garde la partie, ferme le jeu, et ramène à Forge.
adb shell input keyevent KEYCODE_BACK
wait_log "jeu web fermé, partie gardée"
back=0
for _ in $(seq 1 15); do if find_text "▶ Jouer encore" > /dev/null; then back=1; break; fi; sleep 1; done
[ "$back" = 1 ]
adb logcat -d -s ForgeJeu:V | tr -d '\r' | tee "$OUT/journal-forge-web.txt"
# Forge arrêté puis rouvert : le projet est toujours là, et le jeu retrouve ce qu'il avait gardé.
adb shell am force-stop app.ecosysteme.forge
launch app.ecosysteme.forge
tap_text "Ouvrir le menu" 60
tap_text "Projets"
scroll_and_tap "Essai &amp; compagnie"
tap_text "▶ Jouer"
wait_log "ouverture n° 2"
adb logcat -d -s ForgeJeu:V | tr -d '\r' | tee -a "$OUT/journal-forge-web.txt"
adb shell am force-stop app.ecosysteme.forge

echo "== 5 ter (suite). 16-2 : Forge envoie le jeu à son application installée, qui sait qui l'envoie, et répond"
receiver="$(mktemp -d)"
jar="$(ls "$ANDROID_HOME"/platforms/android-*/android.jar | sort -V | tail -1)"
"$ANDROID_BUILD_TOOLS/aapt2" link -o "$receiver/receveur.apk" --manifest tests/android/receveur/AndroidManifest.xml -I "$jar"
javac -encoding UTF-8 -source 11 -target 11 -classpath "$jar" -d "$receiver" tests/android/receveur/Receveur.java
"$ANDROID_BUILD_TOOLS/d8" --min-api 24 --lib "$jar" --output "$receiver" "$receiver"/app/ecosysteme/essai/*.class
(cd "$receiver" && zip -q receveur.apk classes.dex)
"$ANDROID_BUILD_TOOLS/zipalign" 4 "$receiver/receveur.apk" "$receiver/aligne.apk"
keytool -genkeypair -keystore "$receiver/essai.keystore" -storepass android -keypass android -alias essai -keyalg RSA -validity 30 -dname CN=Essai 2> /dev/null
"$ANDROID_BUILD_TOOLS/apksigner" sign --ks "$receiver/essai.keystore" --ks-pass pass:android "$receiver/aligne.apk"
launch app.ecosysteme.forge
tap_text "Ouvrir le menu" 60
tap_text "Projets"
scroll_and_tap "Essai &amp; compagnie"
# D'abord sans l'application : Forge le dit.
scroll_and_tap "Envoyer mes réglages au jeu installé"
wait_text "pas installé sur ce téléphone" 60
adb install -r "$receiver/aligne.apk" > /dev/null
scroll_and_tap "Envoyer mes réglages au jeu installé"
wait_log "mise à jour reçue de app.ecosysteme.forge, avec sa page"
wait_text "Le jeu installé sur ce téléphone est à jour" 60
adb exec-out screencap -p > "$OUT/forge-envoi.png"
adb uninstall app.ecosysteme.essai > /dev/null
adb shell am force-stop app.ecosysteme.forge

echo "== 5 ter bis. 14q-3b : dans Forge installé, un personnage se crée au doigt, et se retrouve"
launch app.ecosysteme.forge
for _ in $(seq 1 60); do if find_text "Ouvrir le menu" > /dev/null; then break; fi; sleep 1; done
node --experimental-transform-types tests/android/characters.ts creer | tee "$OUT/journal-personnages.txt"
adb exec-out screencap -p > "$OUT/personnage.png"
adb shell am force-stop app.ecosysteme.forge
launch app.ecosysteme.forge
for _ in $(seq 1 60); do if find_text "Ouvrir le menu" > /dev/null; then break; fi; sleep 1; done
node --experimental-transform-types tests/android/characters.ts retrouver | tee -a "$OUT/journal-personnages.txt"
adb shell am force-stop app.ecosysteme.forge

echo "== 5 ter ter. ADR-171 : dans Forge installé, l'IA du téléphone, avec le vrai moteur et un modèle d'essai officiel"
phone_ai() { node --experimental-transform-types tests/android/phone-ai.ts "$1" | tee -a "$OUT/journal-ia-telephone.txt"; }
open_forge() {
  launch app.ecosysteme.forge
  for _ in $(seq 1 60); do if find_text "Ouvrir le menu" > /dev/null; then break; fi; sleep 1; done
}
# Le fichier du modèle est-il ouvert par Forge ? C'est ce qui occupe la mémoire du téléphone.
model_in_memory() {
  local pid maps
  pid="$(adb shell pidof app.ecosysteme.forge | tr -d '\r' | cut -d ' ' -f 1)"
  maps="$(adb shell "run-as app.ecosysteme.forge cat /proc/$pid/maps" | grep -c "gemma-4-e2b" || true)"
  [ "$maps" -gt 0 ]
}
open_forge
phone_ai sans-modele
adb shell am force-stop app.ecosysteme.forge
adb push "$MODELE_ESSAI" "$dev/modele.litertlm" > /dev/null
adb shell chmod 644 "$dev/modele.litertlm"
adb shell "cat $dev/modele.litertlm | run-as app.ecosysteme.forge sh -c 'mkdir -p no_backup/ia && cat > no_backup/ia/gemma-4-e2b.litertlm'"
open_forge
phone_ai parler
adb exec-out screencap -p > "$OUT/ia-telephone.png"
model_in_memory
# Quitter Forge rend la mémoire au téléphone, tout de suite.
adb shell input keyevent KEYCODE_HOME
freed=0
for _ in $(seq 1 15); do if ! model_in_memory; then freed=1; break; fi; sleep 1; done
[ "$freed" = 1 ]
echo "forge: Forge quitté, la mémoire du modèle est rendue" | tee -a "$OUT/journal-ia-telephone.txt"
launch app.ecosysteme.forge
phone_ai revenir
# Selon la version d'Android, les boutons de ses fenêtres sont en majuscules.
tap_text "Approuver|APPROUVER"
phone_ai supprimer
left="$(adb shell "run-as app.ecosysteme.forge ls no_backup/ia" | tr -d '\r')"
[ -z "$left" ] || { echo "Il reste : $left"; exit 1; }
adb shell am force-stop app.ecosysteme.forge

echo "== 5 quater. 15-2 : le même jeu web, publié sur l'appareil, est une application à part entière"
adb push "$JEU_WEB_RANGE" "$dev/essai.forgeweb" > /dev/null
forge_game=$package
publish 0.1.0 "$dev/essai.forgeweb" "FORGE_ECRAN=couche FORGE_PROJET=proj_essai_web"
package="$(sed -n 's/^forge-apk: package=\([^ ]*\) .*/\1/p' "$OUT/publication-0.1.0.txt")"
test -n "$package" && [ "$package" != "$forge_game" ]
adb shell pm install "$dev/jeu-0.1.0.apk"
play_until "forge-lecteur: essais du jeu web : tous réussis sur"
wait_log "ouverture n° 1, dernier départ : aucun"
wait_log "dp, couché"
focused | grep -F "$package"
adb exec-out screencap -p > "$OUT/web-publie.png"
# Un clavier ou une manette lui parle tout de suite, sans toucher l'écran.
adb shell input keyevent KEYCODE_DPAD_RIGHT
sleep 1
# « Retour » : le jeu garde ce qu'il ne garde qu'en partant, puis l'application se ferme.
adb shell input keyevent KEYCODE_BACK
wait_log "jeu web fermé, partie gardée"
sleep 1
if focused | grep -F "$package" > /dev/null; then echo "Le jeu est resté ouvert après « retour »."; focused; exit 1; fi
adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee "$OUT/journal-web-publie.txt"
# Arrêtée de force, elle repart de la partie gardée.
adb shell am force-stop "$package"
play_until "ouverture n° 2, dernier départ : 1 touche(s)"
adb shell am force-stop "$package"
# Une nouvelle version, que son auteur veut maintenant debout, s'installe par-dessus et reprend la partie.
publish 0.2.0 "$dev/essai.forgeweb" "FORGE_ECRAN=debout FORGE_PROJET=proj_essai_web"
grep -F "package=$package " "$OUT/publication-0.2.0.txt" > /dev/null
adb shell pm install -r "$dev/jeu-0.2.0.apk"
play_until "ouverture n° 3"
wait_log "dp, debout"
adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee -a "$OUT/journal-web-publie.txt"
adb exec-out screencap -p > "$OUT/web-publie-debout.png"
adb shell pm uninstall "$package" > /dev/null
package=$forge_game

echo "== 6. 14i : le jeu des trois pièces, mis à jour en 1.3.0, se gagne au doigt"
publish 1.3.0 "$dev/pieces.forgejeu"
grep -F "package=$package " "$OUT/publication-1.3.0.txt" > /dev/null
adb shell pm install -r "$dev/jeu-1.3.0.apk"
adb shell dumpsys package "$package" | tr -d '\r' | grep "versionName=1.3.0"
launch "$package"
wait_log "forge-lecteur: partie : Score=0"
sleep 2
clear_dialogs
read -r x y <<< "$(pad_point)"
echo "Doigt posé sur la croix en $x,$y, gardé 30 s au plus"
# Un appui long (glisser sur place) : le héros avance tant que le doigt reste posé.
adb shell input swipe "$x" "$y" "$x" "$y" 30000 &
finger=$!
wait_log "forge-lecteur: partie : Score=3 · fin : gagné (Gagné !)"
adb exec-out screencap -p > "$OUT/pieces-gagne.png"
wait "$finger" || true
adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee "$OUT/journal-pieces.txt"

echo "== 7. 14j : la physique, mise à jour en 1.4.0, finit avec l'empreinte $print"
publish 1.4.0 "$dev/physique.forgejeu"
adb shell pm install -r "$dev/jeu-1.4.0.apk"
adb shell dumpsys package "$package" | tr -d '\r' | grep "versionName=1.4.0"
# Rien à toucher : la partie se joue seule (10 s de jeu) et finit avec son empreinte.
play_until "forge-lecteur: partie : sans compteur · fin : gagné (Fin) · empreinte $print"
adb exec-out screencap -p > "$OUT/physique-fin.png"
adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee "$OUT/journal-physique.txt"

echo "== 7 bis. 14j : le jeu des sons (1.5.0) décode ses sons et va jusqu'au bout"
publish 1.5.0 "$dev/concert.forgejeu"
adb shell pm install -r "$dev/jeu-1.5.0.apk"
play_until "forge-lecteur: partie : sans compteur · fin : gagné (Fin)"
adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee "$OUT/journal-concert.txt"
if grep -a -F "empreinte" "$OUT/journal-concert.txt" > /dev/null; then echo "Le jeu des sons n'a pas de physique : pas d'empreinte attendue."; exit 1; fi

echo "== 7 ter. 14p : poursuivre, fuir, faire sa ronde (1.5.1) finissent comme dans le moteur natif"
publish 1.5.1 "$dev/meute.forgejeu"
adb shell pm install -r "$dev/jeu-1.5.1.apk"
play_until "$steered"
adb exec-out screencap -p > "$OUT/meute-fin.png"
adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee "$OUT/journal-meute.txt"

echo "== 7 quater. 14p-2 : apparitions et hasard (1.5.2) : les mêmes copies, aux mêmes endroits que dans le moteur natif"
publish 1.5.2 "$dev/averse.forgejeu"
adb shell pm install -r "$dev/jeu-1.5.2.apk"
play_until "$appeared"
adb exec-out screencap -p > "$OUT/averse-fin.png"
adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee "$OUT/journal-averse.txt"

echo "== 7 quinquies. 14p-3 : vu de côté (1.5.3) : la plateforme porte, on tombe, on reprend au drapeau, comme dans le moteur natif"
publish 1.5.3 "$dev/traversee.forgejeu"
adb shell pm install -r "$dev/jeu-1.5.3.apk"
play_until "$crossed"
adb exec-out screencap -p > "$OUT/traversee-fin.png"
adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee "$OUT/journal-traversee.txt"

echo "== 7 sexies. 14p-4 : les personnages bougent (1.5.4) : les jambes, les ailes et les roues ne changent rien à la partie"
publish 1.5.4 "$dev/parade.forgejeu"
adb shell pm install -r "$dev/jeu-1.5.4.apk"
play_until "$paraded"
adb exec-out screencap -p > "$OUT/parade-fin.png"
adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee "$OUT/journal-parade.txt"

echo "== 7 septies. 14q-1 : de vrais corps (1.5.5) : Léa et quatre mannequins à squelette, la même partie que dans le moteur natif"
publish 1.5.5 "$dev/balade.forgejeu"
adb shell pm install -r "$dev/jeu-1.5.5.apk"
play_until "$strolled"
adb exec-out screencap -p > "$OUT/balade-fin.png"
adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee "$OUT/journal-balade.txt"

echo "== 7 octies. 14q-2 : les visages vivent (1.5.6) : Malik parle, la gardienne rit avec sa voix, la même partie que dans le moteur natif"
publish 1.5.6 "$dev/rencontre.forgejeu"
adb shell pm install -r "$dev/jeu-1.5.6.apk"
play_until "$met"
adb exec-out screencap -p > "$OUT/rencontre-fin.png"
adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee "$OUT/journal-rencontre.txt"

echo "== 7 nonies. 14q-4 : marcher juste (1.5.7) : l'élan, l'escalier et la pente, la même partie que dans le moteur natif"
publish 1.5.7 "$dev/montee.forgejeu"
adb shell pm install -r "$dev/jeu-1.5.7.apk"
play_until "$climbed"
adb exec-out screencap -p > "$OUT/montee-fin.png"
adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee "$OUT/journal-montee.txt"

echo "== 8. 14k-2 : le jeu en crayonné, mis à jour en 1.6.0, est dessiné sur du papier"
publish 1.6.0 "$dev/crayonne.forgejeu"
adb shell pm install -r "$dev/jeu-1.6.0.apk"
adb shell dumpsys package "$package" | tr -d '\r' | grep "versionName=1.6.0"
show "illisible(s), style Crayonné 100 %" crayonne --papier
adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee "$OUT/journal-crayonne.txt"

echo "== 9. 14k-3 : le jeu en lave et en eau, mis à jour en 1.7.0, montre ses matières"
publish 1.7.0 "$dev/matieres.forgejeu"
adb shell pm install -r "$dev/jeu-1.7.0.apk"
adb shell dumpsys package "$package" | tr -d '\r' | grep "versionName=1.7.0"
show "forge-lecteur: prêt" matieres --matieres
adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee "$OUT/journal-matieres.txt"

echo "== 10. 14k-3b : le jeu avec une matière faite soi-même, mis à jour en 1.8.0, montre son damier"
publish 1.8.0 "$dev/recette.forgejeu"
adb shell pm install -r "$dev/jeu-1.8.0.apk"
adb shell dumpsys package "$package" | tr -d '\r' | grep "versionName=1.8.0"
show "forge-lecteur: prêt" recette --recette
adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee "$OUT/journal-recette.txt"

echo "== 11. 14n-1 : le jeu à trois niveaux, mis à jour en 1.9.0, se joue au doigt jusqu'au bout"
publish 1.9.0 "$dev/aventure.forgejeu"
adb shell pm install -r "$dev/jeu-1.9.0.apk"
adb shell dumpsys package "$package" | tr -d '\r' | grep "versionName=1.9.0"
play_until "forge-lecteur: prêt"
sleep 2
clear_dialogs
# L'introduction n'a rien à gagner : « Suivant » est déjà là.
read -r x y <<< "$(next_point)"
echo "« Suivant » touché en $x,$y"
adb shell input tap "$x" "$y"
wait_log "forge-lecteur: niveau 2/3 (Le parc)"
# Gagne le niveau : le doigt posé à droite sur la croix, jusqu'à la pièce. Avec une deuxième ligne à
# attendre (le mot sur le record, écrit juste après la victoire), le jeu est arrêté de force dès qu'elle
# est au journal, doigt encore posé (14n-2) ; le journal est lu aussitôt, avant qu'Android ne le recycle.
win_level() {
  read -r x y <<< "$(pad_point)"
  adb shell input swipe "$x" "$y" "$x" "$y" 20000 &
  finger=$!
  wait_log "forge-lecteur: partie : $1 · fin : gagné (Trouvé !)"
  if [ -n "${2:-}" ]; then
    wait_log "$2"
    adb shell am force-stop "$package"
    adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee "$OUT/journal-arret.txt"
  fi
  wait "$finger" || true
}
win_level "Score=1 Vies=3"
read -r x y <<< "$(end_next_point)"
echo "« Suivant » touché en $x,$y"
adb shell input tap "$x" "$y"
wait_log "forge-lecteur: niveau 3/3 (La cave)"
# Le score a continué : la deuxième pièce fait 2.
win_level "Score=2 Vies=3"
adb exec-out screencap -p > "$OUT/aventure-fin.png"
adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee "$OUT/journal-aventure.txt"
# Le moteur n'a démarré qu'une fois pour les trois niveaux.
[ "$(grep -a -c -F "forge-lecteur: prêt" "$OUT/journal-aventure.txt")" = 1 ]

echo "== 12. 14n-2 : le jeu mis à jour en 2.0.0 (avec un record) retrouve sa partie, même arrêté de force"
publish 2.0.0 "$dev/record.forgejeu"
adb shell pm install -r "$dev/jeu-2.0.0.apk"
adb shell dumpsys package "$package" | tr -d '\r' | grep "versionName=2.0.0"
# Touche le premier bouton de l'écran d'ouverture.
answer_opening() {
  play_until "forge-lecteur: prêt"
  wait_log "forge-lecteur: à reprendre : Niveau 3/3 : La cave"
  sleep 2
  clear_dialogs
  adb exec-out screencap -p > "$OUT/$1.png"
  read -r x y <<< "$(opening_point)"
  echo "Écran d'ouverture touché en $x,$y"
  adb shell input tap "$x" "$y"
}
# La version 1.9.0 avait fini le jeu : la mise à jour le sait encore, et propose de recommencer.
answer_opening reprise-apres-mise-a-jour
wait_log "forge-lecteur: niveau 1/3 (Introduction)"
read -r x y <<< "$(next_point)"
adb shell input tap "$x" "$y"
wait_log "forge-lecteur: niveau 2/3 (Le parc)"
# Gagné, puis arrêté de force aussitôt, sans toucher « Suivant ».
win_level "Score=1 Vies=3" "forge-lecteur: record : Record à battre · Score : 1"
if adb shell pidof "$package" > /dev/null 2>&1; then echo "Le jeu tourne encore après l'arrêt forcé."; exit 1; fi
# Rouvert : le niveau atteint, avec le score de son début ; puis le record est battu.
answer_opening reprise-apres-arret
wait_log "forge-lecteur: partie : Score=1 Vies=3"
win_level "Score=2 Vies=3"
wait_log "forge-lecteur: record : Nouveau record ! Score : 2"
adb exec-out screencap -p > "$OUT/record-battu.png"
adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee "$OUT/journal-record.txt"

echo "== 13. 14n-3 : le jeu mis à jour en 2.1.0 se joue à la manette, et se met en pause"
publish 2.1.0 "$dev/record.forgejeu"
adb shell pm install -r "$dev/jeu-2.1.0.apk"
adb shell dumpsys package "$package" | tr -d '\r' | grep "versionName=2.1.0"
# Une manette Xbox 360 à fil, telle que Linux la présente : ses boutons, ses deux sticks, ses gâchettes
# et sa croix. Le programme « uinput » d'Android la garde branchée tant qu'il lit nos ordres.
pad_name="Manette Forge"
pad_axis() { printf '{"code":%d,"info":{"value":0,"minimum":%d,"maximum":%d,"fuzz":0,"flat":0,"resolution":0}}' "$1" "$2" "$3"; }
pad_plug() {
  local pipe
  pipe="$(mktemp -d)/manette"
  mkfifo "$pipe"
  # Sans limite de temps : la manette reste branchée tant que cette commande tourne.
  ADB_LIMITE=0 adb shell uinput - < "$pipe" > "$OUT/manette.txt" 2>&1 &
  pad_job=$!
  exec 9> "$pipe"
  printf '{"id":1,"command":"register","name":"%s","vid":1118,"pid":654,"bus":"usb","configuration":[{"type":100,"data":[1,3]},{"type":101,"data":[304,305,307,308,310,311,314,315,316,317,318]},{"type":103,"data":[0,1,2,3,4,5,16,17]}],"abs_info":[%s,%s,%s,%s,%s,%s,%s,%s]}\n' \
    "$pad_name" "$(pad_axis 0 -32768 32767)" "$(pad_axis 1 -32768 32767)" "$(pad_axis 2 0 255)" "$(pad_axis 3 -32768 32767)" "$(pad_axis 4 -32768 32767)" "$(pad_axis 5 0 255)" "$(pad_axis 16 -1 1)" "$(pad_axis 17 -1 1)" >&9
  for _ in $(seq 1 20); do
    if adb shell dumpsys input | tr -d '\r' | grep -a -F "$pad_name" > /dev/null; then return 0; fi
    sleep 1
  done
  echo "Android ne voit pas la manette :"
  cat "$OUT/manette.txt"
  return 1
}
# Des événements d'une manette Linux : « type, code, valeur », puis la fin de l'envoi (0,0,0).
pad_event() { echo "{\"id\":1,\"command\":\"inject\",\"events\":[$1,0,0,0]}" >&9; }
# Un appui franc : le rendu sans carte graphique donne peu d'images par seconde, et la page lit la manette
# à chacune.
pad_press() {
  pad_event "1,$1,1"
  sleep 0.7
  pad_event "1,$1,0"
  sleep 0.7
}
BTN_A=304 BTN_B=305 BTN_Y=308 BTN_START=315
# Attend que cette ligne soit $2 fois dans le journal.
wait_times() {
  for _ in $(seq 1 60); do
    if [ "$(adb logcat -d -s ForgeLecteur:V | tr -d '\r' | grep -a -c -F "$1")" -ge "$2" ]; then return 0; fi
    sleep 1
  done
  adb logcat -d -s ForgeLecteur:V | tail -40
  echo "Ligne attendue $2 fois au journal : $1"
  return 1
}
# Le bouton ⏸, en haut à droite de l'image (vérifié dans tests/e2e/gamepad.engine.spec.ts).
pause_point() { game_point 1 -30 0 28; }

pad_plug
play_until "forge-lecteur: prêt"
wait_log "forge-lecteur: à reprendre : Niveau 3/3 : La cave"
sleep 2
clear_dialogs
# Le tout premier appui doit compter : Y, dont le jeu ne se sert pas. (Sans « lookForGamepads » dans
# MainActivity, la WebView ne découvre la manette qu'à cet appui, et n'en dit rien à la page.)
pad_press "$BTN_Y"
if ! wait_log "forge-lecteur: manette : "; then
  pad_press "$BTN_Y"
  sleep 5
  echo "Après un deuxième appui : $(adb logcat -d -s ForgeLecteur:V | grep -a -c -F "forge-lecteur: manette : " || true) ligne(s) « manette »."
  exit 1
fi
# Le jeu était fini : A choisit « Recommencer du début », puis « Suivant ».
pad_press "$BTN_A"
wait_log "forge-lecteur: niveau 1/3 (Introduction)"
sleep 1
pad_press "$BTN_A"
wait_log "forge-lecteur: niveau 2/3 (Le parc)"
sleep 1
# La pause à la manette : Start, puis B. B ne doit pas devenir le « retour » d'Android.
pad_press "$BTN_START"
wait_times "forge-lecteur: pause" 1
adb exec-out screencap -p > "$OUT/pause-manette.png"
pad_press "$BTN_B"
wait_times "forge-lecteur: reprise" 1
# La pause au doigt, reprise à la manette.
read -r x y <<< "$(pause_point)"
echo "⏸ touché en $x,$y"
adb shell input tap "$x" "$y"
wait_times "forge-lecteur: pause" 2
pad_press "$BTN_B"
wait_times "forge-lecteur: reprise" 2
# Une autre application passe devant : au retour, le jeu attend en pause.
adb shell input keyevent KEYCODE_HOME
wait_log "forge-lecteur: pause (page en arrière-plan)"
open_screen -n "$activity"
sleep 2
# Le premier appui au retour peut seulement refaire connaissance avec la manette : Y encore.
pad_press "$BTN_Y"
pad_press "$BTN_START"
wait_times "forge-lecteur: reprise" 3
# Gagné au stick, puis à la croix ; A passe au niveau suivant.
pad_event "3,0,32767"
wait_log "forge-lecteur: partie : Score=1 Vies=3 · fin : gagné (Trouvé !)"
pad_event "3,0,0"
sleep 2
pad_press "$BTN_A"
wait_log "forge-lecteur: niveau 3/3 (La cave)"
pad_event "3,16,1"
wait_log "forge-lecteur: partie : Score=2 Vies=3 · fin : gagné (Trouvé !)"
pad_event "3,16,0"
adb exec-out screencap -p > "$OUT/manette-fin.png"
# Débranchée : le jeu le sait, et tourne toujours.
exec 9>&-
wait "$pad_job" || true
wait_log "forge-lecteur: manette débranchée"
adb shell pidof "$package" > /dev/null
adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee "$OUT/journal-manette.txt"

echo "== 14. 14l-3 : Google Play, sur l'appareil puis par l'outil de Google"
# Sur l'appareil : créer la clé (RSA), faire et signer le fichier. L'outil de Java le vérifie ensuite.
start=$(date +%s)
adb shell "cd $dev && FORGE_CLE=$dev/cle-essai FORGE_VERSION=2.1.0 FORGE_LECTEUR_IN=$dev/lecteur-modele.apk FORGE_GOOGLE_IN=$dev/lecteur-google.bin FORGE_JEU_IN=$dev/jeu.forgejeu FORGE_ICONE_IN=$dev/icone.png FORGE_AAB_OUT=$dev/jeu.aab ./publier --ignored --exact vrai_google --nocapture" | tr -d '\r' | tee "$OUT/google.txt"
grep "test result: ok. 1 passed" "$OUT/google.txt" > /dev/null
echo "Clé et fichier faits sur l'appareil en $(($(date +%s) - start)) s"
adb pull "$dev/jeu.aab" "$OUT/jeu.aab" > /dev/null
jarsigner -verify "$OUT/jeu.aab" | tee "$OUT/jarsigner.txt"
grep "jar verified" "$OUT/jarsigner.txt" > /dev/null
# L'application que l'outil de Google a tirée du fichier (faite plus tôt, sur l'ordinateur) : un autre
# identifiant, donc un autre jeu pour Android, installé à côté du premier.
apk_package=$package
package="$("$ANDROID_BUILD_TOOLS/aapt2" dump badging "$JEU_GOOGLE" | sed -n "s/^package: name='\([^']*\)'.*/\1/p")"
[ -n "$package" ] && [ "$package" != "$apk_package" ]
adb install "$JEU_GOOGLE"
adb shell pm list packages | tr -d '\r' | grep -F -x "package:$apk_package"
show "forge-lecteur: prêt" google
# 14l-3b : ⏸ au doigt (ce jeu est une visite, sans règle), et la phrase de confidentialité est à l'écran.
# Même règle que show : une seule relance, et seulement si Android a arrêté le jeu avec les services Google.
tells_privacy() {
  local x y
  read -r x y <<< "$(pause_point)"
  [ -n "$y" ] || return 1
  echo "⏸ touché en $x,$y"
  adb shell input tap "$x" "$y" || return 1
  wait_log "forge-lecteur: pause" || return 1
  for _ in 1 2 3 4 5; do
    sleep 2
    screen_xml > "$OUT/pause-google.xml" || return 1
    if grep -a -o -F "Confidentialité : ce jeu n’envoie rien et ne collecte rien." "$OUT/pause-google.xml"; then
      adb exec-out screencap -p > "$OUT/pause-google.png"
      return 0
    fi
  done
  echo "La phrase de confidentialité n'est pas dans l'écran de pause."
  return 1
}
if ! tells_privacy; then
  killed_with_gms
  echo "⚠ Android a arrêté le jeu avec les services Google : ce n'est pas le jeu qui a échoué. Nouvel essai (une seule fois)."
  play_until "forge-lecteur: prêt"
  sleep 3
  tells_privacy
fi
adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee "$OUT/journal-google.txt"
# Son icône, telle que le téléphone la montre (dans la fiche de l'application, aux réglages).
open_screen -a android.settings.APPLICATION_DETAILS_SETTINGS -d "package:$package"
sleep 3
clear_dialogs
check_game_screen "$OUT/icone.png" --icone

echo "== 15. 14o-2 : déplié, tourné, partagé et replié en pleine partie, le jeu continue"
package=$apk_package
adb shell am force-stop com.android.settings
# L'étape 13 l'a laissé ouvert, sa partie finie : sans l'arrêter, Android ramènerait devant ce même écran.
adb shell am force-stop "$package"
# Le sens de l'appareil est donné par l'essai, pas par le capteur : 0 debout, 1 couché. À redonner après
# chaque mesure : quand la rotation est bloquée, uiautomator note le sens du moment et le réimpose en se
# fermant (UiAutomationConnection, dans Android). Un jeu qui suit l'appareil resterait donc couché.
hold() {
  held=$1
  adb shell "settings put system accelerometer_rotation 0; settings put system user_rotation $held"
}
hold 0
# Attend que la page du jeu couvre tout l'écran : $1 × $2 pixels. Une mesure faite pendant que l'écran
# tourne encore le figerait dans l'ancien sens : le bon est redonné avant la suivante.
fills() {
  local bounds=""
  for _ in $(seq 1 15); do
    # shellcheck disable=SC2046
    bounds="$(echo $(webview_bounds))" || bounds=""
    if [ "$bounds" = "0 0 $1 $2" ]; then
      echo "Le jeu remplit l'écran : $1 × $2 pixels ; bords cachés (haut droite bas gauche, px CSS) : $(edges)"
      return 0
    fi
    hold "$held"
    sleep 2
  done
  echo "Le jeu ne remplit pas l'écran ($1 × $2 attendus) : $bounds ; sens demandé : $(adb shell settings get system user_rotation)"
  adb logcat -d -s ForgeLecteur:V | tail -20
  return 1
}
play_until "forge-lecteur: prêt"
wait_log "forge-lecteur: à reprendre : Niveau 3/3 : La cave"
sleep 2
clear_dialogs
fills 2340 1080
# La caméra de cet appareil est à gauche quand il est couché : le jeu passe dessous, ses boutons s'écartent.
[ "$(edges | cut -d' ' -f4 | cut -d. -f1)" -gt 0 ]
read -r x y <<< "$(opening_point)"
adb shell input tap "$x" "$y"
wait_log "forge-lecteur: niveau 1/3 (Introduction)"
sleep 1
read -r x y <<< "$(next_point)"
adb shell input tap "$x" "$y"
wait_log "forge-lecteur: niveau 2/3 (Le parc)"

echo "-- Déplié : un grand écran, d'une autre finesse, tenu droit"
hold 0
adb shell wm size 1768x2208
adb shell wm density 420
fills 1768 2208
adb exec-out screencap -p > "$OUT/deplie.png"
win_level "Score=1 Vies=3"

echo "-- Tourné"
hold 1
fills 2208 1768
read -r x y <<< "$(end_next_point)"
adb shell input tap "$x" "$y"
wait_log "forge-lecteur: niveau 3/3 (La cave)"
adb exec-out screencap -p > "$OUT/tourne.png"

echo "-- Partagé avec les réglages d'Android"
task="$(adb shell dumpsys activity activities | tr -d '\r' | grep -oE "Task\{[^}]*#[0-9]+[^}]*:$package" | grep -oE '#[0-9]+' | head -1 | tr -d '#')"
[ -n "$task" ]
open_screen -a android.settings.SETTINGS
wait_log "forge-lecteur: pause (page en arrière-plan)"
# Ce que fait « Écran partagé » dans les applications récentes.
adb shell dumpsys activity service SystemUIService WMShell splitscreen moveToSideStage "$task" 1 | tr -d '\r' | sed -n 1,20p
if ! wait_log "dp, libre, partagé"; then
  adb shell dumpsys activity service SystemUIService WMShell help | tr -d '\r' | sed -n 1,60p
  exit 1
fi
sleep 3
adb exec-out screencap -p > "$OUT/partage.png"
# La fenêtre du jeu, d'après Android : l'outil qui décrit l'écran ne voit que l'application choisie.
read -r left top right bottom <<< "$(adb shell dumpsys window windows | tr -d '\r' | awk -v p="$package/" '
  /Window #/ { mine = index($0, p) } mine && match($0, / frame=\[[-0-9]+,[-0-9]+\]\[[-0-9]+,[-0-9]+\]/) && !found {
    f = substr($0, RSTART + 7, RLENGTH - 7); gsub(/[^-0-9]+/, " ", f); print f; found = 1 }')"
echo "Le jeu partage l'écran : de $left,$top à $right,$bottom ; bords cachés : $(edges)"
# Au plus les deux tiers de l'écran, dans un sens ou dans l'autre.
[ $(((right - left) * (bottom - top) * 3)) -lt $((2208 * 1768 * 2)) ]
# Le doigt choisit le jeu (sous les boutons de la pause), puis « Reprendre », puis ⏸ dans son coin : sur
# un écran partagé aussi, un toucher arrive là où l'on voit le bouton.
adb shell input tap $(((left + right) / 2)) $((top + (bottom - top) * 5 / 6))
sleep 2
read -r x y <<< "$(screen_xml | grep -oE '<node [^>]*Reprendre[^>]*>' | grep -oE 'bounds="[^"]*"' | sed -n 1p | tr -c '0-9\n' ' ' | awk '{ print int(($1 + $3) / 2), int(($2 + $4) / 2) }')"
echo "« Reprendre » touché en $x,$y"
adb shell input tap "$x" "$y"
wait_times "forge-lecteur: reprise" 1
read -r x y <<< "$(pause_point)"
echo "⏸ touché en $x,$y"
adb shell input tap "$x" "$y"
wait_times "forge-lecteur: pause" 2
# L'autre application se ferme : le jeu reprend tout l'écran, toujours en pause ; P la quitte.
# Sur Android 16, fermer le jeu partagé peut laisser sa tâche en écran secondaire. La remettre
# explicitement dans l'écran principal évite que l'essai reste coincé dans la moitié gauche.
adb shell am force-stop com.android.settings
adb shell dumpsys activity service SystemUIService WMShell splitscreen moveToPrimaryStage "$task" 1 > /dev/null 2>&1 || true
fills 2208 1768
adb shell input keyevent KEYCODE_P
wait_times "forge-lecteur: reprise" 2

echo "-- Replié : de nouveau un téléphone, couché"
adb shell wm size reset
adb shell wm density reset
fills 2340 1080
adb exec-out screencap -p > "$OUT/replie.png"
# Le score du niveau d'avant est toujours là.
win_level "Score=2 Vies=3"
adb logcat -d -s ForgeLecteur:V | tr -d '\r' | tee "$OUT/journal-ecrans.txt"
# Une seule partie du début à la fin : le moteur n'a démarré qu'une fois, Android n'a rien recréé.
[ "$(grep -a -c -F "forge-lecteur: prêt" "$OUT/journal-ecrans.txt")" = 1 ]
if grep -a -F "activité recréée" "$OUT/journal-ecrans.txt"; then echo "Android a recréé l'écran : la partie en cours aurait été perdue."; exit 1; fi
adb shell settings put system accelerometer_rotation 1

# La clé d'essai ne quitte pas l'émulateur, et on l'efface.
adb shell "rm -f $dev/cle-essai"
if [ -s "$ADB_COUPEES" ]; then echo "Commandes restées sans réponse, puis reprises :"; cat "$ADB_COUPEES"; fi
echo "Tout est vérifié sur l'émulateur."
