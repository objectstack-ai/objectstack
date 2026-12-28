---
'@objectstack/service-print': patch
---

feat(service-print): a host can skip the start-up browser probe

Clause-②: yes (widening)
Metadata-protocol: none

`PrintServicePlugin` takes `probeAtStart` (default `true`). With `false`, a boot opens no browser and
waits for none, and the first print opens it once. It is for a host that boots one kernel per
environment against a remote browser billed by the session.

- `status()` gains the state `unprobed`: everything a print needs is configured, and nothing has
  contacted the browser yet. Only a host that passes `probeAtStart: false` sees it. A print is not
  refused in it.
- When that first print cannot open the browser it answers `SERVICE_UNAVAILABLE` / 503, as an engine
  that stopped answering does, and the next print tries again.
- An engine first reached by a print reads `ready` without a `version`.
- With the option absent, boot, status and print are unchanged.
