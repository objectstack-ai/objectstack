// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#27884] The engine's stored-row read gate: a caller is served a
 * stored-metadata row of a capability-gated type (`datasource`,
 * `external_catalog`) only when it holds the capability the `/meta` type gate
 * names for that type.
 *
 * ## Why here, and why one middleware
 *
 * A datasource document is a row of the stored-metadata family
 * (`sys_metadata`, and its version snapshots in `sys_metadata_history`). The
 * `/meta` read doors admit a caller to a datasource-family type only when it
 * holds `manage_platform_settings` (`metaTypeReadRefusal`, `@objectstack/rest`).
 * The rule is that one document admits one set of callers at every exit that
 * serves it, so the stored row admits exactly those callers too.
 *
 * Every caller-context read of the family passes this engine's middleware
 * chain, so the rule is applied once, here, from the one table both exits read
 * (`STORED_METADATA_TYPE_READ_CAPABILITIES`, `@objectstack/metadata-core`):
 * for a caller missing a row's capability, `type NOT IN (those types)` is
 * AND-composed into the read's predicate. ⛔ Never a second copy of the table,
 * and never a per-door restatement of this gate.
 *
 * ## What it answers
 *
 * No row: a list and a count exclude the withheld types, and a get of a
 * withheld row answers as a get of a row that does not exist, so the read is no
 * existence oracle either. The object's own grants, field-level security, the
 * tenant wall and the family's body projection still apply to every row it
 * leaves in. `find`, `findOne`, `count` and `aggregate` are the reads; writes
 * are not judged here (the generic door admits none on these tables, and the
 * metadata protocol writes them under its own admission).
 *
 * A holder of every row's capability is not narrowed at all. A system read
 * (`isSystem`) and a read with no execution context are the platform's own —
 * the metadata loader, the `/meta` doors' store reads, boot — and are not
 * narrowed, the posture every engine read gate takes.
 *
 * ## Handler source is served to authors
 *
 * The rows the gate leaves in carry a stored document in their body column,
 * and a document of some types carries the code of a handler
 * (`HANDLER_SOURCE_PLACES`, `@objectstack/metadata-core`). The `/meta` read
 * doors serve that code to a caller who may author metadata and serve everyone
 * else the document without it; one document admits one set of readers at
 * every exit, so the rows of a `find` and a `findOne` are served the same way
 * here: to a caller who holds neither authoring capability
 * (`handlerSourceWithheldFrom`), each body without the source of its handlers,
 * every other key and every other column as stored. The rule is the `/meta`
 * gates' own document function, imported, never restated.
 *
 * The activity stream keeps a copy of a row it was written for
 * (`sys_activity`: the row before and after the write in its `metadata`
 * column, the changed fields as a message beside them, and the same change as
 * one sentence in `summary`). Those are not documents a handler can be read
 * out of place by place: a change is told with the start of each body, cut
 * off. So a row written for a stored row whose document can carry a handler is
 * served to that caller by what it is about, not by where text sits today:
 * every entry of the body column is left out of the copy, at every depth, and
 * the sentence is not served ({@link storedMetadataCopyRowWithoutBody}). The
 * row keeps who, when, which item and which action. A row whose copy names a
 * type that carries no handler, and a row about any other object, are served
 * as stored. At the read, so that a copy written before this rule is served by
 * it too.
 *
 * The compliance ledger keeps the same copy (`sys_audit_log`: the row before
 * the write in `old_value`, after it in `new_value`), and its rows about a
 * stored row are served by the same walk, over those two columns and the
 * ledger's own `metadata`. Two things differ, both stated once in
 * {@link STORED_METADATA_COPY_TABLES}: a holder of `view_all_audit_log` reads
 * the ledger's rows whole, as an author does; and a ledger row that names no
 * object is a row about no record (a sign-in, an export), served as stored.
 *
 * A body that cannot be read as a document is WITHHELD from that caller
 * (the column is left out of the row), never served unjudged: a text that does
 * not parse, a text that parses to anything but a record, a list.
 */

