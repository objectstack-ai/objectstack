---
'@object-ui/i18n': patch
'@object-ui/data-objectstack': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

fix(console): a label changed on an installed package's object shows in the language it was written in

Clause-②: yes (widening)
Metadata-protocol: none

A field renamed in Studio on an installed package's object was saved and served, but lists, forms and record pages kept showing the package's own translation wherever the package translates the deployment's source language too. The changed name now shows there, as do a changed option, object name, plural and description. In every other language the package's translation stays until somebody changes the name in that language.

The same goes for a label that a package patches on another package's object (`fieldPatches`) without a translation of its own: readers of the source language now see it instead of the owner's translation.

On Users and Organizations a changed name is the field's own text whatever language it is typed in, so readers of the source language now see it as typed.

In Studio, a new name typed letter by letter in the source language is saved whole. Before, the first letter became the name and the rest a translation.

A name typed in Studio in another language shows at once in the box, the table and the lists of the same tab. Before, the old name came back until the page was reloaded.

The Console keeps the texts of the objects it has read, and forgets them when the adapter's cache is cleared.

New names: `ObjectStackAdapter.onObjectsServed` reports the object definitions the server serves, `clearCache({ keepServed: true })` clears the cache without telling its subscribers to forget them, and `@object-ui/i18n` exports `recordServedObjects`, `clearServedObjects`, `withSourceLanguage`, `readsSourceText` and `useReloadAppTranslations`. A host that uses none of them reads labels as before.
