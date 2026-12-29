// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The metadata doors' refusal of a field that points at an object of a package
// its own does not declare (#46731), for an object's own fields and for those an
// extension adds. Notice only: no key is removed and no D2 conversion exists,
// because which package a manifest should declare, at which range, is the
// author's to say. No `relevantWhen`: the items concerned are the ones a
// deployment stores, which no project stack shows.
export const entry: SemanticMigration = {
  id: 'field-target-outside-closure-refused',
  surface:
    'A live save (`PUT /api/v1/meta/object/:name`, `PUT /api/v1/meta/object_extension/:name`), a publish (per item and '
    + '`POST /api/v1/packages/:id/publish-drafts`), a rollback and an install through the save door of an `object` or '
    + '`object_extension` whose `lookup` or `master_detail` field\'s `reference`, or whose `summary` field\'s '
    + '`summaryOperations.object`, names an object of an installed package that the written package does not declare',
  replacement:
    'Add the package the message names to `dependencies` in the manifest of the package that holds the field',
  reason:
    'Such a field was accepted while a list view, a page, a flow or a dataset on the same object was refused, and the '
    + 'package then installed where the object does not exist. The metadata doors now refuse it with '
    + '`field-target-outside-closure` at the field: `422 INVALID_METADATA` on a save, the publish of one item, a rollback '
    + 'and an install, and the item in `failed[]` with nothing published on a package publish. Accepted are the package\'s '
    + 'own objects, the objects of the packages it declares (transitively), platform objects and objects that carry no '
    + 'package. A customization package (`<base>.custom`) reaches what its app reaches. A field already live with that target '
    + 'is not refused, so its item can still be saved. A draft saves, a copy of a package and a move into one carry the '
    + 'field as it is, and nothing is refused at boot. The organization customization package, which can declare no '
    + 'dependency, may point at every object. `os validate`, `os lint` and `os build` judge what they judged before.',
  acceptanceCriteria:
    'Every package publish that holds an `object` or `object_extension` draft names none of them in `failed[]`.',
};
