// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { SettingsManifest } from '@objectstack/spec/system';
import { PLATFORM_CAPABILITY_PROVIDERS } from '@objectstack/spec/kernel';
import type { SettingsActionHandler } from '../settings-service.types.js';
import { AI_PROVIDERS, type AiProviderId } from './ai-models.js';

// Visibility expressions are written as inline strings here for
// readability. The spec's ExpressionInputSchema accepts a bare string
// and normalises it at parse time, but the inferred TypeScript output
// type expects `{ dialect, source }` objects. Build the manifest as
// `unknown` first, then cast — keeps the manifest source compact.
//
// The actual LLM adapter selection still happens in
// `@objectstack/service-ai`'s plugin (env-var driven by default).
// This manifest gives operators a UI to inspect and override those
// env-derived defaults without redeploying. AIServicePlugin binds to this
// namespace once the kernel is ready; env-locked settings values use the
// OS_AI_* convention and win over UI-stored values.

/** The provider options, shared by the default provider and the structured-output provider. */
const PROVIDER_OPTIONS = [
  { value: 'gateway', label: 'Vercel AI Gateway' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'google', label: 'Google Generative AI' },
  // Below: providers expose an OpenAI-compatible Chat Completions API,
  // so they reuse the @ai-sdk/openai SDK with a preset base_url. The
  // plugin's buildAdapterFromValues maps these onto provider="openai"
  // + an auto-filled openai_base_url at runtime.
  { value: 'deepseek', label: 'DeepSeek (OpenAI-compatible)' },
  { value: 'dashscope', label: '阿里通义 DashScope (OpenAI-compatible)' },
  { value: 'cloudflare', label: 'Cloudflare AI Gateway (OpenAI-compatible)' },
  { value: 'siliconflow', label: '硅基流动 SiliconFlow (OpenAI-compatible)' },
  { value: 'openrouter', label: 'OpenRouter (OpenAI-compatible)' },
];

/** A provider/model id as Vercel AI Gateway takes it. */
const GATEWAY_MODEL_ID = '[A-Za-z0-9_-]+\\/[A-Za-z0-9._:-]+';
/** A provider/model id as Cloudflare's /compat endpoint takes it. */
const CLOUDFLARE_MODEL_ID = '[A-Za-z0-9_-]+\\/[A-Za-z0-9._:@-]+';
/** Any model id: no whitespace and no comma, which separate ids in a list. */
const ANY_MODEL_ID = '[^\\s,]+';

/** A model list of `item` ids, separated by line breaks or commas; blank is allowed. */
const listPattern = (item: string): string => `^\\s*(?:${item}(?:\\s*[\\n,]\\s*${item})*)?\\s*$`;

/** Shown while the provider is on: it is the default provider, or its toggle is on. */
const on = (provider: string): string =>
  `\${data.provider === '${provider}' || data.${provider}_enabled === true}`;

/** The provider's further models, beside its first model (`<provider>_model`). */
const modelList = (provider: string, pattern: string = listPattern(ANY_MODEL_ID)) => ({
  type: 'textarea', key: `${provider}_models`, label: 'More models', required: false, rows: 3,
  description: 'Further model ids of this provider, one per line. The model above comes first.',
  pattern,
  visible: on(provider),
});

/**
 * The provider's own "Test connection". The default handler checks the
 * provider's form; the AI runtime registers the live check over it.
 */
const testButton = (provider: string) => ({
  type: 'action_button', id: `test_${provider}`, label: 'Test connection', required: false, icon: 'Plug',
  visible: on(provider),
  handler: { kind: 'http', method: 'POST', url: `/api/settings/ai/test_${provider}` },
});

