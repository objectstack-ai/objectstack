// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Ruling 7666203447 on #34402 (ADR-0150 D1/D3: an item is (package, name)).
// Entries overlay-type-own-item-bare-read-delete-refused and
// overlay-type-own-item-bare-save-refused made the read, the delete and the
// save naming no package count another package's own stored dashboard, report or
// email_template as a holder. The registry and the lists did not, wherever the
// shipper registered first: a template was sent and rendered over the shipper
// alone, also from a flow of the package that wrote its own, the in-process
// layered read answered the shipper's item, and a list left the own item out or
// gave it the shipper's package. They count it now, in every
// registration order. No key is added, removed or re-shaped and no stored row
// changes shape, so no tombstone and no D2 conversion. No relevance question:
// the move turns on which installed packages ship a name and which rows a
// deployment stores, which no question over one stack can name.
export const entry: SemanticMigration = {
  id: 'overlay-type-own-item-holds-its-name',
  surface:
    'For a dashboard, report or email_template whose name an enabled installed package ships while the environment '
    + 'stores an active row of it that is another package\'s own item: bound to a package that ships none of the name, '
    + 'is no shipper\'s customization pair, declares a namespace that differs from the namespace every shipper '
    + 'declares, does not depend on a shipper, is not of a name the platform requests by its bare spelling (the '
    + 'built-in auth.* mail templates), and whose body declares no overrides. (1) An email template sent or rendered '
    + 'naming no package: POST /api/v1/email/render with no package, sendTemplate and renderTemplate with no '
    + 'callerPackageId, and a notification of a flow that belongs to no package. (2) The in-process '
    + 'layered read with no packageId (GET /api/v1/meta/TYPE/NAME/layers refused already). (3) The lists, GET /api/v1/meta/TYPE with and without ?package=, '
    + 'and the in-process list reads. (4) An email template sent or rendered, or any of the three read by name, naming '
    + 'the package that shipped it, once that package is uninstalled',
  replacement:
    'Name the package whose item is meant: package in the body of POST /api/v1/email/render, callerPackageId in '
    + 'process, packageId on the in-process layered read. A notify step needs no change in a flow a package holds: it names '
    + 'its flow\'s package. A send, a render or a layered read naming no package of such a name answered the shipped '
    + 'item where the shipper registered first, and refused where it registered last; it now refuses in both orders, '
    + '409 RESOURCE_CONFLICT naming each holder in its message. Where the caller cannot name a package, give one of the two templates '
    + 'another name. The package\'s own flows, which sent the shipped template there, and a render naming it, which answered 409, now get its own template. '
    + 'A list naming no package returns both items, each with its own _packageId, where it returned the shipped one '
    + 'alone: a reader that keys a list by name alone keys it by _packageId and name. With ?package=ID the own item '
    + 'carries that package in _packageId, where it carried the shipper\'s. In case (4), where the shipper had registered first, the send was answered with '
    + 'the other package\'s template and the read as a miss; both now answer 409 naming that package. A name one package alone holds, the environment\'s overlay '
    + 'row with no second holder, a declared override and the built-in auth.* mails answer as before.',
  reason:
    'Two packages hold the name. The answer followed registration order: the package that wrote the item could not '
    + 'send its own template, and a list named the wrong package, while the read, the save and the delete already '
    + 'counted both. There is no mechanical rewrite: which package\'s item a caller meant is a judgement about that '
    + 'caller.',
  acceptanceCriteria:
    'For every such name, in both registration orders, on a serving environment and after a restart: each package\'s '
    + 'send and render of the template answers its own; POST /api/v1/email/render naming no package answers 409 '
    + 'RESOURCE_CONFLICT naming both packages; GET /api/v1/meta/TYPE lists both items, each under its own package; '
    + 'and every caller that sent or rendered such a name without a package names the package it means.',
};
