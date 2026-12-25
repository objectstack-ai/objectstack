---
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
---

fix(studio): the connector pages read in the author's language and ask only for what the connector takes

Clause-②: yes (widening)
Metadata-protocol: none

- `connector` now has a declared form (`connectorForm`, in `METADATA_FORM_REGISTRY`), so Studio draws it with sections, plain help and words in all eleven languages instead of the English texts of its schema.
- The form no longer shows `authentication`, whose secrets the save refuses. It asks for a provider, its settings and one sign-in method, and shows the boxes that method takes.
- A list of numbers, such as the status codes to retry, is written as numbers. Emptied, it goes back to its default.
- A list of names that holds an object is shown whole as JSON, and a book group's page list says what emptying it does.
