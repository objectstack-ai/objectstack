---
'@objectstack/service-automation': patch
---

fix(service-automation): a load of the flow credential index no longer asks the store about every stored flow at once

Clause-②: no
Metadata-protocol: none

When the flow credential index loads, each flow whose credential names a package and that no package holds in the registry needs one "which packages store this flow" read. Those reads used to go out all at once, one per flow. They now go out at most four at a time. Each flow still gets one read per load, gets the same answer, and is still refused (never passed over) when its read fails.
