---
'@objectstack/spec': patch
---

docs(spec): the access-impact answer says exactly when a row-level rule change is listed as `*`, and the chart type comments no longer promise a dial

- `recordRules[].object` of `POST /api/v1/security/access-impact` is `*` only where nothing but rules written for every object limits the person, before the change and after it. An object with a rule or a default row scope of its own is named, also when the rule that starts or stops applying is written for every object, so read the named objects beside `*` too. The description said `*` stood wherever the rule was written for every object.
- The source comments on `metric`, `kpi`, `gauge`, `solid-gauge` and `bullet` say what the console draws: the same plain number tile for all five, with no dial and no target band.

Text only: what the schemas accept and what the door answers are unchanged.

Clause-②: no
Metadata-protocol: none
