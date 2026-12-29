// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#21154] QUERY guard for the two plugin-audit objects whose rows carry the
 * field values of ANOTHER record — the activity stream (`sys_activity`) and the
 * compliance ledger (`sys_audit_log`). A non-system reader may filter, sort,
 * search, group or aggregate by one of their value-bearing columns only when
 * it is served every field of the objects the query can reach: the ONE parent
 * object the query names, or, when it names none, every registered object.
 * A query that names a parent whose copies `side-copy-columns.ts` lists, by a
 * column holding such a copy, reaches every registered object too. Any other
 * such query is refused, in the engine's own refusal shape.
 *
 * ## The defect this closes
 *
 * Each row names its parent record (`object_name`, `record_id`) and carries
 * values of that record's fields in a few columns, written once, as the system:
 *
 *  - `sys_activity` — `summary`, `record_label` and `metadata` (the field
 *    redaction's columns, `activity-field-redaction.ts`, #21081), and the two
 *    writer-stamped columns `changed_fields` and `milestone_key` (ADR-0139 E6);
 *  - `sys_audit_log` — `old_value` and `new_value`, the before/after snapshots,
 *    and `file_name`, the downloaded file a field of that record holds.
 *
 * A read-time redaction narrows those values on the rows a reader is SERVED,
 * after the driver has answered. It never sees the query's predicate: a filter
 * over the stored text is evaluated at rest, unredacted. Row presence is then
 * the oracle — a matching probe returns rows and a non-matching one returns
 * none — so a value the reader is not served can be probed one guess at a
 * time. A group key over the same column is worse: it hands the stored text
 * back as the key.
 *
 * The engine closes the same class for a parent field itself (the security
 * plugin's predicate guard and aggregate-input guard, whose published answer
 * is `getQueryableFields`). It cannot close it here: these are columns of the
 * audit objects, readable to every reader of the row, and what they carry is
 * the value of a field of ANOTHER object.
 *
 * ## The rule (triage ruling on #21154, option A)
 *
 * For a non-system reader whose security answer withholds any field of the
 * parent object, a query that names a value-bearing column is refused. A
 * reader whose answer withholds nothing on that parent keeps querying the
 * column as before — a query naming no parent included, for a reader withheld
 * nothing on any object those rows can concern.
 *
 * "Withholds any field" is read from the serve seam, never derived a second
 * way: the fields this reader is served unmasked are
 * {@link resolveServedFields} — the composition the activity redaction serves
 * rows with — and the reader withholds a field when that set lacks one the
 * security service reads as the system. With no security service installed
 * the redaction serves the text whole, so a predicate over it discloses
 * nothing the rows do not, and the query passes. Where a service is installed
 * but has no answer for this reader about the object (`undefined`, or a
 * throw), the redaction serves none of it, so the query is refused.
 *
 * ## Which parent
 *
 * The parent is a property of each row, while the decision has to be made
 * before any row exists, and the set of parents it is judged against must not
 * depend on the query: the parents of the rows a query MATCHES are a function of
 * the probe, so judging those (the read gate's pre-scan, which runs the
 * caller's own filter) would refuse a matching probe and answer a non-matching
 * one with an empty list — the refusal itself would be the oracle. So:
 *
 *  - A query that names ONE parent object — an equality on `object_name` at the
 *    root of its `where`, directly or inside a root `$and` — reaches no other
 *    parent, and is judged against that object alone, with one exception:
 *  - A query that names one parent `side-copy-columns.ts` lists AND names a
 *    column holding a copy of its row ({@link SIDE_COPY_CARRIER_COLUMNS}) is
 *    judged as one that names none ({@link reachesSideCopy}). Such a copy can
 *    carry field values of other objects, so pinning the parent does not
 *    bound what the column holds. Naming any other column, or another parent,
 *    keeps the pinned rule.
 *  - A query that names none is judged against the DECLARED set: every object
 *    registered in the engine ({@link declaredParentObjects}), read from
 *    metadata, never from rows, so it answers the same whatever the query and
 *    whatever rows arrive. It is the writers' reach and a superset of it: the
 *    CRUD mirror (`audit-writers.ts`) is registered on every object but its own
 *    exclusion list, and that list has grown over time, so rows about an
 *    object it now skips can still be at rest. The query is admitted only for
 *    a reader who is withheld no field of ANY of them.
 *
 * "Fields whose value the column can carry" is every field: a create or delete
 * snapshot records the whole stored record, and rows written before the mirror
 * began masking credential fields (#6656) are still at rest. So the
 * per-object question is the pinned query's own, asked of each object.
 *
 * Measured on a stock showcase boot with its seeded admin: that admin is served
 * every field of every registered object, so its unpinned search over the
 * ledger — the Setup audit-log list's search — is admitted, at three security
 * calls per registered object per such query. On the activity stream an
 * unpinned query over a title-bearing column also asks the referenced-title
 * question below of every registered object, at one served-fields answer and
 * one object admission per distinct target object per query; that admin is
 * served every such title, so it is admitted there too. A reader withheld any
 * field anywhere is refused an unpinned query, as before.
 *
 * ## A referenced record's title
 *
 * An activity row's text can also name a record its parent REFERENCES, by
 * that record's title: a field of another object, which the served rows carry
 * only to a reader served that title (`referenceTitlesPerRead`, the field
 * redaction's answer, and its object-level admission). A query that names a
 * column which can carry such a title ({@link ParentFieldQueryGuard.titleColumns})
 * is judged against those titles too, for every object it is judged against
 * above: it is refused when the reader is not served the title of a record
 * one of that object's reference fields can name, or is refused that record's
 * object. The question is that answer itself, asked of every reference field
 * an activity text about the object can be composed from
 * ({@link titleSourceFieldsOf}), read from its definition and never from a
 * row, so the verdict does not depend on the query's values. A reference into
 * an object that is not registered serves no title to anyone, as on the
 * served rows, so a query that can reach one is refused for every non-system
 * reader — except a reference into an object only the cloud runtime provides
 * (`CLOUD_PROVIDED_OBJECT_NAMES`), which this runtime never registers and so
 * whose titles no writer here can read: on the query side alone it is judged
 * as naming no title. The served rows keep judging it closed. A reader served
 * every such title, a reference into an object
 * titled by its id, and a deployment with no security service query the
 * column as before. The ledger's snapshots name a referenced record by its
 * id, so its guard declares no such column.
 *
 * ## Which clauses
 *
 * The clause set of the engine's predicate guard (plugin-security
 * `collectQueryFields`), restated here because this package does not depend
 * on that one: `where` and `having` (a condition key, and a cross-field
 * comparand — `FieldReferenceSchema`, the spec's own declaration of one),
 * `orderBy`, `groupBy` and `aggregations` (the field and its `filter`). A
 * free-text search reaches this guard as a `where`: the engine expands it into
 * a cross-field `$or` before any middleware runs, and these columns are in the
 * objects' searched set. The projection (`fields`) is not a predicate: what it
 * selects is the redaction's to narrow.
 *
 * [#34700] A search the SERVER resolved over these columns is not refused for
 * them: each guard middleware also declares a search-field withholder in its
 * registration (`withholdSearchFields`, answered by
 * {@link withheldSearchColumns}), so the columns this rule would refuse leave
 * the server-chosen set before the expansion, as a field the security service
 * says the caller may not query does (#25672). The search then answers over
 * the columns the caller may query. A search whose `searchFields` names one
 * of them is still refused here.
 *
 * ## The refusal
 *
 * `PERMISSION_DENIED` / 403 with the engine's words for the same role — the
 * aggregate refusal for a column a grouped read groups or aggregates by, the
 * predicate refusal otherwise — followed by one sentence naming this rule's
 * remedy. It names the columns the query named and nothing about the parent:
 * which parent fields a reader is not served is not this refusal's to say.
 *
 * On `sys_activity` the guard runs AHEAD of the read gate
 * (`activity-read-visibility.ts`), so a refused query never pays that gate's
 * pre-scan. System-context reads (the audit writer, the read gate's own
 * pre-scan) and context-less programmatic calls are not judged, as for the
 * read gate and the redaction.
 */

import { operationUserMessage, type UserMessageCaller } from '@objectstack/core';
import { handlerSourceWithheldFrom } from '@objectstack/metadata-core';
import { isStoredMetadataBodyObject } from '@objectstack/spec/kernel';
import { sideCopyColumnsOf } from './side-copy-columns.js';
import { FieldReferenceSchema, referenceTargetOf, resolveDisplayField } from '@objectstack/spec/data';
import { CLOUD_PROVIDED_OBJECT_NAMES } from '@objectstack/spec/system';
import { ACTIVITY_STAMPED_COLUMNS } from './activity-changed-fields.js';
import {
  resolveServedFields,
  servedFieldsPerRead,
  type FieldRedactionLogger,
  type FieldVisibilitySource,
} from './served-fields.js';
import { milestoneTokenNames } from './activity-summary-message.js';
import {
  isPlatformMaintainedColumn,
  referenceTitlesPerRead,
  type ActivityFieldVisibilitySource,
  type ReferenceTitlesServedFor,
} from './activity-field-redaction.js';
import { parseActivityParentObject, type ActivityMiddlewareEngine } from './activity-read-visibility.js';

const SYSTEM_CTX = { isSystem: true } as const;
/** Names this guard in the served-fields answer's log lines. */
const QUERY_GUARD_SEAM = 'activity query guard';
const READ_OPS = new Set(['find', 'findOne', 'count', 'aggregate']);

/** Logical keys of the FilterCondition grammar — never field names. */
const LOGICAL_KEYS = new Set(['$and', '$or', '$not']);

/** One guarded object: its value-bearing columns and its refusal's remedy. */
export interface ParentFieldQueryGuard {
  /** The guarded object. */
  readonly object: string;
  /** Its columns that can carry a parent field value. */
  readonly columns: readonly string[];
  /** The sentence that follows the engine's words in a refusal. */
  readonly remedy: string;
  /**
   * Those of {@link columns} that can also carry the title of a record the
   * row's parent references (see "A referenced record's title").
   */
  readonly titleColumns: readonly string[];
  /**
   * Those of {@link columns} that hold a copy of the body of a stored-metadata
   * row the row was written for, or text composed from it, when the object
   * keeps one (see {@link storedBodyCopyColumnsRefused}).
   */
  readonly storedBodyCopyColumns?: readonly string[];
  /**
   * A capability whose holder reads this object's rows whole, and so is not
   * refused by {@link storedBodyCopyColumnsRefused} either.
   */
  readonly storedBodyCopyServedWholeTo?: string;
}

const remedy = (what: string, titles = '') =>
  ` ${what} carries field values of the record its row is about, so a query may filter, sort, search, group ` +
  'or aggregate by it only for a caller served every field of the objects it can reach: one parent object ' +
  'named by equality on object_name, or every object when it names none or when the named object\'s ' +
  `copies in this column can carry other objects' values.${titles}`;

/**
 * The activity stream: the columns the field redaction narrows (see its header
 * for what each one carries). `activity-predicate-guard.test.ts` pins this
 * list against the redaction's own fail-closed strip, so the two cannot name
 * different columns.
 */
export const ACTIVITY_QUERY_GUARD: ParentFieldQueryGuard = Object.freeze({
  object: 'sys_activity',
  // [ADR-0139 E6] The two writer-stamped columns too: a membership probe on
  // `changed_fields` over a served row would count changes to a withheld field.
  columns: Object.freeze(['summary', 'record_label', 'metadata', ...ACTIVITY_STAMPED_COLUMNS]),
  remedy: remedy(
    'An activity column',
    ' It can also name, by its title, a record those objects reference, so that caller must also be served ' +
      'the title of every record their reference fields can name.',
  ),
  // The columns the field redaction drops a referenced title from: the two
  // texts, and the change code inside `metadata`. The stamped columns hold
  // field names, never a title.
  titleColumns: Object.freeze(['summary', 'record_label', 'metadata']),
  // The copy of the written row, and the sentence composed from its changes.
  storedBodyCopyColumns: Object.freeze(['summary', 'metadata']),
});

/** The compliance ledger: the before/after snapshots the CRUD mirror writes. */
export const AUDIT_LOG_QUERY_GUARD: ParentFieldQueryGuard = Object.freeze({
  object: 'sys_audit_log',
  // `file_name` on a `download` row names a file a field of the parent holds.
  columns: Object.freeze(['old_value', 'new_value', 'file_name']),
  remedy: remedy('A ledger column that carries a value of the record'),
  // A snapshot holds a reference field's stored id, never the referenced title.
  titleColumns: Object.freeze([]),
  // The row before and after the write. The ledger's own `metadata` column
  // holds what else its writers note about a write (who performed it, which
  // event), no value of the row, and the ledger's default view filters by it.
  storedBodyCopyColumns: Object.freeze(['old_value', 'new_value']),
  // `LEDGER_AUDIT_CAPABILITY` (`audit-log-read-visibility.ts`, which imports
  // this module's users): spelled here, pinned equal in
  // `stored-item-row-query-guard.test.ts`.
  storedBodyCopyServedWholeTo: 'view_all_audit_log',
});

/**
 * [#32442] Per guarded object: the columns that hold a COPY of a parent row,
 * the place a listed side-copy column (`side-copy-columns.ts`) sits in a row
 * written before the writer omitted it.
 */
export const SIDE_COPY_CARRIER_COLUMNS: ReadonlyMap<string, readonly string[]> = new Map<string, readonly string[]>([
  ['sys_activity', Object.freeze(['metadata'])],
  ['sys_audit_log', Object.freeze(['old_value', 'new_value'])],
]);

/**
 * [#32442] Whether a query pinned to `parent` names a carrier column of a
 * parent `side-copy-columns.ts` lists. A copy of such a parent's row may hold
 * field values of ANY object (the approvals request's subject snapshot), so
 * the objects the query can reach are every registered object, and the guard
 * asks the unpinned query's question ({@link readerWithholdsAnyDeclaredParentField}),
 * not the pinned parent's. A query naming no parent already asks it.
 */
export function reachesSideCopy(
  guarded: string,
  parent: string | null,
  named: NamedValueBearingColumns,
): boolean {
  if (parent === null || sideCopyColumnsOf(parent).length === 0) return false;
  const carriers = SIDE_COPY_CARRIER_COLUMNS.get(guarded) ?? [];
  return [...named.aggregate, ...named.predicate].some((c) => carriers.includes(c));
}

/** The value-bearing columns a query names, by the role it names them in. */
export interface NamedValueBearingColumns {
  /** Grouped by, or aggregated over (an aggregation's own field). */
  aggregate: string[];
  /** Filtered, searched or sorted by, or named by an aggregation's filter. */
  predicate: string[];
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const head = (path: string): string => path.split('.')[0];

function collectComparand(operand: unknown, out: Set<string>): void {
  if (!operand || typeof operand !== 'object') return;
  if (Array.isArray(operand)) {
    for (const member of operand) collectComparand(member, out);
    return;
  }
  const reference = FieldReferenceSchema.safeParse(operand);
  if (reference.success) out.add(head(reference.data.$field));
  for (const member of Object.values(operand as Record<string, unknown>)) collectComparand(member, out);
}

function collectCondition(condition: unknown, out: Set<string>): void {
  if (!isRecord(condition)) return;
  for (const [key, value] of Object.entries(condition)) {
    if (LOGICAL_KEYS.has(key)) {
      if (Array.isArray(value)) for (const sub of value) collectCondition(sub, out);
      else collectCondition(value, out);
      continue;
    }
    out.add(head(key));
    collectComparand(value, out);
  }
}

/** Every one of `columns` that `ast` names in a row-shaping clause, by role. */
export function namedValueBearingColumns(
  ast: Record<string, unknown>,
  columns: readonly string[],
): NamedValueBearingColumns {
  const aggregate = new Set<string>();
  const predicate = new Set<string>();
  collectCondition(ast.where, predicate);
  collectCondition(ast.having, predicate);
  if (Array.isArray(ast.orderBy)) {
    for (const sort of ast.orderBy) {
      const field = (sort as { field?: unknown } | null)?.field;
      if (typeof field === 'string') predicate.add(head(field));
    }
  }
  if (Array.isArray(ast.groupBy)) {
    for (const group of ast.groupBy) {
      const field = typeof group === 'string' ? group : (group as { field?: unknown } | null)?.field;
      if (typeof field === 'string') aggregate.add(head(field));
    }
  }
  if (Array.isArray(ast.aggregations)) {
    for (const agg of ast.aggregations) {
      const field = (agg as { field?: unknown } | null)?.field;
      if (typeof field === 'string' && field !== '*') aggregate.add(head(field));
      collectCondition((agg as { filter?: unknown } | null)?.filter, predicate);
    }
  }
  return {
    aggregate: columns.filter((c) => aggregate.has(c)),
    predicate: columns.filter((c) => predicate.has(c)),
  };
}

/**
 * The ONE parent object `where` pins on `guarded`, or `null` when it pins none.
 *
 * A pin is an equality on `object_name` — a plain value or `{ $eq }` — at the
 * root of the condition or inside a root `$and` (at any depth of `$and`), the
 * only positions where it constrains every row the query can match. Two pins
 * naming different objects pin none (the query can match no row, and nothing
 * here needs to say so); a constraint of any other shape on the column is not
 * a pin and does not cancel one. The object must be one the activity read gate
 * can authorize ({@link parseActivityParentObject}: a machine name, not the
 * activity stream) and not the guarded object itself.
 */
export function pinnedParentObject(where: unknown, guarded: string): string | null {
  const pins = new Set<unknown>();
  const walk = (condition: unknown) => {
    if (!isRecord(condition)) return;
    for (const [key, value] of Object.entries(condition)) {
      if (key === '$and' && Array.isArray(value)) {
        for (const sub of value) walk(sub);
      } else if (key === 'object_name') {
        if (typeof value === 'string') pins.add(value);
        else if (isRecord(value) && Object.keys(value).length === 1 && typeof value.$eq === 'string') pins.add(value.$eq);
      }
    }
  };
  walk(where);
  if (pins.size !== 1) return null;
  const parent = parseActivityParentObject({ object_name: [...pins][0] });
  return parent === guarded ? null : parent;
}

// ── Handler source is served to authors ───────────────────────────────────────

/** An object name a pin can be judged by: a machine name, as stored. */
const JUDGED_OBJECT_NAME = /^[a-z][a-z0-9_]*$/;

/**
 * Can a query whose condition is `where` match a row written for a
 * stored-metadata row (`sys_metadata`, `sys_metadata_history`)?
 *
 * It cannot only when the condition pins `object_name` to other objects: an
 * equality (a plain value or `{ $eq }`) or an `{ $in }` list, at the root or
 * inside a root `$and` at any depth, every name a machine name outside the
 * family. One such conjunct is enough, since every matched row satisfies it.
 * Everything else can: no pin, a pin on one of the family, and a constraint
 * that cannot be judged here (`$ne`, `$nin`, a name in another letter case,
 * anything inside an `$or` or a `$not`).
 */
export function reachesStoredMetadataRow(where: unknown): boolean {
  const pinsOthers = (value: unknown): boolean => {
    let names: unknown[] | null = null;
    if (typeof value === 'string') names = [value];
    else if (isRecord(value) && Object.keys(value).length === 1) {
      if (typeof value.$eq === 'string') names = [value.$eq];
      else if (Array.isArray(value.$in) && value.$in.length > 0) names = value.$in;
    }
    return (
      names !== null &&
      names.every((name) => typeof name === 'string' && JUDGED_OBJECT_NAME.test(name) && !isStoredMetadataBodyObject(name))
    );
  };
  const excluded = (condition: unknown): boolean => {
    if (!isRecord(condition)) return false;
    return Object.entries(condition).some(([key, value]) =>
      key === '$and' && Array.isArray(value) ? value.some(excluded) : key === 'object_name' && pinsOthers(value),
    );
  };
  return !excluded(where);
}

/**
 * Handler source is served to authors (`handlerSourceWithheldFrom`,
 * `@objectstack/metadata-core`), and a row of `guard.object` written for a
 * stored-metadata row holds a copy of that row's body. The read serves the
 * copy without the source; a query that filters, sorts, searches, groups or
 * aggregates by the column that holds it would answer from the stored text.
 * So for a caller who is no author, such a query is refused whenever it can
 * match one of those rows ({@link reachesStoredMetadataRow}); pinned to other
 * objects it is judged as before, for everyone. A holder of the guard's own
 * capability (`storedBodyCopyServedWholeTo`: the ledger's audit capability)
 * reads those rows whole and is not refused.
 *
 * The columns of `named` the rule refuses, by role, or `null` when it refuses
 * none. It asks no security service, so it holds where none is registered.
 */
export function storedBodyCopyColumnsRefused(
  guard: ParentFieldQueryGuard,
  where: unknown,
  named: NamedValueBearingColumns,
  context: unknown,
): NamedValueBearingColumns | null {
  const held = guard.storedBodyCopyColumns;
  if (!held || held.length === 0) return null;
  const refused: NamedValueBearingColumns = {
    aggregate: named.aggregate.filter((c) => held.includes(c)),
    predicate: named.predicate.filter((c) => held.includes(c)),
  };
  if (refused.aggregate.length === 0 && refused.predicate.length === 0) return null;
  if (!handlerSourceWithheldFrom(context)) return null;
  const whole = guard.storedBodyCopyServedWholeTo;
  const holds = (context as { systemPermissions?: unknown } | null | undefined)?.systemPermissions;
  if (whole !== undefined && Array.isArray(holds) && holds.includes(whole)) return null;
  return reachesStoredMetadataRow(where) ? refused : null;
}

const storedBodyCopyRemedy = (guard: ParentFieldQueryGuard): string =>
  ' A row written for a stored metadata item holds a copy of its document, and the source of a handler in it is ' +
  'served to a caller who may author metadata (manage_metadata or studio.access)' +
  (guard.storedBodyCopyServedWholeTo ? ` or who holds ${guard.storedBodyCopyServedWholeTo}` : '') +
  '. Name the other objects the ' +
  'query is about by equality on object_name, or leave these columns out of the filter, sort, search, grouping ' +
  'and aggregation.';

/**
 * Does the security answer for `context` withhold any field of `object`?
 *
 * The served set is the redaction's ({@link resolveServedFields}): `unnarrowed`
 * (no security service installed) is the serve seam's "narrow nothing", and
 * answers `false`; `withheld` (an installed service has no answer for this
 * reader) serves no value, and answers `true`. The full
 * set is the security service's read projection as the system. When that
 * cannot be had, the answer is `true` — fail closed, as the redaction treats a
 * text of unknown provenance.
 */
export async function readerWithholdsParentField(
  security: FieldVisibilitySource,
  object: string,
  context: unknown,
  logger?: FieldRedactionLogger,
): Promise<boolean> {
  const served = await resolveServedFields(security, object, context, logger);
  if (served.kind === 'unnarrowed') return false;
  if (served.kind === 'withheld') return true;
  let all: string[] | undefined;
  try {
    all = await security.getReadableFields(object, SYSTEM_CTX as never);
  } catch {
    all = undefined;
  }
  if (!Array.isArray(all)) return true;
  const servedSet = new Set(served.fields.map(String));
  return all.some((field) => !servedSet.has(String(field)));
}

/**
 * [#34700] The search-field withholder a guard middleware declares in its
 * registration options (objectql's `EngineMiddlewareOptions.withholdSearchFields`).
 * An engine that does not read the option keeps the guard alone, and a
 * server-chosen search over a guarded column is refused as before.
 */
export type GuardSearchFieldWithholder = (request: {
  object: string;
  where: unknown;
  context: unknown;
  searchFields: readonly string[];
}) => Promise<readonly string[] | undefined>;

/** The engine slice the declared set is read from: its object registry. */
export interface ParentObjectRegistryEngine extends Omit<ActivityMiddlewareEngine, 'registerMiddleware'> {
  registry?: { getAllObjects?(): ReadonlyArray<{ name?: unknown }> };
  /** An object's registered definition: the reference fields a title is judged by. */
  getSchema?(object: string): unknown;
  registerMiddleware?(
    fn: Parameters<NonNullable<ActivityMiddlewareEngine['registerMiddleware']>>[0],
    options?: { object?: string; withholdSearchFields?: GuardSearchFieldWithholder },
  ): void;
}

/**
 * The DECLARED parent set: every object registered in the engine, read from
 * metadata — never from rows — or `null` when the engine cannot say, which
 * the caller treats as a refusal (fail closed).
 */
export function declaredParentObjects(engine: ParentObjectRegistryEngine): string[] | null {
  let all: ReadonlyArray<{ name?: unknown }> | undefined;
  try {
    all = engine.registry?.getAllObjects?.();
  } catch {
    all = undefined;
  }
  if (!Array.isArray(all)) return null;
  const names = [...new Set(all.map((o) => String(o?.name ?? '').trim()).filter(Boolean))];
  return names.length > 0 ? names : null;
}

/**
 * Is `context` withheld a field of ANY object of the declared set? `true` too
 * when the engine cannot say which objects are registered. One per-object
 * question, the pinned query's own ({@link readerWithholdsParentField}) and,
 * when given, `alsoWithholds` (the referenced-title question,
 * {@link readerWithheldReferencedTitle}), asked in turn and stopped at the
 * first object that withholds.
 */
export async function readerWithholdsAnyDeclaredParentField(
  engine: ParentObjectRegistryEngine,
  security: FieldVisibilitySource,
  context: unknown,
  logger?: FieldRedactionLogger,
  alsoWithholds?: (object: string) => Promise<boolean>,
): Promise<boolean> {
  const declared = declaredParentObjects(engine);
  if (declared === null) return true;
  for (const object of declared) {
    if (await readerWithholdsParentField(security, object, context, logger)) return true;
    if (alsoWithholds && (await alsoWithholds(object))) return true;
  }
  return false;
}

/**
 * The fields of the object `def` declares that an activity text about its
 * records can be composed from, and so can name a referenced record by its
 * title: every field but the columns the platform maintains itself
 * ({@link isPlatformMaintainedColumn}, which an activity row never carries as
 * a change), plus the object's title field (ADR-0079 `resolveDisplayField`,
 * the record label's source) and every `{token}` of its current
 * `activityMilestones` summaries, whatever their kind. A milestone row written
 * under an earlier declaration is withheld as a row from a narrowed reader
 * (`keptRowsOfParent`), so the current declaration is the one asked. A title
 * field that cannot be resolved adds every field (fail closed).
 */
export function titleSourceFieldsOf(def: unknown): string[] {
  const fields = isRecord(def) ? def.fields : undefined;
  if (!isRecord(fields)) return [];
  const out = new Set<string>();
  for (const [key, field] of Object.entries(fields)) {
    if (!isPlatformMaintainedColumn(key, field)) out.add(key);
  }
  let title: string | undefined;
  try {
    title = resolveDisplayField(def as Parameters<typeof resolveDisplayField>[0]);
  } catch {
    return Object.keys(fields);
  }
  if (title && title in fields) out.add(title);
  const milestones = (def as { activityMilestones?: unknown }).activityMilestones;
  if (Array.isArray(milestones)) {
    for (const milestone of milestones) {
      if (!isRecord(milestone) || typeof milestone.summary !== 'string') continue;
      for (const token of milestoneTokenNames(milestone.summary)) if (token in fields) out.add(token);
    }
  }
  return [...out];
}

/**
 * Is the reader `titles` answers for withheld the title of a record one of
 * `object`'s reference fields can name in its activity text
 * ({@link titleSourceFieldsOf}), or refused that record's object? The
 * question is the field redaction's own ({@link referenceTitlesPerRead}),
 * which answers `true` for a field that is not a reference; a reference into
 * an unregistered cloud-only object is not asked
 * ({@link namesUnregisteredCloudObject}). An object whose
 * definition cannot be read declares no reference here, as it declares none
 * to the redaction: its rows' titles are served as the redaction serves them.
 */
export async function readerWithheldReferencedTitle(
  engine: ParentObjectRegistryEngine,
  titles: ReferenceTitlesServedFor,
  object: string,
): Promise<boolean> {
  let def: unknown;
  try {
    def = engine.getSchema?.(object);
  } catch {
    def = undefined;
  }
  const fields = isRecord(def) && isRecord(def.fields) ? def.fields : {};
  const sources = titleSourceFieldsOf(def).filter((field) => !namesUnregisteredCloudObject(engine, fields[field]));
  if (sources.length === 0) return false;
  return !(await titles(object, sources));
}

/**
 * Whether a field declaration references an object only the cloud runtime
 * provides that this engine does not register: no writer here can read such a
 * target's title, so the query side judges the reference as naming none. A
 * declaration whose target cannot be read is not one (it stays judged, closed).
 */
function namesUnregisteredCloudObject(engine: ParentObjectRegistryEngine, def: unknown): boolean {
  let target: string | undefined;
  try {
    target = referenceTargetOf(def);
  } catch {
    return false;
  }
  if (!target || !CLOUD_PROVIDED_OBJECT_NAMES.includes(target)) return false;
  try {
    return !engine.getSchema?.(target);
  } catch {
    return false;
  }
}

/** The refusal's shape — the engine's `PermissionDeniedError` envelope. */
export type ParentFieldQueryRefusal = Error & {
  code: 'PERMISSION_DENIED';
  status: 403;
  statusCode: 403;
  object: string;
  fields: string[];
  details: { object: string; fields: string[]; reason: string };
  userMessage?: string;
};

/**
 * The refusal for a query on `guard.object` naming `named`, in the engine's
 * words for the same role: a grouped read that groups or aggregates by a
 * value-bearing column meets the aggregate refusal first, as the engine orders
 * its two guards.
 */
export function parentFieldQueryRefusal(
  guard: ParentFieldQueryGuard,
  operation: string,
  named: NamedValueBearingColumns,
  caller?: UserMessageCaller | null,
  remedy: string = guard.remedy,
): ParentFieldQueryRefusal {
  const aggregateRole = operation === 'aggregate' && named.aggregate.length > 0;
  const fields = aggregateRole ? named.aggregate : [...new Set([...named.predicate, ...named.aggregate])];
  const message = aggregateRole
    ? `[Security] Field read denied: not permitted to aggregate [${fields.join(', ')}] on '${guard.object}'.${remedy}`
    : `[Security] Access denied: query on '${guard.object}' references field(s) not readable by the caller: ` +
      `${fields.join(', ')}. Filtering, sorting, grouping, or aggregating by a hidden field ` +
      `would leak its values (filter oracle) — remove these predicates or grant field read access.${remedy}`;
  const err = new Error(message) as ParentFieldQueryRefusal;
  err.name = 'PermissionDeniedError';
  err.code = 'PERMISSION_DENIED';
  err.status = 403;
  err.statusCode = 403;
  err.object = guard.object;
  err.fields = [...fields];
  err.details = { object: guard.object, fields: [...fields], reason: 'field_predicate_denied' };
  // [#34699] The user's half of the predicate refusal, naming no field;
  // [#42105] the aggregate refusal's, as the engine's aggregate gate answers it.
  err.userMessage = operationUserMessage(aggregateRole ? 'aggregate_field_not_readable' : 'query_field_not_readable', caller);
  return err;
}

/**
 * The guard's verdict on a query over `guard.object` whose `where` is `where`
 * and which names `named`: `true` refuses. One question for the middleware
 * and the search-field withholder, so the two cannot disagree on a query.
 * Fails closed: a security answer that cannot be had refuses.
 */
async function guardRefuses(
  engine: ParentObjectRegistryEngine,
  guard: ParentFieldQueryGuard,
  security: ActivityFieldVisibilitySource,
  where: unknown,
  named: NamedValueBearingColumns,
  context: unknown,
  logger: FieldRedactionLogger,
): Promise<boolean> {
  const parent = pinnedParentObject(where, guard.object);
  const askEveryObject = parent === null || reachesSideCopy(guard.object, parent, named);
  // A column that can carry a referenced title is judged against those titles
  // too, by the redaction's own answer, one per target object per query.
  const titled = [...named.aggregate, ...named.predicate].some((c) => guard.titleColumns.includes(c));
  const titles = titled
    ? referenceTitlesPerRead(
        (object) => engine.getSchema?.(object),
        security,
        context,
        servedFieldsPerRead(security, context, logger, QUERY_GUARD_SEAM),
        logger,
      )
    : null;
  const titleWithheld = titles ? (object: string) => readerWithheldReferencedTitle(engine, titles, object) : undefined;
  try {
    if (!askEveryObject && parent !== null) {
      if (await readerWithholdsParentField(security, parent, context, logger)) return true;
      return titleWithheld ? await titleWithheld(parent) : false;
    }
    return await readerWithholdsAnyDeclaredParentField(engine, security, context, logger, titleWithheld);
  } catch (err) {
    logger.warn(
      `[audit] ${guard.object} query guard: could not tell whether the caller is served every field of ` +
        `${askEveryObject ? 'every registered object' : `'${parent}'`} — refusing the query (fail closed): ` +
        `${(err as Error)?.message ?? err}`,
    );
    return true;
  }
}

/**
 * [#34700] Which of a search's server-resolved fields the guard would refuse
 * this caller, so the engine leaves them out of the set
 * (`EngineMiddlewareOptions.withholdSearchFields`) instead of the guard refusing the
 * whole search — the auditor's audit-log search answered 403 for the
 * `old_value` / `new_value` snapshot columns the server had put in it. A
 * column the caller names in `searchFields` is never withheld, so the guard
 * still refuses it: the oracle stays closed.
 *
 * Asked with the guard's own question ({@link guardRefuses}), the search
 * naming every guarded column in the set. When that is refused and the query
 * pins a parent `side-copy-columns.ts` lists, the carrier columns alone are
 * what widen it to every object (`reachesSideCopy`), so the rest is asked
 * again without them and kept when the pinned parent admits it.
 *
 * Costs the guard's question once more per search that resolves a guarded
 * column for a caller the guard admits: the middleware still asks it of the
 * expanded query.
 */
export async function withheldSearchColumns(
  engine: ParentObjectRegistryEngine,
  guard: ParentFieldQueryGuard,
  security: FieldVisibilitySource | undefined,
  request: { where: unknown; context: unknown; searchFields: readonly string[] },
  logger: FieldRedactionLogger,
): Promise<string[] | undefined> {
  const context = request.context as { isSystem?: boolean } | undefined;
  if (!context || context.isSystem) return undefined;
  const resolved = guard.columns.filter((c) => request.searchFields.includes(c));
  if (resolved.length === 0) return undefined;
  // The copy columns first, by their own rule; the rest by the field answer.
  const copies =
    storedBodyCopyColumnsRefused(guard, request.where, { aggregate: [], predicate: resolved }, request.context)?.predicate ?? [];
  const inSet = resolved.filter((c) => !copies.includes(c));
  const byFields =
    security && inSet.length > 0 ? await fieldWithheldSearchColumns(engine, guard, security, request, inSet, logger) : [];
  const withheld = resolved.filter((c) => copies.includes(c) || byFields.includes(c));
  return withheld.length > 0 ? withheld : undefined;
}

/** The part of {@link withheldSearchColumns} the security answer decides, over `inSet`. */
async function fieldWithheldSearchColumns(
  engine: ParentObjectRegistryEngine,
  guard: ParentFieldQueryGuard,
  security: FieldVisibilitySource,
  request: { where: unknown; context: unknown },
  inSet: string[],
  logger: FieldRedactionLogger,
): Promise<string[]> {
  const asPredicate = (columns: string[]): NamedValueBearingColumns => ({ aggregate: [], predicate: columns });
  if (!(await guardRefuses(engine, guard, security, request.where, asPredicate(inSet), request.context, logger))) {
    return [];
  }
  const parent = pinnedParentObject(request.where, guard.object);
  if (parent !== null && reachesSideCopy(guard.object, parent, asPredicate(inSet))) {
    const carriers = SIDE_COPY_CARRIER_COLUMNS.get(guard.object) ?? [];
    const rest = inSet.filter((c) => !carriers.includes(c));
    if (
      rest.length > 0 &&
      !(await guardRefuses(engine, guard, security, request.where, asPredicate(rest), request.context, logger))
    ) {
      return inSet.filter((c) => carriers.includes(c));
    }
  }
  return inSet;
}

/** Register the query guard for one object. */
function installParentFieldQueryGuard(
  engine: ParentObjectRegistryEngine,
  guard: ParentFieldQueryGuard,
  getSecurity: () => FieldVisibilitySource | undefined,
  logger: FieldRedactionLogger,
): void {
  engine.registerMiddleware!(
    async (ctx, next) => {
      if (!READ_OPS.has(ctx.operation) || !ctx.ast || !ctx.context || ctx.context.isSystem) {
        return next();
      }
      const named = namedValueBearingColumns(ctx.ast, guard.columns);
      if (named.aggregate.length === 0 && named.predicate.length === 0) return next();
      const copies = storedBodyCopyColumnsRefused(guard, ctx.ast.where, named, ctx.context);
      if (copies) throw parentFieldQueryRefusal(guard, ctx.operation, copies, ctx.context, storedBodyCopyRemedy(guard));
      // No security service: the redaction serves every value whole, so a
      // predicate over it discloses nothing the rows do not.
      const security = getSecurity();
      if (!security) return next();
      if (await guardRefuses(engine, guard, security, ctx.ast.where, named, ctx.context, logger)) {
        throw parentFieldQueryRefusal(guard, ctx.operation, named, ctx.context);
      }
      return next();
    },
    {
      object: guard.object,
      // [#34700] …and tell the search expansion which columns it would refuse.
      withholdSearchFields: (request) => withheldSearchColumns(engine, guard, getSecurity(), request, logger),
    },
  );
}

/**
 * Install the query guard on the activity stream and on the compliance ledger.
 * `getSecurity` is resolved on every read, as for the redaction: the security
 * plugin may register after this one. Inert on an engine without the middleware
 * seam; `AuditPlugin` says so.
 */
export function installParentFieldQueryGuards(
  engine: ParentObjectRegistryEngine,
  getSecurity: () => FieldVisibilitySource | undefined,
  logger: FieldRedactionLogger,
): void {
  if (typeof engine.registerMiddleware !== 'function') return;
  for (const guard of [ACTIVITY_QUERY_GUARD, AUDIT_LOG_QUERY_GUARD]) {
    installParentFieldQueryGuard(engine, guard, getSecurity, logger);
  }
}
