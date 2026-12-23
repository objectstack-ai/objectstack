---
'@object-ui/app-shell': patch
'@object-ui/react': patch
---

fix(app-shell): an action dialog now says why it was refused in the words written for the person. When the check it runs before submitting is refused, the dialog shows the answer's `error.userMessage` instead of "GET … answered 422."; when the action itself is refused, the box in the dialog shows that sentence too, once, with no toast repeating it. An optional field that the check fills is no longer drawn while it is empty. `readElementApi` carries a refused answer's `userMessage` on its rejection.

Clause-②: no
Metadata-protocol: none
