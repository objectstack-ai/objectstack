---
"@objectstack/objectql": patch
---

A hook registered while the hooks of the same event are running no longer makes one of them run twice. That run keeps the hooks it started with, and the new hook takes part from the next one on.

Clause-②: no

Metadata-protocol: none
