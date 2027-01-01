// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A narrowing of a navigation entry's accept set, no key removed. No D2
// conversion: which value the condition or parameter should hold is the
// author's decision.
export const entry: SemanticMigration = {
  id: 'nav-item-filters-params-data-refused',
  surface:
    "a `{data}` in a value of an `object` navigation entry's `filters`, or in a top-level string value of a `page` "
    + "navigation entry's `params`, in an app's `navigation`, an area's `navigation`, the `children` of any entry at any "
    + "depth, or a package's `navigationContributions[].items`",
  replacement:
    'Write a literal value, `{current_user_id}`, `{current_org_id}`, or a context selector\'s `{ID}`; or remove the key. '
    + '⛔ Adding a `dataSource` to the entry does not help: only `recordId` reads `{data}`. An entry that read a context '
    + 'selector named `data` writes that selector\'s new id instead (see `app-context-selector-id-data-reserved`).',
  reason:
    '`{data}` never has a value in these two places, with or without a `dataSource` on the entry. The entry parsed and '
    + "passed `os validate`; the console dropped the condition and opened the object's whole list, or opened the page "
    + 'without the parameter, with the author told nothing. Now refused at the value\'s own key. Not convertible: only the '
    + 'author knows which records the entry was meant to show.',
  acceptanceCriteria:
    'No `object` navigation entry writes `{data}` in `filters`, no `page` navigation entry writes it in a top-level '
    + '`params` string, and `os validate` reports no `custom` issue at a navigation entry\'s `filters` or `params`. Every '
    + 'other value, a `{data}` nested inside a `params` object, and the params of `component` and `action` entries parse '
    + 'byte-identically to before. Census at the time of the change: no authored navigation entry in this repository or in '
    + 'HotCRM is refused.',
  // No `relevantWhen`, for the reason `nav-item-record-id-data-needs-data-source`
  // gives: an entry can sit in a package's `manifest.navigationContributions`,
  // which the `stack-declares` vocabulary cannot name.
};
