---
'@objectstack/service-automation': patch
---

fix(service-automation): deleting a flow, or disabling its package, stops that flow and no other when another package holds a flow of the same name

Clause-②: no
Metadata-protocol: none

When two packages held a flow of one name and an author deleted one of the two, the delete answered 200 and removed the stored row, but the deleted flow stayed registered and bound to its trigger, and went on running until a restart. The automation service now takes the deleted flow out as soon as the delete lands, and the other package's flow keeps running. A flow whose name no other package holds already stopped at once; that is unchanged.

Disabling a package had the same cause and a worse effect: when another package held a flow of the same name, both flows stopped, the enabled package's included. Now only the disabled package's flow stops, and enabling the package brings it back beside the other.
