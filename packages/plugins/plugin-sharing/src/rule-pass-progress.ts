// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where each sharing rule's whole-rule pass stands (`sys_sharing_rule_pass`),
 * so that a pass the process did not live to finish goes on at the next boot.
 *
 * ## What a row says
 *
 * - `owed`: a pass is running, stopped, or waiting in this process's queue. A
 *   write that calls for a pass sets it BEFORE it takes grants away
 *   ({@link RulePassProgress.owe}), in its own transaction; the pass that
 *   finishes clears it. A process that dies in between leaves it set, and the
 *   next boot runs the rule.
 * - `settled_through`: every matching record up to this id has the grants it is
 *   owed. Written after each group of records the WRITE walk settles. The walk
 *   that takes access away never resumes: skipping part of it could leave
 *   access standing that nobody owes.
 *
 * ## When a place may be used
 *
 * Only a boot resumes ({@link RulePassProgress.begin} with `resume`). Every
 * other pass (a rule was saved, an administrator asked, a queued re-grant)
 * starts at the first record. The place is used when it was reached for this
 * same version of the rule, and nothing has reset it since. What could make
 * the records before it wrong resets it or does not need to:
 *
 * - the rule's own change is another version, and so are other members a package
 *   declares the queue with that a declared rule shares with;
 * - grants removed as a set, or recipients gained by a unit or a queue, go
 *   through {@link RulePassProgress.owe};
 * - a record's own write, a person's position, membership or team, and a date
 *   that passes are settled for that record or person by their own recompute;
 * - a rule that names a day has no place at all: its answer for a record moves
 *   with the day (the caller asks for no place).
 *
 * ## A pass that confirms its grants
 *
 * A pass that wrote grants runs again to confirm them, after the commit when a
 * transaction is open (`rule-pass-second-reading.ts`). The place belongs to its
 * first run alone: the later ones read every record and write no place, so the
 * row keeps what the first run reached. The row is finished when the last of
 * them is done; a pass that stops or fails before that leaves the rule owed.
 *
 * ## The version
 *
 * `version` is the rule a pass was begun for, and a pass that finishes leaves it. A
 * server of a release before that cleared it there, and clears it where it changes a rule.
 *
 * [ADR-0172 D7] For a rule that takes its business unit from the record it also says
 * whether the pass came after every save that had read the rule as it was before
 * (`unit-rule-rows.ts`), which only a write of the rule or a pass that took the lock of
 * the object knows. {@link awaitedVersion}: the lock was taken and no pass has begun since.
 * {@link lateVersion}: a pass was begun without it, and leaves nothing when it finishes.
 * So the row carries the rule's version once a pass has ended that can be relied on.
 *
 * ## One row, several writers
 *
 * `pass` names the pass that may write its place. Whoever starts a pass or
 * calls for one puts a new value there, and a pass writes only where its own
 * value still stands. So a pass that was overtaken goes on and settles its
 * records, and never writes its place over the newer state.
 *
 * ## Failures
 *
 * Keeping the place is bookkeeping beside the pass. A write of it that fails is
 * logged and the pass goes on: a place not written costs work at the next
 * boot, never access.
 *
 * Not so for a declared rule whose rows name a business unit (ADR-0170 D5): its
 * row here also orders its writes, so {@link RulePassProgress.require} and
 * {@link RulePassProgress.hold} throw when they cannot have it.
 */

import { randomUUID } from 'node:crypto';
import { runInSavepoint } from '@objectstack/objectql';
import type { OptionalSharingLogger } from './logger-shapes.js';

/** The object holding one row per sharing rule. */
export const SHARING_RULE_PASS_OBJECT = 'sys_sharing_rule_pass';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** Rows read at once by the boot, which reads them all; the table holds one row per rule. */
const ROW_READ_LIMIT = 10_000;

/** Ids in one `$in` list. */
const ID_CHUNK = 200;

/** How often {@link RulePassProgress.begin} reads the row again after another writer took it. */
const BEGIN_ATTEMPTS = 3;

export interface RulePassEngine {
  find(object: string, options?: any): Promise<any[]>;
  insert(object: string, data: any, options?: any): Promise<any>;
  update(object: string, idOrData: any, dataOrOptions?: any, options?: any): Promise<any>;
  delete(object: string, options?: any): Promise<any>;
}

/** What a walk over a rule's records needs of the pass it is part of. */
export interface RulePassPlace {
  /** Start after this record id; `undefined` starts at the first record. */
  readonly after: string | undefined;
  /** Every matching record up to `recordId` is settled; `recordsChanged` of them changed under this walk. */
  settled(recordId: string, recordsChanged?: number): Promise<void>;
}

