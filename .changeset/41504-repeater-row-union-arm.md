---
'@object-ui/app-shell': patch
---

fix(app-shell): a Studio repeater draws each row from its own union member

Clause-②: no
Metadata-protocol: none

A metadata form repeater whose item schema is a union (an app's `navigation`: object, page, url, action and other entries) resolved that union against the first row and drew every row from it, so each row of a mixed menu showed the first entry's inputs. Each row now resolves its own member from its discriminator (`type`), and the discriminator's select, drawn first in the row, offers every member, so a row can be moved to another kind; a new, empty row takes the first member. Moving a row to another kind keeps only the keys the new kind declares (a page entry turned into a group drops its page name and parameters, and switching back does not restore them), so the save accepts the row.

In the same rows:

- a sub-field's `visibleWhen` is evaluated against that row's values;
- a sub-field the form does not enumerate shows no schema description as help (that text is developer documentation, in English in every locale); curated localized help still shows;
- a sub-field the row's schema requires (with no default) shows the required marker;
- an optional object sub-field left empty (a navigation entry's Data Source block) no longer marks the sub-fields it would require once filled in.
