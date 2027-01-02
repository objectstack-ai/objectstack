// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of a page block that totals a per-record currency
// amount or unit quantity (#47978), the metadata page's half of
// `react-chart-record-mode-total-ungrouped-refused`. Notice only: no key is
// removed and no D2 conversion exists, because one total per currency and one
// total in the home currency are different figures, and only the author knows
// which was meant.
export const entry: SemanticMigration = {
  id: 'page-block-record-mode-total-ungrouped-refused',
  surface:
    'A page block that sends its own aggregate query, an `object-chart` or `object-metric` (`properties.aggregate`) or '
    + 'an `element:number` (`properties.aggregate` and `field`), when it takes the `sum`, `avg`, `min` or `max` of a '
    + 'field of its object declared `currencyConfig.currencyMode: \'record\'` or `unitConfig.unitMode: \'record\'` '
    + 'without grouping by that field\'s `currencyField` or `unitField`, and always when the `currencyField` is a path '
    + 'to the parent\'s code. Each is now a `measure-record-mode-ungrouped-refused` error in `os validate` / `lint` / '
    + '`build` and when the page is saved or published; before, nothing reported it. A chart bound to a `dataset` is '
    + 'not judged here',
  replacement:
    'For one total, aggregate the amount\'s home field (`currencyConfig.homeAmount.field`, declaring `homeAmount` first '
    + 'if it has none); this is the only fix for an amount whose currency follows its parent. For one figure per '
    + 'currency or unit, use an `object-chart` whose `aggregate.groupBy` is the code or unit field',
  reason:
    'Such a page passed every check, and the block then showed an error each time someone opened the page, because the '
    + 'server refuses a query that adds 100 USD to 100 EUR (400 INVALID_FIELD). A dataset measure was already refused '
    + 'for the same total. Stored pages are not rewritten or refused at boot; the next save or publish of a page that '
    + 'carries such a block is refused with the fix named.',
  acceptanceCriteria:
    'os validate reports no measure-record-mode-ungrouped-refused error on a page; a save or publish of every page the '
    + 'package carries succeeds.',
  relevantWhen: { kind: 'stack-declares', keys: ['pages'] },
};
