// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of a changed default: a list view that declares no
// `exportOptions` now offers export (the maintainer's ruling on #39409, option
// A). Notice only: no key is added or removed and no D2 conversion exists, so
// nothing in the metadata changes and no gate tells an upgrader the meaning moved.
export const entry: SemanticMigration = {
  id: 'list-view-export-on-by-default',
  surface:
    'view.exportOptions on a list view, wherever the view is declared, and properties.exportOptions on an '
    + '`object-grid` page component that names an object (ABSENT — a view or grid that never declared the block)',
  replacement:
    'No action is owed to keep export: it is offered with the default formats, `csv` and `json`. To keep a view '
    + 'or an `object-grid` page component without export, declare `exportOptions: { formats: [] }` on it; to '
    + 'take export off every view and grid of an object, set the object\'s `userActions.exportCsv: false`. Who '
    + 'may export is unchanged: the permission set\'s `allowExport` grant',
  reason:
    'Before this release a list view offered its Export entry only when it declared `exportOptions`, so a '
    + 'view that never thought about export offered import and no export. A list now reads an absent block as '
    + 'the empty block and offers its default formats, the way a report offers its own export unasked. The '
    + 'metadata is unchanged and still parses, which is why this is registered: what an absent block means has '
    + 'changed. The permission wall is not moved. A user whose permission sets do not grant `allowExport` on '
    + 'the object is served no `export` operation and sees no Export entry, on any view; the server refuses '
    + 'the export request too. An `object-grid` page component that names an object reads an absent '
    + '`exportOptions` the same way: it offers `csv` and `json` by default, and `xlsx` only where it lists it '
    + 'in `formats`; declare `exportOptions: { formats: [] }` on it to turn its export off. A grid that names '
    + 'no object offers export only when it declares the block. The same permission wall applies to the grid: a '
    + 'user whose permission sets do not grant `allowExport` on its object sees no Export entry there either.',
  acceptanceCriteria:
    'Every list view, and every `object-grid` page component that names an object, that must not offer export '
    + 'declares `exportOptions: { formats: [] }`, or its object sets `userActions.exportCsv: false`. Signed in '
    + 'as a holder of each permission set, Export is offered on a list and on such a grid exactly where that set '
    + 'grants `allowExport` on the object.',
  relevantWhen: { kind: 'stack-declares', keys: ['views', 'viewItems', 'objects', 'pages'] },
};
