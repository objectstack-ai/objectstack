---
'@object-ui/fields': patch
'@object-ui/app-shell': patch
'@object-ui/permissions': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
---

feat(fields,app-shell,console): a file a person may view and not download

Clause-②: yes
Metadata-protocol: none

Where an organization restricts downloads, the Console shows a person who only views a record its files on screen, and offers no download and no print. Where it does not, nothing changes and nothing more is asked of the server.

- **The preview** has no download and no print button. It shows PDFs, Office files with a preview, pictures, text, CSV, audio and video as before. A file it cannot show, such as a ZIP archive, says so and whom to ask.
- **The Attachments list** leaves Download out of the menus of files others uploaded.
- **Open in new tab** opens a page of the Console's own, `/files/:fileId`, for such a person, and for everyone while the screen watermark is on: the browser's own viewer has a download and a print, and no watermark over it. A file filed with an approval decision opens there too.

New: `usePermissions().fileDownloadsRestricted`, the server's answer as it is. `@object-ui/fields` exports `FilePreviewHostContext`, the way a host names its own page for a file, with the type `FilePreviewHost`, and `isViewOnlyRefusal`; `FilePreviewDialog` takes an optional `page` that draws it as the page itself.
