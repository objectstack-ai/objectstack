// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47324] The boot of a command whose dry run must count what its write mode
 * then writes, on a database whose transport cannot hold schema DDL back too
 * (the Turso REMOTE transport).
 *
 * Everywhere else nothing changes: a dry run holds the DDL back
 * (`deferSchemaDdl`) and a write mode boots plain. On that transport a dry run
 * used to end at its boot, while the write mode ran the whole schema sync over
 * every table of the app. There, both modes now skip the sync, and the boot
 * READS which declared tables and columns the database lacks
 * ({@link measureUnsyncedSchemaWork}). So a dry run answers a missing table as
 * it does on a local database, reads a missing column as the write mode will find
 * it ({@link readMissingColumnsAsAdded}), and the write mode creates what is
 * missing ({@link settleMissingSchema}) and touches no other table.
 */

import type { PendingSchemaWork } from '@objectstack/driver-sql';
import { matchesFilterCondition } from '@objectstack/formula';
import { StorageNameMapping } from '@objectstack/spec/system';
import { printInfo } from './format.js';

/** The boot options of such a command: `write` is the mode that changes rows. */
export function previewedBoot(write: boolean): {
  deferredDdlUnsupported: 'skip-and-measure';
  deferSchemaDdl?: true;
  readOnlyProbe?: true;
} {
  return { deferredDdlUnsupported: 'skip-and-measure', ...(write ? {} : { deferSchemaDdl: true, readOnlyProbe: true }) };
}

/** What a boot that skipped its schema sync read from the primary's catalog. */
export interface UnsyncedSchema {
  /** The declared tables and columns the database lacks. */
  readonly work: PendingSchemaWork[];
  /** Whether the database holds none of the declared tables. */
  readonly empty: boolean;
}

/** The driver members this module reads. */
export interface UnsyncedDriver {
  execute?(sql: string, args?: unknown[]): Promise<unknown>;
  /** The declared fields of every object bound to the driver, by physical table. */
  readonly managedObjectFields?: ReadonlyMap<string, Record<string, unknown>>;
}

/** The names of `declared` the database holds, and each column of its tables. Read-only. */
const DECLARED_NAMES_SQL =
  "SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') AND name IN (SELECT value FROM json_each(?))";
const DECLARED_COLUMNS_SQL =
  'SELECT m.name AS object_table, p.name AS object_column FROM sqlite_master AS m, pragma_table_info(m.name) AS p '
  + "WHERE m.type = 'table' AND m.name IN (SELECT value FROM json_each(?))";

/**
 * Which declared tables and columns `driver`'s database lacks, in the two
 * reads above. Every column a declared field materializes is asked for, as the
 * sync decides it (`fieldHasColumn`). An index the database lacks is not
 * looked for.
 */
export async function measureUnsyncedSchemaWork(driver: UnsyncedDriver | null): Promise<UnsyncedSchema> {
  const declared = [...(driver?.managedObjectFields ?? [])];
  if (!driver || typeof driver.execute !== 'function' || declared.length === 0) return { work: [], empty: false };
  const { fieldHasColumn } = await import('@objectstack/driver-sql');
  const names = JSON.stringify(declared.map(([table]) => table));
  const kinds = new Map(
    (await driver.execute(DECLARED_NAMES_SQL, [names]) as Array<{ name: string; type: string }>).map((r) => [r.name, r.type]),
  );
  const columns = new Map<string, Set<string>>();
  for (const row of await driver.execute(DECLARED_COLUMNS_SQL, [names]) as Array<Record<string, unknown>>) {
    const table = String(row.object_table);
    columns.set(table, (columns.get(table) ?? new Set()).add(String(row.object_column)));
  }
  const work: PendingSchemaWork[] = [];
  for (const [table, fields] of declared) {
    const materialized = Object.entries(fields)
      .filter(([, field]) => fieldHasColumn((field ?? {}) as Parameters<typeof fieldHasColumn>[0]))
      .map(([name]) => name);
    if (!kinds.has(table)) {
      work.push({ table, kind: 'create_table', columns: materialized });
    } else if (kinds.get(table) === 'table') {
      const missing = materialized.filter((name) => !columns.get(table)?.has(name));
      if (missing.length > 0) work.push({ table, kind: 'add_columns', columns: missing });
    }
  }
  return { work, empty: kinds.size === 0 };
}

