// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D1–D4, #32062] What is wrong with a mapping that names a source,
 * said once for the build and for the metadata door.
 *
 * A mapping with a `connectorSource` or a `datasourceSource` is pulled by a
 * `job`. {@link sourcedMappingFindings} holds every rule such a mapping is
 * refused by, with its sentence, and two callers ask it:
 *
 * - `defineStack` (`../stack.zod.ts`), so `os validate` and `os build`;
 * - the metadata door, through `validateSourcedMapping` in `@objectstack/lint`
 *   (save, publish, package publish, rollback and move-in run that registry).
 *
 * ⛔ The rules that need no object are NOT all in {@link MappingSchema}'s
 * refinement, where they would read shorter. That parse also LOADS a built
 * artifact: a mapping it refuses stops the boot of every package of the
 * artifact and refuses the install (measured on #32062). A new rule belongs
 * here, so a deployment that boots today keeps booting and the author meets
 * the rule at the next build or save.
 *
 * Tolerant of an unparsed body: the door reads a stored one.
 */

import { NUMERIC_VALUE_TYPES } from './field-value.zod';
import { platformProvisionsStorage } from './injected-system-column-provenance';
import { resolveInjectedSystemColumns, SYNC_PROVENANCE_PREFIX, type SyncProvenanceColumn } from './injected-system-columns';
import { sourcedMappingShapeRefusals } from './mapping.zod';

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * How a caller answers a finding.
 *
 * - `refused`: no pull of the mapping could be honoured. Both callers refuse.
 * - `inexact`: a key or an integer watermark whose declaration does not say
 *   that every value reads back exactly. The build refuses; the door answers a
 *   notice and saves, since the run judges each value, and copies such a
 *   source correctly while its values are exact.
 * - `unresolved`: an object the caller cannot see. The build, which holds
 *   every object of the stack, refuses; the door answers a notice, since the
 *   object may be published later or sit in a package it does not see.
 * - `notice`: every run is refused, and only the door says so. The build
 *   accepts it.
 * - `unmarked`: every run writes its rows and marks no deletion, though the
 *   delete policy asks for it. Only the door says so.
 */
export type SourcedMappingFindingKind = 'refused' | 'inexact' | 'unresolved' | 'notice' | 'unmarked';

/** One finding of {@link sourcedMappingFindings}. */
export interface SourcedMappingFinding {
  kind: SourcedMappingFindingKind;
  /** Where in the mapping, e.g. `['datasourceSource', 'object']`. */
  path: string[];
  message: string;
}

/**
 * [ADR-0153 D2 invariant 7] The largest number of decimal digits an integer
 * column may declare and still read back as an exact JavaScript number: every
 * 15-digit integer is inside ±2^53. A 16-digit one may not be, and no dialect
 * client is verified (by the P2 engine card) to read wider ones as a `bigint`
 * or a string, so a wider or undeclared precision is refused at build.
 */
const SYNC_EXACT_INTEGER_PRECISION = 15;

/**
 * The field types whose value a pull reads as a string (ADR-0153 D2 invariant
 * 7: "the key is a string or an integer"). A key of any other type — a
 * fraction, a date, a JSON value — is not one a key cursor compares exactly.
 */
const SYNC_STRING_KEY_TYPES: ReadonlySet<string> = new Set([
  'text', 'textarea', 'email', 'url', 'phone', 'select', 'radio', 'autonumber', 'lookup', 'master_detail', 'user',
]);

/**
 * A field's declared exactness as a pull key or an integer watermark: an
 * integer `number` (`scale: 0`) that declares a `precision` of at most
 * {@link SYNC_EXACT_INTEGER_PRECISION} digits. Answers why it is not, or
 * `undefined` when it is.
 */
function inexactIntegerReason(field: Record<string, unknown>): string | undefined {
  const precision = field.precision;
  if (typeof precision !== 'number') {
    return `declares no precision, so a value past 2^53 could read back rounded — declare precision: ` +
      `${SYNC_EXACT_INTEGER_PRECISION} or fewer digits`;
  }
  if (precision > SYNC_EXACT_INTEGER_PRECISION) {
    return `declares precision ${precision}, past the ${SYNC_EXACT_INTEGER_PRECISION} digits every value of ` +
      `which reads back as an exact JavaScript integer — declare precision: ${SYNC_EXACT_INTEGER_PRECISION} ` +
      `or fewer, or key the source on a string column`;
  }
  return undefined;
}

/**
 * [ADR-0153 D4, #32062] Why a pull may not write `target`, when it is an object
 * of another system's database (one with an `external` binding); `undefined`
 * when the platform owns its table.
 *
 * A pull copies rows INTO the platform. Into an external table it would write
 * another system's data on a schedule, in a table the platform adds no
 * provenance column to (`_sync_source`, `_sync_source_package` and the rest),
 * so no copy could be told from the owner's own row. The build, the metadata
 * door and the pull itself say it with this sentence.
 */
export function externalPullTargetRefusal(targetObject: string, target: Readonly<Rec>): string | undefined {
  if (platformProvisionsStorage(target)) return undefined;
  return `targetObject '${targetObject}' is an external object (it declares an external binding), so a pull would ` +
    `write its copy into another system's database, where the platform adds no provenance column. Pull into an ` +
    `object the platform stores: one managedBy: 'synced' with no external binding.`;
}

/** The two keys that move an incremental read's start below the committed position. */
const STRETCH_KEYS = ['rereadSeconds', 'rereadAmount'] as const;

/** What a read position is a value of: the field that holds it, as a sentence names it, and that field's type. */
export interface ReadPositionField {
  /** E.g. `source field 'updated_at'`. */
  field: string;
  type: string;
}

/**
 * [ADR-0153 D2, amendment 2026-12-24] Why the re-read stretch of one source
 * block (`watermark.rereadSeconds` / `rereadAmount`) cannot be honoured, and
 * which key it is about; `undefined` for a block that states none, or one a
 * pull can honour. The build, the metadata door and both pulls say it with this
 * sentence.
 *
 * Seconds move a `datetime` or a `date`, an amount moves a number
 * (`NUMERIC_VALUE_TYPES`), and a position of ANY other type is kept as text,
 * which has nothing to subtract from. A pull that left a stretch out would look
 * healthy and miss the rows it was set for, so a mistake is refused, never
 * ignored.
 *
 * @param position What the position is a value of: `watermark.field` of the
 *   source object for a datasource source, the target field it is copied onto
 *   for a connector one. Absent when the caller cannot see it: the rules that
 *   need the type are then not asked.
 */
export function rereadStretchRefusal(
  source: 'connectorSource' | 'datasourceSource',
  block: unknown,
  position?: ReadPositionField,
): { path: string[]; message: string } | undefined {
  const watermark = isRecord(block) && isRecord(block.watermark) ? block.watermark : undefined;
  if (watermark === undefined) return undefined;
  const stated = STRETCH_KEYS.filter((key) => watermark[key] !== undefined);
  const key = stated[0];
  if (key === undefined) return undefined;
  const at = `${source}.watermark`;
  const refusal = (message: string) => ({ path: [source, 'watermark', key], message });
  if (stated.length > 1) {
    return refusal(`${at} states both rereadSeconds and rereadAmount, and a read position is one kind of value. Keep ` +
      `rereadSeconds for a date or date-time position, or rereadAmount for a number.`);
  }
  if (source === 'datasourceSource' && isRecord(block) && block.full === true) {
    return refusal(`${at}.${key} moves nothing beside full: true, because every run of a full pull reads from ` +
      `watermark.start. Remove ${key} while the mapping declares full: true, and put it back when you take full: true out.`);
  }
  const value = watermark[key];
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    return refusal(`${at}.${key} is ${JSON.stringify(value) ?? String(value)}, and it is a positive whole number: ` +
      `${key === 'rereadSeconds' ? 'how many seconds' : "how much, in the watermark field's own units,"} each pull starts ` +
      `below the committed position. Remove the key to start at that position.`);
  }
  if (position === undefined) return undefined;
  const takes = position.type === 'datetime' || position.type === 'date' ? 'rereadSeconds'
    : NUMERIC_VALUE_TYPES.has(position.type) ? 'rereadAmount' : undefined;
  if (takes === key) return undefined;
  const kept = `the read position is a value of ${position.field}, of type '${position.type}'`;
  if (takes === undefined) {
    return refusal(`${at}.${key} has nothing to subtract from: ${kept}, which a pull keeps as text. Copy watermark.field ` +
      `onto a datetime, date or number field of the target, or remove ${key}.`);
  }
  return refusal(takes === 'rereadSeconds'
    ? `${at}.rereadAmount is for a number, and ${kept}. Write rereadSeconds: how many seconds each pull starts below it.`
    : `${at}.rereadSeconds is for a date or a date-time, and ${kept}. Write rereadAmount, in that field's own units.`);
}

