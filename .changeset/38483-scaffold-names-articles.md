---
'create-objectstack': patch
'@objectstack/example-starter': patch
---

fix(create-objectstack, example-starter): the scaffold summary and the descriptions name the help articles

Clause-②: no
Metadata-protocol: none

`npm create objectstack` now lists the help articles in the "Your project starts with:" block it prints after creating a project: an Articles line beside Companies and Contacts, pointing at `src/objects/` and `src/views/` and at the sample articles in `src/data/`. The blank template's description, in `objectstack.config.ts` and in `objectstack.manifest.json`, and the Starter app's description, in English and in Simplified Chinese, now read companies, contacts and help articles, with tasks and notes from the platform in the menu. A scaffolded project still drops the template's description from its own files.
