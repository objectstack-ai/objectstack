---
'@objectstack/objectql': patch
'@objectstack/runtime': patch
---

fix(objectql,runtime): a hook with its own `timeoutMs` answers its declared refusal, not the time-out, when the server stands still while the refusal's units are named

Clause-②: no
Metadata-protocol: none

A hook that refused with a sentence that names an organization's own unit (`{{ unit | unit }}`) reads the unit's label before it answers. When the server stood still for a moment meanwhile, the hook's `timeoutMs` could end first, and the caller got a 500 in place of the refusal with its status and code. The time-out now answers the refusal, with the unit's code in place of its label.
