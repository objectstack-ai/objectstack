---
'@object-ui/app-shell': patch
'@object-ui/plugin-detail': patch
---

fix(console): a record page draws its fields off the record, its field access and its lock, and asks the slower parts after

Clause-②: no
Metadata-protocol: none

Opening a record used to ask one `POST /api/v1/data/OBJECT/ID/page` payload carrying every part the page draws (the record, its field access and lock, the Edit/Delete/transfer verdicts, approvals, related lists, the discussion, activity, attachments and the 动态 count), and drew the fields only once the whole payload had answered. The page now asks two payloads through the same endpoint. The first names only the record (with its expand), its field access and its data lock, and the fields draw as soon as it answers. The second asks every other part once the first has answered, and each panel, the related-list counts, the verdict cache, approvals, the comments panel and the 动态 stream read their parts from it with no extra read. A record the first payload finds no row for is asked nothing more. The request body still names the parts it carries, so no API shape changes.

Edit, Delete and inline editing in the record header now stay disabled, with a reason ("Checking whether this record can be edited…" / "Checking with the server…"), until the server's verdict and the approval state have answered. Before, they briefly showed as enabled and then refused. `useRecordEditable` takes an optional fifth argument `'checking'` that returns `'checking'` while its verdict is first being asked. Callers that pass four arguments keep the old fail-open answer.

The record route now starts that first request itself, before the page mounts: as soon as the record's object definition is in hand (the list the record was opened from already holds it), the console asks the same request through the adapter's `prefetchRecordPage`, and the page takes it when it mounts, so one first request goes out. It no longer waits behind the page list (`GET /api/v1/meta/page`) that the route reads before it draws the page.
