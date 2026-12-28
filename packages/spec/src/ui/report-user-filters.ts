// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The filters a report hands to its reader: `ReportSchema.userFilters`
 * (#46446).
 *
 * Under the name a list view and a page already use for the same thing
 * (`UserFiltersSchema`, `./view.zod.ts`): the author exposes what may be
 * filtered, the reader combines it, and the choice is never written back as
 * metadata. Two differences, both on purpose:
 *
 * - The list is `dimensions`, not `fields`. A report selects by the names its
 *   dataset declares (ADR-0021), and a dimension carries its own relationship
 *   path, so `item_group` over `item.item_group` needs no new grammar.
 *   `dateRange.dimension` beside it draws the same line.
 * - There is no `element`, no preset tab and no per-entry option: every control
 *   is one record picker, labelled as the dimension is.
 *
 * A module of its own, and outside the `ui` barrel, as
 * `./list-view-export-options.ts` is.
 */

import { z } from 'zod';
import { closedObject, strictObjectError } from '../shared/strict-object';

/** The right form, spelled once: every refusal below ends on it. */
const REPORT_USER_FILTERS_FORM =
  "Write `userFilters: { dimensions: ['warehouse', 'item'] }`, naming dimensions of the report's dataset.";

const REPORT_USER_FILTERS_ARRAY_FORM =
  `A report's \`userFilters\` is an object, and a bare list was given. ${REPORT_USER_FILTERS_FORM}`;

const REPORT_USER_FILTERS_FIELDS_KEY =
  `\`fields\` is how a list view or a page names its filters; a report names dimensions of its dataset. ${REPORT_USER_FILTERS_FORM}`;

/** A list view's other members, which a report's filters have no use for. */
const listOnlyMember = (key: string): string =>
  `\`${key}\` is a member of a list view's or a page's \`userFilters\`; on a report each named dimension is `
  + `one record picker and nothing else is configured. Delete it. ${REPORT_USER_FILTERS_FORM}`;

const REPORT_USER_FILTERS_SHAPE = {
  dimensions: z.array(z.string()).describe(
    'Dataset dimension names the reader may filter by, in the order the controls stand; each reads a field that '
    + 'points to records (lookup, master_detail, tree or user) and need not be in `rows` or `columns`',
  ),
};

const reportUserFiltersUnknownKeyError = strictObjectError({
  surface: 'these report user filters',
  history: 'Declared closed from its first day: an unrecognized key is refused, never dropped.',
  aliases: { dimension: 'dimensions', filters: 'dimensions', by: 'dimensions' },
  guidance: {
    fields: REPORT_USER_FILTERS_FIELDS_KEY,
    element: listOnlyMember('element'),
    tabs: listOnlyMember('tabs'),
    showAllRecords: listOnlyMember('showAllRecords'),
    allowAddTab: listOnlyMember('allowAddTab'),
  },
}, REPORT_USER_FILTERS_SHAPE);

/**
 * `ReportSchema.userFilters`. The report's TSDoc states what a choice does;
 * this shape checks only itself. Whether a name is a dimension of the bound
 * dataset, and whether that dimension points to records, is judged by the
 * `@objectstack/lint` rule `validate-report-user-filters.ts`.
 */
export const ReportUserFiltersSchema = closedObject(z.object(REPORT_USER_FILTERS_SHAPE, {
  error: Object.assign(
    (issue: Parameters<z.core.$ZodErrorMap>[0]) => (
      issue.code === 'invalid_type' && Array.isArray(issue.input)
        ? REPORT_USER_FILTERS_ARRAY_FORM
        : reportUserFiltersUnknownKeyError(issue)
    ),
    { prime: () => (reportUserFiltersUnknownKeyError as { prime?: () => void }).prime?.() },
  ),
}).strict());

/**
 * Refuse an empty name, which draws nothing, and a dimension named twice: the
 * second control would filter the same column as the first, and the two choices
 * would have to agree. Asked by `ReportSchema`'s refinement, so the shape above
 * stays a plain object.
 */
export function checkReportUserFilters(
  r: { userFilters?: { dimensions?: string[] } },
  ctx: z.RefinementCtx,
): void {
  const seen = new Set<string>();
  r.userFilters?.dimensions?.forEach((name, i) => {
    if (name === '') {
      ctx.addIssue({
        code: 'custom',
        message: `\`userFilters\` holds an empty name, which draws no control. Name a dimension there, or delete the entry.`,
        path: ['userFilters', 'dimensions', i],
      });
      return;
    }
    if (seen.has(name)) {
      ctx.addIssue({
        code: 'custom',
        message: `\`userFilters\` names the dimension \`${name}\` twice. Name each dimension once: it is one control.`,
        path: ['userFilters', 'dimensions', i],
      });
    }
    seen.add(name);
  });
}
