# Prisme, l'écosystème

Une carte courte : à lire avant d'ouvrir un dépôt. Forge lit aussi ce fichier (`intelligence/conductor/src/ecosystem.ts`) :
garde les titres `##` et les lignes « - **Mot** : ». Un test vérifie que chaque chemin existe encore.

## Prisme
- **Rôle** : ouvre toutes les applications de l'écosystème et installe leurs mises à jour.
- **État** : Android, Ubuntu.
- **Technique** : Java sur Android, sans bibliothèque ; Rust (wry, tao) sur Ubuntu.
- **Entrées** : `apps/prisme-android/app/src/prisme/`, `apps/prisme-android/app/src/maj/`, `apps/prisme-ubuntu/src/apps.rs`
- **Aussi appelé** : hub, écosystème

## Shield
- **Rôle** : garde le compte Prisme sur l'appareil, vérifie la sécurité et répare les applications.
- **État** : Android, Ubuntu.
- **Technique** : Java et coffre du téléphone (Android Keystore) ; Rust et trousseau d'Ubuntu ; un code choisi par toi, sans autre application.
- **Entrées** : `apps/prisme-android/app/src/shield/`, `apps/prisme-ubuntu/src/shield.rs`
- **Aussi appelé** : bouclier, compte prisme

## Forge
- **Rôle** : créer des jeux, des sites et des objets 3D sans coder.
- **État** : Android, Ubuntu, Windows, navigateur.
- **Technique** : React, TypeScript, Vite, Tauri 2, Rust, SQLite.
- **Entrées** : `apps/forge-web/src/App.tsx`, `apps/forge-desktop/src-tauri/src/lib.rs`, `core/src/`, `docs/ARCHITECTURE.md`
- **Aussi appelé** : core, builder

## BoréalFX
- **Rôle** : le moteur graphique, et la ludothèque où l'on joue.
- **État** : Android, Ubuntu, navigateur.
- **Technique** : Rust, wgpu, WebAssembly, Rapier.
- **Entrées** : `engine/`, `packages/engine/`, `brands/boreal/apps/boreal-home/`, `docs/ENGINE.md`
- **Aussi appelé** : boreal, borealfx, ludothèque, moteur graphique

## Hope
- **Rôle** : calendrier, tâches et épicerie sur Android et Ubuntu ; maison et bien-être dans le navigateur.
- **État** : Android, Ubuntu, navigateur.
- **Technique** : Java sur Android ; Rust sur Ubuntu ; React et TypeScript dans le navigateur.
- **Entrées** : `apps/prisme-android/app/src/hope/`, `apps/prisme-ubuntu/src/hope.rs`, `brands/hope/apps/hope-home/`
- **Aussi appelé** : calendrier, agenda, tâches, épicerie

## Strain Chronicles
- **Rôle** : le premier jeu de l'écosystème.
- **État** : projet séparé, dans son propre dépôt privé.
- **Technique** : React, three.js, Vite.
- **Entrées** : dépôt `JimsyX/Strain_Chronicles`
- **Aussi appelé** : strain, bastion zéro, zombie
