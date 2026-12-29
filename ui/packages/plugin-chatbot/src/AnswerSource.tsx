/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * "How this was computed": one collapsed block per answer turn that draws the
 * `source` block each data tool answered beside its result (object, filter,
 * grouping, aggregations, how many records, and whose records were read), or
 * the `provenance` block `query_dataset` answered (the dataset, each metric,
 * the grouping, the caller's filter and date windows, and whose records were
 * read; ADR-0149 D3), so a reader can check an answer's number. An object query
 * that answered a metric question carries `nonMetricReading`, and its section
 * says so (ADR-0149 D3 rule 4).
 *
 * The block receives only the lifted copies (`detectAnswerSource`), never a
 * tool's `result` or `args`, so nothing else of a tool payload can reach this
 * face in any visibility mode.
 *
 * A filter on a reference field (a lookup, a master-detail, a user) compares
 * record ids, which the source block serves as the engine accepted them. The
 * block names each such record the way a lookup cell does: read as the viewer
 * through the host's adapter, with the id kept on the name's tooltip. A record the viewer cannot read, or a host with no
 * adapter, keeps the id.
 *
 * The source block serves machine names (`stage`, `closed_won`), which are what
 * the engine ran. The block draws each field and select value by the label the
 * rest of the console gives it, read off the object definitions the viewer is
 * served, with the machine name on the tooltip. What no definition names keeps
 * its machine name.
 */
import * as React from 'react';
import {
  Badge,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  cn,
} from '@object-ui/components';
import { builtinAggregateLabels, useObjectTranslation, useSafeFieldLabel, useSafeTranslate } from '@object-ui/i18n';
import { referencedRecordTitle } from '@object-ui/core';
import { useAdapter } from '@object-ui/react';
import {
  DATE_RANGE_PRESETS,
  DATE_RANGE_PRESET_MACRO_WINDOWS,
  isDateMacroToken,
  isDateRangePresetName,
  isMultiValueField,
  referenceTargetOf,
} from '@objectstack/spec/browser-safe';
import { CalculatorIcon, ChevronDownIcon } from 'lucide-react';
import type { DatasetProvenance, ObjectQuerySource } from '@objectstack/spec/ai';
import type { AnswerSource } from './mapMessages';

/** The scope value the block states in words; any other value draws nothing. */
const SCOPE_VISIBLE_TO_YOU = 'visible_to_you';

type FilterScalar = string | number | boolean;

/** One filter condition as the block draws it: field, operator label key, comparands. */
interface FilterRow {
  field: string;
  /** A `filterBuilder.operators.*` key, the words the filter builder already draws. */
  operator: string;
  values: FilterScalar[];
  /** `between` draws its two comparands as a range. */
  range?: boolean;
}

/**
 * The query dialect's comparison operators, by the filter builder's operator
 * key that names each one. An operator outside this table is not lowered.
 */
const COMPARISON_OPERATORS: Readonly<Record<string, string>> = {
  $eq: 'equals',
  $ne: 'not_equals',
  $gt: 'greater_than',
  $gte: 'greater_than_or_equal',
  $lt: 'less_than',
  $lte: 'less_than_or_equal',
  $in: 'in',
  $nin: 'not_in',
  $contains: 'contains',
  $icontains: 'icontains',
  $notContains: 'not_contains',
  $startsWith: 'starts_with',
  $endsWith: 'ends_with',
  $between: 'between',
};

/** The query dialect's presence operators: a boolean comparand picks one of two keys. */
const PRESENCE_OPERATORS: Readonly<Record<string, readonly [string, string]>> = {
  $null: ['is_null', 'is_not_null'],
  $empty: ['is_empty', 'is_not_empty'],
  $exists: ['exists', 'notExists'],
};

/**
 * The `en` pack's words for each operator key above, the fallback when no
 * locale provider is mounted (byte-equal to `filterBuilder.operators.*`).
 */
const OPERATOR_WORDS_EN: Readonly<Record<string, string>> = {
  equals: 'Equals',
  not_equals: 'Does not equal',
  greater_than: 'Greater than',
  greater_than_or_equal: 'Greater than or equal',
  less_than: 'Less than',
  less_than_or_equal: 'Less than or equal',
  in: 'In',
  not_in: 'Not in',
  contains: 'Contains',
  icontains: 'Contains (ignore case)',
  not_contains: 'Does not contain',
  starts_with: 'Starts with',
  ends_with: 'Ends with',
  between: 'Between',
  is_null: 'Is null',
  is_not_null: 'Is not null',
  is_empty: 'Is empty',
  is_not_empty: 'Is not empty',
  exists: 'Is set',
  notExists: 'Is not set',
};

