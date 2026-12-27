---
'@object-ui/fields': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-kanban': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-tree': patch
---

fix(ui): a unit reads by its name on board cards, compact lists, hover cards, trees and header chips

Clause-②: no
Metadata-protocol: none

- **The unit's name in five more places.** A board card, the compact list, a record's hover card, the tree and the chips beside a record's title printed the unit's code (`KGM`, `BOX_12`). They now print its name (`kilogram`, `Box of 12`), as a list and the record page do, also for a field that a quantity of the same object points at with `unitField`.
- **A quantity there shows its unit.** A quantity with `unitMode: 'record'` drew a bare `8.40` in these places. It now draws `8.40 kilogram`.
- **Whose unit.** The unit comes from the record's own organization. Another organization's unit with the same code is never shown in its place: the code stays.
- **What stays the same.** A retired unit and a code nobody knows still show the code. Sorting, filtering and copying still use the stored code. A board column's total is unchanged.
