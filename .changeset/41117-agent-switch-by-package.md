---
'@objectstack/core': patch
'@objectstack/runtime': patch
---

feat(runtime): switch off one package's agent when two installed packages ship an agent of the same name

Clause-②: yes (widening)
Metadata-protocol: none

Two installed packages may each ship an agent of the same name. Before this change the agent disable switch could not tell them apart: the activation door refused the name `409` and took no package address, and one reachable sequence (switch the name off while only one of the two packages was enabled, then enable the other) left both agents switched off with no way to switch either back on. Each package's agent now has its own switch.

- **The door takes `?package=`.** `POST /api/v1/security/_activation/agent/:name?package=PKG` switches exactly that package's agent, as the same door already does for permission sets and declared webhooks (ADR-0150 D5). A package that does not hold the name is refused `409 RESOURCE_CONFLICT`, naming the packages that do. The bare name still answers as before: one holder is switched, and two holders are refused `409`, naming both, with nothing written. Any other query parameter, an empty `package` or a repeated one is refused `400 VALIDATION_ERROR`.
- **One ledger row per holder.** An agent's row in `sys_metadata_activation` is now addressed by package and name (ADR-0150 D4), so switching one package's agent never changes the other package's row. A row that names no package becomes the agent's own only while one package holds the name.
- **The reader takes the package.** `agentSwitchedOff(engine, name, packageId)` and `readDisabledAgentNames(engine, packageId)` in `@objectstack/core` take an optional package (`null` for an agent no package holds) and answer for that holder's agent: its own row decides, and another package's row never switches it. Called without the package, both answer exactly as before, by name: an agent counts as off when any row of its name is off. `AGENT_LEDGER_ADDRESSING` and `agentLedgerRowsSwitchOff` are exported beside them.
- **Unchanged.** Nothing an author can write changes, and the platform's own agents (`ask`, `build`) still have no switch.
