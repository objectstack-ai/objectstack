---
'@object-ui/app-shell': patch
---

fix(app-shell): renaming an installed app's view, page or dataset in one language keeps its name in the others

In App Studio's Customize editor, a view, page or dataset of an installed app renamed in a Chinese console lost its English name: the new name was stored as the text every language reads. A name or description typed in a language other than the source language, a dataset's dimensions and measures included, is now a draft of that language's translation, published with the item. The boxes show the text readers of the console's language see, and a line says in which language a new name shows. Restoring the shipped item removes these translations too.

Clause-②: no
Metadata-protocol: none