type Where = Record<string, unknown>;
interface ReadQuery { where?: unknown; fields?: unknown; orderBy?: unknown; [key: string]: unknown }

/**
 * `where` with each condition on a missing column answered (`held`: what every
 * row will hold there): `true` or `false` when that decides it, else what is
 * left to ask the database.
 */
function answerMissing(where: Where, held: Where): Where | boolean {
  const left: Where[] = [];
  for (const [key, value] of Object.entries(where)) {
    let answer: Where | boolean = { [key]: value };
    if (key === '$and' || key === '$or') {
      const parts = (Array.isArray(value) ? value : [value]).map((part) => answerMissing(part as Where, held));
      const decides = key === '$or';
      const open = parts.filter((part): part is Where => typeof part !== 'boolean');
      answer = parts.includes(decides) ? decides : open.length === 0 ? !decides : { [key]: open };
    } else if (key === '$not') {
      const inner = answerMissing(value as Where, held);
      answer = typeof inner === 'boolean' ? !inner : { $not: inner };
    } else if (key in held) {
      answer = matchesFilterCondition({ [key]: held[key] }, { [key]: value } as Parameters<typeof matchesFilterCondition>[1]);
    }
    if (answer === false) return false;
    if (answer !== true) left.push(answer);
  }
  return left.length === 0 ? true : left.length === 1 ? left[0]! : { $and: left };
}

/**
 * [#47324] Have a dry run read a missing column as the write mode will find it
 * once it has added it: every row holds the column's literal DEFAULT, or
 * nothing. Without it the read was refused, and the write mode then wrote rows
 * the dry run could not count. ⛔ Only for a run that never adds the column.
 *
 * A column whose DEFAULT is the time of the change has no value yet, so a read
 * of it is still refused.
 */
export async function readMissingColumnsAsAdded(driver: UnsyncedDriver | null, work: readonly PendingSchemaWork[]): Promise<void> {
  const added = work.filter((w) => w.kind === 'add_columns');
  if (!driver || added.length === 0) return;
  const { emitsDeclaredColumnDefault } = await import('@objectstack/driver-sql');
  const held = new Map<string, Where>();
  for (const { table, columns } of added) {
    const fields = driver.managedObjectFields?.get(table) ?? {};
    held.set(table, Object.fromEntries(columns.flatMap((name) => {
      const field = fields[name] as Parameters<typeof emitsDeclaredColumnDefault>[0] & { defaultValue?: unknown };
      if (!emitsDeclaredColumnDefault(field)) return [[name, null]];
      return /^now\(\)$/i.test(String(field.defaultValue)) ? [] : [[name, field.defaultValue]];
    })));
  }
  const reads = driver as unknown as Record<'find' | 'findOne' | 'count', (object: string, query?: ReadQuery, options?: unknown) => Promise<unknown>>;
  const nothing = { find: [], findOne: null, count: 0 };
  for (const method of ['find', 'findOne', 'count'] as const) {
    const ask = reads[method].bind(driver);
    reads[method] = async (object, query, options) => {
      const values = held.get(StorageNameMapping.resolveTableName({ name: object }));
      if (!values) return ask(object, query, options);
      const where = answerMissing((query?.where ?? {}) as Where, values);
      if (where === false) return nothing[method];
      const isThere = (name: unknown) => !(String(name) in values);
      const answer = await ask(object, {
        ...query,
        where: where === true ? undefined : where,
        ...(Array.isArray(query?.fields) ? { fields: query.fields.filter(isThere) } : {}),
        ...(Array.isArray(query?.orderBy) ? { orderBy: query.orderBy.filter((by) => isThere((by as { field?: unknown })?.field)) } : {}),
      }, options);
      const filled = (row: unknown) => ({ ...values, ...(row as Where) });
      return method === 'count' || !answer ? answer : Array.isArray(answer) ? answer.map(filled) : filled(answer);
    };
  }
}

/**
 * Create the tables and columns {@link measureUnsyncedSchemaWork} found
 * missing, each through the engine's own one-object sync. ⛔ All of them, never
 * only the command's: a database left with a part of its tables reads, to its
 * first serving boot, as one an earlier release created.
 */
