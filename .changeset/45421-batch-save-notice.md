---
'@objectstack/spec': minor
'@objectstack/rest': patch
'@object-ui/data-objectstack': patch
'@object-ui/react': patch
---

Clause-②: yes (widening)
Metadata-protocol: added

fix(rest,ui): the message a hook leaves with `ctx.notice(...)` is shown again when a form saves a record together with its lines (#45421).

- **`POST /api/v1/batch` answers the notices of its writes.** The answer carries `notices: [{ index, notice }]` beside `results`, one entry for each operation whose write set one, in the shape `droppedFields` already has. A line's notice is answered as well as the parent's. The key is left out when no write set a notice, and a refused batch answers none. An answer replayed for an `Idempotency-Key` carries none. The per-object bulk routes still answer none.
- **The console shows the parent's notice on the save toast,** under "Invoice … updated", for the form's dialog, its full page and a new record. A line's notice comes up on a toast of its own, once for each sentence.
- **The same holds for a record saved alone.** Its notice, and the advisory warnings of a validation rule, came up on a second toast in the console, because the save form and the notice channel held two different objects for one connection to the server. They now find each other through any wrapper that forwards to that connection.

New exports: `CrossObjectBatchNoticeSchema` and the type `CrossObjectBatchNotice` on `@objectstack/spec/api`.
