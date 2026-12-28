// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 D1, D5] One whole-rule pass that stores a grant to a business unit as
 * one row per matching record, naming the unit and the width.
 *
 * ## The order it keeps
 *
 * Rows are written a page at a time, each page in a short transaction of its own
 * ({@link UnitRulePass.underRuleLock}), and in this order:
 *
 *  1. The rule's ordering row is locked and the rule is read again. A rule that is
 *     off, gone or changed ends the pass with nothing written: whoever changed it
 *     removes its rows after this page has committed (ADR-0170 D5, pair 2).
 *  2. The page's records are locked, skipping those another transaction holds, and
 *     judged again on what they hold now (pair 1). ⛔ A row is written or removed
 *     for a record only under that lock.
 *
 * Neither lock is waited for, so a page that holds records can never wait for a
 * writer that waits for it. ⛔ The ordering row is always first: a rule write
 * holds it before anything else, and on SQLite the read that skips has to be the
 * transaction's first.
 *
 * ## What is set aside
 *
 * A record another transaction holds, and a whole page the database refused as a
 * lock conflict, is judged again after the page and at the end of the pass. The
 * pass is complete only when nothing is left aside, and until then its place
 * (`rule-pass-progress.ts`) does not move and no person row is removed. With no
 * record settled for {@link PATIENCE_MS} it fails, naming the remedy, and the
 * rule stays owed. ⛔ A held record is never taken for an edit in progress: on
 * MySQL the foreign key check of another transaction holds it as well.
 *
 * ## Reads without a lock come first
 *
 * What the rule matches and what is stored for it are compared page by page
 * without a lock, and only the records on which the two differ are settled. A
 * pass over a rule that is right already takes no lock. A record is found by its
 * committed values: one that an uncommitted write is about to make match is not
 * found here, and is that write's own to settle (ADR-0170 D5, pair 3).
 */

import type { DriverQuery, IDataDriver, SharingRuleRow } from '@objectstack/spec/contracts';
import { StandardErrorCode } from '@objectstack/spec/api';
import type { DriverOptions } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { isSystemWriteOrganizationRequiredError, runInSavepoint } from '@objectstack/objectql';
import { isUniqueViolationError } from '@objectstack/types';
import { DeclaredRuleReconcileStopped, keysetPages, type DeclaredRuleReconcileHalf, type KeysetReadPort } from './declared-rule-reconcile.js';
import { unitWordOf } from './record-unit-rule.js';
import type { RulePassPlace } from './rule-pass-progress.js';
import { RULE_PASS_REMEDY } from './rule-pass-second-reading.js';
import { keptRowFirst, rowsByGrant, shareGrantKey } from './share-grant-row.js';
import type { SharingEngine } from './sharing-service.js';

/** The table a grant is a row of. */
export const SHARE_TABLE = 'sys_record_share';

/** The `recipient_type`s of a row that names a business unit, which are the rule's own words for them. */
export const UNIT_WORDS: readonly string[] = ['business_unit', 'unit_and_subordinates'];

export const SYSTEM_CTX: ExecutionContext = { isSystem: true, positions: [], permissions: [] };

/** Records settled in one transaction. Small, because their rows stay locked while it runs. */
const SETTLE_CHUNK = 200;
/** Person rows removed in one transaction, when they are named by their ids. */
const REMOVE_CHUNK = 1000;
/** Person rows removed in one transaction, when they are named by the records they are on. */
const REMOVE_RANGE = 10_000;
/** How long a pass waits for held rows with nothing settled before it fails. */
export const PATIENCE_MS = 10_000;
const FIRST_PAUSE_MS = 50;
const LONGEST_PAUSE_MS = 1000;
/** Records set aside at once; past it the pass waits for them before it reads on. */
const ASIDE_AT_MOST = 10_000;

export const ROW_FIELDS = ['id', 'object_name', 'record_id', 'recipient_type', 'recipient_id', 'access_level', 'organization_id'];

