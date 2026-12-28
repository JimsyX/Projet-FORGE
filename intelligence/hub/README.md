# @eco/ai-hub — Intelligence Hub

L'aiguilleur de l'IA de Forge. Pour chaque demande :

1. **Classe** la sensibilité (`classify`) : un secret (clé, mot de passe) → `secret`, jamais envoyé ;
   des données personnelles (e-mail, téléphone, IBAN, sécurité sociale, carte) → `confidential`.
   Le niveau retenu est le plus élevé entre le détecté, le déclaré et celui du projet.
2. **Applique la politique** (`PolicyStore`) : mode (`local-only`, `auto`, `cloud-only`), niveaux permis
   vers l'extérieur, modèles « aperçu », coût. Par marque, avec des réglages par projet. **L'IA distante est
   éteinte au départ** ; élargir son accès demande ton accord (Forge Control, ou le backend de l'application
   par `RemoteSwitch`).
3. **Choisit le modèle** (`route`, fonction pure) : filtres stricts, puis le plus adapté, local d'abord. Une
   conversation (`bestLocal`) prend le meilleur de l'appareil, et le distant seulement s'il n'y en a aucun.
4. **Demande l'autorisation** `ai.cloud.sensitive` à chaque envoi de données non publiques.
5. **Exécute** (au fil de l'eau avec `onText`, arrêt par `signal`), se replie seulement sur des modèles permis, **journalise sans contenu**.

```ts
const policy = await PolicyStore.open(storage, gate);
const hub = new Hub({ brand: 'forge', providers: [ollama()], policy, gate });
const r = await hub.run({ agent: 'assistant', parts: [{ text: 'Bonjour' }] });
await hub.run({ agent: 'assistant', history, parts }, signal, (texte) => afficher(texte));
await hub.install('qwen3.5:4b', { onProgress }); // un modèle de `models.json`, après ton accord
```

`hubProvider(hub)` branche aussi le Hub comme dernier niveau de `forge.ai()` ; l'application Forge ne s'en sert
plus depuis la conversation (`@eco/ai-chat`).

Spécification : [docs/AI_ARCHITECTURE.md](../../docs/AI_ARCHITECTURE.md). Tests : `test/hub.test.ts`.
