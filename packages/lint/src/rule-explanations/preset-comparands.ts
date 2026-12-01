// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Filter comparands (`validate-preset-comparands.ts`) ────────────────────

export const FILTER_PRESET_COMPARAND_EXPLANATION: RuleExplanation = {
  rule: 'filter-preset-comparand',
  covers: 'where a date-range preset name is understood',
  paragraphs: [
    'The 13 dashboard date-range presets (`last_30_days`, `this_quarter`, …) are real names only in ' +
      'the dashboard date-filter positions — `dateRange.defaultRange` and a date global filter\'s ' +
      '`defaultValue` — where the console lowers them to `{date-macro}` bounds before any query. As a ' +
      'bare filter comparand nothing resolves them: a declared `date` / `datetime` field refuses the ' +
      'query at the engine (`INVALID_FILTER`, 400), and any other column compares the literal string. ' +
      'Measured before the refusal: `$gte "last_30_days"` answered 200 with 0 rows where ' +
      '`{30_days_ago}` found 38.',
    'Two arms. An ordering position — `$gt` / `$gte` / `$lt` / `$lte`, a `$between` endpoint, and ' +
      'their infix and view-rule spellings — is refused on any column: an ordered comparison against a ' +
      'preset name has no legitimate reading. An equality or membership position — bare, `$eq` / ' +
      '`$ne`, `$in` / `$nin` and their spellings — is refused only on a declared `date` / `datetime` ' +
      'field, because a picklist column may store a value named like a preset. A bare value is ' +
      'reported under the operator it lowers to, `$eq`.',
    'The fix is the preset\'s `{date-macro}` window, which the verdict names — ' +
      '`{ $between: [START, END] }`, its first day through its last, and a rolling preset\'s last day ' +
      'is `{today}` — or an ISO date. The schema ' +
      'door refuses the Mongo-shape ordering positions too, with the whole explanation in its ' +
      'refusal; this rule also reaches view filter rules and filter-array triples, which no condition ' +
      'parse touches, and is the one door for the equality arm.',
    'Not judged: a filter no ancestor binds to an object, an object or dataset the stack does not ' +
      'declare, a `time` field, and a field the object does not declare (the `*-filter-field-unknown` ' +
      'rules\' finding).',
  ],
};
