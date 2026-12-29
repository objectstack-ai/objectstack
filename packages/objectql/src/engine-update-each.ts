// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44290] `updateEach`: change many rows of one object in one call, each with
 * its own values and its own condition.
 *
 * ## It has no rules of its own
 *
 * An entry `{ where, data }` means the conditional update
 * `update(data, { where, multi: true })`, and that is what runs:
 * {@link UpdateFacet.update}, once for each entry, with its permission chain,
 * hooks, validation, events and audit. (A `where` of the id alone would be the
 * by-id update, which answers a missing row with 404; {@link predicateOf} keeps
 * it a condition.) What differs is when two of its statements reach the
 * database. Each entry gets a stand-in for the
 * driver ({@link Part.entryHost}) that holds the entry's run
 *
 *  1. at the read of the rows its `where` matches, until every entry has come
 *     as far, and then answers all of them from ONE locked read; and
 *  2. at the write, until every entry has come as far, and then writes all of
 *     them with ONE `bulkUpdate`.
 *
 * Between two holds the entries run one after another in list order, never
 * beside each other, so a hook sees no other hook half done.
 *
 * The condition is judged by the database on the locked row, inside that read,
 * and never compared here. The rows are locked in id order, in a list too long
 * for one read as well, so two calls that take the same rows in opposite order
 * wait for each other instead of ending in a deadlock. (Entries that run one by
 * one lock their rows in list order, as single calls do. A part that was read
 * together and then runs one by one keeps the rows it locked.)
 *
 * ## Two entries for one row
 *
 * The second must see what the first wrote. The list is cut there: the entries
 * before it run to their end, after hooks included, and the rest starts over.
 * Two spellings of one id (`7` and `07`, or two letter cases under a collation
 * that ignores case) show only in what the database answers
 * ({@link Part.readRows}). So where an entry spells an id unlike the row that
 * was read for it, that part of the list, up to the next repeated id, runs one
 * by one. No hook of it has run by then. Two spellings of a row that neither
 * entry got are not noticed: if a hook then makes the first one's condition
 * hold, the second is read before the first has written. It is left unchanged,
 * or, where its own condition holds before and after that write, it is written,
 * and its hooks were handed the earlier row.
 *
 * ## Entries that share one `data` object
 *
 * Each keeps its own values: an entry runs on its own copy ({@link ownData}).
 * The caller's object stays as it was.
 *
 * ## A hook that writes a row of the list
 *
 * Its write happens while rows that were read together are still held, so what
 * was read may no longer be true ({@link Part.moved}, {@link Part.write}):
 * once anything was written in this transaction, an entry that has not started
 * its hooks starts over ({@link Part.startOver}) and reads its own row, so its
 * permissions and the closed-state lock are asked again as a single call asks
 * them now, and an entry that is ready to write sends its own conditional
 * `updateMany`, as the single call does. The database then judges the condition
 * again, and an entry it no longer holds for is left unchanged.
 *
 * An entry that stores a computed value reads its row again after its before
 * hooks, locked (`stored-expression-fresh-row.ts`). It is held there until the
 * before hooks of all entries have run, so the value is worked out from what
 * they left, and the row is read again only if anything was written.
 *
 * ## A parent's roll-up that could not be recomputed
 *
 * `SummaryRecomputeError` says the write was stored, so it stops no other
 * entry. The rest of the list runs, a transaction this call opened commits, and
 * then ONE such error is thrown, with every failure and this call's answer as
 * its `written`.
 *
 * ## A parent's total is summed once
 *
 * All rows are written before the first after hook runs, so the recompute of
 * the first entry of a parent sums them all. The recompute of each later entry
 * would find that total and leave the parent alone. It is not asked for, until a
 * write in this transaction may have moved it (`update-each-roll-ups.ts`). What
 * is written, in what order, and what a hook reads are the same without it.
 *
 * ## Where the statements cannot be joined
 *
 * A locked read needs `supports.lockRows` and an open transaction. Without
 * them the entries run one by one as ordinary conditional updates, hooks and
 * write of one before those of the next. That is slower, and a before hook then
 * sees what earlier entries wrote.
 *
 * So does every list on an object whose updates are judged on other stored
 * records ({@link judgedOnOtherRecords}), or with a condition on one
 * ({@link readsRelated}): each entry must find what the earlier ones wrote,
 * their roll-ups included.
 *
 * ## In a transaction that is already open
 *
 * A refused entry leaves the earlier ones written there, and the caller decides.
 * Not where a hook on the object's updates asks with `requireTransaction:
 * 'savepoint'` (ADR-0172 D2): then the whole call runs in one savepoint, and a
 * refused entry undoes every entry. The entries open none themselves
 * ({@link inTheUnitOfTheCall}): they are open at once, and a driver has one
 * savepoint of a handle open at a time.
 *
 * ## An error that a middleware kept
 *
 * Where the call has one unit for all its entries, its own transaction or that
 * savepoint, an entry that failed may have written before it did, and only the
 * end of the unit undoes that. So a middleware that catches the error of an
 * entry's own work does not save the call: the entries after it run, and then the
 * call throws the first such error, and all of it is undone
 * ({@link inTheUnitOfTheCall}).
 */

import type { EngineUpdateEachEntry, EngineUpdateEachResult, IDataDriver } from '@objectstack/spec/contracts';
import type { DriverOptions } from '@objectstack/spec/data';
import { MAX_BULK_PER_ROW_HOOK_ROWS, driverSupportsTransactions, isPlatformObjectSchema, referenceTargetOf } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { planStoredExpressions } from './engine-top-level.js';
import { UpdateFacet, type UpdateHost } from './engine-update.js';
import type { HooksAndFunctionsHost } from './engine-hooks-and-functions.js';
import type { ObjectQL } from './engine.js';
import { isExternalDriverFloor } from './external-driver-floor.js';
import { copyValue } from './hook-stored-row.js';
import { isNoOperatorObject } from './no-operator-object-door.js';
import { SummaryRecomputeError } from './summary-errors.js';
import { collectPredicateRelationships, hasParentScopedReadonlyWhenInPayload, hasParentScopedRequiredWhen } from './validation/rule-validator.js';
import { StandingRollUps, type RollUpsAsked } from './update-each-roll-ups.js';
import { writesInTransaction } from './write-epoch.js';

type Row = Record<string, unknown>;

/** The engine members beyond {@link UpdateHost} this module reads. */
export interface UpdateEachUnit
  extends Pick<HooksAndFunctionsHost, 'defaultDriver' | 'drivers' | 'isClosedUnitHandle' | 'txStore'> {}

/** The engine's index of its roll-ups. */
type RollUps = RollUpsAsked;

/** Entries read by one locked read, at most: a longer list saves no measurable time. */
const ENTRIES_PER_READ = 500;

/** Values one locked read binds, at most; PostgreSQL counts them in 16 bits. */
const VALUES_PER_READ = 30_000;

const BY_ID = [{ field: 'id', order: 'asc' }];

const SILENT: UpdateHost['logger'] = Object.freeze({
  debug() {}, info() {}, warn() {}, error() {}, fatal() {},
}) as unknown as UpdateHost['logger'];

/** What the entries of one call come to: the positions left unchanged, and the roll-ups left stale. */
interface Outcome {
  readonly unchanged: number[];
  readonly stale: SummaryRecomputeError['failures'][number][];
}

/** Keep a roll-up failure of a stored entry for the end of the call; throw anything else. */
function keepStaleSummary(error: unknown, stale: Outcome['stale']): void {
  if (!(error instanceof SummaryRecomputeError)) throw error;
  stale.push(...error.failures);
}

/** The error of an entry this module ended on purpose. It is no refusal. */
class EntryEnded extends Error {
  constructor() { super('updateEach: this entry was ended'); }
}

/** The run of one entry. */
interface EntryRun {
  readonly position: number;
  /** The id the entry names. */
  readonly id: string;
  /** The run itself; never rejects, `failure` holds what it ended in. */
  settled: Promise<void>;
  failure?: { error: unknown };
  /** Where the run is held, and how it goes on. */
  held?: { at: 'read' | 'again' | 'write'; resume(value: unknown): void; reject(error: Error): void };
  /** Tells whoever set the run going that it is held. */
  arrived?: () => void;
  /** The operation; its `ast.where` is the predicate the middleware chain composed. */
  op?: { ast?: { where?: unknown } };
  readOptions?: DriverOptions;
  row?: Row;
  write?: { query: unknown; data: Row; options?: DriverOptions };
  written?: boolean;
  /** An entry ended on purpose, whose failure is not one to log. */
  ended?: boolean;
}

/** `updateEach`'s refusal of a call it cannot read: 400, before anything runs. */
function refuseCall(object: string, why: string): never {
  throw Object.assign(new Error(`updateEach('${object}') ${why}`), { code: 'VALIDATION_ERROR', status: 400 });
}

const isPlainObject = (value: unknown): value is Row => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** The id an entry names, or `undefined` when its `where` does not name one row. */
function idOf(where: unknown): string | undefined {
  const id = isPlainObject(where) ? where.id : undefined;
  return (typeof id === 'string' && id !== '') || (typeof id === 'number' && Number.isFinite(id)) ? String(id) : undefined;
}

/** An entry's `where` as a condition: with the id alone, `update` would take the by-id path. */
function predicateOf(where: EngineUpdateEachEntry['where']): Record<string, unknown> {
  return Object.keys(where).length > 1 ? where : { id: { $in: [where.id] } };
}

/** An entry's own copy of its `data`: entries that share one object each keep their own values. */
function ownData(entry: EngineUpdateEachEntry): Row {
  return copyValue(entry.data, new Map()) as Row;
}

/**
 * Whether an update of this object is judged on, or stores a value worked out
 * from, more than its own row, so that what one entry wrote can decide a later
 * one:
 *
 *  - a reference to the object itself (`lookup`, `master_detail`, `tree`): the
 *    referenced record may be one of the list. The check that no record stands
 *    under itself (`tree-parent-cycle.ts`), the closed-state lock and the lock of
 *    a followed currency code read it;
 *  - a roll-up over the object's own records, or over an object whose roll-ups
 *    lead back to it ({@link rollsUpIntoItself}): an entry's write changes the
 *    row of another;
 *  - a validation rule that reads through a reference, or a field's
 *    `readonlyWhen` or `requiredWhen`, or a required field's `visibleWhen`,
 *    that reads `parent`: that record may hold a roll-up over the list. Asked of
 *    the functions by which `update` itself decides to read these records;
 *  - a stored computed value whose expression reads through a reference, for the
 *    same reason, asked of the plan it is computed by;
 *  - a platform object, whose own package judges its writes in hooks.
 */
export function judgedOnOtherRecords(host: UpdateHost, rollUps: RollUps, object: string): boolean {
  const schema = host.getSchema(object);
  const fields: Record<string, unknown> = schema?.fields ?? {};
  return isPlatformObjectSchema(schema)
    || Object.values(fields).some((field) => isReferenceTo(host, object, field))
    || rollsUpIntoItself(rollUps, object)
    || collectPredicateRelationships(schema as never).size > 0
    || hasParentScopedRequiredWhen(schema as never)
    || hasParentScopedReadonlyWhenInPayload(schema as never, fields)
    || planStoredExpressions(schema).some((entry) => entry.hops !== undefined);
}

function isReferenceTo(host: UpdateHost, object: string, field: unknown): boolean {
  const target = referenceTargetOf(field);
  if (target === undefined || target === object) return target === object;
  try { return host.resolveObjectName(target) === object; } catch { return false; }
}

/**
 * Whether the roll-ups over this object lead back to it, along any number of
 * objects. Asked of the index they are recomputed by, and not of the field
 * types: a roll-up may name a text column as its link.
 */
function rollsUpIntoItself(rollUps: RollUps, object: string): boolean {
  const seen = new Set([object]);
  for (const child of seen) {
    for (const { parentObject } of rollUps.getSummaryDescriptors(child)) {
      if (parentObject === object) return true;
      seen.add(parentObject);
    }
  }
  return false;
}

/**
 * Whether a condition asks for a value of a referenced record
 * (`{ account: { tier: 'gold' } }`): `update` looks those records up before the
 * read that is shared.
 */
function readsRelated(where: unknown, fields: Record<string, unknown>): boolean {
  if (Array.isArray(where)) return where.some((part) => readsRelated(part, fields));
  if (!isPlainObject(where)) return false;
  return Object.entries(where).some(([key, value]) => (
    key.startsWith('$') ? readsRelated(value, fields) : referenceTargetOf(fields[key]) !== undefined && isNoOperatorObject(value)
  ));
}

/** Judge the call before anything runs. */
function judgeEntries(object: string, entries: unknown): asserts entries is EngineUpdateEachEntry[] {
  if (!Array.isArray(entries)) refuseCall(object, 'takes a list of `{ where, data }` entries.');
  if (entries.length > MAX_BULK_PER_ROW_HOOK_ROWS) {
    refuseCall(object, `takes at most ${MAX_BULK_PER_ROW_HOOK_ROWS} entries, and this call has ${entries.length}. Split the list.`);
  }
  entries.forEach((entry: unknown, i) => {
    if (!isPlainObject(entry)) refuseCall(object, `entry ${i} is not a \`{ where, data }\` object.`);
    const unknown = Object.keys(entry).filter((key) => key !== 'where' && key !== 'data');
    if (unknown.length > 0) refuseCall(object, `entry ${i} has ${unknown.map((k) => `'${k}'`).join(', ')}; an entry takes \`where\` and \`data\`.`);
    if (idOf(entry.where) === undefined) {
      refuseCall(object, `entry ${i} does not name one row: its \`where\` needs a plain \`id\`, and may add conditions beside it.`);
    }
    if (!isPlainObject(entry.data)) refuseCall(object, `entry ${i} has no \`data\` object.`);
    if (entry.data.id !== undefined) refuseCall(object, `entry ${i} has an \`id\` in its \`data\`; the row is named by \`where\`, and its id does not change.`);
  });
}

