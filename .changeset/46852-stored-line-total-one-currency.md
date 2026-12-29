---
'@object-ui/plugin-form': patch
'@object-ui/i18n': patch
'@objectstack/lint': patch
'@objectstack/spec': minor
---

fix(plugin-form): a document's stored total is never a sum of several currencies

Clause-②: no
Metadata-protocol: semantic

A create or edit form with lines, and the line table on a record page, can save the sum of the lines into a field of the document (`totalField`). They added the numbers alone: a claim with ¥1,200 and $101 was stored with a total of 1301, and read as $1,301.00.

**What `totalField` receives now:**

- **Lines in one currency, the total field's own:** the sum, as before.
- **Lines in several currencies:** the save empties the field, and the lines say "No total is saved: the lines are in several currencies".
- **Lines all in one currency that is not the total field's:** the field is emptied too, and the lines name both currencies. Ten bills in yen read as dollars before. This is judged where the amount states its currency (`currencyMode: 'record'` or `'fixed'`) and the total is a `currency` field.
- **A person who is not sent the lines' currency code:** their save leaves the total as it is.

A total that is stored already is corrected when its document is saved with a change, not before. A list, a report or a condition that reads the total finds it empty for such a document, and a total field that is `required` refuses the save.

**For one total in the organization's currency**, let the server work it out: give the amount a home amount (`currencyConfig.homeAmount`), make the total a `summary` over it, and delete `totalField` from the block. If a document and its lines are always in one currency, keep the code on the document and let the amount follow it (`currencyField: 'MASTER_DETAIL_FIELD.CODE_FIELD'`).

`os validate`, `os build`, `os lint` and publishing a page warn of a `totalField` over an amount in each line's own currency: `form-total-several-currencies`.
