---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@objectstack/metadata-protocol': patch
---

fix: a webhook created in Studio can fire, and one that cannot says so

Clause-②: yes (widening)
Metadata-protocol: none

The Studio form for a new webhook asked for its name, URL, method and timeout, and hid the object, the trigger events, the signing secret and the headers. A webhook made there saved live, read as valid and never sent anything; only the server log said so.

- The form asks for the object (a picker), the trigger events, the signing secret and the request headers, with its words in English and Chinese.
- Studio holds the save of an active webhook with no trigger event, on create and on edit, and gives the reason on that field.
- The metadata reads run the existing `webhook/without-triggers` rule on an active webhook, so a stored one with no `triggers` answers `_diagnostics.valid: false` with that finding, and the Diagnostics page lists it. Nothing is newly refused: it is still read, saved, published and deleted as before. A webhook that is switched off (`isActive: false`) is left alone.

The widened face is the `studio` namespace of `@object-ui/i18n` (en and zh): new `engine.createForm.webhook.*` keys and `engine.validation.webhookWithoutTriggers`. No key is removed or renamed.
