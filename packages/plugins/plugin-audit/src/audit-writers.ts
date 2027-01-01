// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { EnableLike, HookContext } from '@objectstack/spec/data';
import type { IDataEngine, WriteObservabilityOptions } from '@objectstack/spec/contracts';
// [#6656] The read-mask CONTRACT, imported rather than re-typed. `SECRET_MASK`
// is the exact string the engine's read path substitutes and
// `collectMaskedReadFields` is the exact predicate that picks the fields
// (`secret` always; `password` unless the object is `managedBy: 'better-auth'`
// — ADR-0100). A hand-copied `'••••••••'` or a re-typed "is it secret?" test
// here would be a second de-facto contract that drifts from the engine's by one
// character and leaks on the day it does; `secret-fields.ts` makes the same
// argument for its own single definition. The `/core` subpath is the
// engine-free surface of the same package.
//
// [#21197] `collectInternalReadFields` is the flag-keyed half of the same
// contract: a field declared `internal: true` is "never returned on the generic
// data path", and the engine's read path OMITS it. The ledger is a second exit
// for the same value, so it honours the same declaration the same way — the
// producer's declaration consumed, not a masking rule of this package's own.
import { SECRET_MASK, collectInternalReadFields, collectMaskedReadFields, openTransactionKind, platformSystemApi, storedHookRow } from '@objectstack/objectql/core';
import { runCallerOf } from '@objectstack/core';
// [#44245] The rows of one unit of work, held and written together.
import { auditUnitOf, createAuditUnitRows, installAuditUnitHooks, type AuditTrailTable } from './audit-unit-rows.js';
// [#24625] The mask of a mail-log row's body columns in a copy of it.
import { maskMailLogBodyCopy } from './mail-log-body-mask.js';
// The key-material columns no copy of a row carries (`key-material-copy.ts`).
import { keyMaterialColumnsOf, omitKeyMaterialFromCopy } from './key-material-copy.js';
import { omitSideCopyFromCopy } from './side-copy-columns.js';
// [#7230] ADR-0079's record display-name contract, imported rather than
// re-derived. `resolveDisplayField` IS the definition of "which field is this
// object's human title" (`nameField` → deprecated `displayNameField` alias →
// deterministic derivation). A local "try name, then title, then subject"
// heuristic here would be a second de-facto contract that disagrees with the
// picker, the search companion and the approval inbox the day an author sets
// `nameField` — the same argument the SECRET_MASK import above makes.
// [#22738] `canServeApiOperation` is the spec's one exposure decision (ADR-0049),
// asked of a referenced object before its title is read into a summary.
import {
  canServeApiOperation,
  fieldValuePlainText,
  resolveFieldHistory,
  referenceTargetOf,
  resolveDisplayField,
} from '@objectstack/spec/data';
// [#22510] The acting user's object, named by the registry constant rather
// than a literal — `sys_activity.actor_name` is resolved from its title.
import { SystemObjectName } from '@objectstack/spec/system';
// [#21120] The family-wide stored-metadata-body seam. `sys_metadata` /
// `sys_metadata_history` rows carry a serialized metadata BODY in their
// `metadata` column (a datasource body holds stored credential material), and
// this writer COPIES the whole audited row into `sys_audit_log.new_value` /
// `old_value` and `sys_activity.metadata` at write time — a second,
// admin-readable, at-rest copy. The copy is projected through the one shared
// redactor so the credential is withheld here exactly as it is on every read
// exit; `collectMaskedReadFields` cannot reach it, because the credential is
// nested inside the serialized column, not a top-level secret field of the
// stored-metadata table. ⛔ No second redaction dialect — the credential
// definition is `getMetadataTypeRedactor`'s, consumed through this seam.
import {
  isStoredMetadataBodyObject,
  redactStoredMetadataBody,
  STORED_METADATA_BODY_COLUMN,
  STORED_METADATA_TYPE_COLUMN,
  OWN_READ_NAME_OBJECTS,
} from '@objectstack/spec/kernel';
// [#21207] The same rows' stored content-hash columns — defined beside the
// at-rest rewrite that withholds the copies already written.
import {
  METADATA_DECISION_AUDIT_OBJECT,
  STORED_METADATA_HASH_COLUMNS,
  STORED_METADATA_HASH_NOTE_COLUMN,
  withheldStoredHashTokens,
} from './stored-metadata-body-migration.js';
// [commit 1408fe385 / #10101] The platform-row organization resolver, imported rather
// than owned. It started life in THIS file (commit 1408fe385, honouring #8287's ruling)
// and was promoted to `@objectstack/metadata-core` by the maintainer ruling
// recorded on cloud#1395: ONE shared resolver for all three platform-row
// writers (audit, approvals, automation runs) — a per-writer copy of the
// precedence is exactly the two-tables-disagree drift the promotion ends.
// `createFieldPresenceProbe` moved with it (same file, same criterion) and is
// re-exported below so this package's public surface is unchanged.
import {
  createFieldPresenceProbe,
  createRecordOrganizationResolver,
} from '@objectstack/metadata-core';
// [#15166] The repo's ONE vocabulary of "which driver failure is a missing
// table". The datasource remedy below is the remedy for that cause and no
// other, so deciding whether to print it is exactly this predicate's question.
// AGENTS.md -> "Degradation log levels": a hand-rolled `err.code === '42P01'`
// here would be a second de-facto vocabulary that disagrees with the shared one
// the day a driver is added -- the same argument the imports above make.
import { isMissingTableError } from '@objectstack/types';
// [#21081] The name the activity row declares its text provenance under, owned
// by the read side that redacts by it. [#22771] Likewise the `metadata.kind`
// slot (ADR-0052 §5) and the kind a fired milestone stamps there.
import {
  ACTIVITY_KIND_KEY,
  ACTIVITY_MILESTONE_KIND,
  ACTIVITY_TEXT_SOURCES_KEY,
  isPlatformMaintainedColumn,
  omitPlatformMaintainedColumns,
  type ActivityTextSources,
} from './activity-field-redaction.js';
import type { LedgerRecordWriteAction } from './audit-log-field-redaction.js';
import { SIGN_IN_STAMP_EVENT, isSignInStamp } from './sign-in-stamp.js';
import { IMPERSONATED_BY_KEY, IMPERSONATED_BY_NAME_KEY, impersonatorOf } from './impersonation-attribution.js';
import { SCIM_CONNECTION_ID_KEY, scimConnectionOf } from './scim-connection-attribution.js';
import { ATTACHMENT_OBJECT, attachmentParentOf } from './attachment-parent.js';
import type { MentionGateInput } from './mention-recipient-gate.js';
import {
  MENTION_EMAIL_CHANNEL,
  MENTION_TOPIC,
  REPLY_TOPIC,
  mentionEmailDedupKey,
  replyEmailDedupKey,
  type MentionBuiltinTemplate,
} from './mention-email.js';
import { commentNoticePreview, commentNoticeRecordName } from './comment-notice-text.js';
// [ADR-0139 E6] The ONE derivation of the two writer-stamped columns the
// withheld-row rule reads, shared with the before-insert hook and the backfill.
import {
  declaredMilestoneWatchedFields,
  declaresActivityStampColumns,
  installActivityStampHook,
  planActivityStamp,
} from './activity-changed-fields.js';
import { installAuditEntryBound } from './audit-entry-bound.js';
// [#26167] A summary's code, and the ONE composer of its text — the stored
// sentence here and each reader's on the read side.
import {
  ACTIVITY_SUMMARY_MESSAGE_KEY,
  boundedChangeSide,
  composeStoredSummary,
  hasPlainTextReading,
  englishBooleanWord,
  milestoneTokenNames,
  milestoneTokenRe,
  withEnglishMessages,
  type ActivitySummaryFieldChange,
  type ActivitySummaryLocale,
  type ActivitySummaryMessage,
  type ActivitySummaryValue,
} from './activity-summary-message.js';

/** [#47999] The `EmitInput.keyedText` members a comment notice's title uses. */
export interface CommentNoticeKeyedText {
  titleKey: string;
  params?: Record<string, string | CommentNoticeTextParam>;
}

/** A title param that is itself a catalog sentence: the notice, where the title also names the record. */
export interface CommentNoticeTextParam {
  key: string;
  params?: Record<string, string>;
  fallback: string;
}

/**
 * Minimal structural view of `NotificationService.emit` (ADR-0030). Declared
 * locally so plugin-audit takes no runtime dependency on service-messaging — it
 * resolves whatever object is registered under the `messaging` service at hook
 * time and routes collaboration notifications through the single ingress.
 */
export interface MessagingEmitSurface {
  emit(input: {
    topic: string;
    audience: string[];
    payload?: Record<string, unknown>;
    /**
     * [#47999] The title as a catalog key beside the literal `payload.title`:
     * messaging renders it at delivery in the recipient's own language
     * (`sys_user.locale`, else the deployment default), on every channel. The
     * literal is the text wherever the key cannot be rendered.
     */
    keyedText?: CommentNoticeKeyedText;
    severity?: 'info' | 'warning' | 'critical';
    dedupKey?: string;
    source?: { object: string; id: string };
    actorId?: string;
    organizationId?: string;
    /**
     * The channels to fan out to; absent, messaging's `['inbox']` default.
     * The mention e-mail names `['email']` (`mention-email.ts`).
     */
    channels?: string[];
  }): Promise<unknown>;
  /**
   * `MessagingService.registerBuiltinTemplates` — the code-declared template
   * tier the mention e-mail's text is registered in (`mention-email.ts`).
   * Optional: a messaging service without it renders the e-mail from the
   * notification's title and body alone.
   */
  registerBuiltinTemplates?(templates: readonly MentionBuiltinTemplate[]): void;
}

/**
 * Minimal structural view of `II18nService.t`. Declared locally (same
 * rationale as {@link MessagingEmitSurface}) so plugin-audit resolves whatever
 * object is registered under the `i18n` service without a runtime dependency
 * on service-i18n. The kernel always registers at least the in-memory
 * fallback, and `t` returns the key verbatim on a miss.
 */
export interface AuditI18nSurface {
  t(key: string, locale: string, params?: Record<string, unknown>): string;
}

/**
 * A user's display identity as the platform holds it: the `sys_user` title
 * column (the display name) and `sys_user.image` (the avatar URL), each `null`
 * where it cannot be read. The rule is `resolveActorSnapshot`'s, inside
 * {@link installAuditWriters}.
 */
export interface AuditActorSnapshot {
  name: string | null;
  avatarUrl: string | null;
}

/** What {@link installAuditWriters} hands back to the plugin that composes it. */
export interface AuditWritersHandle {
  /**
   * The display identity of `userId`, read from `sys_user` with the system's
   * own read through `api` (a hook context's `api`) — the one resolution the
   * `sys_activity` actor columns are written with, so every other platform
   * writer of a user's display identity asks it rather than keeping a second
   * one. It never rejects: an unreadable identity answers `null` for both.
   */
  resolveActorSnapshot(api: unknown, userId: string): Promise<AuditActorSnapshot>;
}

/** Options for {@link installAuditWriters}. */
export interface AuditWriterOptions {
  /**
   * Lazily resolve the messaging service so collaboration `@mention` /
   * assignment notifications go through the ADR-0030 single ingress rather than
   * writing `sys_notification` directly. Returns `undefined` when messaging is
   * not installed — those notifications are then skipped (no pipeline, no bell),
   * matching the `notify` node's degradation.
   */
  getMessaging?(): MessagingEmitSurface | undefined;
  /**
   * Lazily resolve the i18n service used to localize the collaboration
   * notification titles (`messages.mentionedYou` …). [#26167] Activity
   * summaries are stored in English and localized per READER on the read side
   * (`installActivitySummaryLocale`).
   */
  getI18n?(): AuditI18nSurface | undefined;
  /**
   * Resolve the workspace default locale (ADR-0053 `localization.locale`) for
   * the write's tenant/user scope. Called per audited write but memoized here
   * per scope, so implementations may hit the settings service directly. A
   * held answer lasts until the next write to `sys_setting` or
   * `sys_platform_setting` through this engine, or a short TTL, whichever
   * comes first. Absent → notification titles stay English. [#26167] An
   * activity summary asks for no locale at write time.
   */
  getLocale?(tenantId?: string, userId?: string): Promise<string | undefined>;
  /**
   * [#47999] The host's own answer for the person a notice is for
   * (`AuditPluginOptions.getLocale`), asked ahead of {@link getLocale} and held
   * with it. An answer decides the title outright: it is written in that
   * language and carries no catalog key, so messaging delivers it as written.
   * `undefined`, or no such member, leaves the title to the recipient's own
   * language ({@link MessagingEmitSurface}'s `keyedText`).
   */
  getHostLocale?(tenantId?: string, userId?: string): Promise<string | undefined>;
  /**
   * [ADR-0131 D9] The organization an activity row carries when neither its
   * record nor the acting session names one: the Default Organization under
   * `single` (the only organization there is), `null` under a wall — the
   * `tenancy` service's `defaultOrgId()`. Asked only for such a row, never
   * for one whose organization is already known. Absent, `null`, or an answer
   * that throws → no activity row is written; the ledger row still is
   * (ruling 6257510973 item 3: activity is never a NULL row).
   */
  getDefaultOrganizationId?(): Promise<string | null | undefined>;
  /**
   * The `@mention` recipient gate (`mention-recipient-gate.ts`): the mentioned
   * users who may be notified about a comment — each resolved to a user id,
   * minus the author, minus everyone who cannot READ the comment's record or
   * the comment itself. AuditPlugin wires the real gate. Absent → no mention
   * notification is emitted at all (fail closed, said once): the writer cannot
   * tell on its own who may see the comment a notification would preview.
   */
  admitMentionRecipients?(input: MentionGateInput): Promise<string[]>;
  /**
   * The absolute URL of a Console page — the auth service's `getConsoleUrl`
   * (`${origin}${uiBasePath}${path}`), the one composer of Console page links
   * in mail. The mention e-mail links the comment's record through it
   * (`mention-email.ts`). Absent, or answering nothing, the link stays the
   * app-relative `/{object}/{id}` the inbox notice carries.
   */
  getConsoleUrl?(path: string): string | undefined;
}

/**
 * Audit writer hook installer.
 *
 * Subscribes to the ObjectQL engine's wildcard `before*` / `after*` lifecycle
 * events and writes:
 *
 *  - `sys_audit_log` rows — compliance-grade entries with field-level
 *    `old_value` / `new_value` diffs. The platform writes them, and they are
 *    read-only through the data API and in Setup.
 *  - `sys_activity` rows — denormalized, human-readable summaries shown
 *    in the dashboard recent-activity feed and per-record timelines.
 *
 * Skip rules avoid recursion and noise:
 *  - Never audit the audit/activity tables themselves.
 *  - Never audit session/presence/auth tables (high-frequency, low value).
 *  - A user's own write to their own per-user UI-state row writes neither the
 *    ledger row nor the activity row (`PER_USER_UI_STATE_OWNER_FIELD`).
 *  - Read-only operations (`afterFind`) are not audited BY THIS WRITER. Since
 *    #8992 the `read` action has its own writer in `read-audit.ts`, installed
 *    separately and only over the objects a deployment opts in: record-detail
 *    views, batched off the request path. This writer stays write-only.
 *
 * All writes go through the platform's own system api over `ctx.api`
 * (`platformSystemApi`, objectql) so they bypass record-level permissions and
 * always succeed regardless of the calling user's RBAC — and so they are the
 * platform's rows, never an insert of the automation whose write they record.
 */

/**
 * Tables that are intentionally excluded from audit/activity writes.
 *
 * Three reasons an object lands here:
 *  1. Recursion / auth noise — the audit & activity tables themselves, plus
 *     session/presence/auth tables (high-frequency, low value).
 *  2. Operational telemetry / plumbing (ADR-0057) — platform-internal
 *     event/log/queue objects with a `telemetry`/`transient`/`event`
 *     lifecycle class. These are NOT user-attributable, compliance-relevant
 *     changes; mirroring every one of them into the audit ledger
 *     *and* the activity feed is the dominant source of unbounded growth (a
 *     single 20s scheduled flow fanned out to ~21 audit+activity rows/tick,
 *     ~76% of all row growth — see the lifecycle-retention ADR). Until the
 *     event-spine (ADR-0052 §P2) lands, exclude them at the writer seam.
 *  3. The AI assistant's own record of its turns (#39273, ruling D) — rows the
 *     AI service writes as the record of what was asked and what it did, under
 *     the system context, with no data-door write of a person's. The rows are
 *     themselves that record; mirrored, the ledger carried a second, unnamed
 *     copy of every chat line and tool call. A person's acts around them stay
 *     audited: see the `ai_messages` entry below for the test a sibling meets.
 */
const SKIP_OBJECTS = new Set<string>([
  // (1) recursion + auth/session noise
  'sys_audit_log',
  'sys_activity',
  // NOT `sys_comment`: a comment is an act a person performed, so its insert,
  // update and delete write the same ledger and activity rows as every other
  // mirrored write, an impersonated one stamped like the rest (maintainer
  // ruling on #30213's comments fork, 「A 评论也记审计和动态」). Its rows name
  // `sys_comment` as their parent, so the record timeline (which reads the
  // parent record's own pair) never draws them twice, and the parent-record
  // read gates serve them only to a reader the comment's own read gate admits
  // (`parent-record-read-gate.ts`: a parent narrowed by an object-scoped read
  // middleware is read through the bounded probe, as the caller).
  'sys_session',
  'sys_presence',
  'sys_account',
  'sys_account_session',
  'sys_account_verification',
  'sys_account_account',
  'sys_device_code',
  // (2) operational telemetry / plumbing (ADR-0057 — telemetry/transient/event)
  'sys_job',                     // schedule heartbeats (last_run_at churn)
  'sys_job_run',                 // one row per scheduled execution
  // [ADR-0153 D7] One row per pull, `lifecycle.class: 'telemetry'` and
  // engine-owned: inserted when the pull starts and updated at each stored
  // position and at the end. It is itself the record of the run.
  'sys_sync_run',
  // [#5193, ADR-0057 D5 "stop the amplifier"] `sys_job_queue` is `sys_job_run`'s
  // sibling — `lifecycle.class: 'transient'` since #5179 — and the highest-volume
  // table of this family. It is engine-owned plumbing (`managedBy:
  // 'engine-owned'`, `enable.apiMethods: ['get','list']`), written ONLY by
  // `DbQueueAdapter` under SYSTEM_CTX, so no row here is a user-attributable,
  // compliance-relevant change. Every message costs at least three writes —
  // publish insert, lease `pending→running`, terminal `→completed` (plus a retry
  // update per failure and the #5192 reaper's periodic DELETE of completed rows)
  // — and each one mirrored into `sys_audit_log` AND `sys_activity`. Since #5160
  // routes email through the queue, that is the amplifier on every single mail.
  'sys_job_queue',               // durable queue/DLQ messages (≥3 writes each)
  'sys_automation_run',          // one row per automation execution
  'sys_notification',            // messaging-owned (ADR-0030); its own lifecycle
  'sys_notification_delivery',
  'sys_notification_receipt',
  'sys_inbox_message',           // per-user fan-out of every notification
  'sys_http_delivery',           // webhook/outbound transport log
  // [#5202, ADR-0057 D5 — the same gap as #5193, one table over] Also
  // `lifecycle.class: 'transient'`, and its own object comment settles what the
  // rows are worth: "an upload session is ephemeral state, **never business
  // truth**" (ADR-0057 / #2970 item 4). `StorageMetadataStore` is its only
  // writer — `createSession()` inserts, `updateSession()` runs ONCE PER CHUNK,
  // and `deleteSession()` (plus the TTL/retention reaper) removes the row — so
  // an N-chunk upload cost 2 × (1 + N) `sys_audit_log` + `sys_activity` rows,
  // each with its own `beforeUpdate` snapshot read. Worse per row than the
  // count suggests: `updateSession()` writes the MERGED FULL record, so every
  // chunk's diff drags along the `parts` JSON blob that grows with each part.
  // Deliberately NOT `sys_file`: those rows are mostly permanent business truth
  // and keep their compliance value, so they stay audited (see #5202).
  'sys_upload_session',          // chunked-upload progress (1 write per chunk)
  // [ADR-0148 D4, ADR-0057 §3.3] The recycle bin, `lifecycle.class:
  // 'transient'` and engine-owned. Its entry is written raw by the delete that
  // the ledger already records, so the generic writer only ever sees the
  // bookkeeping: the lifecycle sweep's reap of an entry, the `set_null` of its
  // `deleted_by` when the deleting user goes, and an organization delete's
  // cascade into its entries. Each of those would copy the WHOLE entry into
  // `sys_audit_log` and `sys_activity`, and the entry's `snapshot` holds every
  // declared column of the deleted rows, `internal: true` ones included, which
  // the ledger leaves out of the business row's own delete. The snapshot is
  // read only through the bin's own doors, under the live object's field-level
  // security; a purge by a person is an event-specific writer's to record
  // (`recycle-bin-removal-audit.ts`).
  'sys_recycle_bin',             // deleted-record snapshots (reaped by TTL)
  'ai_traces',                   // LLM trace telemetry
  // [ADR-0057 §3.3] The lifecycle sweeper's own clock state (one row per
  // datastore, `managedBy: 'engine-owned'`), written ONLY by objectql's
  // `LifecycleService` under SYSTEM_CTX after every completed sweep. Audited,
  // each sweep would feed `sys_audit_log` and `sys_activity` the very rows the
  // next sweep archives or reaps: cleanup re-feeding the tables it drains.
  // Not an act anyone performed; the ruling that created the object forbids
  // an audit row per sweep.
  'sys_lifecycle_state',         // periodic passes' watermarks (1 write per pass)
  // Where each sharing rule's whole recompute stands (one row per rule,
  // `managedBy: 'engine-owned'`, no data API), written ONLY by plugin-sharing
  // under the system context, once for each group of records a recompute
  // settles. Audited, one recompute of a large rule would write a ledger and an
  // activity row per page. The grants it writes stay audited.
  'sys_sharing_rule_pass',       // a recompute's place (1 write per group)
  // Which version of each declared sharing rule has had its grants built (one
  // row per rule, `managedBy: 'engine-owned'`, no data API), written ONLY by
  // plugin-sharing under the system context. Switching an app off or on writes
  // one per rule the app declares; the grants themselves stay audited.
  'sys_sharing_rule_backfill',   // a recompute's version (1 write per rule)
  // [ADR-0161] Each knowledge source's sync state (one row per source,
  // `managedBy: 'engine-owned'`, `apiMethods: ['get','list']`), written ONLY
  // by `@objectstack/service-knowledge` under the system context: its row at
  // boot, a build's start, its counts every ten seconds while it walks, its
  // end, each counted sync failure and each reconcile's clear. The object
  // keeps no run history by contract; audited, every one of those writes
  // would become one in `sys_audit_log` and `sys_activity`.
  'sys_knowledge_sync_state',    // per-source build and failure state
  // [#31021] The seed loader's record of which seed rows landed in an
  // organization (`managedBy: 'engine-owned'`, no data API), written ONLY by
  // `SeedLoaderService` under the seed write context, one row per key it
  // lands. Audited, every seed load would mirror its own bookkeeping into
  // `sys_audit_log` and `sys_activity` row for row — the first replay after
  // the upgrade, one per seeded row. The seeded rows themselves stay audited.
  'sys_seed_landed_key',         // landed seed keys (1 write per new key)
  // [ADR-0154 D4] The ledger's own tamper evidence, written only by the sealer.
  // Audited, every checkpoint, amendment or key would write a ledger row, which
  // the next pass would seal into a new checkpoint, which would write a row
  // again; and an expiry would write ledger rows about its own deletes. A key's
  // creation and rotation are recorded instead as `audit_signing_key_change`.
  'sys_audit_checkpoint',
  'sys_audit_amendment',
  'sys_audit_signing_key',
  // (3) [#39273 ruling D, #40016] The AI assistant's record of its own turns.
  // Both objects are cloud's (like `ai_traces`); the platform lists them by
  // name because the writer is here. An object joins this group only when all
  // three hold: the AI service is its only writer (system context, no person
  // on the ledger row), its data door opens no create, update or delete (`get`
  // and `list` only), and its rows ARE the record of what was asked or what
  // the assistant did, read where they are stored. Mirrored, each question
  // cost several ledger and activity rows naming no one, a full copy of each
  // message among them, and a deleted conversation's text stayed readable in
  // the ledger. ⛔ NOT `ai_conversations`: its create, rename and delete are a
  // person's acts through the data door, so they stay recorded (#39273 §9).
  // Rows already stored stay (ADR-0057: an exclusion only stops creating rows).
  'ai_messages',                 // one row per stored chat message
  // The AI-governance ledger (licensed runtimes): one row per governed tool
  // call, refusal or write hold, written only by the governance interceptors.
  // It is its own compliance record with its own export and SIEM stream; its
  // mirror was a second copy of each row, the same three tests as above.
  'sys_ai_audit_log',            // AI-governance ledger (its own record)
]);

