---
'@object-ui/plugin-grid': patch
---

fix(plugin-grid): a list's card is no longer headed by the record id when the object has no name field

Clause-②: no
Metadata-protocol: none

On a phone, and in a chat answer's table, each row is a card with a title. For an object whose name field is `id`, which the server also sets on an object whose only field fit to be a title is its own `id`, the card printed that id as its largest text. Such a card is now titled by its first shown column, and that column is not repeated below. An `id` column counts last, so it heads a card only when nothing else is shown. A real name field and a host's `cardTitleField` title the card as before, and the record page heading is unchanged.

A first column that heads a card now reads as its table cell does: a date is formatted and an option shows its label, where an object with no name field used to print the stored value. A phone number, an email, a web address and rich text stay their stored text, and a file or an image is its name, so a tap on the title opens the record.

A checkbox or switch on a card now has its field's label beside it.
