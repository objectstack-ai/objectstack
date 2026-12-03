---
'@objectstack/skills': patch
---

docs(skills): the i18n key map lists a flow's `notices` and `refusals`

Clause-②: no
Metadata-protocol: none

`skills/objectstack-i18n/SKILL.md`: the `flows.{flow}` line of the key map now lists `notices.{node_id}.message` (a `save_notice` node's message) and `refusals.{node_id}.message` (a refused `end` node's message), both of which the flow translation schema declares. An author filling a locale from the map no longer leaves those two sentences in the source language.

The bullet that repeated that a report block is keyed by its name, which the map's `{block_name}` already says, is cut to pay for it; the file goes from 9024 to 9021 bytes, under its token ceiling, which is not raised.
