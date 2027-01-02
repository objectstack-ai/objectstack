// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A library function whose parameter has no type let an optional value through
// (#48015). A structured TODO, not a D2 conversion: the default is the author's,
// and a rule that never fired starts to fire once it is rewritten.
export const entry: SemanticMigration = {
  id: 'optional-value-as-function-argument-refused',
  surface:
    'A CEL expression at every site that takes CEL (formula field, stored computed field, default value, seed value, '
    + 'validation rule, field and option conditions, action visible / disabled / pressed, hook condition, flow '
    + 'condition, a value a flow step sets, an approver expression, publicSharing.eligibility, the criteria of an assignment rule) that hands an optional read to a '
    + 'function of the standard library with no default: upper(record.addr.?city), isBlank(record.?a), '
    + 'coalesce(record.?a, 0), joinNonEmpty([record.?a, record.?b], \' \'). Every spelling of the read is meant '
    + '(record[?\'a\'], record.?a.b, record.list[?0], optional.of(x), a name bound to one by cel.bind). Not the shape: an optional '
    + 'read with its default (record.?a.orValue(\'\')), .hasValue() and .value(), and the functions that refused an '
    + 'optional already (string, size, isoDate, daysAgo)',
  replacement:
    'Give the read a default, upper(record.?addr.?city.orValue(\'\')). For isBlank, isEmpty, coalesce and the items of '
    + 'joinNonEmpty the default is null: isBlank(record.?a.orValue(null)). Or, where the record always carries the key, '
    + 'write the plain read: isBlank(record.a). An action visible and a key inside a json field may miss the key: '
    + 'give the default there',
  reason:
    'The function read the optional itself and not the value in it, so the answer was wrong on every record and nothing '
    + 'said so: upper gave the text [OBJECT OPTIONAL], which was stored, isBlank was always false, isEmpty always true, len 0, '
    + 'and round, daysBetween and rmbUpper failed. Operators and the functions with typed parameters refused an '
    + 'optional already. The check refuses the call now, as cel-optional-read or, where it cannot name a read, as '
    + 'invalid-cel, and a call stored before fails where it is evaluated. Refused then: the save, by a validation rule '
    + 'of severity error and by requiredWhen, also of a record with the field filled; '
    + 'the write that a readonlyWhen or an option\'s visibleWhen judges; each operation that a hook '
    + 'condition guards; a link under publicSharing.eligibility, also the opening of one issued before; a seed value; the step of an approver expression. A '
    + 'flow with it in a condition or in a value is not registered at the next start, so none of its runs start. '
    + 'Changed with no refusal: an advisory rule is not applied; an assignment rule entry does not match, so the '
    + 'record goes to a later entry or has no owner; the visibleWhen of a field or a section in a form shows it, and a field that is also required must be filled (a create that leaves it empty and an update that clears it are refused); '
    + 'the visibleWhen of a field group, a page block or a tab and the visible of a navigation entry hide it for everybody; '
    + 'an agent\'s trigger.condition does not run the agent; a button\'s visible hides '
    + 'it and its disabled disables it, for everybody; a formula field, a computed field and a default value are '
    + 'empty. ADR-0032 / ADR-0087.',
  acceptanceCriteria:
    'os validate and os build of this release report no finding that says "an optional value needs a default" or "is an optional read"; '
    + 'neither judges every place, so a search of the whole project for the plain texts ".?", "[?" and "optional." finds no such call either. Not judged, among '
    + 'others: the criteria of an assignment rule, an expression as a default value or a seed value, '
    + 'publicSharing.eligibility, the conditions of the built-in Edit and Delete and of a bulk action, the visibleWhen of a '
    + 'page block, a tab, or a section or field of a form view, the visible of a navigation entry; '
    + 'POST /api/v1/packages/PKG/publish-drafts publishes the item that carries the expression; a save of a record '
    + 'with the field empty and one with it filled both answer as the rule means. For flows saved in the interface, '
    + 'os migrate meta --stored lists no registerFlow TODO (it exits 0 also with one, so read the list). No command names '
    + 'the objects, rules, hooks, actions, assignment rules, pages, navigation, views and agents saved in the interface: bring a syncable package into '
    + 'files with os pull, run os validate and search there too, and look through the others for the same three texts. The server log has no "an optional '
    + 'value needs a default"; what only the browser evaluates (among others page blocks, tabs, navigation, buttons, form sections, field groups, a field that is not required) is not in it. For a '
    + 'stored computed field, run os migrate stored-expressions --changed --apply to correct the records that hold '
    + '[OBJECT OPTIONAL].',
  relevantWhen: {
    kind: 'stack-declares',
    keys: ['objects', 'objectExtensions', 'actions', 'pages', 'hooks', 'assignmentRules', 'flows', 'data'],
  },
};
