---
'@object-ui/fields': patch
'@object-ui/i18n': patch
---

In a table of lines, a cell the person may not edit now says why it is grey. A member without the right to change the price of a line saw an empty price and a total of 0, and nothing on the screen said it was not their mistake. The cell now reads "You don't have permission to edit this field." on hover and to a screen reader, and one line under the table names the columns, so a phone, which has no hover, shows it too. A column nobody fills in the table (computed, worked out by the server, or locked for everyone) looks as before.

Clause-②: no
Metadata-protocol: none
