---
'@object-ui/plugin-detail': patch
---

fix(plugin-detail): a record quick action's `defaultFromRow` param opens with the record's current value

Clause-②: no
Metadata-protocol: none

`record:quick_actions` ran its actions by name, without the record it is bound to, so a param declared `defaultFromRow: true` (a "rename" prompt, for example) opened empty from the quick-action bar while the same action opened prefilled from the record toolbar. The bar now hands the action runner the record under `params._rowRecord`, the same dispatch the toolbar, the record header, grid row actions and the related-record bridge send, so the param prompt, an `api` target's `{field}` tokens, the `recordIdParam` seed and an `undoable` update's baseline all read the record from it.

`record:alert`'s call-to-action button had the same gap and gets the same fix.

Each click also dispatches a fresh copy of the action. Before this, a quick action that collected params opened its prompt only once: the run wrote the collected values over the action's param list, so a second click opened no prompt.
