---
'@object-ui/console': patch
---

fix(console): a form's red banner stops naming a field once it is filled in

Clause-②: no
Metadata-protocol: none

After a refused submit, on a public form or an in-app form page, the banner above the buttons kept naming the missing fields until the next submit. It now names only the fields still to answer and goes away with the last one, and the matching toast is dismissed at the first answer. A wizard step likewise stops showing as refused. A refusal that names no field keeps its banner until the next submit.
