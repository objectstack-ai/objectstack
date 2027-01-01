---
"@objectstack/lint": patch
---

feat(lint): `action-delete-unconfirmed` also reports an action marked `variant: 'danger'` that an agent runs unasked

Clause-②: no
Metadata-protocol: none

An agent's `run_action` call is held for a person only when the action declares `ai.requiresConfirmation: true`. Until now the advisory for a missing key read deletes only, so an order cancel or a ticket close that its author marks `variant: 'danger'` ran for an agent with no person asked, and nothing said so.

- **What is new.** An action that is open to AI, that the server can run, and that declares `variant: 'danger'` gets the same warning when the key is absent, on `os validate`, `os build` and `os lint` and in the verdict of an action's or object's draft and publish. A tool record that binds such an action is reported as for a delete. An action that also deletes is still one finding.
- **What to do.** Add `requiresConfirmation: true` to the action's `ai` block. When the action is safe without a person, write `requiresConfirmation: false`: the finding then drops to an info note.
- **It refuses nothing** by itself. `os validate --strict`, which fails on warnings, now fails on such an action until the key is written.
- **Not covered.** A cancel, a void or a close without `variant: 'danger'`: the rule guesses nothing from the action's name or its `confirmText`. Set the key on it, or mark it `variant: 'danger'`.
