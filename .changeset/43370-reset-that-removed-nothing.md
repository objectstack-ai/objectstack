---
'@object-ui/app-shell': patch
---

Clause-②: no
Metadata-protocol: none

Studio's item page tells you when a reset or a delete removed nothing (#43370). The server answers with `reset: false` and a sentence saying why, for example when the customization is an old row stored under no package, or when somebody else removed the item first. The page now shows that sentence and stays where it is; it used to reload or go back to the list as if the reset had worked.
