---
'@objectstack/spec': patch
'@object-ui/app-shell': patch
---

fix(studio): read and change the Background tab of an agent two packages hold

Clause-②: no
Metadata-protocol: none

A copied app keeps the names of its agents, so two packages hold one agent name. Studio's Background tab could then be neither read nor changed in either app, because its calls named the agent only. The read and the write now name the package too, so each app's tab shows its own agent: why it is not running, whether its account can write the answer, and its own runs.

- The account and the switch are still one per agent name. A change in one app applies to the other, and the tab says so.
- Going from one agent to another on the same page never shows the first one's state for the second.
- `@objectstack/spec/api`: the notes on the background routes say that both take the run route's optional `package`, and that a name two packages hold is refused 409 `RESOURCE_CONFLICT` without it. The notes on the batch routes name the same refusal. No schema changes shape.

A host that predates the parameter ignores it, and still cannot read a shared name.
