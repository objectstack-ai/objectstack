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
    + 'condition, a value a flow step sets, the criteria of an assignment rule) that hands an optional read to a '
    + 'function of the standard library with no default: upper(record.addr.?city), isBlank(record.?a), '
    + 'coalesce(record.?a, 0), joinNonEmpty([record.?a, record.?b], \' \'). Every spelling of the read is meant '
    + '(record[?\'a\'], record.?a.b, record.list[?0], optional.of(x), a name bound to one by cel.bind). Not the shape: an optional '
    + 'read with its default (record.?a.orValue(\'\')), .hasValue() and .value(), and the functions that refused an '
    + 'optional already (string, size, isoDate, daysAgo)',
  replacement:
    'Give the read a default, upper(record.?addr.?city.orValue(\'\')). For isBlank, isEmpty, coalesce and the items of '
    + 'joinNonEmpty the default is null: isBlank(record.?a.orValue(null)). Or write the plain read: isBlank(record.a). '
    + 'The refusal names the spelling for the expression',
  reason:
    'The function read the optional itself and not the value in it, so the answer was wrong on every record and nothing '
    + 'said so: upper gave the text [OBJECT OPTIONAL], which was stored, isBlank was always false, isEmpty always true, len 0, '
    + 'and round, daysBetween and rmbUpper failed. Operators and the functions with typed parameters refused an '
    + 'optional already. The check refuses the call now, as cel-optional-read, and a call stored before fails where '
    + 'it is evaluated. A stored formula field, computed field or default value is then empty, with a warning in the '
    + 'server log. A stored validation rule or requiredWhen with such a call refuses each save that evaluates it, '
    + 'also where it answered right on a filled field (!isBlank(record.?a) && record.a > 1). A stored hook condition '
    + 'refuses each operation it guards. A stored flow with it in a condition or in a value is not registered at the '
    + 'next start, so none of its runs start. ADR-0032 / ADR-0087.',
  acceptanceCriteria:
    'os validate and os build report no cel-optional-read finding; POST /api/v1/packages/PKG/publish-drafts publishes '
    + 'the item that carries the expression; a save of a record with the field empty and one with it filled both '
    + 'answer as the rule means. For stored flows, os migrate meta --stored lists no registerFlow TODO (it exits 0 '
    + 'also with one, so read the list). The server log has no "was given an optional value". For a stored computed field, '
    + 'run os migrate stored-expressions --changed --apply to correct the records that hold [OBJECT OPTIONAL].',
  relevantWhen: {
    kind: 'stack-declares',
    keys: ['objects', 'objectExtensions', 'actions', 'pages', 'hooks', 'assignmentRules', 'flows', 'data'],
  },
};
