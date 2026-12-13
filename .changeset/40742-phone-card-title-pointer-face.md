---
'@object-ui/plugin-grid': patch
---

fix(plugin-grid): a phone card titled by a reference or faced name field names the record, not the stored id

Clause-②: no
Metadata-protocol: none

Below the phone breakpoint a list draws each row as a card titled by the object's name field. When that field stores a pointer, the card printed the stored value: on Setup › Sharing Details (`sys_record_share`, whose name field `recipient_id` draws through the `recipient-picker` face) every card read as a raw user id while the desktop table named the user. The card title now draws a name field that is a record reference (`lookup`, `master_detail`, `tree`, `user`, `owner`), a `referenceVia` pointer, or a text field whose `widget` gives it a face of its own through that field's face, the way the table cell does. The reference in the title is plain text, not a link: tapping the card still opens the card's own record. A plain text name field keeps its stored text.
