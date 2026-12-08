// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D9] The one lock read, owned by the data layer: the body of
 * `ObjectQL#getRecordLock` and `ObjectQL#getRecordLocks`.
 *
 * ## The answer
 *
 * For each record the caller can read, `{ locked, lockSource?, lockReason? }`,
 * with `lockSource` and `lockReason` present exactly when `locked` is true
 * (`RecordLockSchema`, `@objectstack/spec/api`); `null` for a record the caller
 * cannot read or that does not exist, told apart by nothing.
 *
 * ## Two producers, composed here
 *
 * - **Closed states** ({@link closedStateLocks}): the engine's own judgement
 *   (`closed-state-lock.ts`). A record is closed when its stored state is one
 *   of its object's `closedStates`; a `master_detail` line is held while a
 *   master it hangs under is closed. Read by the engine itself, straight from
 *   the store: above the caller's grants (field permissions on the state field
 *   included, D9) and inside the caller's organization scope.
 * - **Approvals**: the approvals plugin's judgement, through the internal seam
 *   {@link APPROVAL_RECORD_LOCK_PRODUCER}. Absent (no approvals plugin, or one
 *   that binds no lock), only closed states lock: the read exists without it.
 *   A third producer is a new decision, not a registration.
 *
 * One answer when several hold: `closed_state` before `approval`; within a
 * reason, `master` before `record`.
 *
 * ## Who is answered
 *
 * Readability is read AS THE CALLER, the anchor of each form's approvals-family
 * counterpart (D9; seat ruling 7152650156 keeps the two apart):
 *  - one record: any row the caller's by-id read hands back counts, under
 *    whatever spelling of the id the engine hands back; the record is judged by
 *    the id the engine spells;
 *  - a page: a row counts only when the caller's `$in` read hands back the row
 *    whose id IS the asked id.
 * A refusal of the read itself (no read on the object) is thrown, the same for
 * every id.
 *
 * The read describes the lock as it binds a caller: a system context is bound
 * by neither lock (D5), and the read does not answer for one.
 *
 * ## What it never carries
 *
 * Which field or value closed the record, a request id, or participants.
 *
 * ## Reads
 *
 * The caller's readability read; for an object that declares `closedStates`,
 * one store read of the closed rows among the readable ids; for a line of such
 * a master, one store read of the lines' foreign keys and one of the closed
 * masters, per edge; then the approvals producer, when one is bound. An object
 * that neither declares the key nor is a line of one that does reads nothing
 * for closed states. A closed-state store read that fails is thrown, never read
 * as open. The approvals producer answers by its own rules: its reads of the
 * approval bookkeeping degrade to "no request" on failure, as its write hooks
 * do, so a failed bookkeeping read reads as not held by an approval.
 */

import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { FilterCondition } from '@objectstack/spec/data';
import { RECORD_LOCKS_MAX_RECORD_IDS, type RecordLock } from '@objectstack/spec/api';
import { closedPredicate, closedStateUnitOf, type ClosedStateLockHost } from './closed-state-lock.js';

/**
 * [ADR-0162 D9] The engine slot the approvals plugin fills with its producer
 * (`@objectstack/plugin-approvals` `record-lock-producer.ts`), read at use and
 * never cached. Internal to the two packages: not exported from this package's
 * entry, and spelled there by the same `Symbol.for` key. `Symbol.for` because
 * the package ships an ESM and a CJS build and a process may load both.
 */
export const APPROVAL_RECORD_LOCK_PRODUCER: unique symbol = Symbol.for('objectstack.objectql.approvalRecordLockProducer');

/**
 * The approvals producer's answer for `recordIds` of `object` (each an id the
 * engine spells, the caller able to read every one): the ids an approval holds,
 * each with whose approval holds it. The source is REQUIRED: an id held with no
 * known source is not an answer this seam can carry. An id absent from the map
 * is not held by an approval.
 */
export type ApprovalRecordLockProducer = (
  object: string,
  recordIds: readonly string[],
) => Promise<ReadonlyMap<string, 'record' | 'master'>>;

/**
 * The engine's store members the closed-state producer uses — the engine's
 * update facet host (`updateHost`), which the closed-state lock's own write
 * judgements are handed too.
 */
export type RecordLockStoreHost = Pick<ClosedStateLockHost, '_registry' | 'resolveObjectName' | 'getDriver' | 'buildDriverOptions'>;

/**
 * The engine itself, as the read sees it: its public read (the readability
 * anchor, as the caller), and the object whose
 * {@link APPROVAL_RECORD_LOCK_PRODUCER} slot is read at use.
 */
