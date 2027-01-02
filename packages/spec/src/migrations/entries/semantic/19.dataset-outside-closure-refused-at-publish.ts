// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The metadata doors' refusal of a chart or report bound to a dataset its
// reader cannot reach (#48246), the running system's half of
// `dashboard-dataset-outside-reader-closure-refused`. Notice only: no key is
// removed and no D2 conversion exists, because which package a manifest should
// declare, at which range, is the author's to say. No `relevantWhen`: the items
// concerned are the ones a deployment stores, which no project stack shows.
export const entry: SemanticMigration = {
  id: 'dataset-outside-closure-refused-at-publish',
  surface:
    'A live save (`PUT /api/v1/meta/:type/:name`), a publish (per item and `POST /api/v1/packages/:id/publish-drafts`), a '
    + 'rollback and an install through the save door (a package file, or an organization\'s customization package) of a `dashboard`, `report`, `view` or `object` that newly binds a '
    + '`dataset` held only by packages the item\'s package does not declare, or by two packages it does',
  replacement:
    'Add the package the message names to `dependencies` in the manifest of the package that holds the dashboard, report or '
    + 'view. For a name two declared packages hold, depend on only one of them',
  reason:
    'Such a binding was accepted, and the readers who then opened the item were answered `409 RESOURCE_CONFLICT`. The '
    + 'metadata doors now ask the question the read asks and refuse it with `widget-dataset-unknown` or '
    + '`chart-dataset-unknown`: `422 INVALID_METADATA` on a save, the publish of one item, a rollback and an install, and '
    + 'the item in `failed[]` with nothing published on a package publish. An override of an installed app\'s item is read '
    + 'as that app\'s, so it is judged on what that app reaches. Accepted are the package\'s own datasets and those of the '
    + 'packages it declares (transitively), of the platform, and the ones the same package publish writes. A dataset the live item already binds is not refused, so '
    + 'the item can still be saved. A draft saves, a copy of a package and a move into one carry the binding as it is, and '
    + 'nothing is refused at boot. `os validate`, `os lint` and `os build` judge what they judged before.',
  acceptanceCriteria:
    'Every package publish that holds a `dashboard`, `report`, `view` or `object` draft names none of them in `failed[]`.',
};
