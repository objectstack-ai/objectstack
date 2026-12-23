---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): Studio's book page lists the documents of each group

Clause-②: yes (widening)
Metadata-protocol: none

Each group on the book page now shows the documents the server lists in it for the published book. Before, the page read only the book's own rules, so a group whose documents name it (`group: "..."` on the document) said that it matches nothing. A group is called empty only when the server has answered that it is; while the list loads, or when it cannot be loaded, the page says so. A new book, a new group or an edited rule shows its rule and says that the documents are listed after publishing.

The "Resolved tree" link is gone. It opened a 404.
