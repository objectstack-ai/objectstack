---
'@object-ui/app-shell': patch
---

fix(console): a linked external table without an owner column no longer offers Change Owner in a translated Console

Clause-②: no
Metadata-protocol: none

- In Chinese, Japanese or Spanish, a record of an external object with no owner column listed Change Owner in its menu, and a list offered it for the selected rows. The server refused every attempt. The Console no longer offers it there, as it already did not in English.
- An external object that declares `owner_id`, or maps a remote column onto it in `external.columnMap`, still offers it.