const isScalar = (v: unknown): v is FilterScalar =>
  typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/**
 * One `field: comparand` entry as rows, or `null` when it does not lower. A
 * comparand whose keys are all field names is a condition on a lookup's
 * record (`{ project: { client: ID } }` reads `project.client`), lowered
 * under the dotted path. Several operators on one field all have to hold, so
 * each is a row of its own, but for `$gte` with `$lte`: both bounds are
 * inclusive, which is what `$between` means, so the pair is lowered as one.
 * `$gt` and `$lt` leave their bound out and never join a range.
 */
function lowerCondition(field: string, comparand: unknown): FilterRow[] | null {
  if (field.startsWith('$')) return null;
  if (comparand === null) return [{ field, operator: 'is_null', values: [] }];
  if (isScalar(comparand)) return [{ field, operator: 'equals', values: [comparand] }];
  if (!isPlainObject(comparand)) return null;
  const entries = Object.entries(comparand);
  if (entries.length === 0) return null;
  if (entries.every(([key]) => !key.startsWith('$'))) {
    const rows: FilterRow[] = [];
    for (const [sub, value] of entries) {
      const lowered = lowerCondition(`${field}.${sub}`, value);
      if (!lowered) return null;
      rows.push(...lowered);
    }
    return rows;
  }
  const { $gte, $lte, ...others } = comparand;
  const operators: Array<[string, unknown]> =
    isScalar($gte) && isScalar($lte) ? [['$between', [$gte, $lte]], ...Object.entries(others)] : entries;
  const rows: FilterRow[] = [];
  for (const [op, value] of operators) {
    const row = lowerOperator(field, op, value);
    if (!row) return null;
    rows.push(row);
  }
  return rows;
}

/** One `{ $op: value }` comparand as a row, or `null` when the table does not name the operator. */
function lowerOperator(field: string, op: string, value: unknown): FilterRow | null {
  const presence = PRESENCE_OPERATORS[op];
  if (presence) {
    return typeof value === 'boolean'
      ? { field, operator: value ? presence[0] : presence[1], values: [] }
      : null;
  }
  const operator = COMPARISON_OPERATORS[op];
  if (!operator) return null;
  if (op === '$between') {
    return Array.isArray(value) && value.length === 2 && value.every(isScalar)
      ? { field, operator, values: value, range: true }
      : null;
  }
  if (op === '$in' || op === '$nin') {
    return Array.isArray(value) && value.length > 0 && value.every(isScalar)
      ? { field, operator, values: value }
      : null;
  }
  return isScalar(value) ? { field, operator, values: [value] } : null;
}

/** A flat object of `field: comparand` entries as rows, or `null` when any entry does not lower. */
function lowerConditions(node: Record<string, unknown>): FilterRow[] | null {
  const rows: FilterRow[] = [];
  for (const [field, comparand] of Object.entries(node)) {
    const lowered = lowerCondition(field, comparand);
    if (!lowered) return null;
    rows.push(...lowered);
  }
  return rows;
}

/**
 * A filter in the query dialect (`FilterCondition`) as one logic over flat
 * rows: a flat object of field conditions (AND), or a lone `$and` / `$or` of
 * such objects. Anything else (a nested group, `$not`, a field reference, an
 * operator the table does not name) is `null`, and the block draws the
 * filter as served instead of guessing at its meaning. A member of an `$or`
 * must be exactly one row: several are an AND of their own, and none matches
 * every record, neither of which rows joined by "or" can say.
 */
function lowerSourceFilter(
  filter: Record<string, unknown>,
): { logic: 'and' | 'or'; rows: FilterRow[] } | null {
  if (!isPlainObject(filter)) return null;
  const keys = Object.keys(filter);
  if (keys.length === 1 && (keys[0] === '$and' || keys[0] === '$or')) {
    const list = filter[keys[0]];
    if (!Array.isArray(list) || list.length === 0) return null;
    // An `$or` of one member is that member.
    const logic = keys[0] === '$or' && list.length > 1 ? 'or' : 'and';
    const rows: FilterRow[] = [];
    for (const item of list) {
      if (!isPlainObject(item)) return null;
      const lowered = lowerConditions(item);
      if (!lowered || (logic === 'or' && lowered.length !== 1)) return null;
      rows.push(...lowered);
    }
    return { logic, rows };
  }
  const rows = lowerConditions(filter);
  return rows ? { logic: 'and', rows } : null;
}

/** The operators whose comparands are whole stored values: a record's id on a lookup, an option's value on a select. */
const STORED_VALUE_OPERATORS: ReadonlySet<string> = new Set(['equals', 'not_equals', 'in', 'not_in']);

/**
 * The operators that ask for one member of the list on a field that stores
 * several values, so the comparand is a whole stored value there. On any other
 * field it is a piece of text.
 */
const MEMBER_OPERATORS: ReadonlySet<string> = new Set(['contains', 'not_contains']);

/** Whether a field definition says that the field stores a list of values. */
const storesSeveral = (def: unknown): boolean =>
  isPlainObject(def) &&
  typeof def.type === 'string' &&
  isMultiValueField({ type: def.type, multiple: def.multiple === true });

