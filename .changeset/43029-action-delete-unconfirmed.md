---
'@objectstack/lint': patch
---

feat(lint): warn when an action that deletes is open to AI and does not ask a person first

Clause-②: yes
Metadata-protocol: none

A new advisory, `action-delete-unconfirmed`. An agent's `run_action` call is held for a person only when the action declares `ai.requiresConfirmation: true`. `confirmText` is the console's own dialog and gates no AI call, so an action with a delete confirmation in the console and `ai.exposed: true` runs for an agent without the platform asking anyone.

- **What it reports.** An action with `ai.exposed: true` that the server can run for an agent, that deletes, and that does not declare `ai.requiresConfirmation: true`. It deletes when its script body calls `delete` or `deleteMany` on `ctx.api.object(…)`, when it is an `api` action with `method: 'DELETE'`, or when it declares `mode: 'delete'`.
- **Where.** `os validate`, `os build` and `os lint`; the verdict on an `action` or `object` draft saved over MCP; and the answer to that draft's publish.
- **Severity.** A warning when the key is not declared. An info note when the author declared `ai.requiresConfirmation: false`, which states that the action is safe without a person. It refuses no save, publish or build. `os validate --strict` and `os lint --strict` fail on a warning, so a stack with such an action, which passed them before, now fails them until the action declares the key either way.
- **Not covered.** A cancel, a void or a close by status change, a flow the action starts, an endpoint that deletes on a `POST`, and a named handler whose code is not in the metadata. `mode: 'delete'` on such an action brings it under the rule. `os explain action-delete-unconfirmed` gives the full reasoning.

The package entry exports the rule as `validateActionDeleteConfirmation`, its rule id as `ACTION_DELETE_UNCONFIRMED` and the finding type as `ActionDeleteConfirmationFinding`.
