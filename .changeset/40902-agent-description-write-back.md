---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/platform-objects': minor
'@objectstack/rest': patch
---

feat(spec): an agent may carry a description and a write-back target, and need not write a role

Clause-②: yes
Metadata-protocol: added

First slice of customer-built agents (cloud#5023):

- `AgentSchema.description` (optional): what the agent does, for the administrators who choose, review or switch it off. Display text; never part of the prompt.
- `AgentSchema.writeBack` (optional): `{ object, field }`, where a run writes its final answer on the record it ran against. Closed shape; both keys required.
- `AgentSchema.role` is no longer required. An agent that leaves it out reads as `"A helpful assistant."` (`AGENT_DEFAULT_ROLE`), the wording the Studio create seed always pre-filled. Every agent that parsed before already writes a role and keeps it.
- New gating rule `validateAgentWriteBack` in `@objectstack/lint`, run by `os validate` / `build` / `lint` and at the runtime publish door for `agent` writes. It refuses a `writeBack` whose object the stack or host does not have (`agent-write-back-object-unknown`), whose field the object does not declare (`agent-write-back-field-unknown`), or whose field is not `text`, `textarea` or `markdown` (`agent-write-back-field-not-text`), each with the reason. A text field one package adds to another package's object through `objectExtensions` is a valid target.
- The Studio agent form offers `description` and `writeBack`, no longer offers `surface`, `access` or `permissions` (the keys themselves are unchanged), and no longer requires `role`. The create seed no longer writes `role`. The metadata-form translation bundles in `@objectstack/platform-objects` are regenerated to match, with zh-CN, ja-JP and es-ES translations for the new and reworded text; the other locales fall back to English for it.

- `@objectstack/rest`: the doc of `META_LIST_OBJECT_FILTER_UNRULED` now notes that an agent states `writeBack.object` on the item and why `agent` stays unruled for `?object=` (its skills still reach other objects). No behaviour change.

No runtime writes an answer into `writeBack` yet; the run that does is a later slice.