/** Whether `operator` compares whole stored values of the field `def` defines. */
const comparesStoredValues = (operator: string, def: unknown): boolean =>
  STORED_VALUE_OPERATORS.has(operator) || (MEMBER_OPERATORS.has(operator) && storesSeveral(def));

/** The most records one filter names per referenced object; the rest keep their ids. */
const MAX_NAMED_RECORDS = 50;

/** The adapter reads naming a record takes; any may be absent on a host. */
interface RecordNameReader {
  getObjectSchema?: (objectName: string) => Promise<unknown>;
  find?: (objectName: string, params?: Record<string, unknown>) => Promise<unknown>;
}

/** A schema's field definitions by name, whether it serves them as a map or a list. */
function fieldDefsOf(schema: unknown): Record<string, unknown> {
  const fields = (schema as { fields?: unknown } | null | undefined)?.fields;
  if (Array.isArray(fields)) {
    const byName: Record<string, unknown> = {};
    for (const f of fields as Array<{ name?: unknown } | null>) {
      if (f && typeof f.name === 'string') byName[f.name] = f;
    }
    return byName;
  }
  return isPlainObject(fields) ? fields : {};
}

/** The object a field definition references (the spec's one arbiter), or `undefined`. */
function fieldTargetOf(def: unknown): string | undefined {
  try {
    return referenceTargetOf(def);
  } catch {
    // A carrier no reader can read names no record: the comparand keeps its id.
    return undefined;
  }
}

/** One segment of a field path: the object that holds it, its name there, and its definition. */
interface FieldStep {
  object: string;
  name: string;
  def: unknown;
}

/**
 * A field path (`project.client`) as the fields it walks, one reference at a
 * time; `undefined` when an object does not declare its segment, or a segment
 * before the last is not a reference field.
 */
async function fieldStepsOf(
  reader: RecordNameReader,
  object: string,
  path: string,
): Promise<FieldStep[] | undefined> {
  const steps: FieldStep[] = [];
  let current: string | undefined = object;
  for (const name of path.split('.')) {
    if (!current) return undefined;
    const schema: unknown = await reader.getObjectSchema!(current).catch(() => null);
    const def = fieldDefsOf(schema)[name];
    if (!def) return undefined;
    steps.push({ object: current, name, def });
    current = fieldTargetOf(def);
  }
  return steps;
}

const lastStep = (steps: readonly FieldStep[] | undefined): FieldStep | undefined => steps?.[steps.length - 1];

/**
 * The object the comparands of a filter condition name records of, with the
 * reference field's own display field; `undefined` when the path does not end on
 * a reference field, or `operator` compares no whole stored value of it.
 */
async function comparandTargetOf(
  reader: RecordNameReader,
  object: string,
  path: string,
  operator: string,
): Promise<{ target: string; displayField?: string } | undefined> {
  const def = lastStep(await fieldStepsOf(reader, object, path))?.def;
  const target = fieldTargetOf(def);
  if (!target || !comparesStoredValues(operator, def)) return undefined;
  const displayField = (def as { displayField?: unknown }).displayField;
  return { target, displayField: typeof displayField === 'string' ? displayField : undefined };
}

/** What a source's parts are called; `undefined` for a part nothing names. */
interface SourceNames {
  field: (path: string) => string | undefined;
  /** The label of `value`, where `operator` compares it as a stored value that is one of the field's options. */
  option?: (path: string, operator: string, value: FilterScalar) => string | undefined;
}

const nonEmpty = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/** The authored label of the option that stores `value`, or `undefined` when none does. */
function authoredOptionLabel(def: unknown, value: string): string | undefined {
  const options = (def as { options?: unknown } | null | undefined)?.options;
  if (!Array.isArray(options)) return undefined;
  for (const option of options as unknown[]) {
    if (option === value) return value;
    if (isPlainObject(option) && String(option.value) === value) return nonEmpty(option.label) ?? value;
  }
  return undefined;
}

/**
 * The labels of an object query's fields and select values, off the object
 * definitions the viewer is served, in the display language. A dotted path is
 * its segments' labels joined by the dot. Nothing is named until the
 * definitions arrive, on a host with no adapter, or for a path they do not
 * resolve, so those keep the machine name.
 */
