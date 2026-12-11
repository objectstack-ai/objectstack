---
'@objectstack/runtime': patch
---

fix(runtime): a declared flow endpoint judges an AI service account's start by the confirmation an action declares

Clause-②: no
Metadata-protocol: none

An AI service account (`principalKind: 'agent'` with no `onBehalfOf`) does not confirm an action for itself (ADR-0151 D3 rule 3), and the confirmation an action declares travels with the flow it starts. A declared `type: 'flow'` endpoint asks that rule as the trigger routes do: when an action that declares `ai.requiresConfirmation: true` targets the endpoint's flow, the account is answered `428 ACTION_CONFIRMATION_REQUIRED` with `details.actionName` and `details.reason: 'service_account'`, whatever the request carries, and the flow does not run.

A person, an agent acting for a person, and a flow that no confirmation-gated action targets are answered exactly as before.
