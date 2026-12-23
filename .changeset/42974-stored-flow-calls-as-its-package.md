---
'@objectstack/service-automation': patch
---

fix(service-automation): a stored flow calls its own package's flow when another package holds a flow of the same name

Clause-②: no
Metadata-protocol: none

A flow saved in a writable package can call its own package's flow again when another package has a flow of the same name. Before, a `subflow` or `map` step naming it failed with "held by 2 packages in this environment and the caller names no package", although one of the two was the calling flow's own. Such a call now reaches the calling package's own flow, else the one flow of that name in the packages it depends on. A package that depends on neither is still refused, and the message now says to declare a dependency on the one whose flow is meant. A package that depends on both is refused too: the message names both holders and asks for the flow to be addressed by its package. A name only one package holds resolves as before.
