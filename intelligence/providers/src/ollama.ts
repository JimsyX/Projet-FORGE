import { z } from 'zod';
import { describeModel, type ProviderAdapter } from '@eco/ai-hub';
import { callJson, callLines, fetchTransport, probe, ProviderError, type HttpTransport } from './transport.ts';

/** Contexte maximal demandé à Ollama : au-delà, la mémoire utilisée grimpe vite. */
export const OLLAMA_MAX_CONTEXT = 8192;

const Tags = z.object({
  models: z.array(
    z.object({
      name: z.string(),
      // Un modèle « cloud » passe par ce moteur mais calcule sur Internet (Ollama le dit avec ces champs).
      remote_model: z.string().optional(),
      remote_host: z.string().optional(),
      details: z.object({ parameter_size: z.string().optional(), context_length: z.number().optional() }).partial().optional(),
      capabilities: z.array(z.string()).optional(),
    }),
  ),
});

const Chat = z.object({
  message: z.object({ content: z.string() }),
  prompt_eval_count: z.number().optional(),
  eval_count: z.number().optional(),
});

/** Une ligne de la réponse au fil de l'eau. `thinking` : la réflexion du modèle, jamais montrée. */
const ChatLine = z.object({
  message: z.object({ content: z.string().default(''), thinking: z.string().optional() }).optional(),
  done: z.boolean().optional(),
  done_reason: z.string().optional(),
  prompt_eval_count: z.number().optional(),
  eval_count: z.number().optional(),
  error: z.string().optional(),
});

const PullLine = z.object({ status: z.string().optional(), total: z.number().optional(), completed: z.number().optional(), digest: z.string().optional(), error: z.string().optional() });

function parseLine<T>(schema: z.ZodType<T>, line: string): T {
  let data: unknown;
  try {
    data = JSON.parse(line);
  } catch {
    data = undefined;
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new ProviderError('réponse inattendue du moteur');
  return parsed.data;
}

export interface OllamaOptions {
  id?: string;
  label?: string;
  /** Défaut : http://127.0.0.1:11434 (doit être une adresse locale). */
  baseUrl?: string;
  /** Desktop : transport du backend Rust. */
  transport?: HttpTransport;
}

/**
 * Ollama : IA locale, installation simple, gère le téléchargement des modèles. L'IA du téléphone (ADR-170)
 * parle comme lui, par le backend de Forge : même fournisseur, autre transport.
 */
export function ollama(options: OllamaOptions = {}): ProviderAdapter {
  const id = options.id ?? 'ollama';
  const transport = options.transport ?? fetchTransport(options.baseUrl ?? 'http://127.0.0.1:11434', { local: true });
  return {
    id,
    label: options.label ?? 'Ollama',
    location: 'local',
    available: (signal) => probe(transport, '/api/version', signal),
    async listModels(signal) {
      const parsed = Tags.safeParse(await callJson(transport, { method: 'GET', path: '/api/tags', signal }));
      if (!parsed.success) throw new ProviderError('réponse inattendue du moteur (liste des modèles)');
      // Un modèle qui calcule ailleurs n'est pas « sur ton appareil » : il n'est jamais proposé.
      const here = parsed.data.models.filter((m) => !m.remote_model && !m.remote_host && !/[:-]cloud$/i.test(m.name));
      return here.map((m) =>
        describeModel(id, m.name, 'local', {
          parameterSize: m.details?.parameter_size,
          contextTokens: Math.min(m.details?.context_length ?? OLLAMA_MAX_CONTEXT, OLLAMA_MAX_CONTEXT),
          engineCapabilities: m.capabilities,
        }),
      );
    },
    async complete(request, signal, onText) {
      const body = {
        model: request.model,
        messages: request.messages,
        stream: !!onText,
        // Sans réflexion préalable : sur un ordinateur modeste, elle prend plus de temps que la réponse.
        think: false,
        ...(request.json ? { format: 'json' } : {}),
        options: {
          num_ctx: OLLAMA_MAX_CONTEXT,
          ...(request.maxTokens ? { num_predict: request.maxTokens } : {}),
          ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
        },
      };
      const call = { method: 'POST' as const, path: '/api/chat', body, signal, sensitivity: request.sensitivity };
      if (onText) {
        let text = '';
        let last: z.infer<typeof ChatLine> | undefined;
        await callLines(transport, call, (line) => {
          const part = parseLine(ChatLine, line);
          if (part.error) throw new ProviderError(`le moteur s’est arrêté : ${part.error}`);
          const delta = part.message?.content ?? '';
          text += delta;
          onText(delta);
          if (part.done) last = part;
        });
        if (!last) throw new ProviderError('la réponse du moteur s’est interrompue');
        return { text, inputTokens: last.prompt_eval_count, outputTokens: last.eval_count, finish: last.done_reason === 'length' ? 'length' : 'stop' };
      }
      const parsed = Chat.safeParse(await callJson(transport, call));
      if (!parsed.success) throw new ProviderError('réponse inattendue du moteur');
      return { text: parsed.data.message.content, inputTokens: parsed.data.prompt_eval_count, outputTokens: parsed.data.eval_count };
    },
    async install(model, { onProgress, signal, grant }) {
      // Un modèle est fait de plusieurs morceaux : l'avancement est leur somme.
      const parts = new Map<string, { total: number; done: number }>();
      let ok = false;
      await callLines(transport, { method: 'POST', path: '/api/pull', body: { model, stream: true }, signal, grant }, (line) => {
        const p = parseLine(PullLine, line);
        if (p.error) throw new ProviderError(`téléchargement impossible : ${p.error}`);
        if (p.status === 'success') ok = true;
        if (p.digest && p.total) {
          parts.set(p.digest, { total: p.total, done: p.completed ?? 0 });
          const all = [...parts.values()];
          onProgress?.({ done: all.reduce((n, x) => n + x.done, 0), total: all.reduce((n, x) => n + x.total, 0) });
        }
      });
      if (!ok) throw new ProviderError('le téléchargement s’est interrompu');
    },
  };
}
