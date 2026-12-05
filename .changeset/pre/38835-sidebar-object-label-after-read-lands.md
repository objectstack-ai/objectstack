---
'@object-ui/app-shell': patch
---

fix(app-shell): an app's sidebar names an unlabelled object entry by its object's label, not its machine name

Clause-②: no
Metadata-protocol: none

A navigation entry with no `label` of its own shows the current label of what it opens. Opening an app straight on one of its object pages (a deep link, a reload, a fresh tab) often left the sidebar showing the objects' API names, such as `repairs_repair_ticket`, until something else redrew the menu. It happened with or without a view published on the object.

The sidebar's rows are memoised and compare the previous label lookup with the new one by what each answers. The lookup read the metadata cache live, so once an object's definition arrived both lookups answered its label, the row was judged unchanged and kept the machine name it was first drawn with. Each lookup now answers as of the render that made it, so the arrival is a change the row redraws for. An entry with its own `label` is unaffected.
