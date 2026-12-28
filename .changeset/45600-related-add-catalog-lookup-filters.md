---
'@object-ui/plugin-detail': patch
---

fix(ui): a related list's Add offers only the records the line's lookup allows

Clause-②: no
Metadata-protocol: none

A related list of lines can offer Add, which lists the records of the line's one required lookup, such as its product. The list now carries that lookup's `lookupFilters` as the form's picker does, so a record they leave out, such as a product no longer sold, is neither listed nor found by a search. A lookup without `lookupFilters`, and an `add` written on the page with its own `picker.filter`, are unchanged.
