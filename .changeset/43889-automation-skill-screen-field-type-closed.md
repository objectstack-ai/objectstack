---
'@objectstack/skills': patch
---

docs(skills): the automation skill no longer calls a screen field's `type` open

Clause-②: no
Metadata-protocol: none

`skills/objectstack-automation/references/examples-flows.md` said a `screen` field's `type` is "an open widget hint". The type takes only the values a screen can render, and a save refuses any other word, so an agent that built a screen flow from the skill could write a type that is refused. The row now says the `type` is in `SCREEN_FIELD_TYPES`, the list `@objectstack/spec/automation` exports. The other examples of the skill already use listed types (`file`, `record_link`), and the file does not grow: one dash in the same row became a colon to pay for the longer name.