import { isStoredMetadataBodyObject, STORED_METADATA_BODY_COLUMN, STORED_METADATA_BODY_OBJECTS, STORED_METADATA_TYPE_COLUMN } from '@objectstack/spec/kernel';
import {
  carriesHandlerSources,
  handlerSourceWithheldFrom,
  storedMetadataTypesWithheldFrom,
  withoutHandlerSources,
  withoutHandlerSourcesOfAnyType,
} from '@objectstack/metadata-core';
import { pluralToSingular } from '@objectstack/spec/shared';
import type { EngineMiddleware, OperationContext } from './engine.js';

/** The engine reads this gate narrows. */
export const STORED_METADATA_TYPE_READ_GATE_OPS: ReadonlySet<string> = new Set(['find', 'findOne', 'count', 'aggregate']);

/**
 * The predicate this gate AND-composes into a caller's read of a
 * stored-metadata table, or `undefined` when it composes nothing: an object
 * outside the family, a write, a system or context-less read, or a caller that
 * holds every row's capability.
 */
export function storedMetadataTypeReadFilter(
  op: Pick<OperationContext, 'object' | 'operation' | 'context'>,
): Record<string, unknown> | undefined {
  if (!isStoredMetadataBodyObject(op.object)) return undefined;
  if (!STORED_METADATA_TYPE_READ_GATE_OPS.has(op.operation)) return undefined;
  if (!op.context || op.context.isSystem) return undefined;
  const withheld = storedMetadataTypesWithheldFrom(op.context);
  if (withheld.length === 0) return undefined;
  return { [STORED_METADATA_TYPE_COLUMN]: { $nin: withheld } };
}

// ── Handler source is served to authors ───────────────────────────────────────

type AnyRec = Record<string, unknown>;

