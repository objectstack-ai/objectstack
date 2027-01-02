// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #47847. Notice only: no key is removed and no D2 conversion exists, because
// which condition the author meant is a choice only they can make.
export const entry: SemanticMigration = {
  id: 'page-tab-condition-never-evaluates-refused',
  surface:
    'A condition inside a page component\'s `properties` that the engine refuses on every evaluation: it is not valid '
    + 'CEL (`record.a >`), calls a function the engine does not register (`nope(1) > 2`), gives `has()` something '
    + 'other than a field selection, or mixes value types that never fit together (`1 + "x" > 2`, `record.?a > 1`). '
    + 'On one tab of a `page:tabs` (`items[].visibleWhen`) it is refused with the ids a component\'s own `visibleWhen` '
    + 'has: `visibility-predicate-syntax`, `visibility-predicate-unknown-function`, `visibility-predicate-has-argument`, '
    + '`visibility-predicate-type-fault`. On the other slots it is `page-predicate-never-evaluates`: `visible` of a '
    + '`record:alert`; `visible` and `disabled` of an `action:*` block and its members; `visible` of a parameter of an '
    + '`element:button`\'s `action`, and `visibleWhen` of that parameter\'s options; `conditionalFormatting[].condition` '
    + 'of an `object-grid`, `list-view` or `object-kanban`; `bulkActionDefs[].visible` of an `object-grid` or '
    + '`list-view`; the `visibleWhen`, `readonlyWhen` and `requiredWhen` of the sections, inline fields, inline options '
    + 'and inline grid columns of an `object-form` or an `object-master-detail-form`. Judged by '
    + '`os validate` / `lint` / `build` and when a page is saved or published',
  replacement:
    'Write a condition that evaluates: CEL operators (`==`, `&&`, `||`, `!`), a registered function, values of one '
    + 'type. For a field that may be missing, write `has(record.total) && record.total != null && record.total > 1` in '
    + 'place of `record.?total > 1`. To show the tab or block to everyone, leave the condition out',
  reason:
    'The console hides a tab whose condition cannot be evaluated from every viewer, its author included, and the other '
    + 'conditions fell back to a fixed answer. Nothing said so when the page was saved. Only what is certain from the '
    + 'text is refused: a name or a value that depends on the record or the viewer is not, and a text that holds `${` '
    + 'is not judged. Stored pages are not rewritten or refused at boot; the next save or publish of a page that '
    + 'carries such a condition is refused with the fix named.',
  acceptanceCriteria:
    'os validate reports no visibility-predicate-* and no page-predicate-never-evaluates error; a save or publish of '
    + 'every page the package carries succeeds, and each tab shows for the viewers and records its condition names.',
  relevantWhen: { kind: 'stack-declares', keys: ['pages'] },
};
