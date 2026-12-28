---
'@objectstack/service-automation': minor
'@objectstack/plugin-approvals': minor
---

fix(automation)!: a part of a run variable's name is a position in a list only inside the list or right after its end

Clause-②: no (narrowing)
Metadata-protocol: semantic
Skills-docs: updated here — content/docs/automation/flows.mdx; no page under `skills/**` teaches a dotted write into a list

<!-- adr-0087: not-required (no-migration-prescription) no authorable key is added, removed or re-shaped, every flow still parses and registers and no stored row is converted; what narrows is which dotted names under a list a run's expressions read, and the order or the list a flow wants is the author's choice, made by hand -->

**BREAKING** for a flow that assigns to a list position past the end of the list, or to `LIST.length`.

- **The rule.** Conditions, CEL values and `expression` approvers read a dotted name such as `tags.1` as a position of the list `tags` when the list has that position, or when it is the one right after its end. A name with any other part at a list binds nothing in what they read. The assignment step still completes, the name stays in the run's own variables, and the list stays as long as the values in it. An outbound step's payload in a dry run follows the same rule.
- **A position past the end.** With `tags` a list of one, an assignment to `tags.3` was read back as `tags[3]` before this release. It is now left out, so `tags[3]` is an evaluation error and `size(tags)` is 1.
- **The order.** Names are taken in the order the flow first assigned each of them, and assigning one again does not move it: an assignment to `tags.2` before the first one to `tags.1` is left out. Where the list was assigned before its positions, assigning the whole list again keeps those positions, which are then read over the new list.
- **The length of a list is not assigned.** Before this release an assignment to `tags.length` set how many positions conditions and CEL values read. It is now left out, and `size(tags)` counts the values in the list. For a list of another length, assign it as one value to a variable whose positions the flow does not assign: `picked: { dialect: 'cel', source: '…' }`.
- **An approval step no longer writes into the run.** A dotted name under a value the run holds (`record.band`) is read by the step from a copy, so a later text slot reads the value itself: after an approval step, `{{ record.band }}` reads the record the run started with, as it already did before the step and as the flow documentation says.
- **Every approval step reads the names assigned under `record`.** The request's stored record and `trigger.*` in the approver expressions read what the flow assigned under `record` before the step, as long as `record` itself still holds the record the run started with. What changes is a step that opens after the run has paused, at another approval step, a wait or a screen: before this release it read such a name only when an approval step had opened after the assignment and before the run's first pause, and otherwise the column as the run was started with. In a flow that waits, assigns `record.band` and then opens an approval step with the approver `trigger.band`, the step now asks the approver the flow assigned. This holds for a run already paused when you upgrade, too.
- **Same names left out in both.** The names an `expression` approver reads leave out `STEP.$answered`, the engine's own record of a step's answers, as conditions already do.

Fix: assign the positions of a list in order, or assign the list as one value to a variable of its own. For a text slot, assign the value to a variable of its own and read that.
