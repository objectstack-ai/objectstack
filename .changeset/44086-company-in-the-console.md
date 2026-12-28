---
'@object-ui/app-shell': patch
'@object-ui/cli': patch
'@object-ui/components': patch
'@object-ui/console': patch
'@object-ui/i18n': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-form': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-list': patch
---

feat(console): move records to another company, with a preview, and choose the company of a new record

Clause-②: yes (widening) — widened face: 67 new keys in @object-ui/i18n (`form.company.*`, `console.moveCompany.*`, `grid.moveCompany`, `detail.companyNotShown`; its TranslationKeys and all eleven locale packs), `FormCompanyFieldContext` of @object-ui/plugin-form and `MOVE_COMPANY_BULK_ACTION` of @object-ui/plugin-grid
Metadata-protocol: none

From the second company of an organization on, the Console offers what the server's `move-company` routes do. With one company, or none, no screen changes and nothing is asked.

- **Move to Another Company** stands in the `⋯` menu of a record page and in the bar of a list's selected rows, for a person who may transfer the records. The dialog says what would change before it changes anything: how many records of which company, how many records under them are in the same company, and how many are not. The ones in the same company stay unless they are ticked, the others stay always. A record that cannot move is listed by name with the server's reason, and the others move. More than 500 records go in several requests; where a later one fails, the dialog says how many moved before it.
- **A new record's company** is the last field of every create form: the page, the dialog, the drawer, tabs and the wizard's last step. It shows the company the record would be given, and another one that the person reaches on the object can be chosen. A form that nobody touched sends none and the server fills it in, as before. Where the server can tell none, the form asks for a choice, except from somebody who belongs to no company and may name every one: their record is created without. Calendar quick create, quick tasks and imports send no company.
- **The history** of a record names both companies of a move, read as the person who looks. A company that person may not read shows as "Company not shown".
- `@object-ui/plugin-form` exports `FormCompanyFieldContext`, the host's opt-in. A form without the host has no such field. Its field type `record-company` is in the list of known types of `@object-ui/cli`.
