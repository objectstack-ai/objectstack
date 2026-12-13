---
'@objectstack/skills': patch
---

docs(skills): the automation skill says what a rejected or recalled approval's answer reports about the restore

Clause-②: no
Metadata-protocol: none

`objectstack-automation`'s approvals reference already taught `restorePriorValues` (default on) and what a reject, a recall or an abandonment puts back. It now also says what the reject or recall answer's `restore` reads: its `restored` and `skipped` name each field, and `status` is `restored`, `unchanged`, `not_recorded` or `refused` (with the refusing rule's or hook's `refusal`), and `restore` is absent where nothing is restored, the key switched off included. Two new evals reject an update-started approval, one with the key on (the submitted value goes back) and one with `restorePriorValues: false` (it stays). Nothing an author can write changes.
