---
'@objectstack/service-automation': patch
'@objectstack/plugin-approvals': patch
---

fix(automation): an approval pending on a flow saved through the metadata door can be decided after a server restart

Clause-②: no
Metadata-protocol: none

A flow saved into a package that ships no flow of its name (a new flow in a `.custom` package, through Studio or `PUT /api/v1/meta/flow/NAME`) is armed under its bare name. A run it paused was stored naming no package, and the next boot bound the stored run to the package that holds the name in the registry. Reading the run back then looked for a package-qualified flow the engine never holds, so every approval pending on such a flow answered 409 `RESUME_TARGET_LOST` after every restart, and the SLA auto-decisions failed the same way. The stored run now resumes on the flow the engine holds for the name, but only when the registry's one holder of the name is the run's own package. A run of a package that no longer holds the name is still refused.

The `RESUME_TARGET_LOST` refusal no longer adds "the flow was deleted or edited while the run was paused", a cause it never checked. It names what was not found and ends as before. The code and status are unchanged.