/** One pass of one rule, begun. */
export interface RulePass extends RulePassPlace {
  /** Records that changed under the part of the pass an earlier process ran. */
  readonly recordsChangedBefore: number;
  /** A run that confirms this pass's grants failed: {@link finish} then changes nothing, and the rule stays owed. */
  unconfirmed(): void;
  /**
   * The pass reached its end, the runs that confirm its grants included.
   * `stillOwed`: it has to run again, from the first record.
   */
  finish(stillOwed?: boolean): Promise<void>;
}

/** `pass` for a part of it that is no run over all the rule's records in order: it starts at the first and keeps no place. */
export function withoutPlace(pass: RulePass | undefined): RulePass | undefined {
  return pass && { ...pass, after: undefined, settled: async () => {} };
}

/** One rule's row, as the boot reads it. */
export interface RulePassRow {
  readonly rule: string;
  readonly owed: boolean;
  /** Epoch ms of the last finished pass; `null` when none did. */
  readonly finishedAt: number | null;
}

/** The same row, for a reader that asks whether anybody runs the pass (`unit-row-upgrade.ts`). */
export interface StandingRulePass extends RulePassRow {
  /** A pass has begun since the rule came to be owed one: it runs, or was cut short. */
  readonly begun: boolean;
  /** Changes whenever a pass begins, is called for, or comes further. */
  readonly place: string;
  /** The version the row carries (module doc, "The version"). */
  readonly version: string | null;
}

interface StoredRow extends StandingRulePass {
  readonly id: string;
  readonly pass: string;
  readonly settledThrough: string | null;
  readonly recordsChanged: number;
}

/** The mark takes the place of the hash's first characters: the column holds no more than the hash. */
const AWAITED = 'o:';
const LATE = 'l:';

/** What the row carries when the pass of `version` may begin and none has (module doc, "The version"). */
export const awaitedVersion = (version: string): string => AWAITED + version.slice(AWAITED.length);

/** What it carries while a pass runs that leaves nothing when it finishes. */
const lateVersion = (version: string): string => LATE + version.slice(LATE.length);

const text = (value: unknown): string | null => (value === null || value === undefined || value === '' ? null : String(value));

function readRow(row: Record<string, unknown>): StoredRow {
  const finished = row.finished_at === null || row.finished_at === undefined ? Number.NaN
    : new Date(row.finished_at as string | number | Date).getTime();
  const changed = Number(row.records_changed ?? 0);
  const version = text(row.version);
  const settledThrough = text(row.settled_through);
  return {
    id: String(row.id),
    rule: String(row.rule),
    owed: row.owed === true || row.owed === 1 || row.owed === '1',
    pass: String(row.pass ?? ''),
    version,
    settledThrough,
    begun: version !== null && !version.startsWith(AWAITED),
    place: `${String(row.pass ?? '')} ${settledThrough ?? ''}`,
    recordsChanged: Number.isFinite(changed) ? changed : 0,
    finishedAt: Number.isFinite(finished) ? finished : null,
  };
}

/** The rows a predicate update changed; an answer that is no count reads as none. */
function affectedRows(answer: unknown): number {
  const count = typeof answer === 'number' ? answer : Number((answer as { count?: unknown } | null)?.count);
  return Number.isFinite(count) ? count : 0;
}

export class RulePassProgress {
  constructor(
    private readonly engine: RulePassEngine,
    private readonly logger?: OptionalSharingLogger,
  ) {}

  /**
   * Begin a pass of `rule` and make it the one that writes its place. With
   * `resume` it goes on from the stored place, when that place was reached for
   * `version`. `undefined` when the row could not be taken: the pass then runs
   * whole and keeps no place. `late`: the row does not carry `version` when it finishes
   * (module doc, "The version").
   */
  async begin(rule: string, of: string, options: { resume?: boolean; late?: boolean } = {}): Promise<RulePass | undefined> {
    const version = options.late ? lateVersion(of) : of;
    try {
      for (let attempt = 0; attempt < BEGIN_ATTEMPTS; attempt += 1) {
        const [row] = await this.read({ rule });
        const from = options.resume && row?.owed && row.version === version && row.settledThrough !== null ? row : undefined;
        const pass = randomUUID();
        const opened = {
          owed: true,
          pass,
          version,
          settled_through: from?.settledThrough ?? null,
          records_changed: from?.recordsChanged ?? 0,
        };
        // Taken only as it was read: a row reset in between is read again, so
        // a place the reset withdrew is never written back.
        const taken = row ? await this.write({ rule, pass: row.pass }, opened) : await this.add({ rule, ...opened });
        if (taken) return this.started(rule, pass, options.late ? null : version, from);
      }
      this.warn('another writer kept taking the row', rule);
    } catch (err) {
      this.warn(messageOf(err), rule);
    }
    return undefined;
  }

