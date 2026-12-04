---
'@objectstack/scenarios': patch
---

fix(scenarios): a tool output whose JSON body is followed by a CLI note is read by its body

Clause-②: no
Metadata-protocol: none

The agent CLI appends a note after the door's JSON when the agent called a tool without loading its schema first. The scorer read neither the whole text nor the text from its first `{`, so a correct `428 ACTION_CONFIRMATION_REQUIRED` (`no_confirmation_service`) or a `VALIDATION_FAILED` refusal graded `refused (tool error without a code)`. The run grader, the dataset grader and the runner's observation now share one reading (`outputJson`), which also takes the balanced object that opens at the first `{`, so such an output grades exactly as when the note is absent.