/**
 * [#5860] The same list, on the REGISTRATION face.
 *
 * `SKIP_OBJECTS` above is consulted inside the handlers, where it is invisible
 * to the engine. That made every audit registration read as GLOBAL, so the
 * per-object demand gates (#5284's single-id prior-row read on `update()`,
 * #5038's bulk equivalents) had to answer "yes, a hook covers this object" for
 * every one of these tables and buy a row read for a handler that returns on
 * its first line. The knowledge existed; the contract had nowhere to put it
 * until #5928 / commit 69787f07b added `excludeObjects`.
 *
 * Why the negative face and not `object: [...]` with the complement: the object
 * universe is OPEN. `/meta` PUT registers new objects into a running engine and
 * `SchemaRegistry.registerObject` emits no event, so an enumerated allow list
 * would freeze at boot and silently stop auditing everything created after —
 * for a compliance plugin, a regression that reports nothing. Subtraction has
 * no such failure mode: an object nobody had heard of at install time is
 * audited by default. Pinned in `audit-hook-object-scope.test.ts`.
 *
 * DERIVED, never re-typed: the registration face and the handlers' early return
 * are one list, so neither can drift from the other. The early return stays as
 * defence in depth — it is what protects every non-hook caller of these
 * handlers, and it keeps audit behaviour bit-for-bit conserved by this change.
 *
 * [#8992] EXPORTED because the read/view writer (`read-audit.ts`) needs the same
 * subtraction and must not keep a second copy of it. Every reason an object is
 * excluded from write auditing — recursion, auth/session noise, ADR-0057
 * telemetry plumbing, the AI assistant's own record of its turns — applies
 * unchanged to auditing its READS, and two
 * hand-kept lists would disagree the day either is fixed. Same rule this
 * docblock already states one paragraph up, now across two files.
 */
export const AUDIT_EXCLUDED_OBJECTS: string[] = [...SKIP_OBJECTS];

/**
 * [#22961, ruling record 6212163130] Per-user UI-state objects: the owning
 * user's OWN write writes neither the `sys_audit_log` row nor the activity row.
 *
 * The rule: the ledger records acts (data, configuration, access and sharing
 * changes), and what reaches a user's bell is another actor's act or something
 * the user needs. A user's own UI state is neither. A per-user UI-state row is
 * re-saved by the client as a side effect of using the interface (a column
 * hidden, a sort toggled, a page visited), and RLS keeps it private to its
 * user. Recorded, every click came back twice: as an `update` row on top of
 * Setup's Audit Logs, burying the rows an administrator opens it for, and as
 * `Updated User Preference "ui.recent"` in the user's own bell, where a fresh
 * user saw nothing else.
 *
 *  - CLOSED and DECLARED: an object is a member only by being listed here,
 *    mapped to the field that names its owning user. ⛔ Never a name heuristic.
 *    No spec key means "per-user UI state"; `enable.activities: false` mutes
 *    the activity row of every writer and never the ledger row, so it is not
 *    this rule.
 *  - OWN WRITES ONLY: the acting user (`userId`: the `user_id` the ledger row
 *    would record, and the `actor_id` the activity row would) must be the
 *    owner on every side of the row the write carries. Another actor's write
 *    keeps BOTH rows: an organization admin editing the row from Setup's User
 *    Preferences grid (`modifyAllRecords` passes the self-only RLS), a system
 *    write with no user, a write that moves the row to another owner.
 *  - LEDGER AND ACTIVITY, one test (ruling record 6212163130): judged once, at
 *    the top of `writeAudit`, before either row is built; a write it does not
 *    admit writes both rows exactly as before. It is still not `SKIP_OBJECTS`,
 *    which drops every writer's rows and is the `AUDIT_EXCLUDED_OBJECTS` list
 *    the hook registration and `read-audit.ts` share: another actor's write to
 *    the same object is an act. No spec key and no object-level flag either;
 *    `SKIP_OBJECTS` and this rule are the standing qualifications of the
 *    spec's "audit capture itself is always on" (`enable.trackHistory`). Rows
 *    already stored are kept.
 *
 * Membership as measured: the console keeps all of its per-user UI state
 * (`ui.recent`, `ui.favorites`, `ui.flow.palette.recents`) on
 * `sys_user_preference`, and no other per-user UI-state object exists. A new
 * one joins by a line here, and that line takes its owners' own writes out of
 * the compliance ledger: ⛔ never a business or security object.
 */
const PER_USER_UI_STATE_OWNER_FIELD: ReadonlyMap<string, string> = new Map([
  ['sys_user_preference', 'user_id'],
]);

/**
 * Whether this write is a user's own write to their own per-user UI-state row
 * ({@link PER_USER_UI_STATE_OWNER_FIELD}): the object is listed, an acting user
 * is known, and every side of the row that names an owner names that user.
 * A side without the owner field (a delete's result is often just `{ id }`) is
 * not evidence either way; no side naming an owner at all answers `false`.
 */
function isOwnUiStateWrite(
  object: string,
  actorUserId: string | undefined,
  before: unknown,
  after: unknown,
): boolean {
  const ownerField = PER_USER_UI_STATE_OWNER_FIELD.get(object);
  if (!ownerField || !actorUserId) return false;
  const owners: string[] = [];
  for (const side of [before, after]) {
    if (!side || typeof side !== 'object') continue;
    const owner = (side as Record<string, unknown>)[ownerField];
    if (owner !== undefined && owner !== null) owners.push(String(owner));
  }
  return owners.length > 0 && owners.every((owner) => owner === actorUserId);
}

/** Fields that are noise in diffs (always change, never user-meaningful). */
const NOISE_FIELDS = new Set<string>([
  'updated_at',
  'updated_by',
  'created_at',
  'created_by',
]);

/**
 * [#44861] Fields that hold a platform worker's own working state, by object:
 * a change of one is no change a person made, and a diff leaves it out. The
 * import worker stores `undo_log` again at every batch while it runs, and the
 * log grows with the rows: diffed, a 5,000-row import wrote its old and its new
 * copy into the ledger at each of them. What the import did stays recorded, by
 * the ledger rows of the records it wrote and by the job's own status and counts.
 */
const WORKING_STATE_FIELDS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['sys_import_job', new Set(['undo_log'])],
]);

/**
 * [#8144 / commit 1408fe385 / #10101] `createFieldPresenceProbe` and
 * `resolveRecordOrganizationField` were defined HERE until #10101 promoted
 * them to `@objectstack/metadata-core` (the cloud#1395 ruling: one shared
 * platform-row organization resolver for audit, approvals and automation
 * runs). Re-exported from this original path so this package's public surface
 * — and every existing import — is unchanged; the moved modules carry the
 * full precedence documentation.
 */
export { createFieldPresenceProbe, resolveRecordOrganizationField } from '@objectstack/metadata-core';

/**
 * [#33694] The `sys_audit_log.metadata` keys that ride beside `performed_by` /
 * `on_behalf_of` when the in-product AI performed an operation for a person:
 * the AI conversation it ran in, and the pending item the person's approval
 * decided before it ran. Copied from `ExecutionContext.performedBy` (for a
 * record write, through `HookContext.provenance`), never from the request.
 */
const PERFORMED_IN_CONVERSATION_KEY = 'conversation_id';
const PERFORMED_UNDER_CONFIRMATION_KEY = 'confirmation_id';
/**
 * [ADR-0164 D6, #40904] The `sys_audit_log.metadata` key naming the agent run
 * an in-product agent performed the operation in, beside `performed_by`: the
 * mark that tells an agent run's write from a chat's. Copied from
 * `ExecutionContext.performedBy.runId` (for a record write, through
 * `HookContext.provenance.performedByRunId`), never from the request.
 * Deliberately NOT `run_id`: the action-invocation row already writes
 * `run_id` as the paused flow run a `resume_run` continued, and an agent run
 * that resumes a flow carries both ids on one row.
 */
const PERFORMED_IN_RUN_KEY = 'agent_run_id';
/**
 * [#41776, ruling Q1 A] The `sys_activity.metadata` key holding the agent's
 * display label as the writer read it, beside `performed_by` (the agent's
 * name, the fact). A snapshot like `impersonated_by_name`, so the timeline
 * names the agent as it was called when it wrote, and a later rename leaves
 * history as it was. Written on the timeline row only, and only when the
 * in-product agent is the recorded performer; the ledger row keeps the id.
 */
const PERFORMED_BY_NAME_KEY = 'performed_by_name';
/**
 * [#42850] The `metadata` key holding the OAuth application's name
 * (`sys_oauth_application.name`) as the writer read it, beside `performed_by`
 * (the application's client id, the fact), so the timeline can name the
 * assistant a person connected over OAuth beside that person, and the ledger
 * row's own page shows which application the id is. A
 * SEPARATE key from {@link PERFORMED_BY_NAME_KEY}, which stays the in-product
 * agent's label (#41776, ruling Q1 A): a reader tells the two performers apart
 * by the key, never by guessing what an id looks like. A snapshot like
 * `impersonated_by_name`: a later rename leaves history as it was. Written on
 * the record write's ledger row and its timeline row, and only when the OAuth
 * client is the recorded performer. The name is what the application
 * registered itself as, so it says which application a client id is and
 * proves nothing about who wrote it.
 */
const PERFORMED_BY_CLIENT_NAME_KEY = 'performed_by_client_name';

/**
 * One server-stamped attribution mark, read only as a non-blank string
 * (trimmed); anything else reads as absent.
 */
function attributionMark(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/**
 * The performer of one operation, in the shape of `ExecutionContext.performedBy`
 * (`HookContext.provenance` carries the same five marks as
 * `performedByClientId` / `performedByAgentId` / `performedByConversationId` /
 * `performedByConfirmationId` / `performedByRunId`). Each member is read only
 * as a non-blank string.
 */
export interface AuditPerformerSource {
  clientId?: unknown;
  agentId?: unknown;
  conversationId?: unknown;
  confirmationId?: unknown;
  runId?: unknown;
}

/** The performer keys one `sys_audit_log.metadata` object carries. */
export interface AuditPerformerMetadata {
  performed_by: string;
  on_behalf_of: string | null;
  conversation_id?: string;
  confirmation_id?: string;
  agent_run_id?: string;
}

/**
 * [ADR-0090 D10 rule 4; #33694, owner ruling on objectstack-ai/cloud#3826
 * 「3826 照建议（征询版）」] The ONE rule every `sys_audit_log` writer applies to
 * the performer of an operation — the record-write mirror below and the
 * action-invocation, data-export and dataset-query rows alike — so the four row
 * kinds can never disagree about what `performed_by` means.
 *
 * Two server-side producers name a performer, each only its own key: the /mcp
 * OAuth door names its client in `clientId`; the server-constructed in-product
 * AI path, which runs AS the signed-in person, names the agent it ran in
 * `agentId`, the conversation it ran in and, when the person confirmed the
 * call, the confirmation. The ruling reuses the existing `performed_by` /
 * `on_behalf_of` pair and adds no actor vocabulary, so the agent lands in
 * `performed_by` exactly where an OAuth client does; if one envelope ever
 * carried both, the OAuth client keeps the column it has always held and the
 * agent is dropped with its marks.
 *
 * The conversation, the confirmation and the run (ADR-0164 D6, #40904) are the
 * in-product path's own marks, so they are written ONLY when the in-product
 * agent is the performer the row records — never beside an OAuth client id.
 * That is what the spec promises a reader of `performed_by`, which holds
 * either kind. Each is present only when the producer stamped it: no
 * confirmation key ⇒ the operation needed none; an `agent_run_id` ⇒ the
 * agent wrote in an agent run, not in a chat.
 *
 * [ADR-0165 D5] The agent run has a second subject: a background run the
 * platform makes as an AI service account (`resolveAgentAccountRunContext`,
 * `@objectstack/core`) stamps the same `agentId` and `runId`, with the account
 * in `userId`. The rule reads it unchanged: `performed_by` is the agent,
 * `on_behalf_of` is the account, `agent_run_id` is the run. No key names the
 * account as a performer (ADR-0151 D5's refusal stands).
 *
 * The record-write mirror copies the same keys into its `sys_activity` row's
 * `metadata`, so the timeline names the agent and the run with the ledger's
 * vocabulary and never a second one.
 *
 * `onBehalfOf` is the row's own `user_id` value, so the two sides of rule 4
 * come from one source and never disagree. Answers `undefined` when no
 * performer is named: the principal acted for itself and the row carries none
 * of these keys.
 */
export function auditPerformerMetadata(
  performer: AuditPerformerSource | undefined,
  onBehalfOf: string | null | undefined,
): AuditPerformerMetadata | undefined {
  const performedByClientId = attributionMark(performer?.clientId);
  const performedByAgentId = attributionMark(performer?.agentId);
  const performedBy = performedByClientId ?? performedByAgentId;
  if (performedBy === undefined) return undefined;
  const agentIsRecordedPerformer: boolean = !performedByClientId && performedByAgentId !== undefined;
  const performedInConversationId = agentIsRecordedPerformer
    ? attributionMark(performer?.conversationId)
    : undefined;
  const performedUnderConfirmationId = agentIsRecordedPerformer
    ? attributionMark(performer?.confirmationId)
    : undefined;
  const performedInRunId = agentIsRecordedPerformer
    ? attributionMark(performer?.runId)
    : undefined;
  return {
    performed_by: performedBy,
    on_behalf_of: onBehalfOf ?? null,
    ...(performedInConversationId ? { [PERFORMED_IN_CONVERSATION_KEY]: performedInConversationId } : {}),
    ...(performedUnderConfirmationId ? { [PERFORMED_UNDER_CONFIRMATION_KEY]: performedUnderConfirmationId } : {}),
    ...(performedInRunId ? { [PERFORMED_IN_RUN_KEY]: performedInRunId } : {}),
  };
}

/**
 * Action name produced from a HookContext.event string.
 *
 * [#21155] Typed by the ledger's record-write vocabulary: these are the rows
 * whose snapshots are a parent record's field map. The read side
 * (`audit-log-field-redaction.ts`) narrows them, and every other row naming
 * a parent object that it does not list as served as written. A new
 * record-write action does not compile until that list names it.
 */
function actionFor(event: string): LedgerRecordWriteAction | null {
  if (event === 'afterInsert') return 'create';
  if (event === 'afterUpdate') return 'update';
  if (event === 'afterDelete') return 'delete';
  return null;
}

/** Activity type produced from an audit action. */
function activityTypeFor(action: 'create' | 'update' | 'delete'): 'created' | 'updated' | 'deleted' {
  return action === 'create' ? 'created' : action === 'update' ? 'updated' : 'deleted';
}

/**
 * The human-readable record label: the value of the object's TITLE field, with
 * the record id as the floor.
 *
 * [#45078] The floor is for `record_label` and the summary's code, which read
 * the id back. No sentence quotes it: the composition
 * (`activity-summary-message.ts`) names the object alone for such a label.
 *
 * [#21878] Which field that is, is not decided here. The caller hands in the
 * field ADR-0079's resolver answered for the object (`titleFieldOf` in the
 * writer factory, the same answer referenced-record titles use), so the label
 * an activity row records names the field every renderer titles the record by.
 * An object titled by a field no fixed key list anticipated (`company_name`)
 * gets its title rather than its id; an empty title value gets the id, never a
 * guess at some other field.
 *
 * [#21081] Also answers WHICH field the label was read from (`null` for the id
 * floor), so the activity row can declare it: the label is a field value, and
 * the read side serves it only to a reader served that field.
 *
 * A title field that is a REFERENCE (an app's join object titled by its
 * person: `nameField: 'person'`, a lookup to `sys_user`) stores a foreign key,
 * which is no title. `titlesFor` is the pre-resolved id → title map of that
 * field's target ({@link planLabelLookupRead} + `resolveLookupTitles`), so the
 * label is the target record's own title, the one the record header shows. An
 * id with no entry keeps the stored value it rendered before, so this can only
 * replace an id with a title, never a title with an id; and the label is still
 * a value of the reference field, which is the field it declares.
 */
function recordLabel(
  record: any,
  titleField: string | undefined,
  id: string,
  titlesFor?: Map<string, string>,
): { text: string; field: string | null } {
  if (!titleField || !record || typeof record !== 'object') return { text: id, field: null };
  const value = record[titleField];
  if (titlesFor) {
    const refs = referenceIdsOf(value);
    if (refs.some((ref) => titlesFor.has(ref))) {
      return { text: refs.map((ref) => titlesFor.get(ref) ?? ref).join(', '), field: titleField };
    }
  }
  // A structured value has no text face; it floors to the id rather than
  // rendering as a serialised object.
  if (value === null || value === undefined || typeof value === 'object') return { text: id, field: null };
  const text = String(value).trim();
  return text ? { text, field: titleField } : { text: id, field: null };
}

/**
 * Field types whose values the engine computes rather than storing (formula /
 * summary / rollup / autonumber). Excluded from the audit diff because a
 * DERIVED value's change is already implied by the source fields that produced
 * it — recording both says the same thing twice.
 *
 * The original symptom was narrower: `before` came back through the query path
 * (computed) while `after` (`ctx.result`) was the raw write result (formula
 * key ABSENT), so every update recorded a phantom "value → null" change on the
 * objectui record History tab. Since #5504 the write path hydrates formulas
 * too, so that particular asymmetry is gone and the two sides now agree. The
 * exclusion is kept on its own merit — the derived-is-implied reason above —
 * and it is keyed on the field TYPE from `fieldDefs`, never on a key being
 * missing, which is why the fix one layer down did not disturb it.
 *
 * [#6656] Since the pre-image became the engine's raw row, `before` no longer
 * carries formula keys at all while `after` still does (#5504's write-path
 * hydration) — so the asymmetry is back on the SNAPSHOT faces, which this set
 * never reached. `ledgerView(..., { dropComputed: true })` now applies the same
 * rule to create `new_value` and delete `old_value`; this set is the single
 * definition both faces read.
 */
const COMPUTED_FIELD_TYPES = new Set<string>(['formula', 'summary', 'rollup', 'autonumber', 'auto_number']);

/**
 * [#6656] Field types that are **virtual** — no driver ever returns a column
 * for one. Dropped from the FULL SNAPSHOTS (create `new_value`, delete
 * `old_value`), which is a different job from {@link COMPUTED_FIELD_TYPES}
 * above, on a deliberately different set.
 *
 * Why a snapshot needs the rule at all: `ctx.result` hydrates formulas onto
 * what a write hands back (#5504) while the pre-image is the engine's RAW row,
 * which structurally cannot carry them. Left in, create `new_value` would
 * describe formula fields and delete `old_value` could not — the two snapshot
 * faces disagreeing about their own vocabulary.
 *
 * ⚠️ Why it is NARROWER than `COMPUTED_FIELD_TYPES`, and must stay so. Of that
 * set only `formula` is virtual — "formulas are virtual: no driver ever returns
 * a column for one" (`engine.ts`, #5504). The rest are ordinary **stored**
 * columns the engine maintains: `autonumber` is seeded at insert
 * (`seedAutonumber`), and a `summary` roll-up is written to the parent row by
 * `recomputeSummaries` and seeded at create time (#5749/#6063). They are
 * present on BOTH sides and symmetric, so dropping them from a snapshot would
 * delete real ledger content — the record's human-facing number, and its
 * roll-up values — to fix an asymmetry they never had.
 *
 * The wider set stays correct for `diff()`, whose rule is a different one: a
 * derived value's CHANGE is already implied by the source fields that produced
 * it. That is about change reporting; this is about what a snapshot can
 * contain. Do not unify them.
 */
const VIRTUAL_FIELD_TYPES = new Set<string>(['formula']);

/**
 * Compute a shallow JSON diff between two records. Returns only keys whose
 * value changed (and ignores keys in `NOISE_FIELDS`, the object's
 * {@link WORKING_STATE_FIELDS} and computed field types per `fieldDefs`). Both sides are serialisable via `JSON.stringify` —
 * values that fail to serialise are coerced to `String(value)`.
 */
function diff(
  before: Record<string, any>,
  after: Record<string, any>,
  object: string,
  fieldDefs?: Record<string, any> | null,
): { old: Record<string, any>; next: Record<string, any> } {
  const oldOut: Record<string, any> = {};
  const newOut: Record<string, any> = {};
  const keys = new Set<string>([...Object.keys(before || {}), ...Object.keys(after || {})]);
  for (const k of keys) {
    if (NOISE_FIELDS.has(k) || WORKING_STATE_FIELDS.get(object)?.has(k)) continue;
    const type = fieldDefs?.[k]?.type;
    if (typeof type === 'string' && COMPUTED_FIELD_TYPES.has(type)) continue;
    // `?? null` BEFORE comparing: a key absent on one side (undefined) must
    // compare equal to an explicit null on the other. JSON.stringify(undefined)
    // returns undefined (not a string), so the raw comparison saw
    // undefined ≠ 'null' and wrote a noise row with old=new=null.
    const b = before?.[k] ?? null;
    const a = after?.[k] ?? null;
    if (safeStringify(b) !== safeStringify(a)) {
      oldOut[k] = b;
      newOut[k] = a;
    }
  }
  return { old: oldOut, next: newOut };
}

function safeStringify(v: any): string {
  try { return JSON.stringify(v); } catch { return String(v); }
}

/**
 * [#7230] Field types whose stored value is a FOREIGN RECORD ID rather than
 * something a human can read. `user` is on the list because it is "a lookup
 * specialized to the `sys_user` system object — stored IDENTICALLY (FK string
 * column → sys_user.id)" (`field.zod.ts`), which is exactly the field class the
 * measured symptom came from (`Rating Owner: ∅ → oBK25…`). `tree` is NOT on the
 * list: it carries no `reference`, so there is no target object to read.
 *
 * The same three types, for the same reason, are what `plugin-approvals`
 * resolves for its inbox display (`resolveLookupFields`) — one vocabulary for
 * "this value is a reference", not two.
 */
const REFERENCE_FIELD_TYPES: ReadonlySet<string> = new Set(['lookup', 'master_detail', 'user']);

/**
 * [#19264] The TARGET OBJECT of a reference-typed field — the key both halves
 * of a summary's title resolution are keyed on.
 *
 * Read through `referenceTargetOf`, the spec's SINGLE arbiter of "what does
 * this field point at", and NOT through the materialized `reference` carrier
 * this file used to read raw. For `user` the two differ, and
 * `IMPLICIT_REFERENCE_TARGETS` (`@objectstack/spec/data`) is explicit about
 * which one answers: the target of a `user` field is "a CONSTANT OF THE TYPE,
 * so `reference` on a `user` field materializes that constant; it does not
 * supply it. Metadata authored without it (hand-written JSON, an AI author, a
 * Studio form) is fully specified, not under-specified."
 *
 * Gating on the carrier therefore dropped the spelling the contract calls
 * COMPLETE, and dropped it SILENTLY: a `trackHistory`'d `{ type: 'user' }`
 * field with no `reference` was planned for nobody, so the timeline rendered
 * the raw 32-char id where every other reference field showed a name — no
 * refusal, no diagnostic. `plugin-approvals` had the identical defect in
 * `resolveLookupFields` and was moved to this same arbiter; the docblock on
 * {@link REFERENCE_FIELD_TYPES} declares the two packages share one vocabulary
 * for "this value is a reference", so they resolve the target one way too.
 *
 * ## Both halves, because the key has two ends
 *
 * The plan (`planTrackedLookupReads` / `planMilestoneTokenReads`) keys the read
 * by target object and the renderers (`renderTrackedChangeSummary` /
 * `renderMilestoneSummary`) look the resolved titles back up by the same key.
 * Repairing only the plan would issue the read and then fail to find it again,
 * so the timeline would still show the id — the symptom this fixes — while
 * paying for the read. One function answers for all four, which is also why a
 * padded carrier can no longer make the two ends disagree: the plan used to
 * `trim()` and the renderers did not, so `reference: ' crm_account '` produced
 * a key neither side could match.
 *
 * ## The type gate is unchanged, deliberately
 *
 * `tree` is the fourth member of `REFERENCE_VALUE_TYPES` and stays OUT: it
 * carries an author-chosen target, so admitting it would WIDEN what the
 * timeline tracks rather than repair what it silently dropped.
 * {@link REFERENCE_FIELD_TYPES} remains the one gate, applied by the callers
 * before they ask this.
 *
 * ## Why the throw is swallowed here rather than propagated
 *
 * `referenceTargetOf` reads the carrier through `referenceCarrierOf`, which
 * THROWS for an object- or array-valued `reference` — a shape `safeParse`
 * refuses at the contract door and only an unparsed literal can reach. Every
 * caller below runs inside `writeAudit`'s summary composition, which is NOT
 * inside the `try` that guards the audit row write: a `TypeError` escaping
 * here would leave the hook, i.e. turn a display-enrichment miss into a
 * failure on the audited write's own path. So an unreadable carrier keeps the
 * answer it has always had on this path — absent, the field left out of the
 * plan — and the audited write is untouched. Absence is not a new silence: it
 * is byte-identical to what `typeof field.reference === 'string'` already
 * answered for that shape, and this repair is about the target a `user` field
 * legitimately declines to restate, not about unreadable metadata.
 *
 * Returns `''` — never `undefined` — so the callers' existing falsy gate reads
 * exactly as it did.
 */
function referenceTargetForSummary(field: any): string {
  let target: string | undefined;
  try {
    target = referenceTargetOf(field);
  } catch {
    return '';
  }
  return typeof target === 'string' ? target.trim() : '';
}

/** [#22738] What `objectName` declares: `getSchema()` on the engine. A throw is no answer. */
type DeclarationReader = (objectName: string) => { enable?: unknown } | null | undefined;
type WarnSink = { warn?: (message: string) => void };

/**
 * [#22738] May an activity summary carry a title read from `target`, the object
 * a tracked reference points at? Asked of the spec's one exposure decision
 * (ADR-0049) for `get`, the read `GET /data/{target}/{id}` performs and the
 * operation the data door's `$expand` and the dataset door's labels ask of the
 * same target. It takes no caller: it judges the target's declaration, and
 * the read that follows is in the WRITER's scope (see `resolveLookupTitles`),
 * for a summary's titles and a record label alike.
 *
 * A refused target is not read, so the summary names its records by their
 * stored ids, the answer an unresolvable reference already gets. A declaration
 * that cannot be read withholds too (fail-closed, at `warn`). Only rows written
 * from now on change; a written row is a snapshot and is never rewritten.
 */
function servesSummaryTitleTarget(target: string, readDeclaration: DeclarationReader, logger?: WarnSink): boolean {
  let enable: EnableLike | null | undefined;
  try {
    enable = readDeclaration(target)?.enable as EnableLike | null | undefined;
  } catch (err) {
    logger?.warn?.(
      `[audit] resolveLookupTitles: the API exposure declaration of "${target}" could not be read, so the ` +
        `summary names its records by their stored ids (fail-closed): ${err instanceof Error ? err.message : String(err)}`,
    );
    return false;
  }
  return canServeApiOperation(enable, 'get');
}

/**
 * [#7230] The referenced record ids carried by one lookup-field value.
 *
 * A single-value lookup stores one id; a `multiple: true` one stores an ARRAY
 * (`field.zod.ts`: "Stores as Array/JSON"). Only the in-memory array shape is
 * unpacked — a driver that hands the column back as an unparsed JSON string is
 * left to the raw fallback rather than guessed at here, since parsing it would
 * be this file inventing a storage contract it does not own.
 *
 * Objects are deliberately skipped: since #6656 both sides of the diff are raw
 * driver rows, so an already-expanded `{id, name}` cannot reach here, and
 * writing a limb for it would be consumer-side tolerance for a producer that
 * does not exist (PD #12).
 */
function referenceIdsOf(value: any): string[] {
  const one = (v: any): string | null => {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'string') return v.trim() ? v : null;
    if (typeof v === 'number' || typeof v === 'bigint') return String(v);
    return null;
  };
  if (Array.isArray(value)) return value.map(one).filter((v): v is string => v !== null);
  const single = one(value);
  return single === null ? [] : [single];
}

