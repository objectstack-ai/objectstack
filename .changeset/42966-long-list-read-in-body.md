---
'@object-ui/data-objectstack': patch
---

fix(console): the Reassign people picker loads on an approval step that waits on many people

Clause-②: no
Metadata-protocol: none

A list read carries its filter in the request address. Reassign leaves out everyone the step is already waiting on, so on a step with about 400 waiting people the address was longer than the server accepts, and the picker showed "Request Header Fields Too Large" instead of people. Behind a proxy with a smaller limit it failed earlier.

`ObjectStackAdapter.find()` now sends a read whose query would be longer than 6,000 characters to the existing `POST /data/:object/query`, with the same filter, search, sort, columns and page in the body. The rows, the total and any refusal are the same as before. Every list and picker reads through this call, so a long filter anywhere no longer fails this way. A shorter read is still the `GET` it was.
