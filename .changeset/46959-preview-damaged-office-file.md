---
'@objectstack/service-storage': patch
---

fix(service-storage): a damaged Office file says it cannot be previewed, instead of showing pages of random characters

Clause-②: no
Metadata-protocol: none

The preview converter opens bytes it does not recognise as plain text, so a damaged file named `.docx` came back as a PDF of up to 50 pages of random characters. The preview now looks at the file's first bytes before anything is sent. When they are not those of an Office document, both preview routes answer the existing `422 PREVIEW_CONVERSION_FAILED`, and the file can still be downloaded.

- Every previewable type accepts any Office container (ZIP, OLE or RTF), so a password-protected file still answers `PREVIEW_PASSWORD_PROTECTED`, and a document saved under another Office extension still opens.
- A `.doc` or `.xls` that is really a web page, XML or plain text, as many programs export, still previews. The same content named `.docx` or `.xlsx` no longer does.