const manifest = {
  namespace: 'ai',
  version: 1,
  label: 'AI',
  icon: 'Sparkles',
  // No knowledge-base wording: the embedder section that serves the knowledge
  // service is contributed only where that service is mounted
  // (`aiEmbedderSettingsSpecifiers` below).
  description:
    'LLM provider, model and credentials used by the platform AI service. ' +
    'The provider SDK package (e.g. @ai-sdk/openai) must be installed on the ' +
    'host for the chosen provider to be loadable at runtime.',
  scope: 'global',
  readPermission: 'manage_platform_settings',
  writePermission: 'manage_platform_settings',
  category: 'Infrastructure',
  order: 30,
  specifiers: [
    // ── Providers ─────────────────────────────────────────────────
    //
    // Several providers may be on at once (see `ai-models.ts` for the model
    // configuration these keys describe and the save rule over them).
    // `provider` keeps its key and its stored values: it is the DEFAULT
    // provider, always on, so a value stored when it was the only provider
    // reads as before. Every other provider is turned on with its
    // `<provider>_enabled` toggle, which the page hides for the default one.
    //
    // [#31960] `provider` has no `default` and no `memory` option. An unset
    // provider reads as unset: a default here is what the page shows as the
    // chosen provider, and `memory` (the echo adapter) is one the AI runtime
    // does not honour as AI, so presenting or saving it told an administrator
    // AI was configured while it was disabled. Whether AI is disabled is the AI
    // runtime's own decision; it states it on this page itself
    // (`registerLiveStatus`), never derived here. Not `required` either: unset
    // is a served state (a provider may come from boot environment variables),
    // and the console blocks every save on the page while a visible required
    // key reads empty, which would keep the Embedder and Observability
    // sections from saving on their own.
    { type: 'group', id: 'provider', label: 'Providers', required: false,
      description: 'Turn on each provider whose models may be used. The default provider is always on.' },
    { type: 'select', key: 'provider', label: 'Default provider', required: false,
      description: 'Serves every request that names no model.',
      options: PROVIDER_OPTIONS,
    },
    { type: 'text', key: 'default_model', label: 'Default model', required: false,
      description: "One of the default provider's models. Leave blank to use its first model." },
    ...AI_PROVIDERS.map((p) => ({
      type: 'toggle', key: `${p.id}_enabled`, label: p.label, required: false, default: false,
      visible: `\${data.provider !== '${p.id}'}`,
    })),

    // ── Vercel AI Gateway ─────────────────────────────────────────
    { type: 'group', id: 'gateway', label: 'Vercel AI Gateway', required: false,
      visible: on('gateway'),
      description: 'Multi-provider router. The model is written provider/model, e.g. anthropic/claude-sonnet-4.6.' },
    { type: 'text', key: 'gateway_model', label: 'Gateway model', required: true,
      description: 'Used instead of the model set in the server configuration. Format: provider/model, e.g. anthropic/claude-sonnet-4.6.',
      pattern: `^${GATEWAY_MODEL_ID}$`,
      visible: on('gateway') },
    modelList('gateway', listPattern(GATEWAY_MODEL_ID)),
    { type: 'password', key: 'gateway_api_key', label: 'Gateway API key',
      required: false, encrypted: true,
      description: 'Optional — required only if the gateway enforces auth.',
      visible: on('gateway') },
    testButton('gateway'),

    // ── OpenAI ───────────────────────────────────────────────────
    { type: 'group', id: 'openai', label: 'OpenAI', required: false,
      visible: on('openai') },
    { type: 'password', key: 'openai_api_key', label: 'OpenAI API key',
      required: true, encrypted: true,
      description: 'Used instead of the key set in the server configuration. Stored encrypted at rest.',
      visible: on('openai') },
    { type: 'text', key: 'openai_model', label: 'Model', required: false, default: 'gpt-6-luna',
      description: 'Default model id. Per-agent overrides take precedence.',
      visible: on('openai') },
    modelList('openai'),
    { type: 'text', key: 'openai_base_url', label: 'Base URL', required: false,
      description: 'Override for Azure OpenAI or self-hosted gateways. Leave blank for api.openai.com.',
      visible: on('openai') },
    testButton('openai'),

    // ── Anthropic ────────────────────────────────────────────────
    { type: 'group', id: 'anthropic', label: 'Anthropic', required: false,
      visible: on('anthropic') },
    { type: 'password', key: 'anthropic_api_key', label: 'Anthropic API key',
      required: true, encrypted: true,
      description: 'Used instead of the key set in the server configuration. Stored encrypted at rest.',
      visible: on('anthropic') },
    { type: 'text', key: 'anthropic_model', label: 'Model', required: false,
      default: 'claude-sonnet-4-6',
      visible: on('anthropic') },
    modelList('anthropic'),
    testButton('anthropic'),

    // ── Google Generative AI ─────────────────────────────────────
    { type: 'group', id: 'google', label: 'Google', required: false,
      visible: on('google') },
    { type: 'password', key: 'google_api_key', label: 'Google API key',
      required: true, encrypted: true,
      description: 'Used instead of the key set in the server configuration. Stored encrypted at rest.',
      visible: on('google') },
    { type: 'text', key: 'google_model', label: 'Model', required: false,
      default: 'gemini-3.6-flash',
      visible: on('google') },
    modelList('google'),
    testButton('google'),

    // ── OpenAI-compatible presets (DeepSeek / DashScope / Cloudflare / …) ──
    //
    // These providers all expose `/v1/chat/completions` in OpenAI shape, so
    // we reuse the `@ai-sdk/openai` SDK with a preset base URL. The plugin
    // normalises `provider=deepseek` (etc.) to `provider=openai` at adapter
    // construction time, injecting the right base URL and a sensible default
    // model id. Users only fill in API key + (optionally) model — the URL
    // is preset, eliminating the #1 onboarding mistake.
    { type: 'group', id: 'deepseek', label: 'DeepSeek', required: false,
      visible: on('deepseek'),
      description: 'OpenAI-compatible API at https://api.deepseek.com. Base URL is auto-filled.' },
    { type: 'password', key: 'deepseek_api_key', label: 'DeepSeek API key',
      required: true, encrypted: true,
      description: 'sk-... — issued at platform.deepseek.com.',
      visible: on('deepseek') },
    { type: 'text', key: 'deepseek_model', label: 'Model', required: false,
      default: 'deepseek-flash',
      description: 'Examples: deepseek-flash, deepseek-v4-pro.',
      visible: on('deepseek') },
    modelList('deepseek'),
    testButton('deepseek'),

    { type: 'group', id: 'dashscope', label: '阿里通义 DashScope', required: false,
      visible: on('dashscope'),
      description: 'OpenAI-compatible endpoint at dashscope.aliyuncs.com/compatible-mode/v1. Base URL is auto-filled.' },
    { type: 'password', key: 'dashscope_api_key', label: 'DashScope API key',
      required: true, encrypted: true,
      description: 'sk-... — issued at dashscope.console.aliyun.com.',
      visible: on('dashscope') },
    { type: 'text', key: 'dashscope_model', label: 'Model', required: false,
      default: 'qwen3.7-plus',
      description: 'Examples: qwen3.7-plus, qwen4-max, qwen3.8-flash.',
      visible: on('dashscope') },
    modelList('dashscope'),
    testButton('dashscope'),

    { type: 'group', id: 'cloudflare', label: 'Cloudflare AI Gateway', required: false,
      visible: on('cloudflare'),
      description:
        'Uses the /compat endpoint, so the model is written provider/model (e.g. ' +
        'openai/gpt-6-luna, anthropic/claude-sonnet-4.6). ' +
        'Note: alibaba/qwen* is NOT supported by Cloudflare /compat — use the DashScope provider for Qwen.' },
    { type: 'text', key: 'cloudflare_account_id', label: 'Cloudflare account id', required: true,
      description: 'The 32-char hex id from your Cloudflare dashboard URL.',
      visible: on('cloudflare') },
    { type: 'text', key: 'cloudflare_gateway_id', label: 'Gateway id', required: false, default: 'default',
      description: 'Gateway name configured in Cloudflare → AI Gateway. Defaults to "default".',
      visible: on('cloudflare') },
    { type: 'password', key: 'cloudflare_api_key', label: 'Cloudflare AI Gateway token',
      required: true, encrypted: true,
      description: 'Issued in AI Gateway → "API tokens" tab (cfut_… or sk_…).',
      visible: on('cloudflare') },
    { type: 'text', key: 'cloudflare_model', label: 'Model', required: false,
      default: 'openai/gpt-6-luna',
      pattern: `^${CLOUDFLARE_MODEL_ID}$`,
      description:
        'Format: provider/model. Allowed providers (per Cloudflare /compat): anthropic, openai, groq, ' +
        'mistral, cohere, perplexity, workers-ai, google-ai-studio, vertex, grok, deepseek, cerebras, baseten, parallel.',
      visible: on('cloudflare') },
    modelList('cloudflare', listPattern(CLOUDFLARE_MODEL_ID)),
    testButton('cloudflare'),

    { type: 'group', id: 'siliconflow', label: '硅基流动 SiliconFlow', required: false,
      visible: on('siliconflow'),
      description: 'OpenAI-compatible endpoint at api.siliconflow.cn/v1. Base URL is auto-filled.' },
    { type: 'password', key: 'siliconflow_api_key', label: 'SiliconFlow API key',
      required: true, encrypted: true,
      visible: on('siliconflow') },
    { type: 'text', key: 'siliconflow_model', label: 'Model', required: false,
      default: 'Qwen/Qwen2.5-7B-Instruct',
      description: 'Examples: Qwen/Qwen3.8-27B, deepseek-ai/DeepSeek-V4.1-Flash, zai-org/GLM-5.3.',
      visible: on('siliconflow') },
    modelList('siliconflow'),
    testButton('siliconflow'),

    { type: 'group', id: 'openrouter', label: 'OpenRouter', required: false,
      visible: on('openrouter'),
      description: 'Multi-provider router at openrouter.ai/api/v1. Base URL is auto-filled.' },
    { type: 'password', key: 'openrouter_api_key', label: 'OpenRouter API key',
      required: true, encrypted: true,
      description: 'sk-or-...',
      visible: on('openrouter') },
    { type: 'text', key: 'openrouter_model', label: 'Model', required: false,
      default: 'openai/gpt-6-luna',
      description: 'Format: provider/model (e.g. anthropic/claude-sonnet-4.6, google/gemini-3.6-flash).',
      visible: on('openrouter') },
    modelList('openrouter'),
    testButton('openrouter'),

    // ── Structured output ────────────────────────────────────────
    // Its own knob, apart from the default model: strict structured-output
    // calls keep the model measured for them whatever the default model is.
    { type: 'group', id: 'structured_output', label: 'Structured output', required: false,
      description: 'The model used for calls that must answer in a fixed data shape. Leave blank to use the default model.' },
    { type: 'select', key: 'structured_output_provider', label: 'Provider', required: false,
      description: 'A provider that is on. Leave blank to use the default provider.',
      options: PROVIDER_OPTIONS,
    },
    { type: 'text', key: 'structured_output_model', label: 'Model', required: false,
      description: "One of that provider's models. Leave blank to use its first model." },

    // ── Generation defaults ──────────────────────────────────────
    { type: 'group', id: 'defaults', label: 'Generation defaults', required: false,
      description: 'Applied when an agent or chat request does not specify its own value.' },
    // No `step` on purpose (#6550 ruling): since #6199 a declared `step` binds
    // as a value constraint on both doors, and temperature's true domain is
    // continuous on [0, 2] — a 0.1 grid refused legal values like `0.15`.
    // `min`/`max` stay: the window IS the true domain, so it binds honestly.
    // The console derives the movement of its slider from the window.
    { type: 'slider', key: 'temperature', label: 'Temperature',
      required: false, default: 0.7, min: 0, max: 2,
      description:
        '0 = deterministic, 2 = highly creative. The built-in assistant uses 0.2 until this is ' +
        'changed. An agent or a request with its own temperature keeps it. Some models ignore ' +
        'this setting, mainly those that reason before they answer.' },
    { type: 'number', key: 'max_tokens', label: 'Max output tokens',
      required: false, default: 4096, min: 1, max: 1048576,
      description: 'Hard cap on tokens generated per response.' },
    { type: 'number', key: 'request_timeout_ms', label: 'Request timeout (ms)',
      required: false, default: 60000, min: 1000, max: 600000 },

    // ── Conversation titles ──────────────────────────────────────
    // After the first assistant turn lands, service-ai fires a one-shot
    // LLM call that asks the model to produce a ≤16-char title and
    // PATCHes it onto the conversation. Without this every row in the
    // sidebar shows "New conversation" + a truncated preview.
    { type: 'group', id: 'titles', label: 'Conversation titles', required: false,
      description: 'Auto-generate a short summary title for new conversations.' },
    { type: 'toggle', key: 'title_generation_enabled', label: 'Auto-summarize conversation titles',
      required: false, default: true,
      description:
        'When on, the LLM is asked to produce a short title after the first assistant ' +
        'reply. Disable to save tokens, or leave the title blank to let users name ' +
        'conversations manually.' },
    { type: 'number', key: 'title_max_length', label: 'Title max length (chars)',
      required: false, default: 16, min: 8, max: 80,
      description: 'Hard cap on the generated title. Anything longer is truncated server-side.',
      visible: "${data.title_generation_enabled !== false}" },

    // ── Observability ────────────────────────────────────────────
    { type: 'group', id: 'observability', label: 'Observability', required: false },
    { type: 'toggle', key: 'trace_enabled', label: 'Record traces',
      required: false, default: true,
      description: 'Keep a record of each AI request and its response, so a conversation can be inspected and replayed when something goes wrong.' },
    { type: 'toggle', key: 'log_prompts', label: 'Log full prompts',
      required: false, default: false,
      description: 'Include rendered prompts (not just metadata) in trace rows.' },
    // The PII warning is an `info_banner` row (`bannerSeverity: 'warning'`), not
    // a sentence in the toggle's help; its copy lives under
    // `settings.ai.banners.log_prompts_warning` in the locale bundles.
    { type: 'info_banner', id: 'log_prompts_warning', label: 'Prompts may contain PII',
      required: false, bannerSeverity: 'warning',
      bannerText: 'May leak PII — disable in regulated environments.' },

    // ── Probe ────────────────────────────────────────────────────
    { type: 'action_button', id: 'test', label: 'Test connection',
      required: false, icon: 'Plug',
      handler: { kind: 'http', method: 'POST', url: '/api/settings/ai/test' } },
    // Escape hatch: clears every saved row in this namespace so the
    // runtime falls back to env auto-detection (AI_GATEWAY_MODEL /
    // OPENAI_API_KEY / …). Without it, a broken saved config can only
    // be removed by editing sys_setting by hand.
    { type: 'action_button', id: 'reset', label: 'Reset to environment defaults',
      required: false, icon: 'RotateCcw',
      handler: { kind: 'http', method: 'POST', url: '/api/settings/ai/reset' } },
  ],
};

