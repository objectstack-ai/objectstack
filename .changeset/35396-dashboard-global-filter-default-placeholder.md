---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: a dashboard global filter's string default is judged for an unknown placeholder

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered dashboard-global-filter-default-placeholder-refused -->

**BREAKING** accept-set narrowing of `os validate`, `os build` and `os lint`. The filter-placeholder rule `filter-token-unknown` now also judges `dashboards[].globalFilters[].defaultValue` when the filter is not of type `date` and the default is a string. A default written as one placeholder that resolves in no filter vocabulary (`{current_iso_wek}`, `{current_user}`), or `{record_id}`, which a dashboard has no record to resolve, is now an error finding at `dashboards[N].globalFilters[M].defaultValue`, with the same message and hint as the same placeholder inside a filter. The publish door is unchanged: the rule runs in the CLI only. No switch restores the old behaviour.

- **Why.** A text filter's default reaches the widgets' query as a filter value. A placeholder there that nothing resolves was refused at query time (`FILTER_TOKEN_UNKNOWN`, 400) each time the dashboard opened, yet `os validate` passed it, because the default is not a filter condition and the rule walked only filter conditions.
- **Not judged.** A `type: 'date'` default (the schema already judges its vocabulary at parse), a number or boolean default, a literal with no braces, and a literal that only contains braces somewhere inside it.

Fix: spell a placeholder the query resolves, a context token such as `{current_user_id}`, a date macro such as `{today}` or the period key `{current_iso_week}`, or write a literal value. `os explain filter-token-unknown` lists the vocabularies, and `os migrate meta --from 18` lists the entry `dashboard-global-filter-default-placeholder-refused`.

The `@objectstack/spec` docblock of the CRUD-node filter operand classifier now names period keys beside context tokens and date macros; no behaviour changes there.
