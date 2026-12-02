---
'@objectstack/runtime': patch
'@object-ui/app-shell': patch
---

feat(runtime): a declared `type: 'api'` action delivers a file through the REST action door, and the console saves it as a download

Clause-②: yes (widening)
Metadata-protocol: none

**The REST action door relays a file.** `POST /api/v1/actions/...` forwards a same-origin `type: 'api'` action to its `target` in-process. A target that answered `2xx` with anything but JSON used to get the door's own `502`. One such answer is now carried: a `2xx` that carries `Content-Disposition: attachment` (a print route's PDF, an export).

- The door answers it byte for byte: the target's status, its body, and its `Content-Type`, `Content-Disposition`, `Cache-Control` and `X-Content-Type-Options`, each as the target sent it. A credential rotation the target emits is relayed beside it, as on a JSON answer.
- The file is read whole before the door answers, and it is bounded at 32 MiB (`API_FORWARD_ATTACHMENT_MAX_BYTES`). A declared length over the bound is refused unread, and a larger body is refused once it passes the bound. Either way the answer is the door's `502`, never a cut-off file.
- Every other non-JSON `2xx` (an inline file, a page, a body with no disposition) still answers `502`, and so does every non-`2xx` non-JSON answer, as before.
- The door's gates are unchanged and run first. A caller the door refuses (signed out, an action switched off, a capability it lacks) gets the refusal, and the target is never called.
- **Only the REST door relays a file.** MCP `run_action` and the host door `dispatchAction` still answer a file with the `502`: a tool result and a `{ status, body }` answer cannot carry one.

**The console saves it.** A click on a declared same-origin `type: 'api'` action whose door answer is a file now saves that file as a download. The name comes from the `filename*` parameter (RFC 5987, so a name such as `发票.pdf` survives), else from `filename`, else it is `download`. The click then reports success. The record page's own action handler sends a declared action through the same door client, so it saves the file too. A click the shared action runtime fetches itself (an inline page button, or an api action no object declares) saves a target's own attachment answer the same way; it used to read such an answer as an empty success with no file. The record page's own direct fetch is not changed here and still reads a file answer that way.

Nothing changes for an app whose api targets answer JSON. For an app with a target that answers a file as an attachment, the action now delivers that file where it used to answer `502`.
