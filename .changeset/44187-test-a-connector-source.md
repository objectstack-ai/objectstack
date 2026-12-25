---
'@objectstack/spec': minor
'@objectstack/service-automation': minor
'@objectstack/runtime': minor
'@objectstack/client': minor
'@objectstack/connector-openapi': patch
---

feat(automation): test a connector as a sync source before a mapping is saved

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: none — no published skill teaches a mapping's `connectorSource`; `content/docs/automation/jobs.mdx` and `connectors.mdx` do and are updated here

- **A test read.** `POST /api/v1/automation/_source-trial` (SDK: `client.automation.trialConnectorSource`) reads the first page of a declared `rest` or `openapi` connector and tries its second. It answers the lists the answer holds, the fields with their types and what stops a sync from copying one, at most 20 sample records, candidates for the key and the change time, and whether every page can be read, with the `paging` block to save. With `watermark` it tests the "changed since" parameter instead. It sends reads only, at most two calls, and writes nothing but one log line. It needs a person's own session with `manage_metadata` and `setup.write`.
- **The connector list says more.** `GET /api/v1/automation/connectors` carries `provider` on a declared instance that is ready, and an `openapi` connector's `GET` and `HEAD` operations carry `effect: 'read'`. A flow run that calls such an operation therefore reports that the step changed nothing, where it said before that it could not count the effect.
