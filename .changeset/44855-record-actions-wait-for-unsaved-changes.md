---
'@object-ui/react': patch
'@object-ui/components': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-form': patch
'@object-ui/app-shell': patch
---

fix(ui): a record page's actions wait while it holds unsaved changes or a save is under way

Clause-②: yes (widening) — `@object-ui/react` exports the page's unsaved-changes state and the hold its action surfaces read
Metadata-protocol: none

An app's action on a record page (Submit, Approve, …) stayed pressable beside changes nobody had saved, and ran on the record as it was stored. It is now off, with the reason, from the first change until the page has saved or cancelled, and while a save is still on its way, a single grid cell's included. This covers the header buttons, its `⋯`, the phone's bottom bar, the command palette, `record:quick_actions`, the call to action of `record:alert`, the approval buttons, and `action:*` / `element:button` blocks placed on the page. An action that only opens an address, a list's row actions, and the page's own Edit, Save and Cancel are not held.

`record:line_items` now tells the page about lines typed and not saved: leaving the page asks first, and so does Edit.
