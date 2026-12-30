// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #46713 — an L2 action or hook body with a `ctx.api` read that throws at every
// call is refused at error as `body-unrunnable-read` (@objectstack/lint). It
// narrows what the authoring doors accept; no key is removed, so there is no
// tombstone. Measured first-party exposure at this change: zero (example apps,
// templates, platform objects). Not converted: a body's source is the author's
// text, and no conversion rewrites it.
export const entry: SemanticMigration = {
  id: 'body-unrunnable-reads-refused',
  surface:
    'actions[].body (an object\'s inline actions[] included) and hooks[].body whose body.language is js, on an '
    + 'action, object or hook published through the metadata doors or loaded by os validate / os build / os lint: a '
    + 'source that calls find, findOne, count, aggregate, query or insert on ctx.api itself; get, findById, list or '
    + 'first on ctx.api.object(…); a read with a query key it does not take whose value is written out and not null '
    + '(find({ name: \'A\' }), find({ sort: … }), count({ limit: 10 })); a read whose query is a non-empty text or a '
    + 'list with a written-out item (find(\'abc\'), count([\'A\'])); or a findOne that selects no record (findOne(), '
    + 'findOne({}), findOne({ id }), an empty where with no orderBy or search) or whose query is a text, a number or a '
    + 'list. An inline hook handler or action target function is read as the body the build lowers it to',
  replacement:
    'ctx.api.findOne(\'NAME\', …) becomes ctx.api.object(\'NAME\').findOne({ where: { … } }), and find, count, '
    + 'aggregate and insert likewise; get and findById become findOne({ where: { id } }); list becomes '
    + 'find({ where: { … } }); first becomes findOne({ where: { … }, orderBy: [{ field, order }] }). A condition on a '
    + 'field goes inside where; sort becomes orderBy: [{ field, order }] (order is asc or desc), select becomes '
    + 'fields: [ … ] and take becomes limit on find and findOne; on count and aggregate a sort, a projection and a '
    + 'limit are removed. Refused at error as '
    + '`body-unrunnable-read` (422 INVALID_METADATA at the action, object and hook doors), and a stored draft holding '
    + 'such a body answers publishable: false.',
  reason:
    'Each of these reads throws whatever the data is: the first two forms are not a function in a script, and the '
    + 'engine refuses an option it does not execute and a findOne that names no record. So the action failed on every '
    + 'use and the hook, under its default onError: \'abort\', failed the write that ran it, while every authoring door '
    + 'accepted the body and the draft verdict called it publishable. Nothing changes at run time. Stored metadata still loads; the next publish of '
    + 'the action, object or hook is refused until the call is replaced, and so is a rollback to a version that holds '
    + 'it; duplicating the package copies the other items and reports this one as failed. A read that throws only for '
    + 'some values, such as find({ id }), is not refused, and neither is a body that writes to ctx.api or to a handle, or '
    + 'hands one of them or the whole ctx on, since it may put a method of its own there. The source is read, not run: a call that is caught or '
    + 'guarded, one on a path that never runs, a query that is not awaited and a call in a hook with onError: \'log\' '
    + 'are refused too, also where the body or the write completes today; so is a call of a method the body puts there '
    + 'without naming ctx.api or the handle ({ ...ctx }, a prototype, eval), until it is written ctx.api.findOne = … or '
    + 'called by a name of its own; and text in a template literal nested inside another is read as code.',
  acceptanceCriteria:
    'Load every action and hook (`os validate` or `os build`): no `body-unrunnable-read` finding at '
    + 'actions[N].body.source, objects[N].actions[M].body.source or hooks[N].body.source, and each replaced read '
    + 'answers the records it names when the action or hook runs.',
  relevantWhen: { kind: 'stack-declares', keys: ['hooks', 'actions', 'objects'] },
};
