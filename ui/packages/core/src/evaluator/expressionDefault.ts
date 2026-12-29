/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * One expression `defaultValue` (`{ dialect: 'cel', source: 'today()' }`)
 * worked out for a create form, as the insert would store it
 * (objectstack#44589).
 *
 * The server resolves such a default per insert (`ObjectQL.applyFieldDefaults`)
 * with `@objectstack/formula`'s `ExpressionEngine`, and puts the result into
 * the stored shape of the field's type. This is the form's half, over the SAME
 * engine and the same shape table, so the value a form shows is the value an
 * insert that leaves the field out would store. It is the sibling of
 * `formulaRecord.ts`, which does this for `formula` fields.
 *
 * Three answers:
 *
 * - **value** — what the server stores.
 * - **fault** — the expression does not evaluate over this record. The server
 *   leaves the field unset too, so a default reading it sees no key.
 * - **unknown** — the server may well answer, and the form cannot know what:
 *   the expression reads something only the server binds. The form shows
 *   nothing and leaves the field to the server.
 *
 * What makes an answer unknown:
 *
 * - a dialect other than `cel`;
 * - `now()`: the instant of the insert, which is not the instant the form was
 *   opened, so any value shown would be stale by the save;
 * - `today()`, `daysFromNow(n)`, `daysAgo(n)` while the organization's time
 *   zone is not known: they are its calendar day (ADR-0053), never the
 *   browser's;
 * - `label()`, `current_user.can()`, `current_user.hasCapability()` and the
 *   working-day functions: the server loads option labels, a permission map
 *   and a working calendar for them;
 * - `os.<anything but user>`; and the acting user while the form holds none;
 * - `record` read as a whole, or a field of it the caller says it cannot know
 *   ({@link ExpressionDefaultScope.unknownField});
 * - a result a form control cannot hold (a map, an unparseable date).
 */
import {
  ExpressionEngine,
  analyzeRelationshipTraversals,
  callsWorkingDayFunction,
  SCOPE_ROOTS,
  collectCelRootIdentifiers,
  isUnparseableDate,
  parseCelToAst,
} from '@objectstack/formula';
import type { Expression } from '@objectstack/spec';

import { formulaUserOf } from './formulaRecord.js';

/** What the caller knows about the insert the default is worked out for. */
export interface ExpressionDefaultScope {
  /** The object the record is created on (`object` in the expression). */
  readonly objectName?: string;
  /** The declared type of the defaulted field: it decides the stored shape of a date. */
  readonly fieldType?: unknown;
  /** The record so far, as the server sees it when it reaches this field. */
  readonly record: Readonly<Record<string, unknown>>;
  /** Whether the server may hold a value for `record.<name>` that the caller does not know. */
  readonly unknownField?: (name: string) => boolean;
  /** The form's predicate scope: its `current_user` is the acting user. */
  readonly scope?: Readonly<Record<string, unknown>> | null;
  /** The organization's IANA time zone, when known. */
  readonly timeZone?: string | null;
  readonly now?: Date;
}

export type ExpressionDefaultAnswer =
  | { readonly status: 'value'; readonly value: unknown }
  | { readonly status: 'fault' }
  | { readonly status: 'unknown' };

const FAULT: ExpressionDefaultAnswer = { status: 'fault' };
const UNKNOWN: ExpressionDefaultAnswer = { status: 'unknown' };

/** The functions that answer the reference zone's calendar day. */
const DAY_FUNCTIONS: readonly string[] = ['today', 'daysFromNow', 'daysAgo'];
/** The functions and subject methods only the server can answer at insert time. */
const SERVER_CALLS: readonly string[] = ['now', 'label', 'can', 'hasCapability'];
const USER_ROOTS: readonly string[] = ['current_user', 'user', 'ctx'];
const MEMBER_OPS: ReadonlySet<string> = new Set(['.', '.?', '[]', '[?]']);

/** What one source reads, settled without evaluating it. */
interface ExpressionReads {
  readonly parses: boolean;
  readonly serverOnly: boolean;
  readonly readsDay: boolean;
  readonly readsUser: boolean;
  readonly recordFields: readonly string[];
  /** Reads a field through a member of the record (`record.product.price`). */
  readonly readsThrough: boolean;
  readonly roots: readonly string[];
}

const readsBySource = new Map<string, ExpressionReads>();
const MAX_CACHED_SOURCES = 500;

/** Every function and method name an AST calls. */
function calledNames(node: unknown, out: Set<string>): Set<string> {
  if (Array.isArray(node)) {
    for (const child of node) calledNames(child, out);
    return out;
  }
  if (typeof node !== 'object' || node === null) return out;
  const { op, args } = node as { op?: unknown; args?: unknown };
  if (typeof op !== 'string') return out;
  if ((op === 'call' || op === 'rcall') && Array.isArray(args) && typeof args[0] === 'string') out.add(args[0]);
  return calledNames(args, out);
}

/** Is `root` used as a value of its own, not as the receiver of a named member? */
function readsWholeRoot(node: unknown, root: string): boolean {
  if (Array.isArray(node)) return node.some((child) => readsWholeRoot(child, root));
  if (typeof node !== 'object' || node === null) return false;
  const { op, args } = node as { op?: unknown; args?: unknown };
  if (op === 'id') return args === root;
  if (typeof op === 'string' && MEMBER_OPS.has(op) && Array.isArray(args)) {
    const [receiver, key] = args as [{ op?: unknown; args?: unknown } | null, unknown];
    const named = typeof key === 'string' || typeof (key as { args?: unknown } | null)?.args === 'string';
    const literal = typeof key === 'string' || (key as { op?: unknown } | null)?.op === 'value';
    if (receiver?.op === 'id' && receiver.args === root && named && literal) return false;
  }
  return readsWholeRoot(args, root);
}

function membersOf(source: string, root: string): string[] {
  const analysis = analyzeRelationshipTraversals(source, root);
  return analysis ? [...new Set([...analysis.bareFields, ...analysis.traversals.keys()])] : [];
}

function readsOf(source: string): ExpressionReads {
  const cached = readsBySource.get(source);
  if (cached) return cached;
  const ast = parseCelToAst(source);
  const roots = collectCelRootIdentifiers(source);
  const names = roots.ok ? roots.roots : [];
  const calls = calledNames(ast, new Set());
  const osMembers = membersOf(source, 'os');
  const reads: ExpressionReads = {
    parses: ast != null,
    serverOnly:
      SERVER_CALLS.some((name) => calls.has(name)) ||
      callsWorkingDayFunction(source) ||
      osMembers.some((name) => name !== 'user') ||
      readsWholeRoot(ast, 'os') ||
      readsWholeRoot(ast, 'record'),
    readsDay: DAY_FUNCTIONS.some((name) => calls.has(name)),
    readsUser: osMembers.includes('user') || names.some((name) => USER_ROOTS.includes(name)),
    recordFields: membersOf(source, 'record'),
    readsThrough: (analyzeRelationshipTraversals(source, 'record')?.traversals.size ?? 0) > 0,
    roots: names,
  };
  if (readsBySource.size >= MAX_CACHED_SOURCES) readsBySource.clear();
  readsBySource.set(source, reads);
  return reads;
}

/**
 * The names of the record's own fields `source` reads, `record.qty` and the
 * bare `qty` an inline column may write, functions and literals left out.
 * `null` when it does not parse.
 */
export function recordFieldsRead(source: string): readonly string[] | null {
  const { parses, recordFields, roots } = readsOf(source);
  const bare = roots.filter((root) => !(SCOPE_ROOTS as readonly string[]).includes(root));
  return parses ? [...new Set([...recordFields, ...bare])] : null;
}

/**
 * Is `source` settled by the record's own fields alone, so that whoever holds
 * them gets the server's answer (objectstack#45360)? Not where it follows a
 * reference, reads the user or the day, or calls what only the server answers.
 */
export function readsOnlyOwnFields(source: string): boolean {
  const reads = readsOf(source);
  return reads.parses && !reads.serverOnly && !reads.readsDay && !reads.readsUser && !reads.readsThrough
    && reads.roots.every((root) => root === 'record');
}

/**
 * The stored shape of a date a default evaluates to (objectql
 * `normalizeExpressionDefault` over `resolveNowDefault`): the UTC day for a
 * `date`, the UTC wall clock for a `time`, the ISO instant for any other type.
 */
function storedDate(fieldType: unknown, value: Date): string {
  const iso = value.toISOString();
  if (fieldType === 'date') return iso.slice(0, 10);
  if (fieldType === 'time') {
    const timeOfDay = iso.slice(11, 23);
    return timeOfDay.endsWith('.000') ? timeOfDay.slice(0, 8) : timeOfDay;
  }
  return iso;
}

const isScalar = (v: unknown): boolean =>
  v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));

