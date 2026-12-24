---
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
---

fix(studio): the background job page reads in the author's language, and a new job can be saved

Clause-②: yes (widening)
Metadata-protocol: none

- `job` now has a declared form (`jobForm`, in `METADATA_FORM_REGISTRY`), so Studio draws it with sections, plain help and words in all eleven languages instead of the English texts of its schema.
- New asks for the import mapping. A job made in Studio can only import data, the save refused one without a mapping, and the page did not show the box.
- A form row over a union (a job's schedule) is drawn with the control of the chosen kind: a number box for an interval, a text box for a cron expression.
- A test now fails when a type an author can create has no declared form.
