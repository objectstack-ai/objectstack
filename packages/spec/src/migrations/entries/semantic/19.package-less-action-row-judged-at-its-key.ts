// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A widening and a narrowing of the action read that names no package, not
// of any key: ADR-0150 D3/D4 (#34258) has a package-less action row judged by
// the holders at its own (object, name) key, and a disabled package holds no
// name. Widening: with an enabled and a disabled package both holding the
// name on the row's object, the row wore the envelope of whichever registered
// first, and the read withheld it (404) when that was the disabled one.
// Narrowing: with every holder on the row's object disabled and an enabled
// package holding the name on another object, the name's holders were judged,
// so the row was served (200); judged at its key it is withheld (404). No key is added,
// removed or re-shaped and no stored row changes shape, so no tombstone and
// no D2 conversion. No relevance question: the move turns on which installed
// packages are disabled, which no question over one stack can name.
export const entry: SemanticMigration = {
  id: 'package-less-action-row-judged-at-its-key',
  surface:
    'GET /api/v1/meta/action/NAME naming no package, and the in-process item read with no packageId, for an action '
    + 'name an enabled and a disabled package both hold on one object while the environment stores a package-less '
    + 'action row of the name on that object; and the same reads where every package holding the name on that '
    + 'object is disabled while an enabled package holds it on another object',
  replacement:
    'None needed to read the customization: the read that names no package now serves the package-less row as the '
    + 'enabled holder\'s customization, in both registration orders. A key whose every holder is disabled now '
    + 'withholds its package-less row (404) also when an enabled package holds the name on another object, where it '
    + 'was served (200): to keep reading that row, enable a holder on its object or name the package that holds it.',
  reason:
    'A disabled package holds no name (ADR-0150 D3), and an action is keyed by (package, objectName, name) (D4). The '
    + 'row borrowed the envelope of the first registered holder bound to its object, so with the disabled holder '
    + 'registered first the read withheld the enabled holder\'s customization (404). Judged at the key, the one '
    + 'enabled holder lends its envelope. There is no mechanical rewrite: the 404 came from one registration order '
    + 'only, so no caller could rely on it. The other cell judged the name, so an enabled holder on another object '
    + 'kept serving a row whose own key had only disabled holders, against D3.',
  acceptanceCriteria:
    'For every such name while the disabled holder stays disabled, in both registration orders: the read that names '
    + 'no package answers 200 the package-less row under the enabled holder; with every holder at the row\'s key '
    + 'disabled it answers 404 (it answered 200 where an enabled package held the name on another object).',
};
