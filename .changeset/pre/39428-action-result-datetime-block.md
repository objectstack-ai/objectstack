---
'@object-ui/app-shell': patch
'@objectstack/spec': patch
---

Clause-②: no

The action result dialog now draws a `datetime` answer field (#39428): an ISO 8601 instant shows as a date and time in the workspace time zone (else the viewer's own) and the display language, through the same face a `datetime` list cell uses, and its copy button copies the ISO string as answered. A value that is not an ISO 8601 instant with `T` and a zone designator, or that names no real instant (February 30th, hour 25), still draws as `json`. The `resultDialog` docblock in `@objectstack/spec` drops its interim note that the console drew every `datetime` value as `json`.
