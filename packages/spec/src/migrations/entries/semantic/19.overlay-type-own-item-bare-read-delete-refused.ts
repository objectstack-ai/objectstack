// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Ruling 7666203447 on #34402 (ADR-0150 D1/D3, ADR-0146 D2: an item is
// (package, name), and two packages with no dependency relation each keep their
// item of a name under their own package id). The package-scoped types that open
// an environment overlay (dashboard, report, email_template) were left out of
// the stored-row holder judgment the reads and the delete naming no package ask
// (entry stored-row-of-an-unrelated-package-is-its-own-item lists the sealed
// types), so a stored row of one bound to another package that ships none of
// the name and has no claim on any package that does was counted as a holder
// only where the registry happened to hold it: the same state answered by
// registration order. The read and the delete naming no package now count it
// and refuse naming both holders. No key is added, removed or re-shaped and no
// stored row changes shape, so no tombstone and no D2 conversion. No relevance
// question: the move turns on which installed packages ship a name and which
// rows a deployment stores, which no question over one stack can name.
export const entry: SemanticMigration = {
  id: 'overlay-type-own-item-bare-read-delete-refused',
  surface:
    'The reads and the delete naming no package of a dashboard, report or email_template (GET '
    + '/api/v1/meta/TYPE/NAME, /layers and /published, DELETE /api/v1/meta/TYPE/NAME, and the in-process '
    + 'getMetaItem, getMetaItemForExecution and deleteMetaItem with no packageId), for a name an installed package '
    + 'ships while the environment stores an active row of it bound to another package that ships none of the name, '
    + 'is no shipper\'s customization pair, declares a namespace that differs from the namespace every shipper '
    + 'declares, does not depend on a shipper when the type is one a declared override applies to, and whose body '
    + 'declares no overrides; also where the environment stores its own package-unbound overlay row of the name '
    + 'beside that row',
  replacement:
    'Name the package: GET or DELETE /api/v1/meta/TYPE/NAME?package=ID (in process, pass packageId). That request '
    + 'reads or removes that package\'s item as before. A request naming no package of such a name, which served the '
    + 'shipper\'s item and whose delete answered 200 and removed the other package\'s own row wherever the shipper\'s '
    + 'item was registered before the row was laid (and, on an environment kernel, wherever the row was saved through '
    + 'the metadata door), now answers 409 RESOURCE_CONFLICT (reason ambiguous-in-environment) naming each holder in '
    + 'details.candidates, and the delete removes nothing; /layers, which served the shipper\'s code layer, and '
    + '/published answer the same 409. Where the environment also stores its own package-unbound overlay row of the '
    + 'name, the read naming no package served that overlay and the delete naming no package removed the other '
    + 'package\'s own row and left the overlay; both now answer the same 409 and remove nothing. To reset that '
    + 'overlay, first delete the other package\'s item (DELETE ?package=ID of that package) if it is no longer '
    + 'wanted, then send the delete naming no package, which removes the overlay as before. A name one package '
    + 'alone holds, and the shipper\'s own customization row or the environment\'s overlay row with no second '
    + 'holder, answer as before.',
  reason:
    'The answer to a request naming no package followed registration order: the same stored state served one '
    + 'package\'s item, or removed another package\'s own row with a 200, depending only on which was loaded first. '
    + 'Two packages hold the name, so the request picks neither, as it already refused for page, app and the other '
    + 'package-scoped types. There is no mechanical rewrite: which package\'s item a caller meant is a judgement '
    + 'about that caller.',
  acceptanceCriteria:
    'For every such row, in both registration orders, on a kernel bound to an environment and on one with none, and '
    + 'whether the row was saved through the metadata door or laid by the store: GET /api/v1/meta/TYPE/NAME, '
    + '/layers, /published and DELETE /api/v1/meta/TYPE/NAME answer 409 RESOURCE_CONFLICT naming both packages and '
    + 'the row stays; beside the environment\'s own overlay row of the name, both rows stay, and once the other '
    + 'package\'s item is deleted by naming its package the delete naming no package removes the overlay; and every '
    + 'caller that read or deleted the name without ?package= names the package it means.',
};
