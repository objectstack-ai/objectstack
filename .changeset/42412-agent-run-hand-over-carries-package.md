---
'@objectstack/spec': patch
'@objectstack/trigger-record-change': patch
---

feat(spec): an agent run hand-over names the package holding the agent

Clause-②: yes (widening)
Metadata-protocol: none

`AgentRunDispatch` (`@objectstack/spec/contracts`) gains an optional `packageId`: the package holding the agent whose record trigger handed the run over, the published body's `_packageId`. It is absent when no package holds the agent. `AgentRunRefusal` extends `AgentRunDispatch`, so a refusal by a chain bound carries it too.

The record trigger (`@objectstack/trigger-record-change`) already binds each holder of an agent name on its own and asks that holder's disable switch. It now puts the same package on the message it hands over. Two packages can hold one agent name. A host that asks its start-of-run "not disabled" check with `agentSwitchedOff(engine, agent, message.packageId)` reads that holder's switch, not the name's. It can also tell the two holders' messages for one save apart by `(packageId, agent)`.

A host that ignores the field keeps working as before: it still gets the same `agent`, `object`, `recordId`, `event`, `organizationId` and `chain`. Nothing an author can write changes.
