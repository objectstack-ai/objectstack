---
'@object-ui/console': patch
'@object-ui/components': patch
'@object-ui/fields': patch
'@object-ui/plugin-grid': patch
---

fix(console): a public form shows every error at once, under its field

Clause-②: yes
Metadata-protocol: none

- A public form, and a form opened by an action, no longer shows the browser's message bubble. One submit now writes every error the page can judge under its field, moves focus to the first one, and says beside the button how many fields are left to fix. The "Required: …" banner and toast that repeated those messages are gone; the banner for a refusal by the server stays.
- A date or a location the box cannot read is refused. Before, the page showed the text and submitted the field as empty.
- Web addresses, text length and decimal places are checked before the form is sent, by the rules the record form uses. An edit does not check a stored value nobody changed.
- `@object-ui/components` exports `readControlRefusal`, its type `ControlRefusal`, and `INVALID_INPUT_REPORTING_WIDGET_TYPES`; `@object-ui/fields` exports `fieldRuleRefusals` and its type `FieldRuleRefusal`. They are for a form that draws its own rows.