/** Run {@link judgeEntries}, open the transaction the call needs, and run the entries. */
export async function updateEach(
  host: UpdateHost,
  unit: UpdateEachUnit,
  rollUps: RollUps,
  engine: Pick<ObjectQL, 'transaction'>,
  object: string,
  entries: readonly EngineUpdateEachEntry[],
  options?: { context?: ExecutionContext },
): Promise<EngineUpdateEachResult> {
  object = host.resolveObjectName(object);
  judgeEntries(object, entries);
  const unknown = Object.keys(options ?? {}).filter((key) => key !== 'context');
  if (unknown.length > 0) refuseCall(object, `does not know the option ${unknown.map((k) => `'${k}'`).join(', ')}; it takes \`context\`.`);
  if (entries.length === 0) return { changed: 0, unchanged: [] };

  const driver = host.getDriver(object);
  const context = options?.context;
  const threaded = context?.transaction;
  const open = (threaded !== undefined && !unit.isClosedUnitHandle(threaded)) || unit.txStore.getStore()?.transaction !== undefined;
  const fields = host.getSchema(object)?.fields ?? {};
  const joins = !judgedOnOtherRecords(host, rollUps, object) && !entries.some((entry) => readsRelated(entry.where, fields))
    && driver.supports?.lockRows === true && typeof driver.updateMany === 'function' && !isExternalDriverFloor(driver);
  const own = host.opensAfterAbortUnit('afterUpdate', object, context, entries.map((entry) => entry.data));
  const inSavepoint = typeof own === 'object' ? own.around() : undefined;
  /** The first entry that failed, whoever caught its error since. */
  let refused: { error: unknown } | undefined;
  const run = async (inContext: ExecutionContext | undefined, inTransaction: boolean): Promise<Outcome> => {
    const outcome: Outcome = { unchanged: [], stale: [] };
    if (inTransaction && joins && entries.length > 1) await runJoined(entryHost, rollUps, driver, object, entries, inContext, outcome);
    else await runOneByOne(entryHost, object, entries, inContext, outcome);
    if (refused) throw refused.error;
    return outcome;
  };
  const defaultDriver = unit.defaultDriver ? unit.drivers.get(unit.defaultDriver) : undefined;
  const opens = !open && driver === defaultDriver && driverSupportsTransactions(defaultDriver);
  // Undone as a whole on a refusal, so an entry needs no unit of its own.
  const entryHost = opens || inSavepoint ? inTheUnitOfTheCall(host, (error) => { refused ??= { error }; }) : host;
  // The open transaction may be another datasource's: then none holds these rows.
  const runWhereItIs = () => run(context, open && host.buildDriverOptions(object, context)?.transaction !== undefined);
  const { unchanged, stale } = opens
    ? await engine.transaction((inContext: ExecutionContext) => run(inContext, true), context)
    : await (inSavepoint ? inSavepoint(runWhereItIs) : runWhereItIs());
  const answer: EngineUpdateEachResult = { changed: entries.length - unchanged.length, unchanged };
  if (stale.length > 0) throw new SummaryRecomputeError(stale, answer);
  return answer;
}

