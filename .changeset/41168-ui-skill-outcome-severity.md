---
'@objectstack/skills': patch
---

docs(skills): objectstack-ui teaches the toast tone of each action outcome (`outcomeSeverity`)

Clause-②: no
Metadata-protocol: none

`rules/actions.md` of `objectstack-ui` named `outcomeMessages` only in passing and did not mention `outcomeSeverity`, so an agent building an app had every handler outcome shown in the green success toast, a failed one included. One bullet now teaches the pair on a registered `api` or `script` action: the sentence and the tone per outcome, the four tones (`info`, `success`, `warning`, `error`), that an outcome with no tone is shown as `success`, that any other value or an entry naming no `outcomeMessages` entry is refused at validate and publish, and that the tone changes the toast's style only. The example is the webhook Send Test action's three outcomes.

The skill's evals gain one case for the same action. Nothing an author can write changes.
