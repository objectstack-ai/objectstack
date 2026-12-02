---
'@objectstack/runtime': patch
'@objectstack/plugin-audit': patch
'@objectstack/spec': patch
---

feat(runtime, plugin-audit): a hosted kernel serves the comment threads read

Clause-②: yes (widening)
Metadata-protocol: none

`POST /api/v1/comments/threads/query`, the read behind the list page's comment panel, now answers on a kernel with no HTTP server of its own (a hosted tenant kernel), as it already did on a self-hosted one:

- the dispatcher's `/comments` domain claims it beside the three comment doors and forwards the request, body and query string unread, to the `comments` service;
- the service runs the same registration the self-hosted mount runs, so the caller, the strict body, the refusal of any query parameter and every refusal (`400`, `401`, `403`, `404`, `PERMISSION_DENIED`) are the same bytes on both shapes;
- the same holds on a host composed as `objectstack serve` / `objectstack dev` composes one, through the dispatcher plugin's fallback;
- a hosted kernel without `@objectstack/plugin-audit` answers `501 NOT_IMPLEMENTED`, never a route miss.

Before, a hosted kernel answered the read `404 ROUTE_NOT_FOUND` and its boot log said the read was not served there; that line is gone. `client.comments.queryThreads` is unchanged and now reaches both shapes.
