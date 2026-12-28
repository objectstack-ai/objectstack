---
'@object-ui/plugin-chatbot': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): the card that confirms an AI record write names options and left-out fields in words, not codes

Clause-②: yes (widening)
Metadata-protocol: none

The card a person confirms before the assistant creates or changes a record used to show a select's stored value (`low`), the API name of a field it left out (`owner_id`) and an English reason. It now shows the option's label for the new and the old value and the left-out field's label, where the server sends them, and the reason in the console's language in every built-in locale. With a server that sends no labels, the stored value and the API name show as before. "Open the full form" still fills the form with the stored values.

- `@object-ui/plugin-chatbot`: `RecordWriteField` takes the optional `valueLabel` and `currentLabel`, and `RecordWrite.dropped[]` the optional `label`. `ChatbotEnhanced` takes `recordWriteDropReasonLabel`, which gives the text for a reason code; without it, or for a code it has no text for, the card shows the server's own `detail`, else the code.
- `@object-ui/i18n`: new `console.ai.recordWriteDropReason.*` texts in every built-in locale.
