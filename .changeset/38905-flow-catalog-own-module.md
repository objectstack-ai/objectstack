---
'@objectstack/service-automation': patch
---

refactor(automation): the flow catalogue lives in one module

Clause-②: no
Metadata-protocol: none

Internal refactor. The flows an engine holds and what each registration records beside them (the shadowing receipts, the refused registrations, where each armed body came from and what an at-rest arming loaded it past, the authoring-status disable, the version history, each body's content identity and the reader a pinned body is recovered through) now live in one flow catalogue module each engine builds, together with the registration doors that write them and the registration-time checks. Each engine still keeps its own flows and records. Every public `AutomationEngine` member keeps its signature and answers as before. The published declaration of `AutomationEngine` changes only in its private members.
