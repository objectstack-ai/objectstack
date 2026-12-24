---
"@object-ui/app-shell": patch
---

fix(app-shell): on a create form whose type the console does not check itself, such as seed data or a documentation book, a name the server refuses is now refused at the Name field as it is typed, in the reader's language. It was refused after Save by an English sentence in the banner. The rule is the server's own, so no name it accepts is held, and editing an existing item never checks its name.

Clause-②: no
Metadata-protocol: none
