---
'@objectstack/skills': patch
---

docs(skills): the automation skill teaches `create_record` with a list in place of a `loop` around one create

Clause-②: no
Metadata-protocol: none

`objectstack-automation` now teaches the list form of the `create_record` flow node. An AI author reading the skill before this wrote a `loop` whose body held one `create_record`, and was told that `outputVariable` always holds the created record.

- **`SKILL.md` § Data Operations.** With a list in `collection` (a CEL envelope or an inline array, at most 10,000 items) one `create_record` creates a record per item, in place of a `loop` around it. `fields` read the item as `item`. `iteratorVariable` renames it and `indexVariable` names its index; both keys are refused on a node with no `collection`.
- **`SKILL.md` § Valid-but-silently-wrong, item 2.** Without a list, `outputVariable` holds the created record, not its id. With one it holds `{ total, created, refused, ids, refusals }`. The step can succeed with records refused, so a flow that needs every record checks `refused`.
- **`references/examples-flows.md`.** `collection` is listed as a value slot of `create_record` too, beside `loop` and `map`.

`SKILL.md` is 108 bytes larger. The rest of the new text is paid for by cuts in the same file. What left it, and where it still stands:

- The second half of the title, which repeated the skill's name.
- `GET /api/v1/meta/types` and "a defaulted key reads as required", in first check 3. Both stand in the first checks of `objectstack-data` and `objectstack-ui`.
- "(inbound webhook)" after the `api` flow type, and the `requires` tokens `automation` and `triggers`. Both stand in `references/examples-flows.md` (§ Flow Types, § Prerequisite) and in `references/integration-recipes.md`.
- `schedule` in the list of top-level keys a flow does not have. The same section places the cadence on the start node's `config.schedule`, and the scheduled example in `references/examples-flows.md` says there is no such key.
- "Insert / modify / remove records" in the row of the three record nodes, which their names say.
- The long name of the command in item 1: `objectstack validate` now reads `os validate`, as in first check 4.
- The sentence under item 3's JSON node on the `update_record` that persists the returned value. It is now a clause of the item's first sentence.

`references/examples-flows.md` does not grow. It loses the `// query placeholder` comment on the scheduled example's `{today}` filter; § Filter operands of `SKILL.md` says what `{today}` is.
