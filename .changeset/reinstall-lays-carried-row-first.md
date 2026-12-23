---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a reinstall lays two stored view containers of one name in store order

Clause-②: no
Metadata-protocol: none

When two view containers of one name are stored, one saved without a package and one bound to another package,
reinstalling the package that ships that name now lays them in store order. Before, a list that both rows add was laid
from the package-less row even where the store returns the bound row last, so the next list of views answered both
copies of it, where a restart answers one.