export async function syncUnsyncedObjects(
  engine: {
    getDriverForObject(object: string): unknown;
    syncObjectSchema(object: string): Promise<void>;
    readonly registry?: { getAllObjects?(): unknown[] };
  },
  driver: unknown,
  work: readonly PendingSchemaWork[],
): Promise<PendingSchemaWork[]> {
  const owed = new Map(work.map((w) => [w.table, w]));
  const performed: PendingSchemaWork[] = [];
  for (const object of (engine.registry?.getAllObjects?.() ?? []) as Array<{ name?: unknown }>) {
    if (typeof object?.name !== 'string') continue;
    const found = owed.get(StorageNameMapping.resolveTableName({ name: object.name }));
    if (!found || engine.getDriverForObject(object.name) !== driver) continue;
    await engine.syncObjectSchema(object.name);
    owed.delete(found.table);
    performed.push(found);
  }
  return performed;
}

/** The stack members {@link settleMissingSchema} and {@link missingSchemaNote} read. */
interface UnsyncedStack {
  readonly driver: unknown;
  readonly schemaSync?: string;
  readonly pendingSchemaWork: readonly PendingSchemaWork[];
  flushSchemaDdl(): Promise<unknown>;
  shutdown(): Promise<void>;
}

/**
 * What `--apply` (or the command's own write flag) creates before it writes,
 * for a dry run on a boot that skipped the sync. `null` when nothing is
 * missing: its counts are then all the write mode does. A held-back sync says
 * nothing here, as before.
 */
export function missingSchemaNote(stack: Pick<UnsyncedStack, 'schemaSync' | 'pendingSchemaWork'>, flag: string): string | null {
  if (stack.schemaSync !== 'skipped' || stack.pendingSchemaWork.length === 0) return null;
  const of = (kind: PendingSchemaWork['kind']) => stack.pendingSchemaWork.filter((w) => w.kind === kind);
  const parts = [
    ...(of('create_table').length > 0 ? [`the missing table(s) ${of('create_table').map((w) => w.table).join(', ')}`] : []),
    ...(of('add_columns').length > 0
      ? [`the missing column(s) ${of('add_columns').flatMap((w) => w.columns.map((c) => `${w.table}.${c}`)).join(', ')}`]
      : []),
  ];
  return `This dry run writes nothing. ${flag} first creates ${parts.join(' and ')}, and rewrites a date and time stored in an `
    + 'older spelling in a table it adds a column to. The counts leave that out.';
}

/**
 * Right after the boot: the write mode creates what the boot found missing, and
 * a dry run says what that will be and reads as if it were there. Nothing to do on a boot that ran or held
 * back its sync. The stack is shut down when the creation fails.
 */
export async function settleMissingSchema<S extends UnsyncedStack>(
  stack: S,
  run: { readonly write: boolean; readonly json: boolean; readonly flag?: string },
): Promise<S> {
  if (stack.schemaSync !== 'skipped') return stack;
  if (!run.write) {
    await readMissingColumnsAsAdded(stack.driver as UnsyncedDriver | null, stack.pendingSchemaWork);
    sayBeside(missingSchemaNote(stack, run.flag ?? '--apply'), run.json);
    return stack;
  }
  try {
    await stack.flushSchemaDdl();
  } catch (error) {
    await stack.shutdown();
    throw error;
  }
  return stack;
}

/**
 * Why the write mode of a journaled conversion is refused on this database, or
 * `null` where it runs: the migration journal needs a database that can roll
 * back. Both modes say it, and the write mode before anything is created. Asked
 * of a boot that left schema sync out only: every other one runs as it did.
 */
export async function journalRefusal(
  stack: { readonly schemaSync: string }, engine: unknown, flag: string, instead: string,
): Promise<string | null> {
  if (stack.schemaSync !== 'skipped') return null;
  const { engineCanRollBack } = await import('@objectstack/core');
  return engineCanRollBack(engine)
    ? null
    : `${flag} is refused on this database: it converts in steps that are each one transaction, and this database's `
      + `connection offers no transaction that can be rolled back. ${instead}`;
}

/** Print `note`: on stdout, or on stderr beside a `--json` document. */
export function sayBeside(note: string | null, json: boolean): void {
  if (note === null) return;
  if (json) console.error(note);
  else printInfo(note);
}
