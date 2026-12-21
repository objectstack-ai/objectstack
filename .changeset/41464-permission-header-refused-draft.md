---
"@object-ui/app-shell": patch
---

fix(app-shell): the permission set header states no grant counts beside a refused draft read

Clause-②: no
Metadata-protocol: none

When the pending draft of a permission set could not be read (withheld from the
author, or a failed read), Studio's header still showed
"0 objects granted · 0 field overrides", which read like the set's real grants.
The counts and the save status line are no longer drawn there.
