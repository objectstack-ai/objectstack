---
'@objectstack/scenarios': patch
---

fix(scenarios): the gallery export no longer refuses a build that kept the `blank` scaffold's `data:` list

Clause-②: yes (widening)
Metadata-protocol: none

The `blank` template of `create-objectstack` declares its own sample rows in `objectstack.config.ts` (`data: [articles]`), and the gallery export refused any config that declared `data:`, so every build that kept the scaffold's config could not become a trial package. When the default-exported `defineStack({ … })` literal already declares `data:` as a list written in place, the export now keeps that list and spreads the card's seed rows in after its last item (`data: [articles, ...gallerySampleData]`): the package arrives with the scaffold's rows the build kept and the card's seed rows, and every other byte of the config is as the AI wrote it. A config with no `data:` gains the `data: gallerySampleData` property as before.

The export still refuses, with its reason, the shapes it cannot read safely: a spread in the literal, a default export that is not `defineStack` with an object literal, a `data:` that is not an array literal (a shorthand `data`, a binding or a call), a `data:` declared more than once, and a config that already uses the import's name.
