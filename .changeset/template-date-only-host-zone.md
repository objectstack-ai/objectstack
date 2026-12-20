---
'@objectstack/formula': patch
---

Clause-②: no
Metadata-protocol: none

The template `date` formatter now prints a date-only value (`2026-12-31`) as that calendar day whatever time zone the server runs in. Before, it formatted the value's UTC midnight in the host zone, so on any server west of UTC a validation-rule message or other template such as `{{ record.start_date | date:medium }}` printed the day before. An instant handed to `date` (a value with a time part) renders as before.
