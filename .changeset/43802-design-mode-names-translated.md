---
'@object-ui/app-shell': patch
---

fix(app-shell): renaming an installed app's dashboard or report in one language keeps its name in the others

In an installed app's design mode, a dashboard or report renamed in a Chinese console lost its English name: the new name was stored as the text every language reads. A name, a description, a card title, or the name or description of a joined report's block typed in a language other than the source language is now saved as that language's translation in the app's customization package, as menu names and field labels already were. The editor says in which language the new text shows, and its name and description boxes show the text readers of that language see. Restoring the shipped dashboard or report removes these translations too.

Clause-②: no
Metadata-protocol: none
