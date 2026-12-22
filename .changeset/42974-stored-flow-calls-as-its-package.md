---
'@objectstack/service-automation': patch
---

fix(service-automation): a stored flow calls its own package's flow when another package holds a flow of the same name

Clause-②: no
Metadata-protocol: none

A flow saved in a writable package can call its own package's flow again when another package has a flow of the same name. Before, a `subflow` or `map` step naming it failed with "held by 2 packages in this environment and the caller names no package", although one of the two was the calling flow's own. Such a call now reaches the calling package's own flow, else the one flow of that name in the packages it depends on. A package that depends on neither, or on both, is still refused, and the message says which dependency to declare. A name only one package holds resolves as before.
