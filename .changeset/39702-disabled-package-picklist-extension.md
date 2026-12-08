---
'@objectstack/objectql': patch
---

fix(objectql): a disabled package's picklist extension values leave the served list

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator who disables an installed package that adds values to another package's shared option list, and every user picking a value on a field bound to that list.

- **Before:** the values the disabled package added (a code `picklistExtensions` entry, or a stored `picklist_extension` row) stayed on every bound field and in the registry's resolved list, and the write door accepted them.
- **Now:** they are withheld while the package is disabled, the same way its `objectExtensions` fields are withheld from the served object. A write of such a value is refused as outside the list. Records that already hold one keep it. Enabling the package serves the values again with nothing re-registered, and while it is disabled no other package can add the same value, so the enable cannot serve one value twice.