/**
 * `host` for the entries of a call that is in one unit already: an entry asks for
 * no savepoint of its own, and tells `refused` of the error its own work ended in,
 * before a middleware around it can catch that. A stale roll-up is none: the entry
 * is stored.
 */
function inTheUnitOfTheCall(host: UpdateHost, refused: (error: unknown) => void): UpdateHost {
  return Object.create(host, {
    opensAfterAbortUnit: {
      value: () => 'covered',
    },
    inAfterAbortUnit: {
      value: async (write: () => Promise<unknown>) => {
        try {
          return await write();
        } catch (error) {
          if (!(error instanceof SummaryRecomputeError) && !(error instanceof EntryEnded)) refused(error);
          throw error;
        }
      },
    },
  }) as UpdateHost;
}

/** Every entry as the ordinary conditional update it stands for. `first` is the position of `entries[0]` in the call. */
async function runOneByOne(
  host: UpdateHost,
  object: string,
  entries: readonly EngineUpdateEachEntry[],
  context: ExecutionContext | undefined,
  { unchanged, stale }: Outcome,
  first = 0,
): Promise<void> {
  // A driver without `updateMany` (an external datasource's plugin driver) is
  // left as it is: `update` refuses a conditional write on it in its own words,
  // and a stand-in that has the member would take it past that refusal.
  const writes = typeof host.getDriver(object).updateMany === 'function';
  for (const [i, entry] of entries.entries()) {
    let wrote = false;
    // The answer of `update` is what an after hook may have made of it, so the
    // count is read where the driver gives it.
    const counting = !writes ? host : withDriver(host, object, (real) => ({
      updateMany: async (...args: Parameters<NonNullable<IDataDriver['updateMany']>>) => {
        const count = await real.updateMany!(...args);
        wrote = count > 0;
        return count;
      },
    }));
    try {
      await UpdateFacet.update.call(counting, object, ownData(entry), { where: predicateOf(entry.where), multi: true, context } as never);
    } catch (error) {
      keepStaleSummary(error, stale);
    }
    if (!wrote) unchanged.push(first + i);
  }
}

