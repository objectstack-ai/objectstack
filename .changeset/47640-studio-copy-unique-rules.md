---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

Studio names the unique rules that are not in force in a package copy

Clause-②: no
Metadata-protocol: none

After a package was duplicated, the result dialog in Studio did not say that a unique rule is off in the copy, although the server names it in `notes` since #47804. The dialog now lists each such rule by its object and field, in Chinese and English, and says what to do: change or delete the repeated records, then open the object in the copy, make any change and save.
