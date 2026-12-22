// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #43027 — an L2 action or hook body that hands `ctx.api.object(…).update` the
// fields to write as its second argument is refused at error as
// `body-update-fields-as-options` (@objectstack/lint). It narrows what the
// authoring doors accept; no key is removed, so there is no tombstone.
// Measured first-party exposure at this change: zero (example apps, platform
// objects). Not converted: a body's source is the author's text, and no
// conversion rewrites it.
export const entry: SemanticMigration = {
  id: 'body-update-fields-as-options-refused',
  surface:
    'actions[].body (an object\'s inline actions[] included) and hooks[].body whose body.language is js, on an '
    + 'action, object or hook published through the metadata doors or loaded by os validate / os build / os lint: a '
    + 'source that calls ctx.api.object(…).update with two arguments, the second an object literal holding a key '
    + 'that is not an update option, such as update(id, { stage: \'won\' })',
  replacement:
    'Put the fields in the first argument with the record\'s id, update({ id, stage: \'won\' }), or call '
    + 'updateById(id, { stage: \'won\' }). Refused at error as `body-update-fields-as-options` (422 INVALID_METADATA '
    + 'at the action, object and hook doors), and a stored draft holding such a body answers publishable: false.',
  reason:
    'update takes the record to write first and its options second, and the engine refuses an option it does not '
    + 'know, so the call failed each time the body reached it and wrote nothing. Every authoring door accepted the '
    + 'body, and the draft verdict called it publishable. A call is refused when it can never write: the '
    + 'misplaced key holds a value that is never null, or the first argument reads as a record id (an id literal, a '
    + 'path ending in id such as ctx.recordId, or a plain name the body binds to nothing else) and the literal '
    + 'carries neither where nor multi. Stored metadata still loads; the next publish of the action, object or hook is refused until the '
    + 'call is corrected.',
  acceptanceCriteria:
    'Load every action and hook (`os validate` or `os build`): no `body-update-fields-as-options` finding at '
    + 'actions[N].body.source, objects[N].actions[M].body.source or hooks[N].body.source, and each corrected call '
    + 'writes the record when the action or hook runs.',
  relevantWhen: { kind: 'stack-declares', keys: ['hooks', 'actions', 'objects'] },
};