/** Cut the list where a row is named again, and run part after part. */
async function runJoined(
  host: UpdateHost,
  rollUps: RollUps,
  driver: IDataDriver,
  object: string,
  entries: readonly EngineUpdateEachEntry[],
  context: ExecutionContext | undefined,
  outcome: Outcome,
): Promise<void> {
  let from = 0;
  while (from < entries.length) {
    const ids = new Set<string>();
    let to = from;
    for (; to < entries.length; to += 1) {
      const id = idOf(entries[to]!.where)!;
      if (ids.has(id)) break;
      ids.add(id);
    }
    const part = entries.slice(from, to);
    if (!(await new Part(host, rollUps, driver, object, context).run(part, from, outcome))) {
      await runOneByOne(host, object, part, context, outcome, from);
    }
    from = to;
  }
}

/** `host` with members of `object`'s driver replaced for one `update` run. */
function withDriver(
  host: UpdateHost,
  object: string,
  members: (real: IDataDriver) => Partial<IDataDriver>,
  over: PropertyDescriptorMap = {},
): UpdateHost {
  const real = host.getDriver(object);
  const replaced = members(real) as Record<PropertyKey, unknown>;
  const driver = new Proxy(real, {
    get(target, key) {
      if (Object.prototype.hasOwnProperty.call(replaced, key)) return replaced[key];
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function' ? (value.bind(target) as unknown) : value;
    },
  });
  return Object.create(host, {
    getDriver: { value: (name: string) => (name === object ? driver : host.getDriver(name)) },
    // The gate compares driver identities, so it is asked about the real one.
    enforceTransactionOrigin: {
      value: (name: string, asked: IDataDriver, ...rest: [never, never]) =>
        host.enforceTransactionOrigin(name, asked === driver ? real : asked, ...rest),
    },
    ...over,
  }) as UpdateHost;
}

