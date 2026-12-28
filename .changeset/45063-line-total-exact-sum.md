---
'@object-ui/fields': patch
'@object-ui/plugin-form': patch
---

fix(ui): the total of an order's lines is their exact sum, so the order can be saved

Clause-②: yes (widening)
Metadata-protocol: none

A form that writes the sum of its lines into a field of the parent (`totalField`) added them in binary. Three lines of `71.05`, `720` and `1451851.84` gave `1452642.8900000001`, and a total field with two decimals refused the whole save, although every amount and the total on the screen were right.

The total is now the exact sum, with as many decimals as the amount that has the most. This holds for the line table of a record page, for a parent form with its lines, for the subtotal over several collections and for the total under the table. The total is not rounded to the scale of its field: an amount with too many decimals is still refused.

`@object-ui/fields` exports the sum as `decimalSum(values)`.
