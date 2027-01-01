// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Balance measures (`validate-balance-splits.ts`) ──────────────────────────

export const BALANCE_MEASURE_SPLIT_REFUSED_EXPLANATION: RuleExplanation = {
  rule: 'balance-measure-split-refused',
  covers: 'which dates a balance measure can be grouped by',
  paragraphs: [
    'A dataset measure with `balance` is taken on one date, the dimension it names or the dataset\'s one ' +
      '`type: \'date\'` dimension. Grouped by that date in buckets, it is answered at that end of every bucket: ' +
      'the stock at the end of each month.',
    'Three groupings have no answer, and the query is refused with `400 DATASET_INVALID`. The bare date, with ' +
      'no bucket size, gives one line for each day that has a record and says nothing of the days between. ' +
      'The date in two columns, a month beside a year, is one date twice; two dimensions over one field are ' +
      'one date, whatever their names and types. Two balances on two dates, grouped by both, would each owe ' +
      'the other\'s buckets a line.',
    'To fix the first, give the date a bucket size: `options.dateGranularity` on a dashboard widget, or ' +
      '`dateGranularity` on the dataset dimension, which is the only place for a report, a list view chart and ' +
      'a page chart. To fix the second, keep one of the columns. To fix the third, put the balances in two ' +
      'charts, or group by one of the dates.',
    'Each dataset query is judged by itself: a widget, a report\'s table and its chart, each block of a joined ' +
      'report, a list view\'s chart and a page\'s chart. A `derived` measure counts as the balances it reaches ' +
      'through `of`. It is a warning on `os validate`, `os build`, `os lint` and on the save, and refuses ' +
      'nothing; the judgement is the one the query is refused by.',
  ],
};