/** The driver members the pass calls with its own transaction handle. */
export type UnitRuleDriver = Pick<IDataDriver, 'name' | 'supports' | 'find' | 'objectLockFor'> & Required<Pick<IDataDriver, 'deleteMany' | 'updateMany'>>;

/** The engine a unit rule's rows are written through. */
export interface UnitRuleEngine extends Omit<SharingEngine, 'getDriverForObject'> {
  getDriverForObject(object: string): UnitRuleDriver | undefined;
  canRequireTransaction?(object: string): boolean;
  transaction<T>(
    body: (context: ExecutionContext, info: { owned: boolean }) => Promise<T>,
    base?: ExecutionContext,
    options?: { require?: boolean },
  ): Promise<T>;
}

/** The row a rule owes one record. */
export interface OwedRow {
  /** `null`: the record names none, and the engine decides. */
  readonly organization: string | null;
  readonly unit: string;
}

/** One read of the rule's records: whom it reads as, and the row each record it answers is owed. */
export interface UnitRuleRead {
  readonly context: ExecutionContext;
  readonly filter: Record<string, unknown>;
  readonly fields: string[];
  /** By record id. A record left out is owed none: the rule is not served where it is, or it names no unit. */
  owed(records: ReadonlyArray<Record<string, unknown>>): Promise<ReadonlyMap<string, OwedRow>>;
}

export interface UnitRulePassPort {
  readonly engine: UnitRuleEngine;
  /** The rule, one row per organization it is served in when it is declared. */
  readonly rules: readonly SharingRuleRow[];
  /**
   * The row whose lock orders the pass and the writes of the rule. With `restore` its
   * absence says nothing of the rule: it is put back, and no page runs without it.
   * Without, the row is the rule itself, and its absence says that the rule is gone.
   */
  readonly ordering: {
    readonly object: string;
    readonly where: Record<string, unknown>;
    restore?(): Promise<void>;
  };
  /** The rule as it stands now, read afresh: its active rows, none when it is off or gone. Rejects when it cannot be read. */
  now(): Promise<readonly SharingRuleRow[]>;
  /** The version of a rule row; a page writes only while it is the one the pass began with. */
  versionOf(rule: SharingRuleRow): string;
  /** How `rules` read the object's records. Empty: the rule matches nothing. */
  readsFor(rules: readonly SharingRuleRow[]): Promise<readonly UnitRuleRead[]>;
  /** Is `error` a verdict on the criteria, so the rule matches nothing? Any other failed read rejects the pass. */
  criteriaRefused(error: unknown, fields: string[]): boolean;
  /** A row the engine refused because no organization is known for it. */
  organizationRefused(records: readonly string[]): void;
  /** What the units a whole pass met came to (ADR-0169 D8, as ADR-0172 D1 reads it): the records the rule matched, and the units they name. */
  unitsMet?(matched: number, owed: ReadonlyMap<string, OwedRow>): Promise<void>;
  /** The organizations this pass is limited to; `null` for the whole rule. */
  readonly within: ReadonlySet<string> | null;
  readonly keyset: Pick<KeysetReadPort, 'pageSize'> & { count(context: ExecutionContext): KeysetReadPort['count'] };
  readonly shouldStop?: () => boolean;
  /** Tests shorten the wait. */
  readonly patienceMs?: number;
}

export interface UnitRulePassCounts {
  matchedRecords: number;
  grantsCreated: number;
  grantsUpdated: number;
  grantsRevoked: number;
  grantsRefused: number;
}

export interface UnitRulePassAnswer extends UnitRulePassCounts {
  /** The rule changed under the pass, which ended there: the change's own pass settles it. */
  overtaken: boolean;
  /** {@link UnitRulePass.removedInBulk} */
  removedInBulk: number;
}

