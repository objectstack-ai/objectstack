---
'@objectstack/service-automation': patch
'@objectstack/lint': patch
'@objectstack/spec': patch
'@objectstack/runtime': patch
---

fix(automation): a flow of a package that cannot read the organization's currency after a pause takes its fault edge

Clause-②: no
Metadata-protocol: none

- A flow of a package goes on after a pause, and the organization's default currency cannot be read at that moment. A step whose text formats an amount in that currency failed as if its text were written wrong, so the step's fault edge did not catch it. It is now the failure of a read, and the fault edge catches it, as for a flow registered in code and as before a pause.
- With three runs that wait for one another, where the innermost was cancelled, the refusal of an answer to another screen named the run in the middle. It names the run the caller resumed.
- The warning that an approver may not make a flow's write is no longer given again for a permission set that is itself named `everyone`, when only another person at the same step is new.
- Comments only: which screen an approval of a restored run is held to, and why an approval that puts values back left a number and its unit as they are.
