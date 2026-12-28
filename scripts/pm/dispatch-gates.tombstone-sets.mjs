// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * dispatch-gates.tombstone-sets — does a change set move a TOMBSTONE set the protocol's unauthorable-columns test
 * holds whole? A sibling module of `dispatch-gates.mjs` (`.claude/agents/os-dev.md`: a new concern in a file over
 * 1,000 lines goes to a sibling module). That file owns the declaration locator (`declaredLiteralSpan`), the two blob
 * readers (the merge base and the working tree) and the change-kind row this answers for (`served-row-key-set` in
 * `dispatch-gates.data.mjs`); the cases live in `dispatch-gates.self-test.mjs`. No entrypoint: nothing runs on
 * import. ⛔ This file never imports `dispatch-gates.mjs`, which imports it: the locator and the readers are handed in.
 *
 * ## Why a second reader
 *
 * A key retired IN PLACE keeps its name and changes only its value (`foo: z.string()` becomes `foo: retiredKey(…)`),
 * so no key set moves and the key-set reader (`changesServedKeySet`) derives nothing. The test still goes red: the
 * served payload drops a tombstone, so its list of live columns is one short and its list of what the strip removed
 * from `dashboard` is one long. This reader compares the set of tombstoned members instead.
 *
 * ## What is read, and what is not
 *
 * One row per declaration whose tombstones the test holds whole: the `page.regions[].components` row, and every shape
 * `dashboard` serves, in whichever file it is declared, because the test spells the columns removed from `dashboard`
 * as one closed list at every depth. Each row reads the members of its literal AT ANY DEPTH whose value is a
 * `retiredKey(…)` call, so an inline nested object needs no row of its own. The chart axis and the chart series have
 * none: `DashboardWidgetChartConfigSchema` retires `xAxis`, `yAxis` and `series` whole, so nothing inside them is
 * served by `dashboard`. Not read: a tombstone returned by a helper of another name. The self-test holds the rows to
 * the live files twice: every schema a `dashboard` row names is a row itself or a named leaf, and every tombstone
 * declared in a file `dashboard` serves whole is read by a row.
 */

import { maskCommentsAndLiterals } from '../js-comment-mask.mjs';

const DASHBOARD = 'packages/spec/src/ui/dashboard.zod.ts';
const CHART = 'packages/spec/src/ui/chart.zod.ts';
const VIEW = 'packages/spec/src/ui/view.zod.ts';
const OVERRIDE = 'packages/spec/src/kernel/override-declaration.zod.ts';

/** The declarations, addressed as a `SERVED_KEY_SET_DECLARATIONS` row addresses one (`declares`, `call`, `argument`). */
export const TOMBSTONE_SET_DECLARATIONS = Object.freeze([
  Object.freeze({ path: 'packages/spec/src/ui/page.zod.ts', declares: 'PageComponentSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ path: DASHBOARD, declares: 'DashboardSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ path: DASHBOARD, declares: 'DashboardHeaderSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ path: DASHBOARD, declares: 'DashboardHeaderActionSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ path: DASHBOARD, declares: 'GlobalFilterSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ path: DASHBOARD, declares: 'GlobalFilterOptionsFromSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ path: DASHBOARD, declares: 'DashboardWidgetSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ path: DASHBOARD, declares: 'DashboardWidgetOptionsSchema', call: 'z.object', argument: 0 }),
  Object.freeze({ path: DASHBOARD, declares: 'DashboardWidgetChartConfigSchema', call: 'extend', argument: 0 }),
  Object.freeze({ path: CHART, declares: 'ChartConfigSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ path: CHART, declares: 'ChartAnnotationSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ path: CHART, declares: 'ChartInteractionSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ path: VIEW, declares: 'EmptyStateSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ path: VIEW, declares: 'emptyStateLinkSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ path: 'packages/spec/src/data/filter.zod.ts', declares: 'FilterConditionSchema', call: 'z.object', argument: 0 }),
  Object.freeze({ path: 'packages/spec/src/shared/protection.zod.ts', declares: 'ProtectionSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ path: 'packages/spec/src/kernel/metadata-protection.zod.ts', declares: 'MetadataProtectionFields', call: null, argument: 0 }),
  Object.freeze({ path: OVERRIDE, declares: 'OverrideDeclarationSchema', call: 'strictObject', argument: 1 }),
  Object.freeze({ path: OVERRIDE, declares: 'OverrideDeclarationFields', call: null, argument: 0 }),
]);

/** A member, plain or quoted, whose value is a `retiredKey(…)` call. Read over masked text, so prose never matches. */
const TOMBSTONED_MEMBER = /([A-Za-z_$][\w$]*|'[^']*'|"[^"]*")\s*:\s*retiredKey\s*\(/g;

/**
 * The names of the tombstoned members one row's literal declares, at any depth, sorted, a name declared at two depths
 * listed twice. Null when the declaration is not where the row says it is. Pure.
 *
 * @param {string} source
 * @param {{ declares: string, call: string, argument: number }} row
 * @param {(masked: string, row: object) => { open: number, close: number }|null} literalSpan
 */
export function tombstonedMembers(source, row, literalSpan) {
  const masked = maskCommentsAndLiterals(source);
  const span = literalSpan(masked, row);
  if (span === null) return null;
  // The mask keeps every offset and blanks a quoted name's content, so the name is read back from the source.
  return [...masked.slice(span.open, span.close).matchAll(TOMBSTONED_MEMBER)]
    .map((m) => source.slice(span.open + m.index, span.open + m.index + m[1].length).replace(/^(['"])(.*)\1$/, '$2'))
    .sort();
}

/**
 * Does the change to `path` move a tombstone set a row reads? Judged as `changesServedKeySet` judges a key set: an
 * unchanged file derives nothing, and a side that is missing or a declaration that is not where the row says it is
 * derives, because a reader that lost its place must read wide.
 *
 * @param {string} path repo-relative
 * @param {{ readHead: (rel: string) => string|null, readBase: (rel: string) => string|null,
 *           literalSpan: (masked: string, row: object) => { open: number, close: number }|null,
 *           declarations?: typeof TOMBSTONE_SET_DECLARATIONS }} io
 */
export function changesTombstoneSet(path, { readHead, readBase, literalSpan, declarations = TOMBSTONE_SET_DECLARATIONS }) {
  const rel = path.replace(/^\.\//, '');
  const rows = declarations.filter((d) => d.path === rel);
  if (rows.length === 0) return false;
  const head = readHead(rel) ?? null;
  const base = readBase(rel) ?? null;
  if (head === base) return false;
  if (head === null || base === null) return true;
  return rows.some((row) => {
    const after = tombstonedMembers(head, row, literalSpan);
    const before = tombstonedMembers(base, row, literalSpan);
    return after === null || before === null || after.join('\n') !== before.join('\n');
  });
}
