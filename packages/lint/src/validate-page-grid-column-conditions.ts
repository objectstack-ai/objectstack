// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46579] The conditions of a line grid's columns when a page writes them.
 *
 * | Rule                                 | Severity |
 * |--------------------------------------|----------|
 * | `page-grid-column-condition-invalid` | error    |
 *
 * The same column shape (`InlineGridColumnSchema`) stands on an object's field
 * group (`formColumns`) and in two page blocks: `record:line_items` `columns`
 * and each `details[]` entry of an `object-master-detail-form`. A condition the
 * grid cannot evaluate falls back in silence: the column shows, the cell is not
 * locked, not marked as required. `validateStackExpressions` says so
 * for the field group; this rule says the same, in the same words, for a page.
 *
 * What a condition may read is `grid-column-condition-reads.ts`'s decision.
 * What it leaves over (syntax, an unknown function, a working-day call) is the
 * shared validator's, as on the field group. Size is
 * `validatePagePredicateBounds`'s, which reads every CEL slot of a block.
 *
 * The header is the object the block saves the lines under: `parentObject`, or
 * the object the block inherits, for `record:line_items`; `objectName` for the
 * form. [#47896] The line is the block's or the entry's `childObject`. An object
 * this stack does not declare has unknown fields, so only the root is judged.
 *
 * Not judged: a `grid` field of an `object-form`. The form hands that grid no
 * header, so no `parent` read works there and the sentences here would send
 * the author to one. Nor the `subforms` of an `<ObjectForm>` in a page source.
 */

import { validateExpression } from '@objectstack/formula';
import { gridColumnCellWhenIssue, gridColumnVisibleWhenIssue, gridLineFields, GRID_COLUMN_CELL_SLOTS } from './grid-column-condition-reads.js';
import { recordsOf } from './object-graph.js';
import { walkPageComponents, type AnyRec, type WalkedComponent } from './page-walk.js';
import { celSourceOf, gridColumnHeadersOf } from './validate-expressions.js';
import { blockObjectBinding } from './validate-page-field-bindings.js';
import { workingDayElsewhereMessage } from './validate-working-day-sites.js';

export const PAGE_GRID_COLUMN_CONDITION_INVALID = 'page-grid-column-condition-invalid';

export interface PageGridColumnConditionFinding {
  severity: 'error';
  rule: typeof PAGE_GRID_COLUMN_CONDITION_INVALID;
  /** e.g. `page "invoice_detail" · record:line_items · column 'shelf' visibleWhen`. */
  where: string;
  /** The predicate itself, e.g. `pages[0].regions[0].components[0].properties.columns[1].visibleWhen`. */
  path: string;
  message: string;
  hint: string;
}

const HINT = {
  visibleWhen: 'Read only fields of the header record, as `parent.<field>`',
  readonlyWhen: 'Read only the line (`record.<field>`) and the header (`parent.<field>`)',
  requiredWhen: 'Read only the line (`record.<field>`) and the header (`parent.<field>`)',
} as const;

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);
const strName = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);

/** One list of grid columns a block writes. */
interface ColumnList {
  columns: unknown;
  /** Config path of the list. */
  path: string;
  /** Empty, or the detail entry the list is written in. */
  within: string;
  header: string | undefined;
  /** The object its lines are records of. */
  child: string | undefined;
}

function columnListsOf({ component, path, inheritedObject }: WalkedComponent): ColumnList[] {
  const props = component.properties;
  if (!isRec(props)) return [];
  if (component.type === 'record:line_items') {
    return [{
      columns: props.columns, path: `${path}.properties.columns`, within: '',
      header: strName(props.parentObject) ?? inheritedObject, child: strName(props.childObject),
    }];
  }
  if (component.type !== 'object-master-detail-form' || !Array.isArray(props.details)) return [];
  const dataSource = isRec(component.dataSource) ? component.dataSource : undefined;
  const header = blockObjectBinding(component.type, props, dataSource)?.object;
  return props.details.flatMap((detail: unknown, i: number) => (isRec(detail)
    ? [{
      columns: detail.columns, path: `${path}.properties.details[${i}].columns`,
      within: ` · detail '${strName(detail.childObject) ?? i}'`, header, child: strName(detail.childObject),
    }]
    : []));
}

/** What the shared validator refuses in a condition whose roots are all bound. */
function otherRefusal(raw: unknown): string | undefined {
  const { errors } = validateExpression('predicate', raw as string | { dialect?: string; source?: string }, { scope: 'record' });
  return errors.find((e) => e.code !== 'cel-too-large')?.message ?? workingDayElsewhereMessage(raw);
}

/** Refuse every condition of a page-written line grid column that the grid cannot evaluate. */
export function validatePageGridColumnConditions(stack: AnyRec): PageGridColumnConditionFinding[] {
  const findings: PageGridColumnConditionFinding[] = [];
  if (!isRec(stack)) return findings;
  let headerOf: ReturnType<typeof gridColumnHeadersOf> | undefined;

  for (const [pi, page] of recordsOf(stack.pages).entries()) {
    const pageName = strName(page.name) ?? `pages[${pi}]`;
    for (const walked of walkPageComponents(page, `pages[${pi}]`)) {
      for (const list of columnListsOf(walked)) {
        if (!Array.isArray(list.columns)) continue;
        for (const [ci, column] of list.columns.entries()) {
          if (!isRec(column)) continue;
          for (const slot of ['visibleWhen', ...GRID_COLUMN_CELL_SLOTS] as const) {
            const raw = column[slot];
            if (raw == null) continue;
            const source = celSourceOf(raw);
            headerOf ??= gridColumnHeadersOf(stack);
            const header = headerOf(list.header);
            const message = (source && (slot === 'visibleWhen'
              ? gridColumnVisibleWhenIssue(source, header)
              : gridColumnCellWhenIssue(slot, source, {
                line: { name: list.child, fields: gridLineFields(headerOf(list.child).fields, recordsOf(list.columns)) },
                header,
              }))) || otherRefusal(raw);
            if (!message) continue;
            findings.push({
              severity: 'error',
              rule: PAGE_GRID_COLUMN_CONDITION_INVALID,
              where: `page "${pageName}" · ${String(walked.component.type)}${list.within} · column '${strName(column.name) ?? ci}' ${slot}`,
              path: `${list.path}[${ci}].${slot}`,
              message,
              hint: HINT[slot],
            });
          }
        }
      }
    }
  }
  return findings;
}
