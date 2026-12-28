// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// An import stores the digits its columns declare. A semantic entry and not a
// conversion: the digits are the remote table's, which no stack holds, and
// how a longer value is to be rounded is the author's choice.
export const entry: SemanticMigration = {
  id: 'imported-columns-keep-their-declared-digits',
  surface:
    'A write into an object imported from an external table with writes allowed (`external.writable: true` on a datasource '
    + 'with `external.allowWrites`), of a number with more decimal places or more digits than its column declares, after '
    + 'the table is imported again: a flow\'s create_record or update_record that writes a computed amount, a form, an '
    + 'API request, a sync or a hook',
  replacement:
    'Round the value where it is computed, to the places the column keeps. In a flow, for two places: '
    + '{ dialect: \'cel\', source: \'round(price * 100.0) / 100.0\' }; for a whole number: '
    + '{ dialect: \'cel\', source: \'round(price)\' }. To keep more digits, widen the column in its own database and import '
    + 'the table again',
  reason:
    'An import now stores each number column\'s declared digits as the field\'s `precision` and `scale`. PostgreSQL and MySQL '
    + 'rounded a longer value and answered that it was saved, so 19.995 was kept as 20; the write now answers 400 '
    + 'VALIDATION_FAILED, with `max_scale` or `max_precision` for the field, and stores nothing. An object that is not '
    + 'imported again keeps its fields as they are',
  acceptanceCriteria:
    'After the import, each field its `review` names as taking fewer digits is known to the people whose flows and '
    + 'integrations write it, and each of those writes rounds first: no run or request fails with max_scale or max_precision.',
};
