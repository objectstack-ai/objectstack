---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): a lookup filter without a field is no longer saved, so the record picker keeps working

Clause-②: yes (widening)
Metadata-protocol: none

In the object designer, "Add filter" under a lookup or master-detail field's "Selectable records" stored a filter that names no field. The record picker then answered an error for everybody, and with a required field no record could be created. The row now stays in the panel, marked as not saved, and joins the field's definition once its field is picked.

A field already saved with such a filter shows it with the reason, and the next change to that field's filters leaves it out; save the object to apply it. Changing a filter's operator to or from "in" and "not in" now changes the form of its value too, so an empty value under them no longer breaks the picker. New key `designer.field.lookup.filterStoredNoField`, English and Chinese.
