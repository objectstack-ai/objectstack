// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the operator null guard one hop out, the sequel
// of `validation-rule-nullable-reference-hop-refused`: that one is about the
// reference being empty, this one about the related field being empty. Notice
// only: no key is removed and no D2 conversion exists, because what the rule
// should answer for an empty related field is the author's call.
export const entry: SemanticMigration = {
  id: 'validation-rule-nullable-related-field-operand-refused',
  surface:
    'data.Object validations[] (a rule\'s condition and a conditional rule\'s when, nested conditional branches '
    + 'included, on an object or an objectExtensions entry): an ordering or arithmetic operator (< <= > >= + - * / %) '
    + 'on a field read one hop through a reference (record.amount > record.invoice.amount), where the referenced object '
    + 'declares that field neither required nor with a default, with no null test on it. Refused as expression-invalid '
    + 'by os validate / lint / compile / build, by the runtime publish gate on an object write and on an '
    + 'object_extension write, and by the MCP validate_expression tool at a validation site. Not judged: equality '
    + '(== and !=), a referenced object the build or the door cannot see, a formula',
  replacement:
    'Test the related field first in the same predicate: record.invoice.amount != null && record.amount > '
    + 'record.invoice.amount. For a rule whose condition is true on a violation, the write is then accepted while the '
    + 'related field is empty. has(record.invoice.amount) is no guard, and a conditional rule whose when is '
    + 'record.invoice != null guards an empty invoice alone, so a rule through an optional reference needs both tests',
  reason:
    'Both doors accepted the rule, while the same comparison on the record\'s own nullable field was refused. A write '
    + 'whose referenced record held no value in that field was then refused at run time as unevaluable: the operator '
    + 'has no overload for null (an advisory rule is skipped instead). Stored metadata is not rewritten or refused at '
    + 'boot. The next publish of an object carrying such a rule is refused with the guard named.',
  acceptanceCriteria:
    'os validate reports no expression-invalid error saying a validation rule applies an operator to a field the '
    + 'referenced object declares as nullable; a publish of every object the package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
