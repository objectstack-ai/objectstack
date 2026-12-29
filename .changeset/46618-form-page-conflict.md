---
'@object-ui/console': patch
'@object-ui/plugin-form': patch
'@object-ui/app-shell': patch
---

fix(console): a named form page no longer overwrites another person's change

Clause-②: yes (widening)
Metadata-protocol: none

A form opened to edit a record (`/forms/NAME?recordId=ID`, what a `type: 'form'` action such as Quick Edit opens) saved every field it draws and sent no version. When somebody else had changed the record meanwhile, their values were replaced by the ones the page had first read, and the page said the record was updated.

- The save carries the version of the record the page loaded. When the record was saved meanwhile, nothing is written and the "Save conflict" dialog of the record form opens: **Keep editing** leaves the form as it is, **Overwrite** saves over the newer version.
- Only the fields that were changed are sent, a value staged by a `prefill_` parameter included. A submit with nothing changed writes nothing and reports no save: it opens the page a save would open, and where there is none, a thank-you message included, the form stays and says that there was no change.
- A form that stays open after a save draws the record as saved, so a value somebody else or a hook set is not taken back by the next save.
- `@object-ui/plugin-form/core` also exports `useOccSave` and `changedFields`, the parts the page shares with the record form. The record page's edit state takes `useOccSave` from there too. `useOccSave` takes an optional name of what is edited, and closes an open conflict dialog as "Keep editing" when that changes. The form page uses it when the address opens another record during a save; opening the command palette no longer reloads the form.

A form that creates a record, and a public form, work as before.
