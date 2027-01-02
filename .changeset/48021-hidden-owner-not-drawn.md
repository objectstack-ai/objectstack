---
'@object-ui/plugin-form': patch
'@object-ui/plugin-detail': patch
---

fix(console): an owner an object declares hidden is no longer named on its edit form and record page

Clause-②: no
Metadata-protocol: none

An object that declares `owner_id` with `hidden: true` still had its owner named in two places: a line above the fields of the edit form, and the "System information" group (or the one-line footer) of the default record page. Both now leave the owner out, as the form and the page already do for every other hidden field.

With the line, the Change Owner button beside it leaves the edit form too. Change Owner stays in the record page's menu, for the people who may transfer the record. An `owner_id` the object does not declare, or declares without `hidden`, is shown as before. `hidden` is about what is drawn, not about access: whoever may read the field still gets it from the data API.
