---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): the repair of an unreadable stored form names the package that takes it

Clause-②: no
Metadata-protocol: none

A stored form that cannot be read is named when the server starts and by `os migrate stored-forms`, with the steps that repair it. Where an installed app ships a form of the same name, the steps now name the one package that takes the save: the app's own `.custom` package. They also give the `overrides` declaration the form must carry, with the app's version, and say how to create that package when it is not there yet. Before, they said "a package that accepts saves", and the save was refused with `403 NOT_OVERRIDABLE`.

In every other case the steps are the same as before. What the server accepts does not change.
