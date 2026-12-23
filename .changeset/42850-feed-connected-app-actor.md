---
'@object-ui/plugin-detail': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(plugin-detail): a change made by an assistant connected over OAuth names the application beside the person

Clause-②: yes (widening)
Metadata-protocol: none

When a person connects an assistant such as Claude over OAuth and it changes a record, the record's activity now reads "Claude (as Priya Shah)" (「Claude（以 Priya Shah 身份）」). It read "Priya Shah" alone, the same as a change she made herself. The record page's activity, the `record:activity` and `record:history` blocks and the history of one field all show the same line.

- A row written before the application's name was recorded, or one whose application cannot be read, says "Connected app (as Priya Shah)". The client id is never shown.
- The application chooses its own name when it registers, so the name is only ever shown beside the person it acted for.
- A change made from an impersonation session keeps the administrator on the line: "Claude (as Dev Admin on behalf of Priya Shah)".
- An entry that app code adds to the activity keeps its plain actor, whatever keys it spells.

What widens: `@object-ui/i18n` gains `detail.connectedAppActor` and `detail.connectedApp` in every language, and the optional templates argument of `activityRowToFeedItem` in `@object-ui/plugin-detail` takes `app` and `unnamedApp`. No existing key or text changes.