/** The records a pass could not lock in time: it is not complete, and the rule stays owed. */
export class UnitRulePassIncompleteError extends Error {
  readonly rule: string;
  readonly held: number;
  constructor(rule: Pick<SharingRuleRow, 'id' | 'name'>, held: number) {
    const name = String(rule.name ?? rule.id);
    super(
      `[sharing-rule] the recompute of sharing rule '${name}' did not finish: `
        + `${held === 0 ? 'the rule itself was' : `${held} record(s) were`} held by another transaction the whole time, `
        + `${held === 0 ? 'most likely by another server that is recomputing the same rule and will finish it, ' : ''}`
        + `so the rule may not be applied to every record yet. Remedy: once that work has ended, ${RULE_PASS_REMEDY}.`,
    );
    this.name = 'UnitRulePassIncompleteError';
    this.rule = name;
    this.held = held;
  }
}

/** The rule changed under the pass. */
class Overtaken extends Error {}
/** The criteria is refused by the engine: the rule matches nothing. */
class MatchesNothing extends Error {}

export type Row = Record<string, unknown>;

/** What a transaction of the pass came to. */
type Page<T> =
  | { readonly state: 'done'; readonly value: T }
  /** Another transaction holds the rule's ordering row, or (`absent`) it has to be put back first. */
  | { readonly state: 'rule held'; readonly absent?: true }
  /** The database refused a statement because of another transaction; nothing of the page is stored. */
  | { readonly state: 'conflict' };

interface OpenPage {
  readonly options: DriverOptions;
  readonly rules: readonly SharingRuleRow[];
}

/** Did the database refuse this because another transaction holds, or has just written, the same rows? */
export function isLockConflict(error: unknown): boolean {
  const code = String((error as { code?: unknown } | null)?.code);
  // SQLite says it in its own words where the driver passes a write's refusal on, a COMMIT's included.
  return code === StandardErrorCode.enum.LOCK_CONFLICT || code.startsWith('SQLITE_BUSY') || isUniqueViolationError(error);
}

function chunksOf<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

export const idOf = (row: Row): string => String(row.id);

/** What is to be done with `stored`, the rows of `rule` on one record, when the rule owes it `owed`, or none. */
export function unitRowVerdict(rule: SharingRuleRow, owed: OwedRow | undefined, stored: readonly Row[]) {
  if (owed === undefined) return { remove: [...stored], keep: undefined, fix: false };
  const { organization, unit } = owed;
  const word = unitWordOf(rule);
  const named = stored.filter((row) => row.recipient_type === word && row.recipient_id === unit);
  const [keep] = keptRowFirst(named as Array<Row & { id: unknown }>);
  const fix = keep !== undefined && (keep.access_level !== rule.access_level
    || (organization !== null && (keep.organization_id ?? null) !== organization));
  return { remove: stored.filter((row) => row !== keep), keep, fix };
}

/** What makes a kept row the one `rule` owes in `organization`. */
export function unitRowChange(rule: SharingRuleRow, organization: string | null): Row {
  return {
    access_level: rule.access_level, updated_at: new Date().toISOString(),
    ...(organization === null ? {} : { organization_id: organization }),
  };
}

/** The row by which `rule` shares one record with the unit it owes it to. */
export function unitRow(rule: SharingRuleRow, recordId: string, { organization, unit }: OwedRow): Row {
  const now = new Date().toISOString();
  const parts = {
    object_name: rule.object_name, record_id: recordId,
    recipient_type: unitWordOf(rule)!, recipient_id: unit, source: 'rule', source_id: rule.id,
  };
  return {
    id: `shr_${globalThis.crypto.randomUUID()}`, ...parts, grant_key: shareGrantKey(parts),
    organization_id: organization, access_level: rule.access_level, granted_by: null, reason: `rule:${rule.name}`,
    created_at: now, updated_at: now,
  };
}

/**
 * Store `rows` of {@link unitRow}, all of `organization`; `false` when that is `null` and the
 * engine knows no organization for them either, and then none is stored.
 */
export async function addRows(engine: UnitRuleEngine, organization: string | null, rows: readonly Row[]): Promise<boolean> {
  try {
    await engine.insert(SHARE_TABLE, rows, { context: organization === null ? SYSTEM_CTX : { ...SYSTEM_CTX, tenantId: organization } });
    return true;
  } catch (error) {
    if (organization !== null || !isSystemWriteOrganizationRequiredError(error)) throw error;
    return false;
  }
}

