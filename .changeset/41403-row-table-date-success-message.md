---
'@object-ui/types': minor
'@object-ui/app-shell': minor
---

feat(ui): a `row-table` column draws a day with `format: 'date'`, and a row action says what its success toast says with `successMessage`

Clause-②: yes (widening)
Metadata-protocol: added

- **`format: 'date'`**, on a column and on a `secondary` part: a timestamp is drawn as its day in the viewer's locale and time zone (`Dec 11, 2026`), the date half of what `datetime` draws. A value with no time, such as `2026-12-11`, is the day it names in every zone. Before, `datetime` was the only date format, so a full timestamp showed where a day would do.
- **`successMessage`** on an `api` row action: a string or an inline translation map, shown in the success toast in place of the line naming the action's `label`. `{{ record.FIELD }}` holes are filled from the row and `{{ result.FIELD }}` holes from the endpoint's answer. The toast of a refusal is still the server's sentence. A blank message, one on a `url` action, and one holding a `${…}` token (the spelling `target` takes) are refused.

A `row-table` that declares neither draws and toasts as before.
