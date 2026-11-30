---
'@object-ui/app-shell': patch
---

fix(app-shell): Studio's form row draws the form icon, and an address-clash message names the other form by its title

Clause-②: no
Metadata-protocol: none

Studio's menu drew the UI group's default icon on its `form` row; the row now has its own icon. The form designer's message for an address another form already uses named that form by its internal item name; it now names it by its title, as Setup's Public forms refusal does. When the other form carries the same title as the one being edited, both messages add the name of the other form's package (its id only when no name can be read), and neither shows an item name any more (Setup's refusal used to add the item name in that case).
