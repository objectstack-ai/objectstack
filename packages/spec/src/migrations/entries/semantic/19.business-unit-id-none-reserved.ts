// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The D3 entry for #44085: a create of a business unit whose id is `__none__`
// is refused. It narrows one stored value; no key is removed, so there is no
// tombstone. No D2 conversion: another id for a unit that records already name
// is the owner's choice.
export const entry: SemanticMigration = {
  id: 'business-unit-id-none-reserved',
  surface:
    'the create of a business unit (`sys_business_unit`) that brings its own id, where that id is `__none__` in any '
    + 'letter case, with or without spaces around it: a seed, an import, a flow, a plugin or an API call. A create without '
    + 'an id, and one with any other id, is unchanged',
  replacement: 'any other id, or no id at all: the platform then gives one',
  reason:
    "ADR-0120, the note of 2026-12-27 under D1: a `unique: 'company'` rule compares a record by its company and folds an "
    + 'empty company to `__none__` in the index, so that the records without a company are one group. A company with that id '
    + 'would share the group with them, and the two would refuse each other\'s values. The create is refused with '
    + '`400 VALIDATION_FAILED` on `id`, as an organization with the id `__global__` is. Ships at once, no grace window. ADR-0087.',
  acceptanceCriteria:
    'Search your seeds, imports and plugins for a `sys_business_unit` with the id `__none__`, in any of those spellings. '
    + 'Give it another id and point the records and members that name it at the new one. A unit stored under that id before '
    + "the upgrade is not refused and keeps working; replace it before you declare a rule with `unique: 'company'`. A stack "
    + 'that never sets that id needs nothing.',
};
