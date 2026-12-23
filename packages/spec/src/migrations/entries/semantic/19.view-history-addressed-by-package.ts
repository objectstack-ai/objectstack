// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Ruling 7951138762 on #42948 (a rollback naming no package is refused where
// two packages hold the name, and the package can be named), applied by #43742
// to the seven types two packages can each store and whose versions still named
// no package: `view`, `form`, `datasource`, `seed`, `translation`, `position`
// and `external_catalog`. One entry for the one narrowing, as entry
// own-item-bare-rollback-refused is for its seven. #43918 (a deleted position or
// translation goes back into its own package) follows from the recorded package.
// No key is added, removed or re-shaped and no stored row changes shape, so no
// tombstone and no D2 conversion. No relevance question: the move turns on which
// rows a deployment stores, which no question over one stack can name.
export const entry: SemanticMigration = {
  id: 'view-history-addressed-by-package',
  surface:
    'Requests naming no package on the history (GET /api/v1/meta/TYPE/NAME/history, historyMetaItem), the diff '
    + '(GET .../diff, diffMetaItem) and the rollback (POST .../rollback, rollbackMetaItem) of a view, form, '
    + 'datasource, seed, translation, position or external_catalog. (1) An item whose name two or more active rows '
    + 'hold: two packages\', or a package\'s beside the environment\'s. Not the row of a base\'s paired .custom package '
    + 'that declares an override of the base, beside the base\'s own row or the environment\'s: that is one item. (2) The rollback and the diff of a version '
    + 'that another package, whose row of the item is gone, saved from this release on. (3) The rollback of a '
    + 'deleted item whose versions record a package',
  replacement:
    'Name the package whose item is meant: ?package=ID on the REST door, packageId in process. These three doors '
    + 'answered ?package= on these types with 400 VALIDATION_ERROR and now take it, as they do for a page or a doc. '
    + 'In case (1) the history listed every holder\'s versions, the diff compared across them and the rollback wrote '
    + 'one package\'s content into another\'s item; all three now answer 409 RESOURCE_CONFLICT naming each holder in '
    + 'the message, and nothing is written. In case (2) the rollback answered success and wrote the deleted item\'s '
    + 'content, live, and the diff compared it; both now answer 404 VERSION_NOT_FOUND naming the package that saved '
    + 'the version. In case (3) the item came back bound to no package and missing from its package\'s list; it now '
    + 'goes back into the package its version records, named or not, while that package is installed, enabled and '
    + 'writable, and otherwise into no package, as before. A declared override of a view, form or translation (or a doc) beside its base\'s own row or the '
    + 'environment\'s is read, compared and rolled back naming no package as before, its earlier versions included, '
    + 'and naming the pair or the base addresses that same row. A history that names the package lists that '
    + 'package\'s versions alone; one naming no package, of an item one row holds, lists the name\'s whole log as '
    + 'before. Each version saved through the /meta doors from this release on records its package. An earlier '
    + 'version records none and is not back-filled: while one row holds the name it counts as that row\'s own, a '
    + 'version another package saved before its row was deleted included, and while two hold it no package\'s history '
    + 'lists it and a rollback to it answers 404 VERSION_NOT_FOUND; to bring such content back, save it naming the '
    + 'package it is for. The SDK methods client.meta.rollbackItem and client.meta.diffItem send no package, so for an '
    + 'item two packages hold send the request to the REST door. An item one package alone holds is read and rolled back naming no package '
    + 'as before',
  reason:
    'Two packages can each store an item of one name of these types, and its versions recorded neither, so one '
    + 'package\'s history listed the other\'s versions and a rollback put the other\'s content live with a success. '
    + 'There is no mechanical rewrite: which package\'s item a caller meant is a judgement about that caller.',
  acceptanceCriteria:
    'For every view, form, datasource, seed, translation, position or external_catalog two packages hold, GET '
    + '/api/v1/meta/TYPE/NAME/history naming no package answers 409 RESOURCE_CONFLICT naming both and each '
    + '?package=ID lists that package\'s versions alone; POST /api/v1/meta/TYPE/NAME/rollback naming no package '
    + 'answers the same 409 with every stored row and version unchanged; and every caller that read the history of, '
    + 'compared or rolled back such an item without ?package= names the package it means.',
};
