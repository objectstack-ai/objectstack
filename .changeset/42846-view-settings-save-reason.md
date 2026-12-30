---
"@object-ui/plugin-list": patch
"@object-ui/app-shell": patch
---

feat(ui): the View settings menu says why a changed list cannot be saved to its view

Clause-②: yes (widening)
Metadata-protocol: none

- In design mode, a shared view that takes no change now (a draft of it is pending, for example) had no Save in its View settings menu and no reason. The menu gives the reason in the place of Save, in the words the menu beside the list uses.
- `ListView` takes an optional `saveViewRefusal`, the sentence to show while `onSaveView` is absent; the `listViewActions` of app-shell's list renderer take an optional `saveRefusal`. A host that passes neither sees no change.