/**
 * AI — provider / model / credentials configuration.
 *
 * It carries no embedder section. The embedder keys (`embedder_*`) and the
 * "Test embedder" button configure the text-to-vector provider that only the
 * knowledge service uses, so they are offered only where that service is
 * mounted: `@objectstack/service-knowledge` appends
 * {@link aiEmbedderSettingsSpecifiers} to this namespace when it starts beside
 * a settings service ({@link withAiEmbedderSection}). A deployment without it
 * serves no embedder key: a read or write of one is refused like any key the
 * manifest does not declare.
 */
export const aiSettingsManifest = manifest as unknown as SettingsManifest;

/**
 * The embedder section of the `ai` namespace — the text-to-vector provider the
 * knowledge service uses — contributed by `@objectstack/service-knowledge`
 * when it is mounted, never by default ({@link aiSettingsManifest}).
 *
 * The preset list mirrors @objectstack/embedder-openai's
 * OPENAI_COMPATIBLE_PRESETS so a UI dropdown maps 1:1 to a runtime baseUrl.
 * The "none" choice is the explicit opt-out for an instance that mounts the
 * knowledge service and still wants no embeddings.
 */
export const aiEmbedderSettingsSpecifiers: SettingsManifest['specifiers'] = [
  { type: 'group', id: 'embedder', label: 'Embedder', required: false,
    description:
      'Text → vector provider used by knowledge sources and RAG. ' +
      'Independent from the chat provider above — mix providers freely ' +
      '(e.g. OpenAI for chat + 阿里通义 for embeddings). ' +
      // [ADR-0161 K8, the dated note on item 12] What saving a provider sets off.
      'Once a provider is saved and the server restarted, the content fields each knowledge source lists are sent ' +
      'to this provider for every row the source matches, and the provider bills for them.' },
  { type: 'select', key: 'embedder_provider', label: 'Provider',
    required: false, default: 'none',
    // Read once, when the knowledge service boots (#37094): no hot replacement.
    description:
      'Read when the server starts: a saved change to any embedder setting takes effect after the next restart.',
    options: [
      { value: 'none', label: 'Disabled (no embeddings)' },
      { value: 'openai', label: 'OpenAI' },
      { value: 'azure', label: 'Azure OpenAI' },
      { value: 'dashscope', label: '阿里通义 DashScope' },
      { value: 'zhipu', label: '智谱 BigModel' },
      { value: 'siliconflow', label: '硅基流动 SiliconFlow' },
      { value: 'doubao', label: '火山引擎 Doubao' },
      { value: 'minimax', label: 'MiniMax' },
      { value: 'ollama', label: 'Ollama (local)' },
      { value: 'custom', label: 'Custom (OpenAI-compatible)' },
    ],
  },
  { type: 'password', key: 'embedder_api_key', label: 'Embedder API key',
    required: false, encrypted: true,
    description: 'Bearer token sent as Authorization header. For Ollama any non-empty value works.',
    visible: "${data.embedder_provider && data.embedder_provider !== 'none'}" },
  { type: 'text', key: 'embedder_model', label: 'Model',
    required: false,
    description:
      'Examples — OpenAI: text-embedding-3-small · 阿里通义: text-embedding-v3 · ' +
      '智谱: embedding-3 · 硅基流动: BAAI/bge-m3 · Ollama: bge-m3',
    visible: "${data.embedder_provider && data.embedder_provider !== 'none'}" },
  { type: 'text', key: 'embedder_base_url', label: 'Base URL',
    required: false,
    description:
      'Endpoint root (without /embeddings). Auto-filled from preset; ' +
      'override for proxies or self-hosted gateways.',
    visible: "${data.embedder_provider === 'custom' || data.embedder_provider === 'azure'}" },
  { type: 'number', key: 'embedder_dimensions', label: 'Dimensions',
    required: false, min: 1, max: 8192,
    description:
      'Override output dimensionality (Matryoshka models only — OpenAI v3, 智谱 embedding-3, BGE-m3 dense). ' +
      'Leave blank to use the model default.',
    visible: "${data.embedder_provider && data.embedder_provider !== 'none'}" },
  { type: 'number', key: 'embedder_batch_size', label: 'Batch size',
    required: false, default: 64, min: 1, max: 2048,
    description: 'Chunks sent to the embedding provider in one request. Reduce if hitting provider rate / size limits.',
    visible: "${data.embedder_provider && data.embedder_provider !== 'none'}" },
  { type: 'action_button', id: 'test_embedder', label: 'Test embedder',
    required: false, icon: 'Plug',
    handler: { kind: 'http', method: 'POST', url: '/api/settings/ai/test_embedder' } },
] as unknown as SettingsManifest['specifiers'];

