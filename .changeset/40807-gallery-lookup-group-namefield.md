---
'@object-ui/plugin-list': patch
---

fix(plugin-list): a gallery grouped by a lookup names each group by the target's nameField, and an address or other structured cell is no longer an empty group

Clause-②: no
Metadata-protocol: none

A gallery view grouped by a lookup now reads the referenced object's definition and names each group the way the lookup's own cell, the kanban swimlanes and the grouped grid name it: the lookup's `displayField`, then the target object's declared `nameField`. Before, a target that names its records by a field outside the usual name keys (`code`, say) showed the record id as the group heading.

Only a reference field's cell is grouped as a referenced record now. A structured value of another field type, such as an address, used to fold every card into the "(empty)" group; it now groups by its value and the heading draws it with the field's own display (an address reads `1 Main St, Springfield`). Cards with no value still group under "(empty)".
