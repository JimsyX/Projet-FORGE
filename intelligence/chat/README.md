# @eco/ai-chat — la conversation de Forge AI

Une conversation gardée sur l'appareil (ADR-169). Sans dépendance à l'interface ni au domaine : l'application lui
donne ce que Forge sait (`known`), la fiche d'un projet (`project`) et le Hub.

```ts
const chat = new Chat({ store: new ConversationStore(storage), hub: async () => hub, known, project, system: systemPrompt(faits) });
const c = await chat.send('Trouve trois idées de jeux', { onText, signal });
await chat.send('Développe la deuxième', { conversationId: c.id });
```

- **`Chat`** : garde le message, puis répond. Forge d'abord, sans IA, s'il est sûr du sujet ; sinon l'IA. `answer`
  refait la dernière réponse (« Réessayer », « Demander plutôt à l'IA »). Un secret, un message vide ou trop long
  n'est ni gardé, ni envoyé.
- **`ConversationStore`** : 8 000 caractères par message, 1 million en tout. Une conversation illisible est
  ignorée, jamais réparée au hasard. `forgetProject` efface celles d'un projet supprimé.
- **`historyOf`** : ce que l'IA relit, 12 000 caractères au plus, du plus récent au plus ancien. Un secret inventé
  par l'IA est masqué.
- Avec un projet, tout ce qui part prend la confidentialité du projet ; sans projet, c'est « public », et une
  donnée personnelle reste détectée par le Hub.

Tests : `test/chat.test.ts`. Page : `apps/forge-web/src/views/Assistant.tsx`.
