---
"@objectstack/spec": patch
"@object-ui/plugin-form": patch
"@object-ui/types": patch
---

The description of `resetOnSuccess` now says what a form does when the key is left out. A create form placed in a page clears after a save and shows a line naming the new record, unless it declares `submitBehavior` or `navigateOnSuccess` (a tabbed form reads neither, so it clears then too); `resetOnSuccess: false` keeps the saved values. The text also says which forms do not read the key: a `formType` 'drawer' or 'modal' form, and a React `ObjectForm` with `subforms`, which clears after every create. The text changed in the page component schema, the React `ObjectForm` block contract, the component manifest and the references generated from them. No behaviour changed.

Clause-②: no
Metadata-protocol: none