function useObjectSourceNames(object: string, paths: readonly string[]): SourceNames {
  const reader = useAdapter() as RecordNameReader | null;
  const { fieldLabel, fieldOptionLabel } = useSafeFieldLabel();
  const [steps, setSteps] = React.useState<ReadonlyMap<string, FieldStep[]>>(() => new Map());
  // Keyed on the paths themselves, never on the array's identity.
  const wanted = JSON.stringify([...new Set(paths)]);
  const canRead = Boolean(reader?.getObjectSchema);

  React.useEffect(() => {
    if (!canRead || !reader) return;
    let cancelled = false;
    void (async () => {
      const resolved = await Promise.all(
        (JSON.parse(wanted) as string[]).map(async (path) => [path, await fieldStepsOf(reader, object, path)] as const),
      );
      if (!cancelled) setSteps(new Map(resolved.filter((e): e is [string, FieldStep[]] => e[1] !== undefined)));
    })();
    return () => {
      cancelled = true;
    };
  }, [canRead, object, reader, wanted]);

  return {
    field: (path) =>
      steps
        .get(path)
        ?.map((s) => fieldLabel(s.object, s.name, nonEmpty((s.def as { label?: unknown }).label) ?? s.name))
        .join('.'),
    option: (path, operator, value) => {
      const last = lastStep(steps.get(path));
      if (!last || !comparesStoredValues(operator, last.def)) return undefined;
      const authored = authoredOptionLabel(last.def, String(value));
      return authored !== undefined
        ? fieldOptionLabel(last.object, last.name, String(value), authored)
        : undefined;
    },
  };
}

/** The key a comparand's record name is kept under: its field, its operator and its id. */
const comparandKey = (field: string, operator: string, value: FilterScalar): string =>
  JSON.stringify([field, operator, value]);

/** The records `find` answered, by id. */
function recordsById(answer: unknown): Map<string, Record<string, unknown>> {
  const rows = (answer as { data?: unknown } | null | undefined)?.data ?? answer;
  const byId = new Map<string, Record<string, unknown>>();
  for (const record of Array.isArray(rows) ? rows : []) {
    const id = (record as Record<string, unknown> | null)?.id;
    if (id !== undefined && id !== null) byId.set(String(id), record as Record<string, unknown>);
  }
  return byId;
}

/**
 * The names of the records a filter's reference comparands point at, read as
 * the viewer through the host's adapter, by {@link comparandKey}: one `find`
 * per referenced object (`id $in` the ids), the objects read in parallel. An
 * id the read does not answer (refused, missing, over the cap) or that no
 * title rung names is left out, so its row keeps the id. With no adapter, or
 * no `object` (a dataset's filter names dataset fields, not object fields),
 * nothing is read.
 */
function useComparandRecordNames(object: string | undefined, rows: readonly FilterRow[]): ReadonlyMap<string, string> {
  const reader = useAdapter() as RecordNameReader | null;
  const [names, setNames] = React.useState<ReadonlyMap<string, string>>(() => new Map());
  // Keyed on the comparands themselves, never on the rows' identity.
  const wanted = JSON.stringify(
    rows
      .filter((row) => STORED_VALUE_OPERATORS.has(row.operator) || MEMBER_OPERATORS.has(row.operator))
      .map(
        (row) =>
          [row.field, row.operator, row.values.filter((v) => typeof v === 'string' || typeof v === 'number')] as const,
      )
      .filter(([, , values]) => values.length > 0),
  );
  const canRead = Boolean(object && reader?.getObjectSchema && reader?.find);

  React.useEffect(() => {
    if (!canRead || !object || !reader) return;
    let cancelled = false;
    const requests = JSON.parse(wanted) as Array<[string, string, FilterScalar[]]>;
    void (async () => {
      // Each field's referenced object, then its ids grouped by that object.
      const resolved = await Promise.all(
        requests.map(async ([field, operator, values]) => ({
          field,
          operator,
          values,
          ref: await comparandTargetOf(reader, object, field, operator),
        })),
      );
      const idsByTarget = new Map<string, Set<string>>();
      for (const { values, ref } of resolved) {
        if (!ref) continue;
        const ids = idsByTarget.get(ref.target) ?? new Set<string>();
        for (const v of values) if (ids.size < MAX_NAMED_RECORDS) ids.add(String(v));
        idsByTarget.set(ref.target, ids);
      }
      const answers = new Map(
        await Promise.all(
          [...idsByTarget].map(async ([target, ids]) => {
            const [schema, answer] = await Promise.all([
              reader.getObjectSchema!(target).catch(() => null),
              reader.find!(target, { $top: ids.size, $filter: { id: { $in: [...ids] } } }).catch(() => null),
            ]);
            return [target, { schema, records: recordsById(answer) }] as const;
          }),
        ),
      );
      const found = new Map<string, string>();
      for (const { field, operator, values, ref } of resolved) {
        const answer = ref ? answers.get(ref.target) : undefined;
        if (!ref || !answer) continue;
        for (const v of values) {
          const name = referencedRecordTitle(answer.schema, answer.records.get(String(v)), ref.displayField);
          if (name) found.set(comparandKey(field, operator, v), name);
        }
      }
      if (!cancelled && found.size > 0) setNames(found);
    })();
    return () => {
      cancelled = true;
    };
  }, [canRead, object, reader, wanted]);

  return names;
}

/** The filter as served, on one line, for a filter the block could not lower. */
function servedFilterText(filter: unknown): string {
  try {
    return JSON.stringify(filter) ?? '';
  } catch {
    return '';
  }
}

function AnswerSourceRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(5rem,auto)_1fr] gap-x-3 gap-y-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-foreground">{children}</dd>
    </div>
  );
}

/**
 * A filter in the query dialect as flat rows (field, operator words,
 * comparands), or as served when it does not lower. Shared by the object-query
 * `filter` and the dataset `runtimeFilter`. `continued` says that a condition
 * is already drawn above it, so the list opens with "AND"; a filter that is not
 * one flat AND is then set in, so its own logic is not read into that condition.
 * `names` is what a field and a select value are shown by: a dataset answer's
 * `filterFields`, or the object definitions an object query read. A date
 * token reads in the words a date window uses, for both kinds of answer, and so
 * does a range that is a preset's.
 */
function AnswerSourceFilter({
  filter,
  object,
  names,
  continued = false,
}: {
  filter: Record<string, unknown>;
  object?: string;
  names: SourceNames;
  continued?: boolean;
}) {
  const { t } = useObjectTranslation();
  const tt = useSafeTranslate();
  const dateWords = useDateWords();
  const listJoiner = useListJoiner();
  const word = (v: FilterScalar): string => {
    if (typeof v === 'string') return dateWords.bound(v);
    if (typeof v !== 'boolean') return String(v);
    return v
      ? t('filterBuilder.trueLabel', { defaultValue: 'True' })
      : t('filterBuilder.falseLabel', { defaultValue: 'False' });
  };

  const lowered = lowerSourceFilter(filter);
  const recordNames = useComparandRecordNames(object, lowered?.rows ?? []);
  // A lookup comparand reads as its record's name, the id on its tooltip, and a
  // select value as its option's label, the stored value on its tooltip.
  const comparand = ({ field, operator }: FilterRow, v: FilterScalar, i: number): React.ReactNode => {
    const name = typeof v === 'boolean' ? undefined : recordNames.get(comparandKey(field, operator, v));
    const option = typeof v === 'boolean' ? undefined : names.option?.(field, operator, v);
    const node = name ? (
      <span title={String(v)} data-testid="answer-source-filter-record">
        {name}
      </span>
    ) : option !== undefined && option !== String(v) ? (
      <span title={String(v)} data-testid="answer-source-filter-option">
        {option}
      </span>
    ) : (
      word(v)
    );
    return (
      <React.Fragment key={`${String(v)}-${i}`}>
        {i > 0 ? listJoiner : null}
        {node}
      </React.Fragment>
    );
  };
  const and = t('filterBuilder.and', { defaultValue: 'AND' });
  const joiner = lowered?.logic === 'or' ? t('filterBuilder.or', { defaultValue: 'OR' }) : and;

  const flat = lowered?.logic === 'and' || lowered?.rows.length === 1;
  const condition = (row: FilterRow): React.ReactNode => {
    const preset = row.range ? datePresetOf([String(row.values[0]), String(row.values[1])]) : undefined;
    if (preset) return dateWords.preset(preset);
    return (
      <>
        <span className="text-muted-foreground">
          {tt(`filterBuilder.operators.${row.operator}`, OPERATOR_WORDS_EN[row.operator])}
        </span>
        {row.values.length > 0 ? (
          <>
            {' '}
            {row.range
              ? `${word(row.values[0])} – ${word(row.values[1])}`
              : row.values.map((v, j) => comparand(row, v, j))}
          </>
        ) : null}
      </>
    );
  };
  const drawn = lowered ? (
    <ul className="space-y-0.5" data-testid="answer-source-filter">
      {lowered.rows.map((row, i) => (
        <li key={`${row.field}-${i}`}>
          {i > 0 || (continued && flat) ? (
            <span className="text-muted-foreground">{i > 0 ? joiner : and} </span>
          ) : null}
          <AnswerSourceFieldName name={row.field} label={names.field(row.field)} /> {condition(row)}
        </li>
      ))}
    </ul>
  ) : (
    <code className="font-mono text-[11px]" data-testid="answer-source-filter-served">
      {servedFilterText(filter)}
    </code>
  );
  if (!continued || flat) return drawn;
  return (
    <>
      <div className="text-muted-foreground">{and}</div>
      <div className="ps-3">{drawn}</div>
    </>
  );
}

/** What stands between two entries of a list in the display language: the punctuation the console's other lists use. */
function useListJoiner(): string {
  const { t } = useObjectTranslation();
  return t('validation.formInvalidJoiner', { defaultValue: ', ' });
}

type DateWindow = NonNullable<DatasetProvenance['dateRanges']>[number];