/** Entries of distinct rows, run together. */
class Part {
  private runs: EntryRun[] = [];
  /** The transaction the driver runs these entries in, and what had been written in it when the rows were read. */
  private transaction: unknown;
  private seenWrites: number | undefined;
  /** The totals recomputed since these entries were written. */
  private readonly standing: StandingRollUps;

  constructor(
    private readonly host: UpdateHost,
    rollUps: RollUps,
    private readonly driver: IDataDriver,
    private readonly object: string,
    private readonly context: ExecutionContext | undefined,
  ) {
    this.standing = new StandingRollUps(rollUps, object, host.getSchema(object)?.fields ?? {});
  }

  /** `first` is the position of `entries[0]` in the call. False when the entries must run one by one: then none has run a hook. */
  async run(entries: readonly EngineUpdateEachEntry[], first: number, { unchanged, stale }: Outcome): Promise<boolean> {
    try {
      // Permissions, in list order. An entry whose rules need no row goes on to its write.
      for (const [i, entry] of entries.entries()) this.runs.push(await this.start(entry, first + i));
      if (!(await this.readRows(this.runs.filter((run) => run.held)))) {
        for (const run of this.runs) await this.end(run);
        return false;
      }
      // Before hooks and validation, in list order.
      for (const [i, entry] of entries.entries()) {
        if (this.runs[i]!.held?.at !== 'read') continue;
        if (this.moved) await this.startOver(i, entry);
        const run = this.runs[i]!;
        if (run.held?.at === 'read') await this.go(run, () => run.held!.resume(run.row ? [run.row] : []));
      }
      // Computed values and validation of the entries that read their row again.
      for (const run of this.runs) {
        if (run.held?.at !== 'again') continue;
        await this.reread(run);
        await this.go(run, () => run.held!.resume(run.row ? [run.row] : []));
      }
      await this.write(this.runs.filter((run) => run.held));
      // After hooks, flows and events, in list order.
      for (const run of this.runs) {
        if (!run.held) continue;
        await this.go(run, () => run.held!.resume(run.written ? 1 : 0)).catch((error: unknown) => keepStaleSummary(error, stale));
      }
    } catch (error) {
      for (const run of this.runs) await this.end(run);
      throw error;
    }
    unchanged.push(...this.runs.filter((run) => !run.written).map((run) => run.position));
    return true;
  }

