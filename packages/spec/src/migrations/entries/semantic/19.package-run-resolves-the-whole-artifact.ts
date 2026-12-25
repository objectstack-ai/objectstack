// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #45158: the author-time run over one package of a `packages[]` stack resolves
// names against the views and forms of every package and against the objects,
// views and forms only the top level declares. Two right stacks stop being
// refused, and a wrong name that this run could not judge before is now judged.
// No key changes and no D2 conversion exists: which name was meant, and which of
// two values stays, is the author's choice.
export const entry: SemanticMigration = {
  id: 'package-run-resolves-the-whole-artifact',
  surface:
    'a stack with `packages[]` whose top level declares a collection of its own beside them. Newly refused in a '
    + 'package of it: a menu entry whose `viewName` names no list view any part of the stack gives the object '
    + '(`apps[].navigation[].viewName`), where the top level declares `views`, `apps` or `objects`; two `upsert` or `update` seed '
    + 'datasets of one package that set one record of a top-level object to different values; a `type: \'form\'` action '
    + 'whose `target` names a list view another part of the stack declares, where the top level declares `views`, '
    + '`actions` or `objects`; and a knowledge source, an agent `writeBack` or a mapping with a source on a top-level '
    + 'object that cannot serve it, the fields `objectExtensions` add to it counted, where the top level declares a '
    + 'collection of that kind (`knowledgeSources`, `agents` or `mappings`). Judged by `os validate`, `os lint`, '
    + '`os build` and `os verify`',
  replacement:
    'Correct `viewName` to a list view the object has, or drop it to open the default list. For a list view a user '
    + 'saved in the running app, declare the view in the package, or drop `viewName`. In two seed datasets, set the '
    + 'column in one of them only, or give both the same value. Point a form action at a `forms` item of the stack. '
    + 'For the other three, name a field the top-level object has, or an object that takes the use, as the finding '
    + 'says',
  reason:
    'The run over one package read the objects of `packages[]` and that package\'s own views, which is less than the '
    + 'app serves. So it refused two right stacks, a menu entry on a list a sibling package gives the object and a '
    + 'view on an object only the top level declares, and it said nothing, or only warned, about a wrong name it '
    + 'could not see. It now reads the whole artifact. At run time a menu entry with a misspelt list opens the '
    + 'default list with a notice, and one that names a view a user saved online opens that view: the check reads '
    + 'the declared metadata and cannot see a saved view, so it reports that entry as missing too, as it already did '
    + 'where the entry\'s own package gives the object a list. The seed load refuses the later of two records with '
    + 'different values. A form action on a list view opens a blank form.',
  acceptanceCriteria:
    '`os validate` reports no `view-ref-nav-view-missing`, `view-ref-form-target-kind`, `seed-record-key-repeated`, '
    + '`knowledge-source-*`, `agent-write-back-*` or `sourced-mapping-refused`; each menu entry opens the list it '
    + 'names. An app already built or installed keeps running as it is; its next build is refused until the finding '
    + 'is corrected.',
  relevantWhen: {
    kind: 'stack-declares',
    keys: ['apps', 'actions', 'objects', 'data', 'knowledgeSources', 'agents', 'mappings'],
  },
};
