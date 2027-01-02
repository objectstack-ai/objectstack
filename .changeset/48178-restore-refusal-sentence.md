---
'@objectstack/rest': patch
---

fix(rest): a recycle-bin restore that a hook refuses with `VALIDATION_FAILED` answers with the hook's own sentence

Clause-②: no
Metadata-protocol: none

- `POST /data/:object/recycle-bin/:entryId/restore`: when a `beforeRestore` or `afterRestore` hook refuses with the code `VALIDATION_FAILED`, the answer carries the sentence the app wrote, as it already did for any other code and as a create or an update does. Before, the answer was `hook 'NAME' threw: Error`. The status stays 400.
- A hook that crashes while its error carries `VALIDATION_FAILED` is answered as a server fault (500) and its text goes to the log only. Before, its text was sent to the caller with status 400.
