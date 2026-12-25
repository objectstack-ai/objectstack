---
'@objectstack/core': patch
---

fix(core): an import row shows the sentence a refusal wrote for people

Clause-②: no
Metadata-protocol: none

An import row refused because the person may not write a field answered the developer's text, "[Security] Field write denied: not permitted to edit [unit_cost] on 'erp_stock_movement_line'". The row now shows the sentence the refusal carries for people, with the field's label and in their language: "You do not have permission to edit “Unit Cost”. Undo those changes and try again, or contact your administrator if you need access." The same holds for every refusal that declares a `userMessage`, a hook's included. The row's `code` and `field` are unchanged.
