import type { Technology } from '../types.ts';

const MDN = 'https://developer.mozilla.org/docs/Web/API';

/** Technologies que Forge pilote en coulisses. L'utilisateur ne les manipule jamais directement. */
export const TECHNOLOGIES: Technology[] = [
  // Audio
  { id: 'web-audio', name: 'Web Audio API', category: 'audio', tags: ['audio', 'synth'], license: 'Standard web', url: `${MDN}/Web_Audio_API`, description: 'Synthèse, effets et mixage audio en temps réel.' },
  { id: 'tone-js', name: 'Tone.js', category: 'audio', tags: ['audio', 'sequencer'], license: 'MIT', url: 'https://tonejs.github.io', description: 'Séquenceur, instruments et transport musical.' },
  { id: 'web-midi', name: 'Web MIDI API', category: 'audio', tags: ['audio', 'midi'], license: 'Standard web', url: `${MDN}/Web_MIDI_API`, description: 'Brancher claviers et contrôleurs MIDI.' },
  { id: 'media-recorder', name: 'MediaRecorder', category: 'audio', tags: ['audio', 'video', 'recording'], license: 'Standard web', url: `${MDN}/MediaRecorder`, description: 'Enregistrement micro, caméra et écran.' },
  // Vidéo
  { id: 'webcodecs', name: 'WebCodecs', category: 'video', tags: ['video', 'encode'], license: 'Standard web', url: `${MDN}/WebCodecs_API`, description: 'Encodage et décodage vidéo accélérés.' },
  { id: 'ffmpeg-wasm', name: 'ffmpeg.wasm', category: 'video', tags: ['video', 'audio', 'encode'], license: 'MIT / LGPL', url: 'https://github.com/ffmpegwasm/ffmpeg.wasm', description: 'Conversion et export multi-formats dans le navigateur.' },
  { id: 'webvtt', name: 'WebVTT', category: 'format', tags: ['video', 'subtitles'], license: 'Standard web', url: `${MDN}/WebVTT_API`, description: 'Format de sous-titres.' },
  // 3D & rendu
  { id: 'threejs', name: 'three.js', category: '3d', tags: ['3d', 'render'], license: 'MIT', url: 'https://threejs.org', description: 'Scènes 3D, matériaux, lumières, import/export.' },
  { id: 'babylonjs', name: 'Babylon.js', category: '3d', tags: ['3d', 'render', 'game'], license: 'Apache-2.0', url: 'https://www.babylonjs.com', description: 'Moteur 3D complet orienté jeu.' },
  { id: 'gltf', name: 'glTF', category: 'format', tags: ['3d', 'export'], license: 'Standard Khronos', url: 'https://www.khronos.org/gltf/', description: 'Format d’échange de modèles 3D.' },
  { id: 'stl', name: 'STL', category: 'format', tags: ['3d', 'print'], license: 'Format ouvert', url: 'https://en.wikipedia.org/wiki/STL_(file_format)', description: 'Format pour l’impression 3D.' },
  { id: 'webgpu', name: 'WebGPU', category: 'rendu', tags: ['render', 'gpu', 'compute'], license: 'Standard web', url: `${MDN}/WebGPU_API`, description: 'Accès moderne au GPU : rendu et calcul.' },
  { id: 'wgsl', name: 'WGSL', category: 'rendu', tags: ['render', 'shader'], license: 'Standard W3C', url: 'https://www.w3.org/TR/WGSL/', description: 'Langage de shaders de WebGPU (généré par Forge).' },
  { id: 'webgl2', name: 'WebGL 2', category: 'rendu', tags: ['render', 'gpu'], license: 'Standard web', url: `${MDN}/WebGL_API`, description: 'Rendu GPU compatible avec la plupart des appareils.' },
  { id: 'webxr', name: 'WebXR', category: 'rendu', tags: ['vr', 'ar'], license: 'Standard web', url: `${MDN}/WebXR_Device_API`, description: 'Réalité virtuelle et augmentée.' },
  { id: 'rapier', name: 'Rapier', category: 'physique', tags: ['physics', 'game'], license: 'Apache-2.0', url: 'https://rapier.rs', description: 'Moteur physique 2D/3D (WebAssembly).' },
  { id: 'pixijs', name: 'PixiJS', category: 'rendu', tags: ['2d', 'render', 'game'], license: 'MIT', url: 'https://pixijs.com', description: 'Rendu 2D très rapide.' },
  { id: 'lottie', name: 'Lottie', category: 'format', tags: ['2d', 'animation'], license: 'MIT', url: 'https://airbnb.io/lottie/', description: 'Animations vectorielles légères pour web et mobile.' },
  { id: 'wgpu', name: 'wgpu', category: 'rendu', tags: ['render', 'gpu', 'engine'], license: 'MIT / Apache-2.0', url: 'https://wgpu.rs', description: 'Le rendu de BoréalFX : WebGPU, WebGL2, Vulkan, Direct3D 12 ou Metal avec un seul code.' },
  { id: 'bevy-ecs', name: 'bevy_ecs', category: '3d', tags: ['engine', 'game', 'ecs'], license: 'MIT / Apache-2.0', url: 'https://bevy.org', description: 'Entités, composants et systèmes de BoréalFX (utilisé seul, derrière une façade).' },
  { id: 'rust', name: 'Rust', category: 'plateforme', tags: ['performance', 'engine'], license: 'MIT / Apache-2.0', url: 'https://www.rust-lang.org', description: 'Langage de BoréalFX, compilé en WebAssembly ou en natif.' },
  { id: 'wasm', name: 'WebAssembly', category: 'plateforme', tags: ['performance'], license: 'Standard W3C', url: 'https://webassembly.org', description: 'Code natif rapide dans le navigateur.' },
  // Interface & plateformes
  { id: 'react', name: 'React', category: 'interface', tags: ['ui', 'app', 'web'], license: 'MIT', url: 'https://react.dev', description: 'Interfaces générées par le constructeur visuel.' },
  { id: 'vite', name: 'Vite', category: 'plateforme', tags: ['build', 'web'], license: 'MIT', url: 'https://vite.dev', description: 'Assemblage et optimisation des projets web.' },
  { id: 'pwa', name: 'Progressive Web App', category: 'plateforme', tags: ['web', 'offline', 'mobile'], license: 'Standard web', url: 'https://developer.mozilla.org/docs/Web/Progressive_web_apps', description: 'Application installable, fonctionne hors ligne.' },
  { id: 'capacitor', name: 'Capacitor', category: 'plateforme', tags: ['mobile', 'android', 'ios'], license: 'MIT', url: 'https://capacitorjs.com', description: 'Empaquetage pour Android et iOS.' },
  { id: 'tauri', name: 'Tauri', category: 'plateforme', tags: ['desktop'], license: 'MIT / Apache-2.0', url: 'https://tauri.app', description: 'Empaquetage léger pour Windows, macOS et Linux.' },
  // Données & réseau
  { id: 'indexeddb', name: 'IndexedDB', category: 'données', tags: ['storage', 'offline'], license: 'Standard web', url: `${MDN}/IndexedDB_API`, description: 'Base de données locale sur l’appareil.' },
  { id: 'sqlite-wasm', name: 'SQLite (WASM)', category: 'données', tags: ['storage', 'sql'], license: 'Domaine public', url: 'https://sqlite.org/wasm', description: 'Base SQL complète sur l’appareil.' },
  { id: 'websocket', name: 'WebSocket', category: 'réseau', tags: ['realtime', 'network'], license: 'Standard web', url: `${MDN}/WebSockets_API`, description: 'Communication temps réel client ↔ serveur.' },
  { id: 'webrtc', name: 'WebRTC', category: 'réseau', tags: ['realtime', 'p2p', 'audio', 'video'], license: 'Standard web', url: `${MDN}/WebRTC_API`, description: 'Pair-à-pair : jeu en réseau, appels audio/vidéo.' },
  { id: 'web-push', name: 'Push API', category: 'réseau', tags: ['notifications'], license: 'Standard web', url: `${MDN}/Push_API`, description: 'Notifications, même application fermée.' },
  { id: 'rss', name: 'RSS 2.0', category: 'format', tags: ['podcast', 'publish'], license: 'Format ouvert', url: 'https://www.rssboard.org/rss-specification', description: 'Flux de diffusion des podcasts.' },
  { id: 'geolocation', name: 'Geolocation API', category: 'plateforme', tags: ['map'], license: 'Standard web', url: `${MDN}/Geolocation_API`, description: 'Position de l’utilisateur (avec son accord).' },
  // Sécurité & paiement
  { id: 'webauthn', name: 'WebAuthn (passkeys)', category: 'sécurité', tags: ['auth', 'security'], license: 'Standard web', url: `${MDN}/Web_Authentication_API`, description: 'Connexion sans mot de passe.' },
  { id: 'web-crypto', name: 'Web Crypto', category: 'sécurité', tags: ['security', 'encryption'], license: 'Standard web', url: `${MDN}/Web_Crypto_API`, description: 'Chiffrement et signatures.' },
  { id: 'stripe', name: 'Stripe', category: 'paiement', tags: ['payments'], license: 'Service commercial', url: 'https://docs.stripe.com', external: true, description: 'Paiements en ligne (compte requis, commissions).' },
];