/**
 * `manifest` with the embedder section appended, or `manifest` itself when it
 * already declares it. The knowledge service registers the result over the
 * `ai` namespace it found registered.
 */
export function withAiEmbedderSection(manifest: SettingsManifest): SettingsManifest {
  const keys = new Set(manifest.specifiers.map((s) => s.key ?? s.id));
  if (aiEmbedderSettingsSpecifiers.some((s) => keys.has(s.key ?? s.id))) return manifest;
  return { ...manifest, specifiers: [...manifest.specifiers, ...aiEmbedderSettingsSpecifiers] };
}

/**
 * The live-call hint the three real-provider branches of `ai/test` end with.
 *
 * An operator who configures a provider here and presses "Test connection" was
 * told, in three places, to "Mount @objectstack/service-ai to exercise live
 * calls" — an instruction this platform's own capability roster contradicts.
 * `PLATFORM_CAPABILITY_PROVIDERS.ai` declares `edition: 'cloud'`, which
 * `CapabilityEdition` defines as "realized only by a cloud runtime tier; there
 * is **no installable version in the open edition**": exactly the un-followable
 * "add it to your dependencies" that framework#3366 exists to make legible. The
 * instruction is kept — an operator may well have a cloud tier — and gains the
 * boundary it was missing, so one who does not can see the path is closed.
 *
 * Read FROM the roster rather than hand-written a fourth time. The `note` field
 * is documented as "surfaced verbatim inside the preflight / boot error so the
 * message carries its own context", and `packages/cli`'s capability preflight
 * already interpolates it this way (#10921 / PR #11266); a copy here could drift
 * from spec with both still green. Deliberately no tolerant fallback for a
 * missing entry: a hand-written substitute silently replacing the spec-owned
 * claim is the very defect this card is about, and three tests across two
 * packages pin the entry's presence.
 *
 * The registry half is what the roster does NOT say, and it is why the hint
 * cannot stop at "requires cloud". Measured 2026-08-23, unauthenticated public
 * npm registry, with `@objectstack/spec` + `@objectstack/cli` as positive
 * controls and `@objectstack/service-ai-studio` — the sibling `edition: 'cloud'`
 * entry — as a negative control (404, so a 200 here is not "cloud packages are
 * published anyway"): `@objectstack/service-ai` returns **200**, 57 versions,
 * highest **10.3.0** (2026-06-23) — entirely below the 11.3.0 cut the note
 * names, i.e. the pre-cloud tail left on the registry. So the install does not
 * 404; it SUCCEEDS, pinning a seven-major-old runtime, and 10.3.0 exact-pins
 * `@objectstack/spec@10.3.0` against this repo's 17.2.0, resolving a second spec
 * beside this one. Succeeding wrongly is worse than failing, so the hint says
 * so. The sentence carries none of those numbers — it derives its boundary from
 * the roster note — but re-measure before treating them as current.
 */
