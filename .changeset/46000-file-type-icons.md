---
'@object-ui/components': patch
'@object-ui/fields': patch
'@object-ui/app-shell': patch
---

feat(ui): attachments and file fields show an icon for the type of each file

Clause-②: yes (widening: `@object-ui/components` exports `FileTypeIcon`, `fileTypeKind`, `FileTypeIconProps` and `FileTypeKind`)
Metadata-protocol: none

In the Attachments tab, Word, PowerPoint and PDF files shared one grey icon, and a file field drew a blank page for every file that was not an image. A reader had to read each extension.

- `@object-ui/components`: a new `FileTypeIcon` tells Word, Excel and CSV, PowerPoint, PDF, image, archive, audio, video and text files apart, each with its own shape. Word, Excel, PowerPoint and PDF also have a colour, in light and dark. The file's MIME type decides; the extension decides when the type is missing or `application/octet-stream`. Any other file gets the blank page.
- `@object-ui/app-shell`: the Attachments list draws it. A file that is still uploading shows it too, where the row used to show a spinner above its progress bar.
- `@object-ui/fields`: a `file` value draws it in a form, in a line grid, on the record page and in a list. An image keeps its thumbnail and a restricted file its lock.
