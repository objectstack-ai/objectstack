// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The null-guard check saw a field read with a dot and not one read with
// brackets (#47965). No D2 conversion: whether an empty field should count as
// a default or leave the condition false is the author's choice.
export const entry: SemanticMigration = {
  id: 'bracket-read-of-a-nullable-field-operand-refused',
  surface:
    'an ordering or arithmetic operator (`<` `<=` `>` `>=` `+` `-` `*` `/` `%`) on a field that can be empty, read with '
    + 'its name in brackets (`record[\'amount\'] > 1`, `record[?\'amount\'].orValue(0) > 1`), with no null test of that '
    + 'field before it. In data.Object validations[] (`condition` and `when`, nested branches and objectExtensions '
    + 'entries included), a field\'s `requiredWhen`, a hook\'s `condition`, and the start, edge and decision conditions '
    + 'of a record-triggered flow. Refused as `expression-invalid` by os validate / lint / build, by the runtime '
    + 'publish gate and by the MCP validate_expression tool. A name that is computed (`record[vars.field]`), `==`, `!=` '
    + 'and `in`, and a formula field, are not judged',
  replacement:
    'To leave the condition false while the field is empty, `has(record.amount) && record.amount != null && '
    + 'record.amount > 1`. To judge an empty field as a default, `coalesce(record.amount, 0) > 1`. On `previous`, which '
    + 'is null on an insert, `(has(previous.amount) ? coalesce(previous.amount, 0) : 0) > 1`',
  reason:
    '`record[\'amount\']` and `record.amount` are the same read, and the engine cannot order or calculate with the null '
    + 'either one gives for an empty field. The check refused the dot spelling alone, so the bracket spelling was '
    + 'accepted, and then a save that left the field empty was refused (an advisory rule was skipped, a flow run '
    + 'failed). Stored metadata is not rewritten or refused at boot; the next publish of an item carrying such a '
    + 'condition is refused.',
  acceptanceCriteria:
    'os validate reports no expression-invalid error naming a nullable field that the condition reads with brackets; a '
    + 'record with the field empty saves unless the rule means to refuse it.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions', 'hooks', 'flows'] },
};
