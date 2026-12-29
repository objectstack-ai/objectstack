// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The metadata doors' refusal of a field an object extension adds that points
// at an object nobody installed (#46695). Notice only: no key is removed and no
// D2 conversion exists, because only the author knows which object was meant.
// No `relevantWhen`: the extensions concerned are the ones a deployment stores,
// which no project stack shows.
export const entry: SemanticMigration = {
  id: 'object-extension-field-target-missing-refused',
  surface:
    'A live save (`PUT /api/v1/meta/object_extension/:name`), a publish (per item and '
    + '`POST /api/v1/packages/:id/publish-drafts`), a rollback and an install through the save door of an '
    + '`object_extension` whose `lookup` or `master_detail` field\'s `reference`, or whose `summary` field\'s '
    + '`summaryOperations.object`, names an object the deployment does not hold',
  replacement:
    'Point the field at an object that exists, or publish that object before the extension or in the same package publish',
  reason:
    'Such a field published and never worked: a lookup or master-detail had no record to offer, and a roll-up had none '
    + 'to read, and nothing said so. The metadata doors now refuse it with an `object-reference-unknown` finding at the '
    + 'field: `422 INVALID_METADATA` on a save, the publish of one item, a rollback and the install of a customization '
    + 'package, and the extension in `failed[]` with nothing published on a package publish. A draft still saves, because the object may be a draft of the same '
    + 'package. A published extension is not rewritten or refused at boot, and saving over it is not refused for a field '
    + 'that already points at the same missing object, so its other fields can still be changed after an app is '
    + 'uninstalled. An object that exists in a package the extension\'s package does not declare in `dependencies` is '
    + '`field-target-outside-closure-refused`\'s to judge. `os validate`, `os lint` and `os build` do not judge these fields, because a build does not '
    + 'carry every package an extension reaches.',
  acceptanceCriteria:
    'Every package publish that holds an `object_extension` draft names none of them in `failed[]`.',
};
