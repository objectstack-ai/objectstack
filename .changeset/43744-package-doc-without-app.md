---
'@object-ui/console': patch
---

fix(console): the package chooser opens the document of a package that has no app

Clause-②: no
Metadata-protocol: none

When two or more packages ship a document of one name, the "Choose a package" page linked each of them inside the package's app. For a package that ships documents and no app, or whose app the reader cannot open, that link showed "App not available". It now opens the document in the documentation portal.

- `/docs/PACKAGE/NAME?package=PACKAGE` is new and opens that package's own document, with or without an app. Use it to link to one package's document when another package may ship the same name.
- `/apps/PACKAGE/docs/NAME` keeps working where the reader can open the package's app, and the chooser still uses it there.
- Who may read a document is unchanged: the server decides, and a refused reader sees the same refusal.
