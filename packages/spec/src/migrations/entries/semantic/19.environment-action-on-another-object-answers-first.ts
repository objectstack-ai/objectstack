// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A change of answer of the action doors that name no package, not of any
// key: ADR-0150 D4 keys an action by (package, objectName, name), and ruling
// 6942962369 (#33904) has the environment's own item answer first. With a
// package's action of a name on one object and the environment's own
// package-less action of the name on another, the two are items of their own,
// as the save door and the action route already key them; the doors that
// name neither a package nor an object took the package's. No key is added,
// removed or re-shaped and no stored row changes shape, so no tombstone and
// no D2 conversion. No relevance question: the move turns on which installed
// packages hold a name, which no question over one stack can name.
export const entry: SemanticMigration = {
  id: 'environment-action-on-another-object-answers-first',
  surface:
    'For an action name a package holds on one object while the environment stores its own package-less action of '
    + 'the name on another object (and no package\'s action of the name binds that object): '
    + 'GET /api/v1/meta/action/NAME, /layers and /published naming no package, the in-process item read with no '
    + 'packageId, the merged action list (GET /api/v1/meta/action and the in-process list), and '
    + 'DELETE /api/v1/meta/action/NAME naming no package',
  replacement:
    'To read or delete the package\'s action, name the package: GET or DELETE /api/v1/meta/action/NAME?package=PACKAGE '
    + 'reads or removes that package\'s action, as before. The reads that name no package serve the environment\'s '
    + 'action (its version too), the list names both actions, and the delete that names no package removes the '
    + 'environment\'s row and leaves the package\'s.',
  reason:
    'The environment\'s own item answers first, and reads and writes give the same answer (ruling 6942962369). The '
    + 'plain read, /layers effective and /published served the package\'s action, the list slotted actions by name and '
    + 'named the package\'s only, and the bare delete removed the package\'s row and left the environment\'s, while '
    + 'the save door and the action route keyed the two apart. There is no mechanical rewrite: which action a caller '
    + 'meant is a judgement about that caller.',
  acceptanceCriteria:
    'For every such name, before and after a restart and in both save orders: every read that names no package '
    + 'answers the environment\'s action, ?package=PACKAGE answers the package\'s, the list names both, and the '
    + 'delete that names no package removes only the environment\'s row, after which the reads that name no package '
    + 'answer the package\'s action.',
};
