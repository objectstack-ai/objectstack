---
'@object-ui/app-shell': patch
---

perf(console): opening a record inside an app sends the record's own request first, and no `/meta/view` list ahead of it

Clause-②: no
Metadata-protocol: none

Opening a record from a list in an app whose record page the app bundle holds: the record's first request (`/api/v1/data/OBJECT/ID/page`) now leaves at the click, before the record page renders, instead of after it; and the record route no longer reads the environment's whole view list (`GET /api/v1/meta/view`) because a lookup field of the record's object points at an object outside the bundle (such as `sys_user`). That lookup target is asked without its views, as an object's list route already asks it; a lookup field still links and names its target. Measured on `examples/app-crm` with a production console under 600 ms latency and 25 KB/s, on an authored full record page held in the app bundle, the record's fields appear about 0.64 s sooner than before the app-bundle record page change, and about 0.17 s sooner than with it. On a slotted record page, which most apps open by default, the fields appear about 0.53 s sooner than before that change, and about level with it, a little slower: about 25 ms on the fields and 55 ms on Edit.
