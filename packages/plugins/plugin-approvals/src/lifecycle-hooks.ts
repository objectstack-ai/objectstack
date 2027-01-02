// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Lifecycle Hooks — node-era record lock (ADR-0019).
 *
 * Approval is now a flow node, so there is no per-object process registry to
 * bind auto-trigger hooks against — a flow decides *when* to open an approval.
 * What remains worth enforcing at the data layer is the **record lock**: while
 * a record has a pending `sys_approval_request`, block edits to it.
 *
 * A single global `beforeUpdate` hook handles every object (the target object
 * of an approval node is only known at flow-run time). For each update it:
 *
 *   1. Skips engine self-writes (status mirror) and `sys_approval_*` bookkeeping,
 *      where it only refuses an app's automation that writes a request
 *      (`app-automation-request-write.ts`).
 *   2. Resolves **which records the write would touch** and looks up the pending
 *      requests gating them.
 *   3. Reads the lock policy from each request's `node_config_json` snapshot:
 *      - `lockRecord === false` → allow.
 *      - otherwise block, EXCEPT when the only changed field is the configured
 *        `approvalStatusField` (so the status mirror is never blocked) or the
 *        writer is the run that opened the request (`flowRunId`, #3456 / #3712).
 *
 * ## There is no admin exemption — by design (#4839)
 *
 * The lock applies to a platform/tenant admin exactly as it applies to anyone
 * else. An admin who must release a locked record does it through the
 * **sanctioned rescue path** (#3424): `ApprovalService.recall` / `decideNode`
 * (reject) / `reassign`, all gated by `isOverrideActor` and all audited
 * (`via_override`, #4466). Finalising the request is what releases the lock —
 * the record is never edited *under* a live approval, which is precisely the
 * guarantee a compliance-minded tenant buys the lock for.
 *
 * This is also not a behaviour change. The hook used to open with
 * `if (session.roles?.includes('admin')) return`, but `roles` has no producer:
 * ObjectQL's `buildSession()` never writes it, so the branch was dead on every
 * real engine path and the lock has always applied to admins. Deleting it makes
 * the code say what the runtime does — and closes a second, forbidden admin
 * dialect: privilege in this codebase is judged by the ADR-0095 vocabulary
 * (`permissions` / `positions` / derived posture), never by a string comparison
 * against `'admin'` (ADR-0090 D3 bans the `role` spelling outright). See
 * {@link file://./approval-service/approval-actors.ts} `ApprovalActors.isOverrideActor`
 * for the one predicate.
 *
 * ## Step 2 is per-row, and it covers PREDICATE writes (#4778)
 *
 * The engine extracts `input.id` only from a **scalar** `where.id`; an operator
 * object (`{ $in: [...] }`) or any other predicate is a multi-row write that
 * routes to `updateMany`, and reaches this hook with **no** `input.id`. The
 * hook used to open with `if (!id) return`, i.e. it read *"no row was
 * resolved"* as *"there is nothing to authorize"* when the truth was *"nothing
 * was ever queried"* — the same fail-open reasoning as #4757 (`sys_attachment`)
 * and #4630 (`sys_comment`). Rewriting the very same edit as `multi: true` then
 * bypassed the lock with **no privilege at all**: no `isSystem`, no
 * `lockRecord: false`, no whitelisted field.
 *
 * So the hook now resolves the row set the way the attachment/comment guards
 * do, with one difference the record lock forces: it is a **per-row** guard
 * ("does THIS record have a pending approval"), not a "should this whole-table
 * write be refused" guard — so an unscoped bulk update is *not* refused
 * outright. Instead the resolution is inverted, which is what keeps it cheap:
 * the bound is on the **pending requests for the object** (of which there are
 * normally none, and the hook returns after one query), never on the update's
 * match set. Only when some record of the object *is* locked does the hook ask
 * the engine which of those locked rows the caller's predicate actually
 * matches. Past {@link PENDING_LOCK_LIMIT} locked records — or if that
 * intersection query fails — the write fails **CLOSED**.
 *
 * Every exemption above is evaluated on the multi-row path exactly as on the
 * by-id path: extending a guard to more rows must move the *allow* rules with
 * the *deny* rules, or fail-open merely becomes false-positive.
 *
 * ## The per-record refusal is END-USER copy — the other three are not (#18153)
 *
 * Four sites raise {@link lockedError}, and they answer two different readers.
 * Three of them are OPERATOR boundary messages — over the
 * {@link PENDING_LOCK_LIMIT} cap on a named-id write, over it on a predicate
 * write, and an unanswerable intersection query — raised about a WRITE SHAPE,
 * not about a record. Naming the object's API name there is the useful thing to
 * say, because the reader is whoever has to rescope that write, and their
 * wording is deliberately left alone.
 *
 * The fourth — the per-row verdict at the foot of {@link bindApprovalLockHook}
 * — is the one an end user reads in a toast when a drag or an inline edit is
 * refused. It used to spell the record as `record '<id>' of '<apiName>'`,
 * putting an opaque primary key and a machine identifier into user-facing
 * prose. That is the defect `@objectstack/objectql`'s `resolveRecordTitle`
 * exists to stop ("no id fallback", its header), and it is also a DISCLOSURE
 * surface: a deny-path toast is exactly the string that ends up in screenshots,
 * screen recordings and support tickets. So the sentence now names the record
 * the way the object declares it — {@link recordLockRefusal} — and the id plus
 * the API name are demoted to the CONSOLE, where a support path can still read
 * them.
 *
 * What that costs is ZERO extra reads, which is worth stating because the
 * opposite was assumed. Both halves are already in hand at the refusal:
 *
 *   - the object's `label` and its ADR-0079 title pointer come from
 *     `engine.getSchema(object)` — an in-memory registry read, no I/O;
 *   - the record itself is `ctx.previous`, the pre-image the engine has
 *     ALREADY read. Measured against the real engine + a real sqlite driver on
 *     all four update shapes (by-id, `updateManyData`, predicate `multi`, and
 *     unscoped `multi`): every one dispatches this hook per row with `previous`
 *     bound and `input.id` set, so the title is free on each.
 *
 * Two things it deliberately does NOT do. It does not read the record itself
 * on the deny path: a title fetched as SYSTEM would be a title for a row the
 * caller may not be allowed to READ, and this hook exists precisely to gate
 * rows in that state (the #4630 rule above). And it does not mine
 * `payload_json`, whose whole discipline is that it is served REDACTED per
 * reader — a field lifted out of it into an error message would route around
 * that. When no title is in hand the sentence degrades to the object's label,
 * and when that is missing too, to "This record" — ⛔ never back to the id.
 *
 * ## The title is the WRITER's to be served (#23618)
 *
 * `ctx.previous` is the row as STORED (a raw driver read, declared columns
 * only), narrowed by no caller's field-level security — and the sentence is
 * served to the writer. So the title is picked from the pre-image AS SERVED to
 * the writer, by the rule every approval-path title answers to
 * (`payload-redaction.ts`, #10749: keyed on the caller): the served-fields
 * answer, `resolveReadableSnapshotFields` (readable, and not masked for this
 * caller), asked with the writer's own envelope ({@link writerEnvelope}). A
 * display field the writer may not be served gives no title, and the sentence
 * degrades as above. Still no record read: the cost is one field-visibility
 * question, on the deny path only, so a write the lock does not refuse asks
 * nothing. With no field-visibility authority installed, the title passes
 * through as before, exactly as the payload snapshot does; an installed one
 * with no answer for the writer gives no title, as the snapshot is then
 * withheld.
 *
 * One answer sits beside that one, also fail-closed:
 *
 *   - a display field no caller is served on any read path — one declared
 *     `internal: true`, or of a credential type — never titles the refusal,
 *     whatever the served-fields answer says and whether or not one is wired.
 *     These are the two sets the engine's read path withholds
 *     (`collectInternalReadFields` and `collectCredentialFields` in
 *     `@objectstack/objectql`), asked here through the same predicates
 *     (`collectInternalWriteResponseFields`, `@objectstack/core`, restating the
 *     first; `isCredentialFieldType`, `@objectstack/spec/data`, deciding the
 *     second), see {@link recordTitleOf}.
 *
 * An installed served-fields source with no answer for the writer (none for
 * the object, or it THROWS) gives no title, as the payload snapshot is then
 * withheld: the refusal still answers, only without a title nobody vetted.
 *
 * Registered under `packageId: 'plugin-approvals:lock'` so it can be cleanly
 * unbound on plugin stop.
 */

import { collectInternalWriteResponseFields, isGrantActive, openTransactionOf, storedHookRow, withoutOperationPrivateKeys } from '@objectstack/core';
import { isCredentialFieldType, resolveDisplayField, utcInstantMs, type EngineQueryOptions } from '@objectstack/spec/data';
import { renderOperationMessage, type ValidationMessageTranslator } from '@objectstack/spec/system';
import { readerText } from '@objectstack/types';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { automationWriteOf, outcomeIsOnRecord, runsBehind, wasDecided, type AutomationWrite, type WriterRuns } from './app-automation-hold.js';
import { assertNotAppAutomationRequestWrite } from './app-automation-request-write.js';
import { heldForAutomationText } from './held-for-automation-text.js';
import { resolveReadableSnapshotFields, servedUnder, type FieldVisibilitySource } from './payload-redaction.js';
import { negotiatedReaderLocale, readerLabelsFor, type ReaderLabelI18n } from './reader-locale-labels.js';

export const APPROVALS_HOOK_PACKAGE = 'plugin-approvals:lock';

interface MinimalEngine {
  registerHook(event: string, handler: (ctx: any) => any | Promise<any>, options?: {
    object?: string | string[];
    excludeObjects?: string | string[];
    priority?: number;
    packageId?: string;
    settledRollUps?: boolean;
  }): void;
  unregisterHooksByPackage(packageId: string): number;
  find<T = any>(object: string, args: any, opts?: any): Promise<T[]>;
  /**
   * The registry read that lets the refusal name a record the way its object
   * declares it (`label`, ADR-0079 `nameField`). REQUIRED on `IObjectQLEngine`
   * — the slot's actual occupant — and optional HERE for the same reason every
   * other member of this interface is structural: the hook is bound against
   * fakes and foreign engines in tests, and a missing registry must degrade the
   * WORDING, never the lock.
   */
  getSchema?(objectName: string): any | undefined;
  /**
   * Has the unit of work `handle` names already closed? Read structurally —
   * the predicate the engine's own write path reads before it writes into a
   * threaded handle — so the detail-row lock's cascade yield asks exactly the
   * question the write answers. Optional for the reason `getSchema` is; absent,
   * the yield is withheld ({@link inOpenUnit}).
   */
  isClosedUnitHandle?(handle: unknown): boolean;
  /** Read by {@link RecordsMadeInUnit}. Without it every master is asked about. */
  registerMiddleware?(fn: (op: any, next: () => Promise<void>) => Promise<void>): void;
}

/**
 * The one thing {@link bindRecordDeleteCancelHook} needs from the approvals
 * service — declared structurally so the hook can be bound (and tested) against
 * anything that answers it, and so this module keeps depending on no more of
 * the service than it uses.
 */
export interface RecordDeleteCancelSurface {
  cancelForDeletedRecord(
    objectName: string,
    recordId: string,
    /** [ADR-0090 D10] The delete's own execution context (the writer's envelope). */
    context?: ExecutionContext,
  ): Promise<{ cancelled: string[]; suspendedRuns: string[] }>;
}

interface MinimalLogger {
  debug?: (msg: any, ...rest: any[]) => void;
  info?: (msg: any, ...rest: any[]) => void;
  /**
   * The GUARANTEED fallback channel (#9754). `error` stays optional — hosts do
   * inject reduced sinks — so `warn` is where a durability report lands when
   * `error` is absent, and a fallback that may itself be missing is not a
   * fallback. Call sites keep the `logger?.warn?.(…)` spelling as the backstop
   * for hosts the TYPE cannot reach; `SweepLogger` in plugin-email's
   * `outbox-sweep.ts` carries the full reasoning and the measurement.
   */
  warn: (msg: any, ...rest: any[]) => void;
  error?: (msg: any, ...rest: any[]) => void;
}

function parseJson<T = any>(raw: unknown, fallback: T): T {
  if (raw == null || raw === '') return fallback;
  if (typeof raw === 'string') {
    try { return JSON.parse(raw) as T; } catch { return fallback; }
  }
  return raw as T;
}

/**
 * Bound on the records one write may be authorized against — the sibling of
 * `sys_attachment`'s `MULTI_DELETE_AUTH_LIMIT` and `sys_comment`'s
 * `MULTI_WRITE_AUTH_LIMIT` (#4757 / #4630).
 *
 * It bounds LOCKED records (pending requests on the object) and ids the caller
 * names, never the update's match set: a mass update of 50 000 unlocked rows
 * costs one query and is allowed, while an object carrying more pending
 * approvals than this cannot be decided row by row and fails CLOSED.
 */
const PENDING_LOCK_LIMIT = 1_000;

/**
 * The approvals bookkeeping — and the row set a predicate write would touch —
 * are read as SYSTEM. A guard's own input must never be narrowed by the
 * caller's visibility: a locked row the caller cannot READ is still a locked
 * row they must not WRITE (the #4630 rule).
 */
const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/**
 * `userMessage` [#34699] is passed only by the per-row lock, whose sentence is
 * the end user's (`recordLockRefusal`): a client that shows `userMessage` then
 * shows it without the `RECORD_LOCKED: ` prefix `message` keeps. The bound and
 * unanswerable-intersection refusals name the object's API name for the
 * developer who scoped the write, so they mark none.
 */
function lockedError(message: string, userMessage?: string): never {
  const err: any = new Error(`RECORD_LOCKED: ${message}`);
  err.code = 'RECORD_LOCKED';
  err.statusCode = 409;
  if (userMessage !== undefined) err.userMessage = userMessage;
  throw err;
}

/**
 * Is `field` of `schema` one no caller is served on any read path — declared
 * `internal: true`, or of a credential type? Such a field never titles the
 * refusal (see the module docstring). A schema without the field declares
 * neither, so it answers `false`.
 */
function isWithheldTitleField(schema: unknown, field: string): boolean {
  if (collectInternalWriteResponseFields(schema).includes(field)) return true;
  const def = (schema as { fields?: Record<string, { type?: unknown } | undefined> } | undefined)?.fields?.[field];
  return !!def && isCredentialFieldType(def.type);
}

/**
 * The record's human title, or `undefined` — ⛔ NEVER its id (#18153).
 *
 * `resolveDisplayField` is ADR-0079's single arbiter of "which field is the
 * title" (`nameField`, then the deprecated `displayNameField` alias, then a
 * deterministic derivation), asked here rather than re-derived so this sentence
 * and the approvals inbox's `record_title` cannot name different fields for one
 * object.
 *
 * Two guards sit on top of it, and both exist because this message is the one
 * the id must not reach:
 *
 *   - the derivation tier "first title-eligible field by declaration order"
 *     will happily land on a `text` primary key, so a title pointer spelled
 *     `id` is refused outright — the same `declared !== 'id'` line
 *     `ApprovalDisplay.resolveDisplayField` already draws;
 *   - a title whose VALUE is the record id is refused too, so "no id in the
 *     toast" holds structurally rather than by trusting the pointer.
 *
 * A third guard keeps the title to a field a caller can be served at all: a
 * display field declared `internal: true` or of a credential type gives no
 * title ({@link isWithheldTitleField}).
 *
 * An empty or whitespace-only title is absence, not a title.
 */
function recordTitleOf(
  schema: unknown,
  record: Record<string, unknown> | null | undefined,
  recordId: string,
): string | undefined {
  if (!schema || !record || typeof record !== 'object') return undefined;
  const field = resolveDisplayField(schema as any);
  if (!field || field === 'id' || field === '_id') return undefined;
  if (isWithheldTitleField(schema, field)) return undefined;
  const raw = record[field];
  if (raw === null || raw === undefined || typeof raw === 'object') return undefined;
  const title = String(raw).trim();
  if (!title) return undefined;
  if (recordId && title === recordId) return undefined;
  return title;
}

/**
 * [#23618] The WRITER's own execution envelope — the one riding on the
 * operation (`input.options.context`), minus its operation-private keys — or
 * `undefined` when the write carried none.
 *
 * ⛔ Never rebuilt from `ctx.session`: the session is a projection of the
 * envelope that drops `permissions` (and spells the org `organizationId`), so a
 * field-visibility question asked with it would be a second derivation of the
 * writer's authority beside the envelope the security middleware judged the
 * write by. The `__` keys go for the reason `withoutOperationPrivateKeys`
 * states, and the copy keeps a callee from writing back into the operation.
 */
function writerEnvelope(ctx: any): unknown {
  const exec = ctx?.input?.options?.context;
  return exec && typeof exec === 'object' ? withoutOperationPrivateKeys(exec as Record<string, unknown>) : undefined;
}

/**
 * The END-USER sentence for a record held by a live approval (#18153), in the
 * WRITER's locale.
 *
 * Three degradations, in the order the material runs out, and none of them
 * reaches for the id or the object's API name:
 *
 *   - title + label → `Opportunity 'Acme renewal' is locked …`
 *   - label only    → `This Opportunity is locked …`
 *   - neither       → `This record is locked …`
 *
 * The lock's own clause is kept verbatim from the message this replaced ("is
 * locked while an approval is in progress"), so a reader who has seen the old
 * text recognises the new one; what is added is the one thing the old sentence
 * never said — what has to happen before the record can be edited again.
 *
 * Rendered through the SHARED Operation Message Catalog
 * (`@objectstack/spec/system`, the `record_locked*` keys), not a second
 * mechanism: user-facing refusal text is in the request locale, and the record
 * door's other refusals (`record_write_denied`, `record_access_denied`, this
 * plugin's own `approval_recall_not_submitter`) already reach the user that
 * way. Same `errors.<key>` override address, same resolution ladder
 * (deployment override → locale catalog → `en`), so a locale the catalog does
 * not carry reads the English sentence. Which degradation applies picks the
 * KEY; the label and the title are its parameters, never spliced into prose
 * here, so each language orders and quotes them its own way.
 */
function recordLockRefusal(
  objectLabel: string | undefined,
  recordTitle: string | undefined,
  locale: string | undefined,
  translate: ValidationMessageTranslator | undefined,
): string {
  const messageKey = recordTitle
    ? (objectLabel ? 'record_locked' : 'record_locked_unlabeled')
    : (objectLabel ? 'record_locked_untitled' : 'record_locked_opaque');
  const params: Record<string, string> = {};
  if (objectLabel) params.object = objectLabel;
  if (recordTitle) params.title = recordTitle;
  return renderOperationMessage({ messageKey, params }, { locale, translate });
}

/**
 * The writer's locale and the deployment lookups the refusal is worded with.
 *
 * The locale is `HookContext.session.locale`, the caller's language the engine
 * copies onto every hook session so a hook refusal can answer in it (the
 * request's `Accept-Language`, else the `localization` settings). The `i18n`
 * service, resolved lazily per refusal because it is contributed by another
 * plugin that may start after this one (ADR-0029 D8), supplies two things:
 * the object's label in that locale (`objects.<object>.label`, negotiated by
 * {@link readerLabelsFor}, the approvals door's one reader-locale label pick)
 * and the deployment's `errors.<key>` override. Absent, the built-in catalog
 * still renders the writer's locale and the object keeps its declared label.
 *
 * [#34454] The locale returned is the NEGOTIATED one
 * ({@link negotiatedReaderLocale}), so the label and the override are asked
 * with the same tag: a bare `zh` writer reads a deployment's zh-CN
 * `errors.record_locked*` override, not the built-in sentence around a zh-CN
 * label. The built-in catalog matches the negotiated tag as it matched the raw
 * one.
 */
function refusalLocalization(
  ctx: any,
  i18nService: (() => ReaderLabelI18n | undefined) | undefined,
): { locale: string | undefined; service: ReaderLabelI18n | undefined; translate: ValidationMessageTranslator | undefined } {
  const raw = ctx?.session?.locale;
  const requested = typeof raw === 'string' && raw.length > 0 ? raw : undefined;
  let service: ReaderLabelI18n | undefined;
  try {
    service = i18nService?.();
  } catch {
    // i18n is optional and late-bound; a missing service degrades the wording, never the lock.
    service = undefined;
  }
  const locale = negotiatedReaderLocale(service, requested);
  const svc = service;
  const translate: ValidationMessageTranslator | undefined = svc && typeof svc.t === 'function'
    ? (key, loc, params) => readerText(svc, key, loc, params)
    : undefined;
  return { locale, service, translate };
}

/**
 * The record ids a write names outright — a scalar id or an `{ $in: [...] }` —
 * or `null` when the ids cannot be read off it (any other predicate, or an
 * `$in` carrying a non-scalar, which we refuse to guess at).
 *
 * Mirrors `asIdList` in the attachment/comment kits. An empty `$in` legitimately
 * names *no* record, so it returns `[]` (nothing to gate), not `null`.
 */
function asIdList(id: unknown): Array<string | number> | null {
  if (typeof id === 'number') return [id];
  if (typeof id === 'string') return id === '' ? null : [id];
  if (id && typeof id === 'object' && Array.isArray((id as any).$in)) {
    const raw = (id as any).$in as unknown[];
    const scalars = raw.filter((v): v is string | number => typeof v === 'string' || typeof v === 'number');
    return scalars.length === raw.length ? scalars : null;
  }
  return null;
}

/** The pending request gating a record, plus its snapshotted node config. */
async function pendingRequestFor(
  engine: Pick<MinimalEngine, 'find'>,
  objectName: string,
  recordId: string,
): Promise<any | null> {
  try {
    const rows = await engine.find('sys_approval_request', {
      where: { object_name: objectName, record_id: String(recordId), status: 'pending' },
      limit: 1,
      context: { ...SYSTEM_CTX },
    } as any);
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  } catch {
    return null;
  }
}

/** Pending requests gating any of the records a write names by id. */
async function pendingRequestsForRecords(
  engine: Pick<MinimalEngine, 'find'>,
  objectName: string,
  recordIds: ReadonlyArray<string | number>,
): Promise<any[]> {
  if (recordIds.length === 0) return [];
  if (recordIds.length > PENDING_LOCK_LIMIT) {
    lockedError(
      `refusing to authorize an update naming more than ${PENDING_LOCK_LIMIT} records of '${objectName}' — ` +
      'the approval lock cannot check them row by row; scope the write',
    );
  }
  if (recordIds.length === 1) {
    const one = await pendingRequestFor(engine, objectName, String(recordIds[0]));
    return one ? [one] : [];
  }
  try {
    const rows = await engine.find('sys_approval_request', {
      where: { object_name: objectName, record_id: { $in: recordIds.map(String) }, status: 'pending' },
      limit: PENDING_LOCK_LIMIT + 1,
      context: { ...SYSTEM_CTX },
    } as any);
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

/**
 * Every record of `objectName` currently held by a pending approval, capped one
 * past the bound so the caller can tell "at the cap" from "over it".
 *
 * `null` means the bookkeeping could not be read at all. That reads as "no
 * lock" — deliberately the ONE fail-open left, and the pre-existing behaviour
 * of {@link pendingRequestFor}: this hook is GLOBAL over every object, so a
 * kernel where `sys_approval_request` is absent or momentarily unreadable would
 * otherwise refuse every update in the deployment. The fail-closed decisions
 * below are the ones an attacker can actually steer (a predicate they choose);
 * "is the approvals table readable" is not one of them.
 */
async function pendingRequestsForObject(
  engine: MinimalEngine,
  objectName: string,
): Promise<any[] | null> {
  try {
    const rows = await engine.find('sys_approval_request', {
      where: { object_name: objectName, status: 'pending' },
      limit: PENDING_LOCK_LIMIT + 1,
      context: { ...SYSTEM_CTX },
    } as any);
    return Array.isArray(rows) ? rows : [];
  } catch {
    return null;
  }
}

/**
 * THE lock judgement: does a pending request whose node snapshotted `config`
 * lock its target record against edits?
 *
 * `lockRecord` defaults to `true` (`ApprovalNodeConfigSchema`), so a node locks
 * unless it explicitly opted out. This is the one place that reading lives
 * (#26314): the record-lock hook below enforces it, the request row mirrors it
 * as `lock_record` (`rowFromRequest` in `approval-service.ts`), and the
 * record-anchored read ({@link recordHeldByLockingApproval}) answers it — so
 * what a client is told and what the server refuses can never drift. ⛔ Never
 * re-spell `lockRecord !== false` at a call site.
 */
export function nodeConfigLocksRecord(config: unknown): boolean {
  return (config as { lockRecord?: unknown } | null | undefined)?.lockRecord !== false;
}

/**
 * The approvals plugin's own bookkeeping objects are never locked: the hook
 * skips them with this cheap prefix test (it is a `beforeUpdate` guard, and
 * the delete linkage below excludes them at registration instead).
 */
function isApprovalBookkeepingObject(objectName: string): boolean {
  return String(objectName).startsWith('sys_approval');
}

/**
 * [#26314] Is `recordId` of `objectName` held by a LOCKING pending approval —
 * would an ordinary edit of it be refused `RECORD_LOCKED`?
 *
 * Asked exactly as the record-lock hook asks it of a by-id write: the same
 * pending-request lookup ({@link pendingRequestsForRecords}, read as SYSTEM, so
 * the bookkeeping is never narrowed by a caller's visibility) and the same
 * judgement ({@link nodeConfigLocksRecord}). What it leaves out is what belongs
 * to a WRITE, not to the record: the opening run's own writes (#3456) and a
 * write touching only the status mirror are exempt there because of who writes
 * and what, and neither is a property of the record.
 *
 * ⚠️ It answers for the record, not for a caller, and reads nothing as one.
 * Whether the asker may learn the answer — may read the record at all — is the
 * caller's question to settle first (`ApprovalService.getRecordLock`).
 */
export async function recordHeldByLockingApproval(
  engine: Pick<MinimalEngine, 'find'>,
  objectName: string,
  recordId: string,
): Promise<boolean> {
  return (await lockingRequestsForRecords(engine, objectName, [recordId])).length > 0;
}

/**
 * Is `recordId` of `objectName` a DETAIL row whose master is held by a LOCKING
 * pending approval — would an ordinary write of it be refused `RECORD_LOCKED`
 * by the detail-row lock ({@link bindDetailRowLockHook})?
 *
 * The record-anchored read's second half: a line of a locked record is locked
 * with it, so the read that tells a client "this record is locked" says so of
 * the line too, instead of offering an edit the hook then refuses. Asked as the
 * hook asks it of an update or delete of the row: the masters the row stands
 * under (every `master_detail` edge, {@link masterEdgesOf}), read off its FK
 * columns as SYSTEM, each judged by the one lookup and judgement the hook uses
 * ({@link lockingRequestsForRecords}). As with
 * {@link recordHeldByLockingApproval}, what belongs to a WRITE (the opening
 * run's own writes) is left out: it is not a property of the row.
 *
 * ⚠️ It answers for the row, not for a caller, and the FK read is SYSTEM.
 * Whether the asker may learn the answer — may read the row at all — is the
 * caller's question to settle first (`ApprovalService.getRecordLock`).
 */
export async function detailRowHeldByLockingApproval(
  engine: Pick<MinimalEngine, 'find' | 'getSchema'>,
  objectName: string,
  recordId: string,
): Promise<boolean> {
  // Asked of exactly one id, a non-empty answer is that row's: the set's member
  // is the row's id as the engine spells it back, which need not be `recordId`'s
  // spelling, so membership is never compared.
  return (await detailRowsHeldByLockingApproval(engine, objectName, [recordId])).size > 0;
}

/**
 * {@link detailRowHeldByLockingApproval} for many rows of one object at once:
 * the ids among `recordIds` that are DETAIL rows of a master held by a LOCKING
 * pending approval. One SYSTEM read of the rows' FK columns for the whole list,
 * then one lookup per `master_detail` edge for every master those rows name —
 * `1 + edges` reads whatever the list's length, never one per row — and the
 * same judgement ({@link lockingRequestsForRecords}), so a page asked at once
 * and a row asked alone cannot disagree. An object with no `master_detail`
 * edge reads nothing.
 *
 * The join is not pushed down to the database: the judgement is made in-app
 * over each request's `node_config_json` snapshot and must be the write hook's
 * own ({@link lockingRequestsForRecords}), and the id list is bounded by the
 * door's 200-id cap (`APPROVAL_RECORD_LOCKS_MAX_RECORD_IDS`), so `1 + edges`
 * bounded reads is the whole cost.
 *
 * ⚠️ Like the one-row form, it answers for the rows, not for a caller, and the
 * FK read is SYSTEM.
 */
export async function detailRowsHeldByLockingApproval(
  engine: Pick<MinimalEngine, 'find' | 'getSchema'>,
  objectName: string,
  recordIds: ReadonlyArray<string>,
): Promise<Set<string>> {
  const held = new Set<string>();
  if (recordIds.length === 0 || isApprovalBookkeepingObject(objectName)) return held;
  const edges = masterEdgesOf(engine, objectName);
  if (edges.length === 0) return held;
  const rows = await engine.find(objectName, {
    // One id keeps the by-id shape the one-row read always sent.
    where: recordIds.length === 1 ? { id: recordIds[0] } : { id: { $in: [...recordIds] } },
    fields: ['id', ...edges.map((e) => e.fk)],
    limit: recordIds.length,
    // SYSTEM_CTX's arrays are `as const` (readonly); the declared type wants mutable ones.
    context: { ...SYSTEM_CTX, positions: [], permissions: [] },
  } satisfies EngineQueryOptions);
  const found = (Array.isArray(rows) ? rows : []) as Array<Record<string, unknown>>;
  if (found.length === 0) return held;
  for (const e of edges) {
    const masterIds = Array.from(new Set(
      found.map((row) => scalarFk(row[e.fk])).filter((id): id is string => id !== null),
    ));
    if (masterIds.length === 0) continue;
    const heldMasters = new Set(
      (await lockingRequestsForRecords(engine, e.master, masterIds)).map((p) => String(p?.record_id ?? '')),
    );
    if (heldMasters.size === 0) continue;
    for (const row of found) {
      const masterId = scalarFk(row[e.fk]);
      if (masterId && heldMasters.has(masterId)) held.add(String(row.id));
    }
  }
  return held;
}

/**
 * The pending requests that hold any of `recordIds` of `objectName` under a
 * LOCKING node — the rows {@link recordHeldByLockingApproval} answers from,
 * handed back whole so a write-side caller can apply the WRITE's exemptions
 * (the opening run, #3456) per request. One lookup and one judgement
 * ({@link nodeConfigLocksRecord}) for the record-anchored read and the
 * detail-row lock below, so the two cannot disagree about "is this held".
 */
async function lockingRequestsForRecords(
  engine: Pick<MinimalEngine, 'find'>,
  objectName: string,
  recordIds: ReadonlyArray<string | number>,
): Promise<any[]> {
  if (isApprovalBookkeepingObject(objectName)) return [];
  const gating = await pendingRequestsForRecords(engine, objectName, recordIds);
  return gating.filter((pending) => nodeConfigLocksRecord(parseJson<unknown>(pending?.node_config_json, {})));
}

/**
 * {@link recordHeldByLockingApproval} for many records of one object at once:
 * the ids among `recordIds` held by a LOCKING pending approval. One
 * pending-request lookup for the whole list and the same judgement, so a page
 * asked at once and a record asked alone cannot disagree.
 *
 * ⚠️ Like the one-record form, it answers for the records, not for a caller.
 */
export async function recordsHeldByLockingApproval(
  engine: Pick<MinimalEngine, 'find'>,
  objectName: string,
  recordIds: ReadonlyArray<string>,
): Promise<Set<string>> {
  const held = await lockingRequestsForRecords(engine, objectName, recordIds);
  return new Set(held.map((pending) => String(pending?.record_id ?? '')));
}

// ── The hold through a passage (ADR-0162 D5 "the hold", Execution item 8) ──
//
// A passage is the time from a step's decision until the next request of the
// approval opens on the record, or until the approval is over. No request is
// pending in it, so the three pending reads above see nothing. On an object
// that declares `closedStates` the write side also reads the requests that
// carry the mark (`unjudged_since`): a decision of an approval the check
// stamped, whose sequel nobody has judged yet. Such a request holds its record
// and the record's direct `master_detail` lines as a pending request under a
// locking node does, with the passes D5 gives the hold:
//
//  - the platform's own system context, and a caller's write that carries only
//    the mirror field (the record lock's own caller-level passes). A system
//    context an app's automation writes in is none of the platform's. It has a
//    rule of its own, beside D5's: held here from the decision until the outcome
//    is on the record, whatever field it writes (`app-automation-hold.ts`);
//  - a write that carries a run of the approval: its root run is the one the
//    request records (`flowRootRunId`, ADR-0162 Execution item 7), or it is
//    one of the runs the request names;
//  - a write that carries a run of an approval that opened after the marked
//    request and is not over: the older outcome waits for that approval, not
//    the other way round;
//  - the revise window: the hold stands only while the marked request is the
//    approval's latest on the record, so a later returned request (its revise
//    window), a later pending one (the pending lock's own rules) or an
//    approval marked abandoned ends it, also where a mark was left behind;
//  - the record's own delete, which this `beforeUpdate` guard never sees.
//
// A passage does not ask the node's `lockRecord`: the hold is the promise of
// `closedStates`, not a node's choice. The approvals-family read
// (`getRecordLock`, {@link recordHeldByLockingApproval} and its siblings) is
// not touched and answers for a pending request only, as published.

/** The key the approval's judgement leaves on a request's snapshot when it abandons the approval. */
export const ABANDONED_SNAPSHOT_KEY = '__abandoned';
/** The key it leaves on the latest request of an approval whose outcome is on the record and whose flow a newer approval stopped. */
export const FLOW_STOPPED_SNAPSHOT_KEY = '__flowStopped';

/** Whether `row` carries the mark: it was decided, and what follows is not judged yet. */
function carriesMark(row: any): boolean {
  return row?.unjudged_since != null && row.unjudged_since !== '';
}

/** Whether `row`'s snapshot says its approval was abandoned, or is over and only its flow was stopped: a mark of it holds nothing. */
function snapshotAbandoned(row: any): boolean {
  const snapshot = parseJson<Record<string, unknown>>(row?.node_config_json, {});
  return snapshot[ABANDONED_SNAPSHOT_KEY] !== undefined || snapshot[FLOW_STOPPED_SNAPSHOT_KEY] !== undefined;
}

/**
 * Whether `objectName` declares `closedStates` with at least one closed value,
 * read from the registry the engine validates writes against. A registry that
 * cannot answer reads as "declares none", the same degradation the pending
 * lock makes for bookkeeping it cannot read: this guard is global over every
 * object.
 */
export function declaresClosedStates(engine: Pick<MinimalEngine, 'getSchema'>, objectName: string): boolean {
  let closed: unknown;
  try {
    closed = engine.getSchema?.(objectName)?.closedStates;
  } catch {
    return false;
  }
  if (!closed || typeof closed !== 'object' || Array.isArray(closed)) return false;
  return Object.values(closed as Record<string, unknown>).some((v) => Array.isArray(v) && v.length > 0);
}

/**
 * The marked requests on `recordIds` of `objectName` (or on any record of it,
 * for `null`), where the object declares `closedStates`. A read that fails
 * answers none, like {@link pendingRequestsForRecords}.
 */
export async function passageRequestsFor(
  engine: Pick<MinimalEngine, 'find' | 'getSchema'>,
  objectName: string,
  recordIds: ReadonlyArray<string | number> | null,
): Promise<any[]> {
  if (isApprovalBookkeepingObject(objectName) || !declaresClosedStates(engine, objectName)) return [];
  if (recordIds !== null && recordIds.length === 0) return [];
  const where: Record<string, unknown> = { object_name: objectName, unjudged_since: { $null: false } };
  if (recordIds !== null) {
    where.record_id = recordIds.length === 1 ? String(recordIds[0]) : { $in: recordIds.map(String) };
  }
  try {
    const rows = await engine.find('sys_approval_request', {
      where, limit: PENDING_LOCK_LIMIT + 1, context: { ...SYSTEM_CTX },
    });
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

function writerRunsOf(ctx: any): WriterRuns {
  const provenance = ctx?.provenance as { flowRunId?: unknown; flowRootRunId?: unknown } | undefined;
  const run = typeof provenance?.flowRunId === 'string' && provenance.flowRunId ? provenance.flowRunId : undefined;
  const root = run && typeof provenance?.flowRootRunId === 'string' && provenance.flowRootRunId
    ? provenance.flowRootRunId
    : undefined;
  return { ...(run ? { run } : {}), ...(root ? { root } : {}) };
}

/**
 * Whether the write is made by a run of the approval `marked` belongs to: its
 * tree's root run is the one the request records, or the run is one the
 * request names (the run that opened it, the root run, the run that carries
 * its record).
 */
function writesAsApprovalRun(marked: any, writer: WriterRuns): boolean {
  if (!writer.run) return false;
  const root = marked?.root_run_id ? String(marked.root_run_id) : '';
  if (root && writer.root === root) return true;
  return [marked?.flow_run_id, marked?.root_run_id, marked?.record_run_id]
    .some((id) => id != null && id !== '' && String(id) === writer.run);
}

/**
 * Whether `marked`'s approval is still in the passage its decision began: the
 * request is the approval's latest on its record, carries the mark, and the
 * approval was not abandoned. A read that fails holds: a mark is known to
 * stand.
 */
export async function approvalInPassage(engine: Pick<MinimalEngine, 'find'>, marked: any): Promise<boolean> {
  if (!carriesMark(marked) || snapshotAbandoned(marked)) return false;
  if (!marked?.root_run_id) return true;
  let rows: any[];
  try {
    const found = await engine.find('sys_approval_request', {
      where: { root_run_id: marked.root_run_id, object_name: marked.object_name, record_id: marked.record_id },
      fields: ['id', 'status', 'created_at', 'unjudged_since', 'node_config_json'],
      limit: 500, context: { ...SYSTEM_CTX },
    });
    rows = Array.isArray(found) ? found : [];
  } catch {
    return true;
  }
  if (rows.some(snapshotAbandoned)) return false;
  const at = (r: any): number => {
    const t = new Date(r?.created_at ?? '').getTime();
    return Number.isFinite(t) ? t : Number.NEGATIVE_INFINITY;
  };
  const latest = rows.reduce<any>((best, r) => (best === undefined || at(r) > at(best) ? r : best), undefined);
  if (!latest) return true;
  // Two requests opened in the same instant: one that is not marked (pending
  // or returned) is the newer state of the approval.
  const tied = rows.filter((r) => at(r) === at(latest));
  return tied.every(carriesMark);
}

/**
 * Whether the write is made by a run of an approval that opened on the record
 * after `marked` did and is not over: a request of it is open, or its newest
 * one was decided and is not judged yet. One that was recalled, cancelled,
 * abandoned or judged is over. A read that fails answers no.
 */
async function writesAsNewerApproval(engine: Pick<MinimalEngine, 'find'>, marked: any, writer: WriterRuns): Promise<boolean> {
  if (!writer.run) return false;
  let rows: any[];
  try {
    const found = await engine.find('sys_approval_request', {
      where: { object_name: marked.object_name, record_id: marked.record_id },
      fields: ['id', 'status', 'created_at', 'unjudged_since', 'node_config_json', 'flow_run_id', 'root_run_id', 'record_run_id'],
      orderBy: [{ field: 'created_at', order: 'desc' }], limit: 500, context: { ...SYSTEM_CTX },
    });
    rows = Array.isArray(found) ? found : [];
  } catch {
    return false;
  }
  const since = new Date(marked?.created_at ?? '').getTime();
  const newer = rows.filter((r) => writesAsApprovalRun(r, writer) && new Date(r?.created_at ?? '').getTime() > since);
  if (newer.length === 0 || newer.some(snapshotAbandoned)) return false;
  const [newest] = newer;
  return newest.status === 'returned' || newer.some((r) => r.status === 'pending')
    || ((newest.status === 'approved' || newest.status === 'rejected') && carriesMark(newest));
}

/**
 * The hold's judgement of one marked request against one write: `true` where
 * the write is refused. `changedFields` is the update's changed fields for the
 * record itself, where a write that carries only the mirror field passes, and
 * so does a run of a newer approval; a line write passes no field, and is held
 * against that run too. `automation` is set where an app's automation writes as
 * the system: it is held from a decision until the outcome is on the record,
 * the mirror field included (`app-automation-hold.ts`).
 */
async function passageHoldsAgainst(
  engine: Pick<MinimalEngine, 'find' | 'getSchema'>,
  marked: any,
  writes: WriterRuns,
  changedFields?: readonly string[],
  automation?: AutomationWrite,
): Promise<boolean> {
  const writer = automation ? runsBehind(marked, automation, writes, !!changedFields) : writes;
  if (writer === 'passes' || writesAsApprovalRun(marked, writer)) return false;
  if (automation && (!wasDecided(marked) || await outcomeIsOnRecord(engine, marked, SYSTEM_CTX))) return false;
  if (changedFields && !automation) {
    const mirror = parseJson<any>(marked?.node_config_json, {})?.approvalStatusField;
    if (typeof mirror === 'string' && mirror && changedFields.every((f) => f === mirror)) return false;
  }
  if (!(await approvalInPassage(engine, marked))) return false;
  return !changedFields || !(await writesAsNewerApproval(engine, marked, writer));
}

/**
 * Narrow `candidates` (pending requests) to the ones whose record the caller's
 * predicate actually matches — asked of the engine as an intersection, so the
 * query is bounded by the number of LOCKED rows, not by the update's match set.
 *
 * A failure here fails CLOSED: we know some record of this object is locked and
 * we could not prove the write misses it.
 */
async function narrowToMatchedRecords(
  engine: MinimalEngine,
  objectName: string,
  where: unknown,
  candidates: any[],
): Promise<any[]> {
  const lockedIds = candidates.map((c) => String(c?.record_id ?? ''));
  let rows: any[];
  try {
    rows = await engine.find(objectName, {
      where: { $and: [where, { id: { $in: lockedIds } }] },
      fields: ['id'],
      limit: lockedIds.length,
      context: { ...SYSTEM_CTX },
    } as any);
  } catch (err) {
    lockedError(
      `cannot determine which rows a predicate update on '${objectName}' would touch ` +
      `(${(err as Error)?.message ?? String(err)}); ${candidates.length} record(s) of it carry a pending ` +
      'approval, so the write is refused',
    );
  }
  const matched = new Set((Array.isArray(rows) ? rows : []).map((r: any) => String(r?.id)));
  return candidates.filter((c) => matched.has(String(c?.record_id ?? '')));
}

/**
 * [#38841] The id a by-id write names, in the writer's spelling AND the
 * stored row's.
 *
 * The engine's by-id update reads the row it is about to write before the
 * before-phase hooks, and binds it as `previous` (it refuses a missing row
 * first, so a by-id `beforeUpdate` always has one). A driver can match that
 * row more loosely than the request table's `record_id` text match: a numeric
 * key asked as `"07"`, or a case-insensitive collation. Looked up by the
 * writer's spelling alone, such a write reaches a held row the lookup says is
 * free. So the stored row's id is asked too, beside the writer's: a request
 * filed under either spelling holds the write, and none is dropped.
 * Anything but a single scalar id is left as {@link asIdList} reads it.
 */
function byIdAsStored(ctx: any): Array<string | number> | null {
  const asked = asIdList(ctx?.input?.id);
  if (!asked || asked.length !== 1) return asked;
  const stored = (ctx?.previous as Record<string, unknown> | undefined)?.id;
  if ((typeof stored !== 'string' && typeof stored !== 'number') || stored === '') return asked;
  return String(stored) === String(asked[0]) ? asked : [asked[0], stored];
}

/**
 * The pending requests gating the rows THIS write would touch.
 *
 * Four shapes, cheapest first:
 *   - `input.id` (engine's scalar by-id fast path) → that record only. The
 *     driver updates by primary key, so the rest of `where` never narrows it —
 *     narrowing here would be a fail-open.
 *   - predicate naming ids only (`{ id: { $in: [...] } }`) → those records.
 *   - predicate with other keys → the object's locked records, intersected with
 *     the predicate.
 *   - no predicate at all (`updateMany` over the whole table) → every locked
 *     record of the object.
 *
 * With `passageOnly` the pending requests are not asked: only the marked ones
 * of a passage gate the write.
 */
async function gatingRequests(
  engine: MinimalEngine,
  ctx: any,
  objectName: string,
  passageOnly: boolean,
): Promise<any[]> {
  const byId = byIdAsStored(ctx);
  if (byId) {
    const pending = passageOnly ? [] : await pendingRequestsForRecords(engine, objectName, byId);
    return withPassage(pending, await passageRequestsFor(engine, objectName, byId));
  }

  // Predicate write. `where` is canonical here: the engine folds the `filter`
  // alias into it before hooks run (PD #12 — no consumer-side `?? filter`).
  const rawWhere = (ctx?.input?.options as any)?.where;
  const hasWhere = rawWhere !== undefined && rawWhere !== null;
  const whereObj = hasWhere && typeof rawWhere === 'object' && !Array.isArray(rawWhere)
    ? rawWhere as Record<string, unknown>
    : null;

  const namedIds = whereObj ? asIdList(whereObj.id) : null;
  const pending = passageOnly ? [] : namedIds
    ? await pendingRequestsForRecords(engine, objectName, namedIds)
    : await pendingRequestsForObject(engine, objectName);
  // [ADR-0162 D5, "the hold"] The marked requests of a passage, on an object
  // that declares `closedStates`, are candidates beside the pending ones.
  const passage = await passageRequestsFor(engine, objectName, namedIds);
  if (pending === null && passage.length === 0) return [];   // bookkeeping unreadable — see the note above
  const candidates = withPassage(pending ?? [], passage);
  if (candidates.length === 0) return [];      // nothing locked in reach
  if (candidates.length > PENDING_LOCK_LIMIT) {
    lockedError(
      `refusing a predicate update on '${objectName}': more than ${PENDING_LOCK_LIMIT} of its records carry a ` +
      'pending approval, so the lock cannot decide row by row; scope the write to the rows you mean',
    );
  }
  // No predicate → the write touches every row, so every locked row is in reach.
  if (!hasWhere) return candidates;
  // The predicate was exactly the id list we already resolved against.
  if (namedIds && whereObj && Object.keys(whereObj).every((k) => k === 'id')) return candidates;
  return narrowToMatchedRecords(engine, objectName, rawWhere, candidates);
}

/** `pending` and then the marked requests of `passage` that are not among them. */
function withPassage(pending: any[], passage: any[]): any[] {
  if (passage.length === 0) return pending;
  const seen = new Set(pending.map((r) => String(r?.id ?? '')));
  return [...pending, ...passage.filter((r) => !seen.has(String(r?.id ?? '')))];
}

/**
 * Bind the global record-lock hook. Caller is responsible for calling
 * {@link unbindAllHooks} first if re-binding.
 *
 * `fieldVisibility` resolves the field-visibility authority the refusal's title
 * is narrowed by (#23618) — lazily, per refusal, because the security plugin may
 * start after this one. Absent, or resolving nothing, the title is served as
 * before, exactly as the payload snapshot is (`resolveReadableSnapshotFields`);
 * resolving a source that has no answer for the writer, no title is served.
 *
 * `i18nService` resolves the deployment's `i18n` service the refusal is worded
 * with in the writer's locale — the object's translated label and the
 * `errors.record_locked*` override (see {@link refusalLocalization}). Absent,
 * the sentence is still the catalog's, in the writer's locale.
 */
export function bindApprovalLockHook(
  engine: MinimalEngine,
  logger?: MinimalLogger,
  fieldVisibility?: () => FieldVisibilitySource | undefined,
  i18nService?: () => ReaderLabelI18n | undefined,
): void {
  engine.registerHook('beforeUpdate', async (ctx: any) => {
    const object = (ctx?.object ?? ctx?.objectName) as string | undefined;
    // No object name (shouldn't happen) → skip.
    if (!object) return;
    // Our own bookkeeping objects hold no record, but an app's automation does not write a request.
    if (isApprovalBookkeepingObject(object)) {
      assertNotAppAutomationRequestWrite(engine, ctx, () => refusalLocalization(ctx, i18nService).locale);
      return;
    }

    const data = (ctx?.input?.data ?? {}) as Record<string, unknown>;
    const changedFields = Object.keys(data).filter((k) => k !== 'id' && k !== 'updated_at');
    if (changedFields.length === 0) return;

    // ── Caller-level exemptions. Row-independent, so they are decided once,
    // before any row is resolved — and they hold identically for a by-id and a
    // predicate write (#4778: an exemption that only survives on one path turns
    // a fail-open into a false-positive).

    // Allow the platform's own writes (the status mirror from the approvals
    // service, etc). A system write of an app's automation is held through a
    // passage, and by nothing else (`app-automation-hold.ts`).
    const automation = automationWriteOf(engine, ctx);
    if ((ctx?.session as any)?.isSystem && !automation) return;

    // NOTE (#4839): there is deliberately NO admin exemption here. A privileged
    // admin releases a locked record through the audited #3424 rescue path
    // (recall / reject / reassign, gated by `isOverrideActor`), not by editing
    // the record while its approval is live. See the module docstring.

    // ── Which rows does this write touch, and which of them are locked?
    const gating = await gatingRequests(engine, ctx, object, !!automation);
    if (gating.length === 0) return;

    // The run that OPENED this approval may still write its own target record
    // (#3456). Without this the lock cannot tell "the run that owns this pending
    // request" from "an unrelated user edit", so a flow that touches the record
    // between opening the approval and the decision — or a manual `resume` with
    // no decision — dies on its own `RECORD_LOCKED` and leaves the record locked
    // behind it.
    //
    // Keyed on run identity, NOT on elevation: a `runAs:'user'` run must stay
    // RLS-scoped, so widening it to `isSystem` would be the wrong tool. The
    // automation engine stamps `flowRunId` into the server-built ExecutionContext
    // (never client-supplied, like `isSystem`) and it grants nothing by itself —
    // the only write it permits is to the one record this very run already holds
    // a pending request against.
    //
    // Read off `provenance`, not `session`: provenance says WHAT produced the
    // write, and a run can own its writes while resolving no principal at all.
    // A schedule-triggered run is exactly that — it reaches here with NO
    // session, and that shape is the one that used to die on its own lock
    // (#3712).
    const writerRun = (ctx?.provenance as any)?.flowRunId;
    const writer = writerRunsOf(ctx);

    // Per-row verdict: the write is refused as soon as ONE touched record is
    // locked against it. Each request carries its own snapshotted policy, so a
    // multi-row write spanning two approvals is judged by each of them.
    for (const pending of gating) {
      if (pending?.status !== 'pending') {
        // [ADR-0162 D5, "the hold"] A marked request of a passage: held
        // whatever its node's `lockRecord`, with the hold's own passes.
        if (!(await passageHoldsAgainst(engine, pending, writer, changedFields, automation))) continue;
      } else {
        if (writerRun && pending?.flow_run_id && String(writerRun) === String(pending.flow_run_id)) continue;

        const config = parseJson<any>(pending?.node_config_json, {});
        if (!nodeConfigLocksRecord(config)) continue;

        // Allow when every changed field is the approval status mirror.
        const mirror = config?.approvalStatusField;
        if (typeof mirror === 'string' && mirror && changedFields.every((f) => f === mirror)) continue;
      }

      // ── The one END-USER sentence of the four (#18153) ─────────────
      // See the module docstring. The id and the API name are not deleted —
      // they move to the console, which is where a support path reads them
      // and where a screen recording does not.
      const recordId = String(pending?.record_id ?? '');
      let schema: unknown;
      try { schema = engine.getSchema?.(object); } catch { /* registry unavailable — label degrades */ }
      const declaredLabel = typeof (schema as any)?.label === 'string' && (schema as any).label
        ? String((schema as any).label)
        : undefined;
      // The sentence is in the writer's locale, and so is the label it names:
      // the translated `objects.<object>.label` when the pack carries one, else
      // the declared label. ⛔ Never the API name. [#35384] The engine hands
      // the label its served definition and packaged base, as `/meta` reads them.
      const { locale, service, translate } = refusalLocalization(ctx, i18nService);
      const objectLabel = readerLabelsFor(service, locale, engine)?.objectLabel(object) ?? declaredLabel;
      // `previous` is the pre-image the engine already read for THIS row; it is
      // used only when it really is the row this pending request names, so a
      // dispatch that ever carried a different row cannot title the wrong
      // record. No fallback read — see the module docstring.
      const previous = ctx?.previous as Record<string, unknown> | undefined;
      const previousId = previous ? String(previous.id ?? previous._id ?? '') : '';
      const record = previousId && previousId === recordId ? previous : undefined;
      // [#23618] …and it is the row as STORED, narrowed by no caller's
      // field-level security, while this sentence is served to the WRITER. So
      // the title is picked from it AS SERVED to the writer: the served-fields
      // answer the approval inbox narrows its titles and snapshots by (readable,
      // and not masked for this caller), asked with the writer's own envelope.
      // A display field the writer may not be served gives no title, and the
      // sentence degrades to the label — ⛔ never to the id. An installed
      // source with no answer for the writer (none for the object, or it
      // throws) serves no field here: no title nobody vetted.
      const asServed = record
        ? servedUnder(record, await resolveReadableSnapshotFields(
          fieldVisibility?.(), object, writerEnvelope(ctx), logger,
        )) as Record<string, unknown> | undefined
        : undefined;

      logger?.info?.(
        `[approvals] update refused RECORD_LOCKED: record '${recordId}' of '${object}' ` +
        (pending?.status === 'pending'
          ? `is held by pending approval request '${String(pending?.id ?? '')}'`
          : `is held between two steps of its approval, after the decision of request '${String(pending?.id ?? '')}'`),
      );
      const sentence = automation
        ? heldForAutomationText(objectLabel, locale)
        : recordLockRefusal(objectLabel, recordTitleOf(schema, asServed, recordId), locale, translate);
      lockedError(sentence, sentence);
    }
    // [#46908] A recompute of a roll-up passes the lock (`recomputesRollUps`).
  }, { packageId: APPROVALS_HOOK_PACKAGE, priority: 50, settledRollUps: true });

  logger?.info?.('[approvals] record-lock hook bound');
}

/**
 * One master-detail edge of a detail object: the `master_detail` field on the
 * DETAIL and the master object it names (ADR-0035 — the field is the single
 * declaration point of the relationship).
 */
interface MasterEdge {
  fk: string;
  master: string;
}

/**
 * The master-detail edges of `objectName`, read off its registered schema — an
 * in-memory registry read, no I/O, resolved at write time so a schema the boot
 * registers after this plugin binds is still seen (AGENTS.md, startup registry
 * reads).
 *
 * EVERY `master_detail` field counts, not only "the" parent: a junction with
 * two masters is a detail row of each, and a lock on either master holds it.
 * `reference` is the canonical key; the rejected `referenceTo` alias is read
 * too, for the reason `@objectstack/objectql`'s `resolveMasterDetailRelation`
 * gives — a raw `registerObject` skips Zod, and an unread spelling here would
 * be a lock that silently does not apply.
 */
export function masterEdgesOf(engine: Pick<MinimalEngine, 'getSchema'>, objectName: string): MasterEdge[] {
  let schema: any;
  try { schema = engine.getSchema?.(objectName); } catch { return []; }
  const fields = schema?.fields;
  if (!fields || typeof fields !== 'object') return [];
  const edges: MasterEdge[] = [];
  for (const [name, def] of Object.entries(fields as Record<string, any>)) {
    if (!def || def.type !== 'master_detail') continue;
    const master = typeof def.reference === 'string' && def.reference
      ? def.reference
      : (typeof def.referenceTo === 'string' && def.referenceTo ? def.referenceTo : undefined);
    if (!master || isApprovalBookkeepingObject(master)) continue;
    edges.push({ fk: def.name ?? name, master });
  }
  return edges;
}

/**
 * The one relation through which the engine's cascade can delete a row of
 * `objectName`, when it is one of `edges` — else `undefined`.
 *
 * Cascade-capable as the engine's cascade planning resolves it: a
 * `master_detail` field unless it declares `deleteBehavior: 'restrict'`, and
 * any other field that declares `deleteBehavior: 'cascade'`. Counted wide on
 * purpose: a field miscounted as cascade-capable only withholds the
 * cascade-leg yield ({@link bindDetailRowLockHook}), so the error direction is
 * a refusal, never a held line removed by another record's delete.
 */
function soleCascadeEdgeOf(
  engine: Pick<MinimalEngine, 'getSchema'>,
  objectName: string,
  edges: ReadonlyArray<MasterEdge>,
): MasterEdge | undefined {
  let schema: any;
  try { schema = engine.getSchema?.(objectName); } catch { return undefined; }
  const fields = schema?.fields;
  if (!fields || typeof fields !== 'object') return undefined;
  const cascading = Object.entries(fields as Record<string, any>)
    .filter(([, def]) => !!def && (def.type === 'master_detail'
      ? def.deleteBehavior !== 'restrict'
      : def.deleteBehavior === 'cascade'))
    .map(([name, def]) => String(def.name ?? name));
  if (cascading.length !== 1) return undefined;
  return edges.find((e) => e.fk === cascading[0]);
}

/**
 * Is `handle` the handle of a unit of work that is still OPEN — one the
 * engine's write path would write a cascade leg into, and roll back with the
 * record's own delete?
 *
 * The engine's write path treats the handle of a unit that has already closed
 * (a run detached from its dispatch's unit — an `async: true` after-hook — or a
 * caller holding a handle past its unit) as no handle at all, and writes
 * unenrolled. So a handle present on the context is not enough: it must be one
 * the engine does not report closed (`isClosedUnitHandle`, the predicate its
 * write path reads). An engine that cannot answer the question answers "not
 * open": the yield is withheld, never granted on a guess.
 */
function inOpenUnit(engine: Pick<MinimalEngine, 'isClosedUnitHandle'>, handle: unknown): boolean {
  if (handle === undefined || handle === null) return false;
  if (typeof engine.isClosedUnitHandle !== 'function') return false;
  try {
    return engine.isClosedUnitHandle(handle) === false;
  } catch {
    return false;
  }
}

/** A scalar foreign-key value, or `null` for an empty or non-scalar one. */
export function scalarFk(value: unknown): string | null {
  if (typeof value === 'string') return value ? value : null;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

/**
 * A supplied FK value that names SOMETHING but not as a scalar id — an object
 * such as `{ id }`, or an array. The guard cannot tell which master it names
 * and does not rely on a later step unwrapping it, so the write is judged as
 * unresolved (fail closed), never as touching no master (L1-a R2, #35755).
 */
function unscalarFk(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return false;
  return scalarFk(value) === null;
}

/** The table an approval request is stored in. */
const REQUEST_TABLE = 'sys_approval_request';

/**
 * [#46215] The records each open short transaction has created, so the
 * detail-row lock need not ask whether an approval holds one of them.
 *
 * Until the commit nobody else can see such a record, so only work of the same
 * transaction could have opened a request on it. Whether it wrote any is asked
 * of the transaction itself, which sees every statement it sends, by whatever
 * path (`mayHaveWritten`); a transaction that cannot say is taken to have. A
 * record whose id the caller named is not noted: a request may be left from a
 * record that had it before.
 */
class RecordsMadeInUnit {
  /** Kept per engine: a middleware cannot be taken back, and the hooks are bound again when the flows change. */
  private static readonly ofEngine = new WeakMap<object, RecordsMadeInUnit>();
  private readonly made = new WeakMap<object, Set<string>>();

  static of(engine: MinimalEngine): RecordsMadeInUnit {
    let found = this.ofEngine.get(engine);
    if (!found) {
      found = new RecordsMadeInUnit();
      this.ofEngine.set(engine, found);
      found.watch(engine);
    }
    return found;
  }

  private watch(engine: MinimalEngine): void {
    engine.registerMiddleware?.(async (op, next) => {
      const unit = op?.operation === 'insert' ? op.context?.transaction ?? openTransactionOf(engine) : undefined;
      if (!canTellWrites(unit)) return next();
      const rows: any[] = Array.isArray(op.data) ? op.data : [op.data];
      const named = rows.some((row) => row?.id !== undefined && row?.id !== null);
      await next();
      if (named) return;
      const made = this.made.get(unit) ?? new Set<string>();
      this.made.set(unit, made);
      for (const row of Array.isArray(op.result) ? op.result : [op.result]) {
        const id = scalarFk(row?.id);
        if (id) made.add(JSON.stringify([op.object, id]));
      }
    });
  }

  /** Was this record created in `unit`, and can no approval request be on it yet? */
  free(unit: unknown, object: string, id: string): boolean {
    return canTellWrites(unit) && this.made.get(unit)?.has(JSON.stringify([object, id])) === true && !unit.mayHaveWritten(REQUEST_TABLE);
  }
}

/** A short transaction of `@objectstack/driver-turso`, read structurally. */
const canTellWrites = (unit: unknown): unit is { mayHaveWritten(table: string): boolean } =>
  isHolder(unit) && typeof (unit as { mayHaveWritten?: unknown }).mayHaveWritten === 'function';

const isHolder = (value: unknown): value is object => typeof value === 'function' || (typeof value === 'object' && value !== null);

/** How long the detail-row lock goes by an answer "nothing holds this master", counted from its question. */
const FREE_MASTER_KEPT_MS = 250;

/**
 * Bind the DETAIL-ROW lock (ruling A on the record-page edit card,
 * 「一起锁」): while a master record is held by a LOCKING pending approval, its
 * master-detail rows refuse insert, update and delete with `RECORD_LOCKED`, and
 * a restore from the recycle bin as they refuse an insert.
 * The approver decides "this record with its lines"; lines that move during the
 * decision change what is being decided.
 *
 * ## Which masters a write touches
 *
 *   - insert → the master each `master_detail` FK of the new row names;
 *   - restore → the same, of the row that comes back. The rows of one entry are
 *     judged before any of them is written, so one refused row keeps the entry
 *     in the bin whole;
 *   - update → the master the row stands under now (`previous`) AND, when the
 *     write sets the FK, the master it moves to — a reparent is checked at both
 *     ends, so a line can be neither pulled out of nor pushed into a locked
 *     record;
 *   - delete → the master the row stands under (`previous`).
 *
 * The engine binds `previous` on every by-id and predicate update/delete
 * before the `before*` hooks run (ADR-0058 Addendum II, per-row dispatch).
 * A dispatch that names a row but carries no pre-image reads the FK columns of
 * that row as SYSTEM (the #4630 rule: a row the caller cannot read is still a
 * row they must not write). A dispatch that names no row at all — a whole
 * predicate write handed over in one call — fails CLOSED whenever any record
 * of a master object is held by a locking approval: "we could not tell which
 * rows" is never read as "no locked row is touched".
 *
 * ## One question for the lines of one master (#45704)
 *
 * The lines of one save nearly always stand under one master, so the answer
 * "nothing holds this master against this writer" serves the lines after it as
 * well. It is kept on the open transaction the write runs in, else on the one
 * engine call (`dispatch.scope`), and never for another. It serves for
 * {@link FREE_MASTER_KEPT_MS}, so an approval another person opens while the
 * save runs is met that much later at most. A write of any approval request
 * through this engine drops every kept answer, so one opened or decided inside
 * the same transaction is met by the next line. A master that IS held is asked
 * about by every line: a refusal never outlives its approval. A master created
 * in the same transaction is not asked about ({@link RecordsMadeInUnit}).
 *
 * ## Exemptions — the record lock's own, carried over
 *
 *   - the platform's own SYSTEM session (engine self-writes, seeds, the
 *     approvals service). A system session an app's automation writes in passes
 *     while a request is pending, and is held through a passage
 *     (`app-automation-hold.ts`);
 *   - the run that OPENED the request (`provenance.flowRunId`, #3456 / #3712):
 *     it may keep writing under the record it holds the request against, so a
 *     flow that adjusts the lines between opening the approval and the
 *     decision does not die on its own lock.
 *
 * There is no admin exemption, for the reason the module docstring gives.
 * The status-mirror exemption has no analogue: it is about a field of the
 * master itself.
 *
 * ## Deleting the locked master itself — the cascade leg yields
 *
 * Deleting a record while its approval is pending is not refused: the delete
 * lands and its pending request is cancelled ({@link bindRecordDeleteCancelHook},
 * #13568, whose ruling vetoed "forbid delete while pending"). A `master_detail`
 * cascades, so that delete removes the lines too, as the CALLER, through this
 * hook; refusing those legs would make a locked record with lines undeletable.
 * So a delete the engine's cascade issued (`ctx.referentialCascadeDelete`, the
 * declared marker) yields on the edge it can only have come through: when the
 * detail object's ONE cascade-capable relation ({@link soleCascadeEdgeOf}) is
 * the `master_detail` edge to the held master, the record being deleted is
 * that master. Any other shape — a junction under two cascading masters, a
 * `lookup` that also declares `cascade` — cannot name its cascade's source, so
 * the leg is judged as a hand delete and refused: deleting a DIFFERENT record
 * never takes a held record's line with it.
 *
 * The yield also needs the delete to run inside an OPEN unit of work: a
 * `ctx.transaction` handle the engine does not report closed
 * ({@link inOpenUnit}), such as the one its atomic cascade opens. Without one —
 * a datasource that declares `supports.transactionsUnsupported`, a cascade the
 * engine splits across datasources, or a handle whose unit already closed (an
 * `async: true` after-hook's run) — each leg lands on its own, so
 * a later refusal of the record's own delete (a `restrict` row met after the
 * lines were removed) would leave the record held, its request pending and its
 * lines gone. There the leg is refused, and so the held record's delete is
 * refused `RECORD_LOCKED`, whole.
 *
 * One more shape is the yield's by construction: when the held record is itself
 * a `master_detail` child, deleting ITS master removes the held record (its own
 * edge is to an unheld master) and, through that record's own delete, its lines
 * — and the delete-cancel linkage cancels its request.
 *
 * ## The refusal
 *
 * The END-USER sentence of the record lock ({@link recordLockRefusal}), naming
 * the MASTER — the record that is locked, and the reason this line cannot
 * change. No title: the master row is not read on the deny path (the module
 * docstring's rule), so the sentence takes its label-only degradation.
 */
export function bindDetailRowLockHook(
  engine: MinimalEngine,
  logger?: MinimalLogger,
  i18nService?: () => ReaderLabelI18n | undefined,
): void {
  /** Per open transaction or engine call: until when each master is taken to be free. */
  let freeMasters = new WeakMap<object, Map<string, number>>();
  const madeInUnit = RecordsMadeInUnit.of(engine);
  const forgetFreeMasters = () => { freeMasters = new WeakMap(); };

  const guard = (event: 'insert' | 'update' | 'delete' | 'restore') => async (ctx: any) => {
    const object = (ctx?.object ?? ctx?.objectName) as string | undefined;
    if (!object || isApprovalBookkeepingObject(object)) return;
    const edges = masterEdgesOf(engine, object);
    if (edges.length === 0) return;
    const automation = automationWriteOf(engine, ctx);
    if ((ctx?.session as any)?.isSystem && !automation) return;

    const data = (ctx?.input?.data ?? {}) as Record<string, unknown>;
    // An update that changes nothing writes nothing (the record lock's own rule).
    if (event === 'update' && Object.keys(data).filter((k) => k !== 'id' && k !== 'updated_at').length === 0) return;

    // The masters this write touches, per edge.
    const touched: Array<{ master: string; id: string }> = [];
    let unresolved = false;
    if (event === 'insert' || event === 'restore') {
      for (const e of edges) {
        const id = scalarFk(data[e.fk]);
        if (id) touched.push({ master: e.master, id });
        else if (unscalarFk(data[e.fk])) unresolved = true;
      }
    } else {
      let previous = ctx?.previous as Record<string, unknown> | undefined;
      const rowId = asIdList(ctx?.input?.id);
      if (!previous && rowId && rowId.length === 1) {
        try {
          const rows = await engine.find(object, {
            where: { id: rowId[0] },
            fields: ['id', ...edges.map((e) => e.fk)],
            limit: 1,
            // SYSTEM_CTX's arrays are `as const` (readonly); the declared type wants mutable ones.
            context: { ...SYSTEM_CTX, positions: [], permissions: [] },
          } satisfies EngineQueryOptions);
          previous = Array.isArray(rows) && rows[0] ? rows[0] : undefined;
        } catch {
          previous = undefined;
        }
      }
      if (!previous) unresolved = true;
      // A cascade leg of the held master's OWN delete yields on that one edge
      // (see "Deleting the locked master itself" above); every other edge of the
      // row is still judged. Only inside an OPEN unit: without one the legs land
      // one by one, and a later refusal of the record's own delete would leave
      // the record held with its lines gone.
      const cascadeSource = event === 'delete' && ctx?.referentialCascadeDelete === true
        && inOpenUnit(engine, ctx?.transaction)
        ? soleCascadeEdgeOf(engine, object, edges)
        : undefined;
      for (const e of edges) {
        const before = previous ? scalarFk(previous[e.fk]) : null;
        if (before && e !== cascadeSource) touched.push({ master: e.master, id: before });
        if (event === 'update' && Object.prototype.hasOwnProperty.call(data, e.fk)) {
          const after = scalarFk(data[e.fk]);
          if (after && after !== before) touched.push({ master: e.master, id: after });
          else if (unscalarFk(data[e.fk])) unresolved = true;
        }
      }
    }

    const writerRun = (ctx?.provenance as any)?.flowRunId;
    const exempt = (pending: any) =>
      !!writerRun && !!pending?.flow_run_id && String(writerRun) === String(pending.flow_run_id);
    // [ADR-0162 D5, "the hold"] The marked requests of a passage that hold a
    // master against this write: a line write carries no mirror field.
    const writer = writerRunsOf(ctx);
    const holdingInPassage = async (marked: readonly any[]): Promise<any[]> => {
      const out: any[] = [];
      for (const m of marked) if (await passageHoldsAgainst(engine, m, writer, undefined, automation)) out.push(m);
      return out;
    };

    // The end-user sentence naming the MASTER object (the record lock's own).
    const sentenceFor = (master: string): string => {
      let schema: unknown;
      try { schema = engine.getSchema?.(master); } catch { /* registry unavailable — label degrades */ }
      const declaredLabel = typeof (schema as any)?.label === 'string' && (schema as any).label
        ? String((schema as any).label)
        : undefined;
      const { locale, service, translate } = refusalLocalization(ctx, i18nService);
      const masterLabel = readerLabelsFor(service, locale, engine)?.objectLabel(master) ?? declaredLabel;
      return automation ? heldForAutomationText(masterLabel, locale) : recordLockRefusal(masterLabel, undefined, locale, translate);
    };

    // Fail closed on a write whose rows could not be named: refused when any
    // record of any master is held by a locking approval.
    if (unresolved) {
      for (const e of edges) {
        const held = automation ? [] : (await pendingRequestsForObject(engine, e.master)) ?? [];
        const locking = [
          ...held.filter((p) => nodeConfigLocksRecord(parseJson<unknown>(p?.node_config_json, {})) && !exempt(p)),
          ...await holdingInPassage(await passageRequestsFor(engine, e.master, null)),
        ];
        if (locking.length > 0) {
          lockedError(
            `cannot determine which '${e.master}' record a ${event} on its detail object '${object}' falls under, ` +
            `and ${locking.length} record(s) of '${e.master}' carry a locking pending approval, so the write is refused`,
            sentenceFor(e.master),
          );
        }
      }
    }

    if (touched.length === 0) return;
    // An answer for what an approval's own write sets off is that write's alone, and is not kept.
    const holder: unknown = automation?.setOffBy ? undefined : inOpenUnit(engine, ctx?.transaction) ? ctx.transaction : ctx?.dispatch?.scope;
    // Taken before the question: an answer a request write overtook lands in the map that write dropped.
    let free: Map<string, number> | undefined;
    if (isHolder(holder)) {
      free = freeMasters.get(holder) ?? new Map();
      freeMasters.set(holder, free);
    }
    for (const { master, id } of touched) {
      if (madeInUnit.free(holder, master, id)) continue;
      const key = JSON.stringify([master, id, writer.run, writer.root, !!automation]);
      const asked = performance.now();
      if (asked < (free?.get(key) ?? 0)) continue;
      const locking = [
        ...(automation ? [] : (await lockingRequestsForRecords(engine, master, [id])).filter((p) => !exempt(p))),
        ...await holdingInPassage(await passageRequestsFor(engine, master, [id])),
      ];
      if (locking.length === 0) {
        free?.set(key, asked + FREE_MASTER_KEPT_MS);
        continue;
      }
      logger?.info?.(
        `[approvals] ${event} on detail object '${object}' refused RECORD_LOCKED: its master '${master}' ` +
        (locking[0]?.status === 'pending'
          ? `record '${id}' is held by pending approval request '${String(locking[0]?.id ?? '')}'`
          : `record '${id}' is held between two steps of its approval, after the decision of request '${String(locking[0]?.id ?? '')}'`),
      );
      const sentence = sentenceFor(master);
      lockedError(sentence, sentence);
    }
  };
  engine.registerHook('beforeInsert', guard('insert'), { packageId: APPROVALS_HOOK_PACKAGE, priority: 50 });
  // [#46908] A recompute of a roll-up passes this lock as it passes the record's own.
  engine.registerHook('beforeUpdate', guard('update'), { packageId: APPROVALS_HOOK_PACKAGE, priority: 50, settledRollUps: true });
  engine.registerHook('beforeDelete', guard('delete'), { packageId: APPROVALS_HOOK_PACKAGE, priority: 50 });
  engine.registerHook('beforeRestore', guard('restore'), { packageId: APPROVALS_HOOK_PACKAGE, priority: 50 });
  for (const event of ['beforeInsert', 'beforeUpdate']) {
    engine.registerHook(event, forgetFreeMasters, { object: 'sys_approval_request', packageId: APPROVALS_HOOK_PACKAGE, priority: 50 });
  }
  logger?.info?.('[approvals] detail-row lock hook bound');
}

/**
 * The approvals plugin's own bookkeeping tables.
 *
 * The lock hook above skips them with a `startsWith('sys_approval')` test
 * because it is a `beforeUpdate` guard and the cheap test is enough. The delete
 * linkage below excludes them at REGISTRATION instead, which is strictly
 * stronger: `hookMatchesObject` subtracts `excludeObjects` before
 * `hasHooksFor` answers, so these objects do not even pay the delete-side
 * pre-image read the hook's presence would otherwise demand of them.
 *
 * Literal names, not a prefix: `excludeObjects` matches literally by design
 * (`'*'` is refused at registration), so a sixth approvals object added later
 * must be added here too — which is the loud direction. A missing entry costs
 * one pointless lookup, never a wrong answer, because
 * {@link bindRecordDeleteCancelHook} would find no request whose
 * `object_name` names an approvals table anyway.
 */
const APPROVALS_OWN_OBJECTS = [
  'sys_approval_request',
  'sys_approval_action',
  'sys_approval_approver',
  'sys_approval_token',
  'sys_approval_delegation',
] as const;

/** The most deleted records one question of {@link recordsWithOpenApproval} names. */
const DELETED_RECORDS_PER_QUESTION = 500;

/**
 * A delete by a filter, as {@link bindRecordDeleteCancelHook} follows it: every
 * id its `beforeDelete` dispatches named, and the block of them being worked on.
 */
interface FilterDelete {
  ids: string[];
  block?: {
    ids: ReadonlySet<string>;
    /** The id whose dispatch is the block's last. */
    last: string;
    /** The records found with an open approval when the block began. */
    open: ReadonlySet<string>;
    /** The deleted records of the block that had none then. */
    passed: string[];
  };
}

/** The deletes by a filter that are running, each under its own `dispatch.scope`. */
const filterDeletes = new WeakMap<object, FilterDelete>();

/** The scope the dispatches of one delete by a filter share, or `undefined` for any other delete. */
function filterDeleteScope(ctx: any): object | undefined {
  const scope = ctx?.dispatch?.mode === 'per-row' ? ctx.dispatch.scope : undefined;
  return scope && typeof scope === 'object' ? scope : undefined;
}

/**
 * Those of `recordIds` that have a request a delete ends: a pending one, or one
 * that carries the mark of a passage. One read for all of them. Whenever its
 * answer cannot be told apart by record (the read failed, the page is full, or
 * the store matched an id more loosely than this comparison does), it answers
 * all of them, and each is then asked about alone.
 */
async function recordsWithOpenApproval(
  engine: Pick<MinimalEngine, 'find'>,
  objectName: string,
  recordIds: readonly string[],
): Promise<Set<string>> {
  const asked = new Set(recordIds);
  if (asked.size === 0) return asked;
  try {
    const rows = await engine.find('sys_approval_request', {
      where: {
        object_name: objectName,
        record_id: { $in: [...asked] },
        $or: [{ status: 'pending' }, { unjudged_since: { $null: false } }],
      },
      fields: ['record_id'],
      limit: PENDING_LOCK_LIMIT,
      // SYSTEM_CTX's arrays are `as const` (readonly); the declared type wants mutable ones.
      context: { ...SYSTEM_CTX, positions: [], permissions: [] },
    } satisfies EngineQueryOptions);
    const open = new Set(rows.map((r: any) => String(r?.record_id)));
    return rows.length < PENDING_LOCK_LIMIT && [...open].every((id) => asked.has(id)) ? open : asked;
  } catch {
    return asked;
  }
}

/**
 * Bind the global record-delete → approval-cancel linkage (#13568, maintainer
 * ruling 2026-08-31 「同意」).
 *
 * ## Why this is a GLOBAL hook and not a per-module rule
 *
 * The card reached us from a leave-request module, but nothing about it is
 * specific to leave: any object whose approval node declares `lockRecord` puts
 * its authors on the same path — the lock blocks the EDIT, so "delete and
 * recreate" becomes the only way to fix a wrong record, and every such delete
 * used to leave its pending request sitting in the approvers' inbox, counted,
 * openable, and pointing at a record that no longer exists. So the linkage
 * belongs exactly where the lock already lives: one global registration, and
 * every "approval + lockRecord" combination is covered at once.
 *
 * ## Why `afterDelete`, and why it needs no row-set plumbing
 *
 * `after`, because a cancellation must not be written for a delete that then
 * fails; the delete has landed by the time this runs. And the engine hands it
 * the rows outright: a by-id delete binds `previous` from the pre-image it
 * already reads for the not-found gate (#7867), and a predicate delete reads
 * the doomed rows ONCE before they are gone and dispatches this hook per row
 * with each row bound (#5038 / #5574, `bulkPerRowRows` in ObjectQL's
 * `delete()`). So there is no "which rows was this?" question left to answer —
 * no before-hook stash, no predicate re-resolution, no unbounded branch.
 *
 * ## Cost
 *
 * A global delete-side registration makes `hasHooksFor('afterDelete', object)`
 * true for every non-excluded object, which is what makes the engine read the
 * doomed rows on a predicate delete. That is not a new cost on any real
 * deployment: `plugin-sharing`, `service-storage` and `plugin-audit` already
 * register global delete-side hooks, so the read was already demanded of every
 * object (ObjectQL's `engine-delete-prior-read-scope.test.ts` enumerates them).
 *
 * The reads are two for each deleted record that has an approval, and two for
 * each {@link DELETED_RECORDS_PER_QUESTION} records of a delete by a filter
 * (#45666). The `beforeDelete` dispatches name every record before the first
 * one is removed. The `afterDelete` dispatches then work in blocks, and a
 * block is asked about twice ({@link recordsWithOpenApproval}): at its first
 * record, so that an approval opened until then ends at its record's own turn,
 * and at its last one, for the records passed over, so that an approval opened
 * while the block ran ends as well. A delete of one record asks about it alone.
 *
 * A delete of a flow run's own row (`sys_automation_run`) asks nothing: every
 * resume of a run deletes one, and only the automation engine writes there.
 * What this gives up: an approval opened about a run row itself stays open
 * when that row is deleted. Nothing in the platform opens one.
 *
 * Known limit: no dispatch says that it is the last. Where another writer took
 * the last record of the filter away first, the second question of the last
 * block is not asked, and an approval opened while that block ran stays.
 *
 * ## Failure posture
 *
 * Nothing here throws. The delete already happened; failing this hook would
 * turn a successful delete into an error for the caller while leaving the row
 * gone. A failure degrades to the PRE-EXISTING state (the stale request stays)
 * and is logged — see {@link RecordDeleteCancelSurface}'s implementation for
 * the per-request warning.
 */
export function bindRecordDeleteCancelHook(
  engine: MinimalEngine,
  service: RecordDeleteCancelSurface,
  logger?: MinimalLogger,
): void {
  const registration = {
    // This hook's own exclusion, beside the tables every approvals hook leaves out.
    excludeObjects: [...APPROVALS_OWN_OBJECTS, 'sys_automation_run'],
    packageId: APPROVALS_HOOK_PACKAGE,
    priority: 50,
  };

  /** End what stands open on one deleted record. Never throws: the delete stands. */
  const cancelFor = async (object: string, recordId: string, ctx: any): Promise<void> => {
    try {
      // [ADR-0090 D10] The deleter's own envelope, so a batch a voided item
      // wakes is bounded as the delegation that made the delete.
      await service.cancelForDeletedRecord(object, recordId, writerEnvelope(ctx) as ExecutionContext | undefined);
    } catch (err: any) {
      // Belt: the service already swallows its own per-request failures, so
      // reaching here means something outside them threw.
      logger?.warn?.(
        '[approvals] the approval-cancel linkage failed for a deleted record — its pending approvals '
        + 'stay in the inbox pointing at a record that no longer exists',
        { object, record: recordId, error: err?.message ?? String(err) },
      );
    }
  };

  /** A block's second question: an approval opened on a record after it was passed over. */
  const endOpenedSince = async (object: string, passed: string[], ctx: any): Promise<void> => {
    for (const id of await recordsWithOpenApproval(engine, object, passed.splice(0))) await cancelFor(object, id, ctx);
  };

  engine.registerHook('beforeDelete', (ctx: any) => {
    const scope = filterDeleteScope(ctx);
    const id = ctx?.input?.id;
    if (!scope || id == null) return;
    const running = filterDeletes.get(scope);
    if (running) running.ids.push(String(id));
    else filterDeletes.set(scope, { ids: [String(id)] });
  }, registration);

  engine.registerHook('afterDelete', async (ctx: any) => {
    const object = (ctx?.object ?? ctx?.objectName) as string | undefined;
    if (!object) return;

    // The deleted row's own id. The pre-image first: on the per-row dispatch it
    // IS the deleted row, and on the by-id path it is the one the engine proved
    // present before deleting. Read as the engine kept it (`storedHookRow`),
    // whatever an app's hook did to `ctx.previous`. `input.id` is the fallback for a
    // hand-built context (a direct handler call, a test) that carries no
    // pre-image.
    const raw = (storedHookRow(ctx).previous as any)?.id ?? ctx?.input?.id;
    const recordId = raw == null ? '' : String(raw);
    if (!recordId) {
      // "We do not know which row this was" — never read as "no row changed".
      // Unreachable on the engine paths above (both bind an id), so a sighting
      // is a real finding about a caller this hook has not met.
      logger?.warn?.(
        '[approvals] a delete reached the approval-cancel hook with no record id — pending approvals '
        + 'for the deleted record (if any) stay in the inbox',
        { object },
      );
      return;
    }

    const scope = filterDeleteScope(ctx);
    const running = scope && filterDeletes.get(scope);
    if (!running || running.ids.length === 1) return cancelFor(object, recordId, ctx);

    let block = running.block;
    if (!block?.ids.has(recordId)) {
      // The last record of the block before was not deleted here after all.
      if (block) await endOpenedSince(object, block.passed, ctx);
      const from = running.ids.indexOf(recordId);
      if (from < 0) return cancelFor(object, recordId, ctx);
      const ids = running.ids.slice(from, from + DELETED_RECORDS_PER_QUESTION);
      block = { ids: new Set(ids), last: ids[ids.length - 1]!, open: await recordsWithOpenApproval(engine, object, ids), passed: [] };
      running.block = block;
    }
    if (block.open.has(recordId)) await cancelFor(object, recordId, ctx);
    else block.passed.push(recordId);
    if (recordId === block.last) await endOpenedSince(object, block.passed, ctx);
  }, registration);

  logger?.info?.('[approvals] record-delete cancel hook bound');
}

/** The self-service out-of-office delegation object (#1322). */
export const DELEGATION_OBJECT = 'sys_approval_delegation';

/**
 * The engine's own update stamp, written on the payload by an earlier hook: not
 * the caller's change (a stamp the caller supplies is `readonly` and never
 * arrives here).
 */
const DELEGATION_STAMP_KEYS: ReadonlySet<string> = new Set(['updated_at', 'updated_by']);
const DELEGATION_WINDOW_KEYS: ReadonlySet<string> = new Set(['valid_from', 'valid_until']);

/** Whether a patch value is the stored one, a window bound compared as an instant. */
function isStoredDelegationValue(key: string, next: unknown, stored: unknown): boolean {
  if (next === stored) return true;
  if (!DELEGATION_WINDOW_KEYS.has(key)) return false;
  const instant = utcInstantMs(next);
  return instant !== null && instant === utcInstantMs(stored);
}

/**
 * Whether an update patch does nothing to the stored delegation except end it
 * earlier: every key that differs from the stored row is `valid_until`, and it
 * names an instant at which the stored row had not ended yet. That is the
 * resolver's own `isGrantActive`, so an empty stored end takes any instant and
 * a stored end nobody can read takes none. The new end is read as the store
 * will read it (`utcInstantMs`: no zone means UTC).
 */
function onlyEndsDelegationEarlier(patch: Record<string, unknown>, stored: Record<string, unknown>): boolean {
  return Object.keys(patch).every((key) => {
    if (DELEGATION_STAMP_KEYS.has(key) || isStoredDelegationValue(key, patch[key], stored[key])) return true;
    if (key !== 'valid_until') return false;
    const end = utcInstantMs(patch.valid_until);
    return end !== null && isGrantActive({ valid_until: stored.valid_until }, end);
  });
}

/**
 * Self-service write guard for `sys_approval_delegation` (#1322 follow-up).
 *
 * The object is `apiEnabled` CRUD so a user can declare their own out-of-office
 * delegation, and a delegation reroutes its delegator's individually-routed
 * approvals. So it is written by its delegator:
 *
 *   - **system** context (service / seed) → bypass. A user-run data import is
 *     not one: it writes each row as that user, and each row is judged here;
 *   - **insert**: `delegator_id` must equal the acting user — an absent
 *     delegator is stamped to the caller, a foreign delegator is rejected;
 *   - **update of the caller's own delegation**: any change, except to another
 *     delegator;
 *   - **update of someone else's delegation**: it may only END it, moving
 *     `valid_until` earlier and changing nothing else
 *     ({@link onlyEndsDelegationEarlier}). Anything else is refused whole;
 *   - **delete** is not judged here: who may delete a delegation is the
 *     permission set's grant and the row policy.
 *
 * Whose delegation it is, is read off the STORED row, never off the patch. The
 * engine binds that row as `previous` on a by-id update and, per matched row
 * and before any row is written, on a predicate update, so one refused row
 * refuses the whole write. An update dispatched without it is refused. A row
 * that does not exist, or that the caller may not see, never reaches this hook:
 * the engine answers not-found first.
 *
 * ## Delegation is SELF-MANAGED — there is no admin exemption (#4839)
 *
 * The guard used to bypass for `session.roles?.includes('admin')`, so an admin
 * could declare an out-of-office delegation *on behalf of* another user. That
 * branch never ran (`roles` has no producer — ObjectQL's `buildSession()` never
 * writes it), and it is not being restored, for two reasons:
 *
 *   1. **It could not do the job it was written for.** A delegation is consulted
 *      at *slate-resolution* time only: `applyOooDelegation` runs inside
 *      `resolveApproverSpec` while a request is being OPENED. Declaring a
 *      delegation for an approver who has *already* gone unavailable does not
 *      touch the approvals pending against them — it only redirects future ones.
 *   2. **The in-flight case already has a sanctioned path.** For the approvals
 *      an unavailable approver is *currently* holding, a privileged admin uses
 *      `ApprovalService.reassign` (hand that approver's slot to a substitute —
 *      it even carries the slot's per_group membership over), `recall`, or
 *      `decideNode` with `reject`; all three are gated by `isOverrideActor`'s
 *      ADR-0095 criteria and audited via `via_override` (#4466). That is the
 *      operation an admin actually needs, and it exists.
 *
 * So the semantic is final: **a delegation names its own author as delegator**;
 * acting for someone else is done through the approval-level override, in the
 * one privilege vocabulary this codebase has (ADR-0090 D3 / ADR-0095 D3) — never
 * by comparing a session field against the string `'admin'`.
 *
 * WHICH rows a caller reaches is `member_default`'s row policies on this
 * object: their own (`sys_approval_delegation_self`), or every row for an
 * organization owner or administrator (`sys_approval_delegation_org_admin`).
 * This guard adds what a caller may do to a row they reach, which a row policy
 * cannot express. Mirrors the ADR-0092 identity write-guard shape and the
 * security plugin's `owner_id` anchor guard, scoped to this one object.
 *
 * `i18nService` words the refusal's `userMessage` in the writer's locale, as the
 * record lock's is ({@link refusalLocalization}); `message` stays the
 * developer sentence.
 */
export function bindDelegationWriteGuard(
  engine: MinimalEngine,
  logger?: MinimalLogger,
  i18nService?: () => ReaderLabelI18n | undefined,
): void {
  const makeGuard = (isInsert: boolean) => async (ctx: any) => {
    const session = (ctx?.session ?? {}) as any;
    if (session.isSystem) return;                                    // service / seed
    // NOTE (#4839): no admin exemption — a delegation names its own author as
    // delegator. Acting on another user's in-flight approvals is the approval
    // service's audited override (reassign / recall / reject), not a forged
    // delegation row. See the docstring above.
    const userId = session.userId != null ? String(session.userId) : '';
    const data = ctx?.input?.data;
    const rows = Array.isArray(data) ? data : (data && typeof data === 'object' ? [data] : []);
    const deny = (): never => {
      const err: any = new Error(
        'FORBIDDEN: you may only manage out-of-office delegations where you are the delegator'
        + (userId ? ` ('${userId}')` : ''),
      );
      err.code = 'FORBIDDEN';
      err.statusCode = 403;
      throw err;
    };
    const previous = ctx?.previous as Record<string, unknown> | undefined;
    const isOwnRow = userId !== '' && String(previous?.delegator_id ?? '') === userId;
    if (!isInsert && !isOwnRow) {
      if (previous && rows.every((patch) => onlyEndsDelegationEarlier(patch, previous))) return;
      const { locale, translate } = refusalLocalization(ctx, i18nService);
      const err: any = new Error(
        'FORBIDDEN: an out-of-office delegation is managed by its delegator — anyone else may only end it '
        + "(move 'valid_until' earlier, changing nothing else) or delete it",
      );
      err.code = 'FORBIDDEN';
      err.statusCode = 403;
      err.userMessage = renderOperationMessage({ messageKey: 'approval_delegation_not_delegator' }, { locale, translate });
      throw err;
    }
    for (const row of rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
      const has = Object.prototype.hasOwnProperty.call(row, 'delegator_id');
      const supplied = has ? String((row as any).delegator_id ?? '') : '';
      if (isInsert && (!has || supplied === '')) {
        // Self-service: stamp the caller as delegator when omitted (the schema's
        // `required` is the fallback if the engine doesn't persist the stamp).
        if (!userId) deny();
        (row as any).delegator_id = userId;
        continue;
      }
      // A foreign delegator on insert (forge) or update (relabel/hijack) → deny.
      if (has && supplied !== userId) deny();
    }
  };
  engine.registerHook('beforeInsert', makeGuard(true), { object: DELEGATION_OBJECT, packageId: APPROVALS_HOOK_PACKAGE, priority: 50 });
  engine.registerHook('beforeUpdate', makeGuard(false), { object: DELEGATION_OBJECT, packageId: APPROVALS_HOOK_PACKAGE, priority: 50 });
  logger?.info?.('[approvals] delegation write-guard bound');
}

/** Unregister every hook the lock module registered. */
export function unbindAllHooks(engine: MinimalEngine): number {
  return engine.unregisterHooksByPackage(APPROVALS_HOOK_PACKAGE);
}
