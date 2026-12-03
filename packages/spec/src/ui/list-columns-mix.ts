// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The refusal for a `columns` array that mixes the two spellings, shared by the
// three declarations of one key: the list view's `columns` (`view.zod.ts`), the
// list page's own `interfaceConfig.columns` (`page.zod.ts`) and the
// `record:related_list` `columns` prop (`component.zod.ts`). All three declare
// the same exclusive `z.union([z.array(z.string()), z.array(ListColumnSchema)])`.
//
// Reached by relative import only, and deliberately NOT re-exported from
// `ui/index.ts` (which `export *`s the three zod files): sharing one sentence
// between three declarations is no reason to publish it.
//
// Declared with `//` on purpose — the `LIST_VIEW_EXPORT_PDF_RETIRED` placement
// note applies: build-docs takes a file's first JSDoc per exported symbol, and
// this module-local constant needs no doc page.
//
// The two arms of `columns` are EXCLUSIVE and stay so: objectui's grid, its
// column spelling diagnostics and the Studio column inspectors all read the
// whole array in the spelling of its FIRST entry, so a mixed array accepted
// here would have its other-spelling entries dropped or misread downstream (a
// list page hands its own `columns` to that same grid). What was wrong was the
// refusal: zod folds a failed union into a bare `Invalid input`, and the wire
// mapper then surfaced one branch's `columns.0: expected string, received
// object` — a sentence that reads as if column objects were illegal, which
// costs an AI author a wasted round. With this message the union's own head
// says what is wrong and how to repair it, and the wire mappers keep a head
// that carries the schema's own sentence.
const LIST_VIEW_COLUMNS_MIXED =
  '`columns` mixes field-name strings and column objects, and one list takes one spelling: '
  + "either every entry is a field name (`['name', 'amount']`) or every entry is a column object "
  + "(`[{ field: 'name' }, { field: 'amount', width: 120 }]`). To configure some columns, write "
  + "the plain ones as objects too: `'name'` becomes `{ field: 'name' }`.";

/**
 * The `columns` union's own error: {@link LIST_VIEW_COLUMNS_MIXED} when the
 * authored array holds at least one string AND at least one object entry,
 * otherwise `undefined`, so every other failure keeps zod's default message
 * with the branch detail nested beneath it (the same contract as
 * `exportOptionsPdfUnionError`). It names a mix only; it never changes which
 * arrays parse.
 */
export const listViewColumnsUnionError = (issue: { input?: unknown }): string | undefined => {
  const input = issue.input;
  if (!Array.isArray(input)) return undefined;
  const hasName = input.some((entry) => typeof entry === 'string');
  const hasObject = input.some((entry) => typeof entry === 'object' && entry !== null && !Array.isArray(entry));
  return hasName && hasObject ? LIST_VIEW_COLUMNS_MIXED : undefined;
};
