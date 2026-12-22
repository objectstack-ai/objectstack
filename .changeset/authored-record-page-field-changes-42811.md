---
'@object-ui/app-shell': patch
---

fix(app-shell): an authored record page with a discussion panel offers Field Changes

Clause-②: no
Metadata-protocol: none

On an object that declares `enable.trackHistory`, a full record page that places `record:discussion`, `record:chatter` or `record:activity` never offered the panel's **Field Changes** filter, and an authored `filterMode: 'changes_only'` read as All Activity. The record view offers the filter only when the objects it is handed hold `sys_audit_log`, and the record route asked for that object on the default record page alone.

The route now asks for it on an authored page too, in the one presence read it already sends for the page's lookup targets. A user who may read the history gets the filter and the change rows; for one who may not, the server leaves the object out and the filter stays off. The page does not wait for the answer, and an object without `trackHistory` asks nothing more.
