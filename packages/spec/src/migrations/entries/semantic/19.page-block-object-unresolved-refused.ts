// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of `page-object-outside-closure` and
// `page-object-unknown` (#44031). Notice only: no key is removed and no D2
// conversion exists, because whether the page or the manifest is wrong is a
// choice only the author can make.
export const entry: SemanticMigration = {
  id: 'page-block-object-unresolved-refused',
  surface:
    'An object a page names that does not resolve: a block\'s own object, a line\'s `childObject` or `parentObject`, '
    + 'an Add picker\'s `object`, a related list\'s `parentDataSource.object`, a reference rail\'s `objectName`, the '
    + 'page\'s own `object`, `interfaceConfig.source` or `record.object`. A page written into a package is refused '
    + 'when the object is not one of the package\'s own, of a package its manifest declares in `dependencies`, or of '
    + 'the platform (`page-object-outside-closure`): at a save, a publish, a rollback, a move into a package, a package '
    + 'copy and an unmanaged import. A write that names no package is refused when the object exists nowhere in the '
    + 'deployment (`page-object-unknown`). One exception to both, on a record page: a related list, or an entry of a '
    + 'reference rail, on an object that no installed package holds is still accepted, because the Console leaves it '
    + 'out of a record page; '
    + 'the other objects such a list names are not judged then either. '
    + '`os validate` / `lint` / `build` '
    + 'report an object no declared package can hold (`page-object-unknown`, error), an object of another package of '
    + 'the same artifact that is not declared (`page-object-outside-closure`, warning), and, as information only, an '
    + 'object that may come from a package the command does not load',
  replacement:
    'Declare the package that holds the object in the `dependencies` of the page\'s own package, or name an object the '
    + 'package may already use. For an object that exists nowhere, correct the name or save the object first',
  reason:
    'Such a page was stored without a word, and none of the block\'s fields were checked, so a wrong sort or column on '
    + 'it failed each time the page was opened. A list view, a form, a flow trigger and a dataset were already refused '
    + 'for the same reference. Stored metadata is not rewritten or refused at boot; the next write of a page '
    + 'carrying such a name is refused with the fix named.',
  acceptanceCriteria:
    'os validate reports no page-object-unknown error and no page-object-outside-closure warning; a save or publish of '
    + 'every page the package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['pages'] },
};
