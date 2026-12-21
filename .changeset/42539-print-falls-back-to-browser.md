---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(console): a print button on a deployment that cannot print to a file opens the record's print page for the browser

Clause-②: no
Metadata-protocol: none

A print button (a `type: 'api'` action whose `target` is `POST /api/v1/print/records`) now works on every deployment. When the request is answered `ENDPOINT_NOT_FOUND` / 404 (no print service on a single-kernel server), `NOT_IMPLEMENTED` / 501 (no print service behind a shared host) or `SERVICE_UNAVAILABLE` / 503 (the service composed with no engine, or an engine that does not answer), the console opens the record's print page, `/apps/APP/OBJECT/record/ID/page/PAGE`, built from the action's own body, and says in the user's language to print it from the browser. The page's Print button gives the browser's preview; the console never opens the print dialog by itself.

Before, the same click showed `Not found` on a single-kernel server and a "service not available" line behind a shared host, and nothing printed. Every other refusal (an impersonation session, a record the caller cannot read, a page that is not a print page, a timeout) reads as before, and with an engine configured the PDF still downloads. Run over several selected rows at once, the button opens no page and refuses each row with the same line. No metadata changed and no app needs a change.
