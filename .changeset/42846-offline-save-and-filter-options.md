---
'@object-ui/react': patch
'@object-ui/app-shell': patch
---

fix(ui): a save that got no answer says so in plain words, and a filter on a choice field picks from its options

Clause-②: no
Metadata-protocol: none

- Saving a single record while the connection was down showed the browser's own `Failed to fetch`, in English in every language. The form now says that the connection was lost, that it is not known whether the record was saved, and to check the list before trying again. What was entered stays, as before.
- In Studio, the filter of a roll-up field and of a lookup field took any text as the value of a choice field, so a typed label or a misspelled code was stored and matched no record. The value is now picked from the field's options, one or several. A stored value that is not an option stays, and the row says so; a stored label is corrected in one click.
