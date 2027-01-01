---
'@object-ui/components': patch
'@object-ui/fields': patch
'@object-ui/i18n': patch
'@object-ui/plugin-form': patch
'@object-ui/types': patch
---

fix(form): a refused submit shows every error at once, under its field

Clause-②: yes
Metadata-protocol: none

- A record form no longer shows the browser's message bubble. One submit now writes every error the form can judge under its field, moves focus to the first one, and says beside the Save button how many fields are left to fix. This covers full pages, dialogs, drawers, wizards and forms with line items.
- Text a number box cannot read, too many decimal places and a color that is not a hex code are refused under the field. An edit with such text is not saved, so the stored value is kept.
- A server's reason stays under a field nobody has changed while other fields still have errors.
- `@object-ui/components` exports `FormErrorCount` and `FormErrorCountContext`, for a host that draws the Save bar outside the form.
