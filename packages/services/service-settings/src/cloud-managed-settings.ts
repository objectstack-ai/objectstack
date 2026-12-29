// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The settings a cloud-managed environment does not offer at its doors (#33891).
 *
 * A hosted environment's file storage and its AI provider are provided and
 * configured by the hosting platform, so an administrator of the environment
 * neither sees nor changes them. A hosted environment sends no text messages
 * either: no `sms` service is mounted there, so its page is not offered (see
 * "The refusal" for how that differs). Whether this process is hosted is
 * `isCloudManaged()` from `@objectstack/core` (`OS_CLOUD_MANAGED=1`) and
 * nothing else; a self-hosted deployment never sets it, and there every door
 * answers exactly as before.
 *
 * ## A door check, not a registry withholding
 *
 * The registry stays whole. The storage service reads
 * `settings.getNamespace('storage')` for its adapter and its limits on every
 * pass, and `SettingsService.get` throws `UnknownKeyError` for an unregistered
 * key, so withholding the manifest at `init()` (what the branding namespace
 * does under a walled posture) would break the hosted readers this platform
 * configures through. The hiding happens where a CALLER meets the settings:
 *
 *  - `GET /api/settings`: a whole-hidden namespace is left out of the list, and
 *    a per-key namespace is served without its hidden keys;
 *  - `GET /api/settings/:namespace`: a whole-hidden namespace is refused, a
 *    per-key namespace is served without its hidden keys (manifest, values and
 *    `live`);
 *  - `PUT /api/settings/:namespace`: a whole-hidden namespace is refused, and a
 *    write that names any hidden key is refused WHOLE, nothing written, the way
 *    `setMany` refuses a write that names an unknown key;
 *  - `POST /api/settings/:namespace/:actionId`: the refused actions;
 *  - the data API's read of `sys_setting` / `sys_platform_setting` and their
 *    audit trails (`settings-read-door.ts`): the hidden rows are filtered out
 *    for every caller that is not the system.
 *
 * In-process readers (the storage service, the AI service) call the service
 * directly and keep reading every key, but never a stored value of a hidden
 * one: resolution leaves such a row out ({@link rowsInForce}), so the key
 * answers from its environment variable, else its default. A row an
 * administrator saved before the platform managed the key is thereby no longer
 * in force, and it is not deleted. In-process WRITERS do not get the
 * same latitude: `SettingsService.setMany` refuses a write naming a hidden key
 * for every caller, the system included (see the next section).
 *
 * ## Settings history: the platform's configuration never enters it
 *
 * What a hosted environment does not show or accept is decided here; what its
 * history holds follows from where values come from. The hosting platform
 * configures these settings through environment variables, which store no
 * row. Not every hidden key travels the settings environment-variable rung:
 * the platform withholds every `password`-type key from that rung, and the
 * tenant store's credentials arrive on a separate explicit list. None of them
 * is stored as a settings row, so the platform's configuration never enters
 * the customer's audit trail. And no new history row can name a hidden key on a hosted
 * process, because every row that records a settings change is written behind
 * one write entry that refuses it.
 *
 * The writers of a row that names a settings key, each with why:
 *
 *  - `SettingsService.setMany`: the write entry. It alone stores a manifest
 *    key's row (`upsertRow`), and with it come the history rows: the
 *    `sys_setting_audit` / `sys_platform_setting_audit` row (`auditWriter`),
 *    the `config_change` row in `sys_audit_log` (`audit`, see
 *    `config-change-audit.ts`), the audit plugin's mirror rows over the stored
 *    row (`sys_audit_log`, `sys_activity`), the change event, and a secret's
 *    `sys_secret` cipher row. `set`, `resetNamespace`, the built-in `reset`
 *    action and any action handler that clears the namespace all reach it (a
 *    reset names only keys with a stored row in force, so never a hidden one). On
 *    a hosted process it runs {@link assertWriteServed} first, for every
 *    caller, so a write naming a hidden key, a clear included, is refused
 *    before any of these exists.
 *  - `SettingsService.recordOnce`: writes `sys_platform_setting` only under a
 *    namespace starting with `INTERNAL_RECORD_NAMESPACE_PREFIX`, which no
 *    manifest registers and no hidden namespace starts with.
 *  - The environment-variable rung: read at resolve time, never stored.
 *  - Outside this package, a direct write to the settings stores is an
 *    operator's upgrade step, not a settings change: the CLI's organization
 *    ownership apply moves existing rows in SQL, below the data engine, so it
 *    records a move of a stored value, never a new one. No other code in this
 *    repository writes those stores.
 *
 * Measured, a hosted kernel has no in-process writer of a hidden key: its
 * in-process writers are the locale seed (`localization`), the AI-builder
 * group step (`ai_builder`), the auth plugin (`auth`, `access_policy`; its
 * write of `localization` went with #46460), and the AI service's `ai/reset` handler, whose action the
 * hosted door refuses before it runs. A writer added later that names a hidden key fails at the
 * write entry, loudly (`cloud-managed-write-entry.pin.test.ts`), instead of
 * recording the platform's value where the environment's administrators read.
 *
 * The readers of settings-change history: the six settings routes and the
 * data-API read of the four settings stores ask this table (above). The audit
 * plugin's `sys_audit_log` and `sys_activity` do not, and need not for new
 * rows, by the writer census above. What they may still hold are rows of
 * changes an environment's own administrators made through the settings door
 * before the platform managed these settings. Those stay in its audit trail as
 * they are: they are that environment's own history, and the trail is
 * append-only. So the accurate statement is that a hosted environment does not
 * show or accept changes to these settings, and changes its administrators
 * made before the platform managed them stay in its audit trail.
 *
 * ## The refusal
 *
 * `409 RESOURCE_CONFLICT`, no code minted: the house answer of every
 * cloud-managed door (plugin-auth's `cloudManagedRefusal`, cloud-connection's
 * platform-managed doors), on the same rule — the refusal comes from the
 * runtime's state, not from the request. It is told apart from
 * `404 UNKNOWN_NAMESPACE` by its code, and `details.managedBy: 'platform'`
 * names the reason, so the console can draw "managed by the platform" instead
 * of "no such page".
 *
 * A namespace the platform does NOT provide (`provides: null`, the `sms`
 * channel) is refused as an unregistered one instead: `404 UNKNOWN_NAMESPACE`,
 * so the console says the page does not exist. "Managed by the platform" would
 * promise a channel nobody runs. The registry stays whole for it too: `os
 * secret orphans` attributes stored secrets by the registered manifests.
 */

import { isCloudManaged } from '@objectstack/core';
import { UnknownNamespaceError } from './settings-service.types.js';

/** What a cloud-managed environment hides of one namespace. */
export interface CloudManagedNamespaceRule {
  /** `'*'` hides the whole namespace; a list hides those keys only. */
  readonly keys: '*' | readonly string[];
  /** The actions refused (`'*'` = every action). */
  readonly actions: '*' | readonly string[];
  /**
   * What the platform provides here, for the refusal's sentence. `null`: it
   * provides nothing, the feature is absent from a hosted environment, and the
   * doors answer as for an unregistered namespace. Only with `keys: '*'`.
   */
  readonly provides: string | null;
}

/**
 * The hosted projection. ONE table, read by every door.
 *
 * `ai` hides per key: the providers, the default and structured-output models
 * and the per-provider sections (models and credentials), the generation
 * defaults (temperature, max output, timeout) and the embedder (its provider,
 * model and credentials). The conversation-title
 * keys stay served. Its `test` / `test_embedder` buttons and
 * each provider's `test_<provider>` exercise the hidden credentials, and `reset`
 * clears every stored `ai` row, hidden ones included, so all of them are refused.
 */
export const CLOUD_MANAGED_HIDDEN_SETTINGS: Readonly<Record<string, CloudManagedNamespaceRule>> = Object.freeze({
  storage: {
    keys: '*',
    actions: '*',
    provides: 'file storage',
  },
  // No `sms` service is mounted on a hosted environment, so nothing would send.
  sms: {
    keys: '*',
    actions: '*',
    provides: null,
  },
  ai: {
    keys: Object.freeze([
      'provider', 'default_model',
      'gateway_enabled', 'openai_enabled', 'anthropic_enabled', 'google_enabled', 'deepseek_enabled',
      'dashscope_enabled', 'cloudflare_enabled', 'siliconflow_enabled', 'openrouter_enabled',
      'gateway_model', 'gateway_models', 'gateway_api_key',
      'openai_api_key', 'openai_model', 'openai_models', 'openai_base_url',
      'anthropic_api_key', 'anthropic_model', 'anthropic_models',
      'google_api_key', 'google_model', 'google_models',
      'deepseek_api_key', 'deepseek_model', 'deepseek_models',
      'dashscope_api_key', 'dashscope_model', 'dashscope_models',
      'cloudflare_account_id', 'cloudflare_gateway_id', 'cloudflare_api_key', 'cloudflare_model', 'cloudflare_models',
      'siliconflow_api_key', 'siliconflow_model', 'siliconflow_models',
      'openrouter_api_key', 'openrouter_model', 'openrouter_models',
      'structured_output_provider', 'structured_output_model',
      'temperature', 'max_tokens', 'request_timeout_ms',
      'embedder_provider', 'embedder_api_key', 'embedder_model', 'embedder_base_url',
      'embedder_dimensions', 'embedder_batch_size',
    ]),
    actions: Object.freeze([
      'test', 'test_embedder', 'reset',
      'test_gateway', 'test_openai', 'test_anthropic', 'test_google', 'test_deepseek',
      'test_dashscope', 'test_cloudflare', 'test_siliconflow', 'test_openrouter',
    ]),
    provides: 'the AI provider, its model and credentials',
  },
});

/** The keys of `ai` a hosted environment still serves — the complement, pinned. */
export const CLOUD_MANAGED_SERVED_AI_KEYS: readonly string[] = Object.freeze([
  'title_generation_enabled', 'title_max_length',
]);

/** The `details` a cloud-managed refusal carries. */
export interface SettingsCloudManagedDetails {
  namespace: string;
  managedBy: 'platform';
  keys?: string[];
  actionId?: string;
}

/** A settings door refused because the hosting platform manages what was asked for. */
export class SettingsCloudManagedError extends Error {
  readonly details: SettingsCloudManagedDetails;
  constructor(message: string, details: SettingsCloudManagedDetails) {
    super(message);
    this.name = 'SettingsCloudManagedError';
    this.details = details;
  }
}

/** The status and code every cloud-managed settings refusal answers. */
export const SETTINGS_CLOUD_MANAGED_STATUS = 409;
export const SETTINGS_CLOUD_MANAGED_CODE = 'RESOURCE_CONFLICT' as const;

/** The rule for a namespace in THIS process: none when it is not cloud-managed. */
export function cloudManagedRule(namespace: string): CloudManagedNamespaceRule | undefined {
  if (!isCloudManaged()) return undefined;
  return Object.prototype.hasOwnProperty.call(CLOUD_MANAGED_HIDDEN_SETTINGS, namespace)
    ? CLOUD_MANAGED_HIDDEN_SETTINGS[namespace]
    : undefined;
}

/**
 * The stored rows of `namespace` that resolution may answer from: on a
 * cloud-managed process, none that names a hidden key. Such a row can only
 * date from before the platform managed the key (`setMany` refuses one now),
 * and nobody can see or clear it at a door, so it must not outrank what the
 * platform provides. Self-hosted, every row.
 */
export function rowsInForce<R extends { key: string }>(namespace: string, rows: R[]): R[] {
  const rule = cloudManagedRule(namespace);
  if (!rule) return rows;
  if (rule.keys === '*') return [];
  const hidden = new Set(rule.keys);
  return rows.filter((row) => !hidden.has(row.key));
}

function prefix(rule: CloudManagedNamespaceRule): string {
  return `This environment is cloud-managed: ${rule.provides} is provided and configured by the hosting platform`;
}

/** Refuse a read or write of a namespace hidden whole. */
export function assertNamespaceServed(namespace: string, verb: 'read' | 'write'): void {
  const rule = cloudManagedRule(namespace);
  if (rule?.keys !== '*') return;
  if (rule.provides === null) throw new UnknownNamespaceError(namespace);
  throw new SettingsCloudManagedError(
    `${prefix(rule)}, so its settings are not ${verb === 'read' ? 'shown' : 'changed'} here.`
      + (verb === 'write' ? ' Nothing was written.' : ''),
    { namespace, managedBy: 'platform' },
  );
}

/** Refuse a write that names any hidden key — the whole write, nothing applied. */
export function assertWriteServed(namespace: string, keys: Iterable<string>): void {
  assertNamespaceServed(namespace, 'write');
  const rule = cloudManagedRule(namespace);
  if (!rule || rule.keys === '*') return;
  const hidden = new Set(rule.keys);
  const named = [...keys].filter((k) => hidden.has(k));
  if (named.length === 0) return;
  throw new SettingsCloudManagedError(
    `${prefix(rule)}, so ${named.map((k) => `'${k}'`).join(', ')} cannot be changed here. Nothing was written.`,
    { namespace, managedBy: 'platform', keys: named },
  );
}

/** Refuse an action the hosted projection refuses. */
export function assertActionServed(namespace: string, actionId: string): void {
  const rule = cloudManagedRule(namespace);
  if (!rule) return;
  if (rule.actions !== '*' && !rule.actions.includes(actionId)) return;
  if (rule.provides === null) throw new UnknownNamespaceError(namespace);
  throw new SettingsCloudManagedError(
    `${prefix(rule)}, so '${actionId}' is not run here.`,
    { namespace, managedBy: 'platform', actionId },
  );
}

interface SpecifierLike { type?: string; key?: string; id?: string; handler?: unknown }

/**
 * The manifest a hosted caller is served: hidden keys removed, refused action
 * buttons removed, and every group (with the layout items under it) whose
 * section is left with no served key removed. A section runs from a `group`
 * to the next one; items before the first group form their own section.
 */
export function projectManifest<M extends { namespace: string; specifiers: readonly unknown[] }>(manifest: M): M {
  const rule = cloudManagedRule(manifest.namespace);
  if (!rule || rule.keys === '*') return manifest;
  const hidden = new Set(rule.keys);
  const refusedAction = (id: string | undefined) =>
    id !== undefined && (rule.actions === '*' || rule.actions.includes(id));
  const sections: SpecifierLike[][] = [];
  for (const s of manifest.specifiers as SpecifierLike[]) {
    if (s.type === 'group' || sections.length === 0) sections.push([]);
    sections[sections.length - 1].push(s);
  }
  const served: SpecifierLike[] = [];
  for (const section of sections) {
    const kept = section.filter((s) => {
      if (s.key !== undefined) return !hidden.has(s.key);
      if (s.type === 'action_button') return !refusedAction(s.id);
      return true;
    });
    const keyed = section.some((s) => s.key !== undefined);
    const servesAKey = kept.some((s) => s.key !== undefined);
    // A section that held keys and kept none goes whole: its heading and its
    // banners describe settings this environment does not offer. A keyless
    // section (action buttons only) keeps what survived.
    if (keyed && !servesAKey) continue;
    served.push(...kept);
  }
  return { ...manifest, specifiers: served };
}

/** The list a hosted caller is served: whole-hidden namespaces left out, the rest projected. */
export function projectManifestList<M extends { namespace: string; specifiers: readonly unknown[] }>(manifests: M[]): M[] {
  return manifests
    .filter((m) => cloudManagedRule(m.namespace)?.keys !== '*')
    .map((m) => projectManifest(m));
}

/** A key-indexed map with a namespace's hidden keys removed. */
export function projectKeyed<V>(namespace: string, values: Record<string, V>): Record<string, V> {
  const rule = cloudManagedRule(namespace);
  if (!rule || rule.keys === '*') return values;
  const hidden = new Set(rule.keys);
  return Object.fromEntries(Object.entries(values).filter(([k]) => !hidden.has(k)));
}

/**
 * The row predicate the data-API read door ANDs in for a non-system caller in
 * a hosted process: no row of a whole-hidden namespace, and no row of a hidden
 * key. `null` when nothing is hidden (self-hosted). Built only from the shapes
 * the read door already composes (`$and`, `$or`, `$nin`).
 */
export function cloudManagedRowScope(): Record<string, unknown> | null {
  if (!isCloudManaged()) return null;
  const whole: string[] = [];
  const perKey: Record<string, unknown>[] = [];
  for (const [namespace, rule] of Object.entries(CLOUD_MANAGED_HIDDEN_SETTINGS)) {
    if (rule.keys === '*') whole.push(namespace);
    else perKey.push({ $or: [{ namespace: { $nin: [namespace] } }, { key: { $nin: [...rule.keys] } }] });
  }
  const terms: Record<string, unknown>[] = [];
  if (whole.length > 0) terms.push({ namespace: { $nin: whole } });
  terms.push(...perKey);
  if (terms.length === 0) return null;
  return terms.length === 1 ? terms[0] : { $and: terms };
}
