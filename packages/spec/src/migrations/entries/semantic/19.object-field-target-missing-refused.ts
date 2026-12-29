// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The metadata doors' refusal of a field of an object that points at an object
// nobody installed (#46730): `object-extension-field-target-missing-refused`,
// for the fields of the object itself. Notice only: no key is removed and no
// D2 conversion exists, because only the author knows which object was meant.
// No `relevantWhen`: the objects concerned are the ones a deployment stores,
// which no project stack shows.
export const entry: SemanticMigration = {
  id: 'object-field-target-missing-refused',
  surface:
    'A live save (`PUT /api/v1/meta/object/:name`), a publish (per item and '
    + '`POST /api/v1/packages/:id/publish-drafts`), a rollback and an install through the save door of an `object` '
    + 'whose `lookup` or `master_detail` field\'s `reference`, or whose `summary` field\'s `summaryOperations.object`, '
    + 'names an object the deployment does not hold',
  replacement:
    'Point the field at an object that exists, or publish that object first or in the same package publish',
  reason:
    'Such a field published and never worked: a lookup or master-detail had no record to offer, and a roll-up had none '
    + 'to read, and nothing said so. The metadata doors now refuse it with an `object-reference-unknown` finding at the '
    + 'field: `422 INVALID_METADATA` on a save, the publish of one item, a rollback and an install, and the object in '
    + '`failed[]` with nothing published on a package publish. A package publish and an install are judged as one set, so '
    + 'two objects that point at each other go live together; saved live one at a time, the first of them is refused '
    + 'until the other exists, so save them as drafts and publish the package. A draft still saves. A published object '
    + 'is not rewritten or refused at boot, and saving over it is not refused for a field that already points at the '
    + 'same missing object. A copy of a package and a move into one carry such a field as it is. An object that exists '
    + 'in a package the object\'s package does not declare in `dependencies` is '
    + '`field-target-outside-closure-refused`\'s to judge. `os validate`, '
    + '`os lint` and `os build` judge what they judged before.',
  acceptanceCriteria:
    'Every package publish that holds an `object` draft names none of them in `failed[]`.',
};
