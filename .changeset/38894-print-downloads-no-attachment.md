---
'@objectstack/service-print': patch
---

fix!: a record print answers the PDF itself and writes no attachment

Clause-②: yes (narrowing)
Metadata-protocol: none

**BREAKING — a print no longer attaches the PDF to the record, and no declared console action delivers the file yet.** `POST /api/v1/print/records` now answers the PDF itself and stores nothing; keeping the PDF on the record is a separate, explicit act. A caller that calls the route directly gets the PDF. A declared `type: 'api'` action that targets the route, which is how an app put "Generate PDF" on a record page, now fails: see "Apps that declare a print action" below.

- **The door's answer.** `POST /api/v1/print/records` used to answer `201` with JSON naming the stored file (`fileId`, `attachmentId`, `size`, `filename`). It now answers `200` with the PDF itself as the body: `Content-Type: application/pdf`, `Content-Disposition: attachment` (an ASCII `filename=` and the RFC 5987 `filename*=UTF-8''…` form, so a name such as `报价单.pdf` survives), `Cache-Control: no-store`. Refusals keep the JSON error envelope.
- **Nothing is stored.** A print used to write one `sys_file` and one `sys_attachment` on the record, as the caller. It now writes nothing.
- **Read access is the whole permission.** Printing used to need `enable: { files: true }` on the object (`FILES_DISABLED` / 403) and the attach rule, edit access to the record (`ATTACHMENT_PARENT_ACCESS` / 403). It now needs read access to the record and nothing else: a user who can read a record but not edit it can print it, on any object.
- **No storage dependency.** The `print` service was `unavailable` without a `file-attachments` service; it now needs none, and the package no longer depends on `@objectstack/service-storage`.
- A request's own `filename` is bounded at 255 characters (`PRINT_FILENAME_MAX_CHARS`) and must be well-formed text (a lone UTF-16 surrogate is refused); either refusal is `VALIDATION_ERROR` / 400, before anything is rendered.

The in-process verb is renamed with its result, so a caller that still reads the stored file's ids fails at its own call instead of reading `undefined`:

- FROM `IPrintService.printRecordToFile` TO `IPrintService.printRecordToPdf`, which takes the same request and context and resolves to the PDF.
- FROM `PrintedRecordFile` TO `PrintedRecordPdf`, `{ pdf, size, filename, contentType }`: read `pdf` where the code read `fileId` or `attachmentId`.

**Apps that declare a print action — the gap until console download delivery lands.** The action doors relay JSON answers only, and the route's answer is now a PDF:

- **The REST and MCP action doors** answer a target's non-JSON `2xx` with their own `502` error. So a declared `type: 'api'` action whose `target` is `/api/v1/print/records` (the showcase's `GenerateInvoicePdfAction`, HotCRM's Print Quote) now fails with that `502` on every click when a print engine is configured: the print is rendered, then discarded. A caller that ran the action over MCP to archive a PDF has no replacement there.
- **The console's direct-fetch road** (an inline page `action:button`, or a `type: 'api'` action that is not bound to an object) reads a non-JSON `2xx` as an empty answer and reports success: the user sees the success message and receives no file.
- FROM → TO for an app that declares such an action: it used to answer the stored file's ids (`fileId`, `attachmentId`, `size`, `filename`) and leave the PDF on the record's Attachments; it now errors (`502`) or, on the direct-fetch road, reports success with no file, and nothing is on the record. Until the console delivers a file download for an action, get the PDF by calling `POST /api/v1/print/records` directly with the same body (`app`, `object`, `recordId`, `page`, optional `filename`) from a signed-in browser or client, or hide the action.

The one-line fix for an app that wants the PDF kept on the record: save it with an explicit act of its own (an upload to the record's attachments, or an app action). An automation keyed on the attachment a print used to write no longer fires on a print: HotCRM's `quote_print_presented` flow, which matched the printed attachment's file name, must become an explicit "mark presented" action.

<!-- adr-0087: not-required (runtime-export-retired @objectstack/service-print#PrintedRecordFile, @objectstack/service-print#IPrintService.printRecordToFile) a TypeScript consumer of the print service meets the break at its own import or call; no metadata names the print service, so objectstack migrate meta has nothing to rewrite -->