/**
 * The `_sync_` columns a pull fills on every row before the row is matched, so
 * an `upsertKey` that names one is not blank for want of a `fieldMapping`
 * entry. `_sync_run_id` is filled where a ledger keeps the run. The other two
 * never fill a key: `_sync_external_id` is spelled FROM the key, and
 * `_sync_deleted_at` is left to the delete marking.
 *
 * Such a key has a cost: `_sync_external_id` is spelled before the columns are
 * filled, so the rows carry none and no deletion is marked. Under a delete
 * mark that is the `unmarked` finding.
 */
const SYNC_COLUMNS_FILLED_BEFORE_MATCH: ReadonlySet<string> = new Set<SyncProvenanceColumn>([
  '_sync_source', '_sync_source_package', '_sync_pulled_at', '_sync_run_id',
]);

/** The members of a `fieldMapping` list that are entries at all. */
const entriesOf = (mapping: Readonly<Rec>): Rec[] =>
  (Array.isArray(mapping.fieldMapping) ? (mapping.fieldMapping as unknown[]) : []).filter(isRecord);

const listOf = (v: unknown): string[] =>
  (Array.isArray(v) ? (v as unknown[]) : [v]).filter((m): m is string => typeof m === 'string' && m !== '');

/** The one name of `source` / `target`, a string or a list of one. */
const soleName = (v: unknown): string | undefined => {
  const name: unknown = Array.isArray(v) && v.length === 1 ? v[0] : v;
  return typeof name === 'string' ? name : undefined;
};

