// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0144 "At build", ADR-0158 U7 R1] The AUTHORING-TIME leg of the
 * record-mode aggregate rule: the same two refusals the dataset compile makes
 * (`measure-record-mode-grouping.ts` in `@objectstack/service-analytics`),
 * made where the author is standing — `os validate`, `os build`, `os lint` and
 * the runtime dataset save (`422`). The compile leg is unchanged; this is the
 * save door's half of one rule.
 *
 * ## `measure-record-mode-ungrouped-refused`
 *
 * A dataset measure `sum` / `avg` / `min` / `max` over a bare field of the
 * dataset's object that is
 *
 * - a `currencyConfig.currencyMode: 'record'` amount, when the dataset declares
 *   no dimension whose `field` is the amount's `currencyField`; or
 * - a `unitConfig.unitMode: 'record'` quantity (on a `number`), when the
 *   dataset declares no dimension whose `field` is the quantity's `unitField`.
 *
 * Every query of such a measure must group by the code or unit field, and a
 * query can only group by a dimension the dataset declares, so the measure can
 * never answer. An amount whose `currencyField` is a `MASTER_DETAIL.CODE`
 * pointer (a dotted path to the parent's code) is refused whatever the dataset
 * declares: no grouping makes it one currency.
 *
 * ## `measure-derived-unit-mixed-refused`
 *
 * A derived `sum` / `difference` that combines a record-unit quantity with a
 * measure not in that same unit field (another record unit field, a `fixed`
 * unit, or a value that declares no unit). A `ratio` or `product`, a `count`
 * operand and an operand this rule cannot resolve are not judged. A derived
 * `sum` / `difference` operand resolves to its own operands' common unit
 * field, so a derived measure built on one is judged at the next level.
 *
 * ## Skips — the compile leg's "cannot answer, do not block"
 *
 * - A dataset whose `object` this stack does not define.
 * - A measure over a dotted path: the compile leg answers for the base object
 *   only, and this leg keeps its accept set, never a wider one.
 * - A field the object does not declare (`dataset-field-unknown`'s finding),
 *   or one that two packages' extensions tie on (registration order decides).
 *
 * ⛔ The verdicts are the compile leg's, in its words: change one, change both.
 */

import { objectsAsServed, recordsOf } from './object-graph.js';

/** Stable diagnostic id for a raw record-mode measure no declared dimension can group. */
export const MEASURE_RECORD_MODE_UNGROUPED_REFUSED = 'measure-record-mode-ungrouped-refused';

/** Stable diagnostic id for a derived sum or difference across units. */
export const MEASURE_DERIVED_UNIT_MIXED_REFUSED = 'measure-derived-unit-mixed-refused';

export interface DatasetRecordModeMeasureFinding {
  /**
   * Always `error`: the compile leg refuses the same dataset with
   * `400 DATASET_INVALID`, so an advisory here would only mean the author
   * hears about it later, from someone else's dashboard.
   */
  severity: 'error';
  rule: typeof MEASURE_RECORD_MODE_UNGROUPED_REFUSED | typeof MEASURE_DERIVED_UNIT_MIXED_REFUSED;
  /** e.g. `dataset "sales" › measure "total"`. */
  where: string;
  /** e.g. `datasets[0].measures[2].field` or `datasets[0].measures[3].derived`. */
  path: string;
  message: string;
  hint: string;
}

type AnyRec = Record<string, unknown>;

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);

const strName = (v: unknown): string | undefined =>
  typeof v === 'string' && v.length > 0 ? v : undefined;

/** The aggregates that read the amount or quantity itself (ADR-0144 Open item 10, ADR-0158 Open item 12). */
const VALUE_AGGREGATES: ReadonlySet<string> = new Set(['sum', 'avg', 'min', 'max']);

/** A field's record-mode declarations, as the analytics host relays them. */
interface RecordModes {
  codeField?: string;
  homeField?: string;
  unitField?: string;
}

function recordModesOf(def: AnyRec): RecordModes {
  const modes: RecordModes = {};
  const currency = def.currencyConfig;
  if (isRec(currency) && currency.currencyMode === 'record') {
    modes.codeField = strName(currency.currencyField);
    if (modes.codeField && isRec(currency.homeAmount)) modes.homeField = strName(currency.homeAmount.field);
  }
  const unit = def.unitConfig;
  if (def.type === 'number' && isRec(unit) && unit.unitMode === 'record') modes.unitField = strName(unit.unitField);
  return modes;
}

/** name → record modes, for every field the served object declares, tied fields left out. */
function fieldIndex(stack: unknown): Map<string, Map<string, RecordModes>> {
  const { objects, tied } = objectsAsServed(stack);
  const index = new Map<string, Map<string, RecordModes>>();
  for (const obj of objects) {
    const name = strName(obj.name);
    if (!name) continue;
    const fields = new Map<string, RecordModes>();
    const ties = tied.get(name);
    for (const def of recordsOf(obj.fields)) {
      const field = strName(def.name);
      if (field && !ties?.has(field)) fields.set(field, recordModesOf(def));
    }
    index.set(name, fields);
  }
  return index;
}

type ResolvedUnit = { readonly kind: 'record'; readonly unitField: string } | { readonly kind: 'none' };

const unitWords = (r: ResolvedUnit): string =>
  r.kind === 'record'
    ? `a quantity in each record's "${r.unitField}" (record unit)`
    : 'a value in no record unit (a `fixed` unit, or no unit declared)';

export function validateDatasetRecordModeMeasures(stack: unknown): DatasetRecordModeMeasureFinding[] {
  const findings: DatasetRecordModeMeasureFinding[] = [];
  if (!isRec(stack)) return findings;
  const datasets = recordsOf(stack.datasets);
  if (datasets.length === 0) return findings;
  const index = fieldIndex(stack);

  datasets.forEach((ds, di) => {
    const object = strName(ds.object);
    const fields = object ? index.get(object) : undefined;
    if (!object || !fields) return;
    const dsName = strName(ds.name) ?? `#${di}`;
    const grouped = new Set(recordsOf(ds.dimensions).flatMap((d) => strName(d.field) ?? []));
    const measures = recordsOf(ds.measures);

    /** The bare declared field a raw value aggregate reads, with its record modes. */
    const rawField = (m: AnyRec): { field: string; modes: RecordModes } | undefined => {
      if (m.derived !== undefined || m.duration !== undefined) return undefined;
      const field = strName(m.field);
      const aggregate = strName(m.aggregate);
      if (!field || field.includes('.') || !aggregate || !VALUE_AGGREGATES.has(aggregate)) return undefined;
      const modes = fields.get(field);
      return modes ? { field, modes } : undefined;
    };

    // ── measure-record-mode-ungrouped-refused ──
    measures.forEach((m, k) => {
      const raw = rawField(m);
      if (!raw) return;
      const { field, modes } = raw;
      const aggregate = strName(m.aggregate);
      const site = { where: `dataset "${dsName}" › measure "${strName(m.name) ?? `#${k}`}"`, path: `datasets[${di}].measures[${k}].field` };
      const { codeField, homeField, unitField } = modes;
      if (codeField !== undefined && (codeField.includes('.') || !grouped.has(codeField))) {
        const homeHint = homeField !== undefined
          ? `point the measure at "${homeField}", the home-currency amount of "${field}", for one total in the home currency`
          : `for one total in the home currency, declare \`currencyConfig.homeAmount\` on "${field}" and point the measure at its home field`;
        findings.push({
          severity: 'error',
          rule: MEASURE_RECORD_MODE_UNGROUPED_REFUSED,
          ...site,
          message: codeField.includes('.')
            ? `takes the ${aggregate} of "${field}", a record-currency amount whose currency is its parent's "${codeField}", `
              + 'which no dimension makes one currency, so every query of this measure is refused (400 DATASET_INVALID)'
            : `takes the ${aggregate} of "${field}", a record-currency amount whose currency is each record's "${codeField}", `
              + `and the dataset declares no dimension over "${codeField}", so every query of this measure is refused `
              + '(400 DATASET_INVALID)',
          hint: codeField.includes('.')
            ? `${homeHint.charAt(0).toUpperCase()}${homeHint.slice(1)}.`
            : `Add a dimension over "${codeField}" for one row per currency, or ${homeHint}.`,
        });
        return;
      }
      if (unitField !== undefined && !grouped.has(unitField)) {
        findings.push({
          severity: 'error',
          rule: MEASURE_RECORD_MODE_UNGROUPED_REFUSED,
          ...site,
          message:
            `takes the ${aggregate} of "${field}", a quantity whose unit is each record's "${unitField}" `
            + `(unitMode: 'record'), and the dataset declares no dimension over "${unitField}", so every query of `
            + 'this measure is refused (400 DATASET_INVALID)',
          hint: `Add a dimension over "${unitField}" to the dataset, for one row per unit.`,
        });
      }
    });

    // ── measure-derived-unit-mixed-refused ──
    const byName = new Map(measures.flatMap((m) => (strName(m.name) ? [[strName(m.name)!, m] as const] : [])));
    const adds = (m: AnyRec): boolean => isRec(m.derived) && (m.derived.op === 'sum' || m.derived.op === 'difference');
    const operandNames = (m: AnyRec): string[] =>
      isRec(m.derived) && Array.isArray(m.derived.of) ? m.derived.of.flatMap((n) => strName(n) ?? []) : [];
    const memo = new Map<string, ResolvedUnit | undefined>();
    const resolving = new Set<string>();
    const operandsOf = (m: AnyRec): Array<{ name: string; resolved: ResolvedUnit }> =>
      operandNames(m).flatMap((name) => {
        const operand = byName.get(name);
        const resolved = operand ? resolvedOf(name, operand) : undefined;
        return resolved ? [{ name, resolved }] : [];
      });
    const resolvedOf = (name: string, m: AnyRec): ResolvedUnit | undefined => {
      if (memo.has(name)) return memo.get(name);
      if (resolving.has(name)) return undefined;
      resolving.add(name);
      let r: ResolvedUnit | undefined;
      if (m.derived !== undefined) {
        if (adds(m)) {
          const units = operandsOf(m).map((o) => o.resolved);
          const records = new Set(units.flatMap((u) => (u.kind === 'record' ? [u.unitField] : [])));
          if (units.length > 0 && records.size === 0) r = { kind: 'none' };
          else if (records.size === 1 && units.every((u) => u.kind === 'record')) r = { kind: 'record', unitField: [...records][0]! };
        }
      } else {
        const raw = rawField(m);
        if (raw) r = raw.modes.unitField !== undefined ? { kind: 'record', unitField: raw.modes.unitField } : { kind: 'none' };
      }
      resolving.delete(name);
      memo.set(name, r);
      return r;
    };
    const differ = (a: ResolvedUnit, b: ResolvedUnit): boolean =>
      (a.kind === 'record' || b.kind === 'record')
      && !(a.kind === 'record' && b.kind === 'record' && a.unitField === b.unitField);

    measures.forEach((m, k) => {
      if (!adds(m)) return;
      const operands = operandsOf(m);
      const pair = operands.flatMap((a, i) => operands.slice(i + 1).map((b) => [a, b] as const))
        .find(([a, b]) => differ(a.resolved, b.resolved));
      if (!pair) return;
      const [first, other] = pair;
      const op = (m.derived as AnyRec).op as string;
      findings.push({
        severity: 'error',
        rule: MEASURE_DERIVED_UNIT_MIXED_REFUSED,
        where: `dataset "${dsName}" › measure "${strName(m.name) ?? `#${k}`}"`,
        path: `datasets[${di}].measures[${k}].derived`,
        message:
          `is a ${op} of measure "${first.name}", ${unitWords(first.resolved)}, and measure "${other.name}", `
          + `${unitWords(other.resolved)}, which is a number in no unit (400 DATASET_INVALID)`,
        hint: 'Derive it from measures over the same unit field, or drop the other operand.',
      });
    });
  });
  return findings;
}
