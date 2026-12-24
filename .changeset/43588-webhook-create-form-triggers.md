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
- The metadata reads run the existing `webhook/without-triggers` rule on an active webhook, so a published one with no `triggers` answers `_diagnostics.valid: false` with that finding, and the Diagnostics page lists it. A draft of one answers the finding in `_diagnostics.warnings`; the read of the draft itself answers it in `_diagnostics.errors` where its publish is refused (#43823). The reads refuse nothing. A webhook that is switched off (`isActive: false`) is left alone.

The widened faces: the `studio` namespace of `@object-ui/i18n` (en and zh) gains the `engine.createForm.webhook.*` keys and `engine.validation.webhookWithoutTriggers`, and the metadata resource config of `@object-ui/app-shell` gains the optional `requiredRows`. Nothing is removed or renamed.
