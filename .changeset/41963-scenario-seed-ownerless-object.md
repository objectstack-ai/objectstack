---
'@objectstack/scenarios': patch
---

fix(scenarios): the seed loads a row with no owner on an object the build declares without one

Clause-②: no
Metadata-protocol: none

The scenario runner owns a seed row by the persona the card names on it, by writing `owner_id`. A build may declare an object with no record owner (`ownership: 'none'`, `'org'` or `'business_unit'`, for example a shared catalogue of departments), and then the object has no `owner_id`: the platform refused the whole row (`Unknown field 'owner_id'`), and every row whose lookup named it was refused too, so the questions reading them were not measured.

The runner now reads each object's `ownership` from the build it runs against and sends no `owner_id` on such an object, in the runner's own seed, in the binding of rows an unmanaged install copied, and in a restore that inserts a seeded row again. Every other value is sent as before. The run record names each object whose rows were loaded with no owner in `seed.unowned`.
