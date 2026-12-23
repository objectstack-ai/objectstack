// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Rulings 7666203447 on #34402 (ADR-0150 D1/D3: an item is (package, name)) and
// 7951138762 on #42948. Entry own-item-bare-publish-refused made the per-item
// publish naming no package count another package's own stored item as a holder;
// the per-item rollback naming no package still took its address from the
// stored rows alone, which do not know the shipper, so it wrote an earlier
// version over the other package's own row. It now counts the holders the read
// counts and refuses naming both. For seven types the history, diff and
// rollback doors refused ?package= with 400, which left that refusal no remedy:
// they take it now, and count two stored rows as two holders as they do for the
// types stored per (package, name). No key is added, removed or re-shaped and
// no stored row changes shape, so no tombstone and no D2 conversion. No
// relevance question: the move turns on which installed packages ship a name
// and which rows a deployment stores, which no question over one stack can name.
export const entry: SemanticMigration = {
  id: 'own-item-bare-rollback-refused',
  surface:
    'Three requests naming no package. (1) The per-item rollback (POST /api/v1/meta/TYPE/NAME/rollback, and the '
    + 'in-process rollbackMetaItem with no packageId) of a dashboard, report, email_template, flow, action, hook, '
    + 'webhook, mapping, connector, permission, app, page, dataset, analytics_cube, book, tool, skill, agent, '
    + 'ai_context or knowledge_source, for a name an enabled installed package ships while the environment stores an '
    + 'active row of it that is another package\'s own item: bound to a package that ships none of the name, is no '
    + 'shipper\'s customization pair, declares a namespace that differs from the namespace every shipper declares, '
    + 'does not depend on a shipper when the type is one a declared override applies to, is not of a name the '
    + 'platform requests by its bare spelling, and whose body declares no overrides. (2) The rollback, the history '
    + '(GET .../history, historyMetaItem) and the diff (GET .../diff, diffMetaItem) of a dashboard, report, app, page, '
    + 'hook, book or analytics_cube whose name two or more active rows hold: two packages\', or a package\'s beside '
    + 'the environment\'s. (3) The history of one of those seven types whose name only disabled packages hold. A '
    + 'locked item still answers 403 ITEM_LOCKED',
  replacement:
    'Name the package whose item is meant: ?package=ID on the REST door, packageId in process. For a dashboard, '
    + 'report, app, page, hook, book or analytics_cube these three doors answered ?package= with 400 '
    + 'VALIDATION_ERROR and now take it, as they do for a flow. A rollback naming no package in case (1) or (2), which '
    + 'answered success and wrote an earlier version over another package\'s row, now answers 409 RESOURCE_CONFLICT '
    + 'naming each holder in its message and writes nothing; the history and the diff in case (2), which mixed every '
    + 'holder\'s versions, answer the same 409. The history in case (3) answers 404 RESOURCE_NOT_FOUND, as the by-name '
    + 'read does, until the package is enabled. Each version of the seven types saved through the /meta doors from this '
    + 'release on records its package. An earlier version records none: it is restored into the item of the package the request names '
    + 'while the name has one stored row, and answers 404 VERSION_NOT_FOUND while it has two; to bring such a body back, '
    + 'save it naming the package it is for. The SDK method client.meta.rollbackItem sends no package, so for such a '
    + 'name send the request to the REST door. A name one enabled package alone holds is read and rolled back naming '
    + 'no package as before.',
  reason:
    'Two packages hold the name, and the rollback naming no package rewrote the item of the one whose row the store '
    + 'returned, with a success, while the read, the save and the publish naming no package refused the same name. '
    + 'There is no mechanical rewrite: which package\'s item a caller meant is a judgement about that caller.',
  acceptanceCriteria:
    'For every such name, in both registration orders, on a kernel bound to an environment and on one with none: '
    + 'POST /api/v1/meta/TYPE/NAME/rollback naming no package answers 409 RESOURCE_CONFLICT naming both packages, and '
    + 'every stored row and version stays as it was; the same request with ?package=ID restores that package\'s '
    + 'version; and every caller that rolled back, read the history of or compared versions of such a name without '
    + '?package= names the package it means.',
};