  /** Set one entry's `update` going, until it is held or done. */
  private async start(entry: EngineUpdateEachEntry, position: number): Promise<EntryRun> {
    const run: EntryRun = { position, id: idOf(entry.where)!, settled: Promise.resolve() };
    const host = this.entryHost(run);
    await this.go(run, () => {
      run.settled = UpdateFacet.update
        .call(host, this.object, ownData(entry), { where: predicateOf(entry.where), multi: true, context: this.context } as never)
        .then(() => {}, (error: unknown) => { run.failure = { error }; });
    });
    return run;
  }

  /**
   * The entry at `i` from its start, once a hook of an earlier entry wrote. That
   * hook may have closed its row, or the record above it, or changed what the
   * caller may do, and all of that was asked before the shared read. No hook of
   * this entry has run. A refusal is thrown as its own `update` words it.
   */
  private async startOver(i: number, entry: EngineUpdateEachEntry): Promise<void> {
    await this.end(this.runs[i]!);
    this.runs[i] = await this.start(entry, this.runs[i]!.position);
    if (this.runs[i]!.held) await this.readOwn(this.runs[i]!);
  }

  /** Let a run go on by `step`, and wait until it is held again or done. A failed run throws. */
  private async go(run: EntryRun, step: () => void): Promise<void> {
    const arrived = new Promise<void>((resolve) => { run.arrived = resolve; });
    step();
    await Promise.race([arrived, run.settled]);
    if (run.failure) throw run.failure.error;
  }

