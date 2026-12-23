---
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

The object designer's State machine rule keeps every transition row while it is being filled in. A row whose source state matched another row's for a moment, as `open` does on the way to `opened`, used to replace it and lose its next states. When the status field declares options, both ends of a transition are now picked from them by label, so a state the field does not have can no longer be entered. A stored state that is not one of the options is still shown, pointed out, and kept until it is changed.
