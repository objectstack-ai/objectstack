---
'@objectstack/spec': minor
'@objectstack/core': patch
---

feat(spec): the access-impact answer counts the people who keep what a change takes in two groups, unchanged and changed

Clause-②: yes
Metadata-protocol: none

- **`counts.stillAllowedByAnotherSource` is replaced by two counts** in the answer of `POST /api/v1/security/access-impact` (`AccessImpactAnswerSchema`). `counts.unchangedStillAllowed` counts the holders the change leaves exactly as they are who still hold what it takes, because another source gives it; it is a subset of `counts.unchanged`. `counts.changedStillAllowed` counts the holders who change but keep part or all of what it takes through another source; it is a subset of `total`. The two never overlap. The single count added both groups together, so it could not say whether a tightening worked: in one measured edit all 26 people it counted were among the 27 unchanged, while all 42 changed people lost the access completely. The old key is gone; the door is not yet released, so no client reads it.
- **A field edit takes cells, not the field.** An edit that closes only `editable` on a field no longer lists or counts a holder whose other set gives only `readable` of that field: the read was never taken. A holder whose other set gives `editable` keeps that cell, and only it is listed.
