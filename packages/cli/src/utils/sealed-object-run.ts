// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SealedRowsReport } from '../commands/migrate/blank-single-values.js';
import { exitOneShotCommand } from './one-shot-exit.js';
import type { SchemaStack } from './schema-migrate.js';
import { bootForSealedObjects, declaresSeal, type SealedObjectsBoot } from './sealed-row-rewrite.js';
import { joinReports, SealedRows, sealedView, viewOf, type WritingEngine } from './sealed-view.js';

/**
 * The run of an `os migrate` command that rewrites rows through the engine,
 * with the app's sealed objects (`lifecycle.seal`) handled apart (ADR-0154 D7).
 *
 * Such a command hands the engine one value and the write settles the rest: a
 * rate, a factor, a stored expression. So the amendment is decided over the row
 * as the write would leave it, never over what the command sent: the engine
 * hands over that row just before its statement (`postHookWriteImageCheck`),
 * and {@link sealedView} stops the write there, decides and signs, and writes.
 * The write then has to leave the row it announced. If it does not, what the run
 * wrote is put back where it still stands, and the run ends with an error.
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

/** The closing note under the refused rows. Each has its own reason; this says what a further run can do about it. */
const refusedNoteOf = (rows: number, canSign: boolean): string =>
  `${rows} sealed row(s) were NOT rewritten, each for the reason named with it (ADR-0154 D7).`
  + (canSign ? '' : ' Re-run where the crypto provider `os serve` seals with is available.')
  + ' A row whose column is sealed in clear, that no longer matches what was sealed, or whose field changed its type since,'
  + ' is refused on every run: this command cannot fix it.';

/** Why a sealed row that this run did not find at first is not written. */
export const SEALED_ROW_MOVED = 'the row belongs to a sealed object and changed while this run was reading: re-run';

/** The engine of a boot, under the type this module and the walks use it by. */
export const engineOf = (stack: SchemaStack): WritingEngine => stack.kernel.getService('objectql');

