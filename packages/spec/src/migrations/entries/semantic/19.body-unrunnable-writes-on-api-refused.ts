// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #46970 — an L2 action or hook body that calls a write on `ctx.api` itself is
// refused at error as `body-unrunnable-write` (@objectstack/lint). It narrows
// what the authoring doors accept; no key is removed, so there is no tombstone.
// Measured first-party exposure at this change: zero (example apps, skills,
// docs). Not converted: a body's source is the author's text, and no conversion
// rewrites it.
export const entry: SemanticMigration = {
  id: 'body-unrunnable-writes-on-api-refused',
  surface:
    'actions[].body (an object\'s inline actions[] included) and hooks[].body whose body.language is js, on an '
    + 'action, object or hook published through the metadata doors or loaded by os validate / os build / os lint: a '
    + 'source that calls update, updateById, updateEach, delete, upsert, updateMany, deleteMany or deleteById on ctx.api '
    + 'itself, without .object(…). An inline hook handler or action target function is read as the body the build '
    + 'lowers it to',
  replacement:
    'ctx.api.update(\'NAME\', …) becomes ctx.api.object(\'NAME\').update({ id, … }), and updateById, updateEach and '
    + 'delete likewise; delete takes its options, delete({ where: { id } }). updateMany becomes '
    + 'update({ … }, { where, multi: true }), deleteMany becomes delete({ where, multi: true }), deleteById becomes '
    + 'delete({ where: { id } }), and upsert becomes a findOne, then update or insert. Refused at error as '
    + '`body-unrunnable-write` (422 INVALID_METADATA at the action, object and hook doors), and a stored draft holding '
    + 'such a body answers publishable: false.',
  reason:
    'ctx.api offers object and transaction, and no write, so each of these calls is not a function. The action failed '
    + 'on every use and the hook, under its default onError: \'abort\', failed the write that ran it, while every '
    + 'authoring door accepted the body and the draft verdict called it publishable. Nothing changes at run time. Stored '
    + 'metadata still loads; the next publish of the action, object or hook is refused until the call is replaced, and so '
    + 'is a rollback to a version that holds it; duplicating the package copies the other items and reports this one as '
    + 'failed. The source is read, not run: a call that is caught or guarded, one on a '
    + 'path that never runs and a call in a hook with onError: \'log\' are refused too, also where the body or the write '
    + 'completes today; so is a call of a method the body puts there without naming ctx.api ({ ...ctx }, a prototype, '
    + 'eval), and text in a template literal nested inside another is read as code. A body that writes to ctx.api or to a handle, or hands one of them or the whole ctx on, is not '
    + 'judged, since it may put a method of its own there.',
  acceptanceCriteria:
    'Load every action and hook (`os validate` or `os build`): no `body-unrunnable-write` finding at '
    + 'actions[N].body.source, objects[N].actions[M].body.source or hooks[N].body.source, and each replaced call '
    + 'writes the records it names when the action or hook runs.',
  relevantWhen: { kind: 'stack-declares', keys: ['hooks', 'actions', 'objects'] },
};
