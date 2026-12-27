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
 * (`sys_activity`, the `old` and `new` sides of its `metadata` column), so the
 * same pass serves those copies the same way: {@link STORED_METADATA_COPY_OBJECT}.
 * At the read, so that a copy written before this rule is served by it too.
 *
 * A body that cannot be read as a document is WITHHELD from that caller
 * (the column is left out of the row), never served unjudged.
 */

import { isStoredMetadataBodyObject, STORED_METADATA_BODY_COLUMN, STORED_METADATA_BODY_OBJECTS, STORED_METADATA_TYPE_COLUMN } from '@objectstack/spec/kernel';
import {
  carriesHandlerSources,
  handlerSourceWithheldFrom,
  storedMetadataTypesWithheldFrom,
  withoutHandlerSources,
  withoutHandlerSourcesOfAnyType,
} from '@objectstack/metadata-core';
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
 * The object whose rows keep a copy of the stored-metadata row they were
 * written for: the activity stream.
 */
export const STORED_METADATA_COPY_OBJECT = 'sys_activity';
/** The column of a copy row that names the object the copied row belongs to. */
const COPY_OBJECT_COLUMN = 'object_name';
/** The column of a copy row that holds the copy, and the sides of it that hold a row. */
const COPY_COLUMN = 'metadata';
const COPY_SIDES = ['old', 'new'] as const;

/** Is this read one whose rows are served without handler source? */
function withholdsHandlerSource(op: Pick<OperationContext, 'object' | 'operation' | 'context'>): boolean {
  if (!STORED_METADATA_ROW_READ_OPS.has(op.operation)) return false;
  if (!isStoredMetadataBodyObject(op.object) && op.object !== STORED_METADATA_COPY_OBJECT) return false;
  if (!op.context || op.context.isSystem) return false;
  return handlerSourceWithheldFrom(op.context);
}

/**
 * One stored body VALUE (the body column, a JSON text or the document itself)
 * as a caller who may not read handler source is served it. `type` is the
 * row's type when the read carries it; without one, every place of every type
 * is judged. `{ ok: false }` for a text that is not a document: the caller
 * withholds the column. The same value when it carries no source.
 */
export function storedBodyWithoutHandlerSources(type: unknown, body: unknown): { ok: true; body: unknown } | { ok: false } {
  if (body === null || body === undefined) return { ok: true, body };
  const typed = typeof type === 'string' && type !== '';
  // A type the table does not name carries no handler: served as stored, unread.
  if (typed && !carriesHandlerSources(type)) return { ok: true, body };
  let document: unknown = body;
  if (typeof body === 'string') {
    try {
      document = JSON.parse(body);
    } catch {
      return { ok: false };
    }
  }
  if (!isRec(document)) return { ok: true, body };
  const served = typed ? withoutHandlerSources(type as string, document) : withoutHandlerSourcesOfAnyType(document);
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

/**
 * A copy row ({@link STORED_METADATA_COPY_OBJECT}) as that caller is served
 * it: the body inside each side of the copy through
 * {@link storedBodyWithoutHandlerSources}. A row written for another object is
 * returned as it came, unread; a row that does not say which object it was
 * written for is judged. A copy that cannot be read is withheld (the column is
 * left out), and so is a side's body that cannot be judged.
 */
export function storedMetadataCopyRowWithoutHandlerSources<T>(row: T): T {
  if (!isRec(row) || !(COPY_COLUMN in row)) return row;
  const writtenFor = row[COPY_OBJECT_COLUMN];
  if (typeof writtenFor === 'string' && !isStoredMetadataBodyObject(writtenFor)) return row;
  const stored = row[COPY_COLUMN];
  if (stored === null || stored === undefined) return row;
  const withheld = (): T => {
    const { [COPY_COLUMN]: _withheld, ...rest } = row;
    return rest as T;
  };
  let copy: unknown = stored;
  if (typeof stored === 'string') {
    try {
      copy = JSON.parse(stored);
    } catch {
      return withheld();
    }
  }
  if (!isRec(copy)) return row;
  // A diff carries only the keys that changed: the type is read from whichever side has it.
  const type = COPY_SIDES.map((side) => (isRec(copy[side]) ? (copy[side] as AnyRec)[STORED_METADATA_TYPE_COLUMN] : undefined))
    .find((value) => typeof value === 'string' && value !== '');
  let served: AnyRec = copy;
  for (const side of COPY_SIDES) {
    const snapshot = copy[side];
    if (!isRec(snapshot) || !(STORED_METADATA_BODY_COLUMN in snapshot)) continue;
    const outcome = storedBodyWithoutHandlerSources(type, snapshot[STORED_METADATA_BODY_COLUMN]);
    if (outcome.ok && outcome.body === snapshot[STORED_METADATA_BODY_COLUMN]) continue;
    const { [STORED_METADATA_BODY_COLUMN]: _body, ...rest } = snapshot;
    served = { ...served, [side]: outcome.ok ? { ...snapshot, [STORED_METADATA_BODY_COLUMN]: outcome.body } : rest };
  }
  if (served === copy) return row;
  return { ...row, [COPY_COLUMN]: typeof stored === 'string' ? JSON.stringify(served) : served } as T;
}

/**
 * A projection that names the value column without the columns its rows are
 * judged by gets those added for the read; the gate removes them from what is
 * served. Returns the columns it added.
 */
function projectJudgedColumns(ast: OperationContext['ast'], valueColumn: string, judgedBy: readonly string[]): string[] {
  const fields = (ast as { fields?: unknown } | undefined)?.fields;
  if (!Array.isArray(fields) || fields.length === 0 || !fields.includes(valueColumn)) return [];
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
  const copies = ctx.object === STORED_METADATA_COPY_OBJECT;
  const serve = copies ? storedMetadataCopyRowWithoutHandlerSources : storedMetadataRowWithoutHandlerSources;
  const added = copies
    ? projectJudgedColumns(ctx.ast, COPY_COLUMN, [COPY_OBJECT_COLUMN])
    : projectJudgedColumns(ctx.ast, STORED_METADATA_BODY_COLUMN, [STORED_METADATA_TYPE_COLUMN]);
  await next();
  const served = (row: unknown): unknown => {
    const out = serve(row);
    if (added.length === 0 || !isRec(out)) return out;
    const trimmed: AnyRec = { ...out };
    for (const column of added) delete trimmed[column];
    return trimmed;
  };
  if (Array.isArray(ctx.result)) ctx.result = ctx.result.map(served);
  else if (ctx.result) ctx.result = served(ctx.result);
};

/** The tables the gate is registered on — the family, by its one definition, and the table that keeps copies of its rows. */
export const STORED_METADATA_TYPE_READ_GATE_OBJECTS: readonly string[] = Object.freeze([...STORED_METADATA_BODY_OBJECTS, STORED_METADATA_COPY_OBJECT]);
