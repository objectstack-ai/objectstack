// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The null-guard check did not look behind `.orValue()` (#46878). No D2
// conversion: whether an empty field should count as the default or leave the
// condition false is the author's choice, and the two repairs differ in it.
export const entry: SemanticMigration = {
  id: 'defaulted-read-of-a-nullable-field-operand-refused',
  surface:
    'an ordering or arithmetic operator (`<` `<=` `>` `>=` `+` `-` `*` `/` `%`) on the optional read with a default of '
    + 'a field that can be empty (`record.?amount.orValue(0) > 1`), with no null test of that field before it. In '
    + 'data.Object validations[] (`condition` and `when`, nested branches and objectExtensions entries included, and '
    + 'there on a field of a related record too: `record.account.?credit.orValue(0) > 1`), a field\'s `requiredWhen`, a '
    + 'hook\'s `condition`, and the start, edge and decision conditions of a record-triggered flow. Refused as '
    + '`expression-invalid` by os validate / lint / build, by the runtime publish gate and by the MCP '
    + 'validate_expression tool. `==`, `!=` and `in` on such a read, and a formula field, are not judged',
  replacement:
    'To judge an empty field as the default, `coalesce(record.amount, 0) > 1`. To leave the condition false while the '
    + 'field is empty, `has(record.amount) && record.amount != null && record.amount > 1`. On `previous`, write '
    + '`(has(previous.amount) ? coalesce(previous.amount, 0) : 0)`. The finding names both',
  reason:
    'The default of `orValue` stands in only where the key is missing, and a record carries every field its object '
    + 'declares, so an empty field still reached the operator as null and the condition could not be evaluated. Every '
    + 'door accepted it, and then a save that left the field empty was refused (an advisory rule was skipped, a flow '
    + 'run failed). Stored metadata is not rewritten or refused at boot; the next publish of an item carrying such a '
    + 'condition is refused.',
  acceptanceCriteria:
    'os validate reports no expression-invalid error naming a read with a default of a nullable field; a record with '
    + 'the field empty saves unless the rule means to refuse it.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions', 'hooks', 'flows'] },
};
