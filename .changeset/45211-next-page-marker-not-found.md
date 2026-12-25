---
'@objectstack/service-automation': minor
'@objectstack/spec': patch
---

fix(automation): a connector pull whose next-page marker is nowhere in the answer no longer marks unread records deleted

Clause-②: yes (widening)
Metadata-protocol: semantic — no key and no accepted value changes, but an unchanged mapping whose source sends nothing at `paging.nextPath` on its first page now ends `degraded`, judges no deletion and stores no read position.

A mapping that pulls from a web service says where the next page is found in `connectorSource.paging.nextPath`. When that path was misspelt, a full pull read the first page only, reported `completed`, and marked every record after that page deleted.

Now, when the first page has records and the response holds nothing at all at `nextPath`, the rows it read are still written, but the run ends `degraded`, with a warning in the server log that names the path. It marks no row deleted for being absent (`sys_sync_run.deletes` reads `unjudged, next page marker not found`), and a pull with a `watermark` stores no read position, so the first pull after the path is corrected reads the records that were missed. A marker that is there and `null`, `false` or empty text ends the read as before, and so does a marker found on an earlier page and left out of the last one.

A source that leaves the marker out whenever everything fits on one page gives the same answer as a misspelt path, so its full pulls also end `degraded` and mark no deletions until it has a second page. A pull that starts from a stored read position is not judged this way.

A pull of a mapping that declares no `paging` still ends `completed` and marks no deletions, and now logs a warning when it read records, because the source may have more. Declare how the source pages, or `paging: { style: 'none' }` when one answer is the whole set.
