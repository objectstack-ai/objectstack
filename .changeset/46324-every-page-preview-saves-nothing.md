---
'@object-ui/app-shell': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-list': patch
'@object-ui/i18n': patch
---

fix(studio): nothing is saved from the preview of any kind of page

Clause-②: no
Metadata-protocol: none

An author who pressed Save on an html or a react page while editing it in Studio really created the record, and a cell of a list page really changed its record. A page made of blocks was already safe. Now all of them are, on the Design canvas and in Preview: what a page does through its data source, its adapter or the client the adapter hands out is refused, and the person reads one sentence that says nothing is saved from the preview. A list page's cells do not open for editing there and say so in all eleven languages, its row actions do not run, and its record drawer offers no star and no comment box.

Three more writes are held on every kind of page: a file put in a file, image or avatar field is not uploaded, a reader's “Show N empty fields” choice is not stored, and the notification, new API key and cloud connection blocks are drawn but cannot be pressed.

On the real page nothing changes. A chat block is not covered: a message sent to it in a preview is still answered.
