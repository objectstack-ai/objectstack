---
'@object-ui/plugin-form': patch
---

fix(plugin-form): on the desktop, the progress line of a wizard form runs beside the names of its steps, not through them

Clause-②: no
Metadata-protocol: none

The line that joins two steps started beside the step's circle and ran behind the step's name, so the name of a finished step looked crossed out. The line now starts after the name and ends at the next step's circle, left to right and right to left. When the steps do not fit beside each other, the row wraps instead of running out of the form, a Chinese or Japanese name is not broken between its characters, a name on two lines starts at its circle, and the circles stay round. On a phone, where the names are hidden, nothing changes.
