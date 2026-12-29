// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RedactionAmender } from '@objectstack/plugin-audit';
import { FILE_REFERENCE_TYPES } from '@objectstack/spec/data';
import type { SealedRowsReport } from '../commands/migrate/blank-single-values.js';
import type { RowDriver } from './sealed-row-rewrite.js';

/**
 * The write of one sealed row through the engine, amended before it is stored
 * (ADR-0154 D7). `./sealed-object-run.ts` says when and why; this module loads
 * nothing but types and one constant.
 */

type Row = Record<string, unknown>;

interface OperationContext {
  readonly object: string;
  readonly operation: string;
  readonly data?: unknown;
  postHookWriteImageCheck?: { honoured?: boolean; evaluate(images: readonly Row[]): Promise<void> };
}

type UpdateEachEntries = ReadonlyArray<{ readonly where: Row; readonly data: Row }>;

/** The engine, as far as this module and the walks it runs use it. */
export interface WritingEngine {
  getObject(name: string): { readonly fields?: Record<string, { readonly type?: string }> } | undefined;
  getDriverForObject(name: string): unknown;
  insert(object: string, data: Row, options?: Row): Promise<unknown>;
  update(object: string, data: Row, options?: Row): Promise<unknown>;
  updateEach(object: string, entries: UpdateEachEntries, options?: Row): Promise<{ changed: number; unchanged: number[] }>;
  registerMiddleware(fn: (context: OperationContext, next: () => Promise<void>) => Promise<void>): void;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** `engine` with `writes` in place of its own methods; every other member is the engine's. */
export function viewOf<E extends object>(engine: E, writes: Partial<Record<'update' | 'insert' | 'updateEach', unknown>>): E {
  return new Proxy(engine, {
    get(target, key) {
      if (Object.hasOwn(writes, key)) return writes[key as keyof typeof writes];
      const member = Reflect.get(target, key, target) as unknown;
      return typeof member === 'function' ? member.bind(target) : member;
    },
  });
}

/** A sealed row left as it is, because its amendment cannot be written. It is told among the sealed rows. */
export class SealedRowRefused extends Error {}

/** A write did not leave the row its amendment names: no row after it is written. */
export class SealedRunStopped extends Error {}

/** What became of the sealed rows of one pass. */
export class SealedRows {
  readonly refused: SealedRowsReport['refused'] = [];
  /** The rows amended, each once: a command may write one row field by field. */
  readonly amended = new Set<string>();
  /** Set when a write did not leave the row it announced: the run ends with it. */
  stopped: Error | undefined;

  refuse(object: string, recordId: string, fields: string[], reason: string): Error {
    const told = this.refused.find((row) => row.object === object && row.recordId === recordId);
    if (told) told.fields.push(...fields.filter((field) => !told.fields.includes(field)));
    else this.refused.push({ object, recordId, fields, error: reason });
    return new SealedRowRefused(reason);
  }

