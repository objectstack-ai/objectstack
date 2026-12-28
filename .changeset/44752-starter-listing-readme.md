---
'@objectstack/example-starter': patch
---

fix(example-starter): the Starter's marketplace page describes the app to the person choosing it, in every language the app ships

Clause-②: no
Metadata-protocol: none

The long text on the listing was the developer README, in English for every reader. It is now a short description of the app (what it holds, who it suits, what happens when it is uninstalled), one text per language of the app under `examples/app-starter/listing/`. The publish sends the English text as the listing's readme and the others as its translations, and stops before any request when a language the app declares has no text.