const AI_RUNTIME_HINT = (() => {
  const ai = PLATFORM_CAPABILITY_PROVIDERS.ai;
  const note = ai.note ? ` (${ai.note})` : '';
  return (
    `Live calls need ${ai.package}${note}, which this platform does not ship: it is ` +
    'realized only by an ObjectOS Cloud tier, so there is no open-edition version to ' +
    'install. The name does still resolve on the public npm registry, but only at ' +
    'versions from before that cut — installing it pins a pre-cloud AI runtime and a ' +
    'second @objectstack/spec beside this one instead of enabling AI here.'
  );
})();

/**
 * Built-in fallback action handler for `ai/test`. The real
 * implementation that issues a live `chat()` round-trip lives in
 * `@objectstack/service-ai` and overrides this stub via
 * `registerAction` on `kernel:ready` (mirrors the storage pattern).
 *
 * This fallback only validates the form so the button is still useful
 * when the AI plugin is absent (e.g. in a unit-test kernel that mounts
 * settings only).
 */
export const aiTestActionHandler: SettingsActionHandler = async ({ values, payload }) => {
  // The Settings UI may POST the current (possibly unsaved) form state
  // either as `{ values: {...} }` (nested) or as a bare `{ key: value }`
  // map (Studio default). Prefer those over the persisted snapshot so
  // operators can validate edits before hitting "Save".
  const overrides = extractOverrides(payload);
  const merged: Record<string, unknown> = { ...values, ...overrides };
  values = merged;
  // [#31960] An absent provider is "not configured", never a provider: the
  // stub used to read it as `memory` and answer a success the AI runtime does
  // not honour. Same answer shape as `ai/test_embedder` for `none`.
  if (merged.provider === null || typeof merged.provider === 'undefined' || String(merged.provider).trim() === '') {
    return {
      ok: false,
      severity: 'warning',
      message: 'No AI provider is configured. Pick a provider and fill in its fields to test the connection.',
    };
  }
  const provider = String(merged.provider);
  if (provider === 'gateway') {
    if (!values.gateway_model) {
      return { ok: false, severity: 'error', message: 'Gateway model is required (e.g. anthropic/claude-sonnet-4.6).' };
    }
    return {
      ok: true,
      severity: 'info',
      message: `Vercel AI Gateway configured (model=${values.gateway_model}). ${AI_RUNTIME_HINT}`,
    };
  }
  // Cloudflare needs more than just an API key.
  if (provider === 'cloudflare') {
    if (!values.cloudflare_account_id) {
      return { ok: false, severity: 'error', message: 'Cloudflare account id is required.' };
    }
    if (!values.cloudflare_api_key) {
      return { ok: false, severity: 'error', message: 'Cloudflare AI Gateway token is required.' };
    }
    const model = values.cloudflare_model ?? '(default openai/gpt-6-luna)';
    return {
      ok: true,
      severity: 'info',
      message: `Cloudflare AI Gateway configured (model=${model}). ${AI_RUNTIME_HINT}`,
    };
  }
  const keyField = `${provider}_api_key`;
  if (!values[keyField]) {
    return { ok: false, severity: 'error', message: `${provider} API key is required.` };
  }
  const modelField = `${provider}_model`;
  const model = values[modelField] ?? '(default)';
  return {
    ok: true,
    severity: 'info',
    message: `${provider} configured (model=${model}). ${AI_RUNTIME_HINT}`,
  };
};

