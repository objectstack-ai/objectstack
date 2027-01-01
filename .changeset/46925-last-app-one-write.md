---
'@object-ui/app-shell': patch
---

Opening an app no longer saves the last opened app (`ui.app.last`) again when it did not change

Clause-②: no
Metadata-protocol: none

The console used to save the open app before it had read the saved one back, so a page load could send one write too many, and a changed app could be saved twice. It now waits for the first read and compares: the same app is not written, another app is written once. If that read fails or does not answer, the app is still saved.
