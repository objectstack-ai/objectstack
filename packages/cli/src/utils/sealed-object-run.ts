// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RedactionAmender } from '@objectstack/plugin-audit';
import { FILE_REFERENCE_TYPES } from '@objectstack/spec/data';
import type { SealedRowsReport } from '../commands/migrate/blank-single-values.js';
import { exitOneShotCommand } from './one-shot-exit.js';
import type { SchemaStack } from './schema-migrate.js';
import { bootForSealedObjects, declaresSeal, type RowDriver, type SealedObjectsBoot } from './sealed-row-rewrite.js';

/**
 * The run of an `os migrate` command that rewrites rows through the engine,
 * with the app's sealed objects (`lifecycle.seal`) handled apart (ADR-0154 D7).
 *
 * Such a command hands the engine one value and the write settles the rest: a
 * rate, a factor, a stored expression. So the amendment is decided over the row
 * as the write would leave it, never over what the command sent: the engine
 * hands over that row just before its statement (`postHookWriteImageCheck`),
 * and {@link sealedView} stops the write there, decides and signs, and writes.
 * The write then has to leave the row it announced. If it does not, the row is
 * put back and the run ends with an error.
 *
 * The app's own hooks do not run on these writes: what one adds or sends is
 * not part of the rewrite the amendment names. `updated_at` stays as it was,
 * because it is sealed.
 *
 * An app with no sealed object, or with none this run would write to, is walked
 * on the command's own boot and nothing else happens.
 */

type Row = Record<string, unknown>;
interface Failure { readonly object?: string; readonly recordId: string; readonly error: string }

interface OperationContext {
  readonly object: string;
  readonly operation: string;
  readonly data?: unknown;
  postHookWriteImageCheck?: { honoured?: boolean; evaluate(images: readonly Row[]): Promise<void> };
}

/** The engine, as far as this module and the walks it runs use it. */
interface WritingEngine {
  getObject(name: string): { readonly fields?: Record<string, { readonly type?: string }> } | undefined;
  getDriverForObject(name: string): unknown;
  insert(object: string, data: Row, options?: Row): Promise<unknown>;
  update(object: string, data: Row, options?: Row): Promise<unknown>;
  registerMiddleware(fn: (context: OperationContext, next: () => Promise<void>) => Promise<void>): void;
}

/** One pass of the command's walk. */
export interface SealedRunPass {
  /** The engine to walk: what it writes is counted, decided or stored, as the pass wants. */
  readonly engine: any;
  readonly stack: SchemaStack;
  readonly apply: boolean;
  /** `undefined`: every object the run covers. */
  readonly objects: string[] | undefined;
  /** This pass only learns what the command would write. It stores nothing, and what it says is not for the user. */
  readonly rehearsal: boolean;
  /** With `decideFirst`: the sealed rows already refused. The walk must leave them alone. */
  readonly refused: SealedRowsReport['refused'];
}

/** The command's own boot. It ends while the sealed objects' boot runs: two boots never share a SQLite file. */
export class OwnBoot {
  stack!: SchemaStack;
  private boot!: () => Promise<SchemaStack>;
  private up = false;
  private hostLoaded = false;

  start(boot: () => Promise<SchemaStack>): Promise<SchemaStack> {
    this.boot = boot;
    return this.restart();
  }

  async restart(): Promise<SchemaStack> {
    this.stack = await this.boot();
    this.up = true;
    return this.stack;
  }

  async stop(): Promise<void> {
    if (!this.up) return;
    this.up = false;
    await this.stack.shutdown();
  }

  /** The host's plugins are about to load: what they open can keep the process alive. */
  async makeWayForHost(): Promise<void> {
    await this.stop();
    this.hostLoaded = true;
  }

  /** The command's last step. */
  async leave(): Promise<void> {
    if (this.hostLoaded) await exitOneShotCommand(typeof process.exitCode === 'number' ? process.exitCode : 0);
  }
}

/** The command's own report. `sealed` is absent when the run writes to no sealed object. */
export type WithSealedRows<R> = R & { readonly sealed?: SealedRowsReport };

/** The logger of a pass whose findings are not for the user. */
export const QUIET = { info: (): void => {}, warn: (): void => {} };

/** The closing line of a run that left sealed rows as they are. */
export const SEALED_ROWS_LEFT = 'Not finished: the sealed row(s) listed above are as they were.';

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** `engine` with `writes` in place of its own methods; every other member is the engine's. */
function viewOf<E extends object>(engine: E, writes: Partial<Record<'update' | 'insert', unknown>>): E {
  return new Proxy(engine, {
    get(target, key) {
      if (Object.hasOwn(writes, key)) return writes[key as 'update' | 'insert'];
      const member = Reflect.get(target, key, target) as unknown;
      return typeof member === 'function' ? member.bind(target) : member;
    },
  });
}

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
    return new Error(reason);
  }

  has(object: string | undefined, recordId: string): boolean {
    return this.refused.some((row) => row.recordId === recordId && (object === undefined || row.object === object));
  }
}

