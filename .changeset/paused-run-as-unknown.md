---
'@objectstack/runtime': patch
---

fix(runtime): who is not served a paused run is answered as for a run id that does not exist

Clause-②: no
Metadata-protocol: none
Skills-docs: none — no published skill states what these two routes answer a caller they refuse; `content/docs/automation/flows.mdx` does and is updated here

`GET /automation/:name/runs/:runId/screen` and `POST /automation/:name/runs/:runId/resume` serve a paused run to a member of its organization (ADR-0093 D8.1). Everybody else now gets the answer an unknown run id gets, at the bare and the addressed route alike:

- the screen answers `404` where it answered `403`;
- the resume answers a holder of read access to `sys_automation_run` `404` `RUN_NOT_FOUND` where it answered `403`; without that access it stays `403` `PERMISSION_DENIED`;
- on a flow name two packages hold, both answer the `409` that names the packages.

A member of the run's organization who neither started the run nor holds the read access is still refused `403` `PERMISSION_DENIED`. Who is served a run does not change.
