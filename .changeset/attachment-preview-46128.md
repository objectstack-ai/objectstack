---
'@object-ui/fields': minor
'@object-ui/app-shell': minor
'@object-ui/i18n': minor
'@object-ui/console': minor
---

feat(fields,app-shell): one clean dialog for an attachment preview, with the console's own PDF view

Clause-②: yes (widening)
Metadata-protocol: none

The preview of a file now fills nearly the whole window under one header: the file's type, name, size, who uploaded it and when, the other files, download, print and open in a new tab. The close button no longer sits on the browser's PDF toolbar.

A PDF, and the PDF copy of an Office file, is drawn by the console itself with pages, zoom, fit to width and find in one bar, on a phone too. Printing prints the open file. A PDF the console cannot draw (its storage refuses a read from the page, it has a password, or it is damaged) is shown as before: in the browser's viewer on a computer, and through a new tab on a phone. Open in new tab always uses the browser's viewer.

`FilePreviewItem` takes an optional `detail`: a line the caller adds beside the file's size.

A host that bundles `@object-ui/fields` itself copies pdf.js's `cmaps`, `standard_fonts`, `wasm` and `iccs` directories to `pdfjs/` beside its chunks, as `ui/scripts/vite-pdfjs-assets.ts` does for the Console. Without them a PDF that does not carry its own fonts, or holds JPEG 2000 or JBIG2 scans, can show gaps.
