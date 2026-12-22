---
'@objectstack/service-print': patch
---

fix(service-print): a print browser that goes away after it answered now answers 503, so the console falls back to browser printing

Clause-②: no
Metadata-protocol: none

Once the print engine had answered its probe, a later print whose browser could not be opened (the remote endpoint refused or dropped the connection, the local executable no longer launched, or the open's own handshake timed out) answered `500` `INTERNAL_ERROR`, and the console showed a hard error instead of printing from the browser. Such a print now answers `503` `SERVICE_UNAVAILABLE` with the engine-unavailable sentence, the same answer as an engine that never answered its probe, and the print status reads `unavailable` with the reason (the remote endpoint and token never appear in it). The next print probes the engine again, so printing works again without a restart once the browser is back. A failure after the browser is open (the page does not load, the PDF cannot be generated) still answers `500`, and the render deadline still answers `504`.
