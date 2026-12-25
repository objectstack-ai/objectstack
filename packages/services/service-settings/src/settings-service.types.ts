// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * SettingsService — the runtime implementation of ADR-0007.
 *
 * Responsibilities:
 *  - Maintain an in-memory registry of `SettingsManifest` instances.
 *  - Read/write values from the shared `sys_setting` K/V table via the
 *    `objectql` data engine, with an in-memory fallback so the service
 *    is usable before a real persistence layer is wired up (e.g. unit
 *    tests, bootstrap, control-plane mock).
 *  - Resolve effective values with `OS_* env > Tenant > User > Default`
 *    precedence and tag every value with provenance.
 *  - Encrypt-at-rest for `encrypted: true` specifiers using a pluggable
 *    {@link CryptoAdapter}.
 *  - Record every successful write on BOTH audit ledgers, best-effort, with
 *    encrypted values masked to a digest (#8145 — 以实现定契约, so this line
 *    states what is built rather than what was once intended):
 *      · `sys_audit_log` with `action: 'config_change'` — the platform-wide
 *        compliance ledger, via {@link SettingsAuditSink}. This is what the
 *        shipped `config_changes` list view and any
 *        `$filter={"action":"config_change"}` read. It carries the value
 *        before and after the write, readable for a key that is not
 *        secret-valued (#30923).
 *      · `sys_setting_audit` with `action: 'set' | 'reset'` — the
 *        settings-specific append-only trail, via {@link SettingsAuditWriter},
 *        carrying `namespace`/`key`/`scope`/`old_hash`/`new_hash`/`source`
 *        which the generic ledger has no columns for.
 *    A REFUSED write is not a successful one and emits NEITHER row: the
 *    fail-closed crypto refusal (#8026) is raised before anything is
 *    persisted, so no ledger records a write that did not happen.
 *    Both sinks are optional and both are best-effort — a failing audit write
 *    is reported, never raised, because it must not undo a settings write that
 *    already landed.
 *  - Dispatch `runAction` for `action_button` specifiers — used by
 *    "Test connection" / "Send test email" etc.
 *
 * The service is intentionally framework-agnostic: it doesn't import
 * the HTTP server, the plugin context, or the audit object schema. The
 * plugin wires those pieces up.
 */

// ADR-0069 — the posture's ONE type, derived by core from its declaration on
// `ExecutionContextSchema`; type-only, so the service stays framework-agnostic.
import type { AuthGate } from '@objectstack/core';
import type { FieldError } from '@objectstack/spec/api';
import type { SettingsActionResult, SpecifierScope } from '@objectstack/spec/system';
import { type CryptoAdapter } from './crypto-adapter.js';

/** Caller identity used by the resolver and audit log. */
export interface SettingsContext {
  /** Calling user id, when known. Required for `scope: 'user'` reads. */
  userId?: string;
  /** Tenant / project id. Reserved for multi-tenant deployments. */
  tenantId?: string;
  /** Permissions held by the caller (used by REST authz). */
  permissions?: string[];
  /** Source IP / request id for audit correlation. */
  requestId?: string;
  /**
   * [Finding-1] Marks a context that arrived across the HTTP trust boundary
   * (set by the settings routes) as opposed to a trusted in-process/boot caller.
   * When true, the service ENFORCES the manifest's `readPermission` /
   * `writePermission` and drops the "empty permissions ⇒ pass-through" escape —
   * so an unauthenticated request can neither enumerate protected namespaces nor
   * write. In-process callers (seed/boot/kernel.getService('settings')) leave it
   * unset and skip those permission checks. That trust is not unconditional: on
   * a cloud-managed process (`OS_CLOUD_MANAGED=1`) a write naming a key the
   * hosting platform manages is refused whatever this flag says, for the
   * in-process caller too (`SettingsService.setMany`, `cloud-managed-settings.ts`).
   */
  enforced?: boolean;
  /**
   * ADR-0069 — the caller's authentication-policy posture: present only while
   * the session is held out of protected resources until it remediates (an
   * expired password, enforced MFA not yet enrolled). The same shape and
   * meaning as `ExecutionContext.authGate`.
   *
   * A context resolver puts it here from the session it read, through
   * `normalizeAuthGate` (`@objectstack/core`); `SettingsServicePlugin`'s
   * verified resolver does. The settings routes refuse a context carrying it
   * with `403` and the gate's own `code` and `message`, on every route, before
   * any settings logic runs.
   *
   * Optional: a host resolver that never sets it mounts the family exactly as
   * before. A host that bridges the routes onto its own server with its own
   * resolver sets it to have its held sessions refused too.
   */
  authGate?: AuthGate;
}

/**
 * How a settings call's computed prose is written — never who calls or what
 * they may do, which is {@link SettingsContext}'s alone.
 */
export interface SettingsDisplayOptions {
  /**
   * The caller's display language (BCP-47), for prose a
   * {@link SettingsWritePredicate} refusal, a {@link SettingsLiveStatusProvider}
   * statement or a {@link SettingsActionHandler} answer composes. The settings
   * routes pass it from the request (`Accept-Language`, else `?locale`).
   * Absent, such prose is written in English.
   */
  locale?: string;
}

/**
 * [#30203] The HTTP request a write arrived on: its headers and the
 * transport's own peer address (`IHttpRequest.headers` / `remoteAddress`).
 * It identifies and authorizes nothing (that is {@link SettingsContext}'s), and
 * it is never stored or logged.
 */
export interface SettingsRequestTransport {
  headers?: Record<string, string | string[] | undefined>;
  remoteAddress?: string;
}

/** How a settings WRITE is carried out beyond its context: its prose, and the request it arrived on. */
export interface SettingsWriteOptions extends SettingsDisplayOptions {
  /**
   * [#30203] The request the write arrived on. The settings routes set it on a
   * save, for a {@link SettingsWritePredicate} that judges the change against
   * the caller's own connection (plugin-auth's `allowed_ip_ranges`, which must
   * not lock out the address saving it). Absent on an in-process write.
   */
  transport?: SettingsRequestTransport;
}

/** Storage row shape used by both the engine and the in-memory store. */
export interface SettingsRow {
  namespace: string;
  key: string;
  scope: SpecifierScope;
  user_id: string | null;
  /**
   * The organization a `tenant` or `user` row belongs to — part of the row
   * identity `sys_setting` declares, `(organization_id, namespace, key, scope,
   * user_id)`. Written from the caller's `SettingsContext.tenantId`; `null` for
   * a row written with no organization and for every `global` row (whose store,
   * `sys_platform_setting`, has no organization column).
   */
  organization_id?: string | null;
  value: unknown | null;
  value_enc: string | null;
  encrypted: boolean;
  /**
   * When true, lower-scope rows for the same (namespace, key) are
   * read-only — the resolver still returns this row's value and the
   * mutation API throws `SettingsLockedError`. Only meaningful on
   * upper-scope rows (`global`, `tenant`). (Phase 2)
   */
  locked?: boolean;
  /** Human-readable reason the lock was applied (UI tooltip). */
  locked_reason?: string | null;
  updated_at?: string;
  updated_by?: string | null;
}

/**
 * Minimal data-engine surface used by the SettingsService. Mirrors the
 * methods we actually call so we can stub it cleanly in tests without
 * pulling the whole `IDataEngine`.
 */
export interface SettingsEngine {
  find(
    objectName: string,
    opts: {
      where?: Record<string, unknown>;
      limit?: number;
      bypassTenantAudit?: boolean;
      /**
       * Execution context for the read, forwarded VERBATIM to the data engine.
       * `SettingsService` sends `{ isSystem: true }` on its own `sys_setting`
       * reads; an adapter that drops it hands the engine a context with no
       * principal and no system opt-in. Same forwarding rule as `update`'s
       * `context` below.
       */
      context?: Record<string, unknown>;
    },
  ): Promise<any[]>;
  insert(
    objectName: string,
    data: Record<string, unknown>,
    opts?: {
      bypassTenantAudit?: boolean;
      /** Forwarded VERBATIM, as on `find` and `update`. */
      context?: Record<string, unknown>;
    },
  ): Promise<any>;
  update(
    objectName: string,
    opts: {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
      bypassTenantAudit?: boolean;
      /**
       * Execution context for the write, forwarded VERBATIM to the data
       * engine's `options.context` (#8030).
       *
       * `SettingsService` sends `{ isSystem: true }` here for its own row
       * writes, because `sys_setting.value_enc` and `updated_by` are declared
       * `readonly: true` and the engine strips author-declared read-only
       * columns from a NON-system caller's UPDATE payload
       * (`stripReadonlyFields`). Without it a secret rotation inserts the new
       * ciphertext, answers 200 with a correctly redacted body, and leaves
       * `value_enc` pointing at the OLD handle — the rotated-away credential
       * stays in force, and the ciphertext just written is orphaned.
       *
       * ⛔ An adapter over `IDataEngine` MUST forward this. Dropping it
       * restores the defect, and every response-visible signal still says the
       * write landed: the ONLY thing that reports it is a server-side error
       * from `SettingsService.reapRotatedSecret`, which re-reads the row,
       * sees it still naming the old handle, and refuses to reap (#8262).
       *
       * ⚠️ Between #8063 and #8262 the consequence was worse than the
       * paragraph above, and an adapter written against that window's docs is
       * exposed to it: the reaper INFERRED the repoint from
       * `previousEnc !== nextEnc` and deleted the handle the row still named
       * — destroying the credential in force and leaving a dangling
       * `value_enc` that reads as empty, unrecoverably (the audit trail
       * records digests, never handles or ciphertext). The reaper verifies
       * rather than infers now, so this failure is recoverable again. That is
       * not a licence to drop `context`: your rotations still do not happen.
       */
      context?: Record<string, unknown>;
    },
  ): Promise<any>;
  delete?(objectName: string, opts: { where: Record<string, unknown> }): Promise<any>;
}

/**
 * Optional audit hook — service-settings won't crash if absent.
 *
 * [#8145] This is the GENERIC-ledger sink: the plugin wires it to
 * `sys_audit_log` with `action: 'config_change'`
 * ({@link buildConfigChangeAuditSink} in `config-change-audit.ts`), which is
 * what makes the shipped `config_changes` list view and the
 * `$filter={"action":"config_change"}` reproduction in #7675 return rows. The
 * slot pre-dates that card and was documented as writing there all along; what
 * was missing was a plugin supplying it, so every settings write landed only on
 * {@link SettingsAuditWriter}'s `sys_setting_audit`.
 *
 * ⚠️ A sink's `record` MUST NOT be relied on to succeed and must not be used to
 * veto a write: the settings service calls it AFTER the row is persisted and
 * swallows anything it throws (see the call site). `sys_audit_log` is owned by
 * the optional `plugin-audit`, so on a deployment without that plugin the write
 * genuinely cannot land, and a settings write must not fail for it.
 */
export interface SettingsAuditSink {
  record(entry: {
    namespace: string;
    key: string;
    scope: SpecifierScope;
    userId?: string;
    /**
     * [#8145] Tenant context of the caller, when known. Recorded on the ledger
     * row's `tenant_id`, the column the ledger's organization row scope reads,
     * for a tenant- or user-scope change. A GLOBAL-scope change is about no
     * organization, so its row carries none (ADR-0131 D7).
     */
    tenantId?: string;
    actor?: string;
    action: 'set' | 'reset';
    valueDigest: string;
    /**
     * [#30923] The value the write stored, READABLE — the after half of the
     * `config_change` row (ADR-0007 § Audit & history: every write records its
     * before and after).
     *
     * Present only on a `set` of a key that is not secret-valued. A
     * secret-valued key is one its manifest declares `encrypted: true`, which
     * `type: 'password'` forces (the service's `encryptedKeys`): its write is
     * described by `valueDigest` alone, masked `<encrypted:…>`, and never by
     * this field. Absent on a `reset`, which stores nothing.
     */
    value?: unknown;
    /**
     * [#30923] What the write REPLACED — the before half: the value the same
     * stored row (the one `recordId` names) held before this write.
     *
     * `null` when that row held no value: a first write, or a row an earlier
     * reset cleared. Otherwise `digest` fingerprints the previous value,
     * masked exactly as `valueDigest` is, and `value` is the previous value
     * READABLE, present only when neither the key nor the row it replaced
     * (a row stored `encrypted: true`) is secret-valued.
     */
    previous?: { value?: unknown; digest: string } | null;
    encrypted: boolean;
    requestId?: string;
    /**
     * The id of the stored settings row the write landed on: a `sys_setting`
     * row for a tenant or user value, a `sys_platform_setting` row for a global
     * one. Recorded as the ledger row's `record_id`, beside the object
     * `scope` selects, so the ledger names the settings row the same way the
     * CRUD mirror's row about that write does. `null` or absent when the store
     * returned no id (the in-memory fallback).
     */
    recordId?: string | null;
  }): Promise<void> | void;
}

/**
 * Persistence hook for the `sys_secret` object — used by the secret
 * split introduced in Phase 3. When provided, `SettingsService` writes
 * encrypted specifier values via `ICryptoProvider` into `sys_secret`
 * and stores only the handle id in `sys_setting.value_enc`. When
 * absent, the legacy inline `crypto.encrypt → value_enc` path is used.
 */
export interface SettingsSecretStore {
  /** Insert a new secret row; returns the row id (handle id). */
  insert(row: {
    id: string;
    namespace: string;
    key: string;
    kms_key_id: string;
    alg: string;
    version: number;
    ciphertext: string;
  }): Promise<{ id: string }>;
  /** Look up the latest ciphertext for a handle id; null when missing. */
  get(id: string): Promise<{
    id: string;
    namespace: string;
    key: string;
    kms_key_id: string;
    alg: string;
    version: number;
    ciphertext: string;
  } | null>;
  /** Replace an existing secret row (used by rotateKey). */
  update(id: string, patch: {
    kms_key_id?: string;
    alg?: string;
    version?: number;
    ciphertext?: string;
  }): Promise<void>;
  /**
   * Destroy the row a rotated-away handle names (#8030) — OPTIONAL.
   *
   * Called after a write has repointed `sys_setting.value_enc`, so the row
   * being deleted is unreferenced by construction. The point is security, not
   * housekeeping: a rotation exists to make the previous credential stop
   * existing, and an orphan `sys_secret` row is a decryptable copy of exactly
   * the value the admin retired — one more per rotation, forever.
   *
   * Optional so that a store which genuinely cannot delete (and every
   * pre-existing test double) keeps working: absence means the orphans are
   * accepted, and the rotation itself still lands. A throw is swallowed and
   * reported — it must never turn a successful rotation into an error.
   */
  delete?(id: string): Promise<void>;
}

/**
 * Append-only writer for the settings audit trail — Phase 3. The tenant and
 * user rungs' rows go to `sys_setting_audit`; the global rung's go to the
 * deployment-level `sys_platform_setting_audit` (ADR-0131 D7), the way the
 * values split between `sys_setting` and `sys_platform_setting`. Distinct from {@link SettingsAuditSink} (which writes the
 * generic `sys_audit_log` `config_change` row) so audit consumers can subscribe
 * to settings activity without scanning the firehose.
 *
 * [#8145] Both are wired in production and both fire on the same write — the
 * dual-write half of the 2026-08-12 ruling. The rows are not duplicates: the
 * fields below (`namespace`, `key`, `scope`, `oldHash`/`newHash`, `source`,
 * `reason`) have no columns on `sys_audit_log`, and this table is what the
 * platform QA checklist reads for per-key settings history.
 */
export interface SettingsAuditWriter {
  write(entry: {
    namespace: string;
    key: string;
    scope: SpecifierScope;
    action: 'set' | 'reset' | 'lock' | 'unlock' | 'rotate';
    source?: 'ui' | 'api' | 'migration' | 'import' | 'system';
    actorId?: string;
    oldHash?: string | null;
    newHash?: string | null;
    encrypted: boolean;
    requestId?: string;
    reason?: string;
    /**
     * [ADR-0131 D3/D9] The organization whose value changed — the settings
     * row's own. Absent for a global value.
     */
    organizationId?: string;
  }): Promise<void> | void;
}

/** Action handler signature for `Specifier.type === 'action_button'`. */
export type SettingsActionHandler = (input: {
  namespace: string;
  actionId: string;
  values: Record<string, unknown>;
  payload?: unknown;
  ctx: SettingsContext;
  /**
   * The language the answer's `message` is written in — the caller sees it as
   * the action's toast. {@link SettingsDisplayOptions.locale}.
   */
  locale?: string;
}) => Promise<SettingsActionResult> | SettingsActionResult;

/**
 * What a {@link SettingsWritePredicate} is asked about one key of a write.
 *
 * Asked only when the write CHANGES the key: `next` differs from `current`.
 * A write that stores the value already in force is never refused by one.
 */
export interface SettingsWritePredicateInput {
  namespace: string;
  key: string;
  /** The value the write would store; `null` clears the key. */
  next: unknown;
  /** The value the caller's cascade resolves for the key before the write. */
  current: unknown;
  /**
   * The organization the row lands in: its id, `null` in a composition with no
   * organization object, `undefined` for a `global` key.
   */
  organizationId: string | null | undefined;
  ctx: SettingsContext;
  /** The language the refusal is written in — {@link SettingsDisplayOptions.locale}. */
  locale?: string;
  /**
   * [#30203] The request the write arrived on ({@link SettingsWriteOptions.transport}),
   * narrowed to the headers this predicate declared at registration
   * ({@link SettingsWritePredicateOptions.requestHeaders}); absent on an
   * in-process write.
   */
  transport?: SettingsRequestTransport;
  /**
   * Every key this write sets in the namespace, this one among them, with the
   * value it would store (`null` clears; a secret as submitted, as `next`
   * carries it). `setMany` always passes it. A rule that spans keys judges the
   * state AFTER the whole write from it: asked one key at a time against the
   * values in force, two changes can each pass while together they break the
   * rule.
   */
  batch?: Readonly<Record<string, unknown>>;
}

/** [#30203] How a {@link SettingsWritePredicate} is registered. */
export interface SettingsWritePredicateOptions {
  /**
   * The request headers the predicate reads, lower-case. Only these reach its
   * `transport.headers`, so a credential header (`cookie`, `authorization`, an
   * API key) never reaches a predicate that did not name it. None named: the
   * predicate sees the peer address and no header.
   */
  requestHeaders?: readonly string[];
}

/**
 * A predicate's refusal. `message` is the sentence the caller reads under the
 * field, written in the input's `locale`; `constraint` carries its discrete values
 * (`FieldError.constraint`, ADR-0114), so a client can compose its own text.
 */
export interface SettingsWriteRefusal {
  message: string;
  constraint?: Record<string, unknown>;
}

/**
 * The settings write predicate: a rule over ENGINE STATE that may refuse a
 * change to one manifest key. The key's declaration (`options`, `pattern`,
 * `valueDomain`, …) judges the value by itself; a predicate judges whether
 * the value may change at all, given what the rest of the system already holds
 * (ADR-0144 D4: `localization.currency` is locked once used).
 *
 * Registered by the package that owns the state it reads, with
 * `SettingsService.registerWritePredicate`. `setMany` asks it after the
 * batch's declared constraints have passed and before any row is written; a
 * refusal refuses the WHOLE batch with `SettingsValidationError`
 * (`invalid_value`, at the key). `undefined` lets the change through. A
 * predicate that throws fails the write: the state it guards could not be
 * read, so the change is not made.
 */
export type SettingsWritePredicate = (
  input: SettingsWritePredicateInput,
) => Promise<SettingsWriteRefusal | undefined> | SettingsWriteRefusal | undefined;

/**
 * What a namespace's page states about the RUNNING system, as opposed to what
 * is stored. The stored values say what an operator chose; they do not say what
 * is live. A `mail` namespace can store provider `smtp` with an empty host while
 * the live transport is the development log, and the form alone reads as if
 * SMTP were in use.
 *
 * The package that owns the live object answers this (`plugin-email` for `mail`),
 * read at request time, never recorded at boot. The settings `GET` route places
 * the answer at the top of the page as an `info_banner` with the id
 * {@link SETTINGS_LIVE_STATUS_BANNER_ID}.
 */
export interface SettingsLiveStatus {
  /** Banner title, e.g. "No mail leaves this machine". */
  label: string;
  /** Banner body (markdown). */
  bannerText: string;
  bannerSeverity: 'info' | 'success' | 'warning' | 'error';
  /**
   * The value some of the namespace's keys have in the RUNNING system, keyed
   * by key, for a reader that needs the answer and not the banner's prose (the
   * console's first-run checklist asks whether the built-in AI is set up, and
   * `values.provider` of the page only says what is saved). The settings `GET`
   * route serves it as the page's `live` field.
   *
   * Only an option-bearing key may be named, and only with a value its option
   * table admits (the declared `options`, or a registered option source's
   * answer), so what is served is always one of the page's own options (or
   * `null`, under `'none'` or `'environment'` alone) and never free text a
   * runtime might fill with a credential. Each entry is
   * served as `{ value, source }` and nothing else. An entry that breaks this
   * is left out, so its key reads as not stated, and the server logs it once
   * per read without the value; the banner and the other entries stand.
   *
   * A key not named here is not stated, which a reader must tell from
   * `source: 'none'`: "unknown" is not "nothing is in use".
   */
  values?: Record<string, SettingsLiveValue>;
}

/** One key's value in the running system — see {@link SettingsLiveStatus.values}. */
export interface SettingsLiveValue {
  /**
   * The value in use, one of the key's options; `null` when `source` is
   * `'none'`, or when `source` is `'environment'` and no option names what is
   * in use (a transport the host hands over). Whether something is in use is
   * read from `source`, never from a `null` value.
   */
  value: string | null;
  /**
   * Where the running system took it from: `'settings'` (what this namespace
   * resolves, saved or `OS_*`-locked; always names an option), `'environment'`
   * (detected by the runtime itself from its own boot environment, or handed
   * over by its host, outside this namespace), or `'none'` (nothing is in use).
   */
  source: 'settings' | 'environment' | 'none';
}

/**
 * Answers {@link SettingsLiveStatus} for one namespace on every page read.
 * `undefined` = nothing to state.
 */
export type SettingsLiveStatusProvider = (input: {
  namespace: string;
  ctx: SettingsContext;
  /**
   * The organization the caller's page reads: its id, `null` in a composition
   * with no organization object, `undefined` when the caller has none.
   * Resolved only when called.
   */
  organizationId: () => Promise<string | null | undefined>;
  /** The language the statement is written in — {@link SettingsDisplayOptions.locale}. */
  locale?: string;
}) => Promise<SettingsLiveStatus | undefined> | SettingsLiveStatus | undefined;

/**
 * What the running deployment itself declares for one manifest key: the value
 * the key takes in the running system while nothing is stored for it and no
 * `OS_*` override is in force. A manifest `default` is the console's default;
 * a package whose runtime takes a key from its own configuration when nothing
 * is stored (plugin options, a host declaration) states that value here, so
 * the bottom rung of the cascade answers what runs, not a default nothing
 * applies (ADR-0007 §Resolution, rung 4, as amended).
 *
 * Answered with `undefined` (or `null`) when the deployment declares nothing
 * for the key: the manifest `default` then stands, unchanged. Asked at the
 * moment it is used, never recorded: on every read that reaches the bottom
 * rung (`get`, `getMany`, `getNamespace`, and through them a write's change
 * test), when a patch clears the key, and as the type an `OS_*` value is read
 * as. Answered synchronously: a provider that throws, or that answers a
 * promise, is reported once and the manifest `default` answers in its place.
 * The answer is not judged against the specifier's type or options: it is the
 * running system's own value, and the provider owns its shape.
 *
 * The answer still reports `source: 'default'`: the value is the deployment's
 * default, nothing is stored, and a clear returns to it.
 */
export type SettingsDeclaredDefault = () => unknown;

/** One option a {@link SettingsOptionSource} serves: the stored value and its name. */
export interface SettingsServedOption {
  value: string;
  label: string;
}

/** What a {@link SettingsOptionSource} answers for one select key. */
export interface SettingsOptionSourceAnswer {
  /** The options the page offers, in order. */
  options: SettingsServedOption[];
  /**
   * Whether a write of `value` is accepted. Holds for every offered value, and
   * may hold for a second spelling of one (a stored `en-US` where `en` is
   * offered). A value it refuses is answered `invalid_option`, as a value
   * outside a declared table is.
   */
  admits(value: string): boolean;
}

/**
 * Serves the options of one option-bearing key from the running system, in
 * place of the manifest's declared `options`. The declared table stays the
 * answer whenever the source answers `undefined` (the service it reads is
 * absent from the composition).
 *
 * Asked at the moment it is used, never recorded: on each save (the write's
 * acceptance), on each read of an `OS_*` override, on each page read, and on
 * each manifest read (`getManifest`, `listManifests`, `GET /api/settings`),
 * so every reader of the key's options is told the table a save judges. It
 * is not asked when the manifest registers, because what it reads registers
 * later in the boot, so an `OS_*` override of such a key is judged when it is
 * read.
 */
export type SettingsOptionSource = (input: {
  /**
   * The key's value in effect on the page being served, so the answer can
   * offer it as stored: under its own spelling when it is a second spelling
   * of an offered value, and named as no longer offered when it is not
   * admitted. Absent when a write or an override is judged, and when a
   * manifest is read outside a page (`getManifest`, `listManifests`).
   */
  current?: unknown;
  /** The language the page is read in, {@link SettingsDisplayOptions.locale}. */
  locale?: string;
}) => SettingsOptionSourceAnswer | undefined;

/**
 * The `info_banner` id that carries a namespace's live status. Reserved: a
 * manifest must not declare it. It has no entry in the translation bundles on
 * purpose. Its text is computed per request, and the console's banner lookup
 * (`settings.NS.banners.ID.text`) would replace the computed text with a fixed
 * translated one.
 */
export const SETTINGS_LIVE_STATUS_BANNER_ID = 'live_status';

/**
 * Minimal logging surface the service needs: just the loud channel.
 *
 * Deliberately a structural minimum rather than the full `Logger` contract or
 * `PluginContext['logger']` — this service is framework-agnostic by design (it
 * must not learn about the plugin context, see the file header), and a caller
 * can hand over `ctx.logger`, a spec `Logger`, or a two-line test double
 * interchangeably. `error` is optional so the lean test kernels that already
 * call `ctx.logger?.info?.()` defensively are assignable unchanged.
 *
 * One string parameter, and no `...rest`: the service deliberately passes no
 * structured `meta` (a meta field name containing `key` would be redacted away
 * — see `reportRejectedEnvOverride`), and a `...rest: unknown[]` tail would not
 * even accept the spec `Logger` it is meant to accept — its `error(message,
 * error?: Error, meta?)` is narrower than `unknown` in those positions, so the
 * assignment fails contravariantly. Declaring only what is actually called
 * keeps `Logger`, `ctx.logger`, `console.error` and a one-line spy all
 * assignable.
 *
 * ## Why `warn` is OPTIONAL here, on the record (#10556, maintainer 2026-08-24)
 *
 * #9754 rules that a sink declaring an optional `error` must declare a
 * NON-optional `warn`. This sink is the ruled EXCEPTION to that, not an
 * oversight and not a repair anyone still owes: the assignability argument
 * above is the reason of record, and it is load-bearing in a way the rule
 * cannot see. Requiring `warn` costs 10 single-member `{ error }` spies across
 * 6 test files their assignability and buys nothing, because this module does
 * not depend on the TYPE for its fallback — every report site is written
 * `if (this.logger?.error) … else console.error(…)`, so the guaranteed channel
 * is in the CODE. The exception is recorded, with that reasoning, in
 * `scripts/optional-error-sink-contract.baseline.json`; read that row before
 * treating this `?` as debt.
 */
export interface SettingsDiagnosticsLogger {
  error?: (message: string) => void;
  /**
   * `warn` carries the diagnostics that are NOT refusals — today, the pre-bind
   * READ report (#10250). Same one-argument shape, and for the same reasons the
   * header above gives for `error`: `Logger.warn(message, meta?)`, `ctx.logger`,
   * `console.warn` and a one-line spy all stay assignable, and no `meta` object
   * is passed that the redactor could silently empty.
   */
  warn?: (message: string) => void;
}

export interface SettingsServiceOptions {
  /** Persistence engine. When undefined, an in-memory store is used. */
  engine?: SettingsEngine;
  /** Crypto adapter for `encrypted` values. Defaults to NoopCryptoAdapter. */
  crypto?: CryptoAdapter;
  /**
   * Phase 3 ICryptoProvider used together with `secretStore`. When both
   * are wired, encrypted writes flow to `sys_secret` and `value_enc`
   * holds the handle id. When omitted, the legacy inline `crypto`
   * adapter path remains in effect (back-compat).
   */
  cryptoProvider?: import('@objectstack/spec/contracts').ICryptoProvider;
  /** Phase 3 secret store backing the `sys_secret` object. */
  secretStore?: SettingsSecretStore;
  /** Audit sink. When undefined, writes still succeed but are not logged. */
  audit?: SettingsAuditSink;
  /** Phase 3 dedicated writer for the settings audit trail. */
  auditWriter?: SettingsAuditWriter;
  /**
   * `process.env`-like map. Defaults to `process.env`. Injected so
   * unit tests can simulate locked values without polluting the host
   * environment.
   */
  env?: Record<string, string | undefined>;
  /**
   * Declares that a `bindEngine` call is COMING — the caller owns a lifecycle
   * in which the engine arrives later, and until it does this service has no
   * durable store.
   *
   * Set, a write raises {@link SettingsEngineNotBoundError} instead of landing
   * in the in-memory fallback and answering "resolved" (see that class for the
   * measured silent-loss window it closes). Clear it — by binding
   * (`bindEngine`) or by settling the question the other way
   * (`settleWithoutEngine`) — as soon as the lifecycle knows the answer.
   *
   * ⚠️ Deliberately OPT-IN and defaulted OFF. The in-memory fallback has a
   * second, legitimate reading — "unit tests, bootstrap, control-plane mock",
   * where memory IS the intended store and no engine is ever coming — and a
   * service constructed without this flag keeps that reading byte for byte.
   * Only a caller that knows a bind is pending can distinguish the two, so only
   * a caller that knows says so. `SettingsServicePlugin` sets it in `init()`
   * and clears it on BOTH branches of its `kernel:ready` hook. It opens READS
   * earlier, in `start()` (`bindSettingsReads`); writes wait for that hook.
   */
  engineBindPending?: boolean;
  /** Object name backing the K/V store. Defaults to 'sys_setting'. */
  objectName?: string;
  /**
   * Sink for the loud-but-non-fatal diagnostics the service emits — today
   * exactly one: an `OS_*` override whose value the specifier's `options`
   * table does not declare (#5204). Optional; falls back to `console.error`
   * so a service built without a kernel (unit tests, control-plane mock,
   * bootstrap before the logger exists) still reports rather than going
   * silent, which is the failure mode #5204 is about.
   */
  logger?: SettingsDiagnosticsLogger;
}

/**
 * Convert `(namespace, key)` to the ObjectStack-owned env var convention:
 * `OS_` prefix, uppercase, dots → underscores, hyphens → underscores.
 */
export function envKeyOf(namespace: string, key: string): string {
  const slug = `${namespace}_${key}`.replace(/[.-]/g, '_').toUpperCase();
  return `OS_${slug}`;
}

/**
 * Thrown when a caller tries to write a value pinned by env (`locked-by-env`;
 * a clear — `null` / `undefined` — is not refused, it clears the stored value
 * beneath the pin), or past a locked row (`locked-by-<scope>`).
 */
export class SettingsLockedError extends Error {
  readonly code = 'SETTINGS_LOCKED' as const;
  constructor(
    readonly namespace: string,
    readonly key: string,
    readonly reason = 'locked-by-env',
  ) {
    super(`Setting '${namespace}.${key}' is locked (${reason}).`);
  }
}

/** Thrown when the requested namespace has no registered manifest. */
export class UnknownNamespaceError extends Error {
  readonly code = 'SETTINGS_UNKNOWN_NAMESPACE' as const;
  constructor(readonly namespace: string) {
    super(`No settings manifest registered for namespace '${namespace}'.`);
  }
}

/** Thrown when a key isn't declared by the namespace's manifest. */
export class UnknownKeyError extends Error {
  readonly code = 'SETTINGS_UNKNOWN_KEY' as const;
  constructor(readonly namespace: string, readonly key: string) {
    super(`Key '${key}' is not declared in manifest '${namespace}'.`);
  }
}

/**
 * Thrown when a write would persist a declared-encrypted value (`encrypted:
 * true` or `type: 'password'`) and nothing able to encrypt it is wired (#8026).
 *
 * ## Why this is a refusal and not a fallback
 *
 * The path this replaces persisted `'b64:' + base64(plaintext)` through
 * `NoopCryptoAdapter` — encoding, not encryption, and worse than plaintext in
 * one specific way: `sys_setting.value_enc` comes back populated, so both the
 * next author and the next audit read the row as protected. The engine's
 * `Field.secret()` path has always thrown here instead, which is what makes a
 * provider-less deployment safe to REPORT on rather than silently wrong. This
 * error is the settings side taking the same posture.
 *
 * ## Wire spelling
 *
 * Mapped by `settings-routes.ts`'s PUT handler to `500
 * SETTINGS_CRYPTO_UNAVAILABLE` (#8273; the code is registered in
 * `ERROR_CODE_LEDGER`, `packages/spec/src/api/error-code-ledger.zod.ts`, per
 * ADR-0112). The status stays 500 — a server-side misconfiguration, and
 * deliberately not 503: no retry succeeds until an operator wires a
 * cryptoProvider. `code` doubles as the in-process discriminator: a plugin
 * calling `settings.setMany` branches on it exactly as it does on
 * `SETTINGS_LOCKED`.
 */
export class SettingsCryptoUnavailableError extends Error {
  readonly code = 'SETTINGS_CRYPTO_UNAVAILABLE' as const;
  constructor(
    readonly namespace: string,
    readonly key: string,
  ) {
    super(
      `Cannot persist encrypted setting '${namespace}.${key}': no CryptoProvider is wired ` +
        'and the configured CryptoAdapter declares no confidentiality (base64 is encoding, ' +
        'not encryption). Wire SettingsServicePluginOptions.cryptoProvider ' +
        '(LocalCryptoProvider in dev, a KMS/Vault provider in production), or inject a real ' +
        '`crypto` adapter. Refusing to store a reversible value (fail-closed).',
    );
  }
}

/**
 * Thrown when a write reaches `SettingsService` while its data engine binding
 * is still PENDING — the pre-`bindEngine` window.
 *
 * ## What the refusal replaces
 *
 * `upsertRow` picks its store on `if (this.engine)`, so before the engine is
 * bound a write landed in the in-process `memory` array and `setMany`
 * re-resolved off that same array — the caller got a fully resolved value back
 * and NOTHING reached `sys_setting`. No log line at any level, because the
 * write did not fail: it succeeded against the wrong store. Both audit ledgers
 * were silent for the same reason (`audit` and `auditWriter` are bound by the
 * same `bindEngine` call), so the usual evidence that a settings write happened
 * was absent too.
 *
 * ## Who was in that window
 *
 * `SettingsServicePlugin` opens writes from a `kernel:ready` hook it registers
 * in `start()`. (It lets reads through to the engine from `start()` on; a write
 * is refused until that hook all the same.) Every plugin's `init()` runs before
 * any plugin's `start()`, and hooks fire in registration order (`hooks.get(name).push(...)`
 * in `packages/core/src/kernel-base.ts`, dispatched in array order) — so every
 * `kernel:ready` hook registered from an `init()` runs INSIDE the window. That
 * is an ordinarily-occupied position, not a hypothetical one:
 * `assembleMetadataProtocol` registers the three platform migrations' hook from
 * `ObjectQLPlugin.init()` (`packages/objectql/src/plugin.ts` `init = async` →
 * `packages/metadata-protocol/src/plugin.ts`).
 *
 * ## Why a refusal rather than a buffered replay
 *
 * A buffer would have to keep the promise the resolved value makes, and it
 * cannot:
 *
 *  - **Pre-flight is evaluated against the wrong store.** `setMany`'s env-lock
 *    and upper-scope-lock checks read through `loadRows`, which in the window
 *    reads `memory` — so an in-window write is validated against a store that
 *    does not contain the persisted locks. Replaying it would commit a write a
 *    real pre-flight would have refused with `SETTINGS_LOCKED`.
 *  - **Encrypted specifiers cannot be buffered safely.** `cryptoProvider` and
 *    `secretStore` arrive on the SAME `bindEngine` call, so a buffer would have
 *    to hold plaintext in process memory until bind — the opposite direction
 *    from {@link SettingsCryptoUnavailableError}, which already refuses this
 *    exact combination.
 *  - **A replay has nobody left to report to.** The caller was told "resolved"
 *    during boot; a replay that then fails at bind time re-creates the silent
 *    loss this error exists to close, one phase later.
 *
 * ## Wire spelling — and why the status lives on the class
 *
 * Unreachable from an HTTP door by construction: the window closes at
 * `kernel:ready`, and HTTP servers open their socket at `kernel:listening`,
 * strictly after (`packages/spec/src/contracts/plugin-lifecycle-events.ts`).
 * So there is no `sendError` site to carry the status the way
 * `settings-routes.ts` carries the others, and it is declared here instead.
 *
 * **503, deliberately not 500** — and deliberately not
 * `SETTINGS_CRYPTO_UNAVAILABLE`'s 500 either. That one is a configuration
 * fault where no retry ever succeeds until an operator wires a provider; this
 * one is purely temporal: the identical write succeeds, unchanged, one
 * lifecycle phase later. 503 is "not yet", which is exactly the caller's
 * remedy.
 */
export class SettingsEngineNotBoundError extends Error {
  readonly code = 'SETTINGS_ENGINE_NOT_BOUND' as const;
  readonly status = 503 as const;
  constructor(
    readonly namespace: string,
    readonly keys: string[],
  ) {
    super(
      `Refusing to write settings ${keys.length === 1 ? 'key' : 'keys'} ` +
        `${keys.map((k) => `'${namespace}.${k}'`).join(', ')}: the settings service accepts ` +
        'no write until the server is ready. SettingsServicePlugin opens writes from a ' +
        '`kernel:ready` hook registered in its `start()`, and hooks fire in registration ' +
        'order — so every plugin `init()` and `start()`, and every ' +
        '`kernel:ready` hook registered from an `init()`, runs inside this window. ' +
        'Move the write to `kernel:bootstrapped` (or later), which fires strictly after every ' +
        '`kernel:ready` handler has settled. Reads are unaffected.',
    );
  }
}

/**
 * [Finding-1] Thrown when an ENFORCED (HTTP-boundary) caller lacks the
 * capability a manifest declares for the operation — `readPermission` for
 * reads, `writePermission` for writes/actions. Maps to HTTP 403. Trusted
 * in-process callers (no `enforced` flag) never hit this.
 */
export class SettingsForbiddenError extends Error {
  readonly code = 'SETTINGS_FORBIDDEN' as const;
  constructor(
    readonly namespace: string,
    readonly required: string,
    readonly operation: 'read' | 'write',
  ) {
    super(
      `Access denied: ${operation === 'read' ? 'reading' : 'writing to'} settings namespace ` +
        `'${namespace}' requires the '${required}' capability`,
    );
  }
}

/**
 * Thrown when a write would leave the namespace in an invalid state —
 * a `required` field that is visible under the post-write values is
 * empty (e.g. provider=cloudflare saved without an API key), a value
 * that does not match its specifier's declared `pattern`, or a value a
 * `select`/`radio`/`multiselect` specifier does not list in its declared
 * `options` (#5131 — those enumerations used to be a front-end
 * convention that the write path never checked). The whole
 * batch is rejected; `fields` carries one entry per offending key, which
 * the UI can render inline against the input it addresses.
 *
 * Since #7169 it also carries the one MANIFEST-side fault this surface refuses:
 * a specifier whose `visible` predicate the save-time evaluator cannot parse
 * (`invalid_value`, with the predicate in `constraint.visible`). Every other
 * entry names something wrong with a submitted value; that one names something
 * wrong with the manifest, and is here rather than in an error class of its own
 * because it is refused on the same write, on the same envelope, and renders
 * against the same input.
 *
 * `fields` is `FieldError[]` — the field-level vocabulary ADR-0114 closed
 * (#3977) — rather than the `Record<key, message>` map it was until #4224.
 * The map predated that catalog and named the constraint only in prose, so
 * a consumer could render the sentence but not branch on *which* constraint
 * failed; `code` (`required` / `invalid_format` / `invalid_option`) now
 * says it in the one spelling every other validator in the platform uses. `label` and
 * `constraint` carry what the message interpolates, so a form can compose
 * its own text instead of parsing ours.
 */
export class SettingsValidationError extends Error {
  readonly code = 'SETTINGS_VALIDATION' as const;
  constructor(
    readonly namespace: string,
    readonly fields: FieldError[],
  ) {
    super(
      `Settings for '${namespace}' are incomplete: ` +
        fields.map((f) => `${f.field} — ${f.message}`).join('; '),
    );
  }
}
