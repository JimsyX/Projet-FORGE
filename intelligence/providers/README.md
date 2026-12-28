# @eco/ai-providers — moteurs d'IA

| Fonction | Moteur | Notes |
|---|---|---|
| `ollama()` | Ollama (`127.0.0.1:11434`) | API native : liste des modèles avec leur taille (sans ceux qui calculent sur Internet), conversation au fil de l'eau, téléchargement d'un modèle |
| `llamaCpp()` | `llama-server` (`127.0.0.1:8080`) | API compatible OpenAI, au fil de l'eau |
| `openAICompatible()` | tout serveur `/v1/chat/completions` | local, ou distant **uniquement** avec un transport backend ; un moteur distant répond d'un bloc |

Un moteur est joint par un `HttpTransport` : `fetchTransport` (navigateur, Node ; un moteur local doit
être sur cette machine), ou les transports du desktop (`apps/forge-web/src/desktop.ts`) qui passent par
le backend Rust — c'est lui qui ajoute la clé d'une IA distante, jamais la page.

Test avec un vrai Ollama : `OLLAMA_TEST_URL=http://127.0.0.1:11434 pnpm test`.
