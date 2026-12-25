---
'@object-ui/fields': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-kanban': patch
'@object-ui/plugin-list': patch
---

fix(ui): a board's lane totals a quantity only inside one unit, and names the unit

Clause-②: no
Metadata-protocol: none

- **A lane of one unit names it.** The total of a lane (`kanban.summarizeField`) over a quantity with `unitMode: 'record'` was a bare number (`32.50`). It now shows the unit's name (`32.50 kilogram`), also when no card shows the quantity.
- **A lane of more than one unit shows no total.** The lane added 20 jin, 12.5 jin and 6.8 kilogram to `39.30`. It now leaves the total out, as a list's footer does. The same holds for a lane where a quantity names no unit.
- **The statistic at a lane's foot.** `kanban.summary` with `sum`, `avg`, `min` or `max` over such a quantity drew nothing, because the server refuses a figure over mixed units. It now draws the figure of each lane of one unit.
- **Counts on a board over a lookup field.** On such a board that totals a quantity of this kind, the same refusal also took the lanes' record counts. They are back.
- **Amounts in each record's own currency.** An amount with `currencyMode: 'record'` follows the same rule: `$30.00` on a lane of one currency, no total on a lane of several.
- **What stays the same.** A quantity with a fixed unit, a plain number and an amount in one currency total as before.
