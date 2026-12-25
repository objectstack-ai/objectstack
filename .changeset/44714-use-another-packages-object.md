---
'@object-ui/app-shell': patch
'@object-ui/data-objectstack': patch
'@object-ui/i18n': patch
---

fix(ui): when a list view or a page shows another package's object, App Studio says how to use it

Clause-②: yes (widening)
Metadata-protocol: none

Publishing a list view or a page that shows an object of a package its own package does not declare is still refused. App Studio now says, in the reader's language, which package the object belongs to and that the package being edited must name it under its dependencies. "Declare a dependency" opens Edit package with that package and a version range filled in; after Save, the item can be published. The same words stand on a pending draft before it is published, in place of the English rule text. The server's text is unchanged under Details.

A person who may not edit the package's information reads who can, in place of the button.

`MetadataValidationIssue` in `@object-ui/data-objectstack` declares the rule id the server already sends (`rule`).
