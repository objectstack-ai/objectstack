---
'@objectstack/service-job': patch
---

fix(service-job): a job due more than 24.8 days ahead waits for its time

Clause-②: no
Metadata-protocol: none

- A job with an interval longer than about 24.8 days ran almost without pause when the start of the interval was not known: in the in-memory job adapters, and when the job's record could not be read. It now runs once per interval.
- A job scheduled once, for a time further ahead than that, ran at once. It now runs at its time. A flow that waits for a timer uses such a job.
- Shorter intervals keep their length. The time comes from the clock of the server, as it already did for a job whose start is known.