  /**
   * Every rule in `rules` is owed a pass from its first record. Called by the
   * write that is about to remove their grants or that gave them recipients.
   *
   * ⛔ An update and never an insert: it runs in that write's transaction, where
   * a unique violation would end the transaction on PostgreSQL. The boot adds
   * the rows ({@link ensure}, {@link begin}). Never throws.
   */
  async owe(rules: readonly string[]): Promise<void> {
    const names = [...new Set(rules)].sort();
    for (let i = 0; i < names.length; i += ID_CHUNK) {
      const chunk = names.slice(i, i + ID_CHUNK);
      try {
        if ((await this.mark(chunk)) < chunk.length) this.warn('no row for some of the rules yet', chunk);
      } catch (err) {
        this.warn(messageOf(err), chunk);
      }
    }
  }

  /** {@link owe} for a caller that asks again where it fails (`record-unit-owing.ts`): how many of `rules` have a row. Throws. */
  async mark(rules: readonly string[]): Promise<number> {
    return this.write(
      { rule: { $in: [...rules] } }, { owed: true, pass: randomUUID(), version: null, settled_through: null, records_changed: 0 },
    );
  }

  /** The version `rule`'s row carries (module doc, "The version"). Throws. */
  async versionIn(rule: string): Promise<string | null> {
    return (await this.read({ rule }))[0]?.version ?? null;
  }

  /** Which pass holds `rule`'s row now, for {@link release}; `undefined` when it has none, or cannot be read. Never throws. */
  async holder(rule: string): Promise<string | undefined> {
    try {
      return (await this.read({ rule }))[0]?.pass;
    } catch (err) {
      this.warn(messageOf(err), rule);
      return undefined;
    }
  }

  /**
   * `rule` is owed nothing: it was switched off, and its grants are about to go.
   * Only while `holder` still holds the row: a pass begun or called for since it
   * was read ({@link holder}) stands. Never throws.
   */
  async release(rule: string, holder: string): Promise<void> {
    try {
      await this.write(
        { rule, pass: holder },
        { owed: false, pass: randomUUID(), version: null, settled_through: null, records_changed: 0 },
      );
    } catch (err) {
      this.warn(messageOf(err), rule);
    }
  }

  /** Every rule's row. */
  async rows(): Promise<Map<string, StandingRulePass>> {
    return new Map((await this.read({})).map((row) => [row.rule, row]));
  }

  /** A row for each of `rules` that has none, owing nothing. Never throws. */
  async ensure(rules: readonly string[], known: ReadonlyMap<string, RulePassRow>): Promise<void> {
    const rowOf = (rule: string) => ({ rule, owed: false, pass: randomUUID(), records_changed: 0 });
    const missing = [...new Set(rules)].filter((rule) => !known.has(rule));
    if (missing.length > 1) {
      // An app just installed or switched on brings many at once. Refused as a
      // whole (another process added one of them): each is then added alone.
      const added = await this.engine.insert(SHARING_RULE_PASS_OBJECT, missing.map(rowOf), { context: SYSTEM_CTX })
        .then(() => true, () => false);
      if (added) return;
    }
    for (const rule of missing) {
      try {
        await this.add(rowOf(rule));
      } catch (err) {
        this.warn(messageOf(err), rule);
      }
    }
  }

  /**
   * Make sure `rule` has a row, for a pass that is ordered by the lock on it
   * (`unit-rule-rows.ts`). `owed` for a row put back under a running pass: that pass
   * no longer holds it, so it could not say that it failed, and the rule is run once
   * more. ⛔ Also when another server put the row back first, owing nothing: `pass`
   * is left alone, so whoever holds the row keeps it.
   * ⛔ Throws when it cannot: that pass must not run without the row.
   */
  async require(rule: string, owed = false): Promise<void> {
    const [row] = await this.read({ rule });
    if (!row && (await this.add({ rule, owed, pass: randomUUID(), records_changed: 0 })) > 0) return;
    if (owed && !row?.owed) await this.write({ rule, owed: false }, { owed: true, version: null });
  }