/** Work out one expression `defaultValue`; see the module docblock for the three answers. */
export function evaluateExpressionDefault(defaultValue: unknown, scope: ExpressionDefaultScope): ExpressionDefaultAnswer {
  const { dialect, source } = (defaultValue ?? {}) as { dialect?: unknown; source?: unknown };
  if (dialect !== 'cel' || typeof source !== 'string') return UNKNOWN;
  const reads = readsOf(source);
  if (!reads.parses) return FAULT;
  if (reads.serverOnly) return UNKNOWN;
  if (reads.readsDay && !scope.timeZone) return UNKNOWN;
  const user = formulaUserOf(scope.scope);
  if (reads.readsUser && !user) return UNKNOWN;
  if (scope.unknownField && reads.recordFields.some(scope.unknownField)) return UNKNOWN;

  let value: unknown;
  try {
    const result = ExpressionEngine.evaluate({ dialect, source } as Expression, {
      now: scope.now ?? new Date(),
      ...(scope.timeZone ? { timezone: scope.timeZone } : {}),
      ...(user ? { user } : {}),
      record: { ...scope.record },
      extra: { object: scope.objectName },
    });
    if (!result.ok) return FAULT;
    value = result.value;
  } catch {
    return FAULT;
  }
  if (isUnparseableDate(value)) return UNKNOWN;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? UNKNOWN : { status: 'value', value: storedDate(scope.fieldType, value) };
  }
  if (isScalar(value) || (Array.isArray(value) && value.every(isScalar))) return { status: 'value', value };
  return UNKNOWN;
}
