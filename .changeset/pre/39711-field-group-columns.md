---
'@objectstack/spec': minor
'@object-ui/types': minor
'@object-ui/plugin-detail': minor
'@object-ui/app-shell': minor
'@object-ui/i18n': minor
'@objectstack/platform-objects': patch
---

feat(spec,ui): a field group declares one or two columns for the record page

Clause-②: yes (widening: a new optional key on `ObjectFieldGroupSchema`)
Metadata-protocol: added

`fieldGroups[].columns` is a new optional key: `1` (one field a row) or `2`. There is no default, so a group that leaves it out renders exactly as before. A declared value is a ceiling: a drawer or a phone still shows one column, and a wide field (long text, rich text, a repeater, a multi-file field) takes the whole row of a two-column group. A `record:details` section that references the group with its own `columns` still wins on that page. The key is refused on a group that places a related list, which draws a table. The create and edit forms do not read it.

The record page's details lay a declaring group out in that many columns, beside other tabs as on a page of its own. `DetailViewSection` (`@object-ui/types`) gains `fieldGroupColumns`, the group's declared count carried beside `columns`.

The field-layout designer (Studio and design mode) sets it from each group's header (Auto, 1 column, 2 columns) and from Studio's group inspector. Its canvas now draws each group in the columns the record page draws: the declared count, else one column. Before, the canvas used the create form's density, so a group the page showed in one column could appear in two or more on the canvas.

Studio's object metadata form offers the key as a Columns row in each field group, with its label and help text translated in every shipped locale.