  /**
   * End a held run without a word in the log, and wait for its own cleaning up:
   * the call has already failed, or the entry's condition no longer holds.
   */
  private async end(run: EntryRun): Promise<void> {
    if (!run.held) return;
    run.ended = true;
    run.held.reject(new EntryEnded());
    await run.settled;
  }

  /** The engine as one entry's `update` sees it. */
  private entryHost(run: EntryRun): UpdateHost {
    const { host, object } = this;
    const hold = (at: 'read' | 'again' | 'write') => new Promise<unknown>((resolve, reject) => {
      const go = <T>(settle: (value: T) => void) => (value: T) => { run.held = undefined; settle(value); };
      run.held = { at, resume: go(resolve), reject: go(reject) };
      run.arrived?.();
    });
    return withDriver(host, object, (real) => ({
      // The rows this entry's composed `where` matches, whichever step asks first.
      // Any other read goes to the database at once.
      find: (async (name: string, query: { where?: unknown }, options?: DriverOptions) => {
        if (name === object && run.row && options?.lockRows === true) return hold('again');
        if (name !== object || run.op?.ast === undefined || query.where !== run.op.ast.where) {
          return real.find(name, query as never, options);
        }
        if (run.readOptions === undefined) {
          run.readOptions = options ?? {};
          return hold('read');
        }
        if (run.row) await this.reread(run);
        return run.row ? [run.row] : [];
      }) as unknown as IDataDriver['find'],
      updateMany: (async (_name: string, query: unknown, data: Row, options?: DriverOptions) => {
        // The read answered no row, so there is nothing to write.
        if (run.readOptions !== undefined && !run.row) return 0;
        run.write = { query, data, options };
        return hold('write');
      }) as unknown as IDataDriver['updateMany'],
    }), {
      executeWithMiddleware: {
        value: (op: Parameters<UpdateHost['executeWithMiddleware']>[0], body: () => Promise<unknown>) => {
          run.op = op as EntryRun['op'];
          return host.executeWithMiddleware(op, body);
        },
      },
      // Every row of the part is written by now: only after hooks and the recompute follow the write.
      recomputeSummaries: {
        value: (...asked: Parameters<UpdateHost['recomputeSummaries']>) =>
          this.standing.recompute(this.transaction, asked, (...left) => host.recomputeSummaries(...left)),
      },
      logger: { get: () => (run.ended ? SILENT : host.logger) },
    });
  }

  /**
   * The locked reads for `runs`; each run gets its row. False when an entry
   * spells the id of a row that was read unlike the row does, a number written
   * `07` for one: two entries may then name one row, which their ids do not say.
   */
  private async readRows(runs: readonly EntryRun[]): Promise<boolean> {
    if (runs.length === 0) return true;
    this.transaction = optionsOf(runs[0]!)?.transaction;
    this.seenWrites = writesInTransaction(this.transaction);
    const oneRead = runs.length <= ENTRIES_PER_READ && valuesIn(runs.map((run) => run.op?.ast?.where)) <= VALUES_PER_READ;
    // Each read locks its rows in id order. With more than one, they are locked
    // in one order in every call only if the reads follow each other in it too.
    const ordered = oneRead ? runs : await this.inIdOrder(runs);
    for (let from = 0; from < ordered.length;) {
      let to = from;
      let values = 0;
      while (to < ordered.length && to - from < ENTRIES_PER_READ) {
        values += valuesIn(ordered[to]!.op?.ast?.where);
        if (to > from && values > VALUES_PER_READ) break;
        to += 1;
      }
      const some = ordered.slice(from, to);
      const rows = new Map((await this.find({ $or: some.map((run) => run.op!.ast!.where) }, some[0]!)).map((row) => [String(row.id), row]));
      for (const run of some) {
        run.row = rows.get(run.id);
        rows.delete(run.id);
      }
      if (rows.size > 0) return false;
      from = to;
    }
    return !(await this.readTwice(runs));
  }

  /**
   * Whether an entry without a row names, in another spelling, a row another
   * entry got. Asked of the rows this call holds, and locked again: an unlocked
   * read may answer from before one of them was there.
   */
  private async readTwice(runs: readonly EntryRun[]): Promise<boolean> {
    const without = runs.filter((run) => !run.row).map((run) => run.id);
    const held = runs.filter((run) => run.row).map((run) => run.row!.id);
    if (without.length === 0 || held.length === 0) return false;
    return (await this.find({ $and: [{ id: { $in: held } }, { id: { $in: without } }] }, runs[0]!, ['id'])).length > 0;
  }

