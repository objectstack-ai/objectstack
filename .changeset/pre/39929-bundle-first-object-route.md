---
'@object-ui/app-shell': patch
---

perf(app-shell): an object's list draws its object from the app bundle instead of waiting for the package's object list

Clause-②: no
Metadata-protocol: none

Who sees it: anyone opening an object's list inside an app that ships a package, on the first load of that app.

- **Before:** the list route waited for `GET /meta/object?package=…`, the package's whole object list, before drawing, though the app bundle had already answered with the route's object. The first data page left only once that list had answered.
- **Now:** when the entered app's bundle holds the route's object as that package's, the route draws it at once. The package list still loads beside it and joins without replacing the definition already drawn, so the list is not asked for its first page twice. Record, page and dashboard routes, the app's root and the draft preview are unchanged.
- An object definition the console composes keeps its identity across re-reads that do not change it, so a list landing beside a drawn route hands it no new object.
- After a whole-type object invalidation, the bundle in hand answers no object until a bundle answers again.
