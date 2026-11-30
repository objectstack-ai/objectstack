// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A change of answer of the doc reads after a restart, not of any key: ruling
// 6942962369 (#34417) has the environment's own package-less doc row answer
// first whatever number of packages hold the same name. Hydrated after the
// packages registered, the row wore the first registered holder's envelope,
// so the read naming that holder served the environment's row under the
// holder's name and the reads naming no package refused. No key is added,
// removed or re-shaped and no stored row changes shape, so no tombstone and
// no D2 conversion. No relevance question: the move turns on which installed
// packages hold a name, which no question over one stack can name.
export const entry: SemanticMigration = {
  id: 'hydrated-doc-row-wears-no-holder-envelope',
  surface:
    'After a restart (the stored rows hydrated after the packages registered), the read of a doc two or more packages '
    + 'ship (a disabled one counted) while the environment stores its own package-less doc row of the same name: '
    + 'GET /api/v1/meta/doc/NAME, /layers and /published naming no package, and the same reads with '
    + '?package=PACKAGE of the holder registered first',
  replacement:
    'To read the environment\'s row, name no package: every read that names no package now serves it, on both '
    + 'transports and in both registration orders. To read a holder\'s doc, name the holder: '
    + 'GET /api/v1/meta/doc/NAME?package=PACKAGE (and /layers) serves that package\'s own doc, the first registered '
    + 'holder included.',
  reason:
    'The environment\'s own item answers first whatever number of packages hold the same name (ruling 6942962369). '
    + 'After a restart the hydrated row took the envelope of the holder registered first, so the read naming that '
    + 'holder served the environment\'s row under its name, and every read naming no package refused 409 naming '
    + 'both holders, where the same stack before the restart served the row. There is no mechanical rewrite: which '
    + 'doc a caller meant is a judgement about that caller.',
  acceptanceCriteria:
    'For every such name, after a restart and in both registration orders: every read that names no '
    + 'package answers the environment\'s row, and each read naming a holder answers that holder\'s own doc.',
};