/** Run a rewrite with the sealed objects it would write to handled apart (see the module header). */
export async function runWithSealedObjects<R extends object, S extends object = R>(run: Omit<SealedObjectsBoot, 'objects'> & {
  readonly own: OwnBoot;
  /** The names the run covers. */
  readonly candidates: readonly string[];
  /** The walk refuses a named object it has nothing to do on: the second half names only what the rehearsal scanned. */
  readonly namesOnlyScanned?: boolean;
  walk(pass: SealedRunPass): Promise<R>;
  /** The walk of the sealed objects, where it is not `walk`. Given with `finish`. */
  walkSealed?(pass: SealedRunPass): Promise<S>;
  /** Decide every sealed row before the first is written: the walk stores something else before its update. */
  readonly decideFirst?: boolean;
  /**
   * `walkSealed` covers the unsealed objects too, in one order with the sealed
   * ones, so there is no other half. Its report is the run's.
   */
  readonly inOneWalk?: boolean;
  /** The rest of the run, on either mode, once the sealed rows are done or decided: where it is not `walk` over the other objects. */
  finish?(pass: SealedRunPass, sealedReport: S, refused: SealedRowsReport['refused']): Promise<R>;
}): Promise<WithSealedRows<R>> {
  const { own, apply } = run;
  const walkSealed = (run.walkSealed ?? run.walk) as (pass: SealedRunPass) => Promise<S>;
  const pass = (stack: SchemaStack, engine: WritingEngine, over: Partial<SealedRunPass> = {}): SealedRunPass =>
    ({ stack, engine, apply, objects: undefined, rehearsal: false, refused: [], ...over });

  const engine = engineOf(own.stack);
  const candidates = run.candidates.filter((name) => declaresSeal(engine.getObject(name)));
  const wanted = new Set<string>();
  let covered = run.candidates;
  if (candidates.length > 0) {
    const want = (object: string): void => { if (declaresSeal(engine.getObject(object))) wanted.add(object); };
    const counting = viewOf(engine, {
      update: (object: string, data: Row) => {
        want(object);
        return Promise.resolve(data);
      },
      updateEach: (object: string, entries: readonly unknown[]) => {
        if (entries.length > 0) want(object);
        return Promise.resolve({ changed: entries.length, unchanged: [] });
      },
      insert: (_object: string, data: Row) => Promise.resolve({ id: 'rehearsal', ...data }),
    });
    try {
      const rehearsed = await walkSealed(pass(own.stack, counting, { apply: true, rehearsal: true }));
      if (run.namesOnlyScanned) covered = (rehearsed as { scannedObjects?: readonly string[] }).scannedObjects ?? covered;
    } catch (error) {
      // An --apply the walk itself refuses. A dry run reports what it can without it.
      if (apply) throw error;
    }
  }
  const objects = candidates.filter((name) => wanted.has(name));

  // Not reached by a row this run found, and never written past the seal by one it did not.
  const unsealed = (target: WritingEngine): WritingEngine => {
    const orRefuse = <T>(object: string, write: () => Promise<T>): Promise<T> =>
      declaresSeal(target.getObject(object)) ? Promise.reject(new Error(SEALED_ROW_MOVED)) : write();
    return candidates.length === 0 ? target : viewOf(target, {
      update: (object: string, data: Row, options?: Row) => orRefuse(object, () => target.update(object, data, options)),
      updateEach: (object: string, entries: Parameters<WritingEngine['updateEach']>[1], options?: Row) =>
        orRefuse(object, () => target.updateEach(object, entries, options)),
    });
  };
  if (objects.length === 0) return run.walk(pass(own.stack, unsealed(engine)));

  const dry = apply || run.finish || run.inOneWalk ? undefined : await run.walk(pass(own.stack, engine));
  await own.makeWayForHost();
  const rows = new SealedRows();
  const done = await bootForSealedObjects({ ...run, objects, ...(run.inOneWalk ? { everyObject: true } : {}) }, async (stack, sealing, amender) => {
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
  // A refused row is told once, among the sealed rows.
  const ownFailures = (half: S): readonly Failure[] | undefined =>
    (half as { failures?: readonly Failure[] }).failures?.filter((failure) => !rows.has(failure.object, failure.recordId));
  const sealed: SealedRowsReport = {
    amended: rows.amended.size,
    refused,
    signing: done.signing,
    ...(refused.length > 0
      ? { refusedNote: refusedNoteOf(refused.length, done.signing.signer !== null) }
      : {}),
    ...(done.lostLock ? { lockLost: done.lostLock } : {}),
  };
  if (dry) {
    // What the engine refuses before it hands the row over (a field's own check): the dry run tells it as well.
    // ⛔ Not what it refuses after that: a validation rule, a reference check, a unique index. Only `--apply` meets those.
    const met = ownFailures(done.result);
    for (const { object, recordId, error } of met ?? []) run.warn(`Sealed row ${object ?? objects.join(', ')} ${recordId} would not be written: ${error}`);
    return { ...dry, ...(met ? { failures: [...((dry as { failures?: readonly Failure[] }).failures ?? []), ...met] } : {}), sealed };
  }
  if (run.inOneWalk) return { ...(done.result as unknown as R), sealed };
  if (run.finish) {
    const again = await own.restart();
    return { ...(await run.finish(pass(again, unsealed(engineOf(again))), done.result, refused)), sealed };
  }

  const others = covered.filter((name) => !objects.includes(name));
  const failures = ownFailures(done.result);
  const report = { ...(done.result as unknown as R), ...(failures ? { failures } : {}) };
  if (others.length === 0) return { ...report, sealed };
  const again = await own.restart();
  return { ...joinReports(report, await run.walk(pass(again, unsealed(engineOf(again)), { objects: others }))), sealed };
}
