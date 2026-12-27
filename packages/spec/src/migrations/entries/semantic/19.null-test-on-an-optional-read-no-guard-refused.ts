// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The null-guard check credited a test spelled on the optional read
// (`record.?a`), which the engine answers as "not blank" for an empty field.
// No D2 conversion: the test may be the author's only one, and what the rule
// should answer for an empty field is theirs to confirm.
export const entry: SemanticMigration = {
  id: 'null-test-on-an-optional-read-no-guard-refused',
  surface:
    'a null test spelled on the optional read of a field (`!isBlank(record.?amount)`, `record.?amount != null`) as the '
    + 'only guard of an ordering or arithmetic operator on that field, or, in a conditional rule\'s `when`, of a read '
    + 'through that reference (`record.invoice.number`). In data.Object validations[] (`condition` and `when`, nested '
    + 'branches and objectExtensions entries included), a field\'s `requiredWhen`, a hook\'s `condition`, and the '
    + 'start, edge and decision conditions of a record-triggered flow. Refused as `expression-invalid` by os validate / '
    + 'lint / build, by the runtime publish gate and by the MCP validate_expression tool',
  replacement:
    'Spell the test on the plain read: `!isBlank(record.amount)` or `record.amount != null`. The finding names it',
  reason:
    'The optional read of an empty field is a value that is not blank, so `!isBlank(record.?amount)` is true for it and '
    + 'the operator is reached with nothing to compare; `record.?amount != null` cannot be evaluated on any record. '
    + 'Every door accepted the rule, and a save that left the field empty was then refused as unevaluable (an advisory '
    + 'rule was skipped, a flow run failed). Stored metadata is not rewritten or refused at boot; the next publish of '
    + 'an item carrying such a test is refused.',
  acceptanceCriteria:
    'os validate reports no expression-invalid error saying a null test spelled on an optional read guards nothing; a '
    + 'record with the field empty saves unless the rule means to refuse it.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions', 'hooks', 'flows'] },
};
