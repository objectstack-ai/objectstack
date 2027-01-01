---
'@objectstack/lint': minor
---

fix(lint): a list page with a leftover tab filter can be saved when the page draws no tabs

Clause-②: yes
Metadata-protocol: semantic

A list page (`interfaceConfig`) draws `userFilters.tabs` only when `userFilters.element` is `tabs`. When it is `dropdown`, `toggle` or left out, a field the object does not have in a tab's `filter` was still the error `page-field-unknown`, so the page could not be saved although it works. It is now a warning: the page saves, and the finding comes back under `advisories`. `os validate`, `os lint` and `os build` give the same grade. With `element: 'tabs'` it stays an error.
