---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): the References tab no longer calls a permission set or position that people hold "safe to delete"

Clause-②: yes (widening)
Metadata-protocol: none

The References tab reads what in the metadata graph points at an item. For a permission set or a position that is not the whole answer: the `everyone` audience binding, positions' `permissionSets` lists and direct assignments hold a permission set, and assignment rows hold a position, and none of them is a metadata edge. The tab now also reads who holds these two types. When nothing points at the item, it names the holders (every signed-in member through Everyone, every visitor through Guest, the distributing positions, the number of people) or says that no one holds it, and in neither case says "safe to delete". When the holders cannot be read the tab shows the failed-check state, and a host with no data adapter says the holders were not checked. Other types keep their copy. New keys `engine.edit.refsEmptyDescHeld`, `refsEmptyDescUnheld`, `refsEmptyDescUnchecked`, `refsHeldTitle`, `refsHeldEveryone`, `refsHeldGuest`, `refsHeldPositions` and `refsHeldPeople` in the Studio namespace (en and zh). No prop or metadata changed. Nothing to migrate.
