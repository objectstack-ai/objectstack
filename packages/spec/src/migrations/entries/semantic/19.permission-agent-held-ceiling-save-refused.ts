// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the agent-held permission-set save refusal
// (ADR-0151 D3): a metadata-door save of a permission set an AI service
// account holds, whose body carries an item above the agent ceiling, and a
// save of the adjustment of an app's set (`permission_extension`, ADR-0168
// D3.3) that leaves the set so. Notice only: no key is removed and no D2
// conversion exists, because the refusal depends on who holds the set, not on
// the body's shape, and splitting a set people and accounts share is a choice
// only the administrator can make.
export const entry: SemanticMigration = {
  id: 'permission-agent-held-ceiling-save-refused',
  surface:
    'A save of a `permission` item at the metadata door (draft save, active save, restore) whose body carries '
    + '`viewAllRecords`, `modifyAllRecords`, `viewAllFields`, `allowTransfer`, `allowRestoreOwnDeleted` or '
    + '`manageRecycleBin` on an `objects` entry (the wildcard `*` included), a non-empty `systemPermissions` or an '
    + '`adminScope`, while an AI service account (a `sys_user` of `principal_kind` agent) holds the set directly or '
    + 'through a position. Refused with 400 `VALIDATION_FAILED`, one `invalid_value` entry per item at its path, '
    + 'naming the holding accounts. A set only people hold, a set built into an artifact at the `permission` door, '
    + 'and a body within the ceiling are not judged. The same refusal answers a save of a `permission_extension` item (the adjustment of '
    + 'an installed app\'s permission set, Setup → Permission sets included: draft save, active save, restore) when '
    + 'the app\'s set composed with the item\'s cells carries such an item while an AI service account holds the '
    + 'app\'s set',
  replacement:
    'To let an AI service account read every record of an object, set that object\'s `readScope` to `\'org\'` and '
    + 'leave `viewAllRecords` off (in an adjustment, set the object\'s `readScope` cell to `\'org\'` and its '
    + '`viewAllRecords` cell to `false`). Where people hold the same set and need the refused items, give them a '
    + 'separate permission set carrying the items, or remove the account\'s assignment, then save',
  reason:
    'ADR-0151 D3: an AI service account never holds View All, Modify All, View All Fields, the destructive class, a '
    + 'system permission or an admin scope; the read-time clamp clears them from every set an account holds, and '
    + 'the assignment of such a set to an account was already refused. An edit of a set an account already held '
    + 'was accepted, and the clamp then cleared the edit for the account: an administrator who ticked View All to '
    + 'widen an account\'s reads (which drops `readScope`, refused beside View All) left the account reading only '
    + 'its own records, and every background run on other records skipped. The clamp keeps `readScope`, so '
    + '`readScope: \'org\'` is the way an account reads every record. Stored sets are not rewritten or refused at '
    + 'boot, and permission-set changes a package upgrade brings stay on the clamp; the next save of such a set '
    + 'at the metadata door is refused with the fix named.',
  acceptanceCriteria:
    'Every permission set an AI service account holds, and every adjustment of an app\'s set it holds, saves at '
    + 'the metadata door; none of them carries an item the agent ceiling clears.',
};
