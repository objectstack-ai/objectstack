---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): a flow step's key/value row that cannot be saved says so instead of disappearing

Clause-②: yes (widening)
Metadata-protocol: none

In the flow designer, a key/value list (a Create Record step's Field values, an assignment, an HTTP step's headers and every other map of the step panel) left a row out of the saved flow when its key was empty or already used by a row above it, and said nothing: the save reported success and the row was gone when the step was opened again. Such a row now carries a sentence under its key saying that it is not saved and what to do about it, and its key box is marked as invalid. A row just added, with neither key nor value, says nothing. What is stored is unchanged. English and Chinese text.
