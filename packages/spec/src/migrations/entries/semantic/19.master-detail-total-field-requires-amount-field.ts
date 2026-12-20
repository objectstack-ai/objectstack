// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #41466 — a `record:line_items` node or an `object-master-detail-form`
// detail entry that saves a parent total (`totalField`) must name the child
// column it sums (`amountField`). Both renderers used to sum a column chosen by
// its name (`amount`) when none was named; under maintainer ruling 7720512413
// (「元数据明确写了合计的才合计」) the parse refuses `totalField` without
// `amountField`. The D2 conversion `master-detail-amount-field-defaulted` writes
// the column each renderer summed wherever this stack proves it. What stays is
// the detail entry whose column it cannot prove (the child object is not in the
// stack, or its relationship field cannot be named): it is left as stored with
// a TODO, and this entry tells the upgrader what to decide.
export const entry: SemanticMigration = {
  id: 'master-detail-total-field-requires-amount-field',
  conversionIds: ['master-detail-amount-field-defaulted'],
  surface:
    'pages[] components: a `record:line_items` node\'s properties and each `object-master-detail-form` '
    + '`details[]` entry that sets `totalField` and no `amountField`',
  replacement:
    'Set `amountField` on the entry to the numeric child column the total should sum, for example '
    + '`{ childObject: \'order_line\', totalField: \'total_amount\', amountField: \'line_total\' }`; or delete '
    + '`totalField` where no parent total should be saved. The upgrade writes the column itself where the '
    + 'stack carries the child object and the column is provable; an entry it could not prove is left as stored '
    + 'and reported as a TODO, and the parse refuses it until the column is named.',
  reason:
    'Both renderers filled a missing `amountField` with the child column named `amount`, a column chosen by '
    + 'its name: a child with no such column saved 0 to the parent. The maintainer ruled that a total is made '
    + 'only where the metadata says so. The conversion writes the column each renderer summed where the stack '
    + 'proves it. For a detail entry whose summed column could not be proved (the child object is not one row of '
    + 'the stack or of the stored object rows beside a stored page, its relationship field cannot be named, or '
    + 'at rest neither that field nor the parent\'s placing group declares a column and the child declares no '
    + '`amount` field), writing `amount` would pick the column by name again, '
    + 'so the entry is left as a TODO: set `amountField` to the child column the total should sum, or delete '
    + '`totalField`. Deployed metadata was NOT measured.',
  acceptanceCriteria:
    'No `record:line_items` node and no `object-master-detail-form` detail entry declares `totalField` '
    + 'without `amountField`; `os validate` reports no `totalField` refusal, and the saved parent total equals '
    + 'the sum of the named child column.',
  relevantWhen: { kind: 'stack-declares', keys: ['pages', 'objects'] },
};
