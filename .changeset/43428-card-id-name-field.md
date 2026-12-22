---
'@object-ui/plugin-grid': patch
---

fix(plugin-grid): a list's card is no longer headed by the record id when the object has no name field

Clause-②: no
Metadata-protocol: none

On a phone, and in a chat answer's table, each row is a card with a title. The server names `id` as the name field of an object that has no field fit to be a title, and the card printed that id as its largest text. Such a card is now titled by its first shown column, drawn as the table's cell draws it, and that column is not repeated below. A real name field and a host's `cardTitleField` title the card as before, and the record page heading is unchanged.

A checkbox or switch on a card now has its field's label beside it.