/** A bound as the preset windows spell it: `{current_week_start}` and `{week_start}` are one token. */
const macroBound = (bound: string): string => bound.replace(/^\$?\{(?:current_)?/, '{');

/** The preset a window is: its own name, or the one whose date tokens its two bounds are. */
function datePresetOf(range: DateWindow['dateRange']): string | undefined {
  if (typeof range === 'string') return range;
  const [start, end] = range.map(macroBound);
  return DATE_RANGE_PRESETS.find((preset) => {
    const [presetStart, presetEnd] = DATE_RANGE_PRESET_MACRO_WINDOWS[preset];
    return presetStart === start && presetEnd === end;
  });
}

/**
 * The words of each fixed date token no preset is named for, a whole phrase per
 * locale. A token here is under its short name (`week_start`, not `current_week_start`).
 */
const boundWords = (tt: ReturnType<typeof useSafeTranslate>): ReadonlyMap<string, string> =>
  new Map([
    ['tomorrow', tt('dashboard.filters.bound.tomorrow', 'Tomorrow')],
    ['now', tt('dashboard.filters.bound.now', 'Now')],
    ['week_start', tt('dashboard.filters.bound.week_start', 'Start of this week')],
    ['week_end', tt('dashboard.filters.bound.week_end', 'End of this week')],
    ['month_start', tt('dashboard.filters.bound.month_start', 'Start of this month')],
    ['month_end', tt('dashboard.filters.bound.month_end', 'End of this month')],
    ['quarter_start', tt('dashboard.filters.bound.quarter_start', 'Start of this quarter')],
    ['quarter_end', tt('dashboard.filters.bound.quarter_end', 'End of this quarter')],
    ['year_start', tt('dashboard.filters.bound.year_start', 'Start of this year')],
    ['year_end', tt('dashboard.filters.bound.year_end', 'End of this year')],
    ['last_week_start', tt('dashboard.filters.bound.last_week_start', 'Start of last week')],
    ['last_week_end', tt('dashboard.filters.bound.last_week_end', 'End of last week')],
    ['last_month_start', tt('dashboard.filters.bound.last_month_start', 'Start of last month')],
    ['last_month_end', tt('dashboard.filters.bound.last_month_end', 'End of last month')],
    ['last_quarter_start', tt('dashboard.filters.bound.last_quarter_start', 'Start of last quarter')],
    ['last_quarter_end', tt('dashboard.filters.bound.last_quarter_end', 'End of last quarter')],
    ['last_year_start', tt('dashboard.filters.bound.last_year_start', 'Start of last year')],
    ['last_year_end', tt('dashboard.filters.bound.last_year_end', 'End of last year')],
    ['next_week_start', tt('dashboard.filters.bound.next_week_start', 'Start of next week')],
    ['next_week_end', tt('dashboard.filters.bound.next_week_end', 'End of next week')],
    ['next_month_start', tt('dashboard.filters.bound.next_month_start', 'Start of next month')],
    ['next_month_end', tt('dashboard.filters.bound.next_month_end', 'End of next month')],
    ['next_quarter_start', tt('dashboard.filters.bound.next_quarter_start', 'Start of next quarter')],
    ['next_quarter_end', tt('dashboard.filters.bound.next_quarter_end', 'End of next quarter')],
    ['next_year_start', tt('dashboard.filters.bound.next_year_start', 'Start of next year')],
    ['next_year_end', tt('dashboard.filters.bound.next_year_end', 'End of next year')],
  ]);

/**
 * A date in words: a preset by its name, as the dashboard's date filter draws
 * it, and a bound. `{today}` and `{yesterday}` read as the presets of the same
 * name, and every other fixed date token (`{quarter_start}`) in words of its
 * own. A parameterised token (`{7_days_ago}`) and any other value are drawn as
 * sent.
 */
function useDateWords(): { preset: (name: string) => string; bound: (value: string) => string } {
  const tt = useSafeTranslate();
  // `last_7_days` falls back to "Last 7 days", the `en` pack's own words.
  const preset = (name: string): string => {
    const words = name.replace(/_/g, ' ');
    return tt(`dashboard.filters.range.${name}`, words.charAt(0).toUpperCase() + words.slice(1));
  };
  const fixed = boundWords(tt);
  const bound = (value: string): string => {
    const token = /^\$?\{(\w+)\}$/.exec(value)?.[1];
    if (isDateRangePresetName(token)) return preset(token);
    if (!token || !isDateMacroToken(token)) return value;
    // `{current_week_start}` and `{week_start}` are one token.
    return fixed.get(token.replace(/^current_/, '')) ?? value;
  };
  return { preset, bound };
}

/** A field by its label, the machine name on its tooltip; by its name where no label is known. */
function AnswerSourceFieldName({ name, label, className }: { name: string; label?: string; className?: string }) {
  const labelled = Boolean(label) && label !== name;
  return (
    <span className={cn('font-medium', className)} title={labelled ? name : undefined}>
      {label || name}
    </span>
  );
}

/**
 * The date windows a metric answer was asked over, as rows of the Filter list:
 * the dimension's label, then the preset in the words the dashboard's date
 * filter uses, or the two bounds as a range.
 */
function AnswerSourceDateRanges({ dateRanges }: { dateRanges: readonly DateWindow[] }) {
  const { t } = useObjectTranslation();
  const tt = useSafeTranslate();
  const dateWords = useDateWords();

  return (
    <ul className="space-y-0.5" data-testid="answer-source-date-ranges">
      {dateRanges.map((window, i) => {
        const preset = datePresetOf(window.dateRange);
        return (
          <li key={`${window.name}-${i}`}>
            {i > 0 ? (
              <span className="text-muted-foreground">{t('filterBuilder.and', { defaultValue: 'AND' })} </span>
            ) : null}
            <AnswerSourceFieldName name={window.name} label={window.label} />{' '}
            {preset ? (
              dateWords.preset(preset)
            ) : (
              <>
                <span className="text-muted-foreground">
                  {tt('filterBuilder.operators.between', OPERATOR_WORDS_EN.between)}
                </span>{' '}
                {`${dateWords.bound(window.dateRange[0])} – ${dateWords.bound(window.dateRange[1])}`}
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Whose records were read: the one line both kinds of source state for `visible_to_you`, and nothing otherwise. */
function AnswerSourceScope({ scope }: { scope?: string }) {
  const { t } = useObjectTranslation();
  if (scope !== SCOPE_VISIBLE_TO_YOU) return null;
  return (
    <p className="text-muted-foreground" data-testid="answer-source-scope">
      {t('chatbot.answerSource.visibleToYou', { defaultValue: 'Only records visible to you' })}
    </p>
  );
}

function AnswerSourceSection({ source }: { source: ObjectQuerySource }) {
  const { t } = useObjectTranslation();
  const tt = useSafeTranslate();
  const listJoiner = useListJoiner();
  const aggregateWords = builtinAggregateLabels(tt) as Record<string, string>;
  const names = useObjectSourceNames(source.object, [
    ...((source.filter && lowerSourceFilter(source.filter)?.rows) ?? []).map((row) => row.field),
    ...(source.groupBy ?? []),
    ...(source.aggregations ?? []).flatMap((a) => (a.field ? [a.field] : [])),
  ]);

  return (
    <dl className="space-y-1.5" data-testid="answer-source-section" data-object={source.object}>
      <AnswerSourceRow label={t('chatbot.answerSource.object', { defaultValue: 'Object' })}>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {source.label ?? source.object}
          {/* ADR-0149 D3 rule 4: drawn from the marker alone, so a plain record read shows none. */}
          {source.nonMetricReading ? (
            <Badge variant="secondary" className="px-1.5 py-0" data-testid="answer-source-non-metric">
              {t('chatbot.answerSource.nonMetricReading', { defaultValue: 'Non-metric reading' })}
            </Badge>
          ) : null}
        </span>
      </AnswerSourceRow>
      <AnswerSourceRow label={t('chatbot.answerSource.filter', { defaultValue: 'Filter' })}>
        {source.filter === undefined ? (
          t('chatbot.answerSource.allRecords', { defaultValue: 'All records' })
        ) : (
          <AnswerSourceFilter filter={source.filter} object={source.object} names={names} />
        )}
      </AnswerSourceRow>
      {source.groupBy?.length ? (
        <AnswerSourceRow label={t('chatbot.answerSource.groupedBy', { defaultValue: 'Grouped by' })}>
          {source.groupBy.map((field, i) => (
            <React.Fragment key={`${field}-${i}`}>
              {i > 0 ? listJoiner : null}
              <AnswerSourceFieldName name={field} label={names.field(field)} className="font-normal" />
            </React.Fragment>
          ))}
        </AnswerSourceRow>
      ) : null}
      {source.aggregations?.length ? (
        <AnswerSourceRow
          label={t('chatbot.answerSource.aggregations', { defaultValue: 'Aggregations' })}
        >
          <ul className="space-y-0.5">
            {source.aggregations.map((a, i) => (
              <li key={`${a.function}-${a.field ?? ''}-${i}`}>
                {aggregateWords[a.function] ?? a.function}
                {a.field ? (
                  <>
                    {' '}
                    <AnswerSourceFieldName name={a.field} label={names.field(a.field)} />
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </AnswerSourceRow>
      ) : null}
      {source.records !== undefined ? (
        <AnswerSourceRow label={t('chatbot.answerSource.records', { defaultValue: 'Records' })}>
          <span data-testid="answer-source-records">{source.records}</span>
        </AnswerSourceRow>
      ) : null}
      <AnswerSourceScope scope={source.scope} />
    </dl>
  );
}

/** A member's label, or its name where the dataset sends an empty label. */
const memberLabel = (m: { name: string; label: string }): string => m.label || m.name;

/**
 * A `query_dataset` answer's provenance (ADR-0149 D3): the dataset, each
 * metric by its label with its name beside it (and its business definition
 * when it declares one), the grouping, the caller's date windows and filter,
 * and whose records were read. A filtered field and each of its select values
 * are drawn by the labels `filterFields` gives them. The dataset's own filter is never served, so
 * "no filter" here means none was added to it, a date window included.
 */
function DatasetSourceSection({ source }: { source: DatasetProvenance }) {
  const { t } = useObjectTranslation();
  const listJoiner = useListJoiner();
  const dateRanges = source.dateRanges ?? [];
  const filterFields = new Map(source.filterFields?.map((f) => [f.name, f]));
  // `{}` filters nothing.
  const runtimeFilter =
    source.runtimeFilter && Object.keys(source.runtimeFilter).length > 0 ? source.runtimeFilter : undefined;

  return (
    <dl
      className="space-y-1.5"
      data-testid="answer-source-dataset-section"
      data-dataset={source.dataset.name}
    >
      <AnswerSourceRow label={t('chatbot.answerSource.dataset', { defaultValue: 'Dataset' })}>
        <span data-testid="answer-source-dataset">{memberLabel(source.dataset)}</span>
      </AnswerSourceRow>
      {source.measures.length > 0 ? (
        <AnswerSourceRow label={t('chatbot.answerSource.metrics', { defaultValue: 'Metrics' })}>
          <ul className="space-y-0.5" data-testid="answer-source-metrics">
            {source.measures.map((m, i) => (
              <li key={`${m.name}-${i}`}>
                <span className="font-medium" data-testid="answer-source-metric-label">
                  {memberLabel(m)}
                </span>
                {m.label && m.label !== m.name ? (
                  <>
                    {' '}
                    <code
                      className="font-mono text-[11px] text-muted-foreground"
                      data-testid="answer-source-metric-name"
                    >
                      {m.name}
                    </code>
                  </>
                ) : null}
                {m.description ? (
                  <p className="text-muted-foreground">{m.description}</p>
                ) : null}
              </li>
            ))}
          </ul>
        </AnswerSourceRow>
      ) : null}
      {source.dimensions.length > 0 ? (
        <AnswerSourceRow label={t('chatbot.answerSource.groupedBy', { defaultValue: 'Grouped by' })}>
          {source.dimensions.map(memberLabel).join(listJoiner)}
        </AnswerSourceRow>
      ) : null}
      <AnswerSourceRow label={t('chatbot.answerSource.filter', { defaultValue: 'Filter' })}>
        {dateRanges.length > 0 ? <AnswerSourceDateRanges dateRanges={dateRanges} /> : null}
        {runtimeFilter ? (
          <AnswerSourceFilter
            filter={runtimeFilter}
            names={{
              field: (name) => filterFields.get(name)?.label,
              // An option is listed only where the filter compares it as a stored value, on a
              // field that holds several too, so a listed one is no text of a `contains`.
              option: (name, operator, value) =>
                STORED_VALUE_OPERATORS.has(operator) || MEMBER_OPERATORS.has(operator)
                  ? filterFields.get(name)?.options?.find((o) => o.value === value)?.label
                  : undefined,
            }}
            continued={dateRanges.length > 0}
          />
        ) : dateRanges.length === 0 ? (
          <span data-testid="answer-source-no-added-filter">
            {t('chatbot.answerSource.noAddedFilter', {
              defaultValue: 'No filter added to the dataset definition',
            })}
          </span>
        ) : null}
      </AnswerSourceRow>
      <AnswerSourceScope scope={source.scope} />
    </dl>
  );
}

const isDatasetProvenance = (source: AnswerSource): source is DatasetProvenance =>
  'kind' in source && source.kind === 'dataset';

export interface AnswerSourceBlockProps {
  /**
   * The turn's lifted sources, one per tool that answered one, in call order:
   * an object query's `source` or `query_dataset`'s `provenance`.
   */
  sources: ReadonlyArray<{ key: string; source: AnswerSource }>;
  className?: string;
}

/** The turn's "How this was computed" block; draws nothing for a turn with no source. */
export function AnswerSourceBlock({ sources, className }: AnswerSourceBlockProps) {
  const { t } = useObjectTranslation();
  if (sources.length === 0) return null;
  return (
    <Collapsible
      className={cn('not-prose mb-4 text-xs', className)}
      data-testid="answer-source"
    >
      <CollapsibleTrigger className="group flex items-center gap-1.5 text-muted-foreground hover:text-foreground">
        <CalculatorIcon className="size-3.5" aria-hidden="true" />
        <span className="font-medium">
          {t('chatbot.answerSource.title', { defaultValue: 'How this was computed' })}
        </span>
        <ChevronDownIcon
          className="size-3.5 transition-transform group-data-[state=open]:rotate-180"
          aria-hidden="true"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-2 space-y-3 rounded-md border bg-muted/30 p-3">
        {sources.map(({ key, source }, i) => (
          <React.Fragment key={key}>
            {i > 0 ? <hr className="border-border/60" /> : null}
            {isDatasetProvenance(source) ? (
              <DatasetSourceSection source={source} />
            ) : (
              <AnswerSourceSection source={source} />
            )}
          </React.Fragment>
        ))}
      </CollapsibleContent>
    </Collapsible>
  );
}
