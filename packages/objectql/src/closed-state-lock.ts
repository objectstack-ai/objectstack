// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D2 to D7, D10] The closed-state lock: the engine's judgement of a
 * write that reaches a CLOSED record, or a line of one.
 *
 * ## What is closed (D2)
 *
 * An object declares `closedStates` (`packages/spec/src/data/object.zod.ts`):
 * a map from one of its single-value `select` fields to the values of it that
 * close a record. A record is closed when, for at least one named field, the
 * STORED value is one of the listed ones. Nothing is stored for it: every
 * judgement below reads the row as the store holds it when the write reaches
 * it, inside the write's own unit of work (the driver options each read is
 * given carry the open transaction).
 *
 * ## The unit (D3)
 *
 * The record and every row that points at it through a `master_detail` field,
 * one level deep. A line under two masters is a line of both. Lookups and
 * satellite objects are not in the unit. {@link closedStateUnitOf} reads it off
 * the registry; an object that neither declares the key nor is a line of one
 * that does answers `undefined`, and its writes read nothing extra (D10).
 *
 * ## Who is bound (D5)
 *
 * Every write not made in a system context, a write with no context at all
 * included ({@link boundByClosedStates}). No grant opens a closed record, and
 * the state field is frozen with the rest.
 *
 * ## What is refused (D4)
 *
 * | Write | closed record | line of a closed record |
 * |---|---|---|
 * | create | not judged | refused |
 * | update | refused | refused |
 * | delete | refused | refused |
 * | move a line | — | refused when either end is closed |
 *
 * An update is judged by the keys it carries: one with no key writes nothing
 * and is not refused. A many-row write is refused whole before any row is
 * written. Three cases cannot be judged and are refused:
 *  - a predicate write on a store that cannot run the line probe, whose
 *    matched rows pass the engine's per-row ceiling;
 *  - a line write that names its master by something that is not one id;
 *  - a read of the state that fails.
 *
 * ## Where it runs (D10)
 *
 * In the engine's write path, inside the executor the middleware chain calls,
 * so after the object-permission and row-access gates have answered, and
 * before the before-phase hooks. A master the write NAMES is consulted only
 * when the caller's own read door returns it (otherwise the reference gate
 * refuses the write in its own words, later). A master the stored row already
 * hangs under is judged on its stored state, whoever the writer is: that read
 * is the engine's, above the writer's grants and inside its organization scope.
 *
 * ## The refusal (D8)
 *
 * `409 RECORD_LOCKED`, the code the pending-approval lock already answers
 * with. What a person reads is the Operation Message Catalog's sentence
 * (`@objectstack/spec/system`), in the caller's language, carried as the
 * error's `userMessage` and as its `message` behind the code, the shape the
 * pending lock's refusal has, so the wire's `error` reads the same sentence
 * ({@link closedStateRefusalSentence}):
 *
 *  - a record's own write: `record_closed*`, naming the record by its
 *    object's label and the title the WRITER would be served under its own
 *    field permissions ({@link servedTitleOf}); ⛔ never the title as stored;
 *  - a write that matched rows by a predicate: the label form, no title;
 *  - a line write, a line's restore: the label form, naming the MASTER (the
 *    engine reads the master's state to judge, and reads nothing of it to word
 *    the refusal);
 *  - a delete refused for what it would also remove:
 *    `record_closed_delete_blocked*`, naming the record asked to be deleted
 *    and the label of the object in the way, the title only where the caller
 *    is served one and the delete names exactly one record by id.
 *
 * The title is named only from a field that holds display text and that the
 * writer's generic read returns: never a field the generic read withholds
 * (`internal`, or a credential type: `secret-fields.ts`), a reference field,
 * or a field the object's `closedStates` names ({@link titleFieldOf}).
 *
 * No form carries a record id, an API name or the state's value. The
 * developer's sentence, which names objects by their API names, is carried on
 * `developerMessage`, which no person-facing surface reads and the data door
 * does not relay. A refusal that could not judge the write (D4's three cases)
 * keeps the developer's sentence as its `message`, for whoever scoped the
 * write, and carries the catalog's opaque `record_closed_unjudged` as its
 * `userMessage` in the caller's locale: it names nothing and does not say the
 * record is closed, which the lock does not know (#38518).
 */

import { MAX_BULK_PER_ROW_HOOK_ROWS, REFERENCE_VALUE_TYPES, ReadableIds, resolveDisplayField, type FilterCondition } from '@objectstack/spec/data';
import { postureEnforcesWall, type TenancyPosture } from '@objectstack/spec/security';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { ISecurityService } from '@objectstack/spec/contracts';
import { renderOperationMessage } from '@objectstack/spec/system';
import { objectDisplayLabel } from './engine-validation-messages.js';
import { SECURITY_SERVICE_SOURCE_SLOT } from './engine-top-level.js';
import type { ValidationMessageContext } from './validation/record-validator.js';
import { isDriverTenantScopedSchema } from './engine-driver-options.js';
import { isFederatedObject } from './federated-object.js';
import { driverCompilesReadableIdsLeaf } from './relation-semi-join.js';
import { closedValuesOf, type ClosedValues } from './closed-state-values.js';
import { collectCredentialFields, collectInternalReadFields } from './secret-fields.js';

export { closedValuesOf, type ClosedValues };

/** The code every closed-state refusal carries. */
export const CLOSED_STATE_LOCK_CODE = 'RECORD_LOCKED';

/** A `master_detail` edge from a line object to a master that declares closed states. */
export interface ClosedMasterEdge {
  /** The line's foreign-key column. */
  readonly fk: string;
  /** The master object's resolved name. */
  readonly master: string;
  /** The master's closed values. */
  readonly closed: ClosedValues;
}

/** What the lock reads off the registry for one object. */
export interface ClosedStateUnit {
  /** The object's own closed values, when it declares the key. */
  readonly own: ClosedValues | undefined;
  /** Every `master_detail` edge to a master that declares the key. */
  readonly masters: readonly ClosedMasterEdge[];
}

/** The engine members the lock reads. */
export interface ClosedStateLockHost {
  readonly _registry: { getObject(name: string): unknown };
  resolveObjectName(name: string): string;
  getDriver(object: string): any;
  buildDriverOptions(object: string, context: ExecutionContext | undefined, base?: any, extra?: any): any;
  masterDetailHeadersCallerReads(master: string, ids: ReadonlyArray<unknown>, context: ExecutionContext | undefined): Promise<ReadonlySet<string>>;
  resolveEnginePosture(): TenancyPosture;
  /**
   * [D8] The caller's locale and translator, which the refusal's sentence and
   * the labels it names are worded in (`engine-validation-messages.ts`).
   * Absent: English and the declared labels.
   */
  validationMessageContext?(object: string, context?: { locale?: string }): ValidationMessageContext;
  /**
   * [D8] The engine, whose security-service source slot answers which fields
   * the writer is served ({@link servedTitleOf}). Absent: no title is named.
   */
  readonly facade?: object;
  /** [D8] Where a title read that failed on the refusal path is reported. */
  readonly logger?: { warn(message: string, meta?: Record<string, unknown>): void };
}

/** The verbs a refusal names. */
export type ClosedStateWriteVerb = 'update' | 'delete' | 'create' | 'restore';

/** Why a write was refused. */
export type ClosedStateRefusalReason =
  /** The record itself is closed. */
  | 'record_closed'
  /** The row is a line of a closed record (or moves into or out of one). */
  | 'master_closed'
  /** A delete's cascade reaches a closed record or a line of one. */
  | 'cascade_reaches_closed'
  /** The write could not be judged (D4's three cases). */
  | 'cannot_judge';

/** The refusal every closed-state judgement throws. */
export interface ClosedStateLockError extends Error {
  readonly code: typeof CLOSED_STATE_LOCK_CODE;
  readonly status: 409;
  readonly statusCode: 409;
  /** The object the write was made on. */
  readonly object: string;
  readonly reason: ClosedStateRefusalReason;
  /** For `master_closed` and `cascade_reaches_closed`: the object whose closed record stands in the way. */
  readonly blockingObject?: string;
  /** What the lock read: `closed_state`, the one lock read's reason (ADR-0162 D9). */
  readonly lockReason: 'closed_state';
  /** [D8] The catalog's sentence, in the caller's locale. On a refusal that could not judge the write it is `record_closed_unjudged`, and `message` stays the developer's sentence. */
  readonly userMessage?: string;
  /** [D8] The developer's sentence (API names), where `message` carries the person's. */
  readonly developerMessage?: string;
}

/**
 * Build the refusal. `message` is the developer's: it names objects by their
 * API names and never a record id or a state value.
 */
export function closedStateLockError(
  object: string,
  verb: ClosedStateWriteVerb,
  reason: ClosedStateRefusalReason,
  blockingObject?: string,
  detail?: string,
): ClosedStateLockError {
  const what = reason === 'record_closed'
    ? `the '${object}' record is closed (its object declares closedStates and the record is in one of them), so it cannot be ${verbPast(verb)}`
    : reason === 'master_closed'
      ? `the '${object}' row is a line of a closed '${blockingObject}' record, so it cannot be ${verbPast(verb)}`
      : reason === 'cascade_reaches_closed'
        ? `deleting this '${object}' record would also remove a closed '${blockingObject}' record or a line of one; nothing was deleted`
        : `the closed-state lock could not judge this ${verb} on '${object}'${detail ? `: ${detail}` : ''}; it is refused rather than taken for open`;
  const err = new Error(`${CLOSED_STATE_LOCK_CODE}: ${what}.`) as Error & Record<string, unknown>;
  err.name = 'ClosedStateLockError';
  err.code = CLOSED_STATE_LOCK_CODE;
  err.status = 409;
  err.statusCode = 409;
  err.object = object;
  err.reason = reason;
  if (blockingObject !== undefined) err.blockingObject = blockingObject;
  err.lockReason = 'closed_state';
  return err as unknown as ClosedStateLockError;
}

function verbPast(verb: ClosedStateWriteVerb): string {
  switch (verb) {
    case 'update': return 'changed';
    case 'delete': return 'deleted';
    case 'create': return 'added';
    case 'restore': return 'restored under it';
  }
}

// ── The sentence a person reads (D8) ─────────────────────────────────────────

/** The host members the sentence is worded from. */
type WordingHost = Pick<ClosedStateLockHost, '_registry' | 'validationMessageContext' | 'facade'>;

/** What a refusal names, by the case it answers. */
export type ClosedStateRefusalWording =
  /** A record's own write. `row` is the record as stored; absent for a write that matched rows by a predicate. */
  | { readonly kind: 'record'; readonly object: string; readonly row?: Record<string, unknown> }
  /** A line write, or a line's restore: the master, by its label alone. */
  | { readonly kind: 'master'; readonly master: string }
  /** A delete refused for what it would also remove: the record asked to be deleted, and the object in the way. */
  | { readonly kind: 'delete_blocked'; readonly object: string; readonly row?: Record<string, unknown>; readonly blockingObject: string };

export function messagesFor(host: Pick<WordingHost, 'validationMessageContext'>, object: string, context: Pick<ExecutionContext, 'locale'> | undefined): ValidationMessageContext | undefined {
  try {
    return host.validationMessageContext?.(object, context);
  } catch {
    // A misbehaving i18n service words the refusal in English; it never turns a 409 into a 500.
    return undefined;
  }
}

/**
 * The object's label in the caller's locale: the translation, else the
 * declared label. `undefined` when it has neither: the API name, the last
 * rung of `objectDisplayLabel`, never reaches this sentence.
 */
export function objectLabelOf(host: Pick<WordingHost, '_registry'>, object: string, messages: ValidationMessageContext | undefined): string | undefined {
  let declared: string | undefined;
  try {
    const raw = (host._registry.getObject(object) as { label?: unknown } | undefined)?.label;
    declared = typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : undefined;
  } catch {
    declared = undefined;
  }
  let label: string;
  try {
    label = objectDisplayLabel(object, declared, messages ?? {});
  } catch {
    label = declared ?? object;
  }
  return label && !(label === object && declared === undefined) ? label : undefined;
}

/**
 * The field an object's title is read from (ADR-0079's one arbiter), or
 * `undefined`. A title is named only from a field whose value is display
 * text and that the generic read returns, so the arbiter's answer gives no
 * title when it is:
 *  - the id;
 *  - a field the generic read withholds: `internal`
 *    (`collectInternalReadFields`, left out of every row `engine-find.ts`
 *    returns) or a credential type (`collectCredentialFields`, served masked
 *    in those rows); `engine-find.ts`'s search scan skips the union of the
 *    two;
 *  - a reference field (`REFERENCE_VALUE_TYPES`): its value is a record id;
 *  - a field the object's `closedStates` names: its value is an option code.
 */
function titleFieldOf(host: Pick<ClosedStateLockHost, '_registry'>, object: string): string | undefined {
  try {
    const schema = host._registry.getObject(object) as { fields?: Record<string, { type?: unknown } | undefined> } | undefined;
    const field = resolveDisplayField(schema as never);
    if (!field || field === 'id' || field === '_id') return undefined;
    if (collectInternalReadFields(schema as never).includes(field)) return undefined;
    if (collectCredentialFields(schema as never).includes(field)) return undefined;
    const type = schema?.fields?.[field]?.type;
    if (typeof type === 'string' && REFERENCE_VALUE_TYPES.has(type)) return undefined;
    if (closedValuesOf(schema)?.has(field)) return undefined;
    return field;
  } catch {
    return undefined;
  }
}

/**
 * [D8] The engine slot `ObjectQLPlugin` fills, beside
 * `SECURITY_SERVICE_SOURCE_SLOT`, with a probe answering whether a `security`
 * service is registered at all, read without building one (`false`: nothing
 * is registered under the name). Read only by {@link titleFieldIsServed}, and
 * only when the security source throws; no other reader of the source slot
 * consults it. Not public surface.
 */
export const SECURITY_SERVICE_REGISTERED_SLOT: unique symbol = Symbol.for('objectstack.objectql.securityServiceRegistered');

/**
 * [D8] True only when the host's registration probe answers that no
 * `security` service is registered. A missing probe, a probe that throws, and
 * any answer but `false` mean a service may be registered: no title.
 */
async function noSecurityServiceRegistered(facade: unknown): Promise<boolean> {
  const probe = (facade as Record<symbol, unknown>)[SECURITY_SERVICE_REGISTERED_SLOT];
  if (typeof probe !== 'function') return false;
  try {
    return (await probe()) === false;
  } catch {
    return false;
  }
}

/**
 * [D8] May the writer be served `field` of `object`? The rule the pending lock
 * picks its title by (`plugin-approvals` `resolveReadableSnapshotFields`): the
 * field is readable for the writer AND not served masked to it (the security
 * contract's `getQueryableFields` is the read projection minus the masked
 * fields), asked of the registered `security` service with the writer's own
 * execution context.
 *
 * With no security service registered (the slot empty, or its source
 * answering `null` or nothing) there is no field-level security: a read serves
 * every field, so the stored title is the served one. So it is when the
 * source throws and the host's registration probe
 * (`SECURITY_SERVICE_REGISTERED_SLOT`) answers that no `security` service is
 * registered: the in-repo kernels throw on a name nothing registered. Every
 * other answer short of a clear yes names no title: a host that lends no
 * engine, a slot that holds no function, a source that throws for a service
 * that is registered (or with no probe to say it is not), a service without
 * either member, a question that throws or answers nothing.
 */
async function titleFieldIsServed(host: WordingHost, object: string, field: string, context: ExecutionContext | undefined): Promise<boolean> {
  if (!host.facade) return false;
  // Read from the engine slot at use (see SECURITY_SERVICE_SOURCE_SLOT), never cached.
  const source = (host.facade as Record<symbol, unknown>)[SECURITY_SERVICE_SOURCE_SLOT];
  if (source === undefined || source === null) return true;
  if (typeof source !== 'function') return false;
  let svc: Partial<Pick<ISecurityService, 'getReadableFields' | 'getQueryableFields'>> | null | undefined;
  try {
    svc = source() as typeof svc;
  } catch {
    // A source that throws names no title, unless the host's registration
    // probe answers that no `security` service is registered at all.
    return noSecurityServiceRegistered(host.facade);
  }
  if (svc === undefined || svc === null) return true;
  if (typeof svc.getReadableFields !== 'function' || typeof svc.getQueryableFields !== 'function') return false;
  try {
    const readable = await svc.getReadableFields(object, context as never);
    if (!Array.isArray(readable) || !readable.includes(field)) return false;
    const unmasked = await svc.getQueryableFields(object, context as never);
    return Array.isArray(unmasked) && unmasked.includes(field);
  } catch {
    return false;
  }
}

/**
 * [D8] The record's title as the writer would be served it, or `undefined`.
 * Read off `row`, the record as stored (the engine's own read), and named only
 * when the writer may be served the title field ({@link titleFieldIsServed}).
 * An empty title, or one whose value is the record's id, is no title.
 */
export async function servedTitleOf(
  this: WordingHost,
  object: string,
  row: Record<string, unknown> | null | undefined,
  context: ExecutionContext | undefined,
): Promise<string | undefined> {
  if (!row || typeof row !== 'object') return undefined;
  const field = titleFieldOf(this, object);
  if (!field) return undefined;
  const raw = row[field];
  if (raw === null || raw === undefined || typeof raw === 'object') return undefined;
  const title = String(raw).trim();
  if (!title) return undefined;
  const id = row.id ?? row._id;
  if (id !== undefined && id !== null && title === String(id)) return undefined;
  return (await titleFieldIsServed(this, object, field, context)) ? title : undefined;
}

/**
 * [D8] The sentence a person reads for a closed-state refusal, rendered from
 * the Operation Message Catalog in the caller's locale. Which form applies
 * picks the KEY; the labels and the title are its parameters.
 */
export async function closedStateRefusalSentence(
  this: WordingHost,
  wording: ClosedStateRefusalWording,
  context: ExecutionContext | undefined,
): Promise<string> {
  const subject = wording.kind === 'master' ? wording.master : wording.object;
  const messages = messagesFor(this, subject, context);
  const render = (messageKey: string, params: Record<string, string> = {}) =>
    renderOperationMessage({ messageKey, params }, { locale: messages?.locale, translate: messages?.translate });
  try {
    if (wording.kind === 'master') {
      const label = objectLabelOf(this, wording.master, messages);
      return label ? render('record_closed_untitled', { object: label }) : render('record_closed_opaque');
    }
    const label = objectLabelOf(this, wording.object, messages);
    const title = await servedTitleOf.call(this, wording.object, wording.row, context);
    if (wording.kind === 'record') {
      if (title) return label ? render('record_closed', { object: label, title }) : render('record_closed_unlabeled', { title });
      return label ? render('record_closed_untitled', { object: label }) : render('record_closed_opaque');
    }
    const blocking = objectLabelOf(this, wording.blockingObject, messages);
    if (!label || !blocking) return render('record_closed_delete_blocked_opaque');
    return title
      ? render('record_closed_delete_blocked', { object: label, title, blockingObject: blocking })
      : render('record_closed_delete_blocked_untitled', { object: label, blockingObject: blocking });
  } catch {
    return render(wording.kind === 'delete_blocked' ? 'record_closed_delete_blocked_opaque' : 'record_closed_opaque');
  }
}

/**
 * [D8] The refusal as a person reads it: `err`'s developer sentence is carried
 * on `developerMessage`, and the catalog's sentence becomes its `userMessage` and
 * its `message` (behind the code, which the data door strips).
 */
async function sayClosed(
  this: WordingHost,
  err: ClosedStateLockError,
  wording: ClosedStateRefusalWording,
  context: ExecutionContext | undefined,
): Promise<ClosedStateLockError> {
  const sentence = await closedStateRefusalSentence.call(this, wording, context);
  const e = err as unknown as Record<string, unknown>;
  e.developerMessage = err.message;
  e.message = `${CLOSED_STATE_LOCK_CODE}: ${sentence}`;
  e.userMessage = sentence;
  return err;
}

/**
 * [D4, D8] A refusal that could not judge the write is worded too: the
 * catalog's `record_closed_unjudged`, in the caller's locale, becomes its
 * `userMessage`. That sentence names nothing and does not say the record is
 * closed, which the lock does not know. The developer's sentence stays its
 * `message`; code, status and reason are unchanged. Every exported judgement
 * runs through here, so no `cannot_judge` refusal leaves the lock unworded.
 */
async function sayUnjudged(
  this: Pick<ClosedStateLockHost, 'validationMessageContext'>,
  judged: Promise<void>,
  context: ExecutionContext | undefined,
): Promise<void> {
  try {
    await judged;
  } catch (error) {
    const e = error as Record<string, unknown> | null | undefined;
    if (e && typeof e === 'object' && e.code === CLOSED_STATE_LOCK_CODE && e.reason === 'cannot_judge' && e.userMessage === undefined) {
      const messages = messagesFor(this as WordingHost, String(e.object), context);
      e.userMessage = renderOperationMessage(
        { messageKey: 'record_closed_unjudged' },
        { locale: messages?.locale, translate: messages?.translate },
      );
    }
    throw error;
  }
}

/**
 * [D5] Is a write in `context` bound by the lock? Every write is, except one
 * made in a system context. A write with no context is bound: no identity is
 * not an elevated identity.
 */
export function boundByClosedStates(context: ExecutionContext | undefined): boolean {
  return context?.isSystem !== true;
}

/**
 * [D3, D10] What the lock reads for `object`: its own closed values and its
 * `master_detail` edges to masters that declare them. `undefined` when there
 * is neither, which is the "free when not declared" answer: the write reads
 * nothing extra.
 */
export function closedStateUnitOf(this: Pick<ClosedStateLockHost, '_registry' | 'resolveObjectName'>, object: string): ClosedStateUnit | undefined {
  const schema = this._registry.getObject(object) as { fields?: Record<string, any> } | undefined;
  if (!schema) return undefined;
  const own = closedValuesOf(schema);
  const masters: ClosedMasterEdge[] = [];
  for (const [name, def] of Object.entries(schema.fields ?? {})) {
    if (!def || def.type !== 'master_detail') continue;
    const ref = typeof def.reference === 'string' && def.reference ? def.reference : undefined;
    if (!ref) continue;
    let master: string;
    try { master = this.resolveObjectName(ref); } catch { master = ref; }
    const closed = closedValuesOf(this._registry.getObject(master));
    if (!closed) continue;
    masters.push({ fk: typeof def.name === 'string' && def.name ? def.name : name, master, closed });
  }
  if (!own && masters.length === 0) return undefined;
  return { own, masters };
}

/** Is `row` closed under `closed`? An empty state value closes nothing. */
export function rowIsClosed(row: Record<string, unknown> | null | undefined, closed: ClosedValues): boolean {
  if (!row) return false;
  for (const [field, values] of closed) {
    const v = row[field];
    if (typeof v === 'string' && v !== '' && values.has(v)) return true;
  }
  return false;
}

/** The closed predicate over an object's own stored columns. */
export function closedPredicate(closed: ClosedValues): FilterCondition {
  const legs = [...closed].map(([field, values]) => ({ [field]: { $in: [...values] } }) as FilterCondition);
  return legs.length === 1 ? legs[0]! : ({ $or: legs } as FilterCondition);
}

/** A scalar id, or `null` for an empty value; `undefined` for a value that names something but not as one id. */
function scalarIdOf(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

const IN_CHUNK = 500;

function chunks<T>(list: readonly T[], size = IN_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/**
 * Does any of `ids` of `master` stand in a closed state? Asked of the store,
 * not listed: one existence probe per chunk of ids, the closed predicate in
 * its `where` (D4). Read by the engine itself: straight from the store, above
 * the writer's grants, inside the writer's organization scope and unit of work
 * (the driver options of `context`). A read that fails is refused as "cannot
 * be judged".
 */
async function anyClosedAmong(
  this: Pick<ClosedStateLockHost, 'getDriver' | 'buildDriverOptions'>,
  master: string,
  ids: ReadonlyArray<string>,
  closed: ClosedValues,
  context: ExecutionContext | undefined,
  refuse: (detail: string) => Error,
): Promise<boolean> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return false;
  try {
    const driver = this.getDriver(master);
    const opts = this.buildDriverOptions(master, context);
    for (const part of chunks(unique)) {
      const rows = (await driver.find(
        master,
        { object: master, where: andWhere(idIn(part), closedPredicate(closed)), fields: ['id'], limit: 1 },
        opts,
      )) as unknown[] | null;
      if (Array.isArray(rows) && rows.length > 0) return true;
    }
  } catch (error) {
    throw Object.assign(refuse(`the state of a '${master}' record could not be read`), { cause: error });
  }
  return false;
}

function idIn(part: ReadonlyArray<string>): FilterCondition {
  return { id: part.length === 1 ? part[0] : { $in: [...part] } } as FilterCondition;
}

/**
 * The named-master judgement (D10): for each id the write names as the master
 * of a line, the caller's read door first; the state only of a master the door
 * returns. A master it does not return is not this lock's to answer.
 */
async function namedMastersClosed(
  this: ClosedStateLockHost,
  edge: ClosedMasterEdge,
  named: ReadonlyArray<string>,
  context: ExecutionContext | undefined,
  refuse: (detail: string) => Error,
): Promise<boolean> {
  if (named.length === 0) return false;
  const readable = await this.masterDetailHeadersCallerReads(edge.master, named, context);
  const asked = named.filter((id) => readable.has(id));
  if (asked.length === 0) return false;
  return anyClosedAmong.call(this, edge.master, asked, edge.closed, context, refuse);
}

/** The keys an update carries, addressing excluded. */
function carriedKeys(payload: Record<string, unknown> | null | undefined): string[] {
  if (!payload || typeof payload !== 'object') return [];
  return Object.keys(payload).filter((k) => k !== 'id');
}

/** [D7] The referential clear the engine wrote, and nothing else beside it. */
export interface ClosedStateReferentialClear {
  readonly field: string;
  readonly value: unknown;
}

function isBareReferentialClear(payload: Record<string, unknown> | null | undefined, clear: ClosedStateReferentialClear | undefined): boolean {
  if (!clear || !payload) return false;
  const keys = carriedKeys(payload);
  return keys.length === 1 && keys[0] === clear.field && Object.is(payload[clear.field], clear.value);
}

/** Input of {@link judgeClosedStateByIdWrite}. */
export interface ClosedStateByIdWrite {
  readonly object: string;
  readonly verb: 'update' | 'delete';
  /** The stored row, as the write's own prior read returned it. */
  readonly prior: Record<string, unknown>;
  /** An update's payload as the caller (and the middleware chain) left it, before the before-phase hooks. */
  readonly payload?: Record<string, unknown> | null;
  readonly context: ExecutionContext | undefined;
  /** An update that is the engine's referential clear or the recycle bin's re-link (D7). */
  readonly referentialClear?: ClosedStateReferentialClear;
}

/**
 * [D4, D6, D7, D10] Judge a by-id update or delete. Called after the write's
 * prior read (the row as stored, inside the write's unit of work) and before
 * the before-phase hooks.
 */
export async function judgeClosedStateByIdWrite(this: ClosedStateLockHost, write: ClosedStateByIdWrite): Promise<void> {
  return sayUnjudged.call(this, judgeByIdWrite.call(this, write), write.context);
}

async function judgeByIdWrite(this: ClosedStateLockHost, write: ClosedStateByIdWrite): Promise<void> {
  const { object, verb, prior, payload, context } = write;
  if (!boundByClosedStates(context)) return;
  const unit = closedStateUnitOf.call(this, object);
  if (!unit) return;
  if (verb === 'update') {
    if (carriedKeys(payload).length === 0) return;
    if (isBareReferentialClear(payload, write.referentialClear)) return;
  }
  if (unit.own && rowIsClosed(prior, unit.own)) {
    throw await sayClosed.call(this, closedStateLockError(object, verb, 'record_closed'), { kind: 'record', object, row: prior }, context);
  }
  const refuse = (detail: string) => closedStateLockError(object, verb, 'cannot_judge', undefined, detail);
  const masterClosed = (master: string) =>
    sayClosed.call(this, closedStateLockError(object, verb, 'master_closed', master), { kind: 'master', master }, context);
  for (const edge of unit.masters) {
    // The master the stored row hangs under: its stored state, whoever writes.
    const stored = scalarIdOf(prior[edge.fk]);
    if (stored === undefined) throw refuse(`its '${edge.fk}' does not hold one id`);
    if (stored !== null && await anyClosedAmong.call(this, edge.master, [stored], edge.closed, context, refuse)) {
      throw await masterClosed(edge.master);
    }
    // A move names the master it moves to: the caller's read door first.
    if (verb === 'update' && payload && Object.prototype.hasOwnProperty.call(payload, edge.fk)) {
      const named = scalarIdOf(payload[edge.fk]);
      if (named === undefined) throw refuse(`the master named by '${edge.fk}' is not one id`);
      if (named !== null && named !== stored && await namedMastersClosed.call(this, edge, [named], context, refuse)) {
        throw await masterClosed(edge.master);
      }
    }
  }
}

/**
 * [D4] Judge a create (one row or many) of lines of a master that declares
 * closed states. A create of a record is not judged: there is no stored state
 * yet. Refused whole when one row names a closed master the caller may read.
 */
export async function judgeClosedStateCreate(
  this: ClosedStateLockHost,
  object: string,
  rows: ReadonlyArray<Record<string, unknown> | null | undefined>,
  context: ExecutionContext | undefined,
): Promise<void> {
  return sayUnjudged.call(this, judgeCreate.call(this, object, rows, context), context);
}

async function judgeCreate(
  this: ClosedStateLockHost,
  object: string,
  rows: ReadonlyArray<Record<string, unknown> | null | undefined>,
  context: ExecutionContext | undefined,
): Promise<void> {
  if (!boundByClosedStates(context)) return;
  const unit = closedStateUnitOf.call(this, object);
  if (!unit || unit.masters.length === 0) return;
  const refuse = (detail: string) => closedStateLockError(object, 'create', 'cannot_judge', undefined, detail);
  for (const edge of unit.masters) {
    const named: string[] = [];
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const id = scalarIdOf(row[edge.fk]);
      if (id === undefined) throw refuse(`the master named by '${edge.fk}' is not one id`);
      if (id !== null) named.push(id);
    }
    if (await namedMastersClosed.call(this, edge, [...new Set(named)], context, refuse)) {
      throw await sayClosed.call(this, closedStateLockError(object, 'create', 'master_closed', edge.master), { kind: 'master', master: edge.master }, context);
    }
  }
}

/** Input of {@link judgeClosedStatePredicateWrite}. */
export interface ClosedStatePredicateWrite {
  readonly object: string;
  readonly verb: 'update' | 'delete';
  /** The write's AST as the middleware chain composed it: the caller's row scope is in its `where`. */
  readonly ast: { where?: unknown };
  /** The driver options the write's own matched-row read is given. */
  readonly driverOptions: unknown;
  readonly payload?: Record<string, unknown> | null;
  readonly context: ExecutionContext | undefined;
  /** The write's one read of its matched rows (a memo), for a store that cannot run the line probe. */
  readonly readMatchedRows: () => Promise<ReadonlyArray<Record<string, unknown>> | null>;
}

/**
 * Can one statement on `object`'s store answer "does a matched row hang under
 * a closed `master`"? The line and the master share a driver that compiles the
 * composed `ReadableIds` semi-join leaf, the master is not federated, and under
 * a walled posture both are of the same tenancy class (so one read's driver
 * options scope both tables).
 */
function lineProbeServes(this: Pick<ClosedStateLockHost, '_registry' | 'getDriver' | 'resolveEnginePosture'>, object: string, master: string): boolean {
  const driver = this.getDriver(object);
  if (!driverCompilesReadableIdsLeaf(driver)) return false;
  if (this.getDriver(master) !== driver) return false;
  const masterSchema = this._registry.getObject(master);
  if (isFederatedObject(masterSchema)) return false;
  if (postureEnforcesWall(this.resolveEnginePosture()) &&
    isDriverTenantScopedSchema(this._registry.getObject(object) as never) !== isDriverTenantScopedSchema(masterSchema as never)) return false;
  return true;
}

function andWhere(where: unknown, extra: FilterCondition): FilterCondition {
  if (where === undefined || where === null) return extra;
  if (typeof where === 'object' && !Array.isArray(where) && Object.keys(where as object).length === 0) return extra;
  return { $and: [where as FilterCondition, extra] } as FilterCondition;
}

/**
 * [D4] Judge a predicate update or delete, whole, before any row is written.
 *
 * - The record's own state: one existence probe, the write's own composed
 *   predicate joined to the closed predicate.
 * - A line's masters: one probe through a semi-join to the master where the
 *   store can run it ({@link lineProbeServes}); otherwise the write's one read
 *   of its matched rows, under the engine's per-row ceiling, and one read of
 *   the masters those rows hang under. A set over the ceiling cannot be
 *   judged and is refused.
 * - An update that moves every matched line to a named master: that master,
 *   through the caller's read door first.
 */
export async function judgeClosedStatePredicateWrite(this: ClosedStateLockHost, write: ClosedStatePredicateWrite): Promise<void> {
  return sayUnjudged.call(this, judgePredicateWrite.call(this, write), write.context);
}

async function judgePredicateWrite(this: ClosedStateLockHost, write: ClosedStatePredicateWrite): Promise<void> {
  const { object, verb, ast, payload, context } = write;
  if (!boundByClosedStates(context)) return;
  const unit = closedStateUnitOf.call(this, object);
  if (!unit) return;
  if (verb === 'update' && carriedKeys(payload).length === 0) return;
  const refuse = (detail: string) => closedStateLockError(object, verb, 'cannot_judge', undefined, detail);
  const driver = this.getDriver(object);
  const probe = async (where: FilterCondition): Promise<boolean> => {
    try {
      const rows = (await driver.find(object, { object, where, fields: ['id'], limit: 1 }, write.driverOptions)) as unknown[] | null;
      return Array.isArray(rows) && rows.length > 0;
    } catch (error) {
      throw Object.assign(refuse('the probe for a closed record failed'), { cause: error });
    }
  };
  if (unit.own && await probe(andWhere(ast.where, closedPredicate(unit.own)))) {
    // Matched by a predicate: no one row is named, so no title (the label form).
    throw await sayClosed.call(this, closedStateLockError(object, verb, 'record_closed'), { kind: 'record', object }, context);
  }
  const masterClosed = (master: string) =>
    sayClosed.call(this, closedStateLockError(object, verb, 'master_closed', master), { kind: 'master', master }, context);
  let matched: ReadonlyArray<Record<string, unknown>> | undefined;
  const matchedRows = async (): Promise<ReadonlyArray<Record<string, unknown>>> => {
    if (matched) return matched;
    let rows: ReadonlyArray<Record<string, unknown>> | null;
    try {
      rows = await write.readMatchedRows();
    } catch (error) {
      throw Object.assign(refuse('the read of the rows it matches failed'), { cause: error });
    }
    matched = (rows ?? []).filter((r): r is Record<string, unknown> => r != null && typeof r === 'object');
    if (matched.length > MAX_BULK_PER_ROW_HOOK_ROWS) {
      throw refuse(`its store cannot run the line probe and it matches ${matched.length} rows, over the engine's per-row ceiling of ${MAX_BULK_PER_ROW_HOOK_ROWS}`);
    }
    return matched;
  };
  for (const edge of unit.masters) {
    if (lineProbeServes.call(this, object, edge.master)) {
      const semiJoin = { [edge.fk]: { $in: ReadableIds.compose(ReadableIds.of(edge.master), closedPredicate(edge.closed)) } } as FilterCondition;
      if (await probe(andWhere(ast.where, semiJoin))) throw await masterClosed(edge.master);
    } else {
      const ids: string[] = [];
      for (const row of await matchedRows()) {
        const id = scalarIdOf(row[edge.fk]);
        if (id === undefined) throw refuse(`a matched row's '${edge.fk}' does not hold one id`);
        if (id !== null) ids.push(id);
      }
      if (await anyClosedAmong.call(this, edge.master, ids, edge.closed, context, refuse)) {
        throw await masterClosed(edge.master);
      }
    }
    if (verb === 'update' && payload && Object.prototype.hasOwnProperty.call(payload, edge.fk)) {
      const named = scalarIdOf(payload[edge.fk]);
      if (named === undefined) throw refuse(`the master named by '${edge.fk}' is not one id`);
      if (named !== null && await namedMastersClosed.call(this, edge, [named], context, refuse)) {
        throw await masterClosed(edge.master);
      }
    }
  }
}

/**
 * [D6] Judge the set a delete's cascade will remove, collected whole before
 * any row is removed (`engine-cascade-planning.ts#cascadeDeleteRelations`).
 * Refused whole when a member is closed, or is a line of a closed record. The
 * refusal names the record the caller asked to delete and the object whose
 * closed record stands in the way, and nothing else (D8): the record by its
 * title as the caller is served it where `named` (the ids the delete named,
 * never the set planned so far) holds exactly one, else by its object's label
 * alone. A delete that names its rows by a predicate passes none.
 */
export async function judgeClosedStateCascadeSet(
  this: Pick<ClosedStateLockHost, '_registry' | 'resolveObjectName' | 'getDriver' | 'buildDriverOptions' | 'resolveEnginePosture' | 'validationMessageContext' | 'facade' | 'logger'>,
  root: string,
  members: ReadonlyMap<string, ReadonlySet<string>>,
  context: ExecutionContext | undefined,
  named: ReadonlyArray<string | number> = [],
): Promise<void> {
  return sayUnjudged.call(this, judgeCascadeSet.call(this, root, members, context, named), context);
}

async function judgeCascadeSet(
  this: Pick<ClosedStateLockHost, '_registry' | 'resolveObjectName' | 'getDriver' | 'buildDriverOptions' | 'resolveEnginePosture' | 'validationMessageContext' | 'facade' | 'logger'>,
  root: string,
  members: ReadonlyMap<string, ReadonlySet<string>>,
  context: ExecutionContext | undefined,
  named: ReadonlyArray<string | number>,
): Promise<void> {
  if (!boundByClosedStates(context)) return;
  const refuse = (detail: string) => closedStateLockError(root, 'delete', 'cannot_judge', undefined, detail);
  const blocked = async (blockingObject: string) =>
    sayClosed.call(
      this,
      closedStateLockError(root, 'delete', 'cascade_reaches_closed', blockingObject),
      { kind: 'delete_blocked', object: root, row: named.length === 1 ? await storedTitleRow.call(this, root, named[0]!, context) : undefined, blockingObject },
      context,
    );
  for (const [object, idSet] of members) {
    const unit = closedStateUnitOf.call(this, object);
    if (!unit || idSet.size === 0) continue;
    const parts = chunks([...idSet].map(String));
    const driver = this.getDriver(object);
    const opts = this.buildDriverOptions(object, context);
    // Asked of the store, per chunk of the set's ids: one existence probe.
    const probe = async (part: ReadonlyArray<string>, extra: FilterCondition): Promise<boolean> => {
      try {
        const rows = (await driver.find(object, { object, where: andWhere(idIn(part), extra), fields: ['id'], limit: 1 }, opts)) as unknown[] | null;
        return Array.isArray(rows) && rows.length > 0;
      } catch (error) {
        throw Object.assign(refuse(`the rows of '${object}' its cascade reaches could not be read`), { cause: error });
      }
    };
    if (unit.own) {
      for (const part of parts) {
        if (await probe(part, closedPredicate(unit.own))) throw await blocked(object);
      }
    }
    for (const edge of unit.masters) {
      if (lineProbeServes.call(this, object, edge.master)) {
        // The predicate door's semi-join, scoped to the set's ids.
        const semiJoin = { [edge.fk]: { $in: ReadableIds.compose(ReadableIds.of(edge.master), closedPredicate(edge.closed)) } } as FilterCondition;
        for (const part of parts) {
          if (await probe(part, semiJoin)) throw await blocked(edge.master);
        }
        continue;
      }
      // A store that cannot run the semi-join: the set's foreign keys, then
      // one probe of the masters they name (D4's stated fallback).
      const masterIds: string[] = [];
      try {
        for (const part of parts) {
          const rows = (await driver.find(object, { object, where: idIn(part), fields: ['id', edge.fk], limit: part.length }, opts)) as Array<Record<string, unknown>> | null;
          for (const row of rows ?? []) {
            if (!row || typeof row !== 'object') continue;
            const id = scalarIdOf(row[edge.fk]);
            if (id === undefined) throw refuse(`a '${object}' row its cascade reaches does not hold one id in '${edge.fk}'`);
            if (id !== null) masterIds.push(id);
          }
        }
      } catch (error) {
        if ((error as { reason?: unknown })?.reason === 'cannot_judge') throw error;
        throw Object.assign(refuse(`the rows of '${object}' its cascade reaches could not be read`), { cause: error });
      }
      if (await anyClosedAmong.call(this, edge.master, masterIds, edge.closed, context, refuse)) {
        throw await blocked(edge.master);
      }
    }
  }
}

/**
 * [D8] The title column of the one record a delete names, read by the engine
 * from the store (inside the caller's organization scope and unit of work), so
 * the refusal can name it as the caller is served it ({@link servedTitleOf}).
 * Read only on the refusal path. A read that fails is reported at `warn` and
 * names no title: the refusal stands whole either way, and only its wording
 * falls back to the label form.
 */
async function storedTitleRow(
  this: Pick<ClosedStateLockHost, '_registry' | 'getDriver' | 'buildDriverOptions' | 'logger'>,
  object: string,
  id: string | number,
  context: ExecutionContext | undefined,
): Promise<Record<string, unknown> | undefined> {
  const field = titleFieldOf(this, object);
  if (!field) return undefined;
  try {
    const rows = (await this.getDriver(object).find(
      object,
      { object, where: { id }, fields: ['id', field], limit: 1 },
      this.buildDriverOptions(object, context),
    )) as Array<Record<string, unknown>> | null;
    return Array.isArray(rows) && rows[0] && typeof rows[0] === 'object' ? rows[0] : undefined;
  } catch (error) {
    this.logger?.warn(
      `[closed-state] the title of the '${object}' record a refused delete names could not be read; the refusal names its object's label instead`,
      { object, error: (error as Error)?.message ?? String(error) },
    );
    return undefined;
  }
}

/**
 * [D7] Restore: an entry that would put a row back under a LIVE, closed master
 * that is not itself part of the entry is refused before anything is written.
 * `parents` lists, for each such reference, the line's object and field and
 * the live master's id.
 */
export async function judgeClosedStateRestore(
  this: Pick<ClosedStateLockHost, '_registry' | 'getDriver' | 'buildDriverOptions' | 'validationMessageContext'>,
  parents: ReadonlyArray<{ object: string; field: string; master: string; id: string }>,
  context: ExecutionContext | undefined,
): Promise<void> {
  return sayUnjudged.call(this, judgeRestore.call(this, parents, context), context);
}

async function judgeRestore(
  this: Pick<ClosedStateLockHost, '_registry' | 'getDriver' | 'buildDriverOptions' | 'validationMessageContext'>,
  parents: ReadonlyArray<{ object: string; field: string; master: string; id: string }>,
  context: ExecutionContext | undefined,
): Promise<void> {
  if (!boundByClosedStates(context)) return;
  const byMaster = new Map<string, { closed: ClosedValues; ids: string[]; object: string }>();
  for (const p of parents) {
    // Named as the restore's own judgement names it: the reference as declared.
    const master = p.master;
    const closed = closedValuesOf(this._registry.getObject(master));
    if (!closed) continue;
    const slot = byMaster.get(master) ?? { closed, ids: [], object: p.object };
    slot.ids.push(p.id);
    byMaster.set(master, slot);
  }
  for (const [master, { closed, ids, object }] of byMaster) {
    const refuse = (detail: string) => closedStateLockError(object, 'restore', 'cannot_judge', undefined, detail);
    if (await anyClosedAmong.call(this, master, ids, closed, context, refuse)) {
      throw await sayClosed.call(this, closedStateLockError(object, 'restore', 'master_closed', master), { kind: 'master', master }, context);
    }
  }
}
