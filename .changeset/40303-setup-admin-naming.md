---
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
---

fix(setup): the work calendar opens on its business fields, an untitled public form is named by its object, and the teams-by-organization view sorts by team name

Clause-②: no
Metadata-protocol: none

- A work calendar's record page lists Code and Name first and the record id last, instead of leading with the id.
- A public form with no label or title is listed in Setup → Public forms and in the form designer by its object's label (e.g. "Inquiry"), not by the label of its first section.
- Setup → Teams → By Organization still groups teams by organization, and sorts them by name inside each group; its sort chip no longer reads "by Organization (by ID)".
