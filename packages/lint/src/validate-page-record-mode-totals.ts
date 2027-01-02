// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47978, ADR-0144 D6] A page block that totals amounts in each record's own
 * currency, or quantities in each record's own unit.
 *
 * | Rule                                    | Severity |
 * |-----------------------------------------|----------|
 * | `measure-record-mode-ungrouped-refused` | error    |
 *
 * `object-chart` and `object-metric` (`properties.aggregate`) and
 * `element:number` (`properties.aggregate` / `.field`) send their own aggregate
 * query, with no dataset between. The server refuses a `sum`, `avg`, `min` or
 * `max` of such a field unless the query groups by its code or unit field
 * (`400 INVALID_FIELD`), so the block shows an error each time the page opens.
 * The verdict is the dataset rule's, through {@link recordModeAggregateJudge},
 * which the react `<ObjectChart>` asks too.
 *
 * Each block is read on the object its renderer queries
 * ({@link blockObjectBinding}). An `element:number` takes no grouping, so it is
 * refused whatever else it says.
 *
 * Not judged: an `object-chart` with a `dataset`, whose rows are drawn instead,
 * or with rows of its own; a `groupBy` written as a list; an object this stack does not define; a field
 * reached by a path; a page whose `source` is the page (`kind: 'html'` and
 * `'react'`).
 */

import { recordsOf } from './object-graph.js';
import { walkPageComponents, type AnyRec, type WalkedComponent } from './page-walk.js';
import {
  recordModeAggregateJudge,
  type MEASURE_RECORD_MODE_UNGROUPED_REFUSED,
  type RecordModeAggregateQuery,
} from './validate-dataset-record-mode-measures.js';
import { blockObjectBinding } from './validate-page-field-bindings.js';

export interface PageRecordModeTotalFinding {
  severity: 'error';
  rule: typeof MEASURE_RECORD_MODE_UNGROUPED_REFUSED;
  /** e.g. `page "billing" · object-metric`. */
  where: string;
  /** The aggregated field, e.g. `pages[0].regions[0].components[1].properties.aggregate.field`. */
  path: string;
  message: string;
  hint: string;
}

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);
const strName = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);

/** The aggregate query a block sends, what to call it, and the key that names its field. */
interface BlockTotal {
  query: Omit<RecordModeAggregateQuery, 'object'>;
  subject: string;
  /** Relative to the component. */
  key: string;
}

function blockTotalOf(type: string, props: AnyRec): BlockTotal | undefined {
  if (type === 'element:number') {
    const fn = strName(props.aggregate);
    return fn === undefined ? undefined : {
      query: { function: fn, field: strName(props.field), groupBy: [], oneFigure: true },
      subject: 'the number',
      key: '.properties.field',
    };
  }
  const metric = type === 'object-metric';
  if (!metric && (type !== 'object-chart' || strName(props.dataset))) return undefined;
  const aggregate = props.aggregate;
  const fn = isRec(aggregate) ? strName(aggregate.function) : undefined;
  if (!isRec(aggregate) || fn === undefined) return undefined;
  const { groupBy } = aggregate;
  // A list is no shape either block takes; what it meant to group by is not guessed.
  if (Array.isArray(groupBy)) return undefined;
  const by = strName(groupBy) ?? (isRec(groupBy) ? strName(groupBy.field) : undefined);
  return {
    query: {
      function: fn, field: strName(aggregate.field), groupBy: by === undefined ? [] : [by], groupByNode: isRec(groupBy), oneFigure: metric,
    },
    subject: metric ? 'the metric\'s aggregate' : 'the chart\'s aggregate',
    key: '.properties.aggregate.field',
  };
}

/** Refuse every page block whose own query adds amounts in different currencies or quantities in different units. */
export function validatePageRecordModeTotals(stack: AnyRec): PageRecordModeTotalFinding[] {
  const findings: PageRecordModeTotalFinding[] = [];
  if (!isRec(stack)) return findings;
  let judge: ReturnType<typeof recordModeAggregateJudge> | undefined;

  const judgeBlock = ({ component, path }: WalkedComponent, pageName: string): void => {
    const type = strName(component.type);
    if (type === undefined || !isRec(component.properties)) return;
    const total = blockTotalOf(type, component.properties);
    if (!total) return;
    const object = blockObjectBinding(type, component.properties, isRec(component.dataSource) ? component.dataSource : undefined)?.object;
    if (object === undefined) return;
    judge ??= recordModeAggregateJudge(stack);
    const refusal = judge({ object, ...total.query });
    if (!refusal) return;
    findings.push({
      severity: 'error',
      rule: refusal.rule,
      where: `page "${pageName}" · ${type}`,
      path: `${path}${total.key}`,
      message: `${total.subject} ${refusal.message}`,
      hint: refusal.hint,
    });
  };

  for (const [pi, page] of recordsOf(stack.pages).entries()) {
    const pageName = strName(page.name) ?? `#${pi}`;
    for (const walked of walkPageComponents(page, `pages[${pi}]`)) judgeBlock(walked, pageName);
  }
  return findings;
}
