// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A menu entry on another package's object has to carry `requiresObject`, and
// that key alone switched off the check of its `viewName`. No D2 conversion:
// which view the entry meant is the author's answer.
export const entry: SemanticMigration = {
  id: 'menu-entry-view-on-another-packages-object-judged',
  surface:
    'a menu entry with `requiresObject` whose `viewName` names no list view of its object '
    + '(`apps[].navigation[].viewName`, and the entries of `apps[].areas[]`), where the stack gives that object a '
    + 'list view in its `views` or declares the object itself. Refused by `os validate`, `os lint`, `os build` and '
    + '`os verify` when the object is one the stack declares or one the open platform provides, such as '
    + '`sys_approval_request`; the platform\'s own list views of that object count. On an object of any other '
    + 'package it is a warning, because that package may declare the view',
  replacement:
    'Correct `viewName` to a list view the object has, or drop it to open the default list. For a list view a user '
    + 'saved in the running app, or one that a package outside this stack gives the object, declare the view in this '
    + 'stack\'s `views`, or drop `viewName`',
  reason:
    '`requiresObject` says that another package provides the object. The check read it as a reason to skip the view '
    + 'name too, so a misspelt name passed every command, and the person who opened the entry got the object\'s '
    + 'default list, without the filter the entry was written for.',
  acceptanceCriteria:
    '`os validate` reports no `view-ref-nav-view-missing`; each menu entry opens the list it names. An app already '
    + 'built or installed keeps running as it is; its next build is refused until the name is corrected.',
  relevantWhen: { kind: 'stack-declares', keys: ['apps'] },
};
