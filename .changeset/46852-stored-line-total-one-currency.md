---
'@object-ui/plugin-form': patch
'@object-ui/i18n': patch
'@objectstack/lint': patch
'@objectstack/spec': minor
---

fix(plugin-form): the total a document stores is left empty when its lines are in several currencies

Clause-②: yes (widening)
Metadata-protocol: semantic

A create or edit form with lines, and the line table on a record page, can save the sum of the lines into a field of the document (`totalField`). They added the numbers alone: a claim with ¥1,200 and $101 was stored with a total of 1301, and read as $1,301.00.

**What `totalField` receives now:**

- **Lines in one currency, the total field's own:** the sum, as before.
- **Lines in several currencies:** the save empties the field, and the lines say "No total is saved: the lines are in several currencies".
- **Lines all in one currency that is not the total field's:** the field is emptied too, and the lines name both currencies. Ten bills in yen read as dollars before. This is judged where the amount states its currency (`currencyMode: 'record'` or `'fixed'`) and the total is a `currency` field.
- **A person who is not sent the lines' currency code:** their save leaves the total as it is.

A total that is stored already is corrected when its document is saved with a change, not before. A list, a report or a condition that reads the total finds it empty for such a document, and a total field that is `required` refuses the save. On a new document whose `required` total has a default, the default stays, and the form says that the total could not be updated.

A person who is not sent the total field and may not write it has their save refused for lines in several currencies, as it was refused for the sum.

Two sums are still added as they stand: amounts whose currency is named by another record than the document (`project.currency_code` on the lines of a claim), whose code the form does not have, and any amount while the line object's definition could not be read.

A total that the server works out itself (a `summary`, a `formula`, a field with an `expression`) is the server's, and nothing is said about it.

**For one total in the organization's currency**, let the server work it out: give the amount a home amount (`currencyConfig.homeAmount`), make the total a `summary` over it, and delete `totalField` from the block. If a document and its lines are always in one currency, keep the code on the document and let both follow it: the amount with `currencyField: 'MASTER_DETAIL_FIELD.CODE_FIELD'`, and the total with `currencyConfig: { currencyMode: 'record', currencyField: 'CODE_FIELD' }`. A total that stays in the organization's currency is empty for a document in another one.

`os validate`, `os build`, `os lint` and publishing a page warn of a `totalField` over an amount in each line's own currency: `form-total-several-currencies`. Where `form-total-amount-unreadable` stands beside it, its advice names the home amount too: the server refuses a roll-up of an amount in each line's own currency.

New in the packages: the texts `form.lineItems.noTotalSeveralCurrencies` and `form.lineItems.noTotalOtherCurrency` (`@object-ui/i18n`), and the rule id `FORM_TOTAL_SEVERAL_CURRENCIES` (`@objectstack/lint`).
