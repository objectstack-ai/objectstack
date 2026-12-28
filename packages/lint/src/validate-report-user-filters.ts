// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0021 — semantic layer] Every dimension a report's `userFilters` names is
 * one the bound dataset declares, and reads a field that points to records
 * (#46446).
 *
 * `ReportSchema.userFilters` is `{ dimensions: [...] }`: one record picker per
 * name, above the report. The schema parses a report WITHOUT its dataset, so it
 * can check only the shape; what each name reads is a question about the
 * dataset and its objects, and it is answered here, beside
 * `validate-report-date-range.ts`, which resolves the same report the same way.
 *
 * ## The two verdicts, both `error`
 *
 *  - `report-user-filter-dimension-unknown` — the name is no dimension of the
 *    bound dataset, so there is no field to filter.
 *  - `report-user-filter-dimension-not-reference` — the dimension's field
 *    points to no records (it is a text, a choice, a date, a number, or the
 *    record's own `id`), so there is no record to pick.
 *
 * Both are errors because the renderer has no control to draw for either: the
 * report would open without the filter its author declared, and nothing on the
 * page would say so.
 *
 * ## Not judged here
 *
 *  - A report whose `dataset` resolves to nothing: `chart-dataset-unknown`
 *    owns that, once.
 *  - A dimension whose field path does not resolve, or whose object this stack
 *    does not carry: the dataset's own field-reference rule owns the first, and
 *    the second is not known here. A field two packages declare at one priority
 *    is left alone too: which definition is served is not decided here.
 *  - A `joined` report: `ReportSchema` refuses `userFilters` on it and on a
 *    block, so there is no binding to resolve.
 *  - The shape, and a name written twice: the schema's. An empty name is refused
 *    by both, because it is also no dimension of the dataset.
 */

import {
  indexServedObjectGraph,
  listNames,
  recordsOf,
  RELATIONSHIP_FIELD_TYPES,
  resolveFieldPath,
  suggestName,
} from './object-graph.js';
import type { ObjectGraph } from './object-graph.js';
import type { AnyRec } from './page-walk.js';
import { indexResolvableDatasets } from './validate-widget-bindings.js';

export const REPORT_USER_FILTER_DIMENSION_UNKNOWN = 'report-user-filter-dimension-unknown';
export const REPORT_USER_FILTER_DIMENSION_NOT_REFERENCE = 'report-user-filter-dimension-not-reference';

export interface ReportUserFilterFinding {
  severity: 'error';
  /** Diagnostic rule id. */
  rule: string;
  /** Human-readable location, e.g. `report "stock" · userFilters`. */
  where: string;
  /** Config path, e.g. `reports[2].userFilters.dimensions[0]`. */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
}

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * The type of the field a dimension reads, or `undefined` when this stack
 * cannot say. A dimension with no `field` reads the field of its own name. The
 * primary key is on every object and no definition describes it, so `id` is
 * answered here: it is the record's own key and points to no other record. Not
 * behind a hop that does not resolve: that path is the dataset rule's to report.
 */
function dimensionFieldType(graph: ObjectGraph, dataset: AnyRec, dimension: AnyRec): string | undefined {
  const path = strName(dimension.field) ?? strName(dimension.name);
  const verdict = path ? resolveFieldPath(graph, strName(dataset.object), path) : undefined;
  if (verdict?.kind.startsWith('hop-')) return undefined;
  const type = verdict?.kind === 'ok' ? verdict.meta?.type : undefined;
  return type ?? (path?.split('.').pop() === 'id' ? 'id' : undefined);
}

export function validateReportUserFilters(stack: AnyRec): ReportUserFilterFinding[] {
  const findings: ReportUserFilterFinding[] = [];
  if (!stack || typeof stack !== 'object') return findings;

  const reports = recordsOf(stack.reports);
  if (!reports.some((r) => isRec(r.userFilters))) return findings;
  const datasets = indexResolvableDatasets(stack);
  const graph = indexServedObjectGraph(stack, { tied: 'drop' });

  for (let ri = 0; ri < reports.length; ri++) {
    const report = reports[ri];
    if (report.type === 'joined' || !isRec(report.userFilters)) continue;
    const named = report.userFilters.dimensions;
    const dsName = strName(report.dataset);
    const dataset = dsName ? datasets.get(dsName) : undefined;
    // Unbound or unresolvable: the shape rule and `chart-dataset-unknown` own it.
    if (!Array.isArray(named) || !dsName || !dataset) continue;

    const dimensions = new Map<string, AnyRec>();
    for (const d of recordsOf(dataset.dimensions)) {
      const name = strName(d.name);
      if (name) dimensions.set(name, d);
    }
    const pointing = [...dimensions]
      .filter(([, d]) => RELATIONSHIP_FIELD_TYPES.has(dimensionFieldType(graph, dataset, d) ?? ''))
      .map(([name]) => name);
    const where = `report "${strName(report.name) ?? `#${ri}`}" · userFilters`;

    named.forEach((entry, di) => {
      if (typeof entry !== 'string') return;
      const name = entry;
      const path = `reports[${ri}].userFilters.dimensions[${di}]`;
      const dimension = dimensions.get(name);
      if (!dimension) {
        findings.push({
          severity: 'error',
          rule: REPORT_USER_FILTER_DIMENSION_UNKNOWN,
          where,
          path,
          message: `"${name}" is not a dimension of dataset "${dsName}", so the reader gets no filter for it.`,
          hint:
            `Name a dimension of "${dsName}" that points to records (${listNames(pointing)}), or declare one ` +
            `over the field to filter by; it need not be in \`rows\` or \`columns\`.` +
            suggestName(name, dimensions.keys()),
        });
        return;
      }
      const type = dimensionFieldType(graph, dataset, dimension);
      if (type === undefined || RELATIONSHIP_FIELD_TYPES.has(type)) return;
      findings.push({
        severity: 'error',
        rule: REPORT_USER_FILTER_DIMENSION_NOT_REFERENCE,
        where,
        path,
        message: `dimension "${name}" of dataset "${dsName}" reads ${type === 'id' ? "the record's own \`id\`" : `a \`${type}\` field`}, which points to no records to pick from.`,
        hint:
          `Name a dimension over a lookup, master_detail, tree or user field (${listNames(pointing)}). ` +
          `A period is the report's \`dateRange\`; a fixed condition is its \`runtimeFilter\`.`,
      });
    });
  }

  return findings;
}
