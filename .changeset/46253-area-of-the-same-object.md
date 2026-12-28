---
'@object-ui/app-shell': patch
---

fix(app-shell): a page without a menu entry of its own shows an area of its object

Clause-②: no
Metadata-protocol: none

In an app with areas, a list view that no menu entry opens, reached from a link, left the menu on another area. So did the page of a record when every entry of its object names a view. The menu now shows an area that has an entry of the same object: the current area when it has one, otherwise the first that does. Only entries that the person sees count. A page that an entry does open shows that entry's area, as before.
