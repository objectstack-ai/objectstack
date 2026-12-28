---
'@objectstack/objectql': patch
'@objectstack/types': patch
---

fix(objectql)!: a chart or report that the server groups in memory is held to `OS_DATA_QUERY_ROW_BUDGET`

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — no skill under `skills/**` names `OS_DATA_QUERY_ROW_BUDGET` or says how a grouped read is answered.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes; what narrows is the answer to a read on a deployment whose operator set a row budget, so there is nothing for a migration to rewrite -->

**BREAKING** for a deployment that sets `OS_DATA_QUERY_ROW_BUDGET`, shipped as `patch`: no key an author writes changes. A deployment that does not set it is not affected.

Some grouped reads cannot run in the database. The common one is grouping by day, week or month in a time zone other than UTC on SQLite, MySQL or MongoDB. The server then reads every matching record and groups them itself. The budget was judged only on the groups in the answer, so such a read could load a whole table into the server.

- FROM: the read was answered, however many records matched. TO: when more records match than the budget, the read is refused with `400 QUERY_ROW_BUDGET_EXCEEDED`. The server reads one record more than the budget at most, and gives no partial answer.
- This holds for the list door, dataset and page charts, reports, MCP tools, and a hook that aggregates through `ctx.api` as the person who saved.
- What to do: narrow the filter, for example to a shorter date range, or raise `OS_DATA_QUERY_ROW_BUDGET`. The error message names both.
- Not affected: a grouped read the database runs itself, and the platform's own aggregates in a system context, such as the recompute of a roll-up total.

`@objectstack/types` exports `refuseGroupedRowsOverBudget`, which throws this refusal.
