---
'@objectstack/runtime': patch
---

Clause-②: no
Metadata-protocol: none

Disabling, enabling or deleting an app's customization (`.custom`) package now reconciles the sharing rules of every object whose default visibility the act changed, in the background after the request answers. Before, an object the package had widened to `public_read_write` held no rule grants on the records written while it was public, so after the package was disabled or deleted the people a sharing rule shares with silently read fewer records, and a restart did not restore what an app-declared rule shares.
