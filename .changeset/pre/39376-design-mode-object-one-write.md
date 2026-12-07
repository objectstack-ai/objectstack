---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(console): design mode edits a record page's field groups and highlight fields in place, and saves an object's header buttons, tabs and field layout as one publish

Clause-②: no
Metadata-protocol: none

On a default or slotted record page, the design mode now covers the object's whole page layout, and one 「Save」 writes it once per object:

- a 「Field layout」 control at the end of the record page's tab row opens the object's field groups and highlight fields beside the record, in App Studio's own editors. The record previews each change at once; the panel has no save of its own, the bar's 「Save」 and 「Cancel」 are the only ones. It replaces the tab editor's 「Adjust field groups」 link to App Studio. Before anything can be staged the object is asked whether a change could be saved (a draft pending in App Studio, a walled customization door, an unlisted package or a read-only customization package lock the editors and say why);
- an object's header buttons, record tabs, field groups and highlight fields stage as one change, and 「Save」 publishes the object once: one read of the object, one draft, one publish. Before, header buttons and tabs saved as two separate drafts and publishes of the same object;
- an installed object is still written into the app's customization package as an object extension (header buttons, tabs and field groups); its highlight fields are set by its package, so they are shown read-only with the reason;
- a fully authored (`kind: 'full'`) record page shows none of these controls.
