---
'@objectstack/objectql': patch
'@objectstack/runtime': patch
'@objectstack/plugin-approvals': patch
'@objectstack/plugin-auth': patch
'@objectstack/plugin-security': patch
'@objectstack/plugin-sharing': patch
'@objectstack/service-automation': patch
'@objectstack/service-messaging': patch
'@objectstack/trigger-schedule': patch
---

perf(boot): a kernel start sends its independent database reads together, and no longer repeats two costly computations

Clause-②: no
Metadata-protocol: none

A start asked its database many questions one after another although neither needed the other's answer, and on a remote database each one cost a round trip. Inside each module those reads are now sent together. What each check, sweep and revocation decides, and that it has finished before the server listens, is unchanged.

- **Scheduled flows.** A start looks up the due times each schedule missed while nothing ran. It stepped a hundred occurrences back for every flow; it now stops at the start of the silence.
- **Multi-package apps.** Reading an app's jobs, hooks, actions or functions no longer compares the app's other collections, translations among them, on each read.
