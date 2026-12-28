---
'@objectstack/service-print': patch
---

fix(service-print): a print the sign-in address rules refuse answers 503 at once

Clause-②: no
Metadata-protocol: none

Where `allowed_ip_ranges` limits sign-in and does not include the print browser's own address, the
console could never sign in there: the print ran out its 30 s budget and answered `TIMEOUT` / 504.
It now stops at the first `403 IP_NOT_ALLOWED` and answers `SERVICE_UNAVAILABLE` / 503, on which the
console opens the page for the browser's own print. The allow-list itself judges as before.
