---
'@object-ui/plugin-detail': patch
---

fix(plugin-detail): a record block's action dispatch names the object it is bound to

Clause-②: no
Metadata-protocol: none

`record:quick_actions` and `record:alert`'s call to action now put the record context's object name on the action they hand the runner, as `objectName`, when the action declares none — the same field the record toolbar already sets. On a page whose route names no object (a block bound through `dataSource`), a field-backed action param (`{ field }`) used to resolve against an empty object name, so the param dialog refused it and the action could not be run; it now opens as an input, and `defaultFromRow` prefills it from the bound record. An action that declares its own `objectName` keeps it. On a page bound through `dataSource`, the bound object now also reaches the rest of the run, as it does from the record toolbar: an `api` action the bound object declares goes through the action door, and the generic list-level handler and a flow launch run against the bound object. On a record page the bound object is the page's object, so nothing changes there.
