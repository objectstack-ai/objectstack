---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): the "Add revision loop" button makes a flow that publishes, and its return branch reads in the viewer's language

Clause-②: yes (widening)
Metadata-protocol: none

- **Add revision loop**, on an approval step of the flow canvas, now adds an `approval_revise` step (the revise window) instead of a `wait` step. Publishing refused the `wait` step with `flow-approval-revise-target-not-service-owned`, so no flow made with the button could be published. A flow that still holds the old step: first have the requests already returned there resubmitted or recalled, because afterwards a recall may be the only way to end them; then change that step's type to the revise window.
- **The branch back from the revise window** showed the engine's keyword `resubmit` beside translated branches. It now reads "Resubmit", in Chinese 「重新提交」, with the keyword in its tooltip as for approve, reject and revise. The saved flow keeps the keyword, and a branch labelled `resubmit` anywhere else keeps its author's text. New text key: `engine.inspector.flowEdge.branchResubmit`.
