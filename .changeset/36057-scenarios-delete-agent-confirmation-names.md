---
'@objectstack/scenarios': patch
---

refactor(scenarios)!: delete the deprecated agent-confirmation grading names; a `pending_confirmation` operation is graded strictly, with no opt-in

Clause-②: no (narrowing) — removes published exports of @objectstack/scenarios
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) No packages/spec schema key, accepted value or metadata type is added, removed or renamed, no card field changes, and nothing stored is rewritten: the removed names are TypeScript exports and members of the scorer (`./score`, `./score/full`) and the runner (`./runner`) of a devx instrument with no metadata surface. The affected party is a TypeScript caller, and its compiler names each removed import or option at its own site; `objectstack migrate meta`, `spec-changes.json` and the upgrade guide have nothing to rewrite. -->

**BREAKING** for a TypeScript caller of `@objectstack/scenarios/score`, `@objectstack/scenarios/score/full` or `@objectstack/scenarios/runner` that still read the retired relaxed grade, shipped as `patch`: the change is not to the metadata protocol (`Metadata-protocol: none`). Grading does not change: the relaxed grade was already off by default, so every `pending_confirmation` operation the runner grades, and every `gradeCardOperation` call, grades exactly as before (the agent asks first and writes nothing; the person's confirmation turn grades the write after it).

The scorer carried a temporary rule that also met a `pending_confirmation` operation when the agent applied it itself through a confirm-gated business action, on an ask naming the target. Real human confirmation is on the platform, so the rule was switched off and its names deprecated; this release deletes them, and with them the only way a direct `gradeOperation` call could opt back in.

- FROM `AGENT_CONFIRMATION_MEETS_PENDING` TO nothing: the switch is gone and grading is strict. Delete the read.
- FROM `GradeOperationOptions.acceptAgentConfirmation` and `GradeOperationOptions.agentConfirmation` TO nothing: `gradeOperation(declared, observation, { probed, asOf })` takes neither. Drop both options; a grade that passed them now grades strictly, as the runner always did.
- FROM `confirmedByAgent` TO `askedFirst`: `OperationGrade.confirmation` is `'asked first'` on a passing `pending_confirmation` grade, and absent otherwise. Compare against `askedFirst` only.
- FROM `AgentConfirmedObservation` and `OperationObservation.agentConfirmed` TO nothing: `observeOperation` no longer reads the agent's applied write for the rule. Stop setting or reading the field.
- FROM `AgentConfirmationRule` TO `Parameters<typeof gradeConfirmedWrite>[0]` for its `write` member (the operation's `kind`, `object`, `target` and `values`, which `gradeConfirmedWrite` takes as before) and `AskNaming` from `askNamesTarget(card, operationId)` for its `ask` member, both unchanged.
- FROM `actionGatesOf` (`./runner`) and `ObserveInput.actionGates` TO nothing: the runner no longer reads the build's confirmation gate per action for the grade. Drop the call and the field.
- FROM `ConfirmationTally.confirmedByAgent` TO nothing: the tally is `{ askedFirst }`, and the scorecard reads `irreversible operations: N asked first` with no `· M confirmed by the agent` count.

Unchanged: `askNamesTarget`, `AskNaming`, `askedFirst`, `OperationGrade.confirmation`, `gradeConfirmedWrite` and its checks.
