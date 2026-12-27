---
'@objectstack/objectql': patch
---

fix(objectql): a field removed from an object extension is no longer served after a restart

Clause-②: no
Metadata-protocol: none

An administrator adds a field to an installed app's object, the server restarts, and the administrator then removes the field. `GET /api/v1/meta/object/NAME`, `/layers` and `/published` kept serving it until the next restart, so forms still offered it, and creating a record with it filled in was refused with `INVALID_FIELD`. The object list was already correct.

At boot, ObjectQL copies the merged object, extension fields included, into the metadata service, and nothing refreshed that copy when the extension changed. It is now refreshed when an `object_extension` is saved, published, rolled back or deleted, and when the `.custom` package holding it is uninstalled. Validation rules the extension no longer has go the same way, and a field added after the restart now reaches `/published` and MCP as well. An object the booted artifact declares was never affected.
