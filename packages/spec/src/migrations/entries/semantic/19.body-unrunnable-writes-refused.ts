// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #43406 — an L2 action or hook body that calls `upsert`, `updateMany`,
// `deleteMany` or `deleteById` on a `ctx.api.object(…)` handle is refused at
// error as `body-unrunnable-write` (@objectstack/lint). It narrows what the
// authoring doors accept; no key is removed, so there is no tombstone.
// Measured first-party exposure at this change: zero (example apps, platform
// objects). Not converted: a body's source is the author's text, and no
// conversion rewrites it.
export const entry: SemanticMigration = {
  id: 'body-unrunnable-writes-refused',
  surface:
    'actions[].body (an object\'s inline actions[] included) and hooks[].body whose body.language is js, on an '
    + 'action, object or hook published through the metadata doors or loaded by os validate / os build / os lint: a '
    + 'source that calls upsert, updateMany, deleteMany or deleteById on ctx.api.object(…). An inline hook handler or '
    + 'action target function that calls one is read as the body the build lowers it to',
  replacement:
    'updateMany becomes update({ … }, { where, multi: true }); deleteMany becomes delete({ where, multi: true }); '
    + 'deleteById becomes delete({ where: { id } }); upsert becomes a findOne (which needs the api.read capability), '
    + 'then update({ id, … }) when there is a record or insert({ … }) when there is none, with the field it matches '
    + 'on declared unique: true. Refused at error as `body-unrunnable-write` (422 INVALID_METADATA at the action, '
    + 'object and hook doors), and a stored draft holding such a body answers publishable: false.',
  reason:
    'No script can run these four: the first three have no implementation behind the names the sandbox installs, and '
    + 'the sandbox does not install deleteById. So the call failed each time the body reached it and wrote nothing, '
    + 'while every authoring door accepted the body and the draft verdict called it publishable. At run time '
    + 'upsert, updateMany and deleteMany now answer VALIDATION_ERROR (400) with the form to write instead of an error '
    + 'with no code. Stored metadata still loads; the next publish of the action, object or hook is refused until the '
    + 'call is replaced.',
  acceptanceCriteria:
    'Load every action and hook (`os validate` or `os build`): no `body-unrunnable-write` finding at '
    + 'actions[N].body.source, objects[N].actions[M].body.source or hooks[N].body.source, and each replaced call '
    + 'writes the records it names when the action or hook runs.',
  relevantWhen: { kind: 'stack-declares', keys: ['hooks', 'actions', 'objects'] },
};
