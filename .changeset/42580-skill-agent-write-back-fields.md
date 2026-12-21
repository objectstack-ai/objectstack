---
'@objectstack/skills': patch
---

docs(skills): objectstack-ai teaches an agent's write-back to several fields

Clause-②: no
Metadata-protocol: none

`references/agents.md` now teaches `writeBack.fields` beside the single `field`: 1 to 5 `{ field, allowedValues? }` entries, one value each, never both spellings on one target. A write-back field may be `text`, `textarea`, `markdown`, `number` with both `min` and `max`, `boolean`, or a one-value `select` with its own `options`, and `allowedValues` narrows a select to some of its option values. Publish, and `os validate` and `os build` for an object they can see, refuse any other target, an unknown object or field, and a field named twice, each with an `agent-write-back-*` reason. The page also says that until the deployment's AI service writes typed fields, a hosted run writes one `text`, `textarea` or `markdown` `field`. `SKILL.md`'s pointer now says the answer goes into `writeBack` fields.

The page pays for the new text by deleting lines that other skill text already says, and its token ceiling moves down to the new measurement. A new eval case asks for a multi-field agent on an object with a picklist-backed select.
