---
'@objectstack/runtime': patch
'@objectstack/service-automation': patch
---

fix(runtime)!: a record picked on a flow screen is refused when the person who sends it cannot read it

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes; what narrows is the answer to a resume or a start that names a record its caller cannot read -->

**BREAKING** for a caller that answers a flow's screen, at its pause or in the inputs that start the flow, naming a record it cannot read. The values reached the flow unread, so a flow declared `runAs: 'system'` acted on a record the person could not see. No switch restores the old behaviour.

Widened: `AutomationEngine` gains an optional second argument to `getSuspendedScreen(runId, { strict })`, as `getRun` has. With `strict`, a store that cannot be read throws `STORE_UNAVAILABLE` with the store's failure as its `cause`; without it the method answers `null` as before.

**Resuming a screen.** `POST /api/v1/automation/:name/runs/:runId/resume`, the MCP `resume_run` tool and a host's `dispatchActionResume` now load, in the caller's own scope, the id under each `lookup` field (from the field's `reference` object) and an object form's saved id (from the form's object).

- FROM: the run continued with any id. TO: an id the caller cannot read, and one that names no record, answer `404 RECORD_NOT_FOUND`. A value that is no id answers `400 VALIDATION_FAILED`. A `lookup` field that names no object, on a run suspended before the platform required one, answers `503`.
- When the store that holds the paused run cannot say which screen it is on, no answer is taken and it can be sent again once the store is back. The resume route refuses a person first, by the check that they are a member of the run's organization, which reads the same store: `403 PERMISSION_DENIED`. The system and a platform administrator, whom that check does not judge, get `503 STORE_UNAVAILABLE` there. `resume_run` answers its `404` for a run that cannot be resumed whenever it cannot tell that the caller may continue the run. At both, a store that fails only after the caller was admitted is that `503`.
- A refused resume changes nothing: the run stays paused on its screen, and the corrected answer still lands.
- The flow's `runAs` makes no difference, and no key exempts a field. An id the screen prefilled through `defaultValue` is read like any other.
- An object form saves its record before the run resumes. A person who cannot read the record they just saved is refused at that step: the record stays saved and the run stays paused.

**Starting a flow with a screen already answered.** Every door that starts a flow by name hands the caller's inputs to the flow, and one named like a screen's field answers that screen before it is shown: a `type: 'flow'` action (REST and MCP `run_action`), both trigger routes and a declared `type: 'flow'` endpoint. The id under a screen's `lookup` field is now loaded the same way before the run exists, at each of them, whatever type an action's own param declares. FROM: the run started and could skip the screen with any id. TO: `404 RECORD_NOT_FOUND`, or `400 VALIDATION_FAILED` for a value that is no id, and no run is created. A list is read id by id. An action param that declares `checkAsCaller: false` keeps its exemption.

**The fix for a caller:** send the id of a record the caller can read. **For a flow author** whose flow must carry a record the person may not see: look it up in the flow, or keep it in a variable that is not a screen field. A flow action can instead take it in a reference param that declares `checkAsCaller: false`. Use an object form only where its users can read what they create; otherwise collect the values on a flat screen and write the record with a `create_record` node. The system principal is not read, and a person who picks from the screen's own picker sees no change.