/** The driver `object` is stored on, with the members a unit rule's rows need. */
export function unitRuleDriver(engine: UnitRuleEngine, object: string): UnitRuleDriver {
  const driver = engine.getDriverForObject(object);
  if (typeof driver?.deleteMany !== 'function' || typeof driver.updateMany !== 'function') {
    throw new Error(`[sharing-rule] the driver of '${object}' cannot remove rows by a condition, so grants to a business unit cannot be stored there`);
  }
  return driver;
}

/** The options of a call made on the driver itself in the open transaction. */
export function inTransaction(context: ExecutionContext): DriverOptions {
  // The passes read and write across organizations on purpose, as the system context they run in does.
  return { transaction: (context as { transaction?: unknown }).transaction, bypassTenantAudit: true } as DriverOptions;
}

export class UnitRulePass {
  private readonly rule: SharingRuleRow;
  private readonly version: string;
  private readonly counts: UnitRulePassCounts = {
    matchedRecords: 0, grantsCreated: 0, grantsUpdated: 0, grantsRevoked: 0, grantsRefused: 0,
  };
  private bulk = 0;
  /** Rows removed so far by a statement on the driver, which writes no audit entry of its own; also of a pass that failed. */
  get removedInBulk(): number { return this.bulk; }
  /** Records the rule matched, a row owed to them or not, and every unit one is owed to. */
  private matched = 0;
  private readonly met = new Map<string, OwedRow>();
  private readonly aside = new Set<string>();
  /** Since when the pass has been waiting with nothing settled; unset while it goes on. */
  private waitingSince: number | undefined;
  private pause = FIRST_PAUSE_MS;

  constructor(private readonly port: UnitRulePassPort) {
    this.rule = port.rules[0]!;
    this.version = port.versionOf(this.rule);
  }

  /**
   * Run one half of the pass, or both: `revoke` settles the records the rule has
   * a row on and should not, `grant` the ones it owes a row, and then removes the
   * person rows an earlier version stored for the rule (ADR-0170 P2).
   */
  async run(half: DeclaredRuleReconcileHalf, place?: RulePassPlace): Promise<UnitRulePassAnswer> {
    let overtaken = false;
    try {
      const reads = await this.port.readsFor(this.port.rules);
      if (reads.length === 0) throw new MatchesNothing();
      if (half !== 'grant') await this.settleStored(reads);
      if (half !== 'revoke') await this.settleMatching(reads, place);
      await this.settleAside();
      if (half !== 'revoke' && this.port.within === null) await this.removeForeignRows();
      // A pass that goes on from a place has not seen the records before it.
      if (half !== 'revoke' && place?.after === undefined) await this.port.unitsMet?.(this.matched, this.met);
    } catch (error) {
      if (error instanceof MatchesNothing) return this.removeEveryRow((rules) => this.unchanged(rules));
      if (!(error instanceof Overtaken)) throw error;
      overtaken = true;
    }
    return this.answer(overtaken);
  }

  /** The rule is off: remove every row it has, once the lock on it confirms that it still is. */
  async removeAll(): Promise<UnitRulePassAnswer> {
    return this.removeEveryRow((rules) => rules.length === 0);
  }

  /**
   * The rule's object cannot serve a row that names a unit: remove the rows that name
   * people, which must not serve the rule in their place (ADR-0170 D3).
   */
  async removePeople(): Promise<UnitRulePassAnswer> {
    try {
      await this.removeForeignRows();
    } catch (error) {
      if (!(error instanceof Overtaken)) throw error;
      return this.answer(true);
    }
    return this.answer(false);
  }

  /** The rule cannot be served as its object is now: remove every row it has (ADR-0172 D5). */
  async removeUnserved(): Promise<UnitRulePassAnswer> {
    return this.removeEveryRow((rules) => this.unchanged(rules));
  }

