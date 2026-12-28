// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type {
  BlankSingleValueColumn,
  BlankSingleValueFailure,
  BlankSingleValuesEngine,
  BlankSingleValuesLogger,
  BlankSingleValuesOptions,
  BlankSingleValuesReport,
} from '../commands/migrate/blank-single-values.js';
import { printError, printInfo } from './format.js';
import { printRedactionSigning } from './redaction-seal-boot.js';
import type { SchemaStack } from './schema-migrate.js';
import { declaresSeal, rewriteSealedObjects } from './sealed-row-rewrite.js';

/**
 * The run of `os migrate blank-single-values` and `blank-multi-values`, with
 * the sealed objects of the app handled apart (`./sealed-row-rewrite.ts`).
 *
 * An app with no sealed object, or with no blank stored in one, is walked on
 * the command's own boot and nothing else happens. Otherwise the sealed objects
 * go first, on a boot of their own: a run that is refused there (no lock, a
 * signer that cannot be resolved) has then rewritten nothing.
 */
export async function cleanWithSealedObjects(run: {
  readonly command: string;
  columnsOf(schema: unknown): ReadonlyArray<unknown>;
  clean(engine: BlankSingleValuesEngine, logger: BlankSingleValuesLogger, options: BlankSingleValuesOptions): Promise<BlankSingleValuesReport>;
  readonly apply: boolean;
  /** `--object`, when given. */
  readonly objects: string[] | undefined;
  /** The names the run covers. */
  readonly candidates: readonly string[];
  readonly maxRecordsPerObject: number | undefined;
  readonly sealerStopped: boolean;
  readonly jsonOutput: boolean;
  readonly databaseUrl: string | undefined;
  readonly logger: BlankSingleValuesLogger;
  /** The command's own boot. */
  readonly stack: SchemaStack;
  /** Ends it, before the sealed objects' boot starts. */
  stop(): Promise<void>;
  /** Boots it again, after that boot has ended. */
  reboot(): Promise<SchemaStack>;
}): Promise<BlankSingleValuesReport> {
  const { apply, logger, maxRecordsPerObject } = run;
  // [#21529] Not asked on a dry run: a table the read-only boot measured
  // absent stores no value, so it is answered as empty instead of read.
  const viewOf = (stack: SchemaStack): BlankSingleValuesEngine => {
    const engine: BlankSingleValuesEngine = stack.kernel.getService('objectql');
    return {
      getObject: (name) => engine.getObject(name),
      ...(typeof engine.getConfigs === 'function' ? { getConfigs: () => engine.getConfigs!() } : {}),
      find: (object, options) =>
        !apply && stack.tableAbsent?.(object) ? Promise.resolve([]) : engine.find(object, options),
      update: (object, data, options) => engine.update(object, data, options),
      registry: engine.registry,
    };
  };
  const own = viewOf(run.stack);
  const sealed = run.candidates.filter((name) => {
    const schema = own.getObject(name);
    return declaresSeal(schema) && run.columnsOf(schema).length > 0;
  });
  if (sealed.length === 0) return run.clean(own, logger, { apply, objects: run.objects, maxRecordsPerObject });

  const others = run.candidates.filter((name) => !sealed.includes(name));
  const preview = await run.clean(own, logger, { apply: false, objects: sealed, maxRecordsPerObject });
  if (preview.blankValues === 0) {
    return merge(preview, await run.clean(own, logger, { apply, objects: others, maxRecordsPerObject }));
  }

  await run.stop();
  let amended = 0;
  const refused: BlankSingleValueFailure[] = [];
  const done = await rewriteSealedObjects({
    command: run.command,
    objects: sealed,
    apply,
    sealerStopped: run.sealerStopped,
    jsonOutput: run.jsonOutput,
    databaseUrl: run.databaseUrl,
    warn: (line) => logger.warn(line),
    walk: (stack, rewrite) => run.clean(viewOf(stack), logger, {
      apply,
      objects: sealed,
      maxRecordsPerObject,
      rewrite,
      onSealedRow: (outcome) => {
        if ('refused' in outcome) refused.push(outcome.refused);
        else if (outcome.amended) amended++;
      },
    }),
  });
  const after = viewOf(await run.reboot());
  return {
    ...merge(done.result, await run.clean(after, logger, { apply, objects: others, maxRecordsPerObject })),
    sealed: {
      amended, refused, signing: done.signing,
      ...(refused.length > 0 ? { refusedNote: done.refusedLine(refused.length) } : {}),
      ...(done.lostLock ? { lockLost: done.lostLock } : {}),
    },
  };
}

/** The columns of a report, most blanks first, and their totals. */
export function columnTotals(found: readonly BlankSingleValueColumn[]): Pick<BlankSingleValuesReport, 'columns' | 'blankValues' | 'cleared'> {
  return {
    columns: [...found].sort((a, b) => b.blankRows - a.blankRows),
    blankValues: found.reduce((n, c) => n + c.blankRows, 0),
    cleared: found.reduce((n, c) => n + c.cleared, 0),
  };
}

function merge(a: BlankSingleValuesReport, b: BlankSingleValuesReport): BlankSingleValuesReport {
  return {
    scannedObjects: [...a.scannedObjects, ...b.scannedObjects],
    scannedRecords: a.scannedRecords + b.scannedRecords,
    ...columnTotals([...a.columns, ...b.columns]),
    applied: b.applied,
    truncated: a.truncated || b.truncated,
    unreadableObjects: [...a.unreadableObjects, ...b.unreadableObjects],
    failures: [...a.failures, ...b.failures],
    withheldColumns: [...a.withheldColumns, ...b.withheldColumns],
  };
}

/** Whether the sealed rows end the run non-zero. */
export function sealedRowsFail({ sealed }: Pick<BlankSingleValuesReport, 'sealed'>): boolean {
  return sealed !== undefined && (sealed.refused.length > 0 || sealed.lockLost !== undefined);
}

/** How many of the blanks found stand in refused rows. */
export function refusedValues({ sealed }: BlankSingleValuesReport): number {
  return (sealed?.refused ?? []).reduce((n, row) => n + row.fields.length, 0);
}

/** The sealed rows of a run, for a person: who signs, how many are amended, and each one refused. */
export function printSealedRows({ applied, sealed }: Pick<BlankSingleValuesReport, 'applied' | 'sealed'>): void {
  if (!sealed) return;
  printRedactionSigning(sealed.signing);
  if (sealed.amended > 0) {
    printInfo(`${sealed.amended} sealed row(s) ${applied ? 'were rewritten, each after' : 'would be rewritten, each after'} a signed amendment: \`os audit verify\` reads them as redacted.`);
  }
  for (const row of sealed.refused) {
    printError(`Sealed row ${row.object} ${row.recordId} (${row.fields.join(', ')}) ${applied ? 'was' : 'would'} not ${applied ? '' : 'be '}rewritten: ${row.error}`);
  }
  if (sealed.refusedNote) printError(sealed.refusedNote);
  if (sealed.lockLost) printError(sealed.lockLost);
}