export interface RecordLockEngine {
  find(object: string, query: Record<string, unknown>): Promise<any[]>;
}

/** What the two bodies are handed: the store host and the engine. */
interface RecordLockReadHost {
  readonly store: RecordLockStoreHost;
  readonly engine: RecordLockEngine;
}

/** The refusal of a page over {@link RECORD_LOCKS_MAX_RECORD_IDS}, or of a malformed id list. */
function recordLocksRefusal(message: string): Error {
  return Object.assign(new Error(message), { code: 'VALIDATION_ERROR', status: 400, statusCode: 400, httpStatus: 400 });
}

function idIn(ids: readonly string[]): FilterCondition {
  return { id: ids.length === 1 ? ids[0] : { $in: [...ids] } } as FilterCondition;
}

function andWhere(a: FilterCondition, b: FilterCondition): FilterCondition {
  return { $and: [a, b] } as FilterCondition;
}

/** A scalar foreign key, or `null`: an empty or non-scalar value names no one master. */
function scalarId(value: unknown): string | null {
  if (typeof value === 'string') return value === '' ? null : value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

/** What the closed-state producer found among the readable ids. */
interface ClosedStateLocks {
  readonly own: ReadonlySet<string>;
  readonly master: ReadonlySet<string>;
}

/**
 * [D9, D2, D3] The closed-state producer: which of `ids` (readable, as the
 * engine spells them) are closed on their own state, and which are lines of a
 * closed master. The engine's own reads, straight from the store, inside the
 * caller's organization scope.
 *
 * Lines are judged with two reads per edge (the lines' foreign keys, then the
 * closed masters among the ids they name), not with the one-statement line
 * probe the closed-state WRITE judgement uses (`lineProbeServes` and the
 * composed `ReadableIds` semi-join in `closed-state-lock.ts`). That probe
 * serves only where the line and the master share a driver that compiles the
 * semi-join leaf, the master is not federated and, under a walled posture,
 * both have the same tenancy class; every other store needs these two reads
 * anyway. The cost is bounded: at most {@link RECORD_LOCKS_MAX_RECORD_IDS} ids
 * per read, so one foreign-key read for the page and one master read per
 * `master_detail` edge, each by an id list of at most that size.
 */
async function closedStateLocks(
  this: RecordLockStoreHost,
  object: string,
  ids: readonly string[],
  context: ExecutionContext | undefined,
): Promise<ClosedStateLocks> {
  const own = new Set<string>();
  const master = new Set<string>();
  const unit = closedStateUnitOf.call(this, object);
  if (!unit || ids.length === 0) return { own, master };
  const driver = this.getDriver(object);
  const opts = this.buildDriverOptions(object, context);
  if (unit.own) {
    const rows = (await driver.find(
      object,
      { object, where: andWhere(idIn(ids), closedPredicate(unit.own)), fields: ['id'], limit: ids.length },
      opts,
    )) as Array<Record<string, unknown>> | null;
    for (const row of rows ?? []) if (row && row.id != null) own.add(String(row.id));
  }
  if (unit.masters.length > 0) {
    const fks = [...new Set(unit.masters.map((e) => e.fk))];
    const lines = ((await driver.find(
      object,
      { object, where: idIn(ids), fields: ['id', ...fks], limit: ids.length },
      opts,
    )) as Array<Record<string, unknown>> | null ?? []).filter((r) => r && r.id != null);
    for (const edge of unit.masters) {
      const masterIds = [...new Set(lines.map((r) => scalarId(r[edge.fk])).filter((v): v is string => v !== null))];
      if (masterIds.length === 0) continue;
      const closed = (await this.getDriver(edge.master).find(
        edge.master,
        { object: edge.master, where: andWhere(idIn(masterIds), closedPredicate(edge.closed)), fields: ['id'], limit: masterIds.length },
        this.buildDriverOptions(edge.master, context),
      )) as Array<Record<string, unknown>> | null;
      const closedIds = new Set((closed ?? []).filter((r) => r && r.id != null).map((r) => String(r.id)));
      if (closedIds.size === 0) continue;
      for (const line of lines) {
        const fk = scalarId(line[edge.fk]);
        if (fk !== null && closedIds.has(fk)) master.add(String(line.id));
      }
    }
  }
  return { own, master };
}

/** The approvals producer bound on the engine, or `undefined`. */
function approvalProducerOf(facade: object): ApprovalRecordLockProducer | undefined {
  const slot = (facade as Record<symbol, unknown>)[APPROVAL_RECORD_LOCK_PRODUCER];
  return typeof slot === 'function' ? (slot as ApprovalRecordLockProducer) : undefined;
}

/** [D9] One answer for one readable record, the reasons ordered as D9 orders them. */
function composeAnswer(id: string, closed: ClosedStateLocks, approval: ReadonlyMap<string, 'record' | 'master'>): RecordLock {
  if (closed.master.has(id)) return { locked: true, lockSource: 'master', lockReason: 'closed_state' };
  if (closed.own.has(id)) return { locked: true, lockSource: 'record', lockReason: 'closed_state' };
  const held = approval.get(id);
  if (held === 'master' || held === 'record') return { locked: true, lockSource: held, lockReason: 'approval' };
  return { locked: false };
}

/** Both producers' judgement for `ids` (readable, as the engine spells them). */
async function judge(
  this: RecordLockReadHost,
  object: string,
  ids: readonly string[],
  context: ExecutionContext | undefined,
): Promise<Map<string, RecordLock>> {
  const out = new Map<string, RecordLock>();
  if (ids.length === 0) return out;
  const closed = await closedStateLocks.call(this.store, object, ids, context);
  const producer = approvalProducerOf(this.engine);
  const approval = producer ? await producer(object, ids) : new Map<string, 'record' | 'master'>();
  for (const id of ids) out.set(id, composeAnswer(id, closed, approval));
  return out;
}

function registryName(host: Pick<RecordLockStoreHost, 'resolveObjectName'>, object: string): string {
  try {
    return host.resolveObjectName(object);
  } catch {
    return object;
  }
}

/**
 * [D9] The lock of one record, as the caller: `null` when the caller cannot
 * read it or it does not exist.
 */
export async function getRecordLock(
  store: RecordLockStoreHost,
  engine: RecordLockEngine,
  object: string,
  recordId: string,
  options?: { context?: ExecutionContext },
): Promise<RecordLock | null> {
  const host: RecordLockReadHost = { store, engine };
  const context = options?.context;
  const name = String(object ?? '').trim();
  const id = String(recordId ?? '').trim();
  if (!name || !id) return null;
  // The anchor, as the CALLER: any row the by-id read hands back counts.
  const rows = await engine.find(name, { where: { id }, fields: ['id'], limit: 1, context });
  const found = Array.isArray(rows) ? rows[0] : undefined;
  if (!found || found.id == null) return null;
  const spelled = String(found.id);
  const answers = await judge.call(host, registryName(store, name), [spelled], context);
  return answers.get(spelled) ?? { locked: false };
}

/**
 * [D9] The lock of each of a page of records, as the caller: entry `i` answers
 * `recordIds[i]`, `null` for a record the caller cannot read or that does not
 * exist. At most {@link RECORD_LOCKS_MAX_RECORD_IDS} ids, else refused whole
 * (`400 VALIDATION_ERROR`); a blank id answers `null`.
 */
export async function getRecordLocks(
  store: RecordLockStoreHost,
  engine: RecordLockEngine,
  object: string,
  recordIds: readonly string[],
  options?: { context?: ExecutionContext },
): Promise<Array<RecordLock | null>> {
  const host: RecordLockReadHost = { store, engine };
  const context = options?.context;
  if (!Array.isArray(recordIds)) throw recordLocksRefusal('The page lock read takes a list of record ids.');
  if (recordIds.length > RECORD_LOCKS_MAX_RECORD_IDS) {
    throw recordLocksRefusal(
      `The page lock read carries ${recordIds.length} ids; one read carries at most ${RECORD_LOCKS_MAX_RECORD_IDS}. Nothing was read.`,
    );
  }
  const name = String(object ?? '').trim();
  const ids = recordIds.map((recordId) => String(recordId ?? '').trim());
  const asked = [...new Set(ids.filter((id) => id !== ''))];
  if (!name || asked.length === 0) return ids.map(() => null);
  // The anchor, as the CALLER: a row counts only when its id IS the asked id.
  const rows = await engine.find(name, { where: { id: { $in: asked } }, fields: ['id'], limit: asked.length, context });
  const readable = new Set((Array.isArray(rows) ? rows : []).filter((r) => r && r.id != null).map((r) => String(r.id)));
  const readableAsked = asked.filter((id) => readable.has(id));
  const answers = await judge.call(host, registryName(store, name), readableAsked, context);
  return ids.map((id) => (readable.has(id) ? answers.get(id) ?? { locked: false } : null));
}
