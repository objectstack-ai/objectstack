// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// `manageRecycleBin` is the purge grant (ADR-0148 D5), so it belongs to the
// delete/purge/transfer class that never sits on an audience anchor (ADR-0090
// D5). Notice only: no key is removed and no D2 conversion exists, because
// only the administrator knows who manages the recycle bin.
export const entry: SemanticMigration = {
  id: 'default-permission-set-holds-no-recycle-bin-management',
  surface:
    'permissions[]: a permission set with `isDefault: true` that carries `manageRecycleBin: true` on an `objects` '
    + 'entry (the wildcard `*` included), and permissionExtensions[]: an adjustment that adds the grant to a set every '
    + 'member holds through the `everyone` position',
  replacement:
    'Move `manageRecycleBin` into a permission set of its own, without `isDefault`, and assign that set to the people '
    + 'who manage the recycle bin, directly or through a position. Where an installed app ships the set, save an adjustment '
    + '(`permission_extension`) that sets `manageRecycleBin: false`, or revoke the acceptance of the set on the page '
    + 'of the installed app. `allowRestoreOwnDeleted` stays where it is',
  reason:
    'ADR-0090 D5: a delete, purge or transfer class grant never sits on an audience anchor, and `manageRecycleBin` is '
    + 'the purge grant (ADR-0148 D5). `os validate`, `os build`, `os lint` and the metadata publish door (422 '
    + 'INVALID_METADATA) report such an `isDefault` set as `security-anchor-high-privilege`, accepting it for every '
    + 'member answers 403 PERMISSION_DENIED, an adjustment that adds the grant to a set every member holds answers 400 '
    + 'VALIDATION_ERROR and saves nothing, and an accepted set that carries the grant is left out of the `everyone` '
    + 'position as a whole, with the reason in the server log: the same treatment as a set that carries `allowDelete`. No '
    + 'conversion is registered: who manages the recycle bin is the administrator\'s choice.',
  acceptanceCriteria:
    'os validate reports no `security-anchor-high-privilege` finding, the server log of a boot names no accepted set '
    + 'the everyone anchor does not carry, and the people who manage the recycle bin hold `manageRecycleBin` through a '
    + 'set assigned to them.',
  relevantWhen: { kind: 'stack-declares', keys: ['permissions', 'permissionExtensions'] },
};
