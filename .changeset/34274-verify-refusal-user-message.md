---
'@objectstack/verify': patch
---

feat(verify): a flow refusal carries the userMessage the door served

Clause-②: yes (widening)
Metadata-protocol: none

`VerifyRefusal`, the error `flows.run`, `flows.resume` and `actions.run` throw when the route refuses, now carries `userMessage` when the route's envelope served one. That is where a hook's catalogued, localized refusal sentence lives for a failed flow, while `message` keeps the run's diagnostic. A test can now pin that sentence through the handle, for example after a failed screen-flow submit, instead of calling the REST resume door directly. The field is optional and absent when the route served none. Nothing else on the refusal changes.
