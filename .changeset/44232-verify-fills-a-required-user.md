---
'@objectstack/verify': patch
---

fix(verify): `objectstack verify` fills a required reference to a user, and a field required only in one state

Clause-②: no
Metadata-protocol: none

`objectstack verify` had no value for a `user` field, so an object that requires one was skipped, every object that requires that one was skipped with it, and neither's access rules were proven. A field whose `requiredWhen` held on the sample record was left empty, the create was refused, and the report asked for a fixture that no flag or file takes.

- **A required user is the user the record is written as**: the dev admin in `os verify`, in every proof family, for a `user` field (one or several) and for a `lookup` to `sys_user`. A row-level-security probe's own persona is never named on the row it probes, so an app rule that shows a record to its assignee or owner cannot decide the verdict. An optional user is still left empty.
- **A field whose `requiredWhen` holds on the sample is filled**, judged by the function the engine's own insert calls. A lookup required that way has its target created first. Where verify has no value for the field's type (an image), or the condition reads the parent record, the report names the field and the condition.
- **The report no longer asks for a fixture.** A `needs-fixture` line says that the app's validation refused the sample record, and the report says how to exercise such an object: write its record in a test of your own through `bootStack`.
- **A text field with a `valueDomain`** gets one of its members (`USD`, `US`, `UTC`) instead of `verify-sample`. In `deriveCrudCases`, its assert carries `type: 'value-domain'` instead of `'text'`.

For a caller of `deriveCrudCases` and `fillRelationalRefs`: an object that requires a user is no longer `blocked`. Its `relationalRefs` holds the field with `target: 'sys_user'`, so put a user's id under `sys_user` in the map you fill from; without one, `fillRelationalRefs` answers `missing`.
