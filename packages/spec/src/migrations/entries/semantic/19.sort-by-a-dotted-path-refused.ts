// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the dotted `sort` refusal (#43970): a list view's
// or a page's `sort` naming a field of a related record, which the schema still
// accepts and the server does not sort by. Notice only: no key is removed and no
// D2 conversion exists, because what to sort by instead is the author's choice.
export const entry: SemanticMigration = {
  id: 'sort-by-a-dotted-path-refused',
  surface:
    'A `sort` that names a field through a dot, such as `account.name`, in `os validate` / `lint` / `build` and on a '
    + 'view, object or page saved or published through the metadata doors (`list-view-field-dotted`, error). It '
    + 'covers every list view and every stored page sort: a node\'s `dataSource.sort`, a block\'s own `sort`, a related '
    + 'list\'s `parentDataSource.sort`, a list page\'s `interfaceConfig.sort` and an app page\'s `record.sort`. On a '
    + 'page, a path whose first part is no field of the object is `page-field-unknown`',
  replacement:
    'Sort by a field of the object the list shows. To order by a value of the related record, store that value in a '
    + 'field of the object itself, written when the source changes, and sort by it. A formula field does not help: it '
    + 'stores no value to sort by',
  reason:
    'The server sorts by the object\'s own columns only and answers such a sort 400 INVALID_SORT. A page block that '
    + 'carried one showed an error in place of its records. A list left it out of its request, so the rows came in '
    + 'another order while the toolbar still named the sort. The metadata parsed, saved and published all the same: a '
    + 'list view was given a warning and a page nothing. Stored metadata is not '
    + 'rewritten or refused at boot; the next save or publish of a view, object or page carrying such a sort is '
    + 'refused with the fix named. A dotted `rowColor.field` stays a warning, since the list opens and only its '
    + 'colours are missing.',
  acceptanceCriteria:
    'os validate reports no list-view-field-dotted error on a `sort`; a save or publish of every view, object and '
    + 'page the package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['views', 'viewItems', 'objects', 'pages'] },
};