/** The targets `field` of a pulled row is copied onto unchanged (transform `none`). */
const copiesOf = (entries: readonly Rec[], field: string): string[] =>
  entries
    .filter((entry) => (entry.transform === undefined || entry.transform === 'none') && soleName(entry.source) === field)
    .map((entry) => soleName(entry.target))
    .filter((name): name is string => name !== undefined);

/** An object's declared field, from the map form or the list form. */
function fieldOf(object: Readonly<Rec>, name: string): Rec | undefined {
  const { fields } = object;
  const field: unknown = Array.isArray(fields)
    ? (fields as unknown[]).find((f) => isRecord(f) && f.name === name)
    : isRecord(fields) ? fields[name] : undefined;
  return isRecord(field) ? field : undefined;
}

/** The declared type of an object's field, where the caller sees both. */
function typeNamed(object: Readonly<Rec> | undefined, name: string): string | undefined {
  const type = object === undefined ? undefined : fieldOf(object, name)?.type;
  return typeof type === 'string' ? type : undefined;
}

/**
 * Every finding on a mapping that names a source; empty for one that names
 * none (a plain import mapping).
 *
 *  - **The parse's own rules** ({@link sourcedMappingShapeRefusals}): one
 *    source, `upsert` with a key, a delete policy the source can honour.
 *  - **One query parameter for two values**: `connectorSource.watermark.param`
 *    and `connectorSource.paging.param` are the same name, so each page would
 *    be asked for in place of the starting point.
 *  - **An `upsertKey` neither a `fieldMapping` entry nor the pull itself
 *    writes** ({@link SYNC_COLUMNS_FILLED_BEFORE_MATCH}): the key of every row
 *    is blank, and every row is refused (#31810).
 *  - **A re-read stretch no pull could honour** ({@link rereadStretchRefusal}):
 *    `rereadSeconds` and `rereadAmount` together, either beside `full: true`,
 *    or one the type of the read position does not take.
 *  - **A source that is the target**: each run would copy the table into itself.
 *  - **A `javascript` transform**, which no pull executes.
 *  - **A `synced` target** (D4): a mapping carrying either source writes an
 *    object whose `managedBy` is `'synced'`, the bucket every write guard
 *    holds read-only to members. A pull into an ordinary object leaves the
 *    rows editable by members, and the next pull keeps or overwrites the edit
 *    silently.
 *  - **A target the platform stores** ({@link externalPullTargetRefusal}):
 *    never an `external` object, whose table another system owns.
 *  - **A federated source object** (D1): `datasourceSource.object` names an
 *    object that declares an `external` binding (ADR-0015). A managed object's
 *    rows are already local.
 *  - **`source_key_missing`** (D2 invariant 6): that object's
 *    `external.columnMap` maps a remote column onto `id`, the key the rows are
 *    matched and paged by.
 *  - **`source_key_not_exact`** (invariant 7): the key's declared type (the
 *    object's own `id` field, when it declares one) is a string, or an
 *    integer of an exact precision.
 *  - **A halvable `watermark.field`** (invariant 1): a field of the source
 *    object of type `datetime`, `date`, or `number` with `scale: 0` — and an
 *    integer one of an exact precision (**`watermark_not_exact`**, invariant 7).
 *  - **`watermark_field_unmapped`** (D3): a `fieldMapping` entry copies
 *    `watermark.field` unchanged (transform `none`) onto a target field of
 *    the same type, which the mark's range compares with `watermark.start`.
 *
 * The two `_not_exact` rules are `inexact`, not `refused`: the build refuses a
 * mapping for them and the metadata door only says so.
 *
 * Three more are `notice`: a connector watermark no entry copies, an entry
 * that writes a `_sync_` column, and a target without those columns under a
 * delete mark. Each run is refused for them; the build does not judge them.
 * One is `unmarked`: a delete mark whose `upsertKey` names a `_sync_` column.
 *
 * @param mapping The mapping as declared or as stored.
 * @param objectNamed The caller's objects, by name; `undefined` for one it
 *   does not hold.
 */
