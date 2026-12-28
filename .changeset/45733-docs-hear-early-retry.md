---
'@object-ui/console': patch
---

fix(console): a documentation page hears a Retry that comes before its own failure (#45733)

Clause-②: no
Metadata-protocol: none

A documentation page reads again after Retry in the notice above it. It listened only once it had drawn "Failed to load documentation", so when the system answered Retry while the page's own read was still failing, the page stayed failed until it was reloaded. It now listens from the start: a Retry that arrives during a read is kept until that read ends, and a failed read is then asked once more. What was read stays as it is.
