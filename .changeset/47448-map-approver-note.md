---
"@objectstack/service-automation": patch
---

fix(automation): a `map` over approvals goes on to the next item when an approver adds a note

A `map` step that runs an approval for each item stopped at item two when the approver of item one added any output to the decision, even a text note, and could not read item two. The decision answered `RESUME_FAILED` and the run failed. The same held for a `map` or `subflow` step that hands a record's id on through `input`.

Somebody who sends values while a run is under way is now asked to be able to read a record only where those values can be in what the step reads: the list of the `map`, or that one `input`. An item that a person's value can name is still read as that person, and the one who started the run is always asked.

An approver is still asked about every item where the list is loaded or set after their answer: load the list before the first approval of the flow. The same holds where a `connector_action`, a `script` step with a `function` or a step of a plugin can still run after their answer. A flow that a step calls still begins with everybody its caller had by then. A run that waits while the server is upgraded asks everybody it had up to then.

Clause-②: no
Metadata-protocol: none
