---
'@object-ui/layout': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-list': patch
'@object-ui/app-shell': patch
'@object-ui/components': patch
---

fix(ui): small screen fixes from the weekly sweep

Clause-②: no
Metadata-protocol: none

- `AppSchemaRenderer` with a top bar: the sidebar now starts below the bar, so its logo and name are no longer covered.
- A phone card no longer keeps room for the hidden copy button of a phone number or an email, and an email has the size of the text beside it.
- A page of type `app`, `home` or `utility` opened in an action's dialog is drawn by its own layout, not as a record page, with its description under the title.
- A phone list draws its cards once: the status chip is there from the first paint and the cards no longer grow after it.
- In the quick filter panel a long field name gives way, so the operator beside it is readable.
- Studio's action editor: an input bound to a field takes its type from that field. A Lookup input that was then bound to an email no longer opens as a picker with nothing to search.