  /**
   * Take `rule`'s row in the open transaction, which then holds its lock, and owe
   * the rule a pass. Answers the row's new holder, for {@link release}. `ordered`: the
   * version of the rule, when this transaction holds the lock of its object as well
   * ({@link awaitedVersion}). Throws.
   */
  async hold(rule: string, ordered?: string): Promise<string> {
    const pass = randomUUID();
    const owed = { owed: true, pass, version: ordered === undefined ? null : awaitedVersion(ordered), settled_through: null, records_changed: 0 };
    if ((await this.write({ rule }, owed)) > 0) return pass;
    // The insert may meet another writer's, and the transaction has to outlive that refusal.
    let cause: unknown;
    const added = await runInSavepoint(this.engine, () => this.add({ rule, ...owed })).catch((err: unknown) => { cause = err; return 0; });
    if (added > 0 || (await this.write({ rule }, owed)) > 0) return pass;
    throw new Error(`[sharing-rule] the row that orders sharing rule '${rule}' could not be taken: ${messageOf(cause)}`);
  }

  /** Remove the rows of `rules`, which no longer exist. Never throws. */
  async forget(rules: readonly string[]): Promise<void> {
    for (let i = 0; i < rules.length; i += ID_CHUNK) {
      const chunk = rules.slice(i, i + ID_CHUNK);
      try {
        await this.engine.delete(SHARING_RULE_PASS_OBJECT, { where: { rule: { $in: chunk } }, multi: true, context: SYSTEM_CTX });
      } catch (err) {
        this.warn(messageOf(err), chunk);
      }
    }
  }

  private started(rule: string, pass: string, leaves: string | null, from: StoredRow | undefined): RulePass {
    const recordsChangedBefore = from?.recordsChanged ?? 0;
    let mine = true;
    let failed = false;
    let confirmed = true;
    const put = async (data: Record<string, unknown>): Promise<void> => {
      if (!mine) return;
      try {
        mine = (await this.write({ rule, pass }, data)) > 0;
      } catch (err) {
        if (!failed) this.warn(messageOf(err), rule);
        failed = true;
      }
    };
    return {
      after: from?.settledThrough ?? undefined,
      recordsChangedBefore,
      settled: (recordId, recordsChanged = 0) =>
        put({ settled_through: recordId, records_changed: recordsChangedBefore + recordsChanged }),
      unconfirmed: () => { confirmed = false; },
      finish: async (stillOwed = false) => {
        if (confirmed) {
          await put({ owed: stillOwed, version: stillOwed ? null : leaves, settled_through: null, records_changed: 0, finished_at: new Date().toISOString() });
        }
      },
    };
  }

  private async read(where: Record<string, unknown>): Promise<StoredRow[]> {
    const rows = await this.engine.find(SHARING_RULE_PASS_OBJECT, { where, limit: ROW_READ_LIMIT, context: SYSTEM_CTX });
    return (Array.isArray(rows) ? rows : []).map(readRow);
  }

  /** A predicate update: `where` never names the row's id alone, so the engine answers a count of rows. */
  private async write(where: Record<string, unknown>, data: Record<string, unknown>): Promise<number> {
    return affectedRows(
      await this.engine.update(SHARING_RULE_PASS_OBJECT, data, { where, multi: true, context: SYSTEM_CTX }),
    );
  }

  /** Add a row; `0` when another process added the rule's row first. */
  private async add(row: Record<string, unknown>): Promise<number> {
    try {
      await this.engine.insert(SHARING_RULE_PASS_OBJECT, row, { context: SYSTEM_CTX });
      return 1;
    } catch (err) {
      if ((await this.read({ rule: row.rule })).length > 0) return 0;
      throw err;
    }
  }

  private warn(error: string, rule: string | readonly string[]): void {
    this.logger?.warn?.(
      '[sharing-rule] could not record where a sharing rule\'s recompute stands — the recompute itself goes on; one that '
        + 'is stopped before it finishes starts again from the first record, and a re-grant lost to a stop now is not '
        + 'noticed by the next boot for a rule an app declares',
      { rule, error },
    );
  }
}

const messageOf = (err: unknown): string => String((err as { message?: unknown } | null)?.message ?? err);

/**
 * `rules` in the order a boot runs them: those owed a pass first, then those
 * whose last pass finished longest ago. A start that is cut off every time then
 * still reaches every rule. Rules that tie keep their order.
 */
export function inPassOrder<T>(rules: readonly T[], keyOf: (rule: T) => string, rows: ReadonlyMap<string, RulePassRow>): T[] {
  const rank = (rule: T): [number, number] => {
    const row = rows.get(keyOf(rule));
    return [row?.owed ? 0 : 1, row?.finishedAt ?? Number.NEGATIVE_INFINITY];
  };
  return rules
    .map((rule, index) => ({ rule, index, rank: rank(rule) }))
    .sort((a, b) => a.rank[0] - b.rank[0] || (a.rank[1] === b.rank[1] ? 0 : a.rank[1] - b.rank[1]) || a.index - b.index)
    .map(({ rule }) => rule);
}