export function sourcedMappingFindings(
  mapping: unknown,
  objectNamed: (name: string) => Readonly<Rec> | undefined,
): SourcedMappingFinding[] {
  if (!isRecord(mapping)) return [];
  const m = mapping;
  // Presence, as the parse asks it: a stored `null` is a source nothing can read, not the absence of one.
  const source = m.datasourceSource !== undefined ? 'datasourceSource'
    : m.connectorSource !== undefined ? 'connectorSource' : undefined;
  if (source === undefined) return [];

  const found: SourcedMappingFinding[] = [];
  const add = (kind: SourcedMappingFindingKind, path: string[], message: string) => { found.push({ kind, path, message }); };
  const refuse = (path: string[], message: string) => add('refused', path, message);
  const subject = `Mapping '${String(m.name)}'`;
  const entries = entriesOf(m);
  const targetObject = typeof m.targetObject === 'string' && m.targetObject !== '' ? m.targetObject : undefined;
  const target = targetObject === undefined ? undefined : objectNamed(targetObject);

  for (const { path, message } of sourcedMappingShapeRefusals(m)) refuse(path, message);

  // ── What the mapping alone decides ──────────────────────────────────────
  const connector = isRecord(m.connectorSource) ? m.connectorSource : undefined;
  const sinceParam = isRecord(connector?.watermark) ? connector.watermark.param : undefined;
  const pageParam = isRecord(connector?.paging) && connector.paging.style !== 'none' ? connector.paging.param : undefined;
  if (typeof sinceParam === 'string' && sinceParam === pageParam) {
    refuse(['connectorSource', 'paging', 'param'],
      `${subject}: connectorSource.watermark.param and connectorSource.paging.param are both '${sinceParam}', so ` +
        `each page would be asked for in place of the starting point. Name the query parameter the read action ` +
        `receives each on.`);
  }

  // A part of a compound field (`address.city`) writes its field. A target the caller cannot see is
  // taken to carry the `_sync_` columns, as every `synced` object does unless it opts out of them.
  const written = new Set(entries.flatMap((entry) => listOf(entry.target)).map((name) => name.split('.')[0]!));
  if (target === undefined || resolveInjectedSystemColumns(target).sync) {
    for (const column of SYNC_COLUMNS_FILLED_BEFORE_MATCH) written.add(column);
  }
  const keys = Array.isArray(m.upsertKey) ? listOf(m.upsertKey) : [];
  const unwritten = keys.filter((key) => !written.has(key.split('.')[0]!));
  if (unwritten.length > 0) {
    const named = unwritten.map((key) => `'${key}'`).join(', ');
    refuse(['upsertKey'],
      `${subject} matches rows on upsertKey ${named}, but no fieldMapping entry writes ${unwritten.length === 1 ? 'it' : 'them'}, ` +
        `so the key of every pulled row would be blank and no row would be written. ` +
        // No entry may write a `_sync_` column, so copying the key onto one is no way out.
        (unwritten.some((key) => key.startsWith(SYNC_PROVENANCE_PREFIX))
          ? `Name the field the source's key is copied onto.`
          : `Copy the source's key onto ${unwritten.length === 1 ? 'that field' : 'those fields'}, or name the field it is copied onto.`));
  }

  const block = isRecord(m[source]) ? m[source] : undefined;
  const marksDeletions = block !== undefined && (block.deletePolicy === undefined || block.deletePolicy === 'mark');
  const filled = keys.find((key) => SYNC_COLUMNS_FILLED_BEFORE_MATCH.has(key));
  if (marksDeletions && filled !== undefined && unwritten.length === 0) {
    add('unmarked', ['upsertKey'],
      `${subject} matches rows on '${filled}', a column the pull fills itself. A row's _sync_external_id is spelled ` +
        `from the key before that, so it stays empty, and no record the source deleted is marked. Write ` +
        `deletePolicy: 'ignore' on the ${source}, or match on fields that fieldMapping writes.`);
  }

  entries.forEach((entry, i) => {
    if (entry.transform !== 'javascript') return;
    refuse(['fieldMapping', String(i), 'transform'],
      `${subject} uses transform 'javascript', which a pull does not execute ` +
        `(no server-side sandbox). Use none/constant/map/split/join/trim/uppercase/lowercase/lookup, ` +
        `or model the logic as a flow.`);
  });

  const stamped = entries.flatMap((entry) => listOf(entry.target)).find((t) => t.startsWith(SYNC_PROVENANCE_PREFIX));
  if (stamped !== undefined) {
    add('notice', ['fieldMapping'],
      `${subject} writes '${stamped}', a column the pull stamps itself (ADR-0153 D4), so every run is refused. ` +
        `Remove that fieldMapping entry.`);
  }

  const since = isRecord(connector?.watermark) && typeof connector.watermark.field === 'string' ? connector.watermark.field : undefined;
  // The connector pull reads the first name of a list, so this asks no more than it does.
  const sinceTarget = since === undefined ? undefined : entries
    .filter((entry) => (entry.transform === undefined || entry.transform === 'none') && listOf(entry.source)[0] === since)
    .map((entry) => listOf(entry.target)[0])
    .find((name) => name?.includes('.') === false);
  if (since !== undefined && sinceTarget === undefined) {
    add('notice', ['connectorSource', 'watermark', 'field'],
      `${subject} declares connectorSource.watermark.field '${since}', but no fieldMapping entry copies it unchanged ` +
        `(transform none) onto a field of the target, so every run is refused: the next pull starts from the highest ` +
        `value written there. Add { source: '${since}', target: FIELD } to fieldMapping.`);
  }

  // ── What the type of the read position decides, where this caller sees it ─
  const cut = source === 'datasourceSource' && isRecord(block?.watermark) && typeof block.watermark.field === 'string'
    ? block.watermark.field : undefined;
  const cutType = cut === undefined || typeof block?.object !== 'string' ? undefined : typeNamed(objectNamed(block.object), cut);
  const keptType = sinceTarget === undefined ? undefined : typeNamed(target, sinceTarget);
  const stretch = rereadStretchRefusal(source, block,
    // A source field no window can be cut on is refused below, for that.
    cutType === 'datetime' || cutType === 'date' || cutType === 'number' ? { field: `source field '${cut}'`, type: cutType }
      : keptType !== undefined ? { field: `target field '${sinceTarget}'`, type: keptType } : undefined);
  if (stretch !== undefined) refuse(stretch.path, `${subject}: ${stretch.message}`);

  // ── What needs the target ───────────────────────────────────────────────
  if (targetObject !== undefined && target === undefined) {
    add('unresolved', ['targetObject'],
      `${subject} targets object '${targetObject}' which is not defined in objects.`);
  }
  if (target !== undefined && target.managedBy !== 'synced') {
    refuse(['targetObject'],
      `${subject} pulls rows into object '${String(m.targetObject)}' through its ${source}, but that object ` +
        `is not managedBy: 'synced' (it is ${target.managedBy === undefined ? 'unset' : `'${String(target.managedBy)}'`}). ` +
        `A pulled copy is read-only to members, so a member's edit is never kept or lost silently by the next ` +
        `pull; declare managedBy: 'synced' on the target object (ADR-0153 D4).`);
  }
  const external = target === undefined ? undefined : externalPullTargetRefusal(String(m.targetObject), target);
  if (external !== undefined) refuse(['targetObject'], `${subject}: ${external}`);
  if (target !== undefined && target.managedBy === 'synced' && external === undefined && !resolveInjectedSystemColumns(target).sync) {
    if (marksDeletions) {
      add('notice', ['targetObject'],
        `${subject} pulls into object '${String(m.targetObject)}', which carries no sync-in provenance columns (it ` +
          `declares systemFields: false), so no row of it can be marked deleted and every run is refused. Let the ` +
          `platform add its columns to the object, or write deletePolicy: 'ignore' on the ${source} (ADR-0153 D3).`);
    }
  }

  // ── What needs the source object ────────────────────────────────────────
  if (!isRecord(m.datasourceSource)) return found;
  const ds = m.datasourceSource;
  const objectName = typeof ds.object === 'string' && ds.object !== '' ? ds.object : undefined;
  if (objectName === undefined) return found;
  const at = `${subject} (datasourceSource.object '${objectName}')`;
  const objectPath = ['datasourceSource', 'object'];
  const watermarkPath = ['datasourceSource', 'watermark', 'field'];
  if (objectName === targetObject) {
    refuse(objectPath,
      `${at} reads the object it writes: every run would copy the object's rows into itself. Name the federated ` +
        `object the rows come from, and a target of its own for the copy.`);
  }
  const sourceObject = objectNamed(objectName);
  if (sourceObject === undefined) {
    add('unresolved', objectPath,
      `${at} names an object which is not defined in objects. A datasource source reads a federated object ` +
        `this stack declares; declare it (its datasource and external binding) or correct the name.`);
    return found;
  }
  if (!isRecord(sourceObject.external)) {
    refuse(objectPath,
      `${at} names an object that is not federated: it declares no external binding (ADR-0015), so its rows ` +
        `are already local and there is nothing to copy. Name a federated object — one on an external ` +
        `datasource whose external binding addresses the remote table.`);
    return found;
  }

  // Invariant 6: the key is the remote column the binding maps onto `id`.
  const columnMap = isRecord(sourceObject.external.columnMap) ? sourceObject.external.columnMap : {};
  const keyColumn = Object.keys(columnMap).find((remote) => columnMap[remote] === 'id');
  if (keyColumn === undefined) {
    refuse(objectPath,
      `${at}: source_key_missing — the object's external.columnMap maps no remote column onto 'id', so the ` +
        `pull has no key to match a row's copy by or to page by. Map the source's unique, never-null key ` +
        `column onto id in external.columnMap.`);
  } else {
    const idField = fieldOf(sourceObject, 'id');
    const idType = typeof idField?.type === 'string' ? idField.type : undefined;
    let notExact: string | undefined;
    if (idField !== undefined && idType === 'number') {
      notExact = idField.scale !== 0
        ? 'its id field is a number that does not declare scale: 0, and a key is a string or an integer'
        : (() => {
          const why = inexactIntegerReason(idField);
          return why === undefined ? undefined : `its integer id field ${why}`;
        })();
    } else if (idType !== undefined && !SYNC_STRING_KEY_TYPES.has(idType)) {
      notExact = `its id field is of type '${idType}', and a key is a string or an integer`;
    }
    if (notExact !== undefined) {
      add('inexact', objectPath,
        `${at}: source_key_not_exact — the key column '${keyColumn}' cannot be compared exactly: ${notExact}.`);
    }
  }

  // Invariant 1 and 7: the watermark field windows are cut on.
  const watermark = isRecord(ds.watermark) ? ds.watermark : undefined;
  const wmName = typeof watermark?.field === 'string' ? watermark.field : undefined;
  if (wmName === undefined) return found;
  const wmField = fieldOf(sourceObject, wmName);
  const wmType = typeof wmField?.type === 'string' ? wmField.type : undefined;
  if (wmField === undefined) {
    refuse(watermarkPath,
      `${at}: watermark.field '${wmName}' is not a field of the source object. Name the datetime, date or ` +
        `integer field the source stamps on every write.`);
    return found;
  }
  if (wmType === 'number' && wmField.scale === 0) {
    const why = inexactIntegerReason(wmField);
    if (why !== undefined) {
      add('inexact', watermarkPath, `${at}: watermark_not_exact — watermark.field '${wmName}' is an integer field that ${why}.`);
    }
  } else if (wmType !== 'datetime' && wmType !== 'date') {
    refuse(watermarkPath,
      `${at}: watermark.field '${wmName}' is ${wmType === 'number' ? "a number field that does not declare scale: 0" : `of type '${String(wmType)}'`}, ` +
        `which a read window cannot be halved on. Name a datetime or date field, or a number field that ` +
        `declares scale: 0 (an integer).`);
    return found;
  }

  // D3: the watermark is copied unchanged onto a target field of its type.
  // With no target to judge the type against, any copy will do.
  const typed = copiesOf(entries, wmName).some((name) => target === undefined || fieldOf(target, name)?.type === wmType);
  if (!typed) {
    refuse(watermarkPath,
      `${at}: watermark_field_unmapped — no fieldMapping entry copies watermark.field '${wmName}' unchanged ` +
        `(transform none) onto a ${wmType} field of the target object. Every pulled row must carry its ` +
        `watermark value, which a delete mark's range compares with watermark.start; add ` +
        `{ source: '${wmName}', target: FIELD } to fieldMapping, FIELD naming a ${wmType} field of the target.`);
  }
  return found;
}
