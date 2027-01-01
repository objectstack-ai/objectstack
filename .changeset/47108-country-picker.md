---
'@object-ui/fields': patch
---

feat(fields): the country of an address is picked from the country list

Clause-②: no
Metadata-protocol: none

The country of an address is picked from the ISO 3166-1 list, searchable and named in the reader's language, in the record form, on the record page and in a line grid. A picked country is stored as its code in `countryCode` and its English name in `country`. A country the list does not have can still be typed, and is stored without a code. Changing the country no longer leaves the code of the old one behind. Stored addresses are not rewritten.

A text field with `valueDomain: 'iso_3166_alpha2'` draws the same list and stores the code.