function isRec(value: unknown): value is AnyRec {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** The engine reads whose rows carry a stored body to the caller. */
export const STORED_METADATA_ROW_READ_OPS: ReadonlySet<string> = new Set(['find', 'findOne']);

/**
 * The objects whose rows keep a copy of the stored-metadata row they were
 * written for: the activity stream and the compliance ledger.
 */
export const STORED_METADATA_COPY_OBJECT = 'sys_activity';
export const STORED_METADATA_LEDGER_OBJECT = 'sys_audit_log';
/** The capability whose holder reads the ledger's rows whole (`@objectstack/spec/security`, `PLATFORM_CAPABILITIES`). */
export const STORED_METADATA_LEDGER_CAPABILITY = 'view_all_audit_log';
/** The column of a copy row that names the object the copied row belongs to. */
const COPY_OBJECT_COLUMN = 'object_name';

/** How one table keeps its copies. */
interface StoredMetadataCopyTable {
  /** The columns that hold a copy of the row, or more about the same write. */
  readonly columns: readonly string[];
  /** The row before and after, as the copy holds them: the type is read from these. */
  readonly sides: (row: AnyRec) => readonly unknown[];
  /** The columns `sides` reads, with the one that names the object. */
  readonly judgedBy: readonly string[];
  /** The column that tells the same change as one sentence. */
  readonly sentence?: string;
  /**
   * What a row that names no object is: a row about a stored row whose object
   * was not written (`true`, where every row names one), or a row about no
   * record at all, served as it came (`false`).
   */
  readonly everyRowNamesAnObject: boolean;
  /** A capability whose holder is served the table's rows whole. */
  readonly servedWholeTo?: string;
}

const STORED_METADATA_COPY_TABLES: ReadonlyMap<string, StoredMetadataCopyTable> = new Map<string, StoredMetadataCopyTable>([
  [
    STORED_METADATA_COPY_OBJECT,
    {
      // One column holds both sides, under `old` and `new`.
      columns: ['metadata'],
      sides: (row) => {
        const copy = readStored(row.metadata)?.value;
        return isRec(copy) ? [copy.old, copy.new] : [];
      },
      judgedBy: [COPY_OBJECT_COLUMN, 'metadata'],
      sentence: 'summary',
      everyRowNamesAnObject: true,
    },
  ],
  [
    STORED_METADATA_LEDGER_OBJECT,
    {
      // One column per side, and a third for what else the writer noted.
      columns: ['old_value', 'new_value', 'metadata'],
      sides: (row) => [row.old_value, row.new_value],
      judgedBy: [COPY_OBJECT_COLUMN, 'old_value', 'new_value'],
      // A sign-in, an export, a package install: rows about no record.
      everyRowNamesAnObject: false,
      servedWholeTo: STORED_METADATA_LEDGER_CAPABILITY,
    },
  ],
]);

/** Does this object keep copies of stored-metadata rows? */
export function isStoredMetadataCopyObject(object: string): boolean {
  return STORED_METADATA_COPY_TABLES.has(object);
}
/** The key of a copy that lists the changed fields as a message, the list in it, and the key of one change that names its field. */
const COPY_MESSAGE_KEY = 'summary_message';
const COPY_MESSAGE_CHANGES_KEY = 'changes';
const COPY_CHANGE_FIELD_KEY = 'field';

/** Is this read one whose rows are served without handler source? */
function withholdsHandlerSource(op: Pick<OperationContext, 'object' | 'operation' | 'context'>): boolean {
  if (!STORED_METADATA_ROW_READ_OPS.has(op.operation)) return false;
  const copies = STORED_METADATA_COPY_TABLES.get(op.object);
  if (!isStoredMetadataBodyObject(op.object) && !copies) return false;
  if (!op.context || op.context.isSystem) return false;
  if (!handlerSourceWithheldFrom(op.context)) return false;
  const held = (op.context as { systemPermissions?: unknown }).systemPermissions;
  return !(copies?.servedWholeTo !== undefined && Array.isArray(held) && held.includes(copies.servedWholeTo));
}

/**
 * The type a stored row names, as the table of places spells it: the singular
 * name. The save doors store that one; a row from before they did can carry
 * the plural (`hooks`), which is folded as the body's redactor folds it
 * (`redactStoredMetadataBody`, `pluralToSingular`). `undefined` for a row that
 * names none.
 */
function storedTypeName(type: unknown): string | undefined {
  return typeof type === 'string' && type !== '' ? pluralToSingular(type) : undefined;
}

/**
 * One stored body VALUE (the body column, a JSON text or the document itself)
 * as a caller who may not read handler source is served it. `type` is the
 * row's type when the read carries it; without one, every place of every type
 * is judged. `{ ok: false }` for a body that is not a document (a text that
 * does not parse, or parses to anything but a record; a list; a number): the
 * caller withholds the column. The same value when it carries no source.
 */
export function storedBodyWithoutHandlerSources(type: unknown, body: unknown): { ok: true; body: unknown } | { ok: false } {
  if (body === null || body === undefined) return { ok: true, body };
  const named = storedTypeName(type);
  // A type the table does not name carries no handler: served as stored, unread.
  if (named !== undefined && !carriesHandlerSources(named)) return { ok: true, body };
  let document: unknown = body;
  if (typeof body === 'string') {
    try {
      document = JSON.parse(body);
    } catch {
      return { ok: false };
    }
  }
  // A body that is not a document (a text inside the text, a list, a number)
  // cannot be read for a handler: withheld, never served unjudged.
  if (!isRec(document)) return { ok: false };
  const served = named !== undefined ? withoutHandlerSources(named, document) : withoutHandlerSourcesOfAnyType(document);
  if (served === document) return { ok: true, body };
  return { ok: true, body: typeof body === 'string' ? JSON.stringify(served) : served };
}

/**
 * A row of a stored-metadata table as that caller is served it: its body
 * through {@link storedBodyWithoutHandlerSources}, or without the body column
 * when the body cannot be judged. The same row when nothing is withheld.
 */
export function storedMetadataRowWithoutHandlerSources<T>(row: T): T {
  if (!isRec(row) || !(STORED_METADATA_BODY_COLUMN in row)) return row;
  const outcome = storedBodyWithoutHandlerSources(row[STORED_METADATA_TYPE_COLUMN], row[STORED_METADATA_BODY_COLUMN]);
  if (!outcome.ok) {
    const { [STORED_METADATA_BODY_COLUMN]: _withheld, ...rest } = row;
    return rest as T;
  }
  return outcome.body === row[STORED_METADATA_BODY_COLUMN] ? row : ({ ...row, [STORED_METADATA_BODY_COLUMN]: outcome.body } as T);
}

/** A JSON text or the value itself, read: `undefined` when a text does not parse. */
function readStored(value: unknown): { value: unknown } | undefined {
  if (typeof value !== 'string') return { value };
  try {
    return { value: JSON.parse(value) };
  } catch {
    return undefined;
  }
}

/** Is this the entry of a change of the body column (a field change that names it)? */
function isBodyChange(value: unknown): boolean {
  return isRec(value) && value[COPY_CHANGE_FIELD_KEY] === STORED_METADATA_BODY_COLUMN;
}

/**
 * A value without the entries of the body column, at every depth: a key of
 * that name is left out of its record, and a change that names the column is
 * left out of its list or record. A text that holds a record or a list is
 * read, and written back as a text. The same value when it holds none.
 */
function withoutBodyEntries(node: unknown): unknown {
  if (typeof node === 'string') {
    const text = node.trimStart();
    if (!text.startsWith('{') && !text.startsWith('[')) return node;
    const read = readStored(node);
    if (!read) return node;
    const served = withoutBodyEntries(read.value);
    return served === read.value ? node : JSON.stringify(served);
  }
  if (Array.isArray(node)) {
    let changed = false;
    const kept: unknown[] = [];
    for (const member of node) {
      if (isBodyChange(member)) {
        changed = true;
        continue;
      }
      const served = withoutBodyEntries(member);
      if (served !== member) changed = true;
      kept.push(served);
    }
    return changed ? kept : node;
  }
  if (!isRec(node)) return node;
  let out: AnyRec = node;
  for (const [key, value] of Object.entries(node)) {
    const served = key === STORED_METADATA_BODY_COLUMN || isBodyChange(value) ? undefined : withoutBodyEntries(value);
    if (served === value) continue;
    if (out === node) out = { ...node };
    if (served === undefined) delete out[key];
    else out[key] = served;
  }
  return out;
}

/**
 * Does the copy say, for certain, that the row it was written for is of a
 * type that carries no handler? Each side that holds a row must name such a
 * type. A diff (the changed keys alone) names none, and is not such a copy.
 */
function copyNamesATypeWithoutHandler(bothSides: readonly unknown[]): boolean {
  const sides = bothSides.filter((side) => side !== null && side !== undefined);
  return (
    sides.length > 0 &&
    sides.every((side) => {
      const row = readStored(side)?.value;
      const named = isRec(row) ? storedTypeName(row[STORED_METADATA_TYPE_COLUMN]) : undefined;
      return named !== undefined && !carriesHandlerSources(named);
    })
  );
}

/**
 * A row of a table that keeps copies ({@link STORED_METADATA_COPY_TABLES}) as
 * a caller who may not read handler source is served it. `object` is the
 * table; without one, the activity stream.
 *
 * Served as it came, unread: a row written for another object, a row about no
 * record in a table that has such rows, and a row whose copy names a type that
 * carries no handler ({@link copyNamesATypeWithoutHandler}). Every other row
 * about a stored row (one whose type carries a handler, one whose copy names
 * no type):
 *
 *  - each copy column without any entry of the body column, at every depth
 *    ({@link withoutBodyEntries}); a message of the change left with no change
 *    in it is left out; a column that cannot be read is withheld whole;
 *  - the sentence column, where the table has one, is not served.
 *
 * `judgedBy` is the whole row when `row` is a part of it (a record event's
 * changed keys): the object and the copy are read from there.
 */
export function storedMetadataCopyRowWithoutBody<T>(row: T, judgedBy: unknown = row, object: string = STORED_METADATA_COPY_OBJECT): T {
  const table = STORED_METADATA_COPY_TABLES.get(object);
  if (!table || !isRec(row)) return row;
  const holds = (column: string) => row[column] !== null && row[column] !== undefined;
  const held = table.columns.filter(holds);
  const sentence = table.sentence !== undefined && holds(table.sentence) ? table.sentence : undefined;
  if (held.length === 0 && sentence === undefined) return row;
  const whole: AnyRec = isRec(judgedBy) ? { ...judgedBy, ...row } : row;
  // Both callers hand the whole row (the read projects the judging columns, an event passes the
  // row after the write), so no object here is a row about no record, never a part that lacks the column.
  const writtenFor = whole[COPY_OBJECT_COLUMN];
  if (typeof writtenFor === 'string' ? !isStoredMetadataBodyObject(writtenFor) : !table.everyRowNamesAnObject) return row;
  if (copyNamesATypeWithoutHandler(table.sides(whole))) return row;

  const out: AnyRec = { ...row };
  let changed = false;
  if (sentence !== undefined) {
    delete out[sentence];
    changed = true;
  }
  for (const column of held) {
    const stored = row[column];
    const copy = readStored(stored)?.value;
    if (!isRec(copy)) {
      // A text that does not parse, a text inside the text, a list: not a copy that can be judged.
      delete out[column];
      changed = true;
      continue;
    }
    let served = withoutBodyEntries(copy) as AnyRec;
    const told = (value: unknown) => (isRec(value) && Array.isArray(value[COPY_MESSAGE_CHANGES_KEY]) ? value[COPY_MESSAGE_CHANGES_KEY].length : undefined);
    if (told(served[COPY_MESSAGE_KEY]) === 0 && told(copy[COPY_MESSAGE_KEY]) !== 0) {
      const { [COPY_MESSAGE_KEY]: _message, ...rest } = served;
      served = rest;
    }
    if (served !== copy) {
      out[column] = typeof stored === 'string' ? JSON.stringify(served) : served;
      changed = true;
    }
  }
  return (changed ? out : row) as T;
}

/**
 * A projection that names one of the value columns without the columns its
 * rows are judged by gets those added for the read; the gate removes them from
 * what is served. Returns the columns it added.
 */
function projectJudgedColumns(ast: OperationContext['ast'], valueColumns: readonly string[], judgedBy: readonly string[]): string[] {
  const fields = (ast as { fields?: unknown } | undefined)?.fields;
  if (!Array.isArray(fields) || fields.length === 0 || !valueColumns.some((column) => fields.includes(column))) return [];
  const added: string[] = [];
  for (const column of judgedBy) {
    if (!fields.includes(column)) {
      fields.push(column);
      added.push(column);
    }
  }
  return added;
}

/** The gate itself: compose the filter into the read's WHERE, read, then serve the rows by the caller. */
export const storedMetadataTypeReadGate: EngineMiddleware = async (ctx, next) => {
  const filter = storedMetadataTypeReadFilter(ctx);
  if (filter) {
    // A read with no AST would have nothing to narrow; fail closed rather than
    // serve it unnarrowed.
    const ast = (ctx.ast ??= { object: ctx.object } as NonNullable<OperationContext['ast']>);
    ast.where = ast.where ? { $and: [ast.where, filter] } : filter;
  }
  if (!withholdsHandlerSource(ctx)) return next();
  const copies = STORED_METADATA_COPY_TABLES.get(ctx.object);
  const added = copies
    ? projectJudgedColumns(ctx.ast, copies.sentence === undefined ? copies.columns : [...copies.columns, copies.sentence], copies.judgedBy)
    : projectJudgedColumns(ctx.ast, [STORED_METADATA_BODY_COLUMN], [STORED_METADATA_TYPE_COLUMN]);
  await next();
  const served = (row: unknown): unknown => {
    const out = copies ? storedMetadataCopyRowWithoutBody(row, row, ctx.object) : storedMetadataRowWithoutHandlerSources(row);
    if (added.length === 0 || !isRec(out)) return out;
    const trimmed: AnyRec = { ...out };
    for (const column of added) delete trimmed[column];
    return trimmed;
  };
  if (Array.isArray(ctx.result)) ctx.result = ctx.result.map(served);
  else if (ctx.result) ctx.result = served(ctx.result);
};

/** The tables the gate is registered on — the family, by its one definition, and the tables that keep copies of its rows. */
export const STORED_METADATA_TYPE_READ_GATE_OBJECTS: readonly string[] = Object.freeze([
  ...STORED_METADATA_BODY_OBJECTS,
  ...STORED_METADATA_COPY_TABLES.keys(),
]);