/**
 * The engine for sealed objects: each update is decided over the row it would
 * leave, and with `apply` amended and stored. A refused one throws, as a write
 * the database refused does.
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
    const stop = (why: string): Error => {
      rows.stopped = new Error(`Stopped at sealed row ${object} ${id}: ${why}. The row is as it was, and no row after it was rewritten.`);
      return rows.stopped;
    };
    const answer = await updateJudged(object, id, kept, keeping, (image) => {
      const now = changesOf(image);
      const moved = [...new Set([...Object.keys(changes), ...Object.keys(now)])].filter((name) => !same(changes[name], now[name]));
      if (moved.length > 0) throw stop(`the write would store another value in ${moved.join(', ')} than the one its amendment names`);
    });
    const stored = await read();
    const check = await amender.decide(object, id, stored ?? {}, { find: async () => (stored ? [stored] : []) });
    if (check.kind !== 'none') {
      const { id: _id, ...before } = row;
      await driver.update(object, id, before, { preserveAudit: true });
      throw stop(`the database stored another value than the one its amendment names (${check.kind === 'refused' ? check.reason : 'a column it does not name changed'})`);
    }
    if (decision.kind === 'amend') rows.amended.add(`${object}/${id}`);
    return answer;
  };
  const insert = (object: string, data: Row, options?: Row): Promise<unknown> =>
    apply ? engine.insert(object, data, options) : Promise.resolve({ id: 'rehearsal', ...data });
  return viewOf(engine, { update, insert });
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

/** Run a rewrite with the sealed objects it would write to handled apart (see the module header). */
export async function runWithSealedObjects<R extends object, S extends object = R>(run: Omit<SealedObjectsBoot, 'objects'> & {
  readonly own: OwnBoot;
  /** The names the run covers. */
  readonly candidates: readonly string[];
  walk(pass: SealedRunPass): Promise<R>;
  /** The walk of the sealed objects, where it is not `walk`. Given with `finish`. */
  walkSealed?(pass: SealedRunPass): Promise<S>;
  /** Decide every sealed row before the first is written: the walk stores something else before its update. */
  readonly decideFirst?: boolean;
  /** The rest of the run, on either mode, once the sealed rows are done or decided: where it is not `walk` over the other objects. */
  finish?(pass: SealedRunPass, sealedReport: S, refused: SealedRowsReport['refused']): Promise<R>;
}): Promise<WithSealedRows<R>> {
  const { own, apply } = run;
  const walkSealed = (run.walkSealed ?? run.walk) as (pass: SealedRunPass) => Promise<S>;
  const engineOf = (stack: SchemaStack): WritingEngine => stack.kernel.getService('objectql');
  const pass = (stack: SchemaStack, engine: WritingEngine, over: Partial<SealedRunPass> = {}): SealedRunPass =>
    ({ stack, engine, apply, objects: undefined, rehearsal: false, refused: [], ...over });

  const engine = engineOf(own.stack);
  const candidates = run.candidates.filter((name) => declaresSeal(engine.getObject(name)));
  const wanted = new Set<string>();
  let covered = run.candidates;
  if (candidates.length > 0) {
    const counting = viewOf(engine, {
      update: (object: string, data: Row) => {
        if (declaresSeal(engine.getObject(object))) wanted.add(object);
        return Promise.resolve(data);
      },
      insert: (_object: string, data: Row) => Promise.resolve({ id: 'rehearsal', ...data }),
    });
    try {
      const rehearsed = await walkSealed(pass(own.stack, counting, { apply: true, rehearsal: true }));
      // The objects the walk itself covers: named one by one below, and one it has no business with may be refused.
      covered = (rehearsed as { scannedObjects?: readonly string[] }).scannedObjects ?? covered;
    } catch (error) {
      // An --apply the walk itself refuses. A dry run reports what it can without it.
      if (apply) throw error;
    }
  }
  const objects = candidates.filter((name) => wanted.has(name));

  // Not reached by a row this run found, and never written past the seal by one it did not.
  const unsealed = (target: WritingEngine): WritingEngine => candidates.length === 0 ? target : viewOf(target, {
    update: (object: string, data: Row, options?: Row) => {
      if (declaresSeal(target.getObject(object))) return Promise.reject(new Error('the row belongs to a sealed object and changed while this run was reading: re-run'));
      return target.update(object, data, options);
    },
  });
  if (objects.length === 0) return run.walk(pass(own.stack, unsealed(engine)));

  const dry = apply || run.finish ? undefined : await run.walk(pass(own.stack, engine));
  await own.makeWayForHost();
  const rows = new SealedRows();
  const done = await bootForSealedObjects({ ...run, objects }, async (stack, sealing, amender) => {
    const target = sealing as unknown as WritingEngine;
    if (apply && run.decideFirst) {
      const first = new SealedRows();
      await walkSealed(pass(stack, sealedView(target, amender, first, false), { apply: true, objects, rehearsal: true }));
      rows.refused.push(...first.refused);
    }
    const view = sealedView(target, amender, rows, apply);
    const report = await walkSealed(pass(stack, view, { apply: true, objects, rehearsal: !apply, refused: [...rows.refused] }));
    if (rows.stopped) throw rows.stopped;
    return report;
  });
  const { refused } = rows;
  const sealed: SealedRowsReport = {
    amended: rows.amended.size,
    refused,
    signing: done.signing,
    ...(refused.length > 0
      ? { refusedNote: `${done.refusedLine(refused.length)} A row that no longer matches what was sealed, or whose field changed its type since, is refused on every run: this command cannot fix it.` }
      : {}),
    ...(done.lostLock ? { lockLost: done.lostLock } : {}),
  };
  if (dry) return { ...dry, sealed };
  if (run.finish) {
    const again = await own.restart();
    return { ...(await run.finish(pass(again, unsealed(engineOf(again))), done.result, refused)), sealed };
  }

  const others = covered.filter((name) => !objects.includes(name));
  // A refused row is told once, among the sealed rows.
  const half = done.result as unknown as R & { failures?: readonly Failure[] };
  const report: R = half.failures
    ? { ...half, failures: half.failures.filter((failure) => !rows.has(failure.object, failure.recordId)) }
    : half;
  if (others.length === 0) return { ...report, sealed };
  const again = await own.restart();
  return { ...joinReports(report, await run.walk(pass(again, unsealed(engineOf(again)), { objects: others }))), sealed };
}
