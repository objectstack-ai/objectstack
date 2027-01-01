// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A narrowing of one value of one key. No D2 conversion: the new id is the
// author's to choose, and every navigation entry that reads the old one, a
// contribution of another package included, has to follow it.
export const entry: SemanticMigration = {
  id: 'app-context-selector-id-data-reserved',
  surface: "app.contextSelectors[].id — a context selector whose `id` is `data`",
  replacement:
    'Give the selector another snake_case id, such as `active_data`, and write the new id wherever a navigation entry '
    + 'reads the selector\'s value: `{data}` becomes `{active_data}` in `recordId`, in `filters` values and in `params` '
    + 'values. ⛔ Leave `{data}` as it is in the `recordId` of an entry that declares its own `dataSource`. In an `object` '
    + 'entry\'s `filters` and a `page` entry\'s `params` it is refused, with a `dataSource` or without one.',
  reason:
    "A selector's value is read in navigation entries as `{ID}`, and `{data}` already names the value an entry's own "
    + '`dataSource` selects. With a selector of that id, one spelling had two meanings, decided by whether the entry '
    + 'declared a `dataSource`, and an entry that forgot its `dataSource` could not be told from one that meant the '
    + 'selector.',
  acceptanceCriteria:
    'No app declares a context selector with the id `data`, and `os validate` reports no issue at '
    + '`apps[].contextSelectors[].id`. After renaming, no navigation entry without a `dataSource` still writes '
    + '`{data}` in `recordId`, `filters` or `params`: it is refused in `recordId`, in an `object` entry\'s `filters` and in '
    + 'a `page` entry\'s `params` (see `nav-item-filters-params-data-refused`), and resolves to nothing elsewhere. Every other selector id parses byte-identically to before. Census at the '
    + 'time of the change: no app in this repository or in HotCRM declares a selector with that id.',
  relevantWhen: { kind: 'stack-declares', keys: ['apps'] },
};
