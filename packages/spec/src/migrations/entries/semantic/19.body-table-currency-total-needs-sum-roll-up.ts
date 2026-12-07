// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #39800 — the totals row of a record's body table adds up a `currency` column
// only when the parent declares a `sum` roll-up over it, the rule a `number`
// column already followed (#29943). Maintainer ruling 7449202435, Option 1
// (「只合计声明了汇总的列」). Notice only: no key is added or refused and no
// D2 conversion exists, since which money column adds up is the author's to
// say. The printed guidance below names no tracker id (the os migrate meta
// guidance pin).
export const entry: SemanticMigration = {
  id: 'body-table-currency-total-needs-sum-roll-up',
  surface:
    'objects[].fields.<amount> (a currency field) of a child drawn as a body table of its parent\'s record page '
    + '(a FK declaring relatedList \'primary\', or a parent fieldGroups[].relatedList naming the child), where the '
    + 'parent declares no summary field with summaryOperations.function \'sum\' over that field of the child',
  replacement:
    'Nothing to replace for a rate (a unit price, a list price, a unit cost): its column no longer shows a total, '
    + 'which is the intended reading. To keep a total under an amount column, declare on the PARENT object a '
    + '`summary` field whose `summaryOperations` names the child object, that stored `currency` field and '
    + '`function: \'sum\'` — `{ type: \'summary\', summaryOperations: { object: \'<child>\', field: \'<amount>\', '
    + 'function: \'sum\' } }` — and backfill existing parents with `os migrate summary-nulls --apply`. A '
    + '`formula` column cannot be rolled up: store the amount as a `currency` field carrying the same '
    + '`expression`. A `record`-mode amount whose rows carry their own code in a sibling field cannot be rolled up '
    + 'either (a sum across currencies is refused at registration): its consolidated figure is a `sum` roll-up '
    + 'over the stored home-currency amount, shown as its own column',
  reason:
    'Before this release a record page\'s body table added up every `currency` column, whatever it held, so a '
    + 'rate column was summed: two lines at 50,000 and 75,000 a unit showed a total of 125,000 under the unit '
    + 'price. A currency column now follows the rule a number column already followed: it is totalled only where '
    + 'the parent declares it additive with a `sum` roll-up, which is also where the figure comes from. A body '
    + 'table whose parent rolls none of its columns up draws no totals row. A `record`-mode amount whose rows '
    + 'carry their own code was totalled when every row came back in one currency; no roll-up can be declared '
    + 'over it, so it shows no total now. The metadata is unchanged and still parses, which is why this is '
    + 'registered: what a currency column of a body table means for its totals row has changed. Not changed: '
    + 'the editable line-item grid\'s Subtotal, Tax and Total, and list-view column summaries. Measured in this '
    + 'repository: the CRM opportunity lines lose the unit price total and keep the amount total, the showcase '
    + 'account\'s projects lose the budget total, the showcase expense and invoice lines keep their amount '
    + 'totals. Deployed metadata was NOT measured. ADR-0035 as amended, ADR-0144 D6, ADR-0087',
  acceptanceCriteria:
    'On the record page of a parent whose body table has a currency column the parent rolls up with `sum`, the '
    + 'totals row shows that column\'s total in its currency. A currency column with no such roll-up shows no '
    + 'total, and a body table whose parent rolls none of its columns up shows no totals row. `os validate` '
    + 'reports no new issue.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
