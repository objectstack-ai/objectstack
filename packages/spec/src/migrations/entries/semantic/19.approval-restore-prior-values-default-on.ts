// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of a changed default (ADR-0019 amendment R6,
// #40399): a new node key that is on where it is not written. Notice only: no
// key is removed and no D2 conversion exists, so nothing in the metadata
// changes and no gate tells an upgrader what an approval now does.
export const entry: SemanticMigration = {
  id: 'approval-restore-prior-values-default-on',
  surface:
    'automation.ApprovalNodeConfig.restorePriorValues on an `approval` node of a flow started by a record '
    + 'update (ABSENT — a node that never declared the key)',
  replacement:
    'No action is owed to take the new behaviour. To keep a rejected or recalled proposal\'s submitted values '
    + 'on the record, as before, declare `restorePriorValues: false` on that approval node',
  reason:
    'Before this release a request that ended without its approval left the record holding the values of the '
    + 'save that started it. The approval node now declares `restorePriorValues`, on where it is not written: '
    + 'a reject at any step, a recall, and an approval the platform abandons put back the fields that save '
    + 'changed, each to its value before the save, in one update the object\'s rules and hooks see. A field '
    + 'another writer changed while the request was pending and a value the object declares closed are '
    + 'skipped, and the request\'s trail records each; a field that already holds its value from before the '
    + 'save is not written again and counts as put back. The metadata is unchanged and still '
    + 'parses, which is why this is registered: what an approval does at its end has changed for every '
    + 'published update-started flow, with no edit to the flow. A flow started by a create, a schedule or a '
    + 'call holds no prior values and is unchanged.',
  acceptanceCriteria:
    'Every approval node of a flow started by a record update whose rejected or recalled proposals must keep '
    + 'their submitted values declares `restorePriorValues: false`. For each other such node, a request '
    + 'rejected after its save changed a field leaves the field at its value before the save, and the '
    + 'request\'s trail holds one `restore` row naming it.',
  relevantWhen: { kind: 'stack-declares', keys: ['flows'] },
};