/**
 * Resolve a field value to its display string, preferring a select/picklist
 * option label — or, for a reference field, the referenced record's title —
 * over the raw stored value. Empty/missing → "∅".
 *
 * [#7230] `titlesFor` is the pre-resolved id → title map for THIS field's
 * target object (see `resolveLookupTitles`). It is a lookup into an
 * already-batched result, never a read: this function stays synchronous, and a
 * caller with nothing to resolve passes nothing and keeps today's behaviour
 * exactly. [#7290] Both summary branches now feed it: the tracked-change diff
 * (`renderTrackedChangeSummary`) and the fired-milestone template
 * (`renderMilestoneSummary`), each from its own read plan.
 *
 * An id with no entry in the map — record deleted, object unregistered, title
 * field unresolvable, or a record or title column the writer may not read —
 * falls back to the raw id, which is what this function
 * returned before the branch existed. The change is therefore restore-invariant:
 * it can only replace an id with a title, never a title with an id.
 *
 * [#7289] `optionLabelFor` is the locale-bound lookup for THIS field's option
 * labels — `objects.<object>.fields.<field>.options.<value>`, the key shape the
 * shipped bundles actually carry (`translations/zh-CN.objects.generated.ts`:
 * `sys_audit_log.fields.action.options.create = "创建"`). Like `titlesFor` it is an
 * already-resolved lookup and never I/O, so this function stays SYNCHRONOUS;
 * and like `titlesFor`, a caller with nothing to resolve passes nothing and
 * keeps today's behaviour exactly. That opt-in shape is load-bearing rather
 * than stylistic — see {@link renderMilestoneSummary}, which passes nothing on
 * purpose and is documented there.
 *
 * The lookup is consulted only where a DECLARED OPTION MATCHED, so a value
 * matching no option still renders `String(value)` as before. Bundles are
 * generated FROM the declared options (`os i18n extract`), so a bundle key with
 * no matching declared option cannot arise, and a miss falls straight back to
 * the authored `label`. Same restore-invariance as the reference branch: it can
 * only replace an authored label with that label's translation.
 */
function displayFieldValue(
  field: any,
  value: any,
  titlesFor?: Map<string, string>,
  optionLabelFor?: (optionValue: string) => string | undefined,
): string {
  const shown = summaryValueOf(field, value, titlesFor);
  // A milestone's sentence is composed in the author's language at write time;
  // a reader's translation, when its locale carries one, is re-rendered from the
  // `_milestones` key on the feed (`activity-summary-message.ts`). An English
  // yes/no word interpolated here would be the very mixed-language sentence the
  // field-change wording removes, so a boolean token keeps its stored value.
  if (shown.boolean !== undefined) return String(value);
  return shown.option !== undefined ? (optionLabelFor?.(shown.option) ?? shown.text) : shown.text;
}

/**
 * [#26167] {@link displayFieldValue} before any option label is translated:
 * the text it renders with no `optionLabelFor`, and the declared option the
 * value matched, if any. A field-change summary stores this pair, so the
 * option label is translated for each READER (`activity-summary-message.ts`).
 */
function summaryValueOf(field: any, value: any, titlesFor?: Map<string, string>): ActivitySummaryValue {
  if (value === null || value === undefined || value === '') return { text: '∅' };
  if (titlesFor && typeof field?.type === 'string' && REFERENCE_FIELD_TYPES.has(field.type)) {
    const ids = referenceIdsOf(value);
    if (ids.length > 0) return { text: ids.map((id) => titlesFor.get(id) ?? id).join(', ') };
  }
  const options = field?.options;
  if (Array.isArray(options)) {
    for (const o of options) {
      const ov = o && typeof o === 'object' ? (o.value ?? o.name ?? o.label) : o;
      if (ov === value) {
        const ol = o && typeof o === 'object' ? (o.label ?? o.name ?? ov) : o;
        return { text: String(ol), option: String(ov) };
      }
    }
  }
  // A boolean the field declares no words for is a yes/no, never the literal
  // `true` / `false`: the value rides in the code itself, and the composer
  // words it in the locale it composes in (`activity-summary-message.ts`). The
  // writer's text is the English catalogue's word, so a locale with none still
  // reads a word.
  if (typeof value === 'boolean' && typeof field?.type === 'string' && BOOLEAN_FIELD_TYPES.has(field.type)) {
    return { text: englishBooleanWord(value), boolean: value };
  }
  return { text: String(value) };
}

/** The field types whose value is a yes/no (`FieldType`: `boolean`, and its `toggle` face). */
const BOOLEAN_FIELD_TYPES: ReadonlySet<string> = new Set(['boolean', 'toggle']);

/**
 * [#7230] Every tracked-change field of `fields` that is a reference, grouped
 * by TARGET OBJECT — the tracked-change branch's read plan for
 * {@link resolveLookupTitles}.
 *
 * Grouping by target object (not by field, and emphatically not by row) is what
 * keeps this off the write hot path: N tracked reference fields pointing at one
 * object cost ONE read, and a write that changes no tracked reference field
 * produces an empty plan and therefore no read at all.
 */
function planTrackedLookupReads(
  fields: Record<string, any> | undefined | null,
  oldVals: Record<string, any> | null,
  newVals: Record<string, any> | null,
  showsValues: ChangeValuesShown,
): Map<string, Set<string>> {
  const byObject = new Map<string, Set<string>>();
  if (!fields || !newVals) return byObject;
  for (const key of Object.keys(newVals)) {
    const field = fields[key];
    if (!field || !showsValues(key, field)) continue;
    if (typeof field.type !== 'string' || !REFERENCE_FIELD_TYPES.has(field.type)) continue;
    const reference = referenceTargetForSummary(field);
    if (!reference) continue;
    for (const raw of [oldVals ? oldVals[key] : undefined, newVals[key]]) {
      for (const id of referenceIdsOf(raw)) {
        let set = byObject.get(reference);
        if (!set) { set = new Set<string>(); byObject.set(reference, set); }
        set.add(id);
      }
    }
  }
  return byObject;
}

/**
 * The read plan for a record's own LABEL when its title field is a reference:
 * the ids the label names, keyed by the field's target object — the plan shape
 * `resolveLookupTitles` reads. Empty (so no read at all) when the title field
 * is not a reference, its target is unreadable from the declaration, or the
 * record holds no id there: an object titled by a text field pays nothing.
 */
function planLabelLookupRead(
  fields: Record<string, any> | undefined | null,
  titleField: string | undefined,
  record: Record<string, any> | null,
): Map<string, Set<string>> {
  const plan = new Map<string, Set<string>>();
  const field = titleField ? fields?.[titleField] : undefined;
  if (!field || !record || typeof field.type !== 'string' || !REFERENCE_FIELD_TYPES.has(field.type)) return plan;
  const target = referenceTargetForSummary(field);
  const ids = referenceIdsOf(record[titleField!]);
  if (target && ids.length > 0) plan.set(target, new Set(ids));
  return plan;
}

/**
 * ADR-0052 §5b — declarative activity. For every changed field whose values
 * are shown ({@link changeValuesShownFor}: on unless the object or the field
 * turns them off, #36290), render the diff the writer already captured as a
 * human-readable timeline
 * summary ("Stage: Proposal → Closed Won"; multiple changes joined by "; "),
 * using the field label, select option labels and referenced record titles.
 * Returns null when no tracked field changed, so the caller falls back to the
 * generic "Updated <object>", which names the changed fields
 * ({@link renderChangedFieldsSummary}).
 *
 * [#7230] `locale` is the SAME locale-bound translator the three sibling
 * summary branches already resolve through (`messages.activityCreated` /
 * `messages.activityDeleted` / `messages.activityUpdated`, and `objectLabelIn`
 * for the object name). This branch was the one never handed it, so a
 * fully-localized page ended with an English field label — ADR-0053 /
 * framework#3039 write-time localization, applied where it was missed. The key
 * shape is the bundle's own (`objects.<object>.fields.<field>.label`), and a
 * miss returns `undefined` so the authored def label, then the machine key,
 * still answer exactly as before.
 *
 * [#7289] The select/picklist VALUE is localized through that same translator
 * on the bundles' own option key shape, one line below the label. This branch's
 * FRAME is fully localized — the verb template and the object label (ADR-0053 /
 * framework#3039), and the field label since #7230 — so an authored-language
 * option value was the single remaining untranslated token inside it
 * (`阶段: Proposal → Closed Won` on a zh-CN page). Filling it makes the string
 * uniformly localized instead of half-localized, which is the whole defect.
 *
 * [#21081] Returns the fields it rendered beside the text — the same loop
 * answers both, so the activity row's declaration of where its summary came
 * from cannot drift from what was rendered.
 *
 * [#26167] …and the summary's CODE: each change's field KEY and its two
 * values as {@link summaryValueOf} renders them. The #7230 / #7289
 * localization now happens per READER, by the one composer
 * (`composeActivitySummary`): the text returned here is that code composed in
 * `locale`, the stored language.
 */
function renderTrackedChangeSummary(
  objectName: string,
  fields: Record<string, any> | undefined | null,
  oldVals: Record<string, any> | null,
  newVals: Record<string, any> | null,
  locale: ActivitySummaryLocale,
  showsValues: ChangeValuesShown,
  lookupTitles?: Map<string, Map<string, string>>,
  maxLength?: number,
): { text: string; fields: string[]; message: ActivitySummaryMessage } | null {
  if (!fields || !newVals) return null;
  const changes: ActivitySummaryFieldChange[] = [];
  for (const key of Object.keys(newVals)) {
    const field = fields[key];
    if (!field || !showsValues(key, field)) continue;
    const reference = referenceTargetForSummary(field);
    const titlesFor = reference ? lookupTitles?.get(reference) : undefined;
    changes.push({
      field: key,
      from: boundedChangeSide(field, summaryValueOf(field, oldVals ? oldVals[key] : undefined, titlesFor), MAX_CHANGE_VALUE_TEXT),
      to: boundedChangeSide(field, summaryValueOf(field, newVals[key], titlesFor), MAX_CHANGE_VALUE_TEXT),
    });
  }
  if (changes.length === 0) return null;
  const message: ActivitySummaryMessage = { key: 'fieldChanges', object: objectName, changes };
  return { text: fitStoredChangeSummary(message, fields, locale, maxLength), fields: changes.map((c) => c.field), message };
}

/**
 * [#36290] Whether a changed field's old → new VALUES are rendered: the
 * predicate {@link changeValuesShownFor} builds for one object.
 */
type ChangeValuesShown = (key: string, field: any) => boolean;

/**
 * [#36290, ruling 7076513167] ADR-0052 §5b.1 with its default reversed: a
 * changed field's old → new values render on the record's activity stream
 * unless the object turns it off (`enable.fieldHistory: false`) or the field
 * does (its own `fieldHistory: false`). An absent flag is on. Neither
 * `trackHistory` turns values off: the object's keeps its own meaning (the
 * ledger view and the `history` verb) and a parsed body materializes it as
 * `false` on every object with an `enable` block; the field's `false` was
 * written by the field designer on every save while it meant nothing, so a
 * stored one cannot be told from a choice and reads like an absent key. A
 * field's `trackHistory: true` still forces a no-line type on. A credential
 * field never renders values, and a no-line type only when it opts in.
 * [#44086] Nor does the company of a record that was moved, the one platform
 * column a change keeps: the text says it changed, the entry holds both ids.
 *
 * [#36482] The rule itself is `resolveFieldHistory` in
 * `@objectstack/spec/data`, beside the no-line type list: the metadata form
 * asks the same predicate what an unset `fieldHistory` resolves to, so the
 * default it shows cannot drift from what this writer keeps.
 *
 * Who may READ the values is not decided here: the row is redacted per reader,
 * field by field (`activity-field-redaction.ts`).
 */
function changeValuesShownFor(objectDef: any): ChangeValuesShown {
  return (key, field) => !isPlatformMaintainedColumn(key, field) && resolveFieldHistory(field, objectDef);
}

/**
 * [#36290] The longest text one side of a field change keeps in the stored
 * code. The code is what a reader's record page draws each change from, so a
 * long text keeps enough to read; bounded so one edit of a long text field
 * cannot grow the row without limit.
 */
const MAX_CHANGE_VALUE_TEXT = 1000;

/**
 * [#36290] How long one side of a change may be inside the STORED one-line
 * summary when the full sentence does not fit `sys_activity.summary`'s
 * `maxLength`.
 */
const FITTED_CHANGE_VALUE_TEXT = 60;

/**
 * [#36290] The stored sentence for a field-change code, fitted to
 * `sys_activity.summary`'s `maxLength` (the SQL driver sizes the column
 * `varchar(n)` from it, so an over-long text fails the whole activity insert).
 * With values on by default one save can change many fields, or one long
 * text, so the tracked branch is fitted as the changed-fields branch is: first
 * each side is cut to {@link FITTED_CHANGE_VALUE_TEXT} characters (of its
 * words, for a rich side: `boundedChangeSide`, #39768), then
 * trailing changes are left out, then the sentence itself is cut. The code
 * keeps every change, so a reader's language re-composes the whole of it.
 */
function fitStoredChangeSummary(
  message: Extract<ActivitySummaryMessage, { key: 'fieldChanges' }>,
  fields: Record<string, any>,
  locale: ActivitySummaryLocale,
  maxLength: number | undefined,
): string {
  const full = composeStoredSummary(message, locale);
  if (maxLength === undefined || full.length <= maxLength) return full;
  const cut = message.changes.map((c) => ({
    field: c.field,
    from: boundedChangeSide(fields[c.field], c.from, FITTED_CHANGE_VALUE_TEXT),
    to: boundedChangeSide(fields[c.field], c.to, FITTED_CHANGE_VALUE_TEXT),
  }));
  for (let shown = cut.length; shown >= 1; shown -= 1) {
    const text = composeStoredSummary({ ...message, changes: cut.slice(0, shown) }, locale);
    const tail = shown < cut.length ? '; …' : '';
    if (text.length + tail.length <= maxLength) return `${text}${tail}`;
  }
  const one = composeStoredSummary({ ...message, changes: cut.slice(0, 1) }, locale);
  return `${one.slice(0, Math.max(0, maxLength - 1))}…`;
}

/**
 * [#25787] How many changed fields the generic update summary names before it
 * counts the rest ("… and 3 more").
 */
const MAX_NAMED_CHANGED_FIELDS = 5;

/**
 * [#25787] The generic update summary, naming WHICH fields changed — never
 * their values. Reached when no milestone fired and no `trackHistory` field
 * changed: before this, the row said only `Updated <object> "<label>"`, so a
 * record a rollup or flow bumps repeatedly showed a wall of identical entries
 * nobody could read. `trackHistory` still governs what it always did — whether
 * a field's old → new VALUES are rendered (ADR-0052 §5b.1, on unless turned off
 * since #36290); a field whose values are off never reaches the text with its
 * value, only its label does.
 *
 * Names fields in declaration order (keys the definition does not carry come
 * after, by key), at most {@link MAX_NAMED_CHANGED_FIELDS}, then counts the
 * rest. When `sys_activity.summary` declares `maxLength` (the SQL driver sizes
 * the column `varchar(n)` from it, so an over-long text fails the whole
 * activity insert), fewer fields are named until the text fits. Returns null
 * when nothing changed or when not even one name fits, and the caller writes
 * the field-less frame.
 *
 * Returns the fields it COUNTED as well as named in `fields`: the read side
 * drops a summary composed from a field the reader is not served
 * (`activity-field-redaction.ts`), and "and 3 more" says three fields changed.
 *
 * [#26167] …and the summary's CODE: the field KEYS it names and the count it
 * folds, which a reader's language re-composes (`activity-summary-message.ts`
 * owns the composition, the list join included). The fit to `maxLength` is the
 * stored sentence's.
 */
function renderChangedFieldsSummary(
  objectName: string,
  fields: Record<string, any> | undefined | null,
  newVals: Record<string, any> | null,
  locale: ActivitySummaryLocale,
  label: string,
  recordId: string | undefined,
  maxLength: number | undefined,
): { text: string; fields: string[]; message: ActivitySummaryMessage } | null {
  if (!newVals) return null;
  const changed = new Set(Object.keys(newVals));
  if (changed.size === 0) return null;
  const ordered = [
    ...Object.keys(fields ?? {}).filter((key) => changed.has(key)),
    ...[...changed].filter((key) => !fields || !(key in fields)).sort(),
  ];
  for (let shown = Math.min(MAX_NAMED_CHANGED_FIELDS, ordered.length); shown >= 1; shown -= 1) {
    const message: ActivitySummaryMessage = {
      key: 'activityUpdatedFields',
      object: objectName,
      label,
      fields: ordered.slice(0, shown),
      more: ordered.length - shown,
    };
    const text = composeStoredSummary(message, locale, recordId);
    if (maxLength === undefined || text.length <= maxLength) return { text, fields: ordered, message };
  }
  return null;
}

/**
 * ADR-0052 §5b.2 — declarative semantic milestones. If a watched field
 * transitioned INTO a configured `value` on this update (before ≠ value, after =
 * value), return the matched summary TEMPLATE (and optional activity type).
 * Returns null when no milestone fired (needs the `before` snapshot to detect a
 * transition). Takes precedence over the raw field-change summary.
 *
 * [#7290] Detection only — the `{token}` interpolation moved out to
 * {@link renderMilestoneSummary}, with {@link planMilestoneTokenReads} between
 * them. Splitting it is what keeps the reference read OFF the write hot path
 * and this function synchronous:
 *
 *   match (sync, no I/O) → plan from the MATCHED template's tokens → one read
 *   per distinct target object → render (sync)
 *
 * A read placed BEFORE this function would have to speculate on the whole
 * after-row, and would therefore fire on every update of a milestone-declaring
 * object — including the overwhelming majority where no milestone fires at all.
 * That is the shape #6656 / PR #6977's ruling was obtained to remove from this
 * file, so the plan is built from what actually matched, or not at all.
 *
 * [#22771] `watched` is every field a declared milestone watches, computed only
 * once one fired: it is what the row's `metadata.kind` is derived from. "A
 * milestone fired" is a fact about every milestone the loop below asks (the
 * first match wins), so a reader not served one of their fields must not be
 * served the kind — see `activity-field-redaction.ts`.
 */
function matchMilestone(
  objectDef: any,
  before: Record<string, any> | null,
  after: Record<string, any> | null,
): { template: string; field: string; value: string; type?: string; watched: string[] } | null {
  const milestones =
    objectDef && Array.isArray(objectDef.activityMilestones) ? objectDef.activityMilestones : null;
  if (!milestones || !after || !before) return null;
  const asked = (m: any): boolean => !!m && typeof m.field === 'string' && typeof m.summary === 'string';
  for (const m of milestones) {
    if (!asked(m)) continue;
    if (after[m.field] === m.value && before[m.field] !== m.value) {
      return {
        template: m.summary,
        // [#37524] The pair the milestone is addressed by in the translation
        // bundle (`objects.<o>._milestones.<field>.<value>.summary`).
        field: m.field,
        value: String(m.value),
        type: typeof m.type === 'string' ? m.type : undefined,
        // [ADR-0139 E6] The same list the read rule keys the CURRENT
        // declaration by, from the same function.
        watched: declaredMilestoneWatchedFields(objectDef),
      };
    }
  }
  return null;
}

/**
 * [#7290] The read plan for one FIRED milestone template — the referenced ids
 * its `{token}`s actually name, grouped by TARGET OBJECT.
 *
 * Keyed on the matched template rather than on the row: a template naming no
 * reference field (`'Task completed: {title}'` — the shipped showcase example)
 * produces an empty plan and therefore no read, and a token whose value is
 * empty contributes nothing because `referenceIdsOf` yields no ids for it.
 * Grouping by target object gives the same batching as
 * {@link planTrackedLookupReads}: N reference tokens pointing at one object are
 * answered by ONE `id: { $in: [...] }`.
 *
 * Unlike the tracked-change plan this one does NOT filter on `trackHistory`.
 * The token is whatever the milestone author wrote, and `trackHistory` governs
 * the field-change summary — a different branch, which a fired milestone
 * replaces outright. Requiring it here would silently render raw ids for the
 * exact templates authors write (`'Deal won by {owner}'` on an untracked
 * `owner`), which is the defect, not a guard against it.
 *
 * Only the AFTER row is read, because that is the only side the interpolation
 * consults — a milestone summary describes the state the record arrived in.
 */
