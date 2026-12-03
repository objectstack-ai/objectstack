---
'@objectstack/service-analytics': patch
'@objectstack/mcp': patch
'@objectstack/spec': patch
---

fix(analytics): `list_datasets` no longer asks about a measure whose dataset cannot give the grouping the question asks for

Clause-②: no
Metadata-protocol: none

When a word sent to `list_datasets` has a measure among its candidates, `nextStep.note` now carries one more sentence before the question about that word (ADR-0149 D3, the grouping note of 2026-12-03). The sentence lists, by label, the dimensions the datasets of those measures can be grouped by. It says that when the question asks for a breakdown or a ranking and no one of those datasets carries everything the question is split or ranked by, the word is not asked about: the object query tools (`query_records`, `aggregate_records`) answer, the answer says no governed metric was used, and each measure offered is mentioned as a declared metric that cannot be split that way. Asked "bookings by product category" beside a `Booked amount` measure whose dataset groups by order status only, an assistant now answers from the records with that label, where before this release it asked the user whether `Booked amount` was the number meant.

- Nothing is selected and no key changes: `nextStep.decision`, `nextStep.terms`, `candidates` and `matches` are what they were. Only the text of `nextStep.note` changes, and only for a word with a measure among its candidates (`candidates_only`, and a word left out beside a matched measure).
- Whether the question groups by something the listed dimensions carry is the client's to judge. A question with no grouping, a grouping a listed dimension carries, and a grouping the client cannot place are still asked about as before.
- A date dimension is marked as one beside its label, with the calendar grains it can be grouped by (day, week, month, quarter, year), so "by month" beside it is a grouping the dataset carries.
- A question that groups by several things is read whole: one dataset must carry all of them.
- The sentence names only dimensions and datasets the answer lists for the caller. On a `partial: true` answer it is not written, and the word is asked about as before.
- The sentence is written in English, Simplified Chinese, Traditional Chinese and Japanese, like the rest of the note.

The `list_datasets` description and the MCP `initialize` selection rule carry the rule in one shared sentence, and the descriptions of `candidates` and `nextStep.note` in `@objectstack/spec` say it. The `tools/list` payload grows from 38,940 to 39,291 bytes.
