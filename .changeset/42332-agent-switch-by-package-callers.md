---
'@objectstack/trigger-record-change': patch
'@object-ui/app-shell': patch
---

fix(trigger-record-change): an agent's record trigger asks its own package's disable switch when two packages ship an agent of the same name

Clause-②: yes (widening)
Metadata-protocol: none

Two installed packages may each ship an agent of the same name, and each package's agent has its own disable switch. Before this change the record trigger asked the switch by the agent's name alone, so switching one package's agent off also stopped the other package's agent from acting on records.

- **Each holder's trigger is bound and asks its own switch.** The record trigger binds each package's agent of a name side by side, and each trigger asks `agentSwitchedOff(engine, name, packageId)` for its own package, the package the published agent body names. An agent whose body names no package is asked by its name alone, as before. The published entry widens four members, each additively: `AgentTriggerBinding` gains the optional `packageId?` (the agent's package, absent for a package-less body); `agentTriggerBindingOf(item)` fills that `packageId` from the body's package; `AgentRecordTrigger#unbind(agent, packageId?)` takes it as an optional second argument (left out: the holder naming no package, or, when none is bound, the name's sole bound holder, as before; with two packaged holders and none naming no package, it unbinds nothing); and `AgentRecordTrigger#boundAgents()` lists one entry per holder of a name rather than one per name. `AgentRecordTrigger#bind(binding)` with no `packageId`, for a name only one packaged holder has bound, replaces that binding as before rather than binding a second.
- **The Studio switch's read and write take the package.** `useAgentActivation(name, enabled, packageId)` and `readAgentActivation` / `writeAgentActivation` in `@object-ui/app-shell` take an optional package: the state shown is that package's agent's own row (with no row of its own, a row of the name that names no package decides, as before), and the write is `POST /api/v1/security/_activation/agent/:name?package=PKG`, which the door does not refuse when another package holds the name. Without the package, both behave as before.
- **Unchanged.** Nothing an author can write changes. The message handed to the agent-run dispatcher is unchanged.