  /** Is the rule, read under its lock, the one this pass began with? */
  private unchanged(rules: readonly SharingRuleRow[]): boolean {
    return rules.length > 0 && this.port.versionOf(rules[0]!) === this.version;
  }

  private answer(overtaken: boolean): UnitRulePassAnswer {
    return { ...this.counts, removedInBulk: this.bulk, overtaken };
  }

  /** The rows this pass answers for. */
  private get scope(): Record<string, unknown> {
    const { within } = this.port;
    return {
      source: 'rule', source_id: this.rule.id,
      ...(within === null ? {} : { organization_id: { $in: [...within] } }),
    };
  }

  private async removeEveryRow(stillSo: (rules: readonly SharingRuleRow[]) => boolean): Promise<UnitRulePassAnswer> {
    const removed = await this.untilDone(() => this.underRuleLock(async ({ options, rules }) => {
      if (!stillSo(rules)) return null;
      return unitRuleDriver(this.port.engine, SHARE_TABLE).deleteMany(SHARE_TABLE, this.query(SHARE_TABLE, this.scope), options);
    }));
    this.counts.grantsRevoked += removed ?? 0;
    this.bulk += removed ?? 0;
    return this.answer(removed === null);
  }

  /** Every record the rule has a unit row on, from the first: the walk that takes access away never resumes. */
  private async settleStored(reads: readonly UnitRuleRead[]): Promise<void> {
    const filter = { ...this.scope, recipient_type: { $in: [...UNIT_WORDS] } };
    for await (const page of keysetPages(this.keyset(SYSTEM_CTX), SHARE_TABLE, filter, ROW_FIELDS)) {
      const rows = page.filter((row) => row.object_name === this.rule.object_name);
      const ids = [...new Set(rows.map((row) => String(row.record_id)))];
      await this.settle(this.differing(ids, await this.owedAmong(reads, ids), rows));
    }
  }

  /** Every record the rule matches, after `place`. */
  private async settleMatching(reads: readonly UnitRuleRead[], place: RulePassPlace | undefined): Promise<void> {
    for (const read of reads) {
      const filter = place?.after === undefined ? read.filter : { $and: [read.filter, { id: { $gt: place.after } }] };
      const pages = keysetPages(this.keyset(read.context), this.rule.object_name, filter, read.fields);
      for (;;) {
        const page = await this.judged(() => pages.next(), read);
        if (page.done) break;
        const owed = await read.owed(page.value);
        this.counts.matchedRecords += owed.size;
        this.matched += page.value.length;
        for (const row of owed.values()) this.met.set(`${row.organization ?? ''} ${row.unit}`, row);
        const ids = [...owed.keys()];
        await this.settle(this.differing(ids, owed, await this.storedOn(ids)));
        // The place says that every record before it is settled, so it stands while one is not.
        if (this.aside.size === 0) await place?.settled(idOf(page.value[page.value.length - 1]!));
      }
    }
  }

  private keyset(context: ExecutionContext): KeysetReadPort {
    const { engine, keyset, shouldStop } = this.port;
    return {
      find: (object, options) => engine.find(object, { ...options, context }),
      count: keyset.count(context),
      pageSize: keyset.pageSize,
      shouldStop,
    };
  }

  /** A read of the rule's own object: a verdict on its criteria is an answer, every other failure ends the pass. */
  private async judged<T>(read: () => Promise<T>, { fields }: UnitRuleRead): Promise<T> {
    try {
      return await read();
    } catch (error) {
      if (error instanceof DeclaredRuleReconcileStopped || isLockConflict(error) || !this.port.criteriaRefused(error, fields)) throw error;
      throw new MatchesNothing();
    }
  }

  /** The records among `ids` that the rule matches now, each with the row it is owed. */
  private async owedAmong(reads: readonly UnitRuleRead[], ids: readonly string[]): Promise<Map<string, OwedRow>> {
    const owed = new Map<string, OwedRow>();
    if (ids.length === 0) return owed;
    for (const read of reads) {
      const records = await this.judged(() => this.port.engine.find(this.rule.object_name, {
        filter: { $and: [read.filter, { id: { $in: [...ids] } }] }, fields: read.fields, context: read.context,
      }), read);
      for (const [id, row] of await read.owed(records)) owed.set(id, row);
    }
    return owed;
  }