  has(object: string | undefined, recordId: string): boolean {
    return this.refused.some((row) => row.recordId === recordId && (object === undefined || row.object === object));
  }
}

/**
 * Take back what this run wrote to a row: only the columns it changed, and
 * each only while it still holds what this run stored. Another session may have
 * written the row since, and its values are not this run's to undo. Answers
 * the sentence that says how the row was left.
 */
async function putBack(driver: RowDriver, object: string, id: string, before: Row, sent: Row): Promise<string> {
  const read = async (): Promise<Row | undefined> => (await driver.find(object, { where: { id }, limit: 1 }))[0];
  const wrote = Object.keys(sent).filter((name) => name in before && !same(sent[name], before[name]));
  try {
    const now = await read();
    if (!now) return 'The row is no longer there.';
    const mine = wrote.filter((name) => same(now[name], sent[name]));
    if (mine.length > 0) {
      const values = Object.fromEntries(mine.map((name) => [name, before[name]]));
      await driver.update(object, id, { ...values, ...(now.updated_at == null ? {} : { updated_at: now.updated_at }) }, { preserveAudit: true });
    }
    const after = (await read()) ?? {};
    const left = wrote.filter((name) => !same(after[name], before[name]));
    const others = Object.keys(before).filter((name) => !wrote.includes(name) && !same(after[name], before[name]));
    return [
      left.length === 0 ? 'What this run wrote was put back.' : `Not put back, because it holds a value this run did not send: ${left.join(', ')}.`,
      ...(others.length > 0 ? [`Changed by something else, and left so: ${others.join(', ')}.`] : []),
    ].join(' ');
  } catch (error) {
    return `What this run wrote (${wrote.join(', ')}) could not be put back: ${messageOf(error)}.`;
  }
}

/**
 * The engine for sealed objects: each update is decided over the row it would
 * leave, and with `apply` amended and stored. A refused one throws, as a write
 * the database refused does. `updateEach` is refused on a sealed object: it
 * writes rows together, and an amendment is decided and stored row by row.
 */
export function sealedView(engine: WritingEngine, amender: RedactionAmender, rows: SealedRows, apply: boolean): WritingEngine {
  let pending: { object: string; id: string; judge(image: Row): void } | undefined;
  engine.registerMiddleware(async (context, next) => {
    const mine = pending;
    if (mine && context.operation === 'update' && context.object === mine.object && String((context.data as Row | undefined)?.id) === mine.id) {
      const prior = context.postHookWriteImageCheck;
      context.postHookWriteImageCheck = {
        async evaluate(images) {
          if (prior) {
            prior.honoured = true;
            await prior.evaluate(images);
          }
          mine.judge(images[0] ?? {});
        },
      };
    }
    return next();
  });
  const updateJudged = async (object: string, id: string, data: Row, options: Row, judge: (image: Row) => void): Promise<unknown> => {
    let judged = false;
    pending = { object, id, judge: (image) => { judged = true; judge(image); } };
    try {
      const answer = await engine.update(object, data, options);
      if (!judged) throw new Error('the engine wrote the row without handing it over to be judged');
      return answer;
    } finally {
      pending = undefined;
    }
  };

  const update = async (object: string, data: Row, options: Row = {}): Promise<unknown> => {
    if (rows.stopped) throw rows.stopped;
    if (!amender.isSealed(object)) return apply ? engine.update(object, data, options) : data;
    const id = String(data.id);
    const driver = engine.getDriverForObject(object) as RowDriver;
    const read = async (): Promise<Row | undefined> => (await driver.find(object, { where: { id }, limit: 1 }))[0];
    const row = await read();
    if (!row) return engine.update(object, data, options); // the engine's own answer for a row that is gone
    const written = Object.keys(data).filter((name) => name !== 'id' && name !== 'updated_at');
    const kept: Row = { ...(row.updated_at == null ? {} : { updated_at: row.updated_at }), ...data };
    const keeping = { ...options, context: { ...(options.context as Row | undefined), skipAutomations: true, preserveAudit: true } };
    // A file value settles in the write itself, which may copy a file another record owns. No checkpoint can hold
    // one, so it is decided as sent, and left out of the comparison below.
    const fields = engine.getObject(object)?.fields ?? {};
    const isFile = (name: string): boolean => FILE_REFERENCE_TYPES.has(fields[name]?.type as never);
    const judgedData = Object.fromEntries(Object.entries(kept).filter(([name]) => !isFile(name)));
    const changesOf = (image: Row): Row => Object.fromEntries(
      Object.entries(image).filter(([name, value]) => name in row && !isFile(name) && !same(value, row[name])),
    );

    // 1. The row as the write would leave it. The write stops there: nothing is stored.
    const seen: { image?: Row } = {};
    if (written.some((name) => !isFile(name))) {
      try {
        await updateJudged(object, id, judgedData, keeping, (image) => {
          seen.image = { ...image };
          throw new Error('judged');
        });
      } catch (error) {
        if (!seen.image) throw error;
      }
    }
    const changes = changesOf(seen.image ?? {});
    const patch = { ...changes, ...Object.fromEntries(written.filter(isFile).map((name) => [name, data[name]])) };

    // 2. What it owes.
    const decision = await amender.decide(object, id, patch, { find: async () => [row] });
    if (decision.kind === 'refused') throw rows.refuse(object, id, written, decision.reason);
    if (!apply) {
      if (decision.kind === 'amend') rows.amended.add(`${object}/${id}`);
      return data;
    }

    // 3. The amendment, then the write, which must leave that very row.
    try {
      await amender.write(object, decision);
    } catch (error) {
      throw rows.refuse(object, id, written, `its amendment could not be written (${messageOf(error)})`);
    }
    // Set before anything else is tried: whatever fails from here on, no row after this one is written.
    const stop = (why: string, left: string): Error => {
      rows.stopped = new SealedRunStopped(`Stopped at sealed row ${object} ${id}: ${why}. ${left} No row after it was rewritten.`);
      return rows.stopped;
    };
    let sent: Row = {};
    let answer: unknown;
    let failed: { readonly error: unknown } | undefined;
    try {
      answer = await updateJudged(object, id, kept, keeping, (image) => {
        const now = changesOf(image);
        const moved = [...new Set([...Object.keys(changes), ...Object.keys(now)])].filter((name) => !same(changes[name], now[name]));
        if (moved.length > 0) throw stop(`the write would store another value in ${moved.join(', ')} than the one its amendment names`, 'The row is as it was.');
        sent = { ...image };
      });
    } catch (error) {
      if (rows.stopped) throw rows.stopped;
      failed = { error }; // The statement may have run before it: the row is still checked.
    }
    let wrong: string | undefined;
    try {
      const stored = await read();
      const check = await amender.decide(object, id, stored ?? {}, { find: async () => (stored ? [stored] : []) });
      if (check.kind !== 'none') wrong = check.kind === 'refused' ? check.reason : 'a column the amendment does not name changed';
    } catch (error) {
      wrong = `it could not be read again (${messageOf(error)})`;
    }
    if (wrong !== undefined) {
      const why = `after its write the row is not the one its amendment names (${wrong})`;
      stop(why, 'What this run wrote was not put back.');
      throw stop(why, await putBack(driver, object, id, row, sent));
    }
    if (failed) throw failed.error;
    if (decision.kind === 'amend') rows.amended.add(`${object}/${id}`);
    return answer;
  };
  const insert = (object: string, data: Row, options?: Row): Promise<unknown> =>
    apply ? engine.insert(object, data, options) : Promise.resolve({ id: 'rehearsal', ...data });
  const updateEach: WritingEngine['updateEach'] = async (object, entries, options) => {
    if (rows.stopped) throw rows.stopped;
    if (amender.isSealed(object)) throw new Error(`the rows of ${object} are sealed: they are written one by one, each after its amendment`);
    return apply ? engine.updateEach(object, entries, options) : { changed: entries.length, unchanged: [] };
  };
  return viewOf(engine, { update, insert, updateEach });
}

/** Two halves of one run, as one report: numbers add up, lists join, and a flag either half raised stands. */
export function joinReports<R extends object>(a: R, b: R): R {
  const joined = { ...b } as Record<string, unknown>;
  for (const [key, value] of Object.entries(a)) {
    const other = joined[key];
    if (typeof value === 'number' && typeof other === 'number') joined[key] = value + other;
    else if (Array.isArray(value) && Array.isArray(other)) joined[key] = [...value, ...other];
    else if (typeof value === 'boolean' && typeof other === 'boolean') joined[key] = value || other;
    else if (other === undefined) joined[key] = value;
  }
  return joined as R;
}
