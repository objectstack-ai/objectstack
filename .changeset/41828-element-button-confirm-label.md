---
'@object-ui/components': patch
---

fix(components): a page button's confirm dialog and success toast name the button when its action has no label of its own

Clause-②: no
Metadata-protocol: none

An `element:button` whose inline `action` declares no `label` now hands the action runner the button's own text, in the user's language. The confirm dialog (`confirmText`) and the param dialog (`params`) are titled with it, and the confirm button carries it. Before, such a dialog showed the generic "Confirm Action" / "Continue", or the action's machine name when it had one. The runner's default success toast changes with it, also for an action that asks nothing first: with no `successMessage` it now reads "Pause all completed" where it read "Action completed successfully", or "pause_all completed" for an action with only a `name`. So does the title of the notice a refused `flow` action opens. An action that declares its own `label` reads as before.
