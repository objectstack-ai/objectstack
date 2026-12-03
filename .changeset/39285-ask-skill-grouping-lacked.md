---
'@objectstack/skills': patch
'@objectstack/mcp': patch
---

docs(skills): objectstack-ask step 2 teaches the breakdown or ranking no candidate's dataset can give

Clause-②: no
Metadata-protocol: none

The `objectstack-ask` skill, and the page at `GET /mcp/skill` that is generated from it, now teach what `list_datasets` already says in `nextStep.note` (ADR-0149 D3, the grouping note of 2026-12-03). Step 2's table has one more row, under the row for a word with a measure among its `candidates`:

- **Before.** The skill said to ask about such a word in every case, so a client that followed the skill over the note asked which measure was meant even where no answer could lead to the figure.
- **Now.** When the question breaks the number down or ranks it, and no candidate's dataset carries all it is split or ranked by, the client does not ask. It answers from the records (step 4), names each candidate as a declared metric, and names the grouping its dataset lacks. The grouping is read whole: a dataset with one of two asked groupings does not carry it. A date dimension keeps its calendar buckets, so "by month" beside a date is a grouping the dataset can give. `nextStep.note` lists each dataset's groupings.

No measure is selected in either case, and nothing in the tools changes.

The row is paid for inside the file, which is one byte shorter than before (8185 to 8184 bytes). Five passages are cut, and no instruction leaves with them: the opening sentence that restated the skill's description and title ("You are connected to a live environment through its MCP tools, and the user asked for a figure or a list from its data."), and four reasons attached to instructions that stay ("this environment serves you no governed metrics", "A grouping is not a number:", ", so the database ranks and cuts the groups", ", so the user can ask for the governed figure").

`skills/objectstack-ask/evals/metric-selection-fallback.json` gains case 28: a question by order status and by product category beside a dataset that carries order status and a date only. The expected answer asks nothing, reads the records, and says the dataset lacks product category.
