---
'@object-ui/plugin-form': minor
'@objectstack/spec': minor
---

fix(plugin-form): the inline grid draws a totals line only where the metadata declares one

Clause-②: no
Metadata-protocol: semantic

<!-- adr-0087: registered inline-grid-total-only-where-declared -->

**BREAKING** FROM a line grid that totals a column the metadata never named TO a total drawn only where `amountField` names the column. Metadata that relied on the guess still parses, and its forms lose the total, with the Subtotal / Tax / Total block on a parent that has a `tax_rate` field. `os migrate meta --from 19.0` lists each such grid with the path to edit and the column 19.0 summed.

The line grid of a master-detail child (the New / Edit form and the record page's body table in its edit state) used to sum a column nobody named: a computed numeric column, else one named `amount`, `total`, `subtotal`, `line_total`, `line_amount` or `net_amount`, else the last currency column, else the last numeric one. A grid of quantities or unit prices could show their sum as if it were the amount owed. That guess is gone. A totals line, and the Subtotal / Tax / Total stack under it, is drawn only where it is declared: `amountField` on the parent's field group that places the child (`fieldGroups[].relatedList`), or `amountField` on a page's master-detail entry. With neither, no total is drawn.

The `object-master-detail-form` schema's `details[].amountField` documented default changes with it in `@objectstack/spec` (minor: an entry with no `amountField` no longer gets a derived total), and its description now states the same rule: a running total is drawn only where it is declared, and nothing is derived from the grid's columns.

The record page's body table now also honours the placing group's `amountField`: it sums the declared column where it used to sum the guessed one.

To keep a total you see today, declare the column it sums on the parent's field group that places the child:

```ts
fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'invoice_line', inlineEdit: 'grid', amountField: 'amount' }],
```
