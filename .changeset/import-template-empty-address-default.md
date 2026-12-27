---
'@objectstack/rest': patch
---

Clause-②: no
Metadata-protocol: none

The import template now marks a required address with `*` when its default is an empty address, such as `{}` or `{ "street": "" }`.

Before, the template left the mark off. A person who left the column blank then had the row refused with "is required". The template now asks the same rule of what is empty that the import asks. A required address whose default has a filled part still has no mark, because the default fills it.
