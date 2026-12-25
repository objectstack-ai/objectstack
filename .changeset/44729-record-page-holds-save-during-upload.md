---
"@object-ui/components": patch
"@object-ui/fields": patch
"@object-ui/plugin-form": patch
"@object-ui/plugin-detail": patch
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

fix(ui): the record page waits for a file that is still uploading before it saves

Clause-②: yes (widening)
Metadata-protocol: none

On a record page, Save stayed on while a file or image was still uploading. The record was then saved without
the file, or the edit closed with nothing saved, and no message said so. Save now waits for the upload, as the
record forms already did: it is off, reads "Uploading…", and the page says "Wait for the upload to finish before
saving." A keyboard save is refused the same way, and Cancel and Esc still work. This holds for the header's Save
in the edit state, the save bar, a single field edited in place (a click elsewhere keeps the editor open) and
the record overlay.

A file uploading in a line of a line-items table now holds Save too, on the record page and in the record forms
that edit a record with its lines.

After Cancel, a file already on its way keeps uploading. On a page with line tables, Edit is off until it
finishes and says "A file is still uploading. You can edit when it finishes."

`@object-ui/fields` exports the shared gate (`useUploadGate`, `UploadGateProvider`, `UploadInFlightNotice` and
the type `UploadGate`). A host that mounts its own `InlineEditProvider` with an `InlineEditSaveBar` wraps both in
`InlineEditUploadGateProvider` from `@object-ui/plugin-detail` to get the same hold; `useInlineEditUploadGate`
reads it.
