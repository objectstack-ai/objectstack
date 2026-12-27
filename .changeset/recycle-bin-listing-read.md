---
'@objectstack/objectql': patch
'@objectstack/rest': patch
---

fix(objectql,rest)!: the recycle bin's listings show an object only to a caller who may read that object

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, public export or stored row changes; what narrows is what two read doors answer a caller who may not read an object, or about a row whose object's API does not expose `get`, a request with no rewritten form -->

**BREAKING** narrowing of the recycle bin's two listings, `GET /api/v1/data/{object}/recycle-bin` and the overview `GET /api/v1/data/recycle-bin`, and of `listRecycleBin` and `listRecycleBinOverview` on the engine.

An object's entries, their count and their stored values are shown to a caller who manages the object's recycle bin (`manageRecycleBin`, or Modify All) and may read the object. The read includes the object's own `requiredPermissions`: when they ask a capability for the read, as a list or under `read`, the caller must hold it. A manager without it is answered as a caller without the grant is: the object's listing is `403 PERMISSION_DENIED`, and the overview leaves the object out of its entries and its counts, with the `object` filter too.

An entry of a master also carries its details' rows. Over REST, a row's values are shown to a caller whose grants let them read the row's own object; for any other caller the row keeps its `id` alone. A security service without `canReadObject` leaves every row its `id` alone. A row whose own object's API is closed, or whose `apiMethods` leave out `get`, keeps its `id` alone for every caller; expose `get` on that object to show its rows' values.

An object whose `requiredPermissions` name only `update` or `delete` is listed to its managers. Restore, purge and empty are unchanged. The system, and a deployment with no security plugin, are subject to the API exposure of a row's object alone.

If a manager should see the recycle bin of an object that asks a capability for its read, give that person the capability: add it to the `systemPermissions` of a permission set they hold.