  /** The unit rows the rule has on `ids`, in every organization. */
  private async storedOn(ids: readonly string[]): Promise<Row[]> {
    if (ids.length === 0) return [];
    return this.port.engine.find(SHARE_TABLE, {
      where: {
        object_name: this.rule.object_name, record_id: { $in: [...ids] },
        source: 'rule', source_id: this.rule.id, recipient_type: { $in: [...UNIT_WORDS] },
      },
      fields: ROW_FIELDS,
      context: SYSTEM_CTX,
    });
  }

  /** The records of `ids` whose stored rows are not the ones owed. */
  private differing(ids: readonly string[], owed: ReadonlyMap<string, OwedRow>, rows: readonly Row[]): string[] {
    const stored = rowsByGrant(rows, (row) => String(row.record_id));
    return ids.filter((id) => {
      const { remove, keep, fix } = this.verdictOn(id, owed, stored.get(id) ?? []);
      return remove.length > 0 || fix || (owed.has(id) && !keep);
    });
  }

  /** What is to be done with the rows stored on one record. */
  private verdictOn(id: string, owed: ReadonlyMap<string, OwedRow>, stored: readonly Row[]) {
    const { within } = this.port;
    if (!owed.has(id)) {
      // A pass limited to some organizations answers for the rows stamped with them alone.
      const remove = within === null ? [...stored] : stored.filter((row) => within.has(String(row.organization_id)));
      return { remove, keep: undefined, fix: false };
    }
    return unitRowVerdict(this.rule, owed.get(id), stored);
  }

  /** Settle `ids`; what is held is set aside, and tried once more before the walk goes on. */
  private async settle(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.settleOnce(ids);
    if (this.aside.size > 0) await this.settleOnce(this.takeAside());
    while (this.aside.size > ASIDE_AT_MOST) {
      await this.wait();
      await this.settleOnce(this.takeAside());
    }
  }

  private async settleAside(): Promise<void> {
    while (this.aside.size > 0) {
      await this.wait();
      await this.settleOnce(this.takeAside());
    }
  }

  private takeAside(): string[] {
    const ids = [...this.aside];
    this.aside.clear();
    return ids;
  }

  private async settleOnce(ids: readonly string[]): Promise<void> {
    for (const chunk of chunksOf(ids, SETTLE_CHUNK)) {
      const held = await this.untilRuleIsFree(() => this.settlePage(chunk));
      for (const id of held.state === 'done' ? held.value : chunk) this.aside.add(id);
      if (held.state === 'done' && held.value.length < chunk.length) this.progressed();
    }
  }