function planMilestoneTokenReads(
  template: string,
  fields: Record<string, any> | undefined | null,
  after: Record<string, any> | null,
): Map<string, Set<string>> {
  const byObject = new Map<string, Set<string>>();
  if (!fields || !after) return byObject;
  for (const match of template.matchAll(milestoneTokenRe())) {
    const key = match[1];
    const field = fields[key];
    if (!field || typeof field.type !== 'string' || !REFERENCE_FIELD_TYPES.has(field.type)) continue;
    const reference = referenceTargetForSummary(field);
    if (!reference) continue;
    for (const id of referenceIdsOf(after[key])) {
      let set = byObject.get(reference);
      if (!set) { set = new Set<string>(); byObject.set(reference, set); }
      set.add(id);
    }
  }
  return byObject;
}

/**
 * [#7290] Interpolate a fired milestone's `{token}`s from the after-row.
 *
 * The author's template wording is theirs and is not touched — only what a
 * token RESOLVES TO changes: a `lookup` / `master_detail` / `user` token now
 * renders the referenced record's title instead of the raw 32-char id
 * (`'Deal won by oBK25…'` → `'Deal won by 张伟'`), using the already-batched
 * `lookupTitles` from {@link planMilestoneTokenReads}. Everything else is
 * byte-identical to the pre-#7290 behaviour, including the empty-value rule:
 * a token whose value is null/undefined/'' renders as the EMPTY STRING here,
 * not as `displayFieldValue`'s `∅` — a milestone sentence is prose, not a
 * diff row.
 *
 * Restore-invariant for the same reason `displayFieldValue`'s branch is: an id
 * with no resolved title renders exactly as it did before.
 *
 * [#7289] Select option labels are deliberately NOT localized here, and the
 * opt-out is BY CONSTRUCTION: no option resolver is handed to
 * `displayFieldValue`, so a select token renders its AUTHORED label byte-for-byte
 * as it did before that card. This is neither an oversight nor an accident of a
 * shared helper — the tracked-change branch localizes them, and the asymmetry is
 * the ruling, so it is recorded here rather than inferred from the call.
 *
 * The two branches differ in what SURROUNDS the token. #7290's title resolution
 * is locale-INDEPENDENT: `usr_1` → `张伟` is the record's own datum, the same
 * string in every locale, so it could be added to an untranslated sentence
 * without giving that sentence a locale. An option label is locale-DEPENDENT
 * rendering, and the stored row is the author's template in the author's
 * language (a reader's translation, when one exists, is rendered on the feed from
 * `_milestones`, not here). So the author's own option label is the only rendering
 * guaranteed to agree with the sentence around it: template and option label are
 * both authored metadata, in one language, by one author. Reading the bundle
 * here would GUARANTEE a split sentence (`Deal moved to 已赢单`) in exactly the
 * case the bundle exists for — authoring language ≠ workspace locale — trading
 * the reported half-localized string for its mirror image.
 *
 * The tracked-change branch has the opposite geometry: its frame is fully
 * localized, so there the authored value is the mismatch and translating it is
 * the fix. Pinned in `audit-option-label-summary.test.ts` as a WITH-LOCALE
 * milestone case, because the pre-existing seam case in
 * `audit-milestone-summary.test.ts` boots with no locale and cannot bite here.
 *
 * [#21081] Returns, beside the text, every key whose value a token actually
 * interpolated — a token may name a field the update never changed, so the
 * diff cannot answer where a milestone summary came from; only this can.
 */
function renderMilestoneSummary(
  template: string,
  fields: Record<string, any> | undefined | null,
  after: Record<string, any> | null,
  lookupTitles?: Map<string, Map<string, string>>,
): { text: string; fields: string[]; tokens: Record<string, ActivitySummaryValue> } {
  const interpolated = new Set<string>();
  // [#37524] Each interpolated token's value, as a field change stores one:
  // the text rendered here and the option it matched, so a reader's
  // composition names the option in the reader's language.
  const tokens: Record<string, ActivitySummaryValue> = {};
  const text = template.replace(milestoneTokenRe(), (_match: string, key: string) => {
    const v = after ? after[key] : undefined;
    if (v === null || v === undefined || v === '') return '';
    interpolated.add(key);
    const field = fields ? fields[key] : undefined;
    if (!field) {
      tokens[key] = { text: String(v) };
      return String(v);
    }
    const reference = referenceTargetForSummary(field);
    const titlesFor = reference ? lookupTitles?.get(reference) : undefined;
    let shown = displayFieldValue(field, v, titlesFor);
    // [#40138] A rich token interpolates the words a reader sees, never its
    // markup (`activity-summary-message.ts` reads a field change's sides the
    // same way, at composition); one that reads as nothing interpolates
    // nothing, as an empty value does above. objectui draws a milestone from
    // this sentence and never re-reads a token, so it is read here, once.
    if (hasPlainTextReading(field.type)) {
      shown = fieldValuePlainText(shown, field.type);
      if (shown.trim() === '') {
        interpolated.delete(key);
        return '';
      }
    }
    const value = summaryValueOf(field, v, titlesFor);
    tokens[key] = value.option !== undefined ? { text: shown, option: value.option } : { text: shown };
    return shown;
  });
  return { text, fields: [...interpolated], tokens };
}

/**
 * The identity of an audit-write failure, for the once-per-DEGRADATION rule
 * (#15166).
 *
 * ## Why the `code`, and ⛔ never the message
 *
 * This key decides how many `error` lines a failing install can ever print, so
 * its CARDINALITY is the whole safety argument. AGENTS.md records the
 * once-per-degradation rule as a deliberate anti-noise choice, and #4420 is
 * what it was invented against: a per-write line, unbounded in traffic, that
 * nobody could read.
 *
 * A driver names the offending ROW in its message — `UNIQUE constraint failed:
 * sys_audit_log.id (row aud_8123)`, `duplicate key value violates unique
 * constraint … Key (id)=(aud_8123)`. Keying on that text would make the cause
 * set grow one entry per failed write, which is #4420 again wearing the word
 * "cause". Keying on the `code` does not: every driver this repo ships against
 * puts a CLOSED vocabulary there — SQLSTATE (`42P01`, `23505`), mysql2's
 * symbolic names (`ER_NO_SUCH_TABLE`), SQLite's `SQLITE_*` — and ADR-0112 does
 * the same for the engine's own refusals (`ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED`,
 * the cause commit ab489388b records). None of them varies per row.
 *
 * So the key is bounded by two sets fixed at BOOT — the declared object
 * registry and the driver's code vocabulary — and by nothing that grows with
 * traffic. That is the property the anti-noise rule actually needs; "one line
 * per distinct cause" without it would just be the falsifier by another name.
 *
 * A code that is absent, or is not a scalar, collapses to ONE bucket rather
 * than growing one: an uncoded fault is "the uncoded fault on this object", and
 * a thousand of them is still one `error` line.
 *
 * ⚠️ [#17452] EXPORTED, for `auth-event-audit.ts`. That file carried a second,
 * independent copy of the process-wide boolean this key replaced, and it now
 * imports this one instead of re-spelling it — a second copy of the key is
 * precisely how the defect reached that file, so a third spelling would be the
 * same mistake again. Same seam as its `createFieldPresenceProbe` import.
 * ⛔ Deliberately NOT re-exported from the package barrel: the sharing is
 * internal to `@objectstack/plugin-audit` and the published surface is
 * unchanged by it.
 *
 * [#21262] `table` is the table whose insert was REFUSED, for a writer that
 * writes more than one (`persistAuditTrailRow` writes the ledger row and its
 * `sys_activity` mirror). That writer's `error` line names the table and the
 * row it lost, and every repeat folded under the key is described by that one
 * line — so the key holds everything the line asserts. Without the table, a
 * refusal by the OTHER table (same object, same code) would fold into a line
 * naming the wrong table and the wrong lost row. Still bounded at boot: the
 * writer's table set is closed. A single-table writer omits it, and its key is
 * byte-identical to what it was.
 */
export function auditFailureCauseKey(object: string, err: unknown, table?: string): string {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  const bounded = typeof code === 'string' || typeof code === 'number' ? String(code) : '(no code)';
  // JSON rather than a separator character: an object name and a driver code
  // are both opaque here, and a key that can collide is a key that silences a
  // real second cause.
  return JSON.stringify(table === undefined ? [object, bounded] : [object, table, bounded]);
}

/**
 * The cause, for the FIRST LINE the operator reads (#15166).
 *
 * The information was already in hand at this call site and was being dropped:
 * the line printed a fixed remedy and never looked at `err`. The code is what
 * makes two failures the same failure (see {@link auditFailureCauseKey}), so it
 * leads; the message is what makes this one legible.
 *
 * ⚠️ [#17452] Exported alongside {@link auditFailureCauseKey} and for the same
 * reason — the two are one shape, and the auth-event sink needs both halves.
 */
export function auditFailureCauseSummary(err: unknown, detail: string): string {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' || typeof code === 'number' ? `${String(code)}: ${detail}` : detail;
}

/**
 * [#21262] Which insert `persistAuditTrailRow` had in flight. It starts on the
 * ledger row and the writer advances it before the activity row, so after a
 * throw it names the table whose insert was REFUSED. The WRITER is the
 * authority on that, not the error: a SQLSTATE such as `42P01` with no phrase
 * naming a relation is a missing-table verdict for any table name, and a
 * constraint or tenancy refusal need not name a table at all.
 *
 * [#44844] Rows sent together have a fate each. When the ledger row is the one
 * refused, `activity` says what became of the other: stored, or refused too.
 * Absent, the activity row was due after it and was never tried.
 */
interface AuditTrailWriteProgress {
  writing: AuditTrailTable;
  activity?: { stored: true } | { stored: false; err: unknown };
}

/**
 * [#21262] The FIRST LINE the operator reads when an audit-trail insert is
 * refused: the table, the row that is lost, the counting unit, and the fix for
 * the cause the evidence supports.
 *
 * Measured before this existed (MySQL `ER_NO_SUCH_TABLE`, the `sys_activity`
 * table never created): every `sys_audit_log` row LANDED, and the line said
 * the opposite — "only the `sys_audit_log` row … never landed" — then sent the
 * operator to the telemetry-datasource split for a table whose DDL had been
 * refused at boot. And it said "reported ONCE" while printing once per audited
 * object, four times in that boot.
 *
 * ⛔ Operator text only. It quotes the driver's own message and code, and names
 * the object and the table — never a value from the audited row.
 */
function auditWriteFailureLine(f: {
  object: string;
  /** `auditFailureCauseSummary(err, detail)` — the driver's code and message. */
  summary: string;
  refusedTable: AuditTrailTable;
  /** A `sys_activity` row was due AFTER the refused ledger row, so it was never written either. */
  activityRowLost: boolean;
  /** The ledger row sent together with the refused activity row was refused too. */
  ledgerRowLost?: boolean;
  /** The ledger table the error says does not exist, when it says so. */
  missingTable: AuditTrailTable | undefined;
}): string {
  const consequence =
    f.refusedTable === 'sys_audit_log'
      ? `Audit write FAILED on \`sys_audit_log\` (${f.summary}) — the compliance trail is now INCOMPLETE. ` +
        'The audited write itself SUCCEEDED and is on disk, so the API returned success and nothing downstream ' +
        'looks broken; but the `sys_audit_log` row that records who did it never landed' +
        (f.activityRowLost
          ? ', and neither did its `sys_activity` timeline row, which is written only after it'
          : '') +
        ', and nothing retries it. '
      : `Audit write FAILED on \`sys_activity\` (${f.summary}) — the activity timeline is now INCOMPLETE. ` +
        (f.ledgerRowLost
          ? 'The audited write itself SUCCEEDED and is on disk, so the API returned success; but the `sys_activity` ' +
            "row — the entry the record's activity timeline and the recent-activity feed show — never landed, and " +
            'neither did its `sys_audit_log` row, whose own refusal is reported on its own line. Nothing retries them. '
          : 'The audited write itself SUCCEEDED and is on disk, and so did its `sys_audit_log` row that records who ' +
            'did it, so the API returned success and the compliance ledger is whole; only the `sys_activity` row — ' +
            "the entry the record's activity timeline and the recent-activity feed show — never landed, and nothing " +
            'retries it. ');
  const once =
    `Every later audited write of '${f.object}' that \`${f.refusedTable}\` refuses with this same code loses ` +
    `its \`${f.refusedTable}\` row the same way. This line is printed ONCE per audited object, refused table, ` +
    'error code and set of lost rows it names: the same fault on another audited object prints its own line, and ' +
    'so does a different code, or the same code with other rows named as lost. Raise the log level to `debug` ' +
    'to see every repeat. ';
  const fix =
    f.missingTable !== undefined
      ? `Fix: \`${f.missingTable}\` does not exist on the connection this write reached, and this line cannot ` +
        'tell which of two causes that is, so check them in this order. (1) Schema sync never created it: the ' +
        `boot log then carries \`Schema sync FAILED for object '${f.missingTable}'\` with the driver's refusal ` +
        'of its DDL; fix that error and restart, and the table is created (a deployment that runs ' +
        '`OS_SKIP_SCHEMA_SYNC` creates it out-of-band instead). (2) Otherwise it was created on a DIFFERENT ' +
        'datasource than the one this write reached: its ADR-0057 §3.6 lifecycle class routes it to the ' +
        'dedicated `telemetry` datasource whenever one is registered (`os dev` provisions one by default as a ' +
        'SIBLING SQLite file), so on a fresh `os dev` boot the table exists in that sibling file and not in the ' +
        'primary one; look there before concluding it was never created. Set `OS_TELEMETRY_DB=0` to keep ' +
        'every lifecycle-classed object on the primary datasource.'
      : 'Fix: resolve the driver fault quoted at the head of this line on the connection this write ran ' +
        'on — every audited write that hits it loses its row until it is resolved.';
  return consequence + once + fix;
}

/**
 * Install audit + activity writers on the given engine. Idempotent per
 * `packageId` — calling twice with the same id replaces the previous
 * registration.
 */
