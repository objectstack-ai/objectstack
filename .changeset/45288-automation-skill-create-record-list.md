---
'@objectstack/skills': patch
---

docs(skills): the automation skill teaches `create_record` with a list in place of a `loop` around one create

Clause-②: no
Metadata-protocol: none

`objectstack-automation` now teaches the list form of the `create_record` flow node. An AI author reading the skill before this wrote a `loop` whose body held one `create_record`, and was told that `outputVariable` always holds the created record.

- **`SKILL.md` § Data Operations, the `create_record` row.** With a list in `collection` (a CEL envelope or an inline array, at most 10,000 items) `create_record` creates one record per item, instead of a `loop`. `fields` read the item as `item`. `iteratorVariable` renames it, and is refused on a node with no `collection`.
- **`SKILL.md` § Data Operations, the `get_record` row.** The node fetches one record. With `limit` above 1 it fetches a list, which a `collection` can read.
- **`SKILL.md` § Valid-but-silently-wrong, item 2.** Without `collection`, `outputVariable` holds the created record, not its id. With it, `outputVariable` holds `{ total, created, refused, ids, refusals }`. The step can succeed with records refused, so a flow that needs every record checks `refused`.
- **`references/examples-flows.md`.** `collection` is listed as a value slot of `create_record` too, beside `loop` and `map`.

`SKILL.md` is 10 bytes larger, at 8,994 bytes. The rest of the new text is paid for by cuts in the same file. What left it, and where it still stands:

- The second half of the title, which repeated the skill's name.
- `GET /api/v1/meta/types` and "a defaulted key reads as required", in first check 3. Both stand in the first checks of `objectstack-data` and `objectstack-ui`.
- "there is no top-level `trigger`, `event` or `schedule` key". The same sentence still says that a trigger is the start node's `config`, and the paragraph above it places the cadence on that node's `config.schedule`. A flow that carries one of the three keys is refused when it is parsed.
- The `requires` tokens `automation` and `triggers`. Both stand in `references/examples-flows.md` § Prerequisite.
- "Insert / modify / remove records" in the row of the three record nodes, which their names say.
- "record create/update trigger only" in the `save_notice` row. It stands in `objectstack-data` `rules/lifecycle.md` § Save Notice, which the row names. The row still says "not after a pause".
- The long name of the command in item 1: `objectstack validate` now reads `os validate`, as in first check 4.
- The sentence under item 3's JSON node on the `update_record` that persists the returned value. It is now a clause of the item's first sentence.

`references/examples-flows.md` does not grow. It loses the `// query placeholder` comment on the scheduled example's `{today}` filter; § Filter operands of `SKILL.md` says what `{today}` is.
