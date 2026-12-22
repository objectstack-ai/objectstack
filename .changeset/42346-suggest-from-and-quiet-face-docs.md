---
'@object-ui/components': patch
'@object-ui/react': patch
'@object-ui/core': patch
---

docs: the frontend pages say which create forms honour `suggestFrom`, and the page guide teaches the quiet face

Clause-②: no
Metadata-protocol: none

- **`@object-ui/components` README:** a `form` section for the field key `suggestFrom`. Record create forms honour it in a page, a dialog or a drawer, in the simple, tabbed and wizard layouts, until the person edits the field. A kanban quick-add, a calendar quick create and a line-item row do not. The form plugin page says the same.
- **`@object-ui/react` README:** the quiet face paragraph describes the dash and no longer names a component the package does not export.
- **`@object-ui/core`:** the description of `drawsQuietFace` says that the frame props handed to a block while its binding is pending are the authored values, so a `${…}` hole in one arrives as written.

Text only. Nothing an author can write, and nothing the platform does, changes.
