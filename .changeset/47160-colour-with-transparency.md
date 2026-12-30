---
"@object-ui/fields": patch
---

fix(fields): the colour field takes a colour with transparency, `#rgba` and `#rrggbbaa`

Clause-②: no
Metadata-protocol: none

A record with a colour such as `#1234` or `#11223344` could not be saved from its edit form, whatever field was changed: the text box of the colour took three or six digits only, and the browser stopped the form. The form and the in-cell editor of a grid now take the four forms that the server takes: `#rgb`, `#rgba`, `#rrggbb` and `#rrggbbaa`.

The browser's own colour picker beside the text has no transparency. A colour picked there now keeps the transparency of the value, where it used to drop it: red picked over `#11223344` writes `#ff000044`. To change the transparency, type the last digits in the text box. A swatch of the in-cell editor still writes the full colour that it shows.
