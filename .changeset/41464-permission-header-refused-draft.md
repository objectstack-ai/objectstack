---
"@object-ui/app-shell": patch
---

fix(app-shell): the permission set header states no grant counts and offers no Discard draft beside a refused draft read

Clause-②: no
Metadata-protocol: none

When the pending draft of a permission set could not be read (withheld from the
author, or a failed read), Studio's header still showed
"0 objects granted · 0 field overrides", which read like the set's real grants,
and offered to discard the draft nobody had read. The counts, the save status
line, Discard draft and "Edit name and label" are no longer drawn there; the
error stays on the page, and all of them are back once the draft can be read.
