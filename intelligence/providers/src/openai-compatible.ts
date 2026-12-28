import { z } from 'zod';
import { describeModel, type ProviderAdapter } from '@eco/ai-hub';
import type { EngineLocation, ModelInfo } from '@eco/contracts';
import { callJson, callLines, fetchTransport, probe, ProviderError, type HttpTransport } from './transport.ts';

const Models = z.object({ data: z.array(z.object({ id: z.string() })) });
const Completion = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }) })).min(1),
  usage: z.object({ prompt_tokens: z.number().optional(), completion_tokens: z.number().optional() }).partial().optional(),
});

/** Un morceau de réponse au fil de l'eau (« data: {…} »). */
const Chunk = z.object({
  choices: z.array(z.object({ delta: z.object({ content: z.string().nullish() }).optional(), finish_reason: z.string().nullish() })),
  usage: z.object({ prompt_tokens: z.number().optional(), completion_tokens: z.number().optional() }).nullish(),
});

export interface OpenAICompatibleOptions {
  id: string;
  label: string;
  location: EngineLocation;
  /** Adresse du serveur (sans « /v1 »). Locale obligatoire si `location` vaut « local ». */
  baseUrl?: string;
  transport?: HttpTransport;
  /** Modèles déclarés (fournisseurs distants) : sinon, lus sur « /v1/models ». */
  models?: ModelInfo[];
  /** Contexte des modèles lus sur le serveur (défaut 8192). */
  contextTokens?: number;
  /** Champs propres à ce serveur, ajoutés à chaque demande. */
  extra?: Record<string, unknown>;
}

/**
 * Un seul adaptateur pour tous les serveurs « compatibles OpenAI » : llama.cpp (`llama-server`),
 * et les fournisseurs distants — ces derniers uniquement via le backend, qui détient la clé.
 */
export function openAICompatible(options: OpenAICompatibleOptions): ProviderAdapter {
  if (!options.transport && !options.baseUrl) throw new ProviderError(`${options.label} : adresse ou transport requis`);
  if (options.location === 'cloud' && !options.transport) {
    // Une IA distante demande une clé : elle ne doit jamais se trouver dans la page.
    throw new ProviderError(`${options.label} : un moteur distant passe obligatoirement par le backend (clé hors de la page)`);
  }
  const transport = options.transport ?? fetchTransport(options.baseUrl!, { local: true });
  return {
    id: options.id,
    label: options.label,
    location: options.location,
    available: (signal) => (options.models ? Promise.resolve(options.models.length > 0) : probe(transport, '/v1/models', signal)),
    async listModels(signal) {
      if (options.models) return options.models;
      const parsed = Models.safeParse(await callJson(transport, { method: 'GET', path: '/v1/models', signal }));
      if (!parsed.success) throw new ProviderError(`réponse inattendue de ${options.label} (liste des modèles)`);
      return parsed.data.data.map((m) => describeModel(options.id, m.id, options.location, { contextTokens: options.contextTokens ?? 8192 }));
    },
    async complete(request, signal, onText) {
      // Une IA distante passe par le backend, qui relit la réponse entière (il en retire la clé) : elle arrive d'un bloc.
      const live = onText && options.location === 'local';
      const body = {
        ...options.extra,
        model: request.model,
        messages: request.messages,
        stream: !!live,
        ...(live ? { stream_options: { include_usage: true } } : {}),
        ...(request.maxTokens ? { max_tokens: request.maxTokens } : {}),
        ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
        ...(request.json ? { response_format: { type: 'json_object' } } : {}),
      };
      const call = { method: 'POST' as const, path: '/v1/chat/completions', body, signal, grant: request.grant, sensitivity: request.sensitivity };
      if (live) {
        let text = '';
        let finish: 'stop' | 'length' | undefined;
        let usage: z.infer<typeof Chunk>['usage'];
        await callLines(transport, call, (line) => {
          if (!line.startsWith('data:')) return; // commentaires et noms d'événements du protocole
          const data = line.slice(5).trim();
          if (data === '[DONE]') return;
          const part = readChunk(data, options.label);
          usage = part.usage ?? usage;
          const choice = part.choices[0];
          if (!choice) return;
          const delta = choice.delta?.content ?? '';
          text += delta;
          onText(delta);
          if (choice.finish_reason) finish = choice.finish_reason === 'length' ? 'length' : 'stop';
        });
        if (!finish) throw new ProviderError(`la réponse de ${options.label} s’est interrompue`);
        return { text, inputTokens: usage?.prompt_tokens, outputTokens: usage?.completion_tokens, finish };
      }
      const parsed = Completion.safeParse(await callJson(transport, call));
      if (!parsed.success) throw new ProviderError(`réponse inattendue de ${options.label}`);
      const text = parsed.data.choices[0]!.message.content ?? '';
      onText?.(text);
      return {
        text,
        inputTokens: parsed.data.usage?.prompt_tokens,
        outputTokens: parsed.data.usage?.completion_tokens,
      };
    },
  };
}

function readChunk(data: string, label: string): z.infer<typeof Chunk> {
  let json: unknown;
  try {
    json = JSON.parse(data);
  } catch {
    json = undefined;
  }
  const error = typeof json === 'object' && json && 'error' in json ? (json as { error: { message?: unknown } }).error : undefined;
  if (error) throw new ProviderError(`${label} s’est arrêté : ${String(error.message ?? 'erreur')}`);
  const parsed = Chunk.safeParse(json);
  if (!parsed.success) throw new ProviderError(`réponse inattendue de ${label}`);
  return parsed.data;
}

/** llama.cpp (`llama-server`) : plus léger qu'Ollama, adapté aux machines modestes. */
export const llamaCpp = (options: { baseUrl?: string; transport?: HttpTransport } = {}) =>
  openAICompatible({ id: 'llamacpp', label: 'llama.cpp', location: 'local', baseUrl: options.baseUrl ?? 'http://127.0.0.1:8080', transport: options.transport, extra: { chat_template_kwargs: { enable_thinking: false } } });
