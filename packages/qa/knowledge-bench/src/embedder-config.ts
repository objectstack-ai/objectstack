// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The embedder the operator supplies, read from the environment under the
 * SAME names a server reads its `ai.embedder_*` settings from
 * (`OS_AI_EMBEDDER_*`, the settings service's `OS_<NAMESPACE>_<KEY>` override
 * rule), resolved the way the knowledge service's plugin resolves them:
 *
 * - `OS_AI_EMBEDDER_PROVIDER` — `openai`, `azure`, `dashscope`, `zhipu`,
 *   `siliconflow`, `doubao`, `minimax`, `ollama` or `custom`. Unset, empty or
 *   `none`: no embedder, and the run records "not measured".
 * - `OS_AI_EMBEDDER_API_KEY` — required except for `ollama`.
 * - `OS_AI_EMBEDDER_BASE_URL` — required for `custom` and `azure`, and read
 *   only for those two; every other provider uses its preset endpoint.
 * - `OS_AI_EMBEDDER_MODEL`, `OS_AI_EMBEDDER_DIMENSIONS`,
 *   `OS_AI_EMBEDDER_BATCH_SIZE` — optional.
 *
 * Pure: it reads the record it is handed and builds nothing. The key is
 * handed to the embedder and never into a reading ({@link describeEmbedder}).
 */

/** The providers the settings page offers, `none` aside. */
export const EMBEDDER_PROVIDERS = [
  'openai',
  'azure',
  'dashscope',
  'zhipu',
  'siliconflow',
  'doubao',
  'minimax',
  'ollama',
  'custom',
] as const;
export type EmbedderProvider = (typeof EMBEDDER_PROVIDERS)[number];

/** The environment names the operator sets. */
export const EMBEDDER_ENV = {
  provider: 'OS_AI_EMBEDDER_PROVIDER',
  apiKey: 'OS_AI_EMBEDDER_API_KEY',
  baseUrl: 'OS_AI_EMBEDDER_BASE_URL',
  model: 'OS_AI_EMBEDDER_MODEL',
  dimensions: 'OS_AI_EMBEDDER_DIMENSIONS',
  batchSize: 'OS_AI_EMBEDDER_BATCH_SIZE',
} as const;

/** The providers whose endpoint is the saved base URL, as on the settings page. */
const BASE_URL_PROVIDERS: ReadonlySet<string> = new Set(['custom', 'azure']);

export interface EmbedderConfig {
  provider: EmbedderProvider;
  apiKey: string;
  /** Set for `custom` and `azure` only; the others use their preset. */
  baseUrl?: string;
  model?: string;
  dimensions?: number;
  batchSize?: number;
}

export type EmbedderResolution =
  | { kind: 'configured'; config: EmbedderConfig }
  /** No embedder: the run is "not measured" for `reason`. `misconfigured` says the operator set something that does not hold. */
  | { kind: 'unconfigured'; misconfigured: boolean; reason: string };

function read(env: Record<string, string | undefined>, name: string): string | undefined {
  const v = env[name];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

function positiveInteger(env: Record<string, string | undefined>, name: string): number | undefined | null {
  const v = read(env, name);
  if (v === undefined) return undefined;
  return /^\d+$/.test(v) && Number(v) > 0 ? Number(v) : null;
}

/** Resolve the operator's embedder from `env`. */
export function resolveEmbedderConfig(env: Record<string, string | undefined>): EmbedderResolution {
  const provider = read(env, EMBEDDER_ENV.provider);
  if (provider === undefined || provider === 'none') {
    return {
      kind: 'unconfigured',
      misconfigured: false,
      reason: `no embedder is configured (${EMBEDDER_ENV.provider} is ${provider === 'none' ? "'none'" : 'unset'})`,
    };
  }
  if (!(EMBEDDER_PROVIDERS as readonly string[]).includes(provider)) {
    return {
      kind: 'unconfigured',
      misconfigured: true,
      reason: `${EMBEDDER_ENV.provider} is '${provider}', which is none of ${EMBEDDER_PROVIDERS.join(', ')}`,
    };
  }
  const apiKey = read(env, EMBEDDER_ENV.apiKey) ?? (provider === 'ollama' ? 'ollama' : undefined);
  if (apiKey === undefined) {
    return { kind: 'unconfigured', misconfigured: true, reason: `the ${provider} embedder needs ${EMBEDDER_ENV.apiKey}` };
  }
  const baseUrl = BASE_URL_PROVIDERS.has(provider) ? read(env, EMBEDDER_ENV.baseUrl) : undefined;
  if (BASE_URL_PROVIDERS.has(provider) && baseUrl === undefined) {
    return { kind: 'unconfigured', misconfigured: true, reason: `the ${provider} embedder needs ${EMBEDDER_ENV.baseUrl}` };
  }
  const dimensions = positiveInteger(env, EMBEDDER_ENV.dimensions);
  const batchSize = positiveInteger(env, EMBEDDER_ENV.batchSize);
  if (dimensions === null || batchSize === null) {
    const name = dimensions === null ? EMBEDDER_ENV.dimensions : EMBEDDER_ENV.batchSize;
    return { kind: 'unconfigured', misconfigured: true, reason: `${name} is not a positive integer` };
  }
  const model = read(env, EMBEDDER_ENV.model);
  return {
    kind: 'configured',
    config: {
      provider: provider as EmbedderProvider,
      apiKey,
      ...(baseUrl === undefined ? {} : { baseUrl }),
      ...(model === undefined ? {} : { model }),
      ...(dimensions === undefined ? {} : { dimensions }),
      ...(batchSize === undefined ? {} : { batchSize }),
    },
  };
}

/** What a reading says about the embedder: never the key, and of the endpoint only its host. */
export interface EmbedderDescriptor {
  provider: EmbedderProvider;
  model?: string;
  dimensions?: number;
  endpointHost?: string;
}

export function describeEmbedder(config: EmbedderConfig, measured?: { model?: string; dimensions?: number }): EmbedderDescriptor {
  let endpointHost: string | undefined;
  if (config.baseUrl !== undefined) {
    try {
      endpointHost = new URL(config.baseUrl).host;
    } catch {
      endpointHost = undefined;
    }
  }
  const model = measured?.model ?? config.model;
  const dimensions = measured?.dimensions ?? config.dimensions;
  return {
    provider: config.provider,
    ...(model === undefined ? {} : { model }),
    ...(dimensions === undefined ? {} : { dimensions }),
    ...(endpointHost === undefined ? {} : { endpointHost }),
  };
}