  /** One page, in one transaction. Answers the records another transaction holds. */
  private async settlePage(ids: readonly string[]): Promise<Page<string[]>> {
    // Added once the page has committed: a refused page has counted nothing.
    const page: UnitRulePassCounts = { matchedRecords: 0, grantsCreated: 0, grantsUpdated: 0, grantsRevoked: 0, grantsRefused: 0 };
    let refused: string[] = [];
    const outcome = await this.underRuleLock(async ({ options, rules }) => {
      if (!this.unchanged(rules)) throw new Overtaken();
      const object = this.rule.object_name;
      const driver = unitRuleDriver(this.port.engine, object);
      const query = this.query(object, { id: { $in: [...ids] } }, ['id']);
      // ⛔ By id and with no limit, so that a record left out is held or gone and never merely past the end.
      const locked = new Set((await driver.find(object, query, { ...options, lockRows: true, skipLockedRows: true })).map(idOf));
      const held = locked.size === ids.length ? []
        : (await driver.find(object, query, options)).map(idOf).filter((id) => !locked.has(id));
      const heldNow = new Set(held);
      const judged = ids.filter((id) => !heldNow.has(id));
      const owed = await this.owedAmong(await this.port.readsFor(rules), [...locked]);
      const stored = rowsByGrant(await this.storedOn(judged), (row) => String(row.record_id));

      const remove: string[] = [];
      const fix = new Map<string | null, string[]>();
      const add = new Map<string | null, string[]>();
      const under = (groups: Map<string | null, string[]>, organization: string | null, id: string): void => {
        const group = groups.get(organization);
        if (group) group.push(id);
        else groups.set(organization, [id]);
      };
      for (const id of judged) {
        const verdict = this.verdictOn(id, owed, stored.get(id) ?? []);
        remove.push(...verdict.remove.map(idOf));
        const row = owed.get(id);
        if (row === undefined) continue;
        const { organization } = row;
        if (!verdict.keep) under(add, organization, id);
        else if (verdict.fix) under(fix, organization, idOf(verdict.keep));
      }
      const { engine } = this.port;
      if (remove.length > 0) {
        await engine.delete(SHARE_TABLE, { where: { id: { $in: remove } }, multi: true, context: SYSTEM_CTX });
        page.grantsRevoked += remove.length;
      }
      for (const [organization, rowIds] of fix) {
        await engine.update(
          SHARE_TABLE, unitRowChange(this.rule, organization), { where: { id: { $in: rowIds } }, multi: true, context: SYSTEM_CTX },
        );
        page.grantsUpdated += rowIds.length;
      }
      for (const [organization, recordIds] of add) {
        if (await this.addTo(organization, recordIds.map((id) => unitRow(this.rule, id, owed.get(id)!)))) page.grantsCreated += recordIds.length;
        else refused = refused.concat(recordIds);
      }
      return held;
    });
    if (outcome.state === 'done') {
      this.counts.grantsCreated += page.grantsCreated;
      this.counts.grantsUpdated += page.grantsUpdated;
      this.counts.grantsRevoked += page.grantsRevoked;
      this.counts.grantsRefused += refused.length;
      if (refused.length > 0) this.port.organizationRefused(refused);
    }
    return outcome;
  }

  /** Add `rows`; `false` when the engine knows no organization for them, and then none is stored. */
  private addTo(organization: string | null, rows: readonly Row[]): Promise<boolean> {
    const add = () => addRows(this.port.engine, organization, rows);
    return organization === null ? runInSavepoint(this.port.engine, add) : add();
  }

  /**
   * Remove what the rule still has beside its unit rows: the person rows an earlier
   * version stored, and rows on an object it no longer names.
   *
   * ⛔ Not by reading the next rows from the start each time: PostgreSQL passes over
   * every row removed before it, until it has cleaned up behind the pass, and the time
   * grows with the square of their number. So the rows on the rule's object go from
   * one record to a later one, and the last loop takes what is left, which is little.
   */
  private async removeForeignRows(): Promise<void> {
    const object = this.rule.object_name;
    const own = { source: 'rule', source_id: this.rule.id };
    const people = { recipient_type: { $nin: [...UNIT_WORDS] } };
    const share = unitRuleDriver(this.port.engine, SHARE_TABLE);
    const range = { ...own, ...people, object_name: object };
    for (let after: Record<string, unknown> | undefined; ;) {
      const last = (await share.find(SHARE_TABLE, {
        ...this.query(SHARE_TABLE, { ...range, ...(after && { record_id: after }) }, ['record_id']),
        orderBy: [{ field: 'record_id', order: 'asc' }], offset: REMOVE_RANGE - 1, limit: 1,
      } as DriverQuery, inTransaction({})))[0]?.record_id;
      if (last === undefined) break;
      await this.removeRows(share, { ...range, record_id: { ...after, $lte: last } });
      after = { $gt: last };
    }
    const left = { ...own, $or: [people, { object_name: { $ne: object } }] };
    for (;;) {
      const found = await share.find(SHARE_TABLE, { ...this.query(SHARE_TABLE, left, ['id']), limit: REMOVE_RANGE } as DriverQuery, inTransaction({}));
      if (found.length === 0) return;
      for (const chunk of chunksOf(found.map(idOf), REMOVE_CHUNK)) await this.removeRows(share, { ...left, id: { $in: chunk } });
    }
  }

