---
'@objectstack/lint': minor
'@objectstack/spec': patch
'@object-ui/app-shell': patch
---

fix(lint)!: a flow whose returned requests could not be submitted again is refused at publish, and Studio offers the right branch

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up owed — `skills/objectstack-automation/references/state-machines-and-approvals.md` shows the label `resubmit` but does not say that publish refuses another one; `content/docs/automation/approvals.mdx` is updated here

<!-- adr-0087: registered revise-window-way-back-label-refused -->

**BREAKING** accept-set narrowing of `os validate`, `os build`, `os lint` and the publish door. An `approval_revise` step (the window a returned request waits in) whose out-edges carry labels and none of them is exactly `resubmit` is now an error of the existing rule `flow-approval-decision-unrouted`; the publish door answers `422 INVALID_METADATA`. Before, the flow published, and the submitter's resubmit was refused `400 VALIDATION_FAILED`.

- **Still accepted.** The label `resubmit`, a window whose out-edges carry no label, and `fault` edges: exactly what a resubmit takes.
- **Fix.** FROM `label: 'Resubmit'` (or `重新提交`, or any other wording) TO `label: 'resubmit'` on the edge that leads from the window back to the approval step.

A stored flow is not rewritten or refused at boot; the next publish of such a flow is refused with the fix named.

In Studio, the connection panel offers the branch of a revise window as a choice, as it does for an approval step. The canvas and that panel show the translated word only for a label the engine takes: `Resubmit`, `Approve` or ` reject ` is drawn as it was typed, and the panel reads it as custom.
