---
'@object-ui/fields': patch
---

feat(fields): a lookup's candidate list reads one line per record, its name plus the first one or two highlight fields its object declares

Clause-②: no
Metadata-protocol: none

Who sees it: anyone who picks a related record from a lookup (an account, a contact, an opportunity, an owner) on a form or a record page, on desktop or phone.

- **Before:** each candidate showed its name, then under it every picker column as "Label: value" segments over up to two rows, with option values drawn as coloured badges and a boolean drawn as a checkbox (a person's "Email verified" looked like a control in the row being clicked). The value the field held sat wherever the list put it, marked with a "Selected" badge.
- **Now:** each candidate is one line at the in-place option list's row height: the record's picture (the object's `imageField`, else the lookup's own avatar field) or the object's icon, the name, then the first one or two values the object lists in `highlightFields` that the record holds and that fit, as plain text joined by "·" (an option's label, formatted money and dates, a related record's name). A true boolean reads as its field label; a false one shows nothing. A lookup can choose its own values: `descriptionField` (that one field), else `lookupColumns`. The value the field holds is listed first with a check on the right, and the footer under the list offers New, Browse all records and Clear. No object name is special-cased.
