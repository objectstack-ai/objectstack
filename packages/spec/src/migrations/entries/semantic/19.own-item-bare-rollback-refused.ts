// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Ruling 7666203447 on #34402 (ADR-0150 D1/D3: an item is (package, name)).
// Entry own-item-bare-publish-refused made the per-item publish naming no
// package count another package's own stored item as a holder; the per-item
// rollback naming no package still took its address from the stored rows alone,
// which do not know the shipper, so it wrote an earlier version over the other
// package's own row. It now counts the holders the read counts and refuses
// naming both. It covers the types this door addresses by package, where
// ?package= names the holder. No key is added, removed or re-shaped and no
// stored row changes shape, so no tombstone and no D2 conversion. No relevance
// question: the move turns on which installed packages ship a name and which
// rows a deployment stores, which no question over one stack can name.
export const entry: SemanticMigration = {
  id: 'own-item-bare-rollback-refused',
  surface:
    'The per-item rollback naming no package (POST /api/v1/meta/TYPE/NAME/rollback, and the in-process rollbackMetaItem '
    + 'with no packageId) of an email_template, flow, action, webhook, mapping, connector, permission, dataset, tool, '
    + 'skill, agent, ai_context or knowledge_source, for a name an enabled installed package ships while the '
    + 'environment stores an active row of it that is another package\'s own item: bound to a package that ships none '
    + 'of the name, is no shipper\'s customization pair, declares a namespace that differs from the namespace every '
    + 'shipper declares, does not depend on a shipper when the type is one a declared override applies to, is not of '
    + 'a name the platform requests by its bare spelling, and whose body declares no overrides. A locked item still '
    + 'answers 403 ITEM_LOCKED',
  replacement:
    'Name the package whose item is restored: POST /api/v1/meta/TYPE/NAME/rollback?package=ID (in process, pass '
    + 'packageId). That rollback restores a version of that package\'s item as before. A rollback naming no package of '
    + 'such a name, which answered success and wrote the earlier version over the other package\'s own row, now answers '
    + '409 RESOURCE_CONFLICT naming each holder in its message and writes nothing. On a kernel bound to no environment '
    + 'most of these types answered that 409 already. The SDK method client.meta.rollbackItem sends no package, so for '
    + 'such a name send the request to the REST door. A name one enabled package alone holds rolls back naming no '
    + 'package as before.',
  reason:
    'Two packages hold the name, and the rollback naming no package rewrote the item of the one whose row the '
    + 'environment stores, with a success, while the read, the save and the publish naming no package refused the same '
    + 'name. There is no mechanical rewrite: which package\'s item a caller meant is a judgement about that caller.',
  acceptanceCriteria:
    'For every such row, in both registration orders, on a kernel bound to an environment and on one with none: '
    + 'POST /api/v1/meta/TYPE/NAME/rollback naming no package answers 409 RESOURCE_CONFLICT naming both packages, and '
    + 'every stored row and version stays as it was; and every caller that rolled the name back without ?package= '
    + 'names the package it means.',
};
