---
'@object-ui/plugin-detail': patch
---

fix(ui): an amount in a related list shows its currency sign when the list does not show the currency column

Clause-②: no
Metadata-protocol: none

A related list with authored columns asks the server only for the fields it needs. For an amount in each row's own currency (`currencyMode: 'record'`) it did not ask for the field that holds the currency, so the amount read 276.00 with no sign. The list now asks for that field, as the list view does. When the amount follows another parent's currency, the list asks for that parent expanded. A reader who may not read the currency field gets no request for it, and the amount reads without a sign as before.