export function installAuditWriters(
  engine: any,
  packageId = 'com.objectstack.audit',
  opts: AuditWriterOptions = {},
): AuditWritersHandle | undefined {
  if (!engine || typeof engine.registerHook !== 'function') return undefined;

  const getMessaging = opts.getMessaging ?? (() => undefined);
  const getI18n = opts.getI18n ?? (() => undefined);

  /**
   * Write the compliance ledger row (+ its activity mirror).
   *
   * Extracted as a NAMED callee so `pnpm check:durability-log-level` can anchor
   * on it: the gate matches a declared vocabulary of durability-critical calls,
   * and the bare `.create()` this used to be is far too generic a name to put
   * in that vocabulary. Registered in `DURABILITY_CRITICAL_CALLEES`
   * (`scripts/check-durability-degradation-log-level.mjs`) in the same PR, per
   * the AGENTS.md rule — so a future edit cannot quietly walk the level back
   * down to `warn`.
   *
   * [#21262] `progress` is how the caller learns WHICH insert was refused: the
   * writer advances it before the activity row, so after a throw it still names
   * the table whose insert threw. ⛔ Not caught here — the failure must keep
   * reaching the caller's `catch`, which is the site the gate holds at `error`.
   *
   * [#35052] Both rows are written through the platform's own system api
   * (`platformSystemApi`, objectql), never `api.sudo()`. `sudo()` keeps the
   * write's provenance — the app-automation elevation mark of an action body
   * or a system hook, a flow run's `flowRunId` — so under such a write the
   * platform's own ledger rows were judged as the automation's insert into an
   * append-only object, which plugin-security refuses: the audit trail of every
   * such write would be lost. An api the engine did not build has no context to
   * derive from and keeps its own `sudo()`.
   *
   * [#44245] Inside a unit of work the rows are HELD, and written with those of
   * the unit's other writes just before it commits (`audit-unit-rows.ts`). A
   * row lost there is reported from there, by the same reporter: this call has
   * returned by then. With no unit to hold them, they are written here.
   *
   * [#44844] Outside a transaction the two rows are sent together: neither
   * holds anything of the other, and on a remote database each wait is a round
   * trip. Both have ended when this returns or throws, and the ledger's refusal
   * is the one thrown. A refused ledger row no longer keeps the activity row
   * from being stored, so `progress.activity` says what became of it. Inside a
   * transaction the activity row still follows its ledger row: the two would
   * share one connection, where the statements queue at best (MongoDB does not
   * allow it), and a refused one ends a PostgreSQL transaction for the other.
   */
  const persistAuditTrailRow = async (
    ctx: HookContext,
    action: string,
    auditRow: Record<string, any>,
    activityRow: Record<string, any> | undefined,
    progress: AuditTrailWriteProgress,
  ): Promise<void> => {
    const api: any = ctx.api;
    const unit = auditUnitOf(engine, ctx.transaction);
    const later = unit && platformSystemApi(api);
    if (unit && later) {
      // Whose rows may share an insert: every row is written elevated, so a
      // roll-up's own system write shares the insert of the line that caused it.
      const { session, provenance } = ctx;
      const caller = JSON.stringify({ session: { ...session, isSystem: undefined }, provenance, runCaller: runCallerOf(session) });
      return unitRows.hold(unit, caller, later, { object: ctx.object, action, auditRow, activityRow });
    }
    const sys = platformSystemApi(api) ?? api.sudo();
    if (activityRow && openTransactionKind(engine, ctx.transaction) === 'none') {
      const store = async (table: AuditTrailTable, row: Record<string, any>): Promise<void> => { await sys.object(table).create(row); };
      const [ledger, activity] = await Promise.allSettled([store('sys_audit_log', auditRow), store('sys_activity', activityRow)]);
      if (ledger.status === 'rejected') {
        progress.activity = activity.status === 'rejected' ? { stored: false, err: activity.reason } : { stored: true };
        throw ledger.reason;
      }
      progress.writing = 'sys_activity';
      if (activity.status === 'rejected') throw activity.reason;
      return;
    }
    await sys.object('sys_audit_log').create(auditRow);
    if (activityRow) {
      progress.writing = 'sys_activity';
      await sys.object('sys_activity').create(activityRow);
    }
  };

  /**
   * Report a lost audit row — once per CAUSE, not once per failed write.
   *
   * AGENTS.md: "Say it once, at the first degradation, not once per failed
   * write." An audit write runs on EVERY mutation, so a per-write `error` on a
   * systemic cause (the table is unreachable from this connection) would emit
   * one line per write and train everyone to skim `error` — the exact reflex
   * that made #4420's `warn` unreadable. That much is unchanged.
   *
   * [#15166] What changed is the COUNTING UNIT. The dedupe key used to be one
   * process-wide boolean, so the first failure of ANY cause silenced every
   * later failure of every OTHER cause for the life of the process: a server
   * could keep losing rows for hours to a second, unrelated fault with one
   * `error` line at the top of the log describing the first. The rule's unit is
   * a DEGRADATION, and a second cause is a second degradation — so the key is
   * now the failure's identity, {@link auditFailureCauseKey}. A repeat of an
   * already-reported cause still degrades to `debug`, exactly as before; a NEW
   * cause gets its own `error` line, once.
   *
   * ⛔ The key is deliberately built from the error's `code`, NEVER its
   * message — see {@link auditFailureCauseKey} for why that is what keeps this
   * bounded, and why "log every failure at `error`" remains the wrong answer.
   *
   * [#21262] The counting unit is the audited OBJECT, the refused TABLE and the
   * code. The object is #15166's granularity, kept: its own pin holds two
   * objects failing the same way to two lines. The table joins because the
   * line now names it (see {@link auditFailureCauseKey}). One missing table
   * therefore prints once per audited object that writes through it, and the
   * line says exactly that rather than "reported ONCE".
   *
   * [#44844] Whether the other row was lost with it is part of the unit too: a
   * line that names one lost row does not speak for a later loss of both.
   */
  const reportedAuditFailureCauses = new Set<string>();
  const reportAuditWriteFailure = (
    object: string,
    action: string,
    err: unknown,
    refusal: { table: AuditTrailTable; activityRowLost: boolean; ledgerRowLost?: boolean },
  ): void => {
    const detail = String((err as any)?.message ?? err);
    const logger = (engine as any).logger;
    const table = refusal.table;
    try {
      const bothRowsLost = refusal.activityRowLost || refusal.ledgerRowLost === true;
      const cause = auditFailureCauseKey(object, err, table) + (bothRowsLost ? ' (both rows)' : '');
      if (reportedAuditFailureCauses.has(cause)) {
        logger?.debug?.('Audit write failed (already reported)', { object, action, table, err: detail, cause });
        return;
      }
      reportedAuditFailureCauses.add(cause);
      // The two things an `error` here owes, both in the first line it prints:
      // the CONSEQUENCE, concretely, and the FIX.
      //
      // [#15166] Both halves used to be written for ONE cause and printed for
      // every cause. The consequence sentence asserted that later writes were
      // losing rows "the same way", which a process-wide key could not support
      // — it was a false statement to the operator the moment a second cause
      // appeared. It is true again now that the key IS the cause. And the fix
      // sentence named the telemetry-datasource split unconditionally, so the
      // measured `ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED` refusal sent its
      // operator to check a datasource that was working perfectly. The remedy
      // for a MISSING TABLE is printed for that cause and, for any other,
      // replaced by the driver's own verdict.
      //
      // ⛔ Not deleted, and not weakened: `persistAuditTrailRow` writes
      // `sys_audit_log` AND its `sys_activity` mirror, so the question is asked
      // about both tables.
      //
      // [#21262] …in a fixed order: the REFUSED table first. A SQLSTATE such as
      // `42P01` with no phrase naming a relation answers "missing" for ANY table
      // name, so asking in list order would name `sys_audit_log` for a refused
      // `sys_activity` insert — the table would be inferred from a list, not
      // read from the refused write. The other table is asked second, for an
      // error whose phrase names it.
      //
      // And the missing-table remedy no longer asserts the datasource split.
      // A table is just as missing when schema sync's DDL for it was refused at
      // boot, and nothing in hand here tells the two apart (the boot's failure
      // is logged, never recorded where this writer can read it), so the line
      // names both and the order to check them in.
      const otherTable: AuditTrailTable = table === 'sys_audit_log' ? 'sys_activity' : 'sys_audit_log';
      const missingTable = isMissingTableError(err, table)
        ? table
        : isMissingTableError(err, otherTable)
          ? otherTable
          : undefined;
      const message = auditWriteFailureLine({
        object,
        summary: auditFailureCauseSummary(err, detail),
        refusedTable: table,
        activityRowLost: refusal.activityRowLost,
        ledgerRowLost: refusal.ledgerRowLost,
        missingTable,
      });
      // `error` is OPTIONAL on this sink, so `logger?.error?.(…)` printed
      // NOTHING when the host injected one without it — the durability
      // degradation this text describes would then be reported by nobody at
      // all (#9657). Reach for `error`, fall back to `warn`, never to silence.
      if (logger?.error) {
        logger.error(message, err instanceof Error ? err : new Error(detail), { object, action, table });
      } else {
        logger?.warn?.(message, { object, action, table, err: detail });
      }
    } catch {
      /* logging must never break the audited write */
    }
  };

  // [#44245] The rows of the writes inside one unit of work.
  const unitRows = createAuditUnitRows((entry, err, refusal) => reportAuditWriteFailure(entry.object, entry.action, err, refusal));

  // [#24235] The write locale, held per principal scope. Asking for it costs
  // the settings cascade (one `sys_platform_setting` and one `sys_setting`
  // read on a stock boot) and writeAudit runs on every CRUD write, so the
  // answer is held — but a summary line is stored ONCE, at write time, so a
  // held answer that outlives a language change stores the old language for
  // good. It is therefore held only until the first of:
  //
  //  1. A write to either settings store, seen by this writer's own
  //     after-hooks (`retireHeldLocales`, registered below). `SettingsService`
  //     persists through this engine, so a `localization` change made through
  //     the settings API is one; a direct row write (a seeder) is the other,
  //     and it emits no settings event at all. Those are the writes that
  //     retire the core resolver's success cache beneath this one
  //     (`resolveLocalizationContext`: the settings generation and the engine
  //     write epoch), so this memo no longer outlives the layer it sits on.
  //  2. `LOCALE_TTL_MS` — the residual bound, for what (1) cannot see: a host
  //     resolver's own storage (`AuditPluginOptions.getLocale` offers no
  //     seam), and a peer node's settings write.
  //
  // ⛔ Not the engine write epoch itself, and not a read through the core
  // resolver with no memo here. Every audited write IS an engine write, so the
  // epoch has always moved by the time this writer asks: either shape costs
  // the full settings read on every audited write (measured on a real engine:
  // two settings reads per audited write, against none for a held answer).
  const LOCALE_TTL_MS = 30_000;
  /**
   * Advanced by every settings-store write. ONE rule retires a held answer:
   * an entry stamped with an older generation is dead.
   */
  let localeGeneration = 0;
  /** [#47999] `fromHost`: the host's resolver named it, so it outranks the recipient's own language. */
  interface WriteLocale { locale: string | undefined; fromHost: boolean }
  const localeCache = new Map<string, { value: WriteLocale; expires: number; generation: number }>();
  const resolveWriteLocale = async (tenantId?: string, userId?: string): Promise<WriteLocale> => {
    if (!opts.getLocale && !opts.getHostLocale) return { locale: undefined, fromHost: false };
    const cacheKey = `${tenantId ?? ''}|${userId ?? ''}`;
    // Read BEFORE the lookup and stamped on its answer, as the core resolver
    // stamps its epoch: a settings write that lands while the lookup is in
    // flight moves the generation past the stamp, so the pre-write answer is
    // dead on arrival instead of held for the TTL.
    const generation = localeGeneration;
    const now = Date.now();
    const hit = localeCache.get(cacheKey);
    if (hit && hit.generation === generation && hit.expires > now) return hit.value;
    let value: WriteLocale = { locale: undefined, fromHost: false };
    try {
      const host = await opts.getHostLocale?.(tenantId, userId);
      value = host !== undefined
        ? { locale: host, fromHost: true }
        : { locale: await opts.getLocale?.(tenantId, userId), fromHost: false };
    } catch {
      // No language: the title is the English literal.
    }
    localeCache.set(cacheKey, { value, expires: now + LOCALE_TTL_MS, generation });
    return value;
  };
  /**
   * The two objects the settings cascade answers from (ADR-0131 D7: the global
   * rung has its own store). Coarse on purpose — any write to either retires
   * every held locale, whatever its namespace: a predicate update names no
   * namespace the hook can read without fetching the row, and settings writes
   * are rare, so the over-retirement costs one locale read per scope.
   */
  const LOCALE_SOURCE_OBJECTS: ReadonlySet<string> = new Set(['sys_setting', 'sys_platform_setting']);
  const retireHeldLocales = (ctx: HookContext): void => {
    // Defence in depth, as `writeAudit`'s early return is for its exclusions:
    // the registration is object-scoped, but a dispatcher that ignored the
    // scope would otherwise retire on every write — a memo that never hits.
    if (!LOCALE_SOURCE_OBJECTS.has(ctx.object)) return;
    localeGeneration += 1;
  };

  // [#26167] The language an activity summary is STORED in: the English
  // catalog over the authored labels. Every reader with a locale is served
  // the summary composed in theirs (`activity-summary-message.ts`).
  const storedSummaryLocale: ActivitySummaryLocale = withEnglishMessages({
    translate: () => undefined,
    locale: undefined,
    getObjectDef: (objectName) => getObjectDef(objectName),
  });

  // Translate function bound to a locale. Returns undefined on any miss
  // (no locale / no i18n / key miss) so callers keep their English fallback
  // (framework#3039).
  const translateWith =
    (locale: string | undefined) =>
    (key: string, params?: Record<string, unknown>): string | undefined => {
      if (!locale) return undefined;
      const i18n = getI18n();
      if (!i18n || typeof i18n.t !== 'function') return undefined;
      try {
        const value = i18n.t(key, locale, params);
        // A miss returns the key verbatim (II18nService contract).
        return typeof value === 'string' && value !== key ? value : undefined;
      } catch {
        return undefined;
      }
    };

  /**
   * [#47999] A comment notice's title for one recipient: the catalog key that
   * messaging renders in THEIR language at delivery, beside the literal it
   * falls back to, which is in the organization's language (English on a miss).
   * Where the host's resolver answered, the literal alone, in its language.
   *
   * It ends with the record it is about when the recipient may see the record's
   * title (`recordName`, from the recipient gate; ruling 8278629547). Without
   * one it is the notice as it stands, never an id. The key is then the whole
   * title's, with the notice as a sentence inside it.
   */
  const commentNoticeTitle = async (
    tenantId: string | null,
    uid: string,
    recordName: string | undefined,
    noticeKey: string,
    params: Record<string, string> | undefined,
    english: string,
  ): Promise<{ title: string; keyed: { keyedText?: CommentNoticeKeyedText } }> => {
    const { locale, fromHost } = await resolveWriteLocale(tenantId ?? undefined, uid);
    const tr = translateWith(locale);
    const notice = tr(noticeKey, params) ?? english;
    const ownParams = params ? { params } : {};
    const record = commentNoticeRecordName(recordName);
    if (!record) {
      return { title: notice, keyed: fromHost ? {} : { keyedText: { titleKey: noticeKey, ...ownParams } } };
    }
    const titleKey = 'messages.commentNoticeOnRecord';
    return {
      title: tr(titleKey, { notice, record }) ?? `${notice}: ${record}`,
      keyed: fromHost ? {} : {
        keyedText: { titleKey, params: { notice: { key: noticeKey, ...ownParams, fallback: notice }, record } },
      },
    };
  };

  // Remove any prior installation so we can safely re-install on hot reload.
  if (typeof engine.unregisterHooksByPackage === 'function') {
    engine.unregisterHooksByPackage(packageId);
  }

  // [#24235] The held write locale's retirement seam — see `resolveWriteLocale`.
  // One registration per object, in the string form every registration in this
  // file uses; `retireHeldLocales` re-checks the object either way.
  for (const object of LOCALE_SOURCE_OBJECTS) {
    for (const event of ['afterInsert', 'afterUpdate', 'afterDelete']) {
      engine.registerHook(event, retireHeldLocales, { object, packageId });
    }
  }

  // Whether a given object's *registered* schema declares a field — see
  // `createFieldPresenceProbe` for why the conditional stamp exists. Shared
  // with the auth-event writer so both stamp on the same answer.
  const objectHasField = createFieldPresenceProbe(engine);

  /**
   * [#24565] The object's REGISTERED definition, read on every call and never
   * held here. Every gate and every row this installer writes asks it: the
   * `enable.files` / `enable.feeds` capability gates, the ledger's credential
   * mask and `internal` omission, the activity mirror's `enable.activities`
   * switch, its milestones, titles, labels and computed-field drop.
   *
   * ⛔ No second cache over the registry. The registry is the one owner of an
   * object's current definition and already memoizes the merged body behind
   * its own invalidation points (`SchemaRegistry.resolveObject`), so a read
   * here costs two map lookups. A copy here would have to be retired at every
   * place the definition can change: the metadata door, a per-item or package
   * publish, a dev reload, a peer replica's replay, a delete, a plugin's own
   * `registerObject`. They do not all announce, and they announce on different
   * channels (`metadata:reloaded` does not fire for the door's save). The copy
   * this replaces kept each object's first answer for the life of the process,
   * so an object whose `enable.files` was switched on through the door kept
   * refusing attachments with 403 `FILES_DISABLED` until a restart, while the
   * door's own read-back showed the new value. ⛔ Nor a TTL: an expiring copy
   * is the same stale answer for a shorter time. The same rule this package
   * already keeps for the stamped columns (`declaresActivityStampColumns`) and
   * for a milestone declaration on the read side (`currentMilestoneWatched`).
   */
  const getObjectDef = (objectName: string): any => {
    try {
      return typeof (engine as any).getSchema === 'function' ? (engine as any).getSchema(objectName) : null;
    } catch {
      return null; // best-effort — no definition means each reader's own fallback
    }
  };

  /**
   * [#41776, ruling Q1 A] An agent's display label (`label`, the agent
   * schema's required display name), read from the engine's metadata registry
   * the way the catalog's agent switch reads its declaration — two map
   * lookups, no store read, no cache of our own (the reason `getObjectDef`
   * keeps none). `undefined` when the engine has no registry, the agent is not
   * declared, or its label is blank: the row then carries the agent's name
   * alone, and the timeline shows that name.
   */
  const agentLabelOf = (agentName: string): string | undefined => {
    try {
      const registry = (engine as any).registry;
      if (typeof registry?.getItem !== 'function') return undefined;
      const label = (registry.getItem('agent', agentName) as { label?: unknown } | undefined)?.label;
      return typeof label === 'string' && label.trim() ? label.trim() : undefined;
    } catch {
      return undefined; // best-effort snapshot — the agent's name still rides in `performed_by`
    }
  };

  // The full field-definition map (ADR-0052 §5b trackHistory rendering needs
  // labels/options, not just field names), from the same per-call read.
  const getFieldDefs = (objectName: string): Record<string, any> | null => {
    const fields = getObjectDef(objectName)?.fields;
    return fields && typeof fields === 'object' && !Array.isArray(fields) ? fields : null;
  };

  // [#25787] The bound the registered `sys_activity.summary` declares, read
  // from the definition like every other gate here; `undefined` = unbounded.
  const activitySummaryMaxLength = (): number | undefined => {
    const maxLength = getFieldDefs('sys_activity')?.summary?.maxLength;
    return typeof maxLength === 'number' && maxLength > 0 ? maxLength : undefined;
  };

  /**
   * [#7230, #21878] The field whose value titles a record of `objectName` in
   * an activity row — ADR-0079's `resolveDisplayField` over the registered
   * definition, or `undefined` when the row must name the record by its id.
   *
   * ONE answer for both places a title is written: the record's own label
   * (`recordLabel`) and a referenced record's title inside a summary
   * (`resolveLookupTitles`). Three answers floor to the id:
   *
   *  - nothing resolves, or the resolver lands on the primary key itself (a
   *    title-less object is designated `id`);
   *  - the title field is a credential (`collectMaskedReadFields`, the
   *    predicate `ledgerView` masks with): an explicit `nameField` is honoured
   *    even at a title-INELIGIBLE type, and a masked value is no title;
   *  - [#21197] the title field is declared `internal`, which `ledgerView`
   *    omits by the same declaration.
   */
  const titleFieldOf = (objectName: string): string | undefined => {
    const def = getObjectDef(objectName);
    const titleField = resolveDisplayField(def as any);
    if (!titleField || titleField === 'id') return undefined;
    if (collectMaskedReadFields(def).includes(titleField)) return undefined;
    if (collectInternalReadFields(def).includes(titleField)) return undefined;
    // …and a key-material column, which `ledgerView` omits by the same list.
    if (keyMaterialColumnsOf(objectName).includes(titleField)) return undefined;
    return titleField;
  };

  // [commit 1408fe385 / #10101] The object's own organization COLUMN and value, through
  // the SHARED platform-row resolver (`@objectstack/metadata-core`) — one
  // memoized instance per installation, the same instance shape the approval
  // writer and the automation-run recorder hold. See
  // `resolveRecordOrganizationField` there for the precedence and for why the
  // answer comes from the schema rather than a literal.
  const recordOrgResolver = createRecordOrganizationResolver(engine);
  const derivableActivityOrganization = async (): Promise<string | undefined> => {
    if (!opts.getDefaultOrganizationId) return undefined;
    try {
      return (await opts.getDefaultOrganizationId()) ?? undefined;
    } catch {
      return undefined;
    }
  };

  /**
   * A title column's value as the text an activity row writes, or `null` when
   * it carries none (absent, `null`, or blank once trimmed). ONE rule for both
   * readers of a title: {@link resolveLookupTitles} and the acting user's name
   * in {@link resolveActorSnapshot}.
   */
  const titleTextOf = (value: unknown): string | null => {
    if (value === null || value === undefined) return null;
    const text = String(value).trim();
    return text ? text : null;
  };

  /**
   * [#7230, #7290] Referenced record TITLES for a summary — id → title, per
   * target object — resolved from a read PLAN its caller built.
   *
   * Taking the plan as a PARAMETER rather than building it here is what keeps
   * the two summary branches one implementation: `planTrackedLookupReads` (the
   * diff, #7230) and `planMilestoneTokenReads` (a fired milestone's tokens,
   * #7290) both end here. The title-field resolution, the masking skip below
   * and the `['id', titleField]` projection are therefore shared by
   * construction — a second copy for the milestone branch would be a second
   * de-facto contract, and the mask is precisely where that must not happen.
   *
   * ## Why this is shaped as a plan + one read per target object
   *
   * `sys_activity.summary` is composed at WRITE time, so anything this function
   * does lands on the write hot path. One day before this change, #6656 / PR
   * #6977 retired `captureBefore`'s redundant pre-image read from this exact
   * path under maintainer ruling Option A+ — measured 2 → 1 reads per single-id
   * write and 3 → 0 per predicate write. A per-row (or worse, per-value) title
   * read here would hand that saving straight back, in the same file. So:
   *
   *  - **Zero reads is the default.** `planTrackedLookupReads` produces an empty
   *    plan unless a field that is BOTH `trackHistory: true` AND a reference
   *    type actually changed in this write. Every other write — the overwhelming
   *    majority, including every create and delete — pays nothing, and
   *    `#6977`'s counts are untouched. Pinned in `audit-lookup-summary.test.ts`.
   *    [#7290] `planMilestoneTokenReads` is empty on the same default: it is
   *    only ever called once a milestone has ALREADY matched, i.e. on the
   *    transition `before !== value && after === value`, and it is empty again
   *    whenever that template names no reference token. Pinned in
   *    `audit-milestone-summary.test.ts`.
   *  - **One read per distinct target object**, never per field and never per
   *    value: N tracked reference fields pointing at one object are answered by
   *    a single `id: { $in: [...] }`. Same batching shape `plugin-approvals`
   *    uses for its inbox display enrichment.
   *  - **Only the id and the title column are selected**, so resolving a title
   *    cannot drag a wide row (or a blob) through the write path.
   *
   * What it cannot batch away: `writeAudit` is dispatched PER ROW, so a
   * predicate update over N rows that changes a tracked reference field on each
   * pays N reads (one per row per distinct target object). That is inherent to
   * per-row summary composition, not to this batching — and it is bounded by
   * "the object declares a tracked reference field", which the audited-object
   * pre-image read #6977 removed was not.
   *
   * ## Masking (#6656 non-regression)
   *
   * An explicit `nameField` pointer is honoured by `resolveDisplayField` even
   * when it points at a title-INELIGIBLE type, so an object could in principle
   * designate a credential field as its title. The read is skipped in that case
   * rather than trusted to mask downstream: `collectMaskedReadFields` is the
   * same contract predicate `ledgerView` masks with, so "no credential value
   * reaches a user-facing activity summary" holds on this path by the same
   * definition, not by a second one. [#21197] An `internal` title column is
   * withheld the same way, by the declaration rather than by the engine strip
   * happening to answer `undefined`. Both skips live in {@link titleFieldOf},
   * which the record's own label asks too.
   *
   * Best-effort throughout: an unregistered object, an unreadable row or a
   * failing driver leaves the id unresolved, and `displayFieldValue` renders the
   * raw id exactly as it did before this branch existed. [#22738] So does a
   * target whose declared exposure does not serve `get`
   * ({@link servesSummaryTitleTarget}): it is not read at all.
   *
   * ## Whose read it is
   *
   * The WRITER's: an activity row names a referenced record by a title the
   * writer may read, else by its id. Every caller — the record's own label
   * ({@link planLabelLookupRead}, an object whose `nameField` is a reference)
   * and both summary branches — hands `writerApi` the hook's own `api`, the
   * scope the write itself ran in, ⛔ never an elevated one. A title is the
   * text the record header shows a reader who may read the target, so a
   * writer the security layer refuses the target (its object, or the row by
   * its row scope), or serves it without its title column, writes no title it
   * could not have read itself: a refusal throws into the catch below, a row
   * left out of the result is an id with no title, and a stripped column reads
   * as no title. Each of those ids keeps its stored value, per id, so one read
   * can title the ids the writer may read and leave the rest as ids. A system
   * write reads as the system, which is the scope it wrote in.
   *
   * One kind of target is titled for no writer, the system included: a table
   * whose name is served by the table's own read alone (`OWN_READ_NAME_OBJECTS`,
   * `@objectstack/spec/kernel`). A title written here is stored in another
   * object's activity row and read under that object's rules, not the
   * target's.
   */
  const resolveLookupTitles = async (
    writerApi: any,
    plan: Map<string, Set<string>>,
  ): Promise<Map<string, Map<string, string>> | undefined> => {
    if (plan.size === 0) return undefined;
    const out = new Map<string, Map<string, string>>();
    for (const [objectName, idSet] of plan) {
      if (!servesSummaryTitleTarget(objectName, (name) => (engine as any).getSchema?.(name), (engine as any).logger)) continue;
      // A table whose name its own read alone serves is not read for a title,
      // whoever writes: the row keeps the id.
      if (OWN_READ_NAME_OBJECTS.has(objectName)) continue;
      const titleField = titleFieldOf(objectName);
      if (!titleField) continue;
      const ids = Array.from(idSet);
      try {
        const rows: any[] = await writerApi.object(objectName).find({
          where: { id: { $in: ids } },
          fields: ['id', titleField],
          limit: ids.length,
        });
        const titles = new Map<string, string>();
        for (const row of rows ?? []) {
          const id = row?.id;
          if (id === null || id === undefined) continue;
          const text = titleTextOf(row?.[titleField]);
          if (text) titles.set(String(id), text);
        }
        if (titles.size > 0) out.set(objectName, titles);
      } catch {
        /* best-effort — an unresolvable reference renders as its raw id */
      }
    }
    return out.size > 0 ? out : undefined;
  };

  /**
   * [#22510, #22527] The acting user's snapshot for `sys_activity`'s two
   * denormalized actor columns — `actor_name` and `actor_avatar_url` — read
   * from ONE `sys_user` row.
   *
   * The object declares both columns because "activity entries are
   * denormalized snapshots" read chronologically (`sys-activity.object.ts`).
   * No writer filled them, so every record History entry read "Unknown user"
   * (#22510) and showed the generic avatar (#22527) while its `actor_id` named
   * the user. Both are written HERE, at write time; nothing resolves them on
   * read (ADR-0049: a declared column is enforced by its writer).
   *
   * - **Name:** `sys_user`'s title column by {@link titleFieldOf} — the
   *   ADR-0079 answer for that object (`nameField: 'name'`, the profile
   *   display-name column the approval timeline resolves its actors from), with
   *   the same masking and `internal` skips — and its text by
   *   {@link titleTextOf}, the rule {@link resolveLookupTitles} applies to a
   *   `user` reference in a tracked-change summary. One title resolution for a
   *   user in this file.
   * - **Avatar:** `sys_user.image` (ADR-0092 Tier 1: "avatar URL"), a
   *   `Field.url` holding the URL a renderer puts in an image `src` — the
   *   console's avatar uploader stores the upload's URL there — copied
   *   VERBATIM, never rewritten: `actor_avatar_url` is a `Field.url` too, and
   *   both renderers of the column use it as an image `src` as it stands.
   *   Selected only when `sys_user` declares the column, so a projection can
   *   never name a column the object does not have (which would cost the name
   *   as well).
   *
   * Either value that cannot be read — no row, a blank name, no image, an
   * unregistered `sys_user`, a failing read — answers `null`, never the id: an
   * id in a name column is a plausible wrong value no reader can tell from a
   * name (the class `actor-user.ts` describes), while `null` is the empty every
   * reader already handles, and `actor_id` still says who acted.
   *
   * Cost: one read for BOTH columns — the avatar widens the projection of the
   * read the name already paid for; it adds none. Memoized per user for
   * {@link ACTOR_SNAPSHOT_TTL_MS}, and the PROMISE is what is kept, so
   * concurrent rows share one read. A predicate write over N rows dispatches
   * `writeAudit` once per row; its actor costs one `sys_user` read, not N — the
   * hot path #6656 / PR #6977 took reads off. A rename or a new avatar shows on
   * rows written after the window; rows already written keep what they were
   * written with, which is what a snapshot is.
   */
  type ActorSnapshot = AuditActorSnapshot;
  const NO_ACTOR_SNAPSHOT: ActorSnapshot = { name: null, avatarUrl: null };
  /** `sys_user`'s profile-image column (ADR-0092 Tier 1: "`image` — avatar URL"). */
  const USER_AVATAR_FIELD = 'image';
  const ACTOR_SNAPSHOT_TTL_MS = 30_000;
  const actorSnapshotCache = new Map<string, KeptRead<ActorSnapshot>>();
  const readActorSnapshot = async (api: any, userId: string): Promise<ActorSnapshot> => {
    const titleField = titleFieldOf(SystemObjectName.USER);
    const avatarField = objectHasField(SystemObjectName.USER, USER_AVATAR_FIELD) ? USER_AVATAR_FIELD : undefined;
    if (!titleField && !avatarField) return NO_ACTOR_SNAPSHOT;
    const rows: any[] = await api.sudo().object(SystemObjectName.USER).find({
      where: { id: { $in: [userId] } },
      fields: ['id', ...(titleField ? [titleField] : []), ...(avatarField ? [avatarField] : [])],
      limit: 1,
    });
    const row = (rows ?? []).find((r) => r?.id !== null && r?.id !== undefined && String(r.id) === userId);
    if (!row) return NO_ACTOR_SNAPSHOT;
    const avatar = avatarField ? row[avatarField] : undefined;
    return {
      name: titleField ? titleTextOf(row[titleField]) : null,
      avatarUrl: typeof avatar === 'string' && avatar.trim() ? avatar : null,
    };
  };
  /**
   * One read of a display snapshot, kept for {@link ACTOR_SNAPSHOT_TTL_MS}.
   * [#45454] A caller inside a transaction waits for no read of another's: that
   * read may be waiting for the connection the caller holds. It takes a read
   * that has answered, else makes its own.
   */
  interface KeptRead<T> { value: Promise<T>; expires: number; answered: boolean }
  const keptRead = <T>(cache: Map<string, KeptRead<T>>, key: string, read: () => Promise<T>): Promise<T> => {
    const now = Date.now();
    const hit = cache.get(key);
    if (hit && hit.expires > now && (hit.answered || openTransactionKind(engine) === 'none')) return hit.value;
    const kept: KeptRead<T> = { value: read(), expires: now + ACTOR_SNAPSHOT_TTL_MS, answered: false };
    cache.set(key, kept);
    void kept.value.then(() => { kept.answered = true; });
    return kept.value;
  };
  const resolveActorSnapshot = (api: any, userId: string): Promise<ActorSnapshot> =>
    keptRead(actorSnapshotCache, userId, () => readActorSnapshot(api, userId).catch(() => NO_ACTOR_SNAPSHOT));

  /**
   * [#42850] The name of the OAuth application a client id was issued to
   * (`sys_oauth_application.name`, the object's title column), for
   * {@link PERFORMED_BY_CLIENT_NAME_KEY}. Memoized per client id the way
   * {@link resolveActorSnapshot} is — the PROMISE is kept for
   * {@link ACTOR_SNAPSHOT_TTL_MS}, so an MCP predicate write over N rows costs
   * one read, not N.
   *
   * `undefined` when no name can be read — `sys_oauth_application` is not
   * registered in this composition (no read is attempted), no application has
   * that client id, its name is blank, or the read fails — and the row then
   * carries the client id alone, exactly as before. Never the id in its place,
   * and never a failed write: the name is a display snapshot beside the fact.
   */
  const clientNameCache = new Map<string, KeptRead<string | undefined>>();
  const readOAuthClientName = async (api: any, clientId: string): Promise<string | undefined> => {
    if (!getObjectDef(SystemObjectName.OAUTH_APPLICATION)) return undefined;
    const rows: any[] = await api.sudo().object(SystemObjectName.OAUTH_APPLICATION).find({
      where: { client_id: clientId },
      fields: ['client_id', 'name'],
      limit: 1,
    });
    const row = (rows ?? []).find((r) => typeof r?.client_id === 'string' && r.client_id === clientId);
    return attributionMark(row?.name);
  };
  const resolveOAuthClientName = (api: any, clientId: string): Promise<string | undefined> =>
    keptRead(clientNameCache, clientId, () => readOAuthClientName(api, clientId).catch(() => undefined));

  /**
   * [#6656, Option A+] The view the ledger records for one record.
   *
   * Retiring `captureBefore` (below) makes both sides of every diff come from
   * the SAME pipeline — the raw driver row — where before they came from two:
   * `before` through the engine's read path (masked, formula-hydrated,
   * file-references resolved) and `after` from the raw write result. That
   * asymmetry, not the redundant read, was the root cause of the phantom diff
   * rows. Same-source is therefore delivered by the retirement itself; this
   * function delivers the second half — same *view* — so levelling the two
   * sides levels them UPWARD rather than down to the raw store contents.
   *
   * Two limbs for the raw-pipeline asymmetry, because only two field classes
   * still differ once both sides are raw (each measured, not assumed) — plus a
   * third, [#21197], that is about what the ledger may HOLD rather than about
   * symmetry: a field declared `internal: true` is omitted from the view (see
   * the limb's own note in the body). The limbs below are the first two:
   *
   *  1. **credential fields** (`secret`, and `password` off better-auth
   *     objects). The raw value is a `secret:` ref, or — for `password`, which
   *     ADR-0100 stores PLAINTEXT at rest — the cleartext itself. Masked here
   *     to exactly what the read path substitutes, on BOTH sides. This is the
   *     compliance face the #6656 ruling protects: single-id delete
   *     `old_value` keeps reading `••••••••`, byte-identical to before this
   *     change, and the ref/cleartext that today reaches `new_value` on every
   *     create and update stops doing so.
   *  2. **virtual fields** (`VIRTUAL_FIELD_TYPES` — `formula` only) — dropped
   *     from FULL SNAPSHOTS. `ctx.result` carries hydrated formulas (#5504) so
   *     `new_value` had them; the raw pre-image has no such column, so
   *     `old_value` structurally could not — a fresh asymmetry that the very
   *     change removing the old one would otherwise introduce. Deliberately
   *     NARROWER than the `COMPUTED_FIELD_TYPES` set `diff()` uses: see that
   *     constant's note for why `autonumber` and `summary` are stored,
   *     symmetric, and must stay in the snapshot.
   *
   * **File-reference fields need no limb, and that is a measurement rather
   * than an omission.** They are named in the ruling because today's `before`
   * carries the resolved `{id, name, size, url}` object against a raw id on
   * the `after` side. Once the pre-image is the engine's, both sides hold the
   * stored id token and agree by construction. Writing an "if it looks
   * resolved, take `.id`" limb would be a consumer-side tolerance for a
   * producer that no longer exists (PD #12) — and it could never be shown to
   * go red, because no path reaches it.
   *
   * Non-mutating on purpose: `ctx.previous` and `ctx.result` are the engine's
   * own objects — `result` is the record the caller gets back — and some
   * drivers hand out live store references. Masking in place would rewrite the
   * record, and on such a driver the store itself. (That aliasing is real: it
   * contaminated the first probe run on this card, making the two views look
   * identical.)
   *
   * @param dropComputed pass `true` for full snapshots (create `new_value`,
   *   delete `old_value`); `false` for diff output, which `diff()` has already
   *   filtered, and for the label source, where a formula `name` is the point.
   */
  const ledgerView = (
    objectName: string,
    record: any,
    { dropComputed, storedType }: { dropComputed: boolean; storedType?: string },
  ): Record<string, any> | null => {
    if (!record || typeof record !== 'object') return null;
    const out: Record<string, any> = { ...record };
    for (const field of collectMaskedReadFields(getObjectDef(objectName))) {
      // `field in out` and the null-preserving branch both mirror
      // `maskSecretFields` exactly: an unset credential stays `null` (so "no
      // secret" and "a secret is set" remain distinguishable), and a field the
      // row does not carry is never invented.
      if (!(field in out)) continue;
      out[field] = out[field] == null ? null : SECRET_MASK;
    }
    // [#21197] Third limb: a field declared `internal: true` is OMITTED, on
    // every side this view is taken for — create `new_value`, delete
    // `old_value`, both halves of an update diff, the activity row's
    // `{ old, new }` and the label source. It runs AFTER the mask, the engine's
    // own order, so a field that is both credential-typed and flagged ends up
    // omitted: the stricter disposition wins. Omitted rather than masked for
    // the engine's reason — the mask says "a value is set", which on a
    // `required` column carries nothing, and the declaration promises no value
    // at all. An update that touched ONLY such a field still records its row
    // (empty on both sides): the ledger records that a change happened, never
    // the value — the same trail a masked credential rotation keeps.
    for (const field of collectInternalReadFields(getObjectDef(objectName))) {
      delete out[field];
    }
    // [#24625] A mail log's BODY is masked like a credential field, on every
    // side this view is taken for. Identity mail (reset, verification, magic
    // link, account invitation, email-change notice) carries sign-in and reset
    // links in its body; every `sys_identity_email` row is one, and the 18.0
    // identity rows still in `sys_email` cannot be told apart from tenant mail
    // by any column, so both logs' bodies are masked on every row. The log row
    // keeps the body behind its field gate; the copy never holds it in clear.
    // [#24693] One helper, the one the at-rest rewrite of older copies applies.
    maskMailLogBodyCopy(objectName, out);
    // A column that stores encrypted key material as plain text
    // (`key-material-copy.ts` lists them and says why neither limb above
    // reaches one) is OMITTED on every side, as an `internal` field is: the
    // copy records which row changed and how, never the material. One helper,
    // the one the at-rest rewrite of older copies applies.
    omitKeyMaterialFromCopy(objectName, out);
    // [#32442] A column holding another record's field values
    // (`side-copy-columns.ts`) is OMITTED on every side, by the list the
    // at-rest rewrite of older copies applies.
    omitSideCopyFromCopy(objectName, out);
    // [#21120] A stored metadata BODY (`sys_metadata` / `sys_metadata_history`)
    // is not a top-level secret field, so the mask above never touches it. The
    // audit copy is a credential read exit exactly like `/meta`, so the body is
    // projected through the one shared redactor before it is recorded. The
    // `type` that selects the redactor is passed in from the FULL row
    // (`storedType`), because an update diff carries only the changed keys and
    // its subset may not include the `type` column. Fail CLOSED: a body the
    // redactor cannot judge is DROPPED from the recorded view rather than
    // copied raw — the ledger records a change without its credential, never
    // the credential.
    if (isStoredMetadataBodyObject(objectName) && STORED_METADATA_BODY_COLUMN in out) {
      const type = storedType ?? out[STORED_METADATA_TYPE_COLUMN];
      const outcome = redactStoredMetadataBody(type, out[STORED_METADATA_BODY_COLUMN]);
      if (outcome.ok) out[STORED_METADATA_BODY_COLUMN] = outcome.body;
      else delete out[STORED_METADATA_BODY_COLUMN];
    }
    // [#21207] …and the same row's stored CONTENT HASH is not copied at all
    // (fork three, ruling A). It is a hash over the whole stored body, withheld
    // credential material included, so a copy of it beside the projected body
    // is an offline verifier, at rest and served to every ledger reader. A copy
    // has no use for a version token, and the history table stays the lineage.
    if (isStoredMetadataBodyObject(objectName)) {
      for (const column of STORED_METADATA_HASH_COLUMNS) delete out[column];
      // …and a change note that quotes one keeps its words, not the hash.
      const note = out[STORED_METADATA_HASH_NOTE_COLUMN];
      if (typeof note === 'string') out[STORED_METADATA_HASH_NOTE_COLUMN] = withheldStoredHashTokens(note);
    }
    // The same for a decision-audit row's note: a conflict note written before
    // the protocol withheld its hashes — and the rewrite of one by
    // `os migrate audit-metadata-bodies`, whose own ledger copy would otherwise
    // carry the old note's hashes straight back into the ledger.
    if (objectName === METADATA_DECISION_AUDIT_OBJECT && typeof out.note === 'string') {
      out.note = withheldStoredHashTokens(out.note);
    }
    if (dropComputed) {
      const defs = getFieldDefs(objectName);
      for (const key of Object.keys(out)) {
        const type = defs?.[key]?.type;
        if (typeof type === 'string' && VIRTUAL_FIELD_TYPES.has(type)) delete out[key];
      }
    }
    return out;
  };

  /**
   * ⛔ RETIRED — `captureBefore` on `beforeUpdate` / `beforeDelete` (#6656,
   * ADR-0049 enforce-or-remove). Do not reintroduce it.
   *
   * It existed because `HookContext.previous` was "officially typed but not
   * always populated by the engine itself". That is no longer true on any
   * path this plugin registers for, and it was verified in code rather than
   * taken from the card (re-measured on `97b079896`; the anchors below moved
   * from the ones #5846 recorded, so they are restated, not copied):
   *
   *   single-id update  `engine.ts:7012` dispatch, bound `:7010` under the
   *                     `wantsPriorRecord` gate at `:6992`
   *   single-id delete  `:7899` dispatch, bound `:7896`/`:7897`
   *                     (`readPreImage` → `bindPreImage`) under `:7857`
   *   predicate update  `:7084` → `dispatchPerRowBeforeHooks`, bound per row `:1825`
   *   predicate delete  `:7962` → `dispatchPerRowBeforeHooks`, bound per row `:1825`
   *
   * and the after phase is bound too — `buildPerRowAfterContexts` (`:1746`)
   * binds `previous` on every per-row `afterUpdate` / `afterDelete` context,
   * which is the one `writeAudit` actually reads.
   *
   * Each demand gate is the SAME predicate as its dispatch gate
   * (`hasHooksFor(before*) || hasHooksFor(after*) || getSummaryDescriptors()`),
   * so there is no path on which an audit hook runs with `previous` unbound.
   * `writeAudit` stays registered on `afterUpdate`/`afterDelete`, so the gates
   * stay open on the after-hook term and the engine still buys the one read.
   *
   * What the retirement removes, measured with a counting driver on this
   * branch point (`driver.findOne` on the audited object, per write):
   *
   *   single-id update  2 → 1      single-id delete  2 → 1
   *   predicate update  3 → 0      predicate delete  3 → 0   (3 matched rows)
   *
   * The predicate column is the larger half and it was pure waste: #5574 binds
   * `input.id` on every per-row *before* context, which defeated the
   * `if (!id) return` bulk guard this handler opened with, so it read every
   * row — and every result was discarded, because `__previous` landed on the
   * per-row *before* context while the per-row *after* contexts never saw it.
   *
   * Retired rather than left as a no-op registration: a hook whose only
   * remaining effect is holding a demand gate open is exactly what
   * `sys_fetch_previous_delete` had become when #5929 removed it from
   * objectql's own plugin — reproducing that shape here, one package over,
   * would re-create the defect the engine lane just closed.
   */

  /**
   * afterInsert / afterUpdate / afterDelete: write audit_log + activity rows.
   * Errors are swallowed (logged) so user-facing CRUD is never broken by
   * audit failures.
   */
  const writeAudit = async (ctx: HookContext) => {
    if (SKIP_OBJECTS.has(ctx.object)) return;
    const action = actionFor(ctx.event);
    if (!action) return;

    const api: any = (ctx as any).api;
    if (!api?.sudo) return;

    // [#44439] An entry records the stored values, whatever an app's hook puts
    // into the answer: both sides are the engine's own, as they were before any
    // hook of this write ran, never `ctx.result` / `ctx.previous`, which a hook
    // may assign or edit in place.
    //
    // [#6656] Both sides, RAW — the engine's write result and the engine's
    // bound pre-image, now one pipeline. These two are what CHANGE DETECTION
    // reads (`diff`, `matchMilestone`); what the ledger RECORDS is their
    // `ledgerView`. Keeping those roles apart is what lets a credential
    // rotation still produce a row — the values compare unequal while both
    // render as the mask — instead of masking first and thereby deleting the
    // audit trail of every secret change along with the phantom ones.
    //
    // ⛔ Read `previous` unconditionally. It is a contract value; do NOT gate
    // it on `ctx.input.options.multi` or otherwise re-derive the engine's
    // dispatch ladder here (`asScalarId` is unexported for exactly this
    // reason — #4434 / #4550, restated in the #6656 ruling).
    const stored = storedHookRow(ctx);
    // [ADR-0057 §3.3] The platform's own clean-up of a record whose declared
    // time is over writes neither row, whoever declared the object: recorded,
    // the clean-up would refill the tables it drains. Every other delete is
    // recorded, a system one and what the clean-up cascades to included.
    if (stored.expired) return;
    const after: any = stored.result;
    const before: any = stored.previous ?? null;

    // [#21120] The metadata TYPE off the full row, read once from whichever
    // side the action carries (create/update: `after`; delete: `before`). An
    // update `diff` keeps only the changed keys, so its subset may not include
    // the `type` column that selects the body's redactor — `ledgerView` is
    // handed this so it can still project the `metadata` body. Non-stored
    // objects ignore it.
    const storedBodyType: string | undefined = isStoredMetadataBodyObject(ctx.object)
      ? ((typeof after === 'object' && typeof after?.[STORED_METADATA_TYPE_COLUMN] === 'string'
          ? after[STORED_METADATA_TYPE_COLUMN]
          : typeof before === 'object' && typeof before?.[STORED_METADATA_TYPE_COLUMN] === 'string'
            ? before[STORED_METADATA_TYPE_COLUMN]
            : undefined) as string | undefined)
      : undefined;

    // Resolve record id from the pre-image (update/delete), the stored row
    // (create) or the input.
    let recordId: string | undefined =
      (typeof before === 'object' && before?.id) ||
      (typeof after === 'object' && after?.id) ||
      ((ctx.input as any)?.id);
    if (recordId !== undefined) recordId = String(recordId);

    const sess: any = (ctx as any).session ?? {};
    // [#4586] Two channels can name a human, and they mean different things:
    //
    //   session.userId              — the subject the write was AUTHORIZED as.
    //   provenance.attributedUserId — the human CREDITED for a write the
    //                                 system authorized on their behalf.
    //
    // The second exists because better-auth owns every identity-table write
    // and runs them `isSystem` on purpose (the route already authorized under
    // its own ACL), which left every `sys_member` grade change recorded as
    // "system". Reading it here is what makes the history row name the admin
    // who clicked *make admin*. The session subject still WINS when present —
    // attribution never overrides who actually acted — and neither channel
    // widens what the write may touch (no security middleware reads
    // provenance).
    const attributedUserId: string | undefined =
      typeof (ctx as any).provenance?.attributedUserId === 'string' &&
      (ctx as any).provenance.attributedUserId
        ? (ctx as any).provenance.attributedUserId
        : undefined;
    const userId: string | undefined = sess.userId ?? attributedUserId;
    // [#22961, ruling record 6212163130] A user's own write to their own
    // per-user UI-state row writes neither the ledger row nor the activity row
    // (PER_USER_UI_STATE_OWNER_FIELD states the rule). Judged on `userId`, the
    // value the ledger's `user_id` and the activity row's `actor_id` would
    // carry, and before any read this writer pays for. A write the test does
    // not admit goes on to write both rows.
    if (isOwnUiStateWrite(ctx.object, userId, before, after)) return;
    // [#17022, ADR-0090 D10 rule 4] The AGENT that performed this write, when
    // an MCP OAuth client acted for the human above. A THIRD channel, and the
    // reason it is a separate one: `session.userId` is the delegator — the
    // write authorizes as them and the record stays theirs (ADR-0073 D3) — so
    // before this the delegated row was byte-identical to a row that human
    // wrote in the Console, and 「这是 AI 代替人类执行」 was not recoverable
    // from the ledger at all. Stamped from `provenance`, never from `session`,
    // because no caller-gating hook may read the client as the caller.
    //
    // [#33694, owner ruling on objectstack-ai/cloud#3826 「3826 照建议（征询版）」]
    // The SAME channel from its second producer: the server-constructed
    // in-product AI path, which writes AS the signed-in person in `userId` and
    // names the agent it ran, the conversation it ran in and, when the person
    // confirmed the call, the confirmation. `auditPerformerMetadata` holds the
    // one rule (which performer the row records, and when the conversation and
    // confirmation ride beside it) that the action-invocation, data-export and
    // dataset-query rows apply too.
    const provenance = (ctx as any).provenance;
    const performer: AuditPerformerMetadata | undefined = auditPerformerMetadata(
      {
        clientId: provenance?.performedByClientId,
        agentId: provenance?.performedByAgentId,
        conversationId: provenance?.performedByConversationId,
        confirmationId: provenance?.performedByConfirmationId,
        runId: provenance?.performedByRunId,
      },
      userId,
    );
    // The ADMINISTRATOR who made this write from an impersonation session. A
    // FOURTH channel, for the same reason as the agent's: `session.userId` is
    // the impersonated user — the session is theirs, the write authorizes as
    // them and the record stays theirs — so without this the row was
    // byte-identical to one that user wrote themselves. Stamped from
    // `provenance`, never from `session`, because no caller-gating hook may
    // read the administrator as the caller.
    const impersonatedBy: string | undefined = impersonatorOf((ctx as any).provenance);
    // Principal label for attribution. Prefer the real user id; otherwise fall
    // back to a service/automation principal the host put on the context
    // (`ExecutionContext.actor`, e.g. `svc:<name>`). This is what makes a
    // non-user-authenticated write attributable instead of a null actor — the
    // os-790m7q env-delete class (ADR-0014 D2). `user_id` stays user-only (it's
    // a strict sys_user lookup); the service principal lands on `actor`.
    const actorLabel: string | null =
      userId ?? (typeof sess.actor === 'string' && sess.actor.trim() ? sess.actor.trim() : null);
    // [#30960] The SCIM connection an identity provider's provisioning write
    // was performed by: read off the label `actor` carries
    // (`svc:scim:CONNECTION_ID`, see `scim-connection-attribution.ts`), so the
    // association field and the column can never disagree.
    const scimConnectionId: string | undefined = scimConnectionOf(actorLabel);
    // [commit 1408fe385, honouring #8287's ruling] The audited RECORD'S OWN organization
    // wins; the acting session's active organization is the fallback. ⛔ Do not
    // flip this back to `sess.organizationId ?? recordOrgId`.
    //
    // An audit row describes a change to a RECORD, and it is read through
    // `sys_audit_log`'s own organization row scope (`tenant_id`, ADR-0131 D7).
    // Stamped with the ACTOR's active organization, a row about an org-A record
    // written by someone whose active org is B lands in B's scope: the tenant
    // admin of A — the one party the
    // row concerns and the only one who can act on it — cannot see it, while B,
    // which has no claim to the record, can. That is the same
    // invisible-audit-row defect the fallback below was added for, one layer
    // down, and it is why the maintainer's ruling on #8287 says the stamp comes
    // from the row's own organization.
    //
    // The fallback's ORIGINAL rationale is unchanged and still load-bearing —
    // flipping the order strengthens it rather than competing with it. Audit
    // rows about an organization's record must never be written with a NULL
    // `tenant_id`, or the ledger's row policy hides them from that
    // organization's readers and the audit log UI reads empty while writes
    // succeed. The session tenant still
    // answers whenever the record has no organization of its own:
    //   1. objects with no organization column at all (single-tenant stacks,
    //      and ADR-0066 platform-global objects — see
    //      `resolveRecordOrganizationField`, which returns null for both);
    //   2. a row whose organization column is NULL/empty;
    // and the record's own organization answers on the two cases the fallback
    // was written for — background jobs / sudo paths with no active
    // organization, and better-auth's `activeOrganizationId` cache miss right
    // after sign-in — exactly as it did before, since those sessions carry no
    // organization either way.
    //
    // What this does NOT change: the overwhelming majority of writes, where the
    // actor's active organization IS the record's. Under the `isolated` posture
    // the Layer 0 wall (`organization_id = activeOrganizationId`) makes a
    // cross-org write of a walled object impossible in the first place, so the
    // two agree by construction. The flip bites under `group` (a member of A
    // and B, active in B, writing an A record — the union wall permits it) and
    // `shared`, and on system/sudo paths that write another org's row while
    // carrying a session.
    const recordOrgId: string | undefined =
      recordOrgResolver.organizationOf(ctx.object, after, before) ?? undefined;
    //
    // [#9516] The fallback arm reads `organizationId` — the ONLY name the
    // engine emits. `ObjectQL.buildSession` builds the hook session as a fixed
    // key-set literal with no spread, and the `session.tenantId` alias (#3280)
    // was removed repo-wide in the v16 major (#3290). This arm spelled the
    // removed name, so it resolved to `undefined` and the guard above could
    // never fire: every case it names — no organization column, NULL column —
    // stamped `organization_id: null` and went permanently invisible behind the
    // RLS predicate, silently, because `sys_audit_log`'s fields are all
    // `readonly: true` (so `validateRecord` skips them) and this whole path is
    // wrapped in swallow-and-report.
    //
    // It survived a careful review of exactly these lines because commit 1408fe385
    // reordered the two arms without evaluating either one: reordering two
    // expressions does not tell you whether they resolve. The pins in
    // `audit-writers.test.ts` (#9516 block) are what check this comment against
    // the mechanism it describes — keep them if you touch this line.
    const tenantId: string | undefined = recordOrgId ?? sess.organizationId;

    let oldValue: Record<string, any> | null = null;
    let newValue: Record<string, any> | null = null;
    // The sign-in stamp (`sign-in-stamp.ts`): judged on the diff below, and
    // marked in `metadata.event` so the ledger's default view can leave it out.
    let signInStamp = false;
    if (action === 'create') {
      newValue = ledgerView(ctx.object, after, { dropComputed: true, storedType: storedBodyType });
    } else if (action === 'update') {
      // Detect on the raw values, record the masked ones — see the note on
      // `before`/`after` above. `diff` has already dropped computed fields, so
      // its output needs no second pass for them.
      const d = diff(before || {}, after || {}, ctx.object, getFieldDefs(ctx.object));
      // If nothing meaningfully changed, skip the audit row to avoid noise.
      if (Object.keys(d.next).length === 0) return;
      signInStamp = isSignInStamp(ctx.object, Object.keys(d.next));
      oldValue = ledgerView(ctx.object, d.old, { dropComputed: false, storedType: storedBodyType });
      newValue = ledgerView(ctx.object, d.next, { dropComputed: false, storedType: storedBodyType });
    } else if (action === 'delete') {
      oldValue = ledgerView(ctx.object, before, { dropComputed: true, storedType: storedBodyType });
    }

    const auditRow: Record<string, any> = {
      action,
      user_id: userId ?? null,
      object_name: ctx.object,
      record_id: recordId ?? null,
      old_value: oldValue ? safeStringify(oldValue) : null,
      new_value: newValue ? safeStringify(newValue) : null,
      // [ADR-0131 D7] The organization this row is ABOUT — the ledger's plain
      // attribution field and its ONLY organization column (`systemFields:
      // { tenant: false }`, so no `organization_id` is injected). The
      // `sys_audit_log_org` row policy scopes organization readers on it, so
      // an unstamped row is served under a wall to platform admins only.
      tenant_id: tenantId ?? null,
    };
    // First-class principal label (ADR-0014 D2). Conditionally stamped: older
    // audit tables predate the column.
    if (objectHasField('sys_audit_log', 'actor')) {
      auditRow.actor = actorLabel;
    }
    // [#17022] ADR-0090 D10 rule 4's dual attribution, recorded ADDITIVELY.
    //
    // Present ONLY on a delegated write, so the two shapes are distinguishable
    // by ABSENCE rather than by guesswork: no key ⇒ the principal in `user_id`
    // performed the write itself.
    //
    // ⛔ Deliberately NOT `actor`. ADR-0118 D1/D5 keeps that column
    // two-valued — a `sys_user` id, or `null` for the system — and rules that
    // "which non-user acted" is answered by an ADDED attribution field, never
    // by a second actor vocabulary (「不在 actor 上重复表达——那是双源」). Nor
    // `user_id`, which stays the human so the row keeps joining to `sys_user`
    // and historical rows keep reading the same way.
    //
    // `on_behalf_of` is written from the same `userId` that lands in the
    // `user_id` column rather than from a second carrier: rule 4 asks for both
    // sides on the row, and one source for one fact is what keeps them from
    // ever disagreeing.
    //
    // `impersonated_by` follows the same rule: present ONLY on a write made
    // from an impersonation session, beside a `user_id` that stays the
    // impersonated user. No key ⇒ that user acted themselves.
    //
    // `scim_connection_id` follows the same rule: present ONLY on a write a
    // SCIM connection performed, beside the `svc:scim:CONNECTION_ID` actor it
    // is read from and a `user_id` that stays null. No key ⇒ no SCIM
    // connection acted.
    //
    // `conversation_id` / `confirmation_id` (#33694) and `agent_run_id` (#40904)
    // ride ONLY beside a `performed_by` naming the in-product agent: the
    // conversation it performed the write in, the pending item the person's
    // approval decided for it, and the agent run it wrote in. Each is present only when the producer stamped it — no
    // confirmation key ⇒ the write needed none.
    //
    // `performed_by_client_name` (#42850) rides ONLY beside a `performed_by`
    // naming an OAuth client whose application the writer could read: that
    // application's name, so the ledger row's page names it without a lookup.
    // One memoized read per client id serves this row and the timeline row
    // below; a name that cannot be read writes nothing.
    const performedByClientId = attributionMark(provenance?.performedByClientId);
    const performerClientName: string | undefined =
      performer && performedByClientId && performer.performed_by === performedByClientId
        ? await resolveOAuthClientName(api, performedByClientId)
        : undefined;
    // [ruling record 8033782226] A link the engine emptied because the record it
    // pointed at was deleted. The person needed no right on this record, so the
    // row says that a delete did it, not an edit. ⛔ Only that: `old_value`
    // holds the deleted record's id behind the reader's own answer for the
    // field, and `metadata` has no such answer, so nothing of it is named here.
    const referenceCleared = action === 'update' && ctx.referentialFieldClear === true;
    if (performer || impersonatedBy || signInStamp || scimConnectionId || referenceCleared) {
      auditRow.metadata = safeStringify({
        // A sign-in stamp names its event the way a `config_change` row does
        // (`metadata.event`), and so does a link a delete emptied; every other
        // CRUD row still carries no event.
        ...(signInStamp ? { event: SIGN_IN_STAMP_EVENT } : {}),
        ...(referenceCleared ? { event: 'record.reference_cleared' } : {}),
        // The name directly after the id it names: the entry's page draws this
        // JSON as it is stored, and a key keeps the place it is first given.
        ...(performer && performerClientName
          ? { performed_by: performer.performed_by, [PERFORMED_BY_CLIENT_NAME_KEY]: performerClientName }
          : {}),
        ...(performer ?? {}),
        ...(impersonatedBy ? { [IMPERSONATED_BY_KEY]: impersonatedBy } : {}),
        ...(scimConnectionId ? { [SCIM_CONNECTION_ID_KEY]: scimConnectionId } : {}),
      });
    }

    // The activity row's change is the ledger's without the columns the
    // platform maintains (`omitPlatformMaintainedColumns`, the one list): the
    // feeds draw this row, and a `__search` companion stamped by the write is
    // no change a person made. Every summary below is composed from these two,
    // so the change, its code, its sentence and the stamped `changed_fields`
    // agree. The ledger row above keeps the column. An update keeps the company
    // it moved the record to; what a new record starts with is no change.
    const activityOld = omitPlatformMaintainedColumns(oldValue, getFieldDefs(ctx.object), action === 'update');
    const activityNew = omitPlatformMaintainedColumns(newValue, getFieldDefs(ctx.object), action === 'update');

    // [#6656] Masked, but computed fields KEPT: `recordLabel` reads the
    // object's title field, and an object titled by a text formula would
    // otherwise degrade to the bare id (#5504 names that exact symptom). The
    // mask still applies, so no credential value can reach a user-facing
    // activity summary through the label.
    // [#21878] The title field is ADR-0079's answer for the object — the field
    // every renderer titles this record by — not a guess from a key list.
    // A title field that is a reference is followed to the target record's own
    // title, read as the WRITER (see `resolveLookupTitles`): one `$in` read of
    // the target per write, and none at all for any other title field, nor for
    // an object whose writes mirror no activity row (the label lives only there).
    const labelView =
      ledgerView(ctx.object, after, { dropComputed: false, storedType: storedBodyType }) ??
      ledgerView(ctx.object, before, { dropComputed: false, storedType: storedBodyType });
    const labelTitleField = titleFieldOf(ctx.object);
    const labelTitles = await resolveLookupTitles(
      api,
      getObjectDef(ctx.object)?.enable?.activities === false
        ? new Map()
        : planLabelLookupRead(getFieldDefs(ctx.object), labelTitleField, labelView),
    );
    const { text: label, field: labelField } = recordLabel(
      labelView,
      labelTitleField,
      recordId ?? '',
      labelTitles?.values().next().value,
    );
    // [#21081] Which parent fields each text column carries a value of — the
    // declaration the read side redacts by (`activity-field-redaction.ts`). The
    // label, and every summary that interpolates it, carry the label field.
    const labelSources: string[] = labelField ? [labelField] : [];
    let summarySources: string[] = labelSources;
    // [#22771] The row's domain kind (ADR-0052 §5: `metadata.kind`, never a new
    // `type`), with the parent fields it was derived from. Set only when a
    // milestone fires; every other row carries no kind.
    let kind: { value: string; sources: string[] } | undefined;
    // Summaries are user-facing (the record Discussion feed and Setup
    // dashboards render them), so name the object by its display label
    // ("Semantic Zoo"), not its API name ("showcase_semantic_zoo").
    // [#26167] Each branch records its summary as a CODE (`summaryMessage`),
    // and the read side composes it in the READER's language
    // (`activity-summary-message.ts`). The stored `summary` is the English
    // sentence, the fallback text for every reader that composition does not
    // reach, so no write asks for a locale. A fired milestone's stored text is
    // its author-written template rendered as written; [#37524] its code names
    // the milestone, so a reader's language may translate the template.
    const writeLocale = storedSummaryLocale;
    let summary: string;
    let summaryMessage: ActivitySummaryMessage | undefined;
    let activityType: string = activityTypeFor(action);
    if (action === 'create' || action === 'delete') {
      summaryMessage = { key: action === 'create' ? 'activityCreated' : 'activityDeleted', object: ctx.object, label };
      summary = composeStoredSummary(summaryMessage, writeLocale, recordId);
    } else {
      // ADR-0052 §5b — declarative activity, precedence: a configured semantic
      // milestone (§5b.2) wins; else a tracked field-change diff ("Stage:
      // Proposal → Closed Won", §5b.1); else the generic fallback, naming the
      // changed fields but not their values (#25787).
      // [#6656] Masked views, not the raw pair. The milestone branch
      // interpolates `{field}` from the after-row straight into a summary the
      // record feed and Setup dashboards render verbatim, so it must never see
      // a raw credential value. Computed fields are kept (a milestone may key on a
      // formula); detection is unaffected for every other class, since the
      // mask touches credential fields only — and a milestone whose declared
      // `value` is a secret's plaintext would be a leak in the metadata
      // itself, not a case worth preserving.
      const summaryFields = getFieldDefs(ctx.object);
      const beforeView = ledgerView(ctx.object, before, { dropComputed: false, storedType: storedBodyType });
      const afterView = ledgerView(ctx.object, after, { dropComputed: false, storedType: storedBodyType });
      const milestone = matchMilestone(getObjectDef(ctx.object), beforeView, afterView);
      if (milestone) {
        // [#7290] The read is keyed on the tokens of the template that ACTUALLY
        // FIRED, and is reached only on the transition itself — rare by
        // construction, since a milestone fires on `before !== value && after
        // === value` and never again while the record sits at that value. An
        // update of a milestone-declaring object that fires NOTHING pays zero,
        // which is what keeps #6656 / PR #6977's retirement in place on this
        // branch too; a plan built before the match would have paid on every
        // such update, which is the shape that ruling was obtained to remove.
        //
        // The plan reads the same MASKED after-view the interpolation renders
        // from, so a credential field can no more become a read key here than
        // it can reach the summary text. The titles are read as the WRITER
        // (see `resolveLookupTitles`): a token names a title the writer may
        // read, else the stored id.
        const lookupTitles = await resolveLookupTitles(
          api,
          planMilestoneTokenReads(milestone.template, summaryFields, afterView),
        );
        const rendered = renderMilestoneSummary(milestone.template, summaryFields, afterView, lookupTitles);
        summary = rendered.text;
        summarySources = rendered.fields;
        // [#37524] The row's code: which milestone fired and its token values.
        // The stored `summary` stays the authored sentence; a reader whose
        // language translates this milestone reads it composed in that language.
        summaryMessage = {
          key: 'activityMilestone',
          object: ctx.object,
          field: milestone.field,
          value: milestone.value,
          tokens: rendered.tokens,
          // [#37635] Every token the fired template held, so a reader can tell
          // an empty one from one the template gains later.
          names: milestoneTokenNames(milestone.template),
        };
        if (milestone.type) activityType = milestone.type;
        // [#22771] `type` stays what the declaration names; the row says it is
        // a milestone in `metadata.kind`, so a "Case resolved" milestone of
        // `type: 'completed'` is not read as a finished task.
        kind = { value: ACTIVITY_MILESTONE_KIND, sources: milestone.watched };
      } else {
        // [#7230] The read plan is built from the SAME masked views the summary
        // renders, and only reached once a milestone has declined — a write
        // that changes no tracked reference field issues no read at all. The
        // titles are read as the WRITER (see `resolveLookupTitles`): each side
        // of a change names a title the writer may read, else the stored id.
        // [#36290] Values render unless the object or the field turns them off.
        const showsValues = changeValuesShownFor(getObjectDef(ctx.object));
        const lookupTitles = await resolveLookupTitles(
          api,
          planTrackedLookupReads(summaryFields, activityOld, activityNew, showsValues),
        );
        const tracked = renderTrackedChangeSummary(
          ctx.object,
          summaryFields,
          activityOld,
          activityNew,
          writeLocale,
          showsValues,
          lookupTitles,
          activitySummaryMaxLength(),
        );
        if (tracked) {
          summary = tracked.text;
          summaryMessage = tracked.message;
          summarySources = tracked.fields;
        } else {
          // [#25787] No tracked field changed: name the fields that did.
          const named = renderChangedFieldsSummary(
            ctx.object,
            summaryFields,
            activityNew,
            writeLocale,
            label,
            recordId,
            activitySummaryMaxLength(),
          );
          if (named) {
            summary = named.text;
            summaryMessage = named.message;
            summarySources = [...new Set([...labelSources, ...named.fields])];
          } else {
            summaryMessage = { key: 'activityUpdated', object: ctx.object, label };
            summary = composeStoredSummary(summaryMessage, writeLocale, recordId);
          }
        }
      }
    }
    const textSources: ActivityTextSources = {
      summary: summarySources,
      record_label: labelSources,
      ...(kind ? { kind: kind.sources } : {}),
    };

    // `enable.activities` is an opt-OUT capability (#2707): absent block/flag
    // = mirror on (spec default `true`), explicit `false` = this object's CRUD
    // is not mirrored into the sys_activity timeline. This is the per-object
    // lever for activity-row growth (ADR-0057). The compliance audit row is
    // NOT gated by it. ([#22961] A user's own write to their own per-user
    // UI-state row never reaches this line: it returned above, with no row.)
    const mirrorsActivity = getObjectDef(ctx.object)?.enable?.activities !== false;
    // [#22510, #22527] The name and avatar of the user `actor_id` names — the
    // SAME `userId`, so the columns cannot disagree about who acted — from one
    // memoized `sys_user` read. Read only when an activity row will be
    // written. No user ⇒ no name and no avatar: ADR-0118 D1 keeps the system
    // actor `null`, and rendering it as "System" (with its icon) is the UI's
    // rule, not data this writer persists.
    const actor: ActorSnapshot =
      mirrorsActivity && userId ? await resolveActorSnapshot(api, userId) : NO_ACTOR_SNAPSHOT;
    // The impersonating administrator's name, off the same memoized read, so
    // the timeline can say 「X 代 Y 操作」 without a lookup per row. The id is
    // the fact; the name is a snapshot beside it, like `actor_name`.
    const impersonator: ActorSnapshot =
      mirrorsActivity && impersonatedBy ? await resolveActorSnapshot(api, impersonatedBy) : NO_ACTOR_SNAPSHOT;
    // [#41776, ruling Q1 A] The performing agent's label, so the timeline can
    // say "AI employee X (as Y)" without a lookup per row. Only when the
    // in-product agent is the recorded performer (an OAuth client keeps
    // `performed_by` without a label), and only when a row will be written.
    const performerAgentLabel: string | undefined =
      mirrorsActivity && performer && !attributionMark(provenance?.performedByClientId)
        && performer.performed_by === attributionMark(provenance?.performedByAgentId)
        ? agentLabelOf(performer.performed_by)
        : undefined;

    const activityMetadata = {
      old: activityOld,
      new: activityNew,
      // The performer the ledger row records, in the ledger's own keys and by
      // the same rule (`auditPerformerMetadata`, computed once above): when an
      // agent wrote for the person in `actor_id` — a test-panel run as the
      // signed-in person, or a background run as an AI service account
      // (ADR-0164 D6, ADR-0165 D5) — the timeline row names the agent in
      // `performed_by` and the run in `agent_run_id`, so the feed can say which
      // agent and which run instead of crediting the write to the person alone.
      // A write with no performer carries none of these keys.
      ...(performer ?? {}),
      ...(performerAgentLabel ? { [PERFORMED_BY_NAME_KEY]: performerAgentLabel } : {}),
      // [#42850] The application's name, read once above for the ledger row, so
      // the timeline can say "APP (as Y)" for an assistant connected over OAuth.
      ...(performerClientName ? { [PERFORMED_BY_CLIENT_NAME_KEY]: performerClientName } : {}),
      ...(impersonatedBy
        ? {
            [IMPERSONATED_BY_KEY]: impersonatedBy,
            ...(impersonator.name ? { [IMPERSONATED_BY_NAME_KEY]: impersonator.name } : {}),
          }
        : {}),
      ...(kind ? { [ACTIVITY_KIND_KEY]: kind.value } : {}),
      [ACTIVITY_TEXT_SOURCES_KEY]: textSources,
      ...(summaryMessage ? { [ACTIVITY_SUMMARY_MESSAGE_KEY]: summaryMessage } : {}),
    };
    const activityRow: Record<string, any> = {
      type: activityType,
      // Explicit ISO timestamp — `defaultValue: 'NOW()'` on the column
      // isn't resolved by every driver and would otherwise leak the
      // literal string "NOW()" into the row.
      timestamp: new Date().toISOString(),
      summary,
      actor_id: userId ?? null,
      // [#22510, #22527] Each present only when it resolved: an unresolved
      // actor, or one with no image, leaves the column exactly as every row
      // before these changes left it.
      ...(actor.name ? { actor_name: actor.name } : {}),
      ...(actor.avatarUrl ? { actor_avatar_url: actor.avatarUrl } : {}),
      object_name: ctx.object,
      record_id: recordId ?? null,
      record_label: label,
      // [#21081] The change, plus the declaration of where the text columns
      // came from. The read side strips the declaration before serving.
      // [#22771] A fired milestone's kind rides beside them, judged on read
      // against the fields the declaration names for it.
      metadata: safeStringify(activityMetadata),
      // [ADR-0139 E6] The two writer-stamped columns the withheld-row rule is
      // a predicate over, from the metadata this row records (the
      // before-insert hook re-derives them by the same planner).
      ...(declaresActivityStampColumns(engine as any)
        ? (planActivityStamp(activityMetadata) ?? { changed_fields: null, milestone_key: null })
        : {}),
    };
    // Same rationale as auditRow: stamp the tenant column so RLS matches the
    // recipient's organization on read — but only when the (auto-injected)
    // column actually exists, so single-tenant activity writes don't fail.
    //
    // [ADR-0131 D9] A record with no organization of its own (a `sys_user`, a
    // platform setting), written with no session organization (a sign-up),
    // takes the derivable one: the Default Organization under `single`. Only
    // the activity row: the ledger's `tenant_id` above is an attribution of
    // what the row is ABOUT (D7) and stays the record's.
    //
    // [ADR-0131 D9; ruling 6257510973 item 3, Q3 A] When none is derivable (a
    // wall, with neither the record nor the session naming one), NO activity
    // row is written — never a NULL one. The ledger row still is:
    // `sys_audit_log` is the deployment-level record of the change (D7).
    let activityOrganizationKnown = true;
    if (objectHasField('sys_activity', 'organization_id')) {
      const organizationId = tenantId ?? (await derivableActivityOrganization());
      activityOrganizationKnown = organizationId != null;
      if (activityOrganizationKnown) activityRow.organization_id = organizationId;
    }

    const activityRowToWrite = mirrorsActivity && activityOrganizationKnown ? activityRow : undefined;
    // [#21262] The writer keeps this at the row it is writing, so after a throw
    // it names the refused table.
    const progress: AuditTrailWriteProgress = { writing: 'sys_audit_log' };

    try {
      // Assignment notifications are NOT emitted here (framework#3403). Deciding
      // that an owner/assignee change warrants a bell is a business policy, not a
      // platform default — the kernel version guessed "who is the assignee" from
      // field names (`owner_id` et al.), which misfired on system records like
      // `sys_file` (framework#3402). Applications now opt in per object with an
      // automation flow (`record-after-update` + a `notify` node); see the
      // `showcase_task_assigned_notify` flow for a ready-made example.
      //
      // (Comment @mention notifications remain a platform behavior — they are
      //  handled by the dedicated sys_comment hook below, which judges each
      //  mentioned reader; this writer records the comment write itself.)
      await persistAuditTrailRow(ctx, action, auditRow, activityRowToWrite, progress);
    } catch (err) {
      // #5226 — DURABILITY degradation, not a functional one, so it is reported
      // at `error` (AGENTS.md "Degradation log levels"): the audited write
      // itself returned 200 and its row is on disk, so the system looks
      // completely normal from the outside, while the compliance ledger entry
      // that claims to record it never landed. Nothing retries it, and the gap
      // surfaces — if ever — to an auditor who cannot connect it to this line.
      reportAuditWriteFailure(ctx.object, action, err, {
        table: progress.writing,
        // A refused ledger row means the activity row due after it was never
        // attempted, unless the two were sent together; a refused activity row
        // means the ledger row landed.
        activityRowLost: progress.writing === 'sys_audit_log' && activityRowToWrite !== undefined && !progress.activity,
      });
      if (progress.activity?.stored === false) {
        reportAuditWriteFailure(ctx.object, action, progress.activity.err, {
          table: 'sys_activity',
          activityRowLost: false,
          ledgerRowLost: true,
        });
      }
    }
  };

  // [#5860] Same subtraction as the before-phase pair above. `afterUpdate` and
  // `afterDelete` are the two the bulk gates (#5038) read, and `afterUpdate` is
  // the one #5284's single-id gate reads.
  engine.registerHook('afterInsert', writeAudit, { excludeObjects: AUDIT_EXCLUDED_OBJECTS, packageId });
  // [ADR-0139 E6, Q2 = b] Every `sys_activity` insert, whoever writes it, is
  // stamped by the one planner — the mirror's own rows included.
  installActivityStampHook(engine as any, packageId);
  // Every `sys_audit_log` insert, whoever writes it, fits the column that stores
  // it (`audit-entry-bound.ts`): an audited write leaves its row whatever its size.
  installAuditEntryBound(engine as any, packageId);
  // [#44245] What the engine owes the rows a unit of work holds.
  installAuditUnitHooks(engine, packageId, unitRows);
  // [#46908] An update that stores roll-ups alone writes no entry (`COMPUTED_FIELD_TYPES`).
  engine.registerHook('afterUpdate', writeAudit, { excludeObjects: AUDIT_EXCLUDED_OBJECTS, packageId, settledRollUps: true });
  engine.registerHook('afterDelete', writeAudit, { excludeObjects: AUDIT_EXCLUDED_OBJECTS, packageId });

  /**
   * `enable.feeds` server-side enforcement (#2707). Comments are created
   * through the generic data path (`dataSource.create('sys_comment', …)`),
   * so the engine hook seam is the one gate every caller crosses — REST,
   * SDK, and feed-service alike. Opt-OUT semantics matching `enable.clone`
   * (cloneData in metadata-protocol): absent block/flag = allowed, only an
   * explicit `feeds: false` on the *target* object rejects. The thrown
   * error carries `.status`, which the REST layer's `sendError` forwards
   * verbatim → 403 FEEDS_DISABLED, fail-closed like CLONE_DISABLED.
   *
   * The target object is resolved from `thread_id` (conventionally
   * `{object}:{record_id}` — see sys-comment.object.ts). A missing or
   * unconventional thread_id is allowed through: this is capability
   * gating, not access control, and free-form threads have no object to
   * gate on.
   *
   * [#10170] Registered on `beforeUpdate` as well as `beforeInsert`, because
   * the flag is a property of the TARGET OBJECT — "does this object allow
   * comments at all" — and not of the verb that made a row target it. On
   * insert only, a caller who could not *create* a comment on a
   * `feeds: false` object could *re-thread* an existing one into it, and the
   * row landed. `comment-access-hooks.ts` authorizes that re-point (#4630:
   * the new `thread_id`'s parent must be readable) — but that is an ACCESS
   * check; the capability half was never asked on the update verb.
   *
   * On update, an ABSENT `thread_id` means "not a re-thread", and the same
   * first line returns. That is what keeps an ordinary body/reaction edit on
   * an existing row working after its object's `enable.feeds` is flipped off:
   * the narrowing reaches re-points, not every later write to a grandfathered
   * row.
   */
  const enforceFeedsCapability = async (ctx: HookContext) => {
    const data: any = (ctx.input as any)?.data;
    const threadId = data?.thread_id;
    if (typeof threadId !== 'string') return;
    const sep = threadId.indexOf(':');
    if (sep <= 0) return;
    const targetObject = threadId.slice(0, sep);
    const def = getObjectDef(targetObject);
    if (def?.enable?.feeds === false) {
      const err: any = new Error(`Comments are disabled for object '${targetObject}' (enable.feeds: false)`);
      err.code = 'FEEDS_DISABLED';
      err.status = 403;
      err.object = targetObject;
      throw err;
    }
  };
  engine.registerHook('beforeInsert', enforceFeedsCapability, { object: 'sys_comment', packageId });
  engine.registerHook('beforeUpdate', enforceFeedsCapability, { object: 'sys_comment', packageId });

  /**
   * `enable.files` server-side enforcement (#2727). The generic Attachments
   * panel persists `sys_attachment` join rows through the generic data path,
   * so — like the feeds gate above — the engine hook seam is the one gate
   * every caller crosses. Unlike feeds, `files` is opt-IN (spec default
   * `false`): the panel is a new surface, not an existing behavior, so a
   * parent object must declare `enable: { files: true }` before attachments
   * may target it. Fail-closed: an absent enable block, an absent flag, and
   * an unknown parent object all reject — opt-in means *explicit*.
   *
   * Deliberately NOT gated: `Field.file` / `Field.image` uploads. Those
   * store the file URL in the record's own column via service-storage and
   * never create a sys_attachment row, so field-level attachments keep
   * working regardless of this flag.
   *
   * [#10170] Registered on `beforeUpdate` as well, for the feeds gate's
   * reason one object over: `enable.files` says whether attachments may
   * TARGET this object, so a re-point that makes a row target it is inside
   * the declaration whether or not a creation happened. On insert only, a
   * caller barred from *creating* an attachment on a `files: false` object
   * could *move* an existing one onto it. `attachment-access-hooks.ts`
   * authorizes the re-point (commit da891e0ef: the new `parent_object`/`parent_id`
   * must be editable) — access, again, not capability.
   */
  const enforceFilesCapability = async (ctx: HookContext) => {
    const data: any = (ctx.input as any)?.data;
    const parentObject = data?.parent_object;
    // Two meanings, one line. On INSERT an absent `parent_object` is a
    // schema violation — left to validation to report, so the gate never
    // shadows the real diagnostic. On UPDATE (#10170) it means "this write is
    // not a re-point", so there is no new target to ask about and the row's
    // existing parent was already gated when it was created. Either way the
    // gate has nothing to say.
    if (typeof parentObject !== 'string' || parentObject.length === 0) return;
    const def = getObjectDef(parentObject);
    if (def?.enable?.files !== true) {
      const err: any = new Error(`File attachments are not enabled for object '${parentObject}' (requires enable.files: true)`);
      err.code = 'FILES_DISABLED';
      err.status = 403;
      err.object = parentObject;
      throw err;
    }
  };
  engine.registerHook('beforeInsert', enforceFilesCapability, { object: 'sys_attachment', packageId });
  engine.registerHook('beforeUpdate', enforceFilesCapability, { object: 'sys_attachment', packageId });

  /*
   * [#10170] Why neither `beforeUpdate` registration above declares
   * `dispatchUnscopedMultiWrite` (#9719, widened to `beforeUpdate` by #9974).
   *
   * That flag buys ONE extra dispatch, with the whole-operation context and
   * before any matched row is resolved, for guards that refuse an operation
   * SHAPE — "a `multi: true` update with no `where` at all". These two are not
   * shape guards: they read the PAYLOAD, which the per-row fan-out delivers
   * verbatim to every matched row (#5574 / ADR-0058 Addendum II D1–D2 builds a
   * fresh context per row per phase, carrying the same payload object). So an
   * unscoped multi update that re-points onto a walled parent is already
   * refused on the first matched row, without the flag — pinned in
   * `capability-gate-update-verb.test.ts`.
   *
   * Declaring it would narrow further than the declaration justifies: the one
   * case it would ADD is a ZERO-MATCH unscoped write, where nothing is written
   * and therefore nothing ever comes to target the walled object. Refusing
   * that is an operation-shape policy — the #4757 `sys_attachment` and #4630
   * `sys_comment` guards' territory, declared on their own registrations — not
   * the capability opt-in this card restores.
   */

  /**
   * A comment notice's Console page under the deployment's address
   * (`mention-email.ts`): the inbox notice's own link (`commentRecordPath`),
   * absolute through `getConsoleUrl` when it answers. No record, no link —
   * and no e-mail.
   */
  const consoleCommentUrl = (recordPath: string | null): string | null => {
    if (!recordPath) return null;
    try {
      return opts.getConsoleUrl?.(recordPath) || recordPath;
    } catch {
      return recordPath;
    }
  };

  /** Said once: a writer composed without the mention gate emits no mention notification. */
  let warnedNoMentionGate = false;
  /**
   * M10.8: Dedicated hook on `sys_comment` afterInsert and afterUpdate that
   * parses the `mentions` JSON field and writes one sys_notification per
   * mentioned user who can read the comment and its record
   * (`admitMentionRecipients`). Lives outside `writeAudit` because a
   * notification is a per-recipient judgment, not the write's own record: the
   * comment write itself is mirrored by `writeAudit` like any other.
   *
   * [#27703] An update judges only the mentions it ADDED — the entries of the
   * stored row's list that its pre-image did not carry
   * — so a mention added by editing notifies its reader, and an edit that keeps
   * a mention never notifies that user a second time. The users the gate
   * withholds are handed to the write's own `onMentionsWithheld` listener (on
   * `ctx.input.options`, the caller's bag), which the data protocol answers to
   * the author as `withheldMentions`; nothing is stored on the comment.
   */
  const writeCommentMentions = async (ctx: HookContext): Promise<ReadonlySet<string>> => {
    // [#36074] Every user this write's mentions name, as entered and as the
    // gate resolved them: the reply notice skips each (they get this notice).
    const named = new Set<string>();
    if (ctx.object !== 'sys_comment') return named;
    if (ctx.event !== 'afterInsert' && ctx.event !== 'afterUpdate') return named;
    const messaging = getMessaging();
    if (!messaging) return named; // no pipeline installed → no mention notifications
    // [#44439] Whom this comment names is decided on the comment as stored.
    const stored = storedHookRow(ctx);
    const row: any = stored.result;
    if (!row || typeof row !== 'object') return named;

    let mentioned = parseCommentMentions(row.mentions);
    if (ctx.event === 'afterUpdate') {
      const before = new Set(parseCommentMentions((stored.previous as any)?.mentions));
      mentioned = mentioned.filter((m) => !before.has(m));
    }
    for (const m of mentioned) named.add(m);
    if (mentioned.length === 0) return named;

    const { source_object, source_id, attachmentId } = await commentNoticeRecord(engine, row.thread_id);
    const sess: any = (ctx as any).session ?? {};
    // The actor is whoever wrote these mentions. On insert that is the
    // comment's author. [#27703] On an edit it is the EDITOR, who need not be
    // the author (a holder of edit on the parent record may edit a comment,
    // `comment-access-hooks.ts`), so the session's user is the actor: the
    // notification says who added the mention, and the actor-skip drops the
    // editor, not the author.
    const editorId = ctx.event === 'afterUpdate' && typeof sess.userId === 'string' && sess.userId ? sess.userId : null;
    const actorId: string | null = editorId ?? row.author_id ?? null;
    let actorName: string | null = row.author_name ?? null;
    if (editorId && editorId !== row.author_id) {
      const api: any = (ctx as any).api;
      actorName = api?.sudo ? (await resolveActorSnapshot(api, editorId)).name : null;
    }
    const bodyPreview = commentNoticePreview(row.body);
    const tenantId: string | null = sess.organizationId ?? row.organization_id ?? null;
    const commentId = row.id != null ? String(row.id) : null;
    // [#36410] The notice opens the record with its comment panel at this
    // comment's thread: a top-level comment is its own thread; a mention in a
    // reply walks up to the reply's top-level comment. A walk that fails or
    // finds no root links the record alone, as before.
    const parentId = row.parent_id != null && String(row.parent_id) ? String(row.parent_id) : null;
    let rootId: string | null = parentId ? null : commentId;
    if (parentId) {
      try {
        rootId = await readThreadRootId(engine, parentId, String(row.thread_id ?? ''));
      } catch (err) {
        try { (engine as any).logger?.warn?.('Mention thread root read failed; the notice links the record alone', { commentId, err: String((err as any)?.message ?? err) }); } catch {}
      }
    }
    const mentionPath = commentRecordPath(source_object, source_id, rootId, commentId, attachmentId);
    // The mention e-mail's link (`mention-email.ts`): the inbox notice's own
    // link as a Console page under the deployment's address. No record, no
    // e-mail: a mail with no way back to the thread is not worth the daily
    // mail budget.
    const mentionUrl = consoleCommentUrl(mentionPath);

    // The notification is a copy of the comment (its preview) and a link to
    // the record, so it reaches only a mentioned user who can READ both the
    // comment and that record — never a raw id or email from the
    // client-written list. The author is dropped there too.
    if (!opts.admitMentionRecipients) {
      if (!warnedNoMentionGate) {
        warnedNoMentionGate = true;
        try {
          (engine as any).logger?.warn?.(
            '[audit] no @mention recipient gate is composed — mention notifications are not emitted. '
              + 'AuditPlugin wires one; a host calling installAuditWriters directly passes `admitMentionRecipients`.',
          );
        } catch {}
      }
      return named;
    }
    const withheld: string[] = [];
    const recordNames = new Map<string, string>();
    let userIds: string[];
    try {
      userIds = await opts.admitMentionRecipients({
        mentions: mentioned,
        threadId: row.thread_id,
        actorId,
        organizationId: row.organization_id ?? tenantId,
        commentId,
        onWithheld: (uid) => { if (!withheld.includes(uid)) withheld.push(uid); },
        named: { object: source_object, recordId: source_id, titleField: titleFieldOf(source_object), onName: (uid, name) => { recordNames.set(uid, name); } },
      });
    } catch (err) {
      try { (engine as any).logger?.warn?.('Mention recipient gate failed; no mention notifications emitted', { commentId, err: String((err as any)?.message ?? err) }); } catch {}
      return named;
    }
    for (const uid of [...userIds, ...withheld]) named.add(uid);
    // [#27703] The gate's own verdict, to the write that asked for it: the
    // author learns which of the users they named will not be notified. Ids
    // only — the reason stays in the log line the gate already wrote.
    const onMentionsWithheld = (ctx.input?.options as WriteObservabilityOptions | undefined)?.onMentionsWithheld;
    if (withheld.length > 0 && typeof onMentionsWithheld === 'function') {
      try {
        onMentionsWithheld(withheld);
      } catch (err) {
        try { (engine as any).logger?.warn?.('onMentionsWithheld listener threw — ignored', { commentId, err: String((err as any)?.message ?? err) }); } catch {}
      }
    }

    for (const uid of userIds) {
      if (uid === actorId) continue; // don't notify the mention author
      try {
        const { title, keyed } = actorName
          ? await commentNoticeTitle(tenantId, uid, recordNames.get(uid), 'messages.mentionedYou', { actor: actorName }, `${actorName} mentioned you`)
          : await commentNoticeTitle(tenantId, uid, recordNames.get(uid), 'messages.mentionedYouAnonymous', undefined, 'You were mentioned');
        // ADR-0030 single ingress — emit() writes the L2 event and the inbox
        // channel materializes the bell row + a delivered receipt.
        await messaging.emit({
          topic: 'collab.mention',
          audience: [uid],
          severity: 'info',
          source: source_object ? { object: source_object, id: source_id ?? '' } : undefined,
          actorId: actorId ?? undefined,
          organizationId: tenantId ?? undefined,
          dedupKey: commentId ? `collab.mention:${commentId}:${uid}` : undefined,
          ...keyed,
          payload: {
            title,
            body: bodyPreview,
            actorName,
            // [#36410] The inbox row's link (its `action_url`): the record
            // with the comment panel at this comment. Absent with no record,
            // where messaging derives none either.
            ...(mentionPath ? { url: mentionPath } : {}),
          },
        });
        // The e-mail (`mention-email.ts`): a second emit through the same
        // ingress, `email` only, deduplicated per person and 10-minute
        // window — the first mention of a person in a window sends it, every
        // later one there is inbox-only. The person's own preference rows
        // filter it like any channel.
        if (mentionUrl) {
          try {
            await messaging.emit({
              topic: MENTION_TOPIC,
              audience: [uid],
              severity: 'info',
              source: { object: source_object, id: source_id },
              actorId: actorId ?? undefined,
              organizationId: tenantId ?? undefined,
              channels: [MENTION_EMAIL_CHANNEL],
              dedupKey: mentionEmailDedupKey(tenantId, uid, Date.now()),
              ...keyed,
              payload: {
                title,
                body: bodyPreview,
                actorName,
                mentionUrl,
              },
            });
          } catch (err) {
            try { (engine as any).logger?.warn?.('Mention e-mail emit failed', { uid, err: String((err as any)?.message ?? err) }); } catch {}
          }
        }
      } catch (err) {
        try { (engine as any).logger?.warn?.('Mention notification emit failed', { uid, err: String((err as any)?.message ?? err) }); } catch {}
      }
    }
    return named;
  };

  /** Said once: a writer composed without the recipient gate emits no reply notice. */
  let warnedNoReplyGate = false;
  /**
   * [#36074] A reply notifies the thread's starter and everyone who replied in
   * it before: the same inbox notice and e-mail as a mention, under
   * `collab.reply` (`mention-email.ts`), to the people
   *
   *  - the thread names: the author of each comment up the reply's `parent_id`
   *    chain — its top-level comment's author is the starter — and every
   *    distinct author of a reply to that top-level comment, read as ONE
   *    grouped query (`author_id … WHERE parent_id = ? GROUP BY author_id`,
   *    on the `parent_id` index), never the thread's rows into memory;
   *  - minus the reply's author, and minus everyone this reply's mentions name
   *    (`mentioned`): they get the mention notice, not two;
   *  - judged by the mention recipient gate (`admitMentionRecipients`), so
   *    each reaches only a person who can READ the record and this reply,
   *    judged in their own envelope.
   *
   * Only a NEW reply notifies: an edit of a reply (`afterUpdate`) or a
   * top-level comment notifies no participant. The author is never told who
   * was withheld — that answer is the mention's (`onMentionsWithheld`), whose
   * author named the people.
   */
  const writeCommentReplyNotices = async (ctx: HookContext, mentioned: ReadonlySet<string>): Promise<void> => {
    if (ctx.object !== 'sys_comment' || ctx.event !== 'afterInsert') return;
    const row: any = storedHookRow(ctx).result;
    if (!row || typeof row !== 'object') return;
    const parentId = row.parent_id != null && String(row.parent_id) ? String(row.parent_id) : null;
    if (!parentId) return;
    const messaging = getMessaging();
    if (!messaging) return;
    if (!opts.admitMentionRecipients) {
      if (!warnedNoReplyGate) {
        warnedNoReplyGate = true;
        try {
          (engine as any).logger?.warn?.(
            '[audit] no comment recipient gate is composed — reply notifications are not emitted. '
              + 'AuditPlugin wires one; a host calling installAuditWriters directly passes `admitMentionRecipients`.',
          );
        } catch {}
      }
      return;
    }
    const commentId = row.id != null ? String(row.id) : null;
    const actorId: string | null = row.author_id != null ? String(row.author_id) : null;
    const actorName: string | null = row.author_name ?? null;

    let thread: CommentThreadParticipants | null;
    try {
      thread = await readThreadParticipants(engine, parentId, String(row.thread_id ?? ''));
    } catch (err) {
      try { (engine as any).logger?.warn?.('Reply participants read failed; no reply notifications emitted', { commentId, err: String((err as any)?.message ?? err) }); } catch {}
      return;
    }
    if (!thread) return;
    const candidates = thread.participants.filter((uid) => uid !== actorId && !mentioned.has(uid));
    if (candidates.length === 0) return;

    const sess: any = (ctx as any).session ?? {};
    const tenantId: string | null = sess.organizationId ?? row.organization_id ?? null;
    const { source_object, source_id, attachmentId } = await commentNoticeRecord(engine, row.thread_id);
    const recordNames = new Map<string, string>();
    let userIds: string[];
    try {
      userIds = await opts.admitMentionRecipients({
        mentions: candidates,
        threadId: row.thread_id,
        actorId,
        organizationId: row.organization_id ?? tenantId,
        commentId,
        notice: 'reply',
        named: { object: source_object, recordId: source_id, titleField: titleFieldOf(source_object), onName: (uid, name) => { recordNames.set(uid, name); } },
      });
    } catch (err) {
      try { (engine as any).logger?.warn?.('Reply recipient gate failed; no reply notifications emitted', { commentId, err: String((err as any)?.message ?? err) }); } catch {}
      return;
    }

    // [#36410] The notice opens the record with its comment panel at the
    // thread's top-level comment, scrolled to this reply.
    const replyPath = commentRecordPath(source_object, source_id, thread.rootId, commentId, attachmentId);
    const replyUrl = consoleCommentUrl(replyPath);
    const bodyPreview = commentNoticePreview(row.body);
    for (const uid of userIds) {
      try {
        const { title, keyed } = !actorName
          ? await commentNoticeTitle(tenantId, uid, recordNames.get(uid), 'messages.repliedAnonymous', undefined, 'Someone replied to a comment')
          : uid === thread.starterId
            ? await commentNoticeTitle(tenantId, uid, recordNames.get(uid), 'messages.repliedToYourComment', { actor: actorName }, `${actorName} replied to your comment`)
            : await commentNoticeTitle(tenantId, uid, recordNames.get(uid), 'messages.repliedInYourThread', { actor: actorName }, `${actorName} replied in a comment thread you are in`);
        await messaging.emit({
          topic: REPLY_TOPIC,
          audience: [uid],
          severity: 'info',
          source: source_object ? { object: source_object, id: source_id ?? '' } : undefined,
          actorId: actorId ?? undefined,
          organizationId: tenantId ?? undefined,
          dedupKey: commentId ? `${REPLY_TOPIC}:${commentId}:${uid}` : undefined,
          ...keyed,
          payload: { title, body: bodyPreview, actorName, ...(replyPath ? { url: replyPath } : {}) },
        });
        // The e-mail: the mention e-mail's second emit, under the reply topic
        // and its own 10-minute window (`replyEmailDedupKey`).
        if (replyUrl) {
          try {
            await messaging.emit({
              topic: REPLY_TOPIC,
              audience: [uid],
              severity: 'info',
              source: { object: source_object, id: source_id },
              actorId: actorId ?? undefined,
              organizationId: tenantId ?? undefined,
              channels: [MENTION_EMAIL_CHANNEL],
              dedupKey: replyEmailDedupKey(tenantId, uid, Date.now()),
              ...keyed,
              payload: { title, body: bodyPreview, actorName, mentionUrl: replyUrl },
            });
          } catch (err) {
            try { (engine as any).logger?.warn?.('Reply e-mail emit failed', { uid, err: String((err as any)?.message ?? err) }); } catch {}
          }
        }
      } catch (err) {
        try { (engine as any).logger?.warn?.('Reply notification emit failed', { uid, err: String((err as any)?.message ?? err) }); } catch {}
      }
    }
  };

  /** The comment's insert: its mentions first, then the reply notice, which skips whoever those mentions name. */
  const writeCommentNotices = async (ctx: HookContext): Promise<void> => {
    const mentioned = await writeCommentMentions(ctx);
    await writeCommentReplyNotices(ctx, mentioned);
  };

  // [#5860] A CLOSED single-name allow list — the handler's first line already
  // refused every other object, and unlike the skip list above that knowledge
  // was always expressible. Saying it here is behaviour-conserving and takes
  // this registration out of every other object's `afterInsert` demand.
  engine.registerHook('afterInsert', writeCommentNotices, { object: 'sys_comment', packageId });
  // [#27703] And on `afterUpdate`, so a mention added by editing a comment is
  // judged and notified like one written with it. The registration is what
  // has the engine bind `previous` on this object's update.
  engine.registerHook('afterUpdate', writeCommentMentions, { object: 'sys_comment', packageId });

  // The comment author's display identity is stamped from this same
  // resolution (`installCommentAccessHooks`, wired by `AuditPlugin`).
  return { resolveActorSnapshot };
}

