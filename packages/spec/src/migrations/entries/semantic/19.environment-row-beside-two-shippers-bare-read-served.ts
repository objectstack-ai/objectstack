// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A widening of the reads that name no package, not of any key: ruling
// 6942981052 option (b) on #34348, narrowed by 7187668758 to two or more
// ENABLED holders, has the environment's own item answer first and reads and
// writes give the same answer. A package-unbound stored row of a name two or
// more enabled packages ship in code was refused by every such read (409
// naming the shippers) while the save naming no package edited it (200); the
// reads now serve it. Only the shipper case moves: a name the packages hold
// only as stored rows keeps entry two-row-holders-bare-read-refused (its save
// refuses too, so reads and writes already agree there), and a disabled
// shipper counts for nothing. No key is added, removed or re-shaped and no
// stored row changes shape, so no tombstone and no D2 conversion. No
// relevance question: the move turns on which installed packages ship a name
// and which rows a deployment stores, which no question over one stack can
// name.
export const entry: SemanticMigration = {
  id: 'environment-row-beside-two-shippers-bare-read-served',
  surface:
    'The reads of a metadata item that name no package (GET /api/v1/meta/TYPE/NAME, '
    + 'GET /api/v1/meta/TYPE/NAME/layers, GET /api/v1/meta/TYPE/NAME/published, GET /api/v1/meta/TYPE/_env/NAME, and '
    + 'the in-process item, layered and execution reads with no packageId) of a type the registry reads by package, '
    + 'for a name two or more enabled packages ship in code while the environment stores a package-unbound active '
    + 'row of it that the reads serve, with no row bound to a package beside it at the same member (an overlay '
    + 'type\'s; a sealed managed type\'s package-unbound row is declined and stays refused)',
  replacement:
    'Nothing to rewrite for a reader of the environment\'s row: every read that names no package now answers that '
    + 'row (200), as the save naming no package edits it. A caller that relied on the 409 RESOURCE_CONFLICT '
    + '(reason ambiguous-in-environment) to learn that two packages ship the name gets no package\'s item here: '
    + '?package=PACKAGE also answers 409 while that row is stored. Deleting the environment\'s row '
    + '(DELETE /api/v1/meta/TYPE/NAME naming no package, which removes that row) has the reads refuse naming the '
    + 'shippers again.',
  reason:
    'The environment\'s own item answers first, and reads and writes give the same answer (ruling 6942981052, '
    + 'narrowed by 7187668758 and 7405866869). Beside two or more enabled shippers the save naming no package edited the '
    + 'environment\'s package-unbound row while every read naming no package refused 409 naming the shippers, '
    + 'and neither ?package= nor _env reached the row, so an environment could change an item no read would show. '
    + 'The reads now serve the row with no package\'s envelope: /layers reports no code layer, the row as overlay '
    + 'and effective. There is no mechanical rewrite: which item a caller meant is a judgement about that caller.',
  acceptanceCriteria:
    'For every name two or more enabled packages ship while the environment stores a package-unbound row of it and '
    + 'no row bound to a package at the same member: '
    + 'GET /api/v1/meta/TYPE/NAME, /layers (code null, the row as overlay and effective), /published, '
    + 'GET /api/v1/meta/TYPE/_env/NAME and the in-process execution read each answer that row, stating no package, '
    + 'in both registration orders and after a restart, and after a save naming no package they answer the saved '
    + 'body. With no such row every read naming no package still answers 409 RESOURCE_CONFLICT naming the enabled '
    + 'shippers, and beside a row bound to a package every such read answers as it did before.',
};
