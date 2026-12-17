---
'@object-ui/fields': patch
---

fix(fields): the image field refuses a pick its `accept` list does not admit before any upload

Clause-②: no
Metadata-protocol: none

The image field checked a pick's size at selection but not its type. A file chosen past the picker's own filter, for example through the dialog's "All files" option, uploaded and drew a broken preview, and only the save refused it. The image field now refuses such a pick at selection, before any upload starts, and shows the same "is not an accepted file type" hint under the field that the file field shows. With no declared `accept`, the image default `image/*` is the list. In a multi-select, the accepted picks still upload and only the refused ones are reported.

The check is the one the file field already used, now shared by both widgets, so the two judge a pick the same way. No new message key is added.
