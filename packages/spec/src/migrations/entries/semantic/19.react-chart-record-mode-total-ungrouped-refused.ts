// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of a react page's chart that totals a per-record
// currency amount or unit quantity (#45562). Notice only: no key is removed and
// no D2 conversion exists, because one total per currency and one total in the
// home currency are different charts, and only the author knows which was meant.
export const entry: SemanticMigration = {
  id: 'react-chart-record-mode-total-ungrouped-refused',
  surface:
    'An `<ObjectChart objectName aggregate={{…}}>` in the `source` of a page of `kind: \'react\'` that takes the `sum`, '
    + '`avg`, `min` or `max` of a field of its object declared `currencyConfig.currencyMode: \'record\'` or '
    + '`unitConfig.unitMode: \'record\'`, when `groupBy` is not that field\'s `currencyField` or `unitField`, and always '
    + 'when the `currencyField` is a path to the parent\'s code. Each is now a `measure-record-mode-ungrouped-refused` '
    + 'error in `os validate` / `lint` / `build`; before, nothing reported it. Only an aggregate written in the source '
    + 'as plain values is judged. A page saved or published on a server is not judged for it',
  replacement:
    'For one bar per currency or unit, group by the code or unit field. For totals in one currency under another '
    + 'category, aggregate the amount\'s home field (`currencyConfig.homeAmount.field`, declaring `homeAmount` first if '
    + 'it has none); this is the only fix for an amount whose currency follows its parent. Or chart a dataset with a '
    + 'dimension over the code field and one over the category',
  reason:
    'Such a page passed every check, and the chart then failed when someone opened the page, because the server '
    + 'refuses a query that adds 100 USD to 100 EUR (400 INVALID_FIELD). A dataset measure was already refused for the '
    + 'same total. Stored metadata is not rewritten or refused.',
  acceptanceCriteria:
    'os validate reports no measure-record-mode-ungrouped-refused error on a page.',
  relevantWhen: { kind: 'stack-declares', keys: ['pages'] },
};
