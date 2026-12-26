---
'@object-ui/app-shell': patch
---

fix(console): after an upgrade, a tab left open reloads by itself when it opens a page the server no longer has the files of

Clause-②: no
Metadata-protocol: none

A tab opened before an upgrade asked for its own build's files, and the first page it had not opened yet ended in "Something went wrong" until the person pressed Refresh. The console now reloads that address once by itself and opens the page. If the same file is still missing after the reload, or the server does not answer, the error box with Refresh is shown as before. Pages outside an app (Home, the documentation, sign-in) were left empty in this case; they now behave the same way.
