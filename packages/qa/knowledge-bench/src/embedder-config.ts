// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The embedder the operator supplies, read from the environment under the
 * SAME names a server reads its `ai.embedder_*` settings from
 * (`OS_AI_EMBEDDER_*`, the settings service's `OS_<NAMESPACE>_<KEY>` override
 * rule), and resolved by the SAME resolver the knowledge service's plugin
 * calls at boot (`resolveEmbedderSettings` in `@objectstack/embedder-openai`),
 * so the benchmark measures the embedder a server would build:
 *
 * - `OS_AI_EMBEDDER_PROVIDER` — a preset of `@objectstack/embedder-openai`
 *   (`openai`, `azure`, `dashscope`, `zhipu`, `siliconflow`, `doubao`,
 *   `minimax`, `ollama`) or `custom`. Unset, empty or `none`: no embedder,
 *   and the run records "not measured".
 * - `OS_AI_EMBEDDER_API_KEY` — required except for `ollama`.
 * - `OS_AI_EMBEDDER_BASE_URL` — required for `custom` and `azure`, and read
 *   only for those two; every other provider uses its preset endpoint.
 * - `OS_AI_EMBEDDER_MODEL`, `OS_AI_EMBEDDER_DIMENSIONS`,
 *   `OS_AI_EMBEDDER_BATCH_SIZE` — optional.
 *
 * Pure: it reads the record it is handed and builds nothing. The key is
 * handed to the embedder and never into a reading ({@link describeEmbedder}).
 */

import {
  EMBEDDER_BASE_URL_PROVIDERS,
  embedderSettingsHost,
  resolveEmbedderSettings,
  type ResolvedEmbedderSettings,
} from '@objectstack/embedder-openai';

/** The environment names the operator sets, by the `ai` setting each overrides. */
export const EMBEDDER_ENV = {
  provider: 'OS_AI_EMBEDDER_PROVIDER',
  apiKey: 'OS_AI_EMBEDDER_API_KEY',
  baseUrl: 'OS_AI_EMBEDDER_BASE_URL',
  model: 'OS_AI_EMBEDDER_MODEL',
  dimensions: 'OS_AI_EMBEDDER_DIMENSIONS',
  batchSize: 'OS_AI_EMBEDDER_BATCH_SIZE',
} as const;

/** The `ai` setting each environment name overrides (`OS_AI_<KEY>`). */
const SETTING_OF: Record<keyof typeof EMBEDDER_ENV, string> = {
  provider: 'embedder_provider',
  apiKey: 'embedder_api_key',
  baseUrl: 'embedder_base_url',
  model: 'embedder_model',
  dimensions: 'embedder_dimensions',
  batchSize: 'embedder_batch_size',
};

/** The embedder a run builds: the settings the shared resolver resolved. */
export type EmbedderConfig = ResolvedEmbedderSettings;

export type EmbedderResolution =
  | { kind: 'configured'; config: EmbedderConfig }
  /** No embedder: the run is "not measured" for `reason`. `misconfigured` says the operator set something that does not hold. */
  | { kind: 'unconfigured'; misconfigured: boolean; reason: string };

function read(env: Record<string, string | undefined>, name: string): string | undefined {
  const v = env[name];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

/**
 * The `ai.embedder_*` values the environment sets, keyed as the settings
 * namespace keys them; an unset or blank variable is not saved.
 */
export function embedderSettingsFromEnv(env: Record<string, string | undefined>): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [field, name] of Object.entries(EMBEDDER_ENV) as [keyof typeof EMBEDDER_ENV, string][]) {
    const v = read(env, name);
    if (v !== undefined) values[SETTING_OF[field]] = v;
  }
  return values;
}

/** The environment name that overrides the `ai` setting `key`. */
function envNameOf(key: string): string {
  return `OS_AI_${key.toUpperCase()}`;
}

/** Resolve the operator's embedder from `env`. */
export function resolveEmbedderConfig(env: Record<string, string | undefined>): EmbedderResolution {
  const resolution = resolveEmbedderSettings(embedderSettingsFromEnv(env));
  if (resolution.kind === 'disabled') {
    const provider = read(env, EMBEDDER_ENV.provider);
    return {
      kind: 'unconfigured',
      misconfigured: false,
      reason: `no embedder is configured (${EMBEDDER_ENV.provider} is ${provider === 'none' ? "'none'" : 'unset'})`,
    };
  }
  if (resolution.kind === 'invalid') {
    const name = envNameOf(resolution.key);
    const reason =
      resolution.problem === 'missing'
        ? `the '${resolution.provider}' embedder needs ${name}`
        : resolution.problem === 'not_positive_integer'
          ? `${name} is not a positive integer`
          : `${EMBEDDER_ENV.provider} is '${resolution.provider}', which names no preset endpoint and takes no ${EMBEDDER_ENV.baseUrl}`;
    return { kind: 'unconfigured', misconfigured: true, reason };
  }
  return { kind: 'configured', config: resolution.settings };
}

/** What a reading says about the embedder: never the key, and of the endpoint only its host. */
export interface EmbedderDescriptor {
  provider: string;
  model?: string;
  dimensions?: number;
  endpointHost?: string;
}

/**
 * The reading's embedder: the endpoint's host is named for the providers whose
 * endpoint is the operator's base URL (`custom`, `azure`); a preset's is fixed.
 */
export function describeEmbedder(config: EmbedderConfig, measured?: { model?: string; dimensions?: number }): EmbedderDescriptor {
  const endpointHost = EMBEDDER_BASE_URL_PROVIDERS.has(config.provider) ? embedderSettingsHost(config) : undefined;
  const model = measured?.model ?? config.model;
  const dimensions = measured?.dimensions ?? config.dimensions;
  return {
    provider: config.provider,
    ...(model === undefined ? {} : { model }),
    ...(dimensions === undefined ? {} : { dimensions }),
    ...(endpointHost === undefined ? {} : { endpointHost }),
  };
}
