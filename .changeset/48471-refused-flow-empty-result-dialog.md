---
'@object-ui/core': patch
'@object-ui/types': patch
---

An action whose flow is refused shows the refusal only, no longer an empty result dialog after it

Clause-②: no
Metadata-protocol: none

An action of `type: 'flow'` that declares a `resultDialog` opened that dialog on every run that did not fail. A
run that ended refused (`outcome: 'refused'`) has no result, so the person read the refusal, closed it, and was
left with a second, empty dialog. The same empty dialog opened together with the screen of a flow that asks for
input, and for a flow that waits for an approval or a timer.

The result dialog now opens only when the run has completed by the time the action answers. A flow that waits
says the action's `successMessage` or the standard waiting notice, as it does without a `resultDialog`.
