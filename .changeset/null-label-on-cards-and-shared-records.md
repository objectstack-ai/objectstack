---
'@objectstack/types': patch
'@object-ui/plugin-kanban': patch
'@object-ui/plugin-list': patch
'@object-ui/app-shell': patch
'@object-ui/fields': patch
'@object-ui/plugin-form': patch
'@object-ui/console': patch
---

fix(ui,types): a field's `nullLabel` is drawn on cards, approval requests, line tables and shared records

Clause-②: yes (widening)
Metadata-protocol: none

- A number, currency, percent, formula or summary field that declares a `nullLabel` ("Unlimited" on a credit limit nobody set) now shows that word on kanban and gallery cards, in the submitted, changed and current values of an approval request, in the cells of a line table that are not typed in, and on the page a share link opens. They showed a dash, a blank box, or left the field out.
- `GET /share-links/:token/resolve` serves the word as `fields.NAME.nullLabel`, in the request's language, only for a field the shared record already shows. `ShareLinkFieldDisplay` of `@objectstack/types` has the new optional member.
- Only a stored `null` shows the word. A value the answer does not carry and a line that is not saved yet stay as they were, and filters, sums and exports still read `null`.