/**
 * Built-in fallback handler for one provider's own "Test connection"
 * (`ai/test_<provider>`): the `ai/test` form check, run for that provider
 * whichever provider is the default. The AI runtime replaces it with a live
 * call via `registerAction`, as it does `ai/test`.
 */
export function aiProviderTestActionHandler(provider: AiProviderId): SettingsActionHandler {
  return (args) =>
    aiTestActionHandler({
      ...args,
      values: { ...args.values, ...extractOverrides(args.payload), provider },
      payload: undefined,
    });
}

/** The fallback handler of every provider's "Test connection", keyed by action id. */
export const aiProviderTestActionHandlers: Readonly<Record<string, SettingsActionHandler>> = Object.freeze(
  Object.fromEntries(AI_PROVIDERS.map((p) => [`test_${p.id}`, aiProviderTestActionHandler(p.id)])),
);

/**
 * Handler for `ai/test_embedder` ("Test embedder"). Registered by
 * `@objectstack/service-knowledge` together with the embedder section it
 * contributes ({@link aiEmbedderSettingsSpecifiers}); a deployment without the
 * knowledge service has neither the button nor this handler.
 *
 * It checks form completeness only — a provider is chosen, an API key is
 * present (Ollama excepted), a Base URL is present for `custom` / `azure` —
 * and sends NO embedding request. Nothing in this repository replaces it with
 * a live probe (a plugin that did would call `SettingsService.registerAction`,
 * which replaces this handler). So its success message says what was checked
 * and that no request was sent, and names no package whose mounting would make
 * this check live — none does.
 */
