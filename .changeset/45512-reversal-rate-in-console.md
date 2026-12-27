---
'@object-ui/fields': patch
'@object-ui/i18n': patch
---

fix(fields): a reversal shows no home amount at the rate of its own date

Clause-②: no
Metadata-protocol: none

An amount that declares `homeAmount.rateFrom` takes over the rate of the record its lookup names. While that lookup is filled, the form no longer previews the amount at the rate of the document date, which is not what the save stores: it says "Converted to the home currency when you save". On the saved record, the home amount no longer reads "Converted at RATE on DATE", because the date did not pick the rate. With the lookup empty, nothing changes.
