---
"@object-ui/plugin-charts": patch
"@object-ui/console": patch
"@objectstack/console": patch
---

fix(plugin-charts): a page chart bound to an object names its lookup groups by the related record's title, however many groups it has.

Clause-②: no
Metadata-protocol: none

A chart placed on a page with `objectName` and `aggregate`, grouped by a lookup, showed the stored record id when the related object's title is a formula, such as a contact's full name. It also showed ids for any lookup once the chart had several hundred groups, because the names were asked for in one request whose address the server refuses (HTTP 431).

`resolveGroupByLabels` now names a group as every other screen does: by the lookup's own `displayField`, then the related object's `nameField`, then the title derived from its fields. An object that declares a `nameField` and also has a `name` field is therefore labelled by its `nameField`. The names are read 200 records at a time, and a read that fails leaves ids on its own groups only.

Charts bound to a dataset are not changed: the server labels those.
