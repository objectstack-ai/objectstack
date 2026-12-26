---
'@objectstack/lint': patch
---

fix(lint): `action-delete-unconfirmed` also reports a deleting action that a tool record opens to AI

Clause-②: no
Metadata-protocol: none

The advisory counted an action as open to AI by its own `ai.exposed` only. A tool record (`binding.type: 'action'`) opens the action it binds as well, so `os validate`, `os lint` and `os build` now also warn about a record that binds a deleting action of its own package when neither the record declares `requiresConfirmation: true` nor the action `ai.requiresConfirmation: true`. The message names the tool record. It drops to an info note when the action declares `ai.requiresConfirmation: false`. Nothing is refused, and a finding on an `ai.exposed` action is unchanged.

Fix: add `requiresConfirmation: true` to the tool record, or to the action's `ai` block.
