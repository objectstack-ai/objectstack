---
'@object-ui/fields': patch
'@object-ui/i18n': patch
'@object-ui/app-shell': patch
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
---

fix(console): an amount is typed with the decimals its field declares, and Studio can declare them

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none — no published skill says how many decimals the Console takes for an amount

The Console now follows `currencyConfig.maxDecimals`, which the server already kept to:

- `'any'`: more decimals than the currency has are meant. A unit price of 0.0125 USD can be typed in a form, a list cell, a line table, a dialog and a timesheet, and is saved as typed. It was refused before.
- `'currency'`: the Console refuses what the server refuses, and no more. With no currency known, or a code such as `BTC`, there is no limit.
- Not declared: as before, the Console asks for an amount no longer than its currency takes.

Studio's field editor sets the key on a currency field, in every currency mode, and keeps it when the currency mode, the currency or the currency field is changed.
