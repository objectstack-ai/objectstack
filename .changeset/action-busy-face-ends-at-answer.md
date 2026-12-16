---
'@object-ui/core': patch
'@object-ui/components': patch
---

fix(ui): an action button stops spinning when its request answers, not when its result dialog is closed

Clause-②: yes (widening)
Metadata-protocol: none

An action with a `resultDialog` (Setup › API keys › Create key shows the new key once) kept its button spinning and disabled behind the dialog for as long as the dialog stayed open. `action:button`, `action:icon` and the `action:menu` trigger now end their busy state as soon as the request has answered and the dialog opens. `refreshAfter`, `chain` and `onSuccess` still wait until the person closes the dialog, as before. A second press is still ignored until the whole run, dialog and chain included, has finished.

`@object-ui/core` adds `ActionRunner.onResultDialogOpen(action, listener)`: it calls `listener` when the dispatch of that very `ActionDef` object opens its result dialog, and returns a function that removes the listener. A custom surface that draws its own busy state around `execute` can use it the same way. No metadata changed. Nothing to migrate.
