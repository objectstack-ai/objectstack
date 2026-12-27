// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #43117 — an L2 action or hook body whose `ctx.api.object(…).delete` is given
// an argument that is no options bag naming a record is refused at error as
// `body-delete-options-invalid` (@objectstack/lint). It narrows what the
// authoring doors accept; no key is removed, so there is no tombstone.
// Measured first-party exposure at this change: zero (example apps, platform
// objects). Not converted: a body's source is the author's text, and no
// conversion rewrites it.
export const entry: SemanticMigration = {
  id: 'body-delete-options-invalid-refused',
  surface:
    'actions[].body (an object\'s inline actions[] included) and hooks[].body whose body.language is js, on an '
    + 'action, object or hook published through the metadata doors or loaded by os validate / os build / os lint: a '
    + 'source that calls ctx.api.object(…).delete with a record id, a list, nothing, or an object that names no '
    + 'record or holds a key that is not a delete option, such as delete(id), delete(id, { … }) or delete({ id })',
  replacement:
    'Name the record inside where, delete({ where: { id } }), or a list of ids with delete({ where: { id: { $in: '
    + 'ids } }, multi: true }). Refused at error as `body-delete-options-invalid` (422 INVALID_METADATA at the '
    + 'action, object and hook doors), and a stored draft holding such a body answers publishable: false.',
  reason:
    'delete takes its options as its one argument, and the engine refuses a call that names no record by where.id '
    + 'and does not say multi, or that carries an option it does not know. So the call failed each time the body '
    + 'reached it and deleted nothing, while every authoring door accepted the body and the draft verdict called it '
    + 'publishable. A call is refused when it can never delete. A plain name or a path spelled like a record id is '
    + 'taken for one unless the body puts something else there; a path that ends in id or _id always is, so whole '
    + 'options held in such a member are refused too, and need another name or to be written in the call. Stored '
    + 'metadata still loads; the next publish of the action, object or hook is refused until the call is corrected.',
  acceptanceCriteria:
    'Load every action and hook (`os validate` or `os build`): no `body-delete-options-invalid` finding at '
    + 'actions[N].body.source, objects[N].actions[M].body.source or hooks[N].body.source, and each corrected call '
    + 'deletes the record when the action or hook runs.',
  relevantWhen: { kind: 'stack-declares', keys: ['hooks', 'actions', 'objects'] },
};
