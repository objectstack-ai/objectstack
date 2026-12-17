---
'@object-ui/types': minor
'@object-ui/app-shell': minor
---

feat(ui): a `row-table` row action can mark itself destructive with `variant: 'danger'`

Clause-②: yes (widening)
Metadata-protocol: added

A `row-table` row action takes `variant: 'danger'`, the object action's own key and value (`ActionSchema.variant`), for an action that destroys or revokes something, such as removing a member from an organization. Its menu entry is drawn in the destructive colour, as the list view row menu draws a danger action, and its `confirmText` confirmation asks with a destructive confirm button, as the record page's Delete does. A row action without `variant` draws and asks exactly as before.

`danger` is the one value taken: every row action is an entry in the row's "⋮" menu, so the button styles `primary`, `secondary`, `ghost` and `link` would draw nothing different. Any other value, `destructive` included, is refused by the zod arm at `variant` and by the block's error panel naming the key.