export const aiTestEmbedderActionHandler: SettingsActionHandler = async ({ values, payload }) => {
  const overrides = extractOverrides(payload);
  const merged: Record<string, unknown> = { ...values, ...overrides };
  const provider = String(merged.embedder_provider ?? 'none');

  if (provider === 'none') {
    return {
      ok: false,
      severity: 'warning',
      message: 'Embedder is disabled. Pick a provider to enable knowledge / RAG.',
    };
  }

  // For Ollama, an API key is conventionally `ollama` but not enforced.
  if (provider !== 'ollama' && !merged.embedder_api_key) {
    return {
      ok: false,
      severity: 'error',
      message: `${provider} embedder requires an API key.`,
    };
  }

  if ((provider === 'custom' || provider === 'azure') && !merged.embedder_base_url) {
    return {
      ok: false,
      severity: 'error',
      message: `${provider} embedder requires a Base URL.`,
    };
  }

  const model = merged.embedder_model ?? '(provider default)';
  return {
    ok: true,
    severity: 'info',
    message:
      `${provider} embedder settings are complete (model=${model}). ` +
      'This checks the form only — no embedding request was sent.',
  };
};

function extractOverrides(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== 'object') return {};
  const p = payload as Record<string, unknown>;
  if (p.values && typeof p.values === 'object' && p.values !== null) {
    return p.values as Record<string, unknown>;
  }
  return p;
}