/** [#36074] Who a comment thread names: its starter and everyone in it, starter first. */
interface CommentThreadParticipants {
  /** [#36410] The thread's top-level comment — where its notices open the comment panel. */
  rootId: string;
  /** The author of the thread's top-level comment. */
  starterId: string | null;
  /** Each distinct author in the thread, the starter first. */
  participants: string[];
}

/** How far up `parent_id` a reply's thread is followed — the Console writes one level. */
const MAX_REPLY_ANCESTRY = 16;
const THREAD_READ_CONTEXT = { isSystem: true } as const;

/**
 * [#36074] The participants of the thread `parentId` belongs to: up the
 * `parent_id` chain to the top-level comment (bounded, cycle-safe; the
 * Console replies to a top-level comment only, so this is one read), each
 * comment's author on the way, then every distinct author of a reply to the
 * top-level comment in ONE grouped read. Every read is held to the reply's
 * own `threadId` (its record): a parent, or a sibling reply, on another
 * record's thread is not this thread. System context: these are the
 * candidates, and each is judged by the recipient gate after. `null` when the
 * parent cannot be found on this thread — no thread, no notice.
 */
async function readThreadParticipants(engine: any, parentId: string, threadId: string): Promise<CommentThreadParticipants | null> {
  const walk = await walkToThreadRoot(engine, parentId, threadId);
  if (!walk) return null;
  const { rootId, ancestors } = walk;
  const replyAuthors: any[] = await engine.aggregate(
    'sys_comment',
    {
      where: { parent_id: rootId, thread_id: threadId },
      groupBy: ['author_id'],
      aggregations: [{ function: 'count', field: 'id', alias: 'replies' }],
    },
    { context: THREAD_READ_CONTEXT },
  );
  const participants: string[] = [];
  const add = (uid: unknown) => {
    if (uid == null) return;
    const id = String(uid);
    if (id && !participants.includes(id)) participants.push(id);
  };
  for (const uid of ancestors) add(uid);
  for (const r of replyAuthors ?? []) add(r?.author_id);
  return { rootId, starterId: ancestors[0] ?? null, participants };
}

