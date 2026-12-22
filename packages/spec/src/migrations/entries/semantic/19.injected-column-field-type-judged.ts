// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The typed half of `flow-hook-condition-stamped-column-null-guard-at-build`:
// the date and reference verdicts the declared fields already get (see
// `record-site-date-number-ordering-refused` and
// `flow-condition-record-date-arithmetic-refused`) now cover the system columns
// the registry injects. No key is removed and no D2 conversion exists: which
// span, date or copied column the author meant is not recorded.
export const entry: SemanticMigration = {
  id: 'injected-column-field-type-judged',
  surface:
    'A CEL expression that reads a system column the object does not declare itself (created_at, updated_at; '
    + 'owner_id, created_by, updated_by, organization_id, owning_business_unit_id, queue; the _sync_ columns of a '
    + 'synced object) in a way its type cannot answer: date arithmetic on a date column '
    + '(updated_at - created_at, created_at + 1), a date column ordered against a number (created_at > 5) or read '
    + 'through a date method (created_at.getFullYear()). At a flow condition or value expression, a hook '
    + 'condition and a standalone action\'s visible / disabled / pressed / notice visible: now refused by os '
    + 'validate / lint / compile / build, as the runtime publish gate already refused it. In an object\'s own body, '
    + 'or a field or rule an objectExtensions entry adds (validations[], a formula expression, requiredWhen / '
    + 'readonlyWhen / visibleWhen / uiReadonlyWhen / settledWhen, an option visibleWhen, conditionalFormatting, a '
    + 'field group visibleWhen, an action predicate of the object): now refused by os validate and, on an object or '
    + 'object_extension write, by the runtime publish gate too. At the last body sites a requiredWhen, readonlyWhen '
    + 'or option visibleWhen that reads a related record through one of the reference columns '
    + '(record.owner_id.name) is refused as well. A sharing rule is not judged on these columns',
  replacement:
    'daysBetween(created_at, updated_at) for whole days, (datetime(updated_at) - datetime(created_at)).getHours() or '
    + '.getMinutes() for a shorter span, addDays / daysFromNow to shift a date, and a date to order against: '
    + 'created_at < daysAgo(5). In a field rule compare the reference itself (record.owner_id == \'usr_1\'), or copy '
    + 'the related value onto the object and read that.',
  reason:
    'The registry declares each of these columns with a type, and the runtime treats it as a declared field of that '
    + 'type: a date column is held as its ISO-8601 text, which CEL does no arithmetic on, so a validation rule '
    + 'record.updated_at - record.created_at refused every write (no such overload), a formula of it read null on '
    + 'every row and a flow run failed at the condition; a field rule never reads the related record, so a '
    + 'requiredWhen over record.owner_id.name refused every write (No such key). The publish gate typed the columns '
    + 'where it reads objects as served, and os build typed declared fields only, so a flow, hook or action built '
    + 'clean and was refused at publish; an object\'s own predicates passed both and failed at run time. Stored '
    + 'metadata is not rewritten or refused at boot: the next publish of an item that newly carries such an '
    + 'expression is refused with the fix named.',
  acceptanceCriteria:
    'os validate and os build report no expression-invalid finding naming one of these columns; '
    + 'POST /api/v1/packages/PKG/publish-drafts publishes the flow, hook, action or object.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions', 'flows', 'hooks', 'actions'] },
};
