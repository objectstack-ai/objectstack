---
'@object-ui/plugin-detail': patch
'@object-ui/plugin-form': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(plugin-detail): a password, secret or container field on the record page opens the record form at that field

Clause-②: yes
Metadata-protocol: none

Who sees it: anyone who may change a `password`, `secret` or container field (`object`, `grid`, and their `composite`, `record` and `repeater` spellings) on a record page.

What changes:
- The row now shows **Edit in form** on hover and on keyboard focus.
- The button opens the same record form as the header's Edit. The form scrolls to that field and puts focus on it.
- If the object declares that field's section collapsed, the section is drawn open.

What stays the same:
- No editor opens on the page. The form is still the only place these values are written.
- On a page with body tables, the header's Edit enters the edit state, and that state still draws no input for these rows. The button still opens the form there.
- The button shows only while the header's Edit is offered and can be pressed.

API surface:
- `@object-ui/plugin-detail` exports `RecordFormOpenerContext` and the `RecordFormOpener` type.
- `@object-ui/plugin-form`'s `ModalForm` takes `focusField`, and `@object-ui/plugin-form` exports `watchNamedFieldFocus`.
- `RecordDetailView`'s `onEdit` gets `{ focusField }` as a third argument.
- New locale key `detail.editInForm` in all 11 packs.
