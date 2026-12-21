---
'@objectstack/service-storage': patch
'@objectstack/client': patch
'@objectstack/spec': patch
---

feat(service-storage): Office files can be previewed as PDF through an optional converter; with none configured they stay download-only

Clause-②: yes (widening)
Metadata-protocol: none

⚠️ Ship in the same release as the lifecycle of the derived preview PDF. This change writes PDF copies to storage; the lifecycle change deletes them with their source. A release carrying this one alone leaves copies nothing reclaims.

Two storage routes serve the PDF copy of a Word, Excel or PowerPoint file (docx, xlsx, pptx, doc, xls, ppt):

- `GET /api/v1/storage/files/:fileId/preview/url` answers `{ success: true, data: { url } }`; `client.storage.getPreviewUrl(fileId)` calls it.
- `GET /api/v1/storage/files/:fileId/preview` answers a 302 to the same link, for a browser tab.

Both are gated as the download routes, with one difference: no anonymous caller is admitted, a public file included, so a request with no sign-in and no API key is answered `401 AUTH_REQUIRED` before anything is read. Any other caller the download refuses gets the same status, code and message. The link points at the PDF copy, inline, named after the file plus `.pdf`, for as long as the file's own download link would last.

The first request converts the file through a Gotenberg-compatible converter and stores the PDF under `_derived/preview/<fileId>.pdf`, with no `sys_file` row of its own; later requests read the stored copy. The file name is never sent, only `source.<ext>`. Spreadsheets are converted one page per sheet.

Configuration is the host's alone, never a `storage` setting. Each plugin option (`preview: { converterUrl, converterUsername, converterPassword, maxSourceMb, timeoutSeconds, maxPages }`, also accepted by `mountStorageRoutes` and `registerStorageRoutes`) wins over its environment variable: `OS_STORAGE_PREVIEW_CONVERTER_URL`, `OS_STORAGE_PREVIEW_CONVERTER_USERNAME`, `OS_STORAGE_PREVIEW_CONVERTER_PASSWORD`, `OS_STORAGE_PREVIEW_MAX_SOURCE_MB` (default 30), `OS_STORAGE_PREVIEW_TIMEOUT_SECONDS` (default 25, below Gotenberg's own 30 s; keep the converter's `API_TIMEOUT` above it) and `OS_STORAGE_PREVIEW_MAX_PAGES` (default 50). A preview converts the first pages only: conversion time follows the page count, not the file size, and a cells-only workbook under the size cap can lay out as thousands of pages. With no converter, both routes answer `404 PREVIEW_NOT_CONFIGURED` and read nothing; nothing else about storage changes. A configuration that cannot be used (credentials inside the URL, a username without a password) is reported once at start and treated as not configured.

Each outcome a client can act on has its own code, with a `userMessage` in English or Simplified Chinese: `PREVIEW_TYPE_UNSUPPORTED` (415), `PREVIEW_SOURCE_TOO_LARGE` (413), `PREVIEW_PASSWORD_PROTECTED` (422), `PREVIEW_CONVERSION_FAILED` (422), `PREVIEW_CONVERTER_BUSY` (503), `PREVIEW_CONVERTER_TIMEOUT` (504) and `PREVIEW_CONVERTER_UNREACHABLE` (502). A password-protected file and a conversion the document itself fails (the converter's 400 or 500, or an answer that is not a PDF) are recorded in the new read-only `sys_file.preview_state` column and answered from it until the converter's version changes. A timeout is counted from sending, so it includes time the file waited in the converter's queue, and it is recorded only when it cannot have been this process's own queue: on the file's second timeout in a row with the same converter version, each with no other conversion from this process in flight at any moment. A timeout beside another conversion from the same process, or a file's first, answers `PREVIEW_CONVERTER_TIMEOUT` and is not recorded, so the next open tries again; a restart forgets the first. The remaining limit: other processes sharing one converter are invisible to each other, so a file that waited behind their work for the whole timeout on two such attempts in a row is still recorded. A busy converter (503 or 429) and one that is unreachable or answers a status not about the document (401, 404, a proxy's 502 or 504) are not recorded.
