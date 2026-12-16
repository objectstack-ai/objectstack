---
'@objectstack/runtime': patch
---

fix(runtime): the action door relays the end-user text of an approvals refusal

Clause-②: no
Metadata-protocol: none

A console button declared as a same-origin `type: 'api'` action is sent through the action door (`POST /api/v1/actions/{object}/{action}`), which forwards it to its target. When the target refused with the flat `{ code, error, userMessage }` body the approvals routes answer, the door relayed the code and the English sentence but dropped the `userMessage`, so the console showed the English sentence even where the approvals service had written one in the reader's language. The door now carries that `userMessage` into the refusal envelope (`error.userMessage`), only when the target marked a non-blank one; an unmarked refusal answers the same envelope as before. This applies to the approvals Reassign dialog's refusals (a person already pending on the step, and the request's submitter), which now read in the reader's language.
