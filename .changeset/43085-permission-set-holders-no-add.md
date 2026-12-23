---
'@object-ui/app-shell': patch
---

fix(console): the permission-set editor's own holders list no longer offers an Add that the server refuses

Clause-②: no
Metadata-protocol: none

Since a direct permission-set grant must carry an end date and a reason, the holders list that the permission-set editor draws on a host without Setup's or Studio's metadata area offered "Add user" with no field for either, so every grant it sent was refused. The list now offers no Add, no member picker and no "click Add user" hint. Under the list it links the set's Usage tab in Setup, where a personal grant asks for both fields. Listing the holders and removing a direct grant are unchanged. Setup and Studio, which already draw that link instead of the list, are unchanged.
