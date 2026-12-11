---
'@objectstack/runtime': patch
---

fix(runtime): the flow toggle's refusal of a non-boolean `enabled` names the expected type

`{"enabled":0}` used to answer "must be a boolean (JSON true/false, not a string)" for a number. It now says "must be a boolean (JSON true or false), not a number" (and the received type for strings, null and arrays). Status, code and field are unchanged.