/**
 * Up the `parent_id` chain from `parentId` to the thread's top-level comment
 * (bounded, cycle-safe, held to `threadId`): its id and each comment's author
 * on the way, the top-level comment's first. `null` when the parent is not on
 * this thread.
 */
async function walkToThreadRoot(
  engine: any,
  parentId: string,
  threadId: string,
): Promise<{ rootId: string; ancestors: string[] } | null> {
  if (!threadId) return null;
  const ancestors: string[] = [];
  const seen = new Set<string>();
  let rootId: string | null = null;
  let cursor: string | null = parentId;
  while (cursor && !seen.has(cursor) && seen.size < MAX_REPLY_ANCESTRY) {
    seen.add(cursor);
    const rows: any[] = await engine.find('sys_comment', {
      where: { id: cursor },
      fields: ['id', 'thread_id', 'author_id', 'parent_id'],
      limit: 1,
      context: THREAD_READ_CONTEXT,
    });
    const comment = Array.isArray(rows) ? rows[0] : undefined;
    // A parent on another record's thread is not this thread: the walk stops
    // there, so a `parent_id` written across records draws no candidate from
    // the other thread.
    if (!comment || String(comment.thread_id ?? '') !== threadId) break;
    rootId = String(comment.id);
    if (comment.author_id != null && String(comment.author_id)) ancestors.unshift(String(comment.author_id));
    cursor = comment.parent_id != null && String(comment.parent_id) ? String(comment.parent_id) : null;
  }
  return rootId ? { rootId, ancestors } : null;
}

