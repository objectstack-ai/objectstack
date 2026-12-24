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
    + 'synced object) in a way a declared field of its type is refused for. (1) Date arithmetic on a date column '
    + '(updated_at - created_at, created_at + 1), a date column ordered against a number (created_at > 5) or read '
    + 'through a date method (created_at.getFullYear()). (2) A date column ordered against text that is computed or '
    + 'held in a field (created_at < isoDate(today()), created_at < record.name); a quoted date stays accepted. '
    + '(3) A text column (queue, _sync_source, _sync_external_id, _sync_run_id) in arithmetic or ordered against a '
    + 'number (queue > 5, _sync_external_id + 1). (4) A requiredWhen, readonlyWhen or option visibleWhen that reads '
    + 'a related record through one of the reference columns (record.owner_id.name). (2) and (3) are an error at a '
    + 'validation rule, requiredWhen, readonlyWhen, an option visibleWhen, a hook condition and the condition of a '
    + 'record-triggered flow or of a time-relative flow that sweeps its own object, and a warning elsewhere. '
    + 'At a flow condition or value expression, a hook condition and a '
    + 'standalone action\'s visible / disabled / pressed / notice visible: now given by os validate / lint / compile '
    + '/ build, as the runtime publish gate already did. In an object\'s own body, or a field or rule an '
    + 'objectExtensions entry adds (validations[], a formula expression, requiredWhen / readonlyWhen / visibleWhen / '
    + 'uiReadonlyWhen / settledWhen, an option visibleWhen, conditionalFormatting, a field group visibleWhen, an '
    + 'action predicate of the object): now given by os validate and, on an object or object_extension write, by '
    + 'the runtime publish gate too, so an object that carries a refused one cannot be saved again until it is '
    + 'rewritten. A sharing rule condition is judged on these columns too: see '
    + 'sharing-rule-condition-injected-column-type-judged',
  replacement:
    '(datetime(updated_at) - datetime(created_at)).getHours() or .getMinutes() for a span, daysBetween(created_at, '
    + 'updated_at) for one rounded to whole days, addDays / daysFromNow to shift a date, a date to order against '
    + '(created_at < daysAgo(5)), and date(created_at).getFullYear() for a date method. For (2) order against the '
    + 'date (created_at < today()), or, where text is really wanted, isoDate(date(created_at)) < isoDate(today()). '
    + 'For (3) convert the text, behind a null guard: record._sync_external_id != null && '
    + 'double(record._sync_external_id) > 1000, only where every value is numeric (double() fails on other text). '
    + 'In a field rule compare the reference itself (record.owner_id == \'usr_1\'), or copy the related value onto '
    + 'the object and read that.',
  reason:
    'The registry declares each of these columns with a type, and the runtime treats it as a declared field of that '
    + 'type. A date column is held as its ISO-8601 text, so (1) has no overload and faults on every row: a '
    + 'validation rule refuses the write, a formula reads null and a flow run fails. (4) faults too, since a field '
    + 'rule never reads the related record. (2) and (3) can evaluate today. (2) compares the stored text, so the '
    + 'answer hangs on how each side is spelled: created_at against isoDate(today()) orders an instant against a '
    + 'day. (3) answers on a row whose text is numeric (\'1001\') and '
    + 'faults on any other (\'support\'), so it breaks on the first such row. A declared field is already judged '
    + 'this way at the same places. The publish gate typed the columns where it reads objects as served, and os '
    + 'build typed declared fields only, so a flow, hook or action built clean and was refused at publish, and an '
    + 'object\'s own predicates passed both. Stored metadata is not rewritten or refused at boot: the next publish '
    + 'of an item that carries a refused expression is refused with the fix named.',
  acceptanceCriteria:
    'os validate and os build report no expression-invalid finding naming one of these columns; '
    + 'POST /api/v1/packages/PKG/publish-drafts publishes the flow, hook, action or object.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions', 'flows', 'hooks', 'actions'] },
};
