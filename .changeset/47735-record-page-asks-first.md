---
'@object-ui/app-shell': patch
---

Clause-②: no
Metadata-protocol: none

A record page opened from a list now asks before it drops a field you changed and did not save.

Before, changing a field and then pressing the page's ✕, Previous record, Next record or the list's name left at once: the new value was not saved, and nothing said so. Each now asks the question the page already asks when you follow a link. Staying keeps the page and the value. With nothing unsaved, or when the press itself saves the field, nothing is asked. In the permission set editor, History and "Save as new" ask too.
