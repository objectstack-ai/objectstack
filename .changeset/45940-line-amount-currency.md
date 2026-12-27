---
'@object-ui/fields': patch
'@object-ui/plugin-form': patch
---

An amount in a line table is shown in its own line's currency. Where each line states its currency itself (`currencyMode: 'record'` with a `currencyField` on the same record), a `record:line_items` table and the line table of a form put the home currency's sign on every line, so 1,200 yen read and printed as `$1,200.00`. The sign and the decimals now follow the line, for a stored amount, a formula and a roll-up; an amount with no currency, or whose currency the reader may not see, shows no sign. An amount with a `fixed` currency shows that one. The total under lines in several currencies is one sum for each currency instead of one mixed sum. The Subtotal, Tax and Total under a form's lines no longer carry the home currency's sign when every column of the lines is typed and their amounts are in another currency.

Clause-②: no
Metadata-protocol: none