  /**
   * `runs` as the database sorts their ids, those that name no row as it is
   * stored last. That order is the column's (its type, its collation), so it is
   * asked. An unlocked read, for the order alone.
   */
  private async inIdOrder(runs: readonly EntryRun[]): Promise<readonly EntryRun[]> {
    const byId = new Map(runs.map((run) => [run.id, run]));
    const query = { object: this.object, where: { id: { $in: [...byId.keys()] } }, fields: ['id'], orderBy: BY_ID };
    const ordered: EntryRun[] = [];
    for (const { id } of ((await this.driver.find(this.object, query as never, optionsOf(runs[0]!))) ?? []) as Row[]) {
      const run = byId.get(String(id));
      if (run) ordered.push(run);
      byId.delete(String(id));
    }
    return [...ordered, ...byId.values()];
  }

  private async readOwn(run: EntryRun): Promise<void> {
    run.row = (await this.find(run.op!.ast!.where, run))[0];
  }

  private async find(where: unknown, run: EntryRun, fields?: readonly string[]): Promise<Row[]> {
    const query = { object: this.object, where, orderBy: BY_ID, ...(fields && { fields }) };
    const options = { ...optionsOf(run), lockRows: true } as DriverOptions;
    return ((await this.driver.find(this.object, query as never, options)) ?? []) as Row[];
  }

  /**
   * Whether what was read may no longer be true: no transaction holds the rows,
   * or something was written in it since. What other transactions write does not
   * count, the locks keep them off these rows.
   */
  private get moved(): boolean {
    return this.seenWrites === undefined || writesInTransaction(this.transaction) !== this.seenWrites;
  }

  /** An entry's row again, when a hook may have changed it since it was read. */
  private async reread(run: EntryRun): Promise<void> {
    if (this.moved) await this.readOwn(run);
  }

  /** Write what `runs` hold: together, or each on its own condition once a hook wrote. */
  private async write(runs: readonly EntryRun[]): Promise<void> {
    const together = this.moved ? [] : runs.filter((run) => run.row && sameOptions(run.write!.options, runs[0]!.write!.options));
    if (together.length > 1) {
      try {
        await this.driver.bulkUpdate(
          this.object,
          together.map((run) => ({ id: run.row!.id as string | number, data: run.write!.data })),
          runs[0]!.write!.options,
        );
      } catch (error) {
        // The refusal is worded by the run of an entry, as the single call words it.
        await this.go(together[0]!, () => together[0]!.held!.reject(error as Error));
        throw error;
      }
      for (const run of together) run.written = true;
    }
    for (const run of runs) {
      // An entry whose read answered no row goes on with the count 0, as in the single call.
      if (run.written || !run.row) continue;
      const { query, data, options } = run.write!;
      let count = 0;
      try {
        count = await this.driver.updateMany!(this.object, query as never, data, options);
      } catch (error) {
        await this.go(run, () => run.held!.reject(error as Error));
        throw error;
      }
      if (count > 0) run.written = true;
      // Its row was matched when its hooks ran and is not now: no after hook, no event.
      else await this.end(run);
    }
  }
}

/** The driver options an entry's own statements carry. */
function optionsOf(run: EntryRun): DriverOptions | undefined {
  return run.readOptions ?? run.write?.options;
}

/** The scalar values a predicate binds, counted high rather than low. */
function valuesIn(where: unknown): number {
  if (where === null || typeof where !== 'object') return 1;
  let count = 0;
  for (const value of Array.isArray(where) ? where : Object.values(where)) count += valuesIn(value);
  return count;
}

/** Whether two writes may share one statement: a hook can change the options of its own entry. */
function sameOptions(a: DriverOptions | undefined, b: DriverOptions | undefined): boolean {
  if (a === b) return true;
  const left = (a ?? {}) as Row;
  const right = (b ?? {}) as Row;
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].every((key) => {
    const [x, y] = [left[key], right[key]];
    if (Object.is(x, y)) return true;
    return Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.every((v, i) => Object.is(v, y[i]));
  });
}
