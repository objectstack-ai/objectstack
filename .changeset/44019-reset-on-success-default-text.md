---
"@objectstack/spec": patch
"@object-ui/plugin-form": patch
"@object-ui/types": patch
---

The description of `resetOnSuccess` now says what a form does when the key is left out. A simple create form placed in a page, with no `submitBehavior` or `navigateOnSuccess`, clears after a save and shows a line naming the new record, unless `mobile.stepper` draws it as steps; `resetOnSuccess: false` keeps the saved values. The text also says which layouts read the key: `true` clears a simple form or a wizard, tabs, a drawer and a modal do not read it, and a React `ObjectForm` with `subforms` clears after every create. The text changed in the page component schema, the React `ObjectForm` block contract, the component manifest and the references generated from them. No behaviour changed.

Clause-②: no
Metadata-protocol: none
