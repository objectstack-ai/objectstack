---
'@objectstack/spec': minor
'@objectstack/metadata-protocol': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(metadata-protocol,app-shell): duplicating a package with a public form succeeds, says which links the copy lost, and opens the copy

Clause-②: yes (widening)
Metadata-protocol: added

Duplicating a package that has a public form ended in a red English "Partial duplicate" text, though the copy existed. A public form's address belongs to one form of the deployment, so the copied form was refused.

- A copied form is now saved without its `sharing.publicLink`, whether the original is switched on or off, and it counts as copied. The original keeps its address. A form that was switched off but kept its link used to copy with the link, and the original could then no longer be switched on.
- The answer of `POST /api/v1/packages/:id/duplicate` has a new optional member, `notes`: one entry per copied form that lost its link, with `type`, `name`, `label`, `code: 'form_public_link_removed'` and `publicLink` (the link the original keeps). It is absent when there is nothing to say. No other member changes its meaning.
- When the package has exactly one app and the request names the copy (`targetName`), the copied app takes that name, and copied translations give up their label for it. The package switcher and the app launcher then show two names. A package with several apps keeps their labels.
- In Studio, the dialog says what happened in the reader's language, names the forms without a link, and has a button that opens the copy. When some items were not copied it lists them with the server's reason, and still leads to the copy.
- In Studio, a form that admits anonymous visitors and has no address shows an empty address field, so the author can give the copy an address of its own.
