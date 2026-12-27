---
'@objectstack/service-automation': patch
'@objectstack/plugin-approvals': patch
---

fix(automation)!: a part of a run variable's name is a position in a list only inside the list or right after its end

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: updated here — content/docs/automation/flows.mdx; no page under `skills/**` teaches a dotted write into a list

<!-- adr-0087: not-required (no-migration-prescription) no authorable key is added, removed or re-shaped, every flow still parses and registers and no stored row is converted; what narrows is which dotted names under a list a run's expressions read, and the order or the list a flow wants is the author's choice, made by hand -->

**BREAKING** for a flow that assigns to a list position past the end of the list, or to `LIST.length`.

- **The rule.** Conditions, CEL values and `expression` approvers read a dotted name such as `tags.1` as a position of the list `tags` when the list has that position, or when it is the one right after its end. A name with any other part at a list binds nothing in what they read. The name stays in the run's own variables, and the list stays as long as the values in it.
- **A position past the end.** With `tags` a list of one, an assignment to `tags.3` was read back as `tags[3]` before this release, with empty positions before it. It is now left out, so `tags[3]` is an evaluation error and `size(tags)` is 1. An assignment to `tags.2` before one to `tags.1` is left out in the same way.
- **The length of a list is not assigned.** Before this release an assignment to `tags.length` set how many positions conditions and CEL values read, so `0` emptied the list for them. It is now left out, and `size(tags)` counts the values in the list. To reach the same result, assign the whole list: `tags: []` empties it, and `tags: { dialect: 'cel', source: '…' }` sets it to a list a CEL value computes.
- **An approval step no longer writes into the run.** A dotted name under a value the run holds (`record.band`) is read by the step from a copy. The request's stored record and the approver expressions (`vars.*`, `trigger.*`) read the assigned value as before. What changes is a later text slot: after an approval step, `{{ record.band }}` reads the record the run started with, as it already did before the step and as the flow documentation says.
- **Same names left out in both.** The names an `expression` approver reads leave out `STEP.$answered`, the engine's own record of a step's answers, as conditions already do.

Fix: assign the positions of a list in order, or assign the whole list. For a text slot, assign the value to a variable of its own and read that.
