---
"@objectstack/spec": patch
"@object-ui/plugin-form": patch
"@object-ui/types": patch
---

The description of `resetOnSuccess` now says what a form does when the key is left out. A create form placed in a page clears after a save and shows a line that links to the new record, unless it declares `submitBehavior` or `navigateOnSuccess`, or is laid out as tabs, as a wizard or with child rows; `resetOnSuccess: false` keeps the saved values. The text changed in the page component schema, the React `ObjectForm` block contract, the component manifest and the references generated from them. No behaviour changed.

Clause-②: no
Metadata-protocol: none