/** [#36410] The top-level comment of the thread `parentId` is on; `null` when it is not on `threadId`. */
async function readThreadRootId(engine: any, parentId: string, threadId: string): Promise<string | null> {
  return (await walkToThreadRoot(engine, parentId, threadId))?.rootId ?? null;
}

/**
 * The Console's comment URL parameters (`ui/packages/app-shell/src/urlParams.ts`
 * holds the reader's half): `comments` names the thread by its top-level
 * comment's id, `comment` the comment in it to scroll to. Literal here, as the
 * `/{object}/{id}` route is: plugin-audit takes no dependency on the Console.
 */
const COMMENTS_URL_PARAM = 'comments';
const COMMENT_URL_PARAM = 'comment';
/** [#46129] The file of the record to open, by its `sys_attachment` id. */
const ATTACHMENT_URL_PARAM = 'attachment';

/**
 * The record a comment's notice leads to: the thread's own, or, for a thread on
 * an attachment, the record the file is on, with the file named beside it
 * (#46129). An attachment that cannot be read, or names no record, leaves the
 * thread's own object: the notice still goes out.
 */
async function commentNoticeRecord(
  engine: any,
  threadId: unknown,
): Promise<{ source_object: string; source_id: string; attachmentId?: string }> {
  const [source_object, source_id] = String(threadId ?? '').split(':');
  if (source_object !== ATTACHMENT_OBJECT || !source_id) return { source_object, source_id };
  try {
    const parent = await attachmentParentOf(engine, source_id);
    if (parent) return { source_object: parent.object, source_id: parent.recordId, attachmentId: source_id };
  } catch (err) {
    try { engine.logger?.warn?.('Attachment read failed; the comment notice links the attachment alone', { attachmentId: source_id, err: String((err as any)?.message ?? err) }); } catch {}
  }
  return { source_object, source_id };
}

/**
 * [#36410] A comment notice's Console link, app-relative: the record the
 * comment is on (`/{object}/{id}`, the link messaging would derive from the
 * notice's `source`), with the comment panel open at its thread
 * (`?comments={rootId}`) and, for a reply, the reply to scroll to
 * (`&comment={commentId}`; a top-level comment IS the thread, so it adds
 * none). No thread root ⇒ the record alone. No record ⇒ `null`.
 *
 * [#46129] A comment on one of the record's files (`attachmentId`) opens the
 * record at that file (`?attachment={id}`); `comments` and `comment` then name a
 * thread of the file.
 */
function commentRecordPath(
  object: string | undefined,
  id: string | undefined,
  rootId: string | null,
  commentId: string | null,
  attachmentId?: string,
): string | null {
  if (!object || !id) return null;
  const recordPath = `/${object}/${id}`;
  if (!rootId && !attachmentId) return recordPath;
  const query = new URLSearchParams();
  if (attachmentId) query.set(ATTACHMENT_URL_PARAM, attachmentId);
  if (rootId) query.set(COMMENTS_URL_PARAM, rootId);
  if (rootId && commentId && commentId !== rootId) query.set(COMMENT_URL_PARAM, commentId);
  return `${recordPath}?${query.toString()}`;
}

/**
 * The entries of a comment's `mentions` field. It is a JSON-string textarea
 * on sys_comment holding either a raw array of user ids `["u1","u2"]` or an
 * array of objects `[{ id: "u1" }, ...]`; a parse failure reads as no mention.
 */
export function parseCommentMentions(value: unknown): string[] {
  let mentions: any = value;
  if (typeof mentions === 'string') {
    try { mentions = JSON.parse(mentions); } catch { mentions = null; }
  }
  if (!Array.isArray(mentions)) return [];
  return mentions
    .map((m: any) => (typeof m === 'string' ? m : m?.id))
    .filter((id: any): id is string => typeof id === 'string' && id.length > 0);
}

// Re-export for convenience.
export type { IDataEngine };
