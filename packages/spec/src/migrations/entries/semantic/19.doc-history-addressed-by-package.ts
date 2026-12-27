// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Ruling 7951138762 on #42948 (a rollback naming no package is refused where
// two packages hold the name, and the package can be named), applied to `doc`
// by #43568. Entry own-item-bare-rollback-refused added seven types to the list
// the history, diff and rollback doors address by package; `doc` was in
// neither list, so its versions named no package: duplicating a package copies
// its docs under their own names, and the copy's versions stood in the
// original's history and were restored into it. No key is added, removed or
// re-shaped and no stored row changes shape, so no tombstone and no D2
// conversion. No relevance question: the move turns on which rows a deployment
// stores, which no question over one stack can name.
export const entry: SemanticMigration = {
  id: 'doc-history-addressed-by-package',
  surface:
    'Requests naming no package on the history (GET /api/v1/meta/doc/NAME/history, historyMetaItem), the diff '
    + '(GET .../diff, diffMetaItem) and the rollback (POST .../rollback, rollbackMetaItem) of a doc. (1) A doc whose '
    + 'name two or more active rows hold: two packages\', as after a package that holds a doc is duplicated, or a '
    + 'package\'s beside the environment\'s (not a declared override beside what it overrides, one doc: entry '
    + 'view-history-addressed-by-package). (2) The rollback and the diff of a version that another package, whose '
    + 'row of the doc is gone, saved from this release on',
  replacement:
    'Name the package whose doc is meant: ?package=ID on the REST door, packageId in process. These three doors '
    + 'answered ?package= on a doc with 400 VALIDATION_ERROR and now take it, as they do for a page. In case (1) the '
    + 'history listed every holder\'s versions, the diff compared across them and the rollback wrote one package\'s '
    + 'text into another\'s doc; all three now answer 409 RESOURCE_CONFLICT naming each holder in the message, and '
    + 'nothing is written. In case (2) the rollback answered success and wrote the deleted doc\'s text, live, and the '
    + 'diff compared it; both now answer 404 VERSION_NOT_FOUND naming the package that saved the version. A history that names the package lists that package\'s versions alone; one naming no '
    + 'package, of a doc one row holds, lists the name\'s whole log as before. Each version of a doc saved through the '
    + '/meta doors from this release on records its package. An earlier version records none and is not back-filled: '
    + 'while one row holds the name it counts as that row\'s own, a version saved in a copy deleted since included, '
    + 'and while two hold it no package\'s history lists it and a rollback to it answers 404 VERSION_NOT_FOUND; to '
    + 'bring such a text back, save it naming the package it is for. The SDK method client.meta.rollbackItem sends '
    + 'no package, so for a doc two packages hold send the request to the REST door. A doc one package alone holds '
    + 'is read and rolled back naming no package as before',
  reason:
    'Two packages can each store a doc of one name, and a doc\'s versions recorded neither, so one package\'s '
    + 'history listed the other\'s versions and a rollback put the other\'s text live with a success. There is no '
    + 'mechanical rewrite: which package\'s doc a caller meant is a judgement about that caller.',
  acceptanceCriteria:
    'For every doc two packages hold, GET /api/v1/meta/doc/NAME/history naming no package answers 409 '
    + 'RESOURCE_CONFLICT naming both and each ?package=ID lists that package\'s versions alone; POST '
    + '/api/v1/meta/doc/NAME/rollback naming no package answers the same 409 with every stored row and version '
    + 'unchanged; and every caller that read the history of, compared or rolled back such a doc without ?package= '
    + 'names the package it means.',
};
