// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44543] The receipt of a short write transaction (ADR-0119 D4): one row of
 * `sys_write_receipt` that says whether a save was stored.
 *
 * It is written inside the transaction, so it is there exactly when the save
 * is. A save that carries its caller's key claims the row as the first thing it
 * does, and finds out there that it was stored before. Any other save writes
 * its row in the request that carries COMMIT, which costs no round trip.
 *
 * When the answer to a COMMIT is lost, the row settles what happened. A plain
 * read cannot: while the transaction is still open at the database, it finds
 * nothing. So the question is a WRITE of the same key. It waits until the
 * transaction is over, and then either finds `done`, or leaves `void` behind.
 */

import type { InStatement, ResultSet } from '@libsql/client';
import { randomUUID } from 'node:crypto';
import type { SaveReceipt, StoredSaveRecord } from '@objectstack/spec/contracts';

export const WRITE_RECEIPT_TABLE = 'sys_write_receipt';

/** A driver that is connected this long without the table says so in the log. */
export const REPORT_MISSING_MS = 60_000;
/** How long the outcome of an unanswered COMMIT is asked for. */
export const SETTLE_MS = 15_000;
/** One question gets this long before another one is sent beside it. */
const ASK_AGAIN_MS = 5_000;
/** The pause after a question that failed. */
const RETRY_MS = 250;

const CLAIM_SQL =
  `INSERT INTO ${WRITE_RECEIPT_TABLE} (id, state, fingerprint, result, created_at) VALUES (?, 'done', ?, ?, ?) `
  + `ON CONFLICT(id) DO UPDATE SET state = 'done', fingerprint = excluded.fingerprint, result = excluded.result, `
  + `created_at = excluded.created_at WHERE state = 'void'`;
const VOID_SQL =
  `INSERT INTO ${WRITE_RECEIPT_TABLE} (id, state, fingerprint, result, created_at) VALUES (?, 'void', ?, ?, ?) ON CONFLICT(id) DO NOTHING`;
const RESULT_SQL = `UPDATE ${WRITE_RECEIPT_TABLE} SET result = ? WHERE id = ?`;
const READ_SQL = `SELECT state, fingerprint, result FROM ${WRITE_RECEIPT_TABLE} WHERE id = ?`;

/** What the row of a key says about one unit. */
export type ReceiptReading =
  /** This unit's save is stored. */
  | { kind: 'stored' }
  /** This unit's save is not stored, and no other one is under this key. */
  | { kind: 'not-stored' }
  /** Another unit stored a save under this key, with the same content or with other content. */
  | { kind: 'other'; sameContent: boolean; records: StoredSaveRecord[] };

/**
 * A save with this key and this content is stored already, so this one was not
 * stored. It did not run, except when its own COMMIT was lost and another save
 * took the key meanwhile: then it ran and was rolled back. ⛔ Not a failure to report: whoever passed the receipt answers with
 * {@link storedSaveRecords}.
 */
export class SaveAlreadyStoredError extends Error {
  constructor(readonly storedSaveRecords: readonly StoredSaveRecord[]) {
    super('This save is stored already, so it was not stored again.');
    this.name = 'SaveAlreadyStoredError';
  }
}

export class WriteReceipt {
  /** Whether the key is the caller's, so another save may have used it. */
  readonly claimed: boolean;
  private readonly id: string;
  private readonly fingerprint: string;
  /** Tells this unit's row from one another unit wrote under the same key. */
  private readonly unit = randomUUID();

  constructor(private readonly save?: SaveReceipt) {
    this.claimed = save !== undefined;
    this.id = save?.id ?? this.unit;
    this.fingerprint = save?.fingerprint ?? '';
  }

  /** The first request of a unit whose key is the caller's. */
  claim(): InStatement[] {
    return [this.insert(CLAIM_SQL), this.readRow()];
  }

  /** The statement in front of COMMIT: what was stored, by object and id, and no field values. */
  last(): InStatement {
    if (!this.claimed) return this.insert(CLAIM_SQL);
    return { sql: RESULT_SQL, args: [this.result(this.save!.records?.() ?? []), this.id] };
  }

  /** The question after a COMMIT without an answer. ⛔ Outside the unit, as one write transaction. */
  ask(): InStatement[] {
    return [this.insert(VOID_SQL), this.readRow()];
  }

  /** Read the answer to {@link claim} or {@link ask}. ⛔ "Not stored" is only ever read from a `void` row. */
  read(answers: ReadonlyArray<ReadonlyArray<Record<string, unknown>>>): ReceiptReading {
    const row = answers[1]?.[0] as { state?: unknown; fingerprint?: unknown; result?: unknown } | undefined;
    // Both questions write the row before they read it. Without one, nothing is known.
    if (row === undefined) throw new Error(`\`${WRITE_RECEIPT_TABLE}\` has no row for this save.`);
    if (row.state === 'void') return { kind: 'not-stored' };
    const { unit, records } = JSON.parse(String(row.result)) as { unit: string; records: StoredSaveRecord[] };
    if (unit === this.unit) return { kind: 'stored' };
    return { kind: 'other', sameContent: row.fingerprint === this.fingerprint, records };
  }

  private readRow(): InStatement {
    return { sql: READ_SQL, args: [this.id] };
  }

  private insert(sql: string): InStatement {
    return { sql, args: [this.id, this.fingerprint, this.result([]), new Date().toISOString()] };
  }

  private result(records: readonly StoredSaveRecord[]): string {
    return JSON.stringify({ unit: this.unit, records: records.map(({ object, id, action }) => ({ object, id, action })) });
  }
}

/**
 * Ask until there is an answer, for {@link SETTLE_MS} at most. `undefined` when
 * there is none by then, or as soon as `stopped` says so.
 */
export async function settle<T>(ask: () => Promise<T>, stopped: () => boolean): Promise<T | undefined> {
  const until = Date.now() + SETTLE_MS;
  const answers: T[] = [];
  while (answers.length === 0 && !stopped() && Date.now() < until) {
    let failed = false;
    // An earlier question that is still waiting may be the one that is answered.
    const asked = ask().then((value) => { answers.push(value); }, () => { failed = true; });
    await pause(Math.min(ASK_AGAIN_MS, until - Date.now()), asked);
    if (failed && answers.length === 0) await pause(RETRY_MS);
  }
  return answers[0];
}

/** Wait `ms`, or until `work` is done. */
async function pause(ms: number, work?: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const over = new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); });
  await (work ? Promise.race([work, over]) : over);
  clearTimeout(timer);
}

/** The rows of a batch, as {@link WriteReceipt.read} takes them. */
export const rowsOf = (results: ReadonlyArray<Pick<ResultSet, 'rows'>>): ReadonlyArray<ReadonlyArray<Record<string, unknown>>> =>
  results.map((result) => result.rows as unknown as Record<string, unknown>[]);
