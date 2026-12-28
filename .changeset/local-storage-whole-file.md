---
'@objectstack/service-storage': patch
---

fix(service-storage): with the local adapter, a chunked upload is put together under a temporary name and appears under its key only when it is whole

Clause-②: no
Metadata-protocol: none

The same rule holds for a single upload and for a stored chunk. When a write fails, the error reaches the caller, the temporary file is removed, and what stood under the name before still stands. A chunked upload keeps its chunks until its file stands, so a completion that failed can be sent again.

A finished upload takes no more chunks and leaves none behind: a chunk whose body ends after the completion is refused as one sent later is, and the upload-session clean-up removes chunks a completion could not. A completion that fails after another one finished the same upload leaves it completed.
