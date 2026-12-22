// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// An action param's own `lookupFilters` (`ActionParamSchema.lookupFilters`)
// are judged by `object-field-ref-unknown` like a field's own entries: a
// `{ $record }` path the action's object (its fields, one relationship hop,
// or BLOCK.LEAF of its `attachedOnRead`) does not have, a candidate `field`
// the param's target object lacks, and filters on a field-backed param that
// borrows a non-reference field are refused.
// Measured first-party exposure at this change: zero — the two first-party
// writers (`approval_reassign` in plugin-approvals, `set_user_manager` in
// platform-objects) name real paths and fields.
// Not converted: which field the author meant is the author's judgement.
export const entry: SemanticMigration = {
  id: 'action-param-lookup-filter-ref-unknown-refused',
  surface:
    'actions[].params[].lookupFilters and objects[].actions[].params[].lookupFilters, saved or published through the '
    + 'metadata doors (PUT /api/v1/meta/object/NAME, POST /api/v1/packages/PKG/publish-drafts, the per-item publish and '
    + 'the restore doors) or loaded by os validate / os build / os lint: a value.$record path that names no field of '
    + 'the action\'s object (nor one relationship hop from it, nor BLOCK.LEAF of a block its attachedOnRead declares), '
    + 'or one that reads a multi-valued or structured field under a scalar operator; a field that names no field of the object the param\'s '
    + 'picker searches; and lookupFilters on a field-backed param with no type whose borrowed field is not a lookup, '
    + 'master_detail, user or tree field',
  replacement:
    'A param\'s { $record } path names a field of the action\'s object ("assignee"), one relationship field of it and '
    + 'then a field of the object it references ("queue.region"), or a declared attachedOnRead leaf '
    + '("viewer.reassign_refused_user_ids", a list, under notIn); its field names a field of the object the picker searches (the param\'s '
    + 'reference, else the borrowed field\'s target); and lookupFilters sit only on a param that draws a picker. '
    + 'Refused at error as `object-field-ref-unknown` (422 INVALID_METADATA at the doors).',
  reason:
    'The action dialog replaces a { $record } value with the value on the row it was opened on and leaves the entry '
    + 'out when that value is empty, and a path the row does not carry is always empty; a candidate field the target '
    + 'lacks filters on nothing; and a param that borrows a non-reference field draws no picker. Each parsed and '
    + 'linted clean, so a misspelling left the picker silently unfiltered while the author believed it narrowed. '
    + 'The same rule already judged a field\'s own lookupFilters. An action with no object, an object or target '
    + 'outside the stack, and a borrowed field the object does not have are not judged. There is no mechanical '
    + 'rewrite: which field the author meant is a judgement.',
  acceptanceCriteria:
    'Load every object and action (`os validate` or `os build`): no `object-field-ref-unknown` finding at '
    + 'actions[N].params[N].lookupFilters or objects[N].actions[N].params[N].lookupFilters. PUT '
    + '/api/v1/meta/object/NAME?mode=draft&package=PKG with each param\'s paths and fields corrected answers 200, and '
    + 'POST /api/v1/packages/PKG/publish-drafts publishes it.',
  relevantWhen: { kind: 'stack-declares', keys: ['actions', 'objects'] },
};
