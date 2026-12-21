// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Ruling 7666203447 on #34402 (ADR-0150 D1/D3, ADR-0146 D2: an item is
// (package, name)) and #34348 (the read and the write naming no package give
// one answer). Entry overlay-type-own-item-bare-read-delete-refused made the
// read and the delete naming no package count another package's own stored
// dashboard, report or email_template as a holder; the save naming no package
// still asked the registry alone, which counts such a row only where it was
// laid before the shipper registered, so the same state saved over the other
// package's own row or refused by registration order. The save now counts the
// holders the read counts and refuses naming both. No key is added, removed or
// re-shaped and no stored row changes shape, so no tombstone and no D2
// conversion. No relevance question: the move turns on which installed
// packages ship a name and which rows a deployment stores, which no question
// over one stack can name.
export const entry: SemanticMigration = {
  id: 'overlay-type-own-item-bare-save-refused',
  surface:
    'The save naming no package of a dashboard, report or email_template (PUT /api/v1/meta/TYPE/NAME, and the '
    + 'in-process saveMetaItem with no packageId, publish and draft), for a name an installed package ships while the '
    + 'environment stores an active row of it bound to another package that ships none of the name, is no shipper\'s '
    + 'customization pair, declares a namespace that differs from the namespace every shipper declares, does not '
    + 'depend on a shipper (all three types are ones a declared override applies to), and whose body declares no '
    + 'overrides; also where the environment stores its own package-unbound overlay row of the name beside that row. '
    + 'Only where the save reaches its address judgment: where the one shipper is read-only and its customization '
    + 'pair can be ensured, the save naming no package answered 403 NOT_OVERRIDABLE before this change and still does '
    + '(ADR-0146 D11), with or without the other package\'s row',
  replacement:
    'Name the package: PUT /api/v1/meta/TYPE/NAME?package=ID (in process, pass packageId). That save writes that '
    + 'package\'s item as before. A save naming no package of such a name, which answered success and rewrote the '
    + 'other package\'s own row (or wrote its draft under that package) in most registration orders, now answers 409 '
    + 'RESOURCE_CONFLICT naming each holder in its message and writes nothing. Where the '
    + 'environment also stores its own package-unbound overlay row of the name, the save naming no package rewrote '
    + 'the other package\'s own row and left the overlay; it now answers the same 409 and both rows stay. To edit '
    + 'that overlay, first delete the other package\'s item (DELETE ?package=ID of that package) if it is no longer '
    + 'wanted, then save naming no package, which edits the overlay as before. A name one package alone holds, and '
    + 'the environment\'s overlay row with no second holder, answer as before.',
  reason:
    'The answer to a save naming no package followed registration order: the same stored state rewrote one '
    + 'package\'s own item with a success, or refused, depending only on which was loaded first, while the read and '
    + 'the delete naming no package refused it. Two packages hold the name, so the save picks neither. There is no '
    + 'mechanical rewrite: which package\'s item a caller meant is a judgement about that caller.',
  acceptanceCriteria:
    'For every such row the save reaches (outside the ADR-0146 D11 403 above), in both registration orders, on a kernel bound to an environment and on one with none, and '
    + 'whether the row was saved through the metadata door or laid by the store: PUT /api/v1/meta/TYPE/NAME naming '
    + 'no package, publish or draft, answers 409 RESOURCE_CONFLICT naming both packages and no row or draft is '
    + 'written; beside the environment\'s own overlay row of the name both rows stay; and every caller that saved the '
    + 'name without ?package= names the package it means.',
};