  /** The rows `where` names, in one transaction that holds the rule. */
  private async removeRows(share: UnitRuleDriver, where: Record<string, unknown>): Promise<void> {
    const removed = await this.untilDone(() => this.underRuleLock(async ({ options, rules }) => {
      if (!this.unchanged(rules)) throw new Overtaken();
      return share.deleteMany(SHARE_TABLE, this.query(SHARE_TABLE, where), options);
    }));
    this.counts.grantsRevoked += removed;
    this.bulk += removed;
  }

  private query(object: string, where: Record<string, unknown>, fields?: string[]): DriverQuery {
    return { object, where, ...(fields ? { fields } : {}) } as DriverQuery;
  }

  /**
   * `body` in a transaction of its own, with the rule's ordering row locked and
   * the rule read again under that lock.
   */
  private async underRuleLock<T>(body: (page: OpenPage) => Promise<T>): Promise<Page<T>> {
    const { engine, ordering } = this.port;
    if (this.port.shouldStop?.()) throw new DeclaredRuleReconcileStopped();
    try {
      return await engine.transaction(async (context, { owned }): Promise<Page<T>> => {
        // In somebody else's transaction the locks would be held until that one ends.
        if (!owned) throw new Error('[sharing-rule] a page of a unit rule\'s pass cannot run inside another transaction');
        const options = inTransaction(context);
        const driver = unitRuleDriver(engine, ordering.object);
        const query = this.query(ordering.object, ordering.where, ['id']);
        const [locked] = await driver.find(ordering.object, query, { ...options, lockRows: true, skipLockedRows: true });
        if (!locked) {
          // Left out but there: another transaction holds it.
          if ((await driver.find(ordering.object, query, options)).length > 0) return { state: 'rule held' };
          // ⛔ Not there, and not the rule itself: another server may have removed it, and a page has no order without it.
          if (ordering.restore) return { state: 'rule held', absent: true };
        }
        return { state: 'done', value: await body({ options, rules: await this.port.now() }) };
      }, SYSTEM_CTX, { require: true });
    } catch (error) {
      if (isLockConflict(error)) return { state: 'conflict' };
      throw error;
    }
  }

  private async untilRuleIsFree<T>(page: () => Promise<Page<T>>): Promise<Exclude<Page<T>, { state: 'rule held' }>> {
    for (;;) {
      const outcome = await page();
      if (outcome.state !== 'rule held') return outcome;
      await this.wait();
      if (outcome.absent) await this.restoreOrderingRow();
    }
  }

  private async restoreOrderingRow(): Promise<void> {
    try {
      await this.port.ordering.restore!();
    } catch (error) {
      // Another writer put it back at the same moment, or holds it: the next try sees which.
      if (!isLockConflict(error)) throw error;
    }
  }

  private async untilDone<T>(page: () => Promise<Page<T>>): Promise<T> {
    for (;;) {
      const outcome = await this.untilRuleIsFree(page);
      if (outcome.state === 'done') {
        this.progressed();
        return outcome.value;
      }
      await this.wait();
    }
  }

  private progressed(): void {
    this.waitingSince = undefined;
    this.pause = FIRST_PAUSE_MS;
  }

  /** Pause before a held row is asked for again, each time longer; fail once nothing has moved for too long. */
  private async wait(): Promise<void> {
    if (this.port.shouldStop?.()) throw new DeclaredRuleReconcileStopped();
    this.waitingSince ??= Date.now();
    if (Date.now() - this.waitingSince >= (this.port.patienceMs ?? PATIENCE_MS)) {
      throw new UnitRulePassIncompleteError(this.rule, this.aside.size);
    }
    const { pause } = this;
    this.pause = Math.min(pause * 2, LONGEST_PAUSE_MS);
    await new Promise((resolve) => { setTimeout(resolve, pause); });
  }
}
