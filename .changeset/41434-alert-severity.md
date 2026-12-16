---
'@object-ui/components': minor
'@object-ui/types': minor
---

feat(ui): the alert block takes a `severity` — info, warning, error or success — drawn in the status colours

Clause-②: yes (widening: the `alert` block gains an optional `severity` input)
Metadata-protocol: added

An in-page notice says how serious it is with one key instead of hand-written colour classes. `severity` takes the same four words as the record banner and an action's notices, and is drawn in the status pair tokens (a subtle background and its text colour, light and dark) by one fixed map: `info`, `success` and `warning` in their own colours, `error` in the danger colours.

- **`alert` block**: a `severity` input, declared on the strict authoring face. The tone words `danger` and `neutral` are refused at the parse; there is no alias between the two sets.
- When `severity` is set it alone picks the colours and `variant` is not read for them. Setting both is accepted, so a stored page that has `variant` keeps parsing when `severity` is added.
- `variant` gains no value. A page that sets no `severity` draws exactly as before, `variant: 'destructive'` included. A newly added alert no longer carries `variant: 'default'` by default, and the designer's input list describes `variant` as the older input and points to `severity`.
