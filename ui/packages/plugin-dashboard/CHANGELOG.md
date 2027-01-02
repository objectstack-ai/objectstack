# @object-ui/plugin-dashboard

## 19.2.0

### Patch Changes

- a3b08b2: Clause-②: no
  Metadata-protocol: none
  
  A printed dashboard no longer hides numbers.
  
  - The notice about positions that nobody holds yet does not print. It lay over two or three table rows on every sheet. The action result panel, the button that opens the chat, and a phone's bottom bar and create button do not print either.
  - A table tile takes the full width of the sheet, whatever its width on screen, and a table that is still too wide wraps its cells. In a half-width tile the last columns printed under the card beside it. The last rows of a long table that is not bound to a dataset no longer print under the next card.
- eb32ecb: fix(plugin-dashboard,plugin-charts): an opening or closing balance still shows on a day that leaves its date macros without a period
  
  Clause-②: no
  Metadata-protocol: none
  
  A dataset-bound widget or chart reads the date macros of its filter in the browser. On the 1st of a month `{current_month_start}` to `{yesterday}` then reached the server as two dates the wrong way round, which it refuses for a `balance` measure. Such a period is now sent as it was written, and the server answers it. Dates a reader types the wrong way round are still sent as typed, and the widget shows the server's message. `@object-ui/core` exports `withEmptyMacroPeriodsAsWritten` for this.
- 894c660: Clause-②: no
  Metadata-protocol: none
  
  A dashboard table that prints over more than one sheet shows its column names on every sheet. From the second sheet on, the header was an empty band.
- 42ed41b: Clause-②: no
  Metadata-protocol: none
  
  A printed chart fits inside its card, whole. It kept the width it had on screen: from a desktop window it ran past its card in a dashboard, and from a phone it filled half of it. A dashboard card that holds a chart moves to the next sheet instead of breaking over two. Charts on reports and pages print the same way. The drawing is scaled, so text inside a chart prints smaller from a wide window. A tooltip left open does not print.
- 665a296: fix(ui): a country code reads as the country's name in lists, groups and filters
  
  Clause-②: no
  Metadata-protocol: none
  
  - A text field with `valueDomain: 'iso_3166_alpha2'` shows the country's name in the reader's language in list cells, cards, related lists, dashboard tables and the record page, under the name the form shows. Before, only the form did; everywhere else read `FR`. A value that is no country code is shown as stored.
  - The record page follows the form for every text field with a `valueDomain`. A country code is edited in place with the country picker, and a currency code (`iso_4217_currency`) reads "EUR — Euro" and is edited with the currency picker. Before, both were plain text boxes that took any text and let the server refuse it, and the currency read "EUR".
  - Grouping by such a field heads each group, and each kanban swimlane, with the country's name. Grid groups are ordered by that name.
  - A filter on such a field offers the country list, searched by name, English name or code, and still stores the code. It takes the operators of a select; a saved filter that searches part of the text keeps working.
- Updated dependencies [e1d36f7]
- Updated dependencies [9970ce6]
- Updated dependencies [91be287]
- Updated dependencies [c72659f]
- Updated dependencies [7063689]
- Updated dependencies [521c92f]
- Updated dependencies [713bbf4]
- Updated dependencies [437cdfb]
- Updated dependencies [3aeb26d]
- Updated dependencies [0c0078b]
- Updated dependencies [fdda891]
- Updated dependencies [c3d6cf3]
- Updated dependencies [27b8969]
- Updated dependencies [4faf763]
- Updated dependencies [5e90653]
- Updated dependencies [a207024]
- Updated dependencies [fd5087b]
- Updated dependencies [ff646b0]
- Updated dependencies [3e1cec3]
- Updated dependencies [7e7c522]
- Updated dependencies [75e7010]
- Updated dependencies [8296b7c]
- Updated dependencies [2a8516c]
- Updated dependencies [1e512c5]
- Updated dependencies [05f40d8]
- Updated dependencies [8c1dfcb]
- Updated dependencies [8296b7c]
- Updated dependencies [bb96735]
- Updated dependencies [3422820]
- Updated dependencies [5c636b4]
- Updated dependencies [bc9425a]
- Updated dependencies [e17e924]
- Updated dependencies [749572f]
- Updated dependencies [7ec34dd]
- Updated dependencies [15ebac5]
- Updated dependencies [24b68c3]
- Updated dependencies [63a5c22]
- Updated dependencies [19b3a05]
- Updated dependencies [1bfadf1]
- Updated dependencies [b860a6a]
- Updated dependencies [4955acc]
- Updated dependencies [eb32ecb]
- Updated dependencies [d960e5f]
- Updated dependencies [556bb39]
- Updated dependencies [96c6120]
- Updated dependencies [bad4860]
- Updated dependencies [aa7ddab]
- Updated dependencies [fef6f8c]
- Updated dependencies [4f30195]
- Updated dependencies [9c6edae]
- Updated dependencies [92555c9]
- Updated dependencies [cf4d623]
- Updated dependencies [ff843bd]
- Updated dependencies [aeebc97]
- Updated dependencies [68c857a]
- Updated dependencies [ef38c19]
- Updated dependencies [5276acf]
- Updated dependencies [6faed66]
- Updated dependencies [dac45cc]
- Updated dependencies [664512c]
- Updated dependencies [b0c4ac0]
- Updated dependencies [6df145f]
- Updated dependencies [276c32d]
- Updated dependencies [9dfba4d]
- Updated dependencies [479b934]
- Updated dependencies [6f306be]
- Updated dependencies [14cb1d3]
- Updated dependencies [15b9c8e]
- Updated dependencies [cdb2e64]
- Updated dependencies [dfd8b9c]
- Updated dependencies [9d3e216]
- Updated dependencies [01c9835]
- Updated dependencies [6c12b7e]
- Updated dependencies [75a9c93]
- Updated dependencies [c2488a8]
- Updated dependencies [3ae5b75]
- Updated dependencies [99aab2b]
- Updated dependencies [43c1aae]
- Updated dependencies [5441211]
- Updated dependencies [267772c]
- Updated dependencies [5b2dc44]
- Updated dependencies [1998006]
- Updated dependencies [4193be5]
- Updated dependencies [27aab87]
- Updated dependencies [39a473a]
- Updated dependencies [cfbcd7e]
- Updated dependencies [b124dce]
- Updated dependencies [4e954e0]
- Updated dependencies [b81fad2]
- Updated dependencies [6a8f881]
- Updated dependencies [d531fa0]
- Updated dependencies [6ce4b47]
- Updated dependencies [69e679e]
- Updated dependencies [b860a6a]
- Updated dependencies [1241145]
- Updated dependencies [c661630]
- Updated dependencies [e6fa97d]
- Updated dependencies [dbe23c6]
- Updated dependencies [c9bb544]
- Updated dependencies [8a95139]
- Updated dependencies [0dba0fb]
- Updated dependencies [0c0f484]
- Updated dependencies [00da482]
- Updated dependencies [558c373]
- Updated dependencies [449258f]
- Updated dependencies [ee53bc9]
- Updated dependencies [774578e]
- Updated dependencies [79d54d5]
- Updated dependencies [e695ce2]
- Updated dependencies [306d68e]
- Updated dependencies [8033542]
- Updated dependencies [c1ec880]
- Updated dependencies [9e695fb]
- Updated dependencies [941f36d]
- Updated dependencies [98454d1]
- Updated dependencies [65d1718]
- Updated dependencies [65d1718]
- Updated dependencies [ae00e2e]
- Updated dependencies [4d92e6c]
- Updated dependencies [b66f79f]
- Updated dependencies [2f5ccda]
- Updated dependencies [6403dff]
- Updated dependencies [9b6167a]
- Updated dependencies [c221ed3]
- Updated dependencies [86249f2]
- Updated dependencies [8a3c733]
- Updated dependencies [fc92fa5]
- Updated dependencies [2b2fdbd]
- Updated dependencies [0790d3a]
- Updated dependencies [723acd5]
- Updated dependencies [9f11e99]
- Updated dependencies [dd4fc98]
- Updated dependencies [0fca788]
- Updated dependencies [67b6eda]
- Updated dependencies [5c4bd90]
- Updated dependencies [4186391]
- Updated dependencies [f20ca08]
- Updated dependencies [6636b26]
- Updated dependencies [290a8ea]
- Updated dependencies [6297f4d]
- Updated dependencies [c559465]
- Updated dependencies [fd8c895]
- Updated dependencies [68ee6e5]
- Updated dependencies [6e2a33c]
- Updated dependencies [d55cdd7]
- Updated dependencies [62958b6]
- Updated dependencies [9e0e9a0]
- Updated dependencies [8890a8a]
- Updated dependencies [7548772]
- Updated dependencies [665a296]
- Updated dependencies [61fe86a]
- Updated dependencies [0fb167f]
- Updated dependencies [efafe9f]
- Updated dependencies [43bc4f3]
- Updated dependencies [ce435a5]
- Updated dependencies [33b2c23]
- Updated dependencies [df901f7]
- Updated dependencies [3d54f13]
- Updated dependencies [60618ea]
- Updated dependencies [6630475]
- Updated dependencies [5b4ba4c]
- Updated dependencies [fcb5470]
- Updated dependencies [0ba0e49]
- Updated dependencies [b3a08cb]
- Updated dependencies [b105abe]
- Updated dependencies [08e5053]
- Updated dependencies [79bb73a]
- Updated dependencies [2ef3cdd]
- Updated dependencies [d612182]
- Updated dependencies [4c276df]
- Updated dependencies [1f0727c]
- Updated dependencies [3fdfe7b]
- Updated dependencies [60458d9]
- Updated dependencies [fdbb6d1]
- Updated dependencies [c69b5c7]
- Updated dependencies [b7ad9a0]
- Updated dependencies [5d9cac5]
- Updated dependencies [9b5c434]
- Updated dependencies [5121f62]
- Updated dependencies [540ddcb]
- Updated dependencies [1d26d97]
- Updated dependencies [a3f0ded]
- Updated dependencies [a4a7071]
- Updated dependencies [62daa73]
- Updated dependencies [14ccb4f]
- Updated dependencies [64a5643]
- Updated dependencies [3808ddb]
- Updated dependencies [9aff31d]
- Updated dependencies [f953682]
- Updated dependencies [524c8da]
- Updated dependencies [c446666]
- Updated dependencies [81a66a5]
- Updated dependencies [750145f]
- Updated dependencies [8c2c781]
- Updated dependencies [dd23f16]
- Updated dependencies [8fd0f42]
- Updated dependencies [a6d7a1c]
- Updated dependencies [45bc6f2]
- Updated dependencies [84ec9ce]
- Updated dependencies [ef16051]
- Updated dependencies [78ab109]
- Updated dependencies [3b1dfa9]
  - @object-ui/i18n@19.2.0
  - @objectstack/spec@19.2.0
  - @object-ui/types@19.2.0
  - @object-ui/react@19.2.0
  - @object-ui/components@19.2.0
  - @object-ui/core@19.2.0
  - @object-ui/fields@19.2.0
  - @object-ui/permissions@19.2.0

## 19.1.0

### Minor Changes

- 7fa69ef: feat(spec,ui): a dashboard widget can say what its empty list means
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  Skills-docs: follow-up #44628
  
  A dashboard widget takes `emptyState`, the shape a list view has: `{ title, message, icon, link }`. A list where empty is the good answer, such as goods to be counted again, can now say so in place of the platform's default text.
  
  - It shows on a table, a pivot or a chart whose query returned no rows. A failed query still shows its error.
  - Every part is optional. A title alone draws no second line; a message alone keeps the default title.
  - The title, the message and the link's label are translated under `dashboards.<name>.widgets.<id>.emptyState`, or as an inline locale map. `os i18n extract` writes the keys and `os i18n check` counts them.
  - It is refused where the widget draws one number and so is never empty: on `metric`, `kpi`, `gauge`, `solid-gauge` and `bullet`, and on a widget with no `dimensions`. Two or more `values` with no `dimensions` on a `table`, a `pivot` or a bar, line, area or combo chart take it. `checkDashboardWidgetEmptyState` is exported for a schema that is built from the widget's fields.
  - Studio's dashboard form has the field on each widget.
  
  Nothing to change on upgrade.
- e8dfa72: feat(ui)!: a tile or chart on a hand-picked range compares with the days before it, and every comparison names the period it compares with
  
  Clause-②: yes (widening)
  Metadata-protocol: semantic
  Skills-docs: follow-up owed — skills/objectstack-ui/rules/dashboards.md (the `previousPeriod` row of its comparison table)
  
  <!-- adr-0087: not-required (no-migration-prescription) the return type of one Console helper changed; no spec key, metadata or stored row is touched, and the compiler reports the break at the caller -->
  
  The `object-metric` tile and the `object-chart` page block, which count their own object's records, now read the same rule as a chart over a dataset: a window of whole calendar months steps back by that many months, any other window by its number of days.
  
  - **A hand-picked range is compared.** 3 to 20 March used to be compared with itself and read "0%". It is now compared with 13 February to 2 March. Windows written with date words keep their answers for a day, a week, a month, a quarter, a year and the rolling ranges.
  - **No window, no comparison.** A filter that dates nothing, leaves one end open or states two hand-picked windows on different fields draws its number alone. A filter with no date, or with two hand-picked windows, used to be compared with itself.
  - **One set of words.** A tile, a chart legend, a table column and a report now read "vs previous month", "vs previous quarter", "vs previous year" or "vs previous period" over the same window, in every language of the console. A dataset chart over a month read "vs previous period", and an `object-chart` read "Previous month" in English in every language. "Previous" replaces "last" and "this": the window compared need not be the current one.
  - **A value the earlier window does not have stays empty.** An average with no records before it is a gap in the chart and gives a tile no change figure. It was read as 0.
  
  **BREAKING** for code that calls `shiftFilterByCompareTo` of `@object-ui/core`: it returns `T | undefined`, where it returned `T`. `undefined` means that a `previousPeriod` has no window to step back. TypeScript code that uses the result as a filter no longer compiles; plain JavaScript that passes it on queries every record. Fix: check for `undefined` and draw no comparison.
  
  `previousYear` keeps its answers. `@object-ui/core` adds `COMPARE_PERIOD_LABELS`, `ComparePeriodLabelKey`, `comparePeriodLabelKey` and `shiftRepeatedPeriod`. The translation keys `dashboard.trend.vsPreviousMonth`, `vsPreviousQuarter` and `vsPreviousYear` are new; `vsThisMonth` and `vsThisQuarter`, which nothing reads any more, are gone.
- e50ebd3: fix(ui,service-analytics): a comparison with the previous year works on a hand-picked range, and 29 February stays in February
  
  Clause-②: no
  Metadata-protocol: semantic
  Skills-docs: updated here — content/docs/references/ui/component.mdx (generated)
  
  <!-- adr-0087: not-required (no-migration-prescription) no spec key, stored value or metadata shape changes; two description texts are corrected and a wrong comparison figure is -->
  
  `compareTo: { kind: 'previousYear' }` on an `object-metric` tile or an `object-chart` moved only date words such as `{month_start}`. A range of plain dates stood still and was compared with itself, so the tile read "0% vs previous year" whatever the figures.
  
  - **A hand-picked range is compared with the same dates one year earlier.** 3 to 20 December 2026 is compared with 3 to 20 December 2025. A window closed by one date and one date word moves at both ends. Beside a hand-picked range, a date word that closes no window is a plain condition and stays, as it does under `previousPeriod`.
  - **Nothing to move, no comparison.** A filter with no date, a filter with one open end written as a plain date, and a filter with hand-picked ranges on two fields draw their number alone.
  - **29 February.** A window that ends on 29 February is compared with one that ends on 28 February, on a tile, an object chart and a dataset query. A dataset query used to end on 1 March, one day too many. In a chart by day, 1 March 2025 is compared with 1 March 2024. 29 February 2024 has no day in 2025 and gives no point; it used to be a second row for 1 March, and the chart could draw it as that day's figure.
  
  Date words keep their answers. `shiftFilterByCompareTo` of `@object-ui/core` can now answer `undefined` for `previousYear` too; its return type already allowed that.
- 905e47a: feat(spec,service-analytics,ui): a dataset measure can be the balance at the start or the end of the period
  
  A stock report needs three numbers: the quantity at the start of the period, the
  movement in it and the quantity at its end. A `sum` or `count` measure now takes
  `balance: { at: 'start' | 'end', dimension? }`:
  
  ```ts
  { name: 'opening_qty', aggregate: 'sum', field: 'quantity', balance: { at: 'start' } },
  { name: 'moved_qty', aggregate: 'sum', field: 'quantity' },
  { name: 'closing_qty', aggregate: 'sum', field: 'quantity', balance: { at: 'end' } },
  ```
  
  `start` reads every record before the first day of the period, `end` every record
  through its last day, so the opening plus the movement is always the closing. The
  period is the reader's: the report's `dateRange`, or the date conditions of the
  dashboard and the widget. Totals, `compareTo`, a measure `filter` and `derived`
  measures work as for any other measure.
  
  A click on such a number opens the records it read. The dataset answer states
  them in a new key, `balanceDrillRanges`, which a host lists by in place of the
  row's `drillRanges` on that date.
  
  `POST /analytics/query` does not compute a balance and refuses one with
  `400 INVALID_FIELD`. A dataset without `balance` answers as before.
  
  `list_datasets` says which measures are a balance, and at which end. `os verify
  --dashboard-windows` leaves a balance out and says so, because it reads records
  outside the window on purpose. Publishing does not warn about a tile of opening
  balances that reads 0, since no period is chosen at that moment.
  
  Clause-②: yes (widening)
  Metadata-protocol: added
- 90fb554: feat(ui): a dashboard table or pivot tile keeps the height its `layout.h` names, and its rows scroll inside
  
  Clause-②: no
  Metadata-protocol: semantic
  
  **Dashboards you already have change their look.** This covers every `table` and `pivot` widget bound to a dataset.
  
  - **Before:** `layout.h` was a minimum. A table of 200 rows made its tile, and the page, more than 5,000 px tall, and everything below it was out of reach.
  - **Now:** `layout.h` is the tile's real height. The rows scroll inside, by mouse, touch or keyboard, and the header row and the total row stay in view. A tile with no `layout` takes the height it is placed with, four rows. On a dashboard drawn without a fixed column grid, a tile with no `layout` still grows with its rows.
  - **On a phone** `layout.h` is the most the tile takes, up to 70% of the screen. A short table stays short.
  - **The table runs to the edges of its card.** The body padding around it is gone, so a half-width tile at 1440 px gives the table about 50 px more, and a last column that was cut off by less than that now fits.
  - **On paper** every row prints. The last rows of a long table used to print underneath the next card; they no longer do.
  
  Charts, numbers and tables that are not bound to a dataset are unchanged: for them `layout.h` is still a minimum. No key is added, removed or refused.
  
  To show more rows at once, give the widget a larger `layout.h`: a row of the grid is 5rem (80 px), plus the dashboard's `gap`.

### Patch Changes

- 83b3d03: perf(ui): the console's packages read zod-free spec helpers from `@objectstack/spec/browser-safe`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **New on `@objectstack/spec/browser-safe`** (re-exports only, each already declared in a zod-free module and the same object its home subpath serves): `isCustomizationPackage`; the field value-type families `BOOLEAN_VALUE_TYPES`, `SINGLE_OPTION_TYPES`, `CALENDAR_DATE_TYPES`, `CLOCK_TIME_TYPES`, `COMPUTED_VALUE_TYPES`, `FILE_REFERENCE_TYPES`, `INSTANT_TYPES`, `STRING_VALUE_TYPES`; `isExtensionFieldName`, `BASE_FIELD_DISPLAY_WHITELIST`, `resolveFieldHistory`; `BUILTIN_MEMBERSHIP_ROLE_OPTIONS`; `PAGE_TEMPLATE_OPEN_GRID`, `EXPRESSION_BINDABLE_TEXT_KEYS`, `formExplicitlyWithdraws`; `recordChangeTriggerHookEvents`; `getMetadataCreateSeed`; `isPublicFormServedField`; and the list-view grouping helpers `compileListViewGroupRowsQuery`, `COLUMN_SUMMARY_AGGREGATION`, `LIST_VIEW_GROUP_COUNT_ALIAS`, `columnSummaryAlias`, `columnSummaryNodeFunctions`, with the `QueryInput` type the last of them returns a query of. The entry's built graph still links no `zod`.
  - **ui imports switched.** 160 ui source files whose every spec value import is served by `./browser-safe` now take those values from it (type imports stay on their home subpaths as `import type`). Same objects, so no behaviour changes; a file no longer reaches a protocol subpath's schema graph through a plain helper.
  - No schema, parse, accepted value, default or refusal text changes.
- 7ce8156: fix(dashboard): a context token as a text global filter's default shows the session value the query uses
  
  Clause-②: no
  Metadata-protocol: none
  
  A dashboard global filter that is not of type `date` and whose default is a context token (`{current_user_id}`, `{current_org_id}`) now opens with the signed-in user's or the active organization's id in the filter bar, the same value the widgets' query filters on.
  
  Before, the filter bar showed the placeholder text `{current_user_id}` while every widget's query already resolved it to the signed-in user, so the value on screen and the value in the query differed. While the session is still loading (the organization list has not answered), a dashboard whose default needs a value that is not known yet waits: it draws its header, its filter row and each widget's card with loading placeholders inside, and opens with the resolved value once the session answers; it never shows the placeholder text and never queries without the filter. A default the session does not have (no active organization) stays as declared, and the query matches nothing, as before. A `type: 'date'` filter, a literal value, a date macro and a placeholder inside a longer string are unchanged.
  
  `resolveDashboardFilterDefs` in `@object-ui/core` takes an optional second argument, the filter-token scope (`useFilterScope()` in `@object-ui/react`); without it the defs are resolved as before. A def whose default waits on the session carries `awaitingSession: true`. No metadata changed. Nothing to migrate.
- 6e19f1c: fix(plugin-dashboard): a month bucket's drill dialog is headed with the label its chart tick shows
  
  Clause-②: no
  Metadata-protocol: none
  
  Clicking a month bucket on a dashboard chart opened the drill dialog headed with the bucket's raw key (`2026-11`) while the chart's axis showed `Nov 2026` for the same bucket. The heading now reads the axis label, in the same display locale. The dialog still lists the same records under the same filter chips, and a category that is not a month key (a status label such as `In Review`, a day, a quarter) keeps the heading it had. No metadata changed. Nothing to migrate.
- fe438f7: fix(console): a dashboard filter whose options come from data can be searched past the first 1,000 values
  
  Clause-②: no
  Metadata-protocol: none
  
  A dashboard filter with `optionsFrom` reads at most 1,000 distinct values. An object with more offered the first 1,000 and said nothing about the rest, so those values could not be picked.
  
  - **A list that fills its 1,000 options now opens with a search box that asks the server.** The search stays within the filter's own `optionsFrom.filter`. It matches the text the list shows: a text field anywhere in the text, a lookup or a user by the related record's name, a select by its options' labels, a number exactly, a date by year, month or day.
  - **A list whose text the server cannot search says that it is cut.** That is a `labelField` that is a formula, a time, a structured value or a field with several values. Its search box covers the options it loaded.
  - A value picked from the search, or one that comes from a default, keeps its label when it is outside the first 1,000.
  - A list that fits in one read is unchanged: the same control and the same single request.
- 88d7dbc: fix(ui): a fourth chart series has its own colour, legends and pivots follow the option order, and a Text block keeps its line breaks
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Charts.** A chart that names no colours gives each series, up to ten, a colour of its own. Before, the fourth series was drawn in the first one's colour.
  - **Legends** list their entries in the order the chart draws them, not by name. On a dashboard's donut or column chart over a select field, that is the order the field declares its options in: Low, Medium, High, Urgent.
  - **Pivot tables** draw their rows and their columns in the declared option order too, then the values the field does not declare, then the empty one. A widget with an `options.sortBy` keeps that order.
  - **The Text block** (`element:text`) draws a line break where its content has one. In Studio, the hint in its empty Content field shows the formatting the block draws: bold, italic and links.
  
  Nothing to migrate.
- b3682da: fix(approvals,ui): five surfaces that showed an internal name or English to an end user now speak the reader's language
  
  Clause-②: no
  Metadata-protocol: none
  
  - The approval timeline's system notes no longer name `excludeSubmitter`, `fallbackApprovers` or `onEmptyApprovers`. They say what the step does ("this step does not let the submitter approve their own request"), in all eleven languages. The notes of requests already open read the new words too.
  - An empty dashboard widget or chart names its dataset or object by its label (`Source: Time utilization`), never by its name. With no label to show, the source line is left out.
  - The avatar field's button and size hint are translated.
  - The AI chat's record chip shows a placeholder while the record is read, then the record's name. A record that cannot be read is named by its object's label. The internal `object · id` pair is no longer the chip's text.
  - A live state-machine block whose rule has no `label` is titled "Lifecycle of" its object, instead of the rule's name.
- fc39db7: fix(plugin-dashboard): a dashboard drill lists its date range once
  
  Clause-②: no
  Metadata-protocol: none
  
  Opening the records behind a widget that compares with an earlier period listed one date range twice in the filter bar: "≤ Dec 31, 2026" beside "before Jan 1, 2027", and on a date-time column the same range again 8 hours apart in an organization at UTC+8. The drill now keeps the range the number was counted by and drops the widget filter's restatement of it. That range is shown once, a date-time bound in the display time zone, and "Open in list" receives it once too. The listed records do not change. A range on another field, and a different range on the same field, both stay.
- 1395075: fix(ui): the metric drill and the list's filter tags read a bare day as the organization's day
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Metric drill.** Opening the records behind a number that compares with an earlier period listed its date range twice in the filter bar when the range is on a date-time field and the organization is not on UTC. The two forms of the range are now compared in the organization's time zone, so it is listed once. The records do not change.
  - **Filter tags.** A bare day on a date-time field was shown as its midnight, so a range that ends with the whole of December 24 read "≤ Dec 24, 2026, 12:00 AM". The tag now shows the day, "≤ Dec 24, 2026". Under equals, not equals, in and not in, the server compares a bare day with midnight UTC, and the tag now shows that moment in the display time zone.
- bf2df78: fix(console): a dashboard filter written without a type takes its type from the field it is bound to
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A dashboard `globalFilters` entry may omit `type`. The dashboard then drew a text box whatever the bound field was and searched the field for the text typed, so on a date field every widget failed to load (`INVALID_FILTER` 400), and on a number or yes/no field every widget read zero or failed to load.
  
  - **The control and the query now follow the bound field's declared type.** A numeric field (`number`, `currency`, `percent`, `rating`, `slider`, `progress`, `summary`) gets a number input compared for equality, a `date` or `datetime` field the date-range control, a `boolean` or `toggle` field a select of Yes and No (or the filter's own `options`, when they name exactly `true` and `false`). Every other field keeps the text box, as before.
  - While the field's definition is being read, a placeholder stands for the control, and a widget the filter's default applies to waits rather than send the wrong query. A definition that cannot be read keeps the text filter, and the browser console names the filter when it holds a value.
  - When widgets bind one filter to fields of different classes (`filterBindings`), the control stays a text box and each widget reads the text typed for its own field.
  - A `defaultValue` is read for the field: `'5'` on a number, a preset name such as `'last_7_days'` or a day on a date, `true` on a yes/no field. A default the field cannot be compared with is not applied, and the browser console says so.
  
  A filter that declares its `type` is unchanged, and nothing that published before is refused.
- c1b94e0: fix(service-analytics): charts, reports and dashboard filters grouped by a lookup show the related record's name when that name is a formula.
  
  Clause-②: no
  Metadata-protocol: none
  
  A dataset grouped by a lookup to an object titled by a formula (a contact's full name, for example) labelled each group with the stored record id. The analytics service now reads the title from the related records, once for all the groups, as the person asking. A title that person may not read on the record is still not shown: the group keeps the id. A record whose title is blank keeps its id too.
  
  `pickDisplayField` answers the record's title field by the same rule as every other screen (`resolveDisplayField` in `@objectstack/spec/data`), and never the platform's own `queue` column. Its answer can now be a `formula` field, which an aggregate cannot group by.
  
  A dashboard filter over such a lookup lists the names as well. When it holds more options than one read brings back, the search box covers the options that were loaded and says that there may be more, because the server cannot search a formula.
- c813b5f: Clause-②: yes (widening)
  Metadata-protocol: none
  
  A choice field's value is now picked from its options, by label, and stored as the option's value in four designers that took it as free text: an app menu entry's URL filter, the values a flow writes when it creates or updates a record, a dataset's scope and measure filters, and a dashboard's global filter that declares no type (or a `select` that declares no options). A label typed there matched no record. A stored value that is not one of the options is still shown and saved as it is.
- 46f0cad: Clause-②: no
  Metadata-protocol: none
  
  A dashboard's global filter declared as `select` with neither `options` nor `optionsFrom` offered only "All" in two cases. Bound to a yes/no field it now offers Yes and No. Bound to a field of a related object by a dotted path (`account.region`) it now offers the options that field declares.
- 60f46a9: fix(ui): a table that sorts the rows it holds sorts a select or radio column in the order of its options
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The server sorts a `select` or `radio` field in the order its options are declared. The console still sorted by the stored code wherever it orders rows it already holds, so one priority column could read Low, Medium, High, Urgent on a list and High, Low, Medium, Urgent on a dashboard table.
  
  These now follow the declared order too, reversed when descending, with a value the options no longer list and then an empty one last in both directions:
  
  - a table over rows it holds: a grid with inline rows or with groups it builds itself, and the dashboard's `object-data-table`;
  - a related list that is not read page by page;
  - the sections of a gallery grouped by such a field.
  
  A `data-table` column that lists `options` sorts in the order of that list. Other columns sort as before.
  
  New public surface, all additive: `@object-ui/core` exports `compareByOptionOrder`, `optionRanksOf`, `singleChoiceOptions` and the type `OptionRanks`.
- a4dd9a2: feat(ui): a list column that names a field of the related record is requested through its lookup, so it no longer fails the list
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `<lookup>.<field>` (`customer.industry`) names one field of the record a lookup points at. `os validate` refuses it on a list column, and this change leaves that verdict alone. What changes is what the console asks the server for when a column has the form.
  
  Before, the dotted name went into the request as written, the data API refused it, and the whole list showed an error. Now every surface that builds a request from a column list (list view, grid and its groups, kanban and gallery cards, related lists, dashboard tables) asks for the lookup, selected and expanded, and never sends the dotted name. Such a column is not offered as a sort, asks the server for no footer calculation, and is dropped with its lookup when the reader may not read the lookup. An export asks for the related column itself.
  
  A dotted column that starts at a field which cannot be followed (a list of records, a person, a structured value) or that crosses two relationships is left out of the request instead of failing it. A list without a dotted column sends the same request as before.
  
  `@object-ui/core` exports the reader the surfaces share: `parseRelatedColumn`, `columnRequestField`, `columnRequestFields` and the type `RelatedColumn`. `buildExpandFields` reads through it too. Nothing to migrate.
- 5204657: feat(ui): a list asks for the related fields it shows, not for whole related records
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A list with a customer column brought the whole customer record for every row. The table now asks each related record for its id, its name, a person's picture, the currency code an amount takes from its parent, and the related columns the list shows. Names, pictures, currency signs and group headers stay as they are.
  
  - **One read per object**: the fields are worked out per related object, not per column. An owner, a creator and an editor ask for the same fields, so the server still reads the user object once.
  - **Whole records, as before**, until the related object's definition has loaded, when that definition does not say how a record is named, and when the server refuses one of the fields by name. The board, calendar, map, gallery, timeline, Gantt and tree views ask for whole records too; leaving the table for one that draws the same rows reads them once more.
  
  New public surface, all additive: `QueryParams` takes `$expandFields` (`{ account: { object: 'account', fields: ['id', 'name'] } }`) beside `$expand`, and `DataSource` an optional `peekObjectSchema(objectName)`, the definition when it is in hand. A data source that knows neither is asked, and answers, as before. `ObjectStackAdapter` sends such a read to `POST /data/:object/query`. `@object-ui/types` exports `ExpandedRecordFields`; `@object-ui/core` exports `relatedReadFields`, `carriesRelatedFields` and `definitionsInHand`, and the type `RelatedReadFieldsInput`.
- aaebe54: fix(ui): dialogs, selects, tabs, menus, the phone back arrow and `US$` read right to left in Arabic
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  In the Arabic console:
  
  - The close button of a dialog and a side sheet sits at the end of the title's line. It covered the title's first word.
  - Select fields, tabs with everything inside them, menus, sub-menus, radio groups and sliders read right to left, and the arrow keys move the way the page reads. A language change reaches them without a reload.
  - The back arrow in the phone headers of a list, a record and the comments page points right.
  - A money value and a money field show `US$`, not `$US`, and so for every symbol that starts with Latin letters (`CA$`, `CN¥`). The text on screen holds one invisible left-to-right mark after the symbol; stored values, exports and the cell copy do not.
  
  A left-to-right console looks the same as before.
  
  `@object-ui/components` exports `TextDirectionProvider`. An app that mounts its own `I18nProvider` puts it once, right inside that provider; without it the Radix controls stay left to right, as before.
  
  `@object-ui/core` and `@object-ui/i18n` export `keepCurrencySymbolOrder(text)`, for code that formats money with `Intl` itself. `formatDisplayNumber` and `formatCurrency` already apply it, and it changes right-to-left money text only.
- 58d30b0: fix(plugin-dashboard): a dashboard filter on a related record's multi-value field no longer fails every chart
  
  Clause-②: no
  Metadata-protocol: none
  
  A dashboard filter bound to a field of a related record that holds several values (`project.labels`, a multi-select, or a `multiple` user or lookup field) made every widget it reaches show an error as soon as an option was picked. It happened to a `select` with its own `options` or `optionsFrom`, and to a `lookup`. Each now sends the member test the server takes (`$contains`), as a `select` without options and a filter on the widget's own multi-value field already did.
  
  The dashboard reads the related object's definition to know this, one cached read per related object, and only when it has such a filter. A related single-value field is still compared with `=`. If the definition cannot be read, the filter is sent as before and the console names the filter's field and the reason. No metadata changed. Nothing to migrate.
- e394e45: fix(ui): six page blocks drop a disabled package's withheld field instead of erroring
  
  Clause-②: no
  Metadata-protocol: none
  
  When an admin switches OFF a package that adds a field to an object, the server withholds that field: any read that names it answers `400 INVALID_FIELD`. The data views (grid, kanban, calendar, gantt, map, timeline, list) already prune the withheld field from their read and show the "left out" notice. Six page blocks did not — they named the field on the wire and drew a raw error box:
  
  - **`object-metric`** (`ObjectMetricWidget`) and **`element:number`** — the aggregate's filter is pruned of withheld fields before the read; the notice names what was left out. When the aggregate's own field is the withheld one, the block shows the notice sentence in place of the number.
  - **`object-tree`** (`ObjectTree`) — the query filter, column filters and cell filters drop withheld fields; the notice is drawn above the tree. When the parent (hierarchy) field is withheld, the tree shows the notice in its place.
  - **`record:related_list`** (`RecordRelatedListRenderer`) and **`record:line_items`** (`LineItemsPanel`) — the panel's own filter and its columns drop withheld fields; the notice names them. When the master-detail relationship field the panel is built around is withheld, the panel shows the notice in its place rather than reading.
  - **`record:reference_rail`** — a rail entry whose relationship field is withheld shows the notice on its card and issues no read for it; the other entries load as before.
  
  Dropping a withheld field from a filter does widen the result set — the clause that named it no longer narrows the read — so a block can show MORE records than before; the notice is what makes that widening visible, telling the reader a filter was dropped rather than letting rows appear unexplained. A withheld field is never silently ignored. The notice reuses `WithheldFieldsNotice`, and the field comes back when the package is enabled.
- 74e9da4: fix(ui): a report or dashboard cross-tab keeps two customers of the same name apart
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  When two records have the same name, for example two customers called Acme, a cross-tab in a report or on a dashboard drew one row or column for both and left out one of the two numbers, so the table no longer added up to its own total. A report with two or more grouping levels put both under one heading with one subtotal.
  
  Each record now has its own row, column, heading and subtotal, and the drawn numbers add up to the total. A click on a number opens the records of that customer only. The two still read alike on the page, as they already do in a plain report table. The export writes the same rows and columns.
  
  For developers: `queryDataset` of the data adapter now also returns `drillRawTotals`, the stored values behind each total, when the server sends it. `@object-ui/core` exports `datasetBucketRows`, which gives the rows a grouped layout must build its keys from.
- 96e9a0e: fix(ui): in Arabic, more icons, counts and notes keep their gap on the side of the text beside them
  
  Clause-②: no
  Metadata-protocol: none
  
  In the Arabic console, in 153 more source files:
  
  - The gap between an icon and its label lies between the two. It lay on the icon's other side.
  - A count, a time or a button that belongs at the end of its row stands there, and so does the person's own message in the chat.
  - The line and the indent of a nested list in these files are on the side the page is read from.
  - A switch that is on keeps its thumb inside the track, now on the left. The thumb left the track to the right. Studio's two on/off switches for flows draw their own thumb and are not changed.
  
  Some screens still have the old gaps; a later change turns those. A left-to-right console looks as before.
- 29396c0: fix(ui): in Arabic, table heads stand over their columns and frozen columns hold the side the table is read from
  
  Clause-②: no
  Metadata-protocol: none
  
  In the Arabic console:
  
  - The head of a table column stands over the column's text, the head of an amount column over its figures. They stood at the opposite end. This holds for lists, pivot tables, time sheets, trees and most tables of Setup and Studio. Dashboard tables, dataset reports, the related lists of a record, the compact list and the other tables of Setup and Studio follow in a later change.
  - The check boxes, the first column and the row's actions stay in view when a wide table scrolls sideways, and the shadow that says "more columns this way" lies on the left, where they are. It lay over the check boxes.
  - Dragging the edge of a column outward makes it wider. It made it narrower.
  - A tab strip that does not fit fades at the end where more tabs wait.
  - The week view's hours stay in view, and the bar of an event over several days runs on into the next day and is resized from its last day's end.
  
  A left-to-right console looks the same as before.
- eb9a15b: fix(ui): a chart keeps two customers of the same name apart
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  When two records have the same name, for example two customers called Acme, a chart split by customer drew one series for both and left one of the two numbers out, on a dashboard and in a report. In a pie, bar or funnel by customer both were drawn, but a click on the second one opened the records of the first.
  
  Each record now has its own series, legend entry, bar or slice, and a click opens the records of that customer only. The two still read alike.
  
  For developers: `buildChartSeries` and `findChartSeriesRow` take an optional `bucketRows`: the rows to key groups by, from `datasetBucketRows`. The dashboard chart, the report chart and the dataset-bound `object-chart` pass it. The label is still what the chart draws. An answer without the stored values draws what it drew before, and the console now says when a second value for one mark is left out.
- 7c35bb7: In a right-to-left language such as Arabic, the left and right keys and the edges you drag work the way the page reads: the tiles of "All apps", a dashboard's cards, the rows of a Gantt chart, a form's fields in Studio, a carousel, the width of the chat panel, of Studio's right-hand panel and of a table's columns, and a swipe over the calendar. The switches of Studio's flows keep their thumb inside the track, the fade of a tab row is on the side with more tabs, and code, commands and error details keep their left-to-right order. A date range in a list's filter line is now written with a dash instead of an arrow, in every language. In Studio, the Align list of a text block has a first entry, Default, that takes a chosen side away. Everything else in left-to-right languages looks and works as before.
  
  Clause-②: no
  Metadata-protocol: none
- 30643f2: In a right-to-left language such as Arabic, more of the console keeps its spacing on the side it is read from: icons stand clear of their labels, counts and buttons move to the end of their row, a search box keeps its room under the magnifier, and the dots of an approval's history sit on their line. Pages in left-to-right languages look the same as before.
  
  Clause-②: no
  Metadata-protocol: none
- 7fa69ef: fix(ui): an empty dashboard widget no longer reads as if its data were missing
  
  Clause-②: no
  Metadata-protocol: none
  
  A widget, a pivot or a chart with no rows said "No data yet" and "This widget loaded successfully and its query returned no records yet." On a list of exceptions, where empty is the good answer, that read as a fault. It now says "Nothing to show" and "There is nothing here at the moment.", in all eleven languages.
- 9655cdc: fix(ui): a quantity shows its unit in the record picker, approvals, dashboards and timesheets
  
  Clause-②: no
  Metadata-protocol: none
  
  - **A quantity shows its unit in four more places.** A quantity with `unitMode: 'record'` drew a bare number in these places. It now draws the number with the unit's name (`18.50 kilogram`), as a list does:
    - the record picker: its table and the options under a lookup field, also when the unit's own column is not shown;
    - an approval request: the submitted values and both sides of a changed value. The old value shows a unit only when the request shows that the record's unit did not change after the save; otherwise the old number stands alone;
    - a dashboard's record table and the drawer a row opens;
    - a timesheet's row headings.
  - **The unit's name instead of its code.** In the same places, a field that a quantity points at with `unitField` prints the unit's name (`kilogram`) instead of the code (`KGM`). An option under a lookup field leaves the unit field out when the quantity beside it already names the unit.
  - **A fixed unit on dashboards.** A quantity with `unitMode: 'fixed'` now shows its unit in a dashboard's record table and in the drawer. A quantity of either mode also follows the field's `scale` and `useGrouping` there.
  - **The unit picker in a timesheet.** "Add row" opens the unit picker for a field that a quantity points at with `unitField`; it was a plain text box.
  - **What stays the same.** A reader who may not read the unit field sees the number alone. Currency, percent and plain numbers are unchanged. A record opened by a share link still shows the number without its unit.
- f13a7c2: fix(console): the map, the board and the dashboard widgets speak the reader's language
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Texts these views wrote in English for everyone now come from the language packs, in every language the console ships. English reads as before, and a component used without a language provider keeps its English.
  
  - **Map.** The search box, the location button and its messages, the record details of a phone, the edit and delete links, the count on a cluster, the loading line, and the names MapLibre gives its own zoom, compass and close buttons. The loading line now ends in `…` instead of three dots. A refused location request shows the pack's sentence instead of the browser's English one.
  - **Board.** The "Full" badge of a lane over its limit, the board's name for a screen reader, and a failed load.
  - **Dashboard.** The loading line of a metric, a failed read that gave no message, the pivot table's refusal of an aggregation it does not compute, what a screen reader hears on its cells, and the default title of a drill drawer.
  - **Timeline and tree.** The timeline's loading, failure and pull-to-refresh lines and its drawer title; the name of a tree row's expand button.
  - **App shell.** The notices of a menu item whose action could not run, the screen for a component nothing registered, and the details a page builder reads on a block of an unknown type.
  - **Studio.** The Related tab, in Chinese. Studio itself speaks English and Chinese, so other languages read English there, as in the rest of Studio.
  
  Nothing to migrate.
- 0bbceef: The record picker and the drawer behind a dashboard row name a field as a list does: by its translation, else by the label the field declares, else by its name. Before, both made an English heading out of the machine name, so a picker over fields labelled in Chinese was headed "Name", "Weight", "Weight Unit".
  
  In the picker this covers the columns of the table and the names of its filters. A label the author wrote on the column itself still comes first. A picker whose columns the console chooses now shows the translation where there is one; it used to stop at the declared label.
  
  Clause-②: no
  Metadata-protocol: none
- 63a5c35: fix(ui): a click on a chart over an object lists the records the bar counts (#45268, #45269, #45270)
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **The group without a value lists the records without a value.** A click on it, on an `object-chart` or an `object-pivot`, listed every record: its condition was a bare `null`, which a list request drops. It is now `{ $null: true }`, with `drillDown.filter` left out, with one that reads `${event.category}` (or a pivot's `${event.rowKey}` / `${event.colKey}`), and beside the chart's own filter.
  - **A day, week, month, quarter or year lists the records of that range.** The clicked bar's key (`2026-11`) was compared with the date and the server refused it. The list is now asked for the range the bar was counted over: days on a `date` field, the bucket's UTC instants on a `datetime` field. A group with an `alias` filters by the field it groups, not by the alias.
  - **The drawer's heading says the clicked group.** With several measures it adds the clicked one by its label; a measure without a label of its own is left out, so a column name such as `count` is not read out. A month reads as on the axis (`Nov 2026`). An authored `drillDown.title` reads the same values as before.
  - **The group without a value has a name on the chart, `(None)`.** On a chart grouped by a date the axis left that group out but still drew its bar, so every bar stood under the next group's date.
  - A click beside every bar opens nothing. It listed every record.
  
  New exports: `bucketKeyToCalendarRange` and the type `BucketGranularity` on `@objectstack/spec/browser-safe`, and with `BUCKET_GRANULARITIES`, `isBucketGranularity` and `bucketDateKey` on `@objectstack/spec/data`. They moved there from `@objectstack/core`, which still exports all five. `DrillDefaults` in `@object-ui/core` takes an optional `categoryCondition`, the list condition a clicked category stands for.
  
  <!-- adr-0087: not-required (no-migration-prescription) no authorable key changes; every stored chart and pivot keeps its meaning -->
- 9a9b120: fix(plugin-charts,plugin-dashboard,service-analytics): a click on a bar of the comparison period lists that period's records, and a chart group with an alias reads the same on the axis
  
  Clause-②: yes (widening): a dataset answer gains the optional member `compareDrillRanges`
  Metadata-protocol: added
  
  - On a chart that compares with the period before or the year before, a click on a bar of that earlier period lists the records the bar counts, and the heading names the period. A chart over an object listed the current period's records. A dataset chart on a dashboard opened nothing.
  - `POST /analytics/dataset/query` answers `compareDrillRanges` for a selection with `compareTo`: per row, the date ranges its `<measure>__compare` numbers counted, shaped as `drillRanges`. A caller that does not read it sees no other change.
  - A chart over an object with two empty groups (no value, and an empty text) matches each with its own group of the earlier period.
  - A chart group with an `alias` shows the month name or the option's label on the axis, as the same group does without one. It showed the stored value.
- c8815bc: feat(ui): the Console shows a filter that compares two fields by both labels
  
  Clause-②: yes (widening) — widened face: one new key, `filterBuilder.compareWithValue`, in `@object-ui/i18n` (its TranslationKeys and all eleven locale packs)
  Metadata-protocol: none
  
  A view's filter can compare a field with another field of the record, `value: { $field: 'on_order' }`. The Console's condition row and filter panels drew such a value as `[object Object]`, or left the condition unnamed. They now read it.
  
  - **The condition row, on a computer and on a phone.** A chip names both fields by their labels, "Left to deliver: Greater than On order", for the view's own condition and for the reader's. The operator is always named, so on a choice field the second label does not read as a choice. Pointing at a condition's chip now shows its full text, which a narrow chip cuts.
  - **The filter builder and the quick filter panel.** The second field is shown by its label. The operator list holds only the operators that compare two fields; an edit of the other conditions keeps the comparison. "Compare with a value" takes the second field out and leaves the row an empty value, and the condition can be removed. When the first field is changed, the second one stays if the two still compare, else the row starts empty.
  - **The list behind a dashboard or report number.** A widget filter that compares two fields is a chip the reader can change or remove, like the widget's other conditions. It was an unnamed one.
  - **`@object-ui/i18n`.** A new key `filterBuilder.compareWithValue` in every locale pack.
  
  No control picks a second field: such a rule is written in the view's source.
- 0089770: fix(ui): a percentage that ends on a half is rounded up, never shown a tenth too low
  
  Clause-②: no
  Metadata-protocol: none
  
  A share of 23 out of 80 is 28.75 %, and at one decimal it read `28.7%`. It now reads `28.8%`, half away from zero, as every other number is rounded. The fraction was multiplied by 100 in binary, which gives 28.749999999999996, and rounded after that. The scaling now moves the decimal point of the number as it is written, so it is exact.
  
  - **`@object-ui/core`**: `percentDisplayValue` and `formatMeasure`: report and dashboard tables, totals and figures, the report's export, and the value axis of a chart over a percentage.
  - **`@object-ui/fields`**: the percent cell and the percent field. The field's box shows a stored 0.07 as `7`; it showed `7.000000000000001`.
  - **`@object-ui/plugin-grid`**: the footer's "percent filled" and "percent empty", and the text a copied percent cell puts on the clipboard.
  - **`@objectstack/spec`**: `deriveColumnSummary` answers `percent_empty` as the empty count divided by the count. `1 − percent_filled` left a rest: 77 of 80 filled gave 0.03749999999999998. Its meaning is the same.
  - **`@object-ui/plugin-dashboard`**: the change against the period before. A fall that ends on a half is rounded by its size, as a rise is: down 57.5 % reads 58 %. A change too small to show as a whole percent keeps its direction: up 0.4 % showed as down 0 %.
  - **`@object-ui/plugin-form`**: the fill rate of a form's analytics.
  
  A value that is really below the half, such as 28.7499 %, still reads `28.7%`.
- 6a5061d: The list behind a dashboard number holds exactly the records the number counts when the filter says "has no value" as `null`.
  
  Clause-②: no
  Metadata-protocol: none
  
  A widget filter such as `{ $or: [{ read_on: null }, { read_on: { $lte: '{30_days_ago}' } }] }` was counted as written, but the list that opened on a press left the whole `$or` out and showed more records. The same happened to a `null` that stood alone or inside `$and`. The drill now hands the list `{ $null: true }` for each of them, on a number, a table row, a chart mark, a pivot cell and a report. "Open in list" carries a lone "has no value"; it is not offered for an `$or`, which a list address cannot say, where it used to open the wider list.
  
  A pivot block, and a chart that plots its own rows, no longer drop such a condition of an object filter from their own read either, so their figures can become smaller and agree with their list.
- a259508: Clause-②: no
  Metadata-protocol: none
  
  An `object-data-table` block on a page draws the `columns` it names. The block handed its `properties` bag on to the table it builds, and the bag's authored columns replaced the ones the block had prepared: a plain field name drew no heading and no cell, `{ field, label }` drew nothing either, and `{ accessorKey, header }` drew the raw stored value. Each named column now draws the field's label, its type's cell and its alignment, as the block does when it chooses its columns itself, and a header sorts again. A heading the author wrote on a column (`label` or `header`) is now the heading drawn; a translation of the field's own label used to replace it.
- 60bb6ad: fix(service-analytics,ui): a comparison with an earlier period names the same days on the server and in the Console, outside UTC too
  
  Clause-②: yes (widening)
  Metadata-protocol: semantic
  Skills-docs: updated here — ui/packages/plugin-dashboard/SKILL.md; no published skill says how a window written with times is read
  
  <!-- adr-0087: not-required (no-migration-prescription) no spec key, stored value or metadata shape changes; a wrong comparison figure is corrected -->
  
  A dashboard chart, tile or report that compares with the period before could compare with other days than the ones just before its own. Two spellings of a window were affected; the date words and plain dates most widgets use were not, when both ends are written that way.
  
  - **A window written with times, in a workspace outside UTC.** In Shanghai, March written as `2026-02-28T16:00:00Z` to `2026-03-31T15:59:59.999Z` was compared with 27 January to 27 February on a dataset, and with nothing on an object. It is now compared with February, over a change of the clock too. A window that is whole days in UTC only is compared with the UTC days before it.
  - **A window that starts partway through a day** is compared with the same length of time just before it on a dataset. It used to be compared with whole days, and still is when the answer is cut into days, weeks or longer, so that the parts add up to their total. With `previousPeriod` a tile or a chart on an object still draws no comparison for it; with `previousYear` a window of date words is compared with the same hours a year earlier, as before.
  - **`$gt` with a bare day on a `datetime` field**, on a tile or a chart on an object: the window starts on that day, as the server counts it. One day was counted in both periods.
  - **`previousYear` beside a hand-picked date that cannot move**, a bound on a date field with an open end or inside `$or`, with no closed window in the filter: no comparison is drawn on an object. The date stayed where it was, so records could be compared with themselves. `$ne`, and a date written in a text field, count as no such date.
  - The comparison number of a dataset offers no drill-through where the earlier window ends at a time instead of on a day of the workspace: a window of UTC days in another zone, and one that starts partway through a day and is not cut into days or longer. No range of whole days names its records.
  - In a workspace in UTC only the three points after the first change a figure.
  
  **New in `@objectstack/spec`** (`shared` and `browser-safe`): `windowDays(start, end, timeZone?)` answers the days a window covers, and `windowBoundMs(bound, side, timeZone?)` the instant one bound names. The dataset executor and the Console read both. `shiftFilterByCompareTo`, `shiftRepeatedPeriod`, `comparedBucketPairing` and `compareToTrendLabelKey` of `@object-ui/core` take the fields of the object as a new last, optional argument (`CompareToFields`).
- b8492d1: fix(plugin-charts): an object chart grouped by the date it compares by draws both periods side by side
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A chart over an object, grouped by day, week, month, quarter or year and compared with the period before, drew the earlier groups after the current ones: February stood after March, and six weeks ran in a row where two lines over one month were asked for. Each earlier group is now drawn beside its counterpart, by the rule a dataset chart already follows. The n-th group of the earlier period goes with the n-th of the current one, and with `previousYear` the day, week or month that holds the same date one year on. A window of date words can start on another date a year earlier (this week, or the last 7 days past a 29 February); its days and weeks go n-th with n-th too. A group with no counterpart (29 to 31 January beside February) is not drawn. A click on the comparison still lists the records of the earlier group, and `${event.category}` in an authored drill filter still reads that group. The heading of that list names the group the comparison is drawn beside: "Jan 2026 × vs previous month" now reads "Feb 2026 × vs previous month" and lists January.
  
  Drawn as before: a chart grouped by any other field, one grouped by the compared date itself without day, week, month, quarter or year, and one whose filter leaves an end open (`{ $gte: '{current_year_start}' }`), which still draws the earlier groups after the current ones.
  
  New in `@object-ui/core`: `comparedBucketPairing(filter, compareTo, field, granularity, now?)` answers which current date group an earlier one goes with.
  
  The guide of `@object-ui/plugin-dashboard` said in one place that a widget whose filter dates nothing shows an error. It shows its number without a comparison, and the guide now says so in both places.
- ecc9b4f: feat(service-analytics,ui): a total beside a quantity in different units is answered, with that quantity left empty
  
  A report or dashboard table that shows a quantity in the unit of each record, or
  an amount in the currency of each record, can now have totals. Until now the
  whole query was refused with `400 INVALID_FIELD`, because that quantity cannot be
  added up over units.
  
  Each total answers the measures that can be added up. The others are `null`, and
  the entry names them with the reason in a new key, `totals[].notAdded`:
  
  ```json
  { "dimensions": [], "rows": [{ "worth": 500, "pieces": null }], "notAdded": { "pieces": "unit" } }
  ```
  
  The Console shows an empty cell with "Not added up: different units" or "Not
  added up: different currencies". A quantity is still never added up over units,
  and rows that do not show the unit are still refused.
  
  Clause-②: yes (widening)
  Metadata-protocol: none
- 3d2061e: fix(service-analytics): a number filtered through a relationship opens the records it counted
  
  Clause-②: no
  Metadata-protocol: none
  
  - A dataset measure with a filter on a field of a related record (`filter: { 'stock_ledger.reason': 'purchase' }`), a
    dataset whose own `filter` does that, and a measure that aggregates a related field now have an entry in the answer's
    `drillScopes`. A report, a dashboard and a chart therefore open the records behind such a number, which they did not
    before.
  - The entry holds the path as a nested condition (`{ stock_ledger: { reason: 'purchase' } }`), the form a record list
    serves. The numbers themselves do not change.
  - Still left out: a path under `$not`, one compared with another field (`$field`), one under `$or` beside a branch that
    does not need the same related record, and one through a lookup that holds several records. For these no nested
    condition is sure to list the records of the number.
  - `@objectstack/spec`: the description of `drillScopes` says so. No key or type changed.
- 5c23d9a: fix(report): the list behind a filtered number shows the field that is added up
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A click on a number of a report opens its records with the fields the number is made of. When the measure has a `filter`, the added-up field was missing, and "is not null" on it stood above the list as a condition of its own. Both now work as on a dashboard: the field is a column, and the condition is not shown. Reports and dashboards read the measured fields with one function, `measuredFieldsOf` in `@object-ui/core`.
- 1c994a9: Clause-②: no
  Metadata-protocol: none
  
  On a phone, the list behind a number of a report or a dashboard now shows the field the number adds up on every card, with its label. The card used to cut that column.
- 48ea299: fix(plugin-dashboard): a dashboard widget whose dates leave no period today shows its number without a comparison
  
  Clause-②: no
  Metadata-protocol: none
  
  A widget with `compareTo` sends its date window apart from its filter, and the server refuses a window whose first day is after its last. Two filters gave it such a window though nobody typed one: a widget's own dates and the dashboard's that do not meet (a widget dated March under a dashboard set to January), and dates written with macros that are empty today (`{current_month_start}` to `{yesterday}`, on the 1st). The widget now sends its filter as it is, and draws no comparison, as it does for All time. A range a reader types the wrong way round is still sent, and the widget shows the server's message.
- 6731ef2: fix(plugin-dashboard): the list behind a dashboard number answers the question the number raises
  
  Clause-②: no
  Metadata-protocol: none
  <!-- adr-0087: not-required (no-migration-prescription) no metadata key is added, removed or read differently -->
  
  A click on a number, a chart mark or a report cell opens the records behind it. That list now opens with the record's name and the object's `highlightFields`, six columns at most, as a related list on a record page does. Before, it showed only the name and the counted field. A grouped or counted field is always shown; one that is no highlight comes after the name. An object without `highlightFields` shows its first business fields instead. A column the reader may not read is left out.
  
  The list also stops showing what only counting states. "Item: Is not null" still filters it but is no longer among its conditions, and a count over the record id no longer draws a column of raw ids.
  
  Choosing a calculation for a column of that list no longer makes columns disappear.
- 93f3098: feat(plugin-dashboard): the window behind a dashboard number can be maximized
  
  Clause-②: no
  Metadata-protocol: none
  <!-- adr-0087: not-required (no-migration-prescription) no metadata key is added, removed or read differently -->
  
  A button in the head of the window that lists the records behind a dashboard number, a chart mark, a report cell or a page's metric or pivot block makes the window fill the page, and the same button brings it back. The list stays as it is: sort, conditions, added columns. The window opens in its normal size every time, and on a phone, where it fills the screen already, there is no button.
  
  The button takes the place of "Open in list", which was missing wherever a condition reached a related record. A page block's `drillDown.target: 'navigate'` still opens the object's list page, and the page block `object-chart` keeps its own "Open in list".
- e3f5050: chore(ui): the Console and the `@object-ui/*` packages are licensed under Apache-2.0
  
  Clause-②: no
  Metadata-protocol: none
  
  The packages under `ui/` move from MIT to Apache-2.0, the license of the rest of the repository. Versions already published under MIT stay under MIT. Each package ships the Apache-2.0 text as `LICENSE` and keeps the earlier notice as `LICENSE-MIT`. Plugins that `create-plugin` scaffolds are not affected: the author still picks the license.
  
  The Vercel AI Elements files in `@object-ui/plugin-chatbot` are now marked Apache-2.0 with Vercel's copyright line. They were marked MIT by mistake: the upstream license was already Apache-2.0 when they were copied.
- Updated dependencies [4c6923d]
- Updated dependencies [11a513d]
- Updated dependencies [815d00e]
- Updated dependencies [b08059b]
- Updated dependencies [3342d36]
- Updated dependencies [815d00e]
- Updated dependencies [f2a3ef3]
- Updated dependencies [101585b]
- Updated dependencies [c584bcc]
- Updated dependencies [a173a3c]
- Updated dependencies [a173a3c]
- Updated dependencies [3240c8a]
- Updated dependencies [1180845]
- Updated dependencies [a26d685]
- Updated dependencies [53fc00b]
- Updated dependencies [e46c261]
- Updated dependencies [f281490]
- Updated dependencies [70e4759]
- Updated dependencies [90e9e2b]
- Updated dependencies [259b4e6]
- Updated dependencies [4848a6c]
- Updated dependencies [7461a1b]
- Updated dependencies [d5966cd]
- Updated dependencies [5556b4c]
- Updated dependencies [f21e44d]
- Updated dependencies [c75e85c]
- Updated dependencies [66e3236]
- Updated dependencies [02487c5]
- Updated dependencies [2477b84]
- Updated dependencies [d156225]
- Updated dependencies [d64c775]
- Updated dependencies [49ebb32]
- Updated dependencies [0c7959c]
- Updated dependencies [c26b3c6]
- Updated dependencies [f18a1b8]
- Updated dependencies [79606e5]
- Updated dependencies [7b8072c]
- Updated dependencies [2bc14ef]
- Updated dependencies [e4e6a8b]
- Updated dependencies [aba2bd7]
- Updated dependencies [26ecc96]
- Updated dependencies [547ad54]
- Updated dependencies [3625b39]
- Updated dependencies [259b4e6]
- Updated dependencies [3c36c35]
- Updated dependencies [2052180]
- Updated dependencies [d5bf219]
- Updated dependencies [2cf6526]
- Updated dependencies [c668f87]
- Updated dependencies [be76641]
- Updated dependencies [4907260]
- Updated dependencies [e4a88c2]
- Updated dependencies [312b9ef]
- Updated dependencies [37ac366]
- Updated dependencies [8053007]
- Updated dependencies [662dcf5]
- Updated dependencies [c4da115]
- Updated dependencies [6f1a5ad]
- Updated dependencies [37a76a9]
- Updated dependencies [65a3ada]
- Updated dependencies [ccce3f1]
- Updated dependencies [2a74566]
- Updated dependencies [0a47c5a]
- Updated dependencies [8863221]
- Updated dependencies [0516b23]
- Updated dependencies [306f882]
- Updated dependencies [4f02fdf]
- Updated dependencies [6b8f044]
- Updated dependencies [719ffe0]
- Updated dependencies [287c473]
- Updated dependencies [984a3cf]
- Updated dependencies [8d5d777]
- Updated dependencies [caaadc6]
- Updated dependencies [d9d5023]
- Updated dependencies [62c7d13]
- Updated dependencies [1a53139]
- Updated dependencies [95aea0d]
- Updated dependencies [1645420]
- Updated dependencies [e616fe4]
- Updated dependencies [2080339]
- Updated dependencies [9fd2f02]
- Updated dependencies [db8ee02]
- Updated dependencies [a844a80]
- Updated dependencies [7b46174]
- Updated dependencies [9f815db]
- Updated dependencies [e79431a]
- Updated dependencies [0a131f8]
- Updated dependencies [9b7cedc]
- Updated dependencies [82404a7]
- Updated dependencies [6a0b696]
- Updated dependencies [7e91033]
- Updated dependencies [c8142d6]
- Updated dependencies [bf96088]
- Updated dependencies [35b28d6]
- Updated dependencies [35b28d6]
- Updated dependencies [812132f]
- Updated dependencies [942e6de]
- Updated dependencies [942e6de]
- Updated dependencies [942e6de]
- Updated dependencies [adff987]
- Updated dependencies [f4df3a1]
- Updated dependencies [adff987]
- Updated dependencies [c8dbaa8]
- Updated dependencies [49eff8a]
- Updated dependencies [d4ff527]
- Updated dependencies [4bdc4d4]
- Updated dependencies [83b3d03]
- Updated dependencies [ba75be8]
- Updated dependencies [c828771]
- Updated dependencies [41a591b]
- Updated dependencies [52311bb]
- Updated dependencies [a17f8bd]
- Updated dependencies [54774e8]
- Updated dependencies [465d011]
- Updated dependencies [6ad334a]
- Updated dependencies [9dadb5b]
- Updated dependencies [5762ff4]
- Updated dependencies [6122d95]
- Updated dependencies [3018e1d]
- Updated dependencies [da28b1c]
- Updated dependencies [63c1d06]
- Updated dependencies [07f2676]
- Updated dependencies [4871475]
- Updated dependencies [ae81901]
- Updated dependencies [0fff1bb]
- Updated dependencies [49a5c8c]
- Updated dependencies [c1e522c]
- Updated dependencies [ba0b78a]
- Updated dependencies [e4763ed]
- Updated dependencies [e3095d5]
- Updated dependencies [0214814]
- Updated dependencies [d1e10d1]
- Updated dependencies [1ae9f34]
- Updated dependencies [7d8a50a]
- Updated dependencies [df9fddd]
- Updated dependencies [1555f9c]
- Updated dependencies [142f598]
- Updated dependencies [bb7c9d5]
- Updated dependencies [0c76034]
- Updated dependencies [b943379]
- Updated dependencies [3660fd5]
- Updated dependencies [e351710]
- Updated dependencies [95b6441]
- Updated dependencies [2aabcde]
- Updated dependencies [f6d2af5]
- Updated dependencies [a9f5739]
- Updated dependencies [c579b87]
- Updated dependencies [8d116fc]
- Updated dependencies [877dec7]
- Updated dependencies [160e342]
- Updated dependencies [b2ba440]
- Updated dependencies [cd1ebf5]
- Updated dependencies [db1cb3f]
- Updated dependencies [0dce3b2]
- Updated dependencies [ce61bd0]
- Updated dependencies [473dc1c]
- Updated dependencies [9cec8fd]
- Updated dependencies [896a77f]
- Updated dependencies [b39923a]
- Updated dependencies [b6832cf]
- Updated dependencies [307f74f]
- Updated dependencies [2a744ef]
- Updated dependencies [b3f4664]
- Updated dependencies [e637572]
- Updated dependencies [d656f97]
- Updated dependencies [b9c24da]
- Updated dependencies [17268d4]
- Updated dependencies [7ce8156]
- Updated dependencies [103c54b]
- Updated dependencies [83697e6]
- Updated dependencies [7e95101]
- Updated dependencies [590963f]
- Updated dependencies [b2c2d2a]
- Updated dependencies [0302b6c]
- Updated dependencies [bd0b854]
- Updated dependencies [bd0b854]
- Updated dependencies [d4ffd37]
- Updated dependencies [5c30fb5]
- Updated dependencies [2f0afd3]
- Updated dependencies [752363f]
- Updated dependencies [baf4e8c]
- Updated dependencies [2616903]
- Updated dependencies [65705a2]
- Updated dependencies [6cb499d]
- Updated dependencies [c678858]
- Updated dependencies [d6ea164]
- Updated dependencies [bdda6cc]
- Updated dependencies [e7d8393]
- Updated dependencies [3918944]
- Updated dependencies [7a16dad]
- Updated dependencies [c3fb445]
- Updated dependencies [0fb3ab7]
- Updated dependencies [e01dbc4]
- Updated dependencies [0a52984]
- Updated dependencies [23085e9]
- Updated dependencies [3e3199c]
- Updated dependencies [2b031ff]
- Updated dependencies [8799680]
- Updated dependencies [5edf1d2]
- Updated dependencies [5edf1d2]
- Updated dependencies [16d12a6]
- Updated dependencies [b33faa7]
- Updated dependencies [b86b000]
- Updated dependencies [7bce322]
- Updated dependencies [1be6a09]
- Updated dependencies [4d8be2c]
- Updated dependencies [c266f88]
- Updated dependencies [1fd9f3a]
- Updated dependencies [ffe79a2]
- Updated dependencies [43d8b41]
- Updated dependencies [a509018]
- Updated dependencies [da58113]
- Updated dependencies [7a1efc8]
- Updated dependencies [c8cc0ae]
- Updated dependencies [b547023]
- Updated dependencies [b9e6c45]
- Updated dependencies [e9c44f7]
- Updated dependencies [f24b710]
- Updated dependencies [1e528d0]
- Updated dependencies [dc0caa1]
- Updated dependencies [a1a6ef7]
- Updated dependencies [29f54dd]
- Updated dependencies [05a5cfc]
- Updated dependencies [f28aecc]
- Updated dependencies [8c1b17e]
- Updated dependencies [13b3c0b]
- Updated dependencies [ea8651b]
- Updated dependencies [a8e3037]
- Updated dependencies [a8e3037]
- Updated dependencies [cb7760f]
- Updated dependencies [6ec77ca]
- Updated dependencies [f6406c8]
- Updated dependencies [f53f5a6]
- Updated dependencies [049557b]
- Updated dependencies [038dc88]
- Updated dependencies [5cebb41]
- Updated dependencies [c979ba5]
- Updated dependencies [da53019]
- Updated dependencies [0aaa3a4]
- Updated dependencies [0d1ff1d]
- Updated dependencies [9c40ffc]
- Updated dependencies [88ea89f]
- Updated dependencies [171530a]
- Updated dependencies [5ea6c4c]
- Updated dependencies [bcf1c62]
- Updated dependencies [476ab74]
- Updated dependencies [7ad933a]
- Updated dependencies [da5a795]
- Updated dependencies [94650e7]
- Updated dependencies [94650e7]
- Updated dependencies [94650e7]
- Updated dependencies [a9ed809]
- Updated dependencies [d6991bd]
- Updated dependencies [b03a7df]
- Updated dependencies [e4697e9]
- Updated dependencies [4d00ac5]
- Updated dependencies [577b3b0]
- Updated dependencies [84cf907]
- Updated dependencies [74f3d3a]
- Updated dependencies [0403382]
- Updated dependencies [5092b5b]
- Updated dependencies [c027080]
- Updated dependencies [6abe06b]
- Updated dependencies [a8521bb]
- Updated dependencies [2b81ead]
- Updated dependencies [63c5587]
- Updated dependencies [d9fd5a4]
- Updated dependencies [2db81e2]
- Updated dependencies [7949539]
- Updated dependencies [470e10d]
- Updated dependencies [0bcb6f3]
- Updated dependencies [9ecb5f4]
- Updated dependencies [1360a4b]
- Updated dependencies [3b060da]
- Updated dependencies [7a981f7]
- Updated dependencies [3e477bd]
- Updated dependencies [f63dcab]
- Updated dependencies [509c0a0]
- Updated dependencies [60780c1]
- Updated dependencies [9b4e347]
- Updated dependencies [c37597b]
- Updated dependencies [f825ae5]
- Updated dependencies [f1b75cc]
- Updated dependencies [fe1c39d]
- Updated dependencies [ee18ed0]
- Updated dependencies [110694e]
- Updated dependencies [b35a9d6]
- Updated dependencies [099fb6a]
- Updated dependencies [fab77af]
- Updated dependencies [6231c90]
- Updated dependencies [67aaba9]
- Updated dependencies [07e90f6]
- Updated dependencies [476f386]
- Updated dependencies [161d77f]
- Updated dependencies [98b8f4f]
- Updated dependencies [6231c90]
- Updated dependencies [842cb5c]
- Updated dependencies [a60e32d]
- Updated dependencies [048f5b5]
- Updated dependencies [7b32597]
- Updated dependencies [f157d8d]
- Updated dependencies [bcef343]
- Updated dependencies [71b10e5]
- Updated dependencies [70e3c41]
- Updated dependencies [bd997fc]
- Updated dependencies [585275d]
- Updated dependencies [ed6e7b7]
- Updated dependencies [007b1a9]
- Updated dependencies [4b1f58d]
- Updated dependencies [e7b5f35]
- Updated dependencies [7df350d]
- Updated dependencies [8ad74a9]
- Updated dependencies [78608f8]
- Updated dependencies [5cfa297]
- Updated dependencies [c4ade50]
- Updated dependencies [1e587b6]
- Updated dependencies [2441a7a]
- Updated dependencies [9e0685d]
- Updated dependencies [9619945]
- Updated dependencies [b69b98c]
- Updated dependencies [7501e72]
- Updated dependencies [8750ca1]
- Updated dependencies [6b7df39]
- Updated dependencies [bca373b]
- Updated dependencies [808b276]
- Updated dependencies [b376cc8]
- Updated dependencies [7b4cafc]
- Updated dependencies [11cb717]
- Updated dependencies [f5a9bd6]
- Updated dependencies [f2883d1]
- Updated dependencies [dd3c79a]
- Updated dependencies [d5665c3]
- Updated dependencies [dba4d70]
- Updated dependencies [103b16a]
- Updated dependencies [d6e63a6]
- Updated dependencies [f0f255d]
- Updated dependencies [6b56f3e]
- Updated dependencies [de3050b]
- Updated dependencies [ceb4163]
- Updated dependencies [c245405]
- Updated dependencies [5042ee7]
- Updated dependencies [e684348]
- Updated dependencies [595f07b]
- Updated dependencies [76a5e67]
- Updated dependencies [c592db6]
- Updated dependencies [f86f67b]
- Updated dependencies [092fcd5]
- Updated dependencies [f15fe5b]
- Updated dependencies [945a6b7]
- Updated dependencies [746a64b]
- Updated dependencies [d7f7290]
- Updated dependencies [7658dc8]
- Updated dependencies [cc8a0d8]
- Updated dependencies [660744d]
- Updated dependencies [d05e5fb]
- Updated dependencies [4bfc1f4]
- Updated dependencies [a77f7aa]
- Updated dependencies [2849019]
- Updated dependencies [cb8da87]
- Updated dependencies [0c5bab1]
- Updated dependencies [d802299]
- Updated dependencies [c1e90ad]
- Updated dependencies [287ecd6]
- Updated dependencies [da69403]
- Updated dependencies [37fee99]
- Updated dependencies [4c89bcd]
- Updated dependencies [89effc9]
- Updated dependencies [4502342]
- Updated dependencies [91337af]
- Updated dependencies [5db01f4]
- Updated dependencies [a186d68]
- Updated dependencies [9b3088c]
- Updated dependencies [71a6fcc]
- Updated dependencies [b19ac40]
- Updated dependencies [d343cb9]
- Updated dependencies [496d06a]
- Updated dependencies [52555a2]
- Updated dependencies [f93119d]
- Updated dependencies [c3fb445]
- Updated dependencies [458ccfb]
- Updated dependencies [cf5c08e]
- Updated dependencies [d6c2382]
- Updated dependencies [58b9d31]
- Updated dependencies [f9cc2a8]
- Updated dependencies [e5aabf5]
- Updated dependencies [afdcdac]
- Updated dependencies [014117c]
- Updated dependencies [641bbc0]
- Updated dependencies [7206756]
- Updated dependencies [3bdcd8d]
- Updated dependencies [8f5b22f]
- Updated dependencies [86e3be6]
- Updated dependencies [a24493b]
- Updated dependencies [7f47c10]
- Updated dependencies [e2c2a52]
- Updated dependencies [f301adc]
- Updated dependencies [fea154e]
- Updated dependencies [ae2251f]
- Updated dependencies [96bca2c]
- Updated dependencies [25393fa]
- Updated dependencies [c230c02]
- Updated dependencies [4e088bf]
- Updated dependencies [55f0059]
- Updated dependencies [8674aba]
- Updated dependencies [c4b4e28]
- Updated dependencies [8627dfd]
- Updated dependencies [ed8bd91]
- Updated dependencies [582782b]
- Updated dependencies [00459f8]
- Updated dependencies [e32ed74]
- Updated dependencies [8eeee52]
- Updated dependencies [d4f6018]
- Updated dependencies [05fd5b7]
- Updated dependencies [eee52ca]
- Updated dependencies [0bddcb5]
- Updated dependencies [c2033b3]
- Updated dependencies [66abe4e]
- Updated dependencies [05ebd63]
- Updated dependencies [dc975f3]
- Updated dependencies [a8aaf76]
- Updated dependencies [1ea3c26]
- Updated dependencies [e0cb389]
- Updated dependencies [b62c970]
- Updated dependencies [afd853c]
- Updated dependencies [deffbf0]
- Updated dependencies [863ee04]
- Updated dependencies [b7c549c]
- Updated dependencies [0d137ee]
- Updated dependencies [3970890]
- Updated dependencies [19b4de6]
- Updated dependencies [ca6ec40]
- Updated dependencies [a783a25]
- Updated dependencies [1f1b2db]
- Updated dependencies [72f96be]
- Updated dependencies [74ee189]
- Updated dependencies [fb94413]
- Updated dependencies [f4c32f6]
- Updated dependencies [82b78c3]
- Updated dependencies [3c31cb5]
- Updated dependencies [17ba366]
- Updated dependencies [88d7dbc]
- Updated dependencies [bc20a7d]
- Updated dependencies [9979d54]
- Updated dependencies [b2322c1]
- Updated dependencies [dc42ca6]
- Updated dependencies [87ca4a4]
- Updated dependencies [ae0cffa]
- Updated dependencies [bb80438]
- Updated dependencies [84f3cac]
- Updated dependencies [2371607]
- Updated dependencies [9ee3eeb]
- Updated dependencies [7e1a1d0]
- Updated dependencies [1fe112f]
- Updated dependencies [2694b60]
- Updated dependencies [b3682da]
- Updated dependencies [9065a76]
- Updated dependencies [a5b1b38]
- Updated dependencies [4f69ba1]
- Updated dependencies [78a47ce]
- Updated dependencies [9fbe29b]
- Updated dependencies [395e6f6]
- Updated dependencies [208f4e7]
- Updated dependencies [00f9c42]
- Updated dependencies [efe1d9f]
- Updated dependencies [feee648]
- Updated dependencies [66889f8]
- Updated dependencies [6d8238a]
- Updated dependencies [ac4e11f]
- Updated dependencies [3c63b09]
- Updated dependencies [ce6206c]
- Updated dependencies [b689d34]
- Updated dependencies [8bd5d5f]
- Updated dependencies [aef95d2]
- Updated dependencies [0358dd3]
- Updated dependencies [87a283c]
- Updated dependencies [03e7db2]
- Updated dependencies [32e225c]
- Updated dependencies [bf2df78]
- Updated dependencies [4b8ffc9]
- Updated dependencies [95d9711]
- Updated dependencies [677b3be]
- Updated dependencies [b1824e5]
- Updated dependencies [4bf052c]
- Updated dependencies [062f668]
- Updated dependencies [367769f]
- Updated dependencies [92e2394]
- Updated dependencies [44a1375]
- Updated dependencies [5f34098]
- Updated dependencies [614322a]
- Updated dependencies [1e6c3e8]
- Updated dependencies [5ee600a]
- Updated dependencies [a2c00fb]
- Updated dependencies [e5cc244]
- Updated dependencies [10f8e9b]
- Updated dependencies [ec24f6b]
- Updated dependencies [4f6c233]
- Updated dependencies [29916c0]
- Updated dependencies [8c5666a]
- Updated dependencies [cc0f275]
- Updated dependencies [31f5b10]
- Updated dependencies [4b342a9]
- Updated dependencies [758efbb]
- Updated dependencies [1488b8e]
- Updated dependencies [e09b596]
- Updated dependencies [a64c7de]
- Updated dependencies [648304f]
- Updated dependencies [128e24c]
- Updated dependencies [f0f18a8]
- Updated dependencies [3894020]
- Updated dependencies [8890abb]
- Updated dependencies [4972935]
- Updated dependencies [e4f4935]
- Updated dependencies [4dd48ec]
- Updated dependencies [6ef57c3]
- Updated dependencies [9d3f04e]
- Updated dependencies [885d761]
- Updated dependencies [5216d15]
- Updated dependencies [7c19ac3]
- Updated dependencies [487fc60]
- Updated dependencies [4cb9b3f]
- Updated dependencies [b85dbe4]
- Updated dependencies [8337d07]
- Updated dependencies [0caacc9]
- Updated dependencies [81803f3]
- Updated dependencies [c813b5f]
- Updated dependencies [97684d7]
- Updated dependencies [11090b8]
- Updated dependencies [342db2c]
- Updated dependencies [f0812d9]
- Updated dependencies [a76e012]
- Updated dependencies [a6861cc]
- Updated dependencies [64b5f1f]
- Updated dependencies [708e3d5]
- Updated dependencies [80c88bc]
- Updated dependencies [5113048]
- Updated dependencies [c043a79]
- Updated dependencies [e7946ec]
- Updated dependencies [0bd7f02]
- Updated dependencies [88c26d7]
- Updated dependencies [40c91db]
- Updated dependencies [cfa291a]
- Updated dependencies [a935603]
- Updated dependencies [a3285a8]
- Updated dependencies [996b87e]
- Updated dependencies [693f29e]
- Updated dependencies [f5eb61f]
- Updated dependencies [ef2bcaa]
- Updated dependencies [e31f0d0]
- Updated dependencies [7ecd1bd]
- Updated dependencies [03cd218]
- Updated dependencies [69e3681]
- Updated dependencies [bd2873e]
- Updated dependencies [5df8614]
- Updated dependencies [4caf21e]
- Updated dependencies [b7655d7]
- Updated dependencies [60f46a9]
- Updated dependencies [21b4e54]
- Updated dependencies [86fe3b8]
- Updated dependencies [5574993]
- Updated dependencies [5d83780]
- Updated dependencies [4f8503d]
- Updated dependencies [84e8da9]
- Updated dependencies [7e8d62c]
- Updated dependencies [15bd69c]
- Updated dependencies [af74c0e]
- Updated dependencies [87ff483]
- Updated dependencies [f29e1e2]
- Updated dependencies [17281cc]
- Updated dependencies [502e36c]
- Updated dependencies [c09d011]
- Updated dependencies [3f09aa6]
- Updated dependencies [e3c9022]
- Updated dependencies [b32b214]
- Updated dependencies [40cd543]
- Updated dependencies [a4dd9a2]
- Updated dependencies [772a91c]
- Updated dependencies [d25f662]
- Updated dependencies [dc9c3ef]
- Updated dependencies [4d55b0a]
- Updated dependencies [5204657]
- Updated dependencies [d5e607e]
- Updated dependencies [7cc2127]
- Updated dependencies [e079194]
- Updated dependencies [d5185e9]
- Updated dependencies [aaebe54]
- Updated dependencies [baa7130]
- Updated dependencies [d59b415]
- Updated dependencies [0855a71]
- Updated dependencies [177d11c]
- Updated dependencies [73d3aac]
- Updated dependencies [92147f5]
- Updated dependencies [a22879d]
- Updated dependencies [246e1eb]
- Updated dependencies [fbbf451]
- Updated dependencies [63063ea]
- Updated dependencies [f6b59e6]
- Updated dependencies [a7cd740]
- Updated dependencies [9427c0e]
- Updated dependencies [d7d4a4d]
- Updated dependencies [eac60f3]
- Updated dependencies [54e88d4]
- Updated dependencies [07dc478]
- Updated dependencies [ad418b6]
- Updated dependencies [c4d1431]
- Updated dependencies [e3af294]
- Updated dependencies [90bd287]
- Updated dependencies [110d6b7]
- Updated dependencies [2642b60]
- Updated dependencies [8a6c80b]
- Updated dependencies [73c5566]
- Updated dependencies [c5256a7]
- Updated dependencies [75061c3]
- Updated dependencies [dcc057b]
- Updated dependencies [fd8297e]
- Updated dependencies [b8b8f6b]
- Updated dependencies [06e1f91]
- Updated dependencies [f9ee636]
- Updated dependencies [7d2e3cd]
- Updated dependencies [12031a3]
- Updated dependencies [aa7ea23]
- Updated dependencies [167191e]
- Updated dependencies [aa697c6]
- Updated dependencies [06b61b0]
- Updated dependencies [088cf57]
- Updated dependencies [481226f]
- Updated dependencies [bca2629]
- Updated dependencies [2a41584]
- Updated dependencies [0f8e0ca]
- Updated dependencies [aecc79e]
- Updated dependencies [4ab4b00]
- Updated dependencies [166fd66]
- Updated dependencies [08b775b]
- Updated dependencies [9034380]
- Updated dependencies [ef36863]
- Updated dependencies [17cede1]
- Updated dependencies [43ae7ad]
- Updated dependencies [70ad9bd]
- Updated dependencies [59c24ef]
- Updated dependencies [94840c9]
- Updated dependencies [cbc872e]
- Updated dependencies [c040c39]
- Updated dependencies [ffb6be5]
- Updated dependencies [cb0254f]
- Updated dependencies [6d8c585]
- Updated dependencies [791d80c]
- Updated dependencies [23be5a2]
- Updated dependencies [5793467]
- Updated dependencies [9ed97b4]
- Updated dependencies [e1f7c94]
- Updated dependencies [ed1a11b]
- Updated dependencies [8d14ae9]
- Updated dependencies [9890078]
- Updated dependencies [fe1dc02]
- Updated dependencies [6c6b627]
- Updated dependencies [5448a40]
- Updated dependencies [e21a7a8]
- Updated dependencies [56e3840]
- Updated dependencies [e394e45]
- Updated dependencies [6b330f7]
- Updated dependencies [d13c413]
- Updated dependencies [3a7166e]
- Updated dependencies [1afb2f9]
- Updated dependencies [74e9da4]
- Updated dependencies [6b79e2c]
- Updated dependencies [f0b1db5]
- Updated dependencies [c4fed06]
- Updated dependencies [785186a]
- Updated dependencies [c8334ee]
- Updated dependencies [411ea66]
- Updated dependencies [f355c0b]
- Updated dependencies [d2a348a]
- Updated dependencies [96e9a0e]
- Updated dependencies [29396c0]
- Updated dependencies [3dcc5fc]
- Updated dependencies [b00e06f]
- Updated dependencies [1b28f12]
- Updated dependencies [dcd610b]
- Updated dependencies [78bdff6]
- Updated dependencies [960b871]
- Updated dependencies [77b9c1c]
- Updated dependencies [eb9a15b]
- Updated dependencies [51016a3]
- Updated dependencies [3c29e75]
- Updated dependencies [1f8ae50]
- Updated dependencies [1f8ae50]
- Updated dependencies [de56ea8]
- Updated dependencies [93b6c79]
- Updated dependencies [94b3081]
- Updated dependencies [fbdf1f0]
- Updated dependencies [ad231d5]
- Updated dependencies [84f7bb5]
- Updated dependencies [aa74450]
- Updated dependencies [6c463cc]
- Updated dependencies [74b8d2c]
- Updated dependencies [016dc43]
- Updated dependencies [c558a51]
- Updated dependencies [30c2eb5]
- Updated dependencies [636929d]
- Updated dependencies [4769c7a]
- Updated dependencies [f530f22]
- Updated dependencies [14a5c9d]
- Updated dependencies [ce992d8]
- Updated dependencies [c23098c]
- Updated dependencies [4c6936e]
- Updated dependencies [e0c2230]
- Updated dependencies [5d92428]
- Updated dependencies [7c35bb7]
- Updated dependencies [30643f2]
- Updated dependencies [ea93364]
- Updated dependencies [1c690f9]
- Updated dependencies [7fa69ef]
- Updated dependencies [7fa69ef]
- Updated dependencies [fc2ef30]
- Updated dependencies [08b245e]
- Updated dependencies [1b80e58]
- Updated dependencies [fd8f314]
- Updated dependencies [e6e5da5]
- Updated dependencies [b5a02a9]
- Updated dependencies [f3f8060]
- Updated dependencies [6416d84]
- Updated dependencies [9237d30]
- Updated dependencies [566ec43]
- Updated dependencies [9655cdc]
- Updated dependencies [412c4ec]
- Updated dependencies [a16825c]
- Updated dependencies [6fae3be]
- Updated dependencies [1325e14]
- Updated dependencies [8f83b2e]
- Updated dependencies [eb64894]
- Updated dependencies [9aac550]
- Updated dependencies [3eb45cc]
- Updated dependencies [8504339]
- Updated dependencies [f8eef33]
- Updated dependencies [3da872c]
- Updated dependencies [b835b1f]
- Updated dependencies [f64bbce]
- Updated dependencies [0b554e2]
- Updated dependencies [efe525e]
- Updated dependencies [f7490c0]
- Updated dependencies [c4df167]
- Updated dependencies [295d24c]
- Updated dependencies [aea20fe]
- Updated dependencies [aea20fe]
- Updated dependencies [5998194]
- Updated dependencies [ff5d97f]
- Updated dependencies [944c69e]
- Updated dependencies [e3edde2]
- Updated dependencies [e93e5da]
- Updated dependencies [5ac5d59]
- Updated dependencies [c6a8b5e]
- Updated dependencies [656b4c1]
- Updated dependencies [f13a7c2]
- Updated dependencies [8e75fe2]
- Updated dependencies [6f8921c]
- Updated dependencies [ee008ba]
- Updated dependencies [08eb3a3]
- Updated dependencies [2481f9e]
- Updated dependencies [5379f01]
- Updated dependencies [1bd9587]
- Updated dependencies [493297b]
- Updated dependencies [7a55063]
- Updated dependencies [977fdce]
- Updated dependencies [f2fc0d5]
- Updated dependencies [fdcb011]
- Updated dependencies [f2bc30a]
- Updated dependencies [0248820]
- Updated dependencies [f773048]
- Updated dependencies [388f73c]
- Updated dependencies [33c3a35]
- Updated dependencies [fc8da51]
- Updated dependencies [17c7dd1]
- Updated dependencies [eb99a3f]
- Updated dependencies [b4b3fb8]
- Updated dependencies [adc8bc4]
- Updated dependencies [ef788eb]
- Updated dependencies [2e991bc]
- Updated dependencies [d5b8664]
- Updated dependencies [82b545b]
- Updated dependencies [6434c8a]
- Updated dependencies [2ccfb14]
- Updated dependencies [f82b0ec]
- Updated dependencies [de7094d]
- Updated dependencies [5810116]
- Updated dependencies [6bed16d]
- Updated dependencies [fcdeae8]
- Updated dependencies [4b5af49]
- Updated dependencies [727fbf1]
- Updated dependencies [70d523f]
- Updated dependencies [d0f2958]
- Updated dependencies [558f355]
- Updated dependencies [96eda54]
- Updated dependencies [f34e5d5]
- Updated dependencies [bbec728]
- Updated dependencies [63e1601]
- Updated dependencies [993031a]
- Updated dependencies [0ecf406]
- Updated dependencies [84366d7]
- Updated dependencies [65198d8]
- Updated dependencies [93afcf2]
- Updated dependencies [9aee2ff]
- Updated dependencies [bde4f09]
- Updated dependencies [2449f54]
- Updated dependencies [52b2a5f]
- Updated dependencies [a04f8f0]
- Updated dependencies [9d3cc77]
- Updated dependencies [3024efe]
- Updated dependencies [ef43bf2]
- Updated dependencies [81f6e74]
- Updated dependencies [a19eb90]
- Updated dependencies [0bbceef]
- Updated dependencies [f59fee4]
- Updated dependencies [aac8660]
- Updated dependencies [dbf85d6]
- Updated dependencies [6d64f5b]
- Updated dependencies [e8fa0c2]
- Updated dependencies [0ae426c]
- Updated dependencies [5e8adf4]
- Updated dependencies [0b65c35]
- Updated dependencies [89140d4]
- Updated dependencies [63a5c35]
- Updated dependencies [9822696]
- Updated dependencies [12ae40f]
- Updated dependencies [b689ef7]
- Updated dependencies [288686b]
- Updated dependencies [edcbfba]
- Updated dependencies [a6b7367]
- Updated dependencies [cc200cc]
- Updated dependencies [441e6ff]
- Updated dependencies [4ed816a]
- Updated dependencies [1ad747f]
- Updated dependencies [82fc3ba]
- Updated dependencies [4b5b07c]
- Updated dependencies [17b8548]
- Updated dependencies [3c266d4]
- Updated dependencies [60d46f3]
- Updated dependencies [11a7f80]
- Updated dependencies [4d6a521]
- Updated dependencies [a01dbb3]
- Updated dependencies [3c959f5]
- Updated dependencies [8d9aaa0]
- Updated dependencies [dba742f]
- Updated dependencies [30fc2db]
- Updated dependencies [3666405]
- Updated dependencies [94405d0]
- Updated dependencies [257d2b9]
- Updated dependencies [f8a9cc7]
- Updated dependencies [3416b8f]
- Updated dependencies [2f40238]
- Updated dependencies [6022bc6]
- Updated dependencies [7e4bd05]
- Updated dependencies [c02db7d]
- Updated dependencies [28417c3]
- Updated dependencies [9a9b120]
- Updated dependencies [5f2f43f]
- Updated dependencies [1076dc3]
- Updated dependencies [8464273]
- Updated dependencies [c8815bc]
- Updated dependencies [eff7a8b]
- Updated dependencies [cce5f1d]
- Updated dependencies [0286028]
- Updated dependencies [47c7996]
- Updated dependencies [0a446dd]
- Updated dependencies [11ecb86]
- Updated dependencies [7ee0352]
- Updated dependencies [017c5ab]
- Updated dependencies [017c5ab]
- Updated dependencies [5155646]
- Updated dependencies [e2e1167]
- Updated dependencies [d8c67a5]
- Updated dependencies [b3d02b5]
- Updated dependencies [ad93d41]
- Updated dependencies [6d44f72]
- Updated dependencies [6f64f7d]
- Updated dependencies [62d626a]
- Updated dependencies [8132f83]
- Updated dependencies [3ebd94c]
- Updated dependencies [1db8920]
- Updated dependencies [f5ef024]
- Updated dependencies [6998c85]
- Updated dependencies [8b5c059]
- Updated dependencies [ca97532]
- Updated dependencies [fbe3d10]
- Updated dependencies [728082e]
- Updated dependencies [219f9b5]
- Updated dependencies [a55f8a1]
- Updated dependencies [db556c6]
- Updated dependencies [09b7bec]
- Updated dependencies [783bb9d]
- Updated dependencies [a64ee51]
- Updated dependencies [29b95a0]
- Updated dependencies [0089770]
- Updated dependencies [0538da3]
- Updated dependencies [277ca22]
- Updated dependencies [8b483f5]
- Updated dependencies [074aeee]
- Updated dependencies [be3fde5]
- Updated dependencies [8b513a1]
- Updated dependencies [3715283]
- Updated dependencies [655b00b]
- Updated dependencies [f8bd78b]
- Updated dependencies [4c00cd9]
- Updated dependencies [6ba064b]
- Updated dependencies [bca8268]
- Updated dependencies [9a8401c]
- Updated dependencies [3920095]
- Updated dependencies [40f2a2a]
- Updated dependencies [103cf20]
- Updated dependencies [e8dfa72]
- Updated dependencies [80916f0]
- Updated dependencies [6a5061d]
- Updated dependencies [93c2c77]
- Updated dependencies [23b7133]
- Updated dependencies [50e46f7]
- Updated dependencies [a1bb004]
- Updated dependencies [ba2c714]
- Updated dependencies [6f54769]
- Updated dependencies [0390cb7]
- Updated dependencies [733d1f2]
- Updated dependencies [acb1fef]
- Updated dependencies [0f52bbb]
- Updated dependencies [4f2aa21]
- Updated dependencies [6968906]
- Updated dependencies [edfcc6e]
- Updated dependencies [397ffff]
- Updated dependencies [d291abc]
- Updated dependencies [e50ebd3]
- Updated dependencies [60bb6ad]
- Updated dependencies [b8492d1]
- Updated dependencies [69fcd26]
- Updated dependencies [5c80f21]
- Updated dependencies [5df990f]
- Updated dependencies [2b9d152]
- Updated dependencies [1fabf5b]
- Updated dependencies [fb55c5d]
- Updated dependencies [9e6265d]
- Updated dependencies [1567efd]
- Updated dependencies [dc29d7b]
- Updated dependencies [6cd6786]
- Updated dependencies [9929aad]
- Updated dependencies [62fad27]
- Updated dependencies [68385c9]
- Updated dependencies [96bdc0c]
- Updated dependencies [811d58f]
- Updated dependencies [d99adf4]
- Updated dependencies [b30208b]
- Updated dependencies [358e113]
- Updated dependencies [84030e7]
- Updated dependencies [150a8f1]
- Updated dependencies [0dd1b6e]
- Updated dependencies [8b80a1f]
- Updated dependencies [01d6eef]
- Updated dependencies [2b4bd25]
- Updated dependencies [fdec6a7]
- Updated dependencies [80716d6]
- Updated dependencies [c9f75cc]
- Updated dependencies [34593f5]
- Updated dependencies [1c5f574]
- Updated dependencies [3213bdd]
- Updated dependencies [5aae6e3]
- Updated dependencies [262c31a]
- Updated dependencies [17c9d0d]
- Updated dependencies [c85cbd1]
- Updated dependencies [b156524]
- Updated dependencies [70ac84f]
- Updated dependencies [70ac84f]
- Updated dependencies [ac1c9a3]
- Updated dependencies [3c63447]
- Updated dependencies [c1ee52a]
- Updated dependencies [2fe897f]
- Updated dependencies [6a3ecb0]
- Updated dependencies [a00c82c]
- Updated dependencies [8a31f1f]
- Updated dependencies [3765d68]
- Updated dependencies [b213602]
- Updated dependencies [9097882]
- Updated dependencies [10ab3e0]
- Updated dependencies [afc34f6]
- Updated dependencies [dca9a4d]
- Updated dependencies [7232995]
- Updated dependencies [ab7c0ab]
- Updated dependencies [8888967]
- Updated dependencies [1562f63]
- Updated dependencies [1562f63]
- Updated dependencies [b286932]
- Updated dependencies [905e47a]
- Updated dependencies [3191edd]
- Updated dependencies [f5cda4f]
- Updated dependencies [e435502]
- Updated dependencies [ecc9b4f]
- Updated dependencies [3d2061e]
- Updated dependencies [f8dbcfd]
- Updated dependencies [c487260]
- Updated dependencies [f58aea3]
- Updated dependencies [1b16b05]
- Updated dependencies [c941e11]
- Updated dependencies [663dbca]
- Updated dependencies [6f2765b]
- Updated dependencies [a8bb7a3]
- Updated dependencies [1dfc827]
- Updated dependencies [404bc6c]
- Updated dependencies [df884c1]
- Updated dependencies [b056efa]
- Updated dependencies [5afbfef]
- Updated dependencies [f9c8d22]
- Updated dependencies [82e1377]
- Updated dependencies [874b620]
- Updated dependencies [fc5b48b]
- Updated dependencies [49a9053]
- Updated dependencies [a0ee361]
- Updated dependencies [9c3a54e]
- Updated dependencies [374bb8d]
- Updated dependencies [fb93ddd]
- Updated dependencies [8ba2675]
- Updated dependencies [374bb8d]
- Updated dependencies [e1c4534]
- Updated dependencies [1a34dfc]
- Updated dependencies [b301bf8]
- Updated dependencies [19ceb3b]
- Updated dependencies [12e6b15]
- Updated dependencies [7f32622]
- Updated dependencies [795f86e]
- Updated dependencies [db66fab]
- Updated dependencies [cac5fed]
- Updated dependencies [c79f946]
- Updated dependencies [6e13de7]
- Updated dependencies [de8761b]
- Updated dependencies [f02985c]
- Updated dependencies [8773344]
- Updated dependencies [e4cf0a2]
- Updated dependencies [c34b261]
- Updated dependencies [407c63b]
- Updated dependencies [7f91696]
- Updated dependencies [8f0c90c]
- Updated dependencies [5c23d9a]
- Updated dependencies [ffabac8]
- Updated dependencies [0429a0e]
- Updated dependencies [28fd4bc]
- Updated dependencies [1b8a074]
- Updated dependencies [3be042f]
- Updated dependencies [12f5b63]
- Updated dependencies [1a3f553]
- Updated dependencies [b850354]
- Updated dependencies [7fc83e3]
- Updated dependencies [2cdd524]
- Updated dependencies [40cbb80]
- Updated dependencies [cd65755]
- Updated dependencies [b7eda01]
- Updated dependencies [3b82bec]
- Updated dependencies [3bc66f3]
- Updated dependencies [8e79fa6]
- Updated dependencies [84f4919]
- Updated dependencies [ce6b7d2]
- Updated dependencies [dab0d32]
- Updated dependencies [137d960]
- Updated dependencies [51a5194]
- Updated dependencies [96a4e1c]
- Updated dependencies [ec45eea]
- Updated dependencies [1ea2643]
- Updated dependencies [5b98d88]
- Updated dependencies [71a3880]
- Updated dependencies [8b34a70]
- Updated dependencies [e1418c1]
- Updated dependencies [f90de7a]
- Updated dependencies [efb89e7]
- Updated dependencies [fc4dffa]
- Updated dependencies [1381b97]
- Updated dependencies [ab763bc]
- Updated dependencies [37d1e22]
- Updated dependencies [04a9123]
- Updated dependencies [d312da9]
- Updated dependencies [fef7709]
- Updated dependencies [df72c1b]
- Updated dependencies [7ba7692]
- Updated dependencies [26ffcb1]
- Updated dependencies [d0ecc3b]
- Updated dependencies [db9f817]
- Updated dependencies [26ffcb1]
- Updated dependencies [1061c61]
- Updated dependencies [d30abea]
- Updated dependencies [b0c0f7a]
- Updated dependencies [b1c9ff5]
- Updated dependencies [dcbc9a6]
- Updated dependencies [89dffad]
- Updated dependencies [7591791]
- Updated dependencies [11a2fd0]
- Updated dependencies [3775622]
- Updated dependencies [be512ee]
- Updated dependencies [c0a96ed]
- Updated dependencies [45648b8]
- Updated dependencies [a07b84c]
- Updated dependencies [a775911]
- Updated dependencies [0b23774]
- Updated dependencies [0b23774]
- Updated dependencies [3357a24]
- Updated dependencies [75a4ac5]
- Updated dependencies [9bf5f38]
- Updated dependencies [8f637fe]
- Updated dependencies [a214433]
- Updated dependencies [c087a03]
- Updated dependencies [c12fbdd]
- Updated dependencies [35d0ed2]
- Updated dependencies [ed0c118]
- Updated dependencies [617d557]
- Updated dependencies [8654050]
- Updated dependencies [9f0cd25]
- Updated dependencies [a26f3ff]
- Updated dependencies [83f3f17]
- Updated dependencies [b9bcc37]
- Updated dependencies [3d8ac4f]
- Updated dependencies [f0c3a97]
- Updated dependencies [058ab49]
- Updated dependencies [0e91235]
- Updated dependencies [bbc8b00]
- Updated dependencies [e5cd574]
- Updated dependencies [a9cdefb]
- Updated dependencies [bc14365]
- Updated dependencies [cda8802]
- Updated dependencies [6a318a2]
- Updated dependencies [c2d62e4]
- Updated dependencies [4b50c2e]
- Updated dependencies [daf50bb]
- Updated dependencies [67f673c]
- Updated dependencies [640d5f9]
- Updated dependencies [e448052]
- Updated dependencies [bf389a8]
- Updated dependencies [c21e757]
- Updated dependencies [73cc7be]
- Updated dependencies [27342ed]
- Updated dependencies [b40fe0f]
- Updated dependencies [f981e0e]
- Updated dependencies [b67adf0]
- Updated dependencies [13d304a]
- Updated dependencies [3af3191]
- Updated dependencies [fdb397f]
- Updated dependencies [b3ed5a8]
- Updated dependencies [5df8614]
- Updated dependencies [e15f44a]
- Updated dependencies [58cd18d]
- Updated dependencies [e7eedf7]
- Updated dependencies [33e8b13]
- Updated dependencies [ebb175a]
- Updated dependencies [f740ce0]
- Updated dependencies [cb3f246]
- Updated dependencies [1162f53]
- Updated dependencies [f71b2f0]
- Updated dependencies [cdaafd2]
- Updated dependencies [a8c5383]
- Updated dependencies [16bd86f]
- Updated dependencies [acf6297]
- Updated dependencies [609fba0]
- Updated dependencies [3924fdf]
- Updated dependencies [90a72b3]
- Updated dependencies [43e8d62]
- Updated dependencies [a48a98a]
- Updated dependencies [ca6b61b]
- Updated dependencies [46015a9]
- Updated dependencies [3965282]
- Updated dependencies [8774649]
- Updated dependencies [53a5e3e]
- Updated dependencies [27a0c43]
- Updated dependencies [08128a2]
- Updated dependencies [9f96835]
- Updated dependencies [3979923]
- Updated dependencies [93c070a]
- Updated dependencies [d338539]
- Updated dependencies [df50f34]
- Updated dependencies [89315ce]
- Updated dependencies [f6708fb]
- Updated dependencies [98f5dbd]
- Updated dependencies [ed51ad9]
- Updated dependencies [1ce16e4]
- Updated dependencies [9ee5116]
- Updated dependencies [f50bca4]
- Updated dependencies [0021454]
- Updated dependencies [9247715]
- Updated dependencies [274f3a2]
- Updated dependencies [3ab18c8]
- Updated dependencies [15428bd]
- Updated dependencies [844f2b3]
- Updated dependencies [f19fe6d]
- Updated dependencies [d5a63a5]
- Updated dependencies [09cf707]
- Updated dependencies [c2eeb93]
- Updated dependencies [06b8015]
- Updated dependencies [a0b32aa]
- Updated dependencies [66889f8]
- Updated dependencies [78a35e7]
- Updated dependencies [d6fa595]
- Updated dependencies [5097ce0]
- Updated dependencies [a11c438]
- Updated dependencies [1a9e484]
- Updated dependencies [ffd01e2]
- Updated dependencies [cd578a2]
- Updated dependencies [101f479]
- Updated dependencies [e28c864]
- Updated dependencies [0186f13]
- Updated dependencies [fc32f68]
- Updated dependencies [8f0048d]
- Updated dependencies [fe2471e]
- Updated dependencies [5b83b84]
- Updated dependencies [ba58c95]
- Updated dependencies [32be872]
- Updated dependencies [85ff3dc]
- Updated dependencies [9fa80d8]
- Updated dependencies [e7945d2]
- Updated dependencies [742f100]
- Updated dependencies [7ba9931]
- Updated dependencies [15428bd]
- Updated dependencies [5ba727d]
- Updated dependencies [63e4a8c]
- Updated dependencies [e3f5050]
- Updated dependencies [6698810]
- Updated dependencies [e21975f]
- Updated dependencies [ee0802f]
  - @objectstack/spec@19.1.0
  - @object-ui/core@19.1.0
  - @object-ui/i18n@19.1.0
  - @object-ui/react@19.1.0
  - @object-ui/components@19.1.0
  - @object-ui/types@19.1.0
  - @object-ui/fields@19.1.0
  - @object-ui/permissions@19.1.0

## 19.0.0

### Minor Changes

- d07ece7: feat(plugin-list, plugin-audit): a scroll-loading list view that hides its record count no longer asks for the total, and the audit log opens without counting the ledger
  
  Clause-②: yes (widening) — one new optional host prop, `onTotalDeclined?: () => void`, on `@object-ui/plugin-list`'s `ListView` (`ListViewProps`); `onTotalChange` keeps its `(total: number) => void` signature; nothing removed or narrowed
  Metadata-protocol: semantic
  
  `showRecordCount: false` now also stops the count where nothing on screen reads it. An ungrouped grid view with no declared `pagination` loads as it scrolls; when that view also declares `showRecordCount: false`, the list view sends the declined total (`count=false`). The server then skips the `count(*)` it otherwise runs over the whole filtered table beside every window, and the list pages on "the last window came back full". On a large table the list opens at the speed of one window of rows.
  
  - A view that hides its count but keeps a numbered pager (declares `pagination`) still asks for the total, which its pager needs.
  - A grouped grid, and a list shown in a page region's compact or capped posture, still ask for it.
  - On the declined path no surface prints the rows loaded so far as a record count:
    - the grid footer's summary row prints no 「Count N」, asks the server for no whole-set figure (that query would scan the set the list declined to count), and labels each declared figure (sum, average, …) as over the rows on screen, `Sum (this page)`; once the last window is in, the loaded rows are the set and the footer reads as before;
    - `ListView` never calls `onTotalChange` on the declined path; it calls the new optional `onTotalDeclined()` once per settled load instead, so a host drops a count an earlier view gave it (a page tab's badge gets no number);
    - the record drawer and the record page a declined list opens step ↑ ↓ through the loaded rows with no 「N / M」 counter (the page's `from` state carries `totalUnknown: true` in place of a total).
  
  `sys_audit_log`: every declared list view (`recent`, `writes_only`, `auth_events`, `record_views`, `config_changes`, `all_events`) declares `showRecordCount: false` and no longer declares `pagination`. Setup → Audit log loads as it scrolls, with no "N records" figure and no page numbers; `all_events` loads in windows of the default page size instead of 100. Opening the audit log no longer reads every ledger row for a total (measured at 1.7 s cold on 200k rows on SQLite, with every other request stalled meanwhile; the window itself is a few milliseconds).
  
  The standalone audit page (`/system/audit-log`) pages on the row past its window and never read the total; it now declines it too.
  
  To get the old behaviour on your own view, keep `showRecordCount` unset (or `true`), or declare `pagination`.

### Patch Changes

- 7f4970a: fix(plugin-dashboard): a compare widget dated on a related record's field is served through the dataset's declared date dimension over that path
  
  Clause-②: no
  Metadata-protocol: none
  
  A dataset-bound compare widget (`compareTo`) sends its date window to the dataset query under the filtered field's name. The dataset query answers only declared dimensions, and a dimension name has no dot, so a window on a related record's field, such as `account.founded_at`, was refused with `400 INVALID_FIELD`.
  
  When such a key is in the window, the widget now reads the dataset definition and sends the window under the one declared dimension with `type: 'date'` and `field` equal to that path (for example `{ name: 'account_founded', field: 'account.founded_at', type: 'date' }`). A `compareTo.dimension` that names the window by the path or by that declared name is sent as the declared name. When no declared date dimension covers the path, or two or more do, the key is sent as authored and the dataset query still refuses it. Keys that can be dimension names, such as `close_date`, are never renamed, and widgets whose window has no such key read nothing extra.
  
  To serve a compare widget dated on a related record's field, declare one date dimension over that path on the dataset.
  
  The dataset query's `400 INVALID_FIELD` refusal for a comparison-window date key that cannot be a dimension name no longer says the comparison cannot run unless the date field is a field of the dataset's own object; it names the remedy that exists: declare one date dimension over that field (`type: 'date'`, `field` set to it, any snake_case name, the relationship in the dataset's `include`) and name it in `timeDimensions`, which a dashboard compare widget then does itself. The refusal's code, status and when it fires are unchanged.
- ad15579: fix(plugin-dashboard): the dashboard table widget no longer offers an "Export CSV" download
  
  Clause-②: no
  Metadata-protocol: none
  
  The dataset table and cross-tab widgets drew a download button that built a CSV in the browser. That file skipped the export grant and the export audit entry that list export enforces. The button, its CSV helpers and the `dashboard.exportCsv` label in every locale pack are removed. To take rows out, use list export, which checks the export grant and writes the audit entry. Report exports are unchanged.
- f3d0a9f: fix(dashboard): a global filter bound to a field holding several values is sent as `$contains`, not `=` / `$in`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A dashboard `select` / `lookup` global filter bound to a field that holds several values (`multiple: true` on a select, lookup or user field, or a `multiselect` / `checkboxes` / `tags` field) used to be sent as `field = value`, or `$in` for several values. The server refuses both on such a field: the data query answers `400 INVALID_FILTER`, and the dataset query answers `200` with a count of 0, so the dashboard showed no data. The filter is now sent as `{ field: { $contains: value } }`, and several chosen values as `$or` over one `$contains` each, which the server answers with the matching rows. Single-value fields keep `=` / `$in`.
  
  To know whether the bound field holds several values, the dashboard reads the field's definition before it sends the widget's query:
  
  - `@object-ui/types`: `DataSource` has a new optional member, `getDataset(name, { callerPackage })`. It reads a dataset definition and resolves `null` when no such dataset is served; a failed read rejects.
  - `@object-ui/data-objectstack`: `ObjectStackAdapter.getDataset` reads `GET /api/v1/meta/dataset/:name`, sending the reader's package as `callerPackage`, and caches the answer like the adapter's other metadata reads.
  - `@object-ui/core`: `buildWidgetScopedFilter` takes an optional fifth argument, the operators each bound field takes when it is stored as a JSON column, and lowers a `select` / `lookup` filter on such a field to `$contains`. `boundMemberFilterNames` names the active `select` / `lookup` filters that bind a widget.
  - `@object-ui/plugin-dashboard`: `DashboardRenderer` reads a dataset-bound widget's base object through `getDataset`, and a `provider: 'object'` widget's own object, through `getObjectSchema`. While that read is in flight, a widget that a `select` / `lookup` filter with a value binds draws a skeleton and sends no query. The operators come from `jsonColumnFilterOperators`, the helper the list quick filter and the filter builder use.
  
  A data source without `getDataset`, or a dataset the server does not serve, keeps the `=` / `$in` lowering, and the dashboard logs a console warning that names the filter.
- 6e643cc: feat(plugin-dashboard): a dashboard or report drill opens a centred dialog over the standard list, and a report's chart marks drill
  
  Clause-②: yes (widening) — additive members only, among them the new `PageRegionPostureReset` export of `@object-ui/components`; nothing is removed or renamed
  Metadata-protocol: none
  
  Clicking a number on a dashboard (a chart mark, a metric tile, a table cell) or on a dataset report used to open a full-height side drawer whose table listed every field of the object, with no sort, no filter and no word on which conditions selected the records; a row stacked a second record panel on top. The drill now opens a dialog about 70% wide and 65% tall that dims and blurs nothing behind it, and its body is the standard list the object list page draws (`list-view`): the same row height, column-header sort, filter chips, added columns, record count and column calculations. The drill's conditions (the clicked bucket, the widget's filter, the measure's scope) are the list's own chips and can be changed or removed; a condition no chip can say (a relationship path, an `$or`) still filters the list. The default columns are the record's name, the grouped fields and the measured fields. Nothing done in the dialog is saved, and it writes nothing. A record's name opens the record's full page, whose 「N of M」 stepper walks the drill's rows and whose way back is the dashboard or report; no second panel is stacked. 「Open in list」 is unchanged. On a phone the drill keeps the side drawer, with the same list.
  
  A dataset report's chart marks now drill too: a bar opens the same records as the summary line it stands for.
  
  Additive members: `DrillNavigationValue.openRecord` and the `DrillRecordOrigin` type (`@object-ui/react`), `DrillDownDrawerProps.defaultColumns` (`@object-ui/plugin-dashboard`), `DatasetDrillArgs.fields` (`@object-ui/plugin-report`), `PageRegionPostureReset` (`@object-ui/components`). A renderer without `@object-ui/plugin-list` registered lists the drilled records in the dashboard's data table. A host that gives no `openRecord` (a page block's metric or pivot) opens the drilled record in a dialog, from either body.
  
  Inside a page the drill draws the same standard list: the page region's posture (the compact or capped list a page block draws) is cleared for the drill's dialog by the new `PageRegionPostureReset` (`@object-ui/components`), so a page block's metric or pivot drill shows its chips, its record count and its pager, and no 「View all」 link to a list without the drill's condition. A drill whose filter names no condition any read can carry (a string, a number) lists nothing and says so, instead of listing every record.
- 8a741ab: feat(console): a dashboard is edited on its own page by the people who may design its package, and every card marks the page filters it does not follow
  
  Clause-②: yes (widening) — one new exported function (`dashboardFiltersNotApplied` in `@object-ui/core`), two new optional `DashboardRenderer` props (`onWidgetResize`, `onAddFilter`), and new `@object-ui/i18n` keys (`dashboard.inPageEdit.*`, `dashboard.filters.notApplied`, `dashboard.filters.addFilter`); nothing is removed or renamed
  Metadata-protocol: none
  
  A dashboard page draws an **Edit** button for a workspace admin who may author metadata, on a package Studio lists (the gate of the app's Studio entries). Edit opens the dashboard as stored (never the translated copy the page shows) in an edit state: the header says **Editing**, with **Add card**, **Discard** and **Save**; every card draws a dashed outline and can be dragged to move it, resized from its corner by whole grid tracks (or with the arrow keys on the corner handle) and clicked to select it. The panel at the right is Studio's own dashboard panels, as they stand: a selected card's (its data, its "follow page filters" switches, Remove) and otherwise the dashboard's (label, cards, filters, layout). The filter bar's **Add filter** opens the panel's Filters section. Add card appends a card at the end and selects it.
  
  Save writes where Studio's Customize would and publishes that one item in the same act, so everyone sees the change at once without the app's package being published: into the owning package when it is writable, else into the app's customization package (`<base>.custom`, declaring `overrides: { package, basedOn }`), so an installed app's dashboard is edited too. Opening the edit state writes nothing: the pair is asked of the ensure door, which creates it on first use, at Save only. As with Studio's Customize, an installed app's dashboard is not opened where that door is walled for the caller or the package list gives no installed version to declare the override at. A dashboard with a draft already pending there (a Studio edit not yet published) is not opened for editing, and a save over one writes nothing: that draft is never published on its saver's behalf. Discard drops every change and writes nothing.
  
  Every card, in every mode, carries a small mark naming the page filters that do not reach it ("Not filtered by Region"), asked of the same binding its query is built from (`dashboardFiltersNotApplied` over `resolveBoundField`): a filter the card opts out of, or one whose `targetWidgets` leaves it out (an explicit string binding wins over `targetWidgets`). A card every filter reaches carries none.
- 4034a6d: fix(plugin-dashboard): a record opened from a drill counts and steps through the drill's whole result
  
  Clause-②: yes (widening) — one additive member, `ListViewProps.onFindParamsChange` (`@object-ui/plugin-list`); nothing is removed or renamed
  Metadata-protocol: none
  
  A record opened from a dashboard or report drill showed 「1 of N」 and stepped ↑ ↓ only over the rows the drill's list had drawn on its page, so a drill that matched 40 records and drew 20 let the reader walk 20. The `list-view` page block handed its own `onTotalChange` (the tab badge's count) to the list after the host's, so the drill never heard the count; it now hands the count to both. The list now also reports the query behind the rows it draws (`onFindParamsChange`, a host prop answered where `onRowsChange` answers with rows), and the drill re-issues that query for record ids alone, with the same filter, sort and search, when the count exceeds the rows drawn or the rows drawn are a later page. The record page is handed every record the drill matched, in the drill list's order, up to 1,000, and the count it matched, so its counter says where the record sits in the whole drill and ↑ ↓ walk all of it. A read that fails, a record past the first 1,000, or a result that changed under the list keeps the rows drawn as the step set, as before.
- 896bfc4: fix(plugin-dashboard): a dashboard that declares `gap: 0` is drawn with no gap
  
  Clause-②: no
  Metadata-protocol: none
  
  The dashboard renderer read the declared `gap` as `schema.gap || 4`, so a declared `gap: 0`, which the spec admits (`min(0)`), fell through to the default and widgets an author wanted flush were drawn 1rem apart. It now reads `schema.gap ?? 4`: only an absent `gap` takes the default of 4 (1rem), and a declared zero draws the grid with no gap. The design-mode resize handle, which measures a span from the same gap, uses the declared zero too.
- a386a1d: fix(plugin-dashboard): a dashboard chart widget's value axis prints its measure's percent and currency units
  
  Clause-②: yes
  Metadata-protocol: none
  
  A dataset chart widget's series now carry the format facts of the measure they plot (`format`, `percentScale` and its single currency) as the chart's internal `series[].measureFormat`. The value axis then prints a percent measure as percents (`0.0%` … `36.0%` for a rate in percentage points, which drew `0` … `36` before) and a currency amount with its symbol, as the widget's table prints them. A measure with a per-row currency (`currencyField`) keeps plain numbers. A dimensionless chart that plots several measures carries a format only when they all share it.
  
  Nothing to migrate: no metadata key changes.
- 5e35acf: Clause-②: no
  Metadata-protocol: none
  
  A dashboard tile whose own `filter` names a related record's field through a relationship path (`{ 'parent.order.status': { $ne: 'cancelled' } }`, served by the dataset's `include`) now drills. The drill writes that key as the nested-relation condition the record list serves (`{ parent: { order: { status: { $ne: 'cancelled' } } } }`), the same way it already wrote a relationship-path dimension, on chart, table and cross-tab drills and on the KPI tile's drill alike. Before, the key reached the list as written and the drill dialog showed the list refusing its own query. A path the nested form cannot say exactly (past the three-hop limit, under `$not`, or compared with a `$field` reference) opens the localized "can't be listed from here" notice instead of a refused list (objectstack#40381).
- 6642e7a: Clause-②: yes (widening) — `@object-ui/core` (published) now exports `nestWidgetFilterPaths` with its types `WidgetFilterDrill` and `WidgetFilterPathUnavailableReason`; the exported `DatasetDrillArgs` of `@object-ui/plugin-report` (published) gains `notice?: 'unavailable'`. No accept set narrows.
  Metadata-protocol: none
  
  A dataset-bound report whose own `runtimeFilter` names a related record's field through a relationship path (`{ 'order.account.status': { $ne: 'cancelled' } }`, served by the dataset's `include`) now drills. The drill writes that key as the nested-relation condition the record list serves (`{ order: { account: { status: { $ne: 'cancelled' } } } }`), on table, matrix and chart drills alike, and beside a relationship-path dimension too. Before, the key reached the list as written and the list refused its own query. A path the nested form cannot say exactly (past the three-hop limit, an empty segment, under `$not`, or compared with a `$field` reference) opens the drill dialog on its "can't be listed from here" notice instead of a list, and the browser console names the path (objectstack#40423). A relationship dimension that cannot be resolved, which used to open nothing on a click, now shows the same notice. The drill argument carries this as `notice: 'unavailable'` with no `objectFilter`, and the report page shows the notice rather than a list built from the clicked group alone.
  
  `nestWidgetFilterPaths`, the rewrite the dashboard drill already used, is now exported from `@object-ui/core`, so the dashboard and report drills share one helper. The dashboard drill now reads it from there; its behaviour is unchanged.
- Updated dependencies [2fa5aec]
- Updated dependencies [18cba2c]
- Updated dependencies [1a55571]
- Updated dependencies [c7478b3]
- Updated dependencies [1332e2c]
- Updated dependencies [bcb7e7f]
- Updated dependencies [0296d97]
- Updated dependencies [8236d9b]
- Updated dependencies [1d28405]
- Updated dependencies [b02484e]
- Updated dependencies [7a3f86c]
- Updated dependencies [80ff391]
- Updated dependencies [52a2398]
- Updated dependencies [b503291]
- Updated dependencies [a0b4ecf]
- Updated dependencies [f38a3ca]
- Updated dependencies [5b32625]
- Updated dependencies [d6d9645]
- Updated dependencies [23cefa0]
- Updated dependencies [5f48cb0]
- Updated dependencies [1cbcf46]
- Updated dependencies [6123f2b]
- Updated dependencies [1c05546]
- Updated dependencies [38f702c]
- Updated dependencies [42b4d09]
- Updated dependencies [22e1089]
- Updated dependencies [4ffe9d3]
- Updated dependencies [e606bab]
- Updated dependencies [9670e99]
- Updated dependencies [8455490]
- Updated dependencies [c3fb37a]
- Updated dependencies [c2a3e61]
- Updated dependencies [b38e133]
- Updated dependencies [34f7078]
- Updated dependencies [f796089]
- Updated dependencies [8f49499]
- Updated dependencies [b68f9ae]
- Updated dependencies [2e9e1ac]
- Updated dependencies [c9b3f7a]
- Updated dependencies [8e46424]
- Updated dependencies [8896822]
- Updated dependencies [f4dbcc2]
- Updated dependencies [9c29d73]
- Updated dependencies [74cd5b6]
- Updated dependencies [dc53d4a]
- Updated dependencies [4d5cfa9]
- Updated dependencies [0739dee]
- Updated dependencies [ad15579]
- Updated dependencies [0b539b6]
- Updated dependencies [bb76b8c]
- Updated dependencies [89364b4]
- Updated dependencies [dfc6bbf]
- Updated dependencies [97b9d1e]
- Updated dependencies [0f29688]
- Updated dependencies [5ecf937]
- Updated dependencies [eed422e]
- Updated dependencies [2df9691]
- Updated dependencies [bfd6b6b]
- Updated dependencies [55020c3]
- Updated dependencies [f19e6c6]
- Updated dependencies [feb9b79]
- Updated dependencies [b7d2474]
- Updated dependencies [50f85e9]
- Updated dependencies [6f2bd4f]
- Updated dependencies [99a0e4f]
- Updated dependencies [a9b36ef]
- Updated dependencies [9f352e8]
- Updated dependencies [a8fddca]
- Updated dependencies [c0716ed]
- Updated dependencies [7bd5d28]
- Updated dependencies [cf4d9b2]
- Updated dependencies [fd471d3]
- Updated dependencies [1b2cd80]
- Updated dependencies [d9bc148]
- Updated dependencies [9062756]
- Updated dependencies [c42a045]
- Updated dependencies [d33183a]
- Updated dependencies [d578952]
- Updated dependencies [cdb327f]
- Updated dependencies [6ffa816]
- Updated dependencies [6ffa816]
- Updated dependencies [09ba0c7]
- Updated dependencies [7702f09]
- Updated dependencies [05e0eb8]
- Updated dependencies [b863d2b]
- Updated dependencies [c890070]
- Updated dependencies [e75a528]
- Updated dependencies [5bd7257]
- Updated dependencies [5dd856f]
- Updated dependencies [5dd856f]
- Updated dependencies [58d00db]
- Updated dependencies [3819afe]
- Updated dependencies [be2df75]
- Updated dependencies [61722e9]
- Updated dependencies [f6902e9]
- Updated dependencies [df81f4c]
- Updated dependencies [ed906d5]
- Updated dependencies [3d6dea2]
- Updated dependencies [e6fa510]
- Updated dependencies [99ece3c]
- Updated dependencies [285ad8d]
- Updated dependencies [bfd1049]
- Updated dependencies [2495486]
- Updated dependencies [16a96ac]
- Updated dependencies [6a35635]
- Updated dependencies [9212119]
- Updated dependencies [cda16d4]
- Updated dependencies [9b3227f]
- Updated dependencies [fe75349]
- Updated dependencies [f4de1de]
- Updated dependencies [dab4712]
- Updated dependencies [141a826]
- Updated dependencies [8145424]
- Updated dependencies [53c9575]
- Updated dependencies [83a79e6]
- Updated dependencies [dda665f]
- Updated dependencies [98b3f87]
- Updated dependencies [7411f9b]
- Updated dependencies [e114324]
- Updated dependencies [f71d488]
- Updated dependencies [f44758b]
- Updated dependencies [ccded86]
- Updated dependencies [f7b172f]
- Updated dependencies [a0b01fa]
- Updated dependencies [ec24363]
- Updated dependencies [5d2ce34]
- Updated dependencies [ab04434]
- Updated dependencies [59392ed]
- Updated dependencies [74a15cb]
- Updated dependencies [e01b8be]
- Updated dependencies [238661f]
- Updated dependencies [d96c878]
- Updated dependencies [c99156e]
- Updated dependencies [c8e9bec]
- Updated dependencies [7ee7a61]
- Updated dependencies [72d19c4]
- Updated dependencies [b0c624a]
- Updated dependencies [9b6db73]
- Updated dependencies [1e018d6]
- Updated dependencies [6d86b43]
- Updated dependencies [bae933b]
- Updated dependencies [a3a74f2]
- Updated dependencies [f98f18c]
- Updated dependencies [74d3d83]
- Updated dependencies [401eb44]
- Updated dependencies [29f1280]
- Updated dependencies [eb7ad70]
- Updated dependencies [227a16a]
- Updated dependencies [de25d58]
- Updated dependencies [598a34d]
- Updated dependencies [0585797]
- Updated dependencies [811858c]
- Updated dependencies [fac1e7d]
- Updated dependencies [4609c48]
- Updated dependencies [8500ee7]
- Updated dependencies [a6607c7]
- Updated dependencies [c00be39]
- Updated dependencies [1c87956]
- Updated dependencies [5345905]
- Updated dependencies [fe19096]
- Updated dependencies [4fb7169]
- Updated dependencies [d953558]
- Updated dependencies [af566c2]
- Updated dependencies [f909734]
- Updated dependencies [81f2ff8]
- Updated dependencies [cedc094]
- Updated dependencies [c9b0a23]
- Updated dependencies [f51578e]
- Updated dependencies [6b360ab]
- Updated dependencies [c7174c3]
- Updated dependencies [78f7160]
- Updated dependencies [bb1c55d]
- Updated dependencies [1d7015a]
- Updated dependencies [d7c257e]
- Updated dependencies [40e22f1]
- Updated dependencies [5a68b57]
- Updated dependencies [5dbcc02]
- Updated dependencies [7de1bad]
- Updated dependencies [bc9ace2]
- Updated dependencies [d6be99d]
- Updated dependencies [0a1b69c]
- Updated dependencies [2e07e61]
- Updated dependencies [643fe3b]
- Updated dependencies [0a3dd40]
- Updated dependencies [dea68e9]
- Updated dependencies [b113178]
- Updated dependencies [138faaa]
- Updated dependencies [411fe24]
- Updated dependencies [6b51822]
- Updated dependencies [f3c9d42]
- Updated dependencies [48c732c]
- Updated dependencies [52fb30c]
- Updated dependencies [8807dcb]
- Updated dependencies [8df7bf2]
- Updated dependencies [170ca48]
- Updated dependencies [d33bf5a]
- Updated dependencies [9ed18a5]
- Updated dependencies [ad3d04f]
- Updated dependencies [236c804]
- Updated dependencies [c261a7c]
- Updated dependencies [c261a7c]
- Updated dependencies [58570d8]
- Updated dependencies [76cb366]
- Updated dependencies [32409a9]
- Updated dependencies [f548bdc]
- Updated dependencies [e72f2aa]
- Updated dependencies [9f6f306]
- Updated dependencies [c757e07]
- Updated dependencies [a5a5312]
- Updated dependencies [c1b35c3]
- Updated dependencies [9a98a46]
- Updated dependencies [96b66ca]
- Updated dependencies [8c8ff0f]
- Updated dependencies [27e414b]
- Updated dependencies [eb53d63]
- Updated dependencies [dda5e74]
- Updated dependencies [f2a990b]
- Updated dependencies [035a12c]
- Updated dependencies [33d0169]
- Updated dependencies [a23164e]
- Updated dependencies [f3d0a9f]
- Updated dependencies [6aacad9]
- Updated dependencies [8aed508]
- Updated dependencies [a60740a]
- Updated dependencies [8c5a81e]
- Updated dependencies [43580a3]
- Updated dependencies [cc05e60]
- Updated dependencies [dc10b3b]
- Updated dependencies [dca608a]
- Updated dependencies [baf2678]
- Updated dependencies [13d1e95]
- Updated dependencies [15b7f51]
- Updated dependencies [c297dff]
- Updated dependencies [1cd4762]
- Updated dependencies [81c68b3]
- Updated dependencies [6db1dc2]
- Updated dependencies [9ae874a]
- Updated dependencies [3ae62ac]
- Updated dependencies [6c7c6db]
- Updated dependencies [eebb893]
- Updated dependencies [493ad09]
- Updated dependencies [78437e2]
- Updated dependencies [751e839]
- Updated dependencies [ed4d322]
- Updated dependencies [eb683b8]
- Updated dependencies [3543b51]
- Updated dependencies [4ab2c82]
- Updated dependencies [04f9861]
- Updated dependencies [c30ce97]
- Updated dependencies [c06dac7]
- Updated dependencies [e605773]
- Updated dependencies [0628e08]
- Updated dependencies [713545f]
- Updated dependencies [cbd582f]
- Updated dependencies [031325d]
- Updated dependencies [1705ec9]
- Updated dependencies [b7fe94a]
- Updated dependencies [a2dc858]
- Updated dependencies [a6756a2]
- Updated dependencies [b3bcfef]
- Updated dependencies [aad35e6]
- Updated dependencies [0b2118f]
- Updated dependencies [ad65d82]
- Updated dependencies [71e02ff]
- Updated dependencies [cb5a975]
- Updated dependencies [92e0475]
- Updated dependencies [d12ac84]
- Updated dependencies [5e8e243]
- Updated dependencies [4099ef2]
- Updated dependencies [6a73185]
- Updated dependencies [ad92dfd]
- Updated dependencies [bb89b2d]
- Updated dependencies [8da2b7e]
- Updated dependencies [740720c]
- Updated dependencies [6e643cc]
- Updated dependencies [7c9b22b]
- Updated dependencies [9742142]
- Updated dependencies [f3a8a13]
- Updated dependencies [96b7975]
- Updated dependencies [e8b494a]
- Updated dependencies [bbc7e03]
- Updated dependencies [27895d7]
- Updated dependencies [543585d]
- Updated dependencies [7e89bc6]
- Updated dependencies [70194ff]
- Updated dependencies [42e4096]
- Updated dependencies [a10422d]
- Updated dependencies [1a2a8a9]
- Updated dependencies [24366ff]
- Updated dependencies [f2ef7d8]
- Updated dependencies [0002eaf]
- Updated dependencies [7a5ae65]
- Updated dependencies [17dbea4]
- Updated dependencies [ff60149]
- Updated dependencies [ee651ce]
- Updated dependencies [dad9b55]
- Updated dependencies [d076975]
- Updated dependencies [70d07fd]
- Updated dependencies [73f2cf4]
- Updated dependencies [8a741ab]
- Updated dependencies [60e79ed]
- Updated dependencies [3cf6a44]
- Updated dependencies [561fe12]
- Updated dependencies [5fecc22]
- Updated dependencies [595844b]
- Updated dependencies [6cfa758]
- Updated dependencies [4f19091]
- Updated dependencies [e377918]
- Updated dependencies [f722411]
- Updated dependencies [28588d0]
- Updated dependencies [3b58921]
- Updated dependencies [9c283a1]
- Updated dependencies [c45dd80]
- Updated dependencies [48c5484]
- Updated dependencies [52971ff]
- Updated dependencies [06c3e5a]
- Updated dependencies [2da2979]
- Updated dependencies [cb2d6aa]
- Updated dependencies [d463c46]
- Updated dependencies [ad50d61]
- Updated dependencies [50bfbb8]
- Updated dependencies [f26469a]
- Updated dependencies [7501d0c]
- Updated dependencies [4ef1ea9]
- Updated dependencies [58b513a]
- Updated dependencies [acf3b33]
- Updated dependencies [41dd132]
- Updated dependencies [45ef94e]
- Updated dependencies [d7411fa]
- Updated dependencies [c6075a7]
- Updated dependencies [cd51dbb]
- Updated dependencies [3f568c1]
- Updated dependencies [573a376]
- Updated dependencies [5c2d5cf]
- Updated dependencies [cbc06ff]
- Updated dependencies [43916f3]
- Updated dependencies [f590f3e]
- Updated dependencies [9fa05c6]
- Updated dependencies [ed0edb1]
- Updated dependencies [a10987a]
- Updated dependencies [8f141a2]
- Updated dependencies [d24e4ab]
- Updated dependencies [f66340a]
- Updated dependencies [fed637c]
- Updated dependencies [f77d078]
- Updated dependencies [4997cae]
- Updated dependencies [7e1b2b9]
- Updated dependencies [3110de5]
- Updated dependencies [1948c5f]
- Updated dependencies [0e83fe0]
- Updated dependencies [37c9ccb]
- Updated dependencies [7a7ab47]
- Updated dependencies [c23e556]
- Updated dependencies [08f4bad]
- Updated dependencies [c3a4a30]
- Updated dependencies [70f454a]
- Updated dependencies [9f84e5f]
- Updated dependencies [368deee]
- Updated dependencies [6156fdd]
- Updated dependencies [8644ce7]
- Updated dependencies [0d6589d]
- Updated dependencies [c54aa57]
- Updated dependencies [53257a5]
- Updated dependencies [8aecf6d]
- Updated dependencies [5f741ed]
- Updated dependencies [b4c99b8]
- Updated dependencies [115d387]
- Updated dependencies [e0050ba]
- Updated dependencies [14f4d8f]
- Updated dependencies [8ddadc1]
- Updated dependencies [183ed23]
- Updated dependencies [08bf7d2]
- Updated dependencies [a03bc4e]
- Updated dependencies [a56e1da]
- Updated dependencies [a56e1da]
- Updated dependencies [27ee984]
- Updated dependencies [4d4ec16]
- Updated dependencies [d763ee7]
- Updated dependencies [8018e00]
- Updated dependencies [844218f]
- Updated dependencies [8cce05b]
- Updated dependencies [0d727b7]
- Updated dependencies [ff0d1f1]
- Updated dependencies [1f1cd21]
- Updated dependencies [b1c41e5]
- Updated dependencies [ea1b70a]
- Updated dependencies [10321fa]
- Updated dependencies [021524c]
- Updated dependencies [4f7d6f7]
- Updated dependencies [b848b47]
- Updated dependencies [129e637]
- Updated dependencies [13f5466]
- Updated dependencies [ff6f976]
- Updated dependencies [47ed85d]
- Updated dependencies [0819cab]
- Updated dependencies [97e0f93]
- Updated dependencies [c8d4b90]
- Updated dependencies [00aa574]
- Updated dependencies [69c3dc4]
- Updated dependencies [d95d34f]
- Updated dependencies [76eea0f]
- Updated dependencies [62692b7]
- Updated dependencies [8695703]
- Updated dependencies [84b1e0c]
- Updated dependencies [151e812]
- Updated dependencies [49c6bf3]
- Updated dependencies [4ed453d]
- Updated dependencies [6210a08]
- Updated dependencies [81c1ae9]
- Updated dependencies [51b67f1]
- Updated dependencies [66452df]
- Updated dependencies [4f9a3f8]
- Updated dependencies [00dd362]
- Updated dependencies [1cda7ea]
- Updated dependencies [bac4864]
- Updated dependencies [8c29b81]
- Updated dependencies [a68b475]
- Updated dependencies [c75453e]
- Updated dependencies [1e96009]
- Updated dependencies [4fb03eb]
- Updated dependencies [ff04943]
- Updated dependencies [ab91323]
- Updated dependencies [fbb62e1]
- Updated dependencies [43ae80e]
- Updated dependencies [5078f2f]
- Updated dependencies [57445a6]
- Updated dependencies [01967c3]
- Updated dependencies [0212714]
- Updated dependencies [15d2766]
- Updated dependencies [5078f2f]
- Updated dependencies [1f3e9f6]
- Updated dependencies [8b1841f]
- Updated dependencies [012f0a1]
- Updated dependencies [dedc16c]
- Updated dependencies [305fe60]
- Updated dependencies [227e952]
- Updated dependencies [e91149e]
- Updated dependencies [422df61]
- Updated dependencies [06c1f54]
- Updated dependencies [489d9fe]
- Updated dependencies [c349576]
- Updated dependencies [706c8c6]
- Updated dependencies [c063734]
- Updated dependencies [c0dd417]
- Updated dependencies [0439a04]
- Updated dependencies [517e415]
- Updated dependencies [0f2778c]
- Updated dependencies [5bf7242]
- Updated dependencies [f92d271]
- Updated dependencies [6ddb97b]
- Updated dependencies [2af9729]
- Updated dependencies [adb65d1]
- Updated dependencies [adb65d1]
- Updated dependencies [adb65d1]
- Updated dependencies [e68d23b]
- Updated dependencies [fce6f78]
- Updated dependencies [3d4f423]
- Updated dependencies [d7f299c]
- Updated dependencies [f9fda2a]
- Updated dependencies [91138ec]
- Updated dependencies [9981f27]
- Updated dependencies [87af66e]
- Updated dependencies [3801775]
- Updated dependencies [40570d6]
- Updated dependencies [3c617a2]
- Updated dependencies [f42afe7]
- Updated dependencies [f339060]
- Updated dependencies [40914bd]
- Updated dependencies [2a6f26a]
- Updated dependencies [ddd5941]
- Updated dependencies [b7dee0e]
- Updated dependencies [68250f6]
- Updated dependencies [6161010]
- Updated dependencies [fd462c5]
- Updated dependencies [d15e439]
- Updated dependencies [6831e04]
- Updated dependencies [efaafe3]
- Updated dependencies [875ae40]
- Updated dependencies [1de73c0]
- Updated dependencies [8316d3d]
- Updated dependencies [da50177]
- Updated dependencies [6cc6177]
- Updated dependencies [fe0473d]
- Updated dependencies [7e9c50c]
- Updated dependencies [6f82fd0]
- Updated dependencies [5cf9941]
- Updated dependencies [5cf9941]
- Updated dependencies [5f34d65]
- Updated dependencies [8fe4eaf]
- Updated dependencies [204356a]
- Updated dependencies [59571b2]
- Updated dependencies [84a27e7]
- Updated dependencies [7939732]
- Updated dependencies [0ad44a3]
- Updated dependencies [c94191d]
- Updated dependencies [dbc1765]
- Updated dependencies [ebac615]
- Updated dependencies [2d18ba8]
- Updated dependencies [6361b99]
- Updated dependencies [c2f8bff]
- Updated dependencies [d58bf7a]
- Updated dependencies [dbe0716]
- Updated dependencies [3550665]
- Updated dependencies [98b17fe]
- Updated dependencies [148c6eb]
- Updated dependencies [68b2430]
- Updated dependencies [bebc2cf]
- Updated dependencies [ffa9559]
- Updated dependencies [bbb4ad3]
- Updated dependencies [8d60333]
- Updated dependencies [db46566]
- Updated dependencies [276174a]
- Updated dependencies [0a71cde]
- Updated dependencies [c279520]
- Updated dependencies [c279520]
- Updated dependencies [c385d3b]
- Updated dependencies [038ccf5]
- Updated dependencies [2776e88]
- Updated dependencies [c3da753]
- Updated dependencies [4e10d4b]
- Updated dependencies [4111380]
- Updated dependencies [061e342]
- Updated dependencies [9a65a48]
- Updated dependencies [079edad]
- Updated dependencies [9b99640]
- Updated dependencies [712df42]
- Updated dependencies [33a0d4f]
- Updated dependencies [083e040]
- Updated dependencies [c2bfa3e]
- Updated dependencies [579b857]
- Updated dependencies [68aa1be]
- Updated dependencies [d92684a]
- Updated dependencies [50b4bf8]
- Updated dependencies [3eb778d]
- Updated dependencies [91875c7]
- Updated dependencies [1bc265f]
- Updated dependencies [39fafc0]
- Updated dependencies [c573d28]
- Updated dependencies [ee2ffca]
- Updated dependencies [b1490f2]
- Updated dependencies [44ccf94]
- Updated dependencies [1dbf19a]
- Updated dependencies [7d6742a]
- Updated dependencies [14badad]
- Updated dependencies [f4d6bc5]
- Updated dependencies [6e8f663]
- Updated dependencies [6e8f663]
- Updated dependencies [3e87d7b]
- Updated dependencies [f07d63a]
- Updated dependencies [709a087]
- Updated dependencies [fd9ac00]
- Updated dependencies [54dc93a]
- Updated dependencies [3c53b85]
- Updated dependencies [56c9cae]
- Updated dependencies [eb03564]
- Updated dependencies [5df10ec]
- Updated dependencies [2980483]
- Updated dependencies [1028438]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [7b68db9]
- Updated dependencies [5064289]
- Updated dependencies [67d87f3]
- Updated dependencies [c826e8a]
- Updated dependencies [8fbae19]
- Updated dependencies [e50ab8f]
- Updated dependencies [21ad7c5]
- Updated dependencies [d2caaec]
- Updated dependencies [0a3ea67]
- Updated dependencies [319b06f]
- Updated dependencies [b620c4b]
- Updated dependencies [7870900]
- Updated dependencies [1f97fce]
- Updated dependencies [8361dfc]
- Updated dependencies [3ffa92d]
- Updated dependencies [0b87f12]
- Updated dependencies [2db5c6c]
- Updated dependencies [9609c13]
- Updated dependencies [4af32b9]
- Updated dependencies [cd10d6a]
- Updated dependencies [3df181b]
- Updated dependencies [bb13a30]
- Updated dependencies [da08375]
- Updated dependencies [32dc5d8]
- Updated dependencies [b316afa]
- Updated dependencies [d1139f9]
- Updated dependencies [8b47659]
- Updated dependencies [86ce7a3]
- Updated dependencies [d769237]
- Updated dependencies [ce51400]
- Updated dependencies [d528ebc]
- Updated dependencies [49c09ed]
- Updated dependencies [fea0712]
- Updated dependencies [9cbb41b]
- Updated dependencies [ccdfe62]
- Updated dependencies [7e4df28]
- Updated dependencies [eec2bc3]
- Updated dependencies [08a1a89]
- Updated dependencies [8db60b1]
- Updated dependencies [3d1de0b]
- Updated dependencies [f9c6f92]
- Updated dependencies [a145e24]
- Updated dependencies [d59478f]
- Updated dependencies [6e2a8f2]
- Updated dependencies [a7f7f3f]
- Updated dependencies [7b90456]
- Updated dependencies [34daac1]
- Updated dependencies [03f39cc]
- Updated dependencies [03f39cc]
- Updated dependencies [898b056]
- Updated dependencies [887f4de]
- Updated dependencies [9603893]
- Updated dependencies [9da8804]
- Updated dependencies [cf4d9b2]
- Updated dependencies [216524a]
- Updated dependencies [bc31d45]
- Updated dependencies [d9c5f45]
- Updated dependencies [c665d05]
- Updated dependencies [d95948d]
- Updated dependencies [ea82c96]
- Updated dependencies [0124851]
- Updated dependencies [d994002]
- Updated dependencies [7971d24]
- Updated dependencies [a549983]
- Updated dependencies [3fbcce2]
- Updated dependencies [ba2d960]
- Updated dependencies [945334e]
- Updated dependencies [4fd11b9]
- Updated dependencies [28c2fe8]
- Updated dependencies [714124a]
- Updated dependencies [b29b77a]
- Updated dependencies [f4d02e6]
- Updated dependencies [f19ee34]
- Updated dependencies [91fc398]
- Updated dependencies [c1fb1fe]
- Updated dependencies [dee7531]
- Updated dependencies [a5fe764]
- Updated dependencies [d042837]
- Updated dependencies [af457fe]
- Updated dependencies [c35318c]
- Updated dependencies [babd67f]
- Updated dependencies [62eecbc]
- Updated dependencies [e542b7b]
- Updated dependencies [0d68ce2]
- Updated dependencies [4b57756]
- Updated dependencies [0346b57]
- Updated dependencies [f13adae]
- Updated dependencies [e6b424b]
- Updated dependencies [8338d07]
- Updated dependencies [58695bb]
- Updated dependencies [94b3463]
- Updated dependencies [5704d13]
- Updated dependencies [d316627]
- Updated dependencies [f576dee]
- Updated dependencies [643519b]
- Updated dependencies [e130fd4]
- Updated dependencies [9e0ca91]
- Updated dependencies [3872243]
- Updated dependencies [147f389]
- Updated dependencies [d7d4605]
- Updated dependencies [0b30bb6]
- Updated dependencies [c8b1dbb]
- Updated dependencies [f950e92]
- Updated dependencies [fc198b2]
- Updated dependencies [44d0f88]
- Updated dependencies [d38006b]
- Updated dependencies [1095535]
- Updated dependencies [dbf6d27]
- Updated dependencies [951cd61]
- Updated dependencies [c69722e]
- Updated dependencies [51a31e0]
- Updated dependencies [aca32d2]
- Updated dependencies [7f72b49]
- Updated dependencies [a294369]
- Updated dependencies [3af1b4b]
- Updated dependencies [301a378]
- Updated dependencies [b9292dd]
- Updated dependencies [d79520c]
- Updated dependencies [d78a817]
- Updated dependencies [4374517]
- Updated dependencies [fb32a1c]
- Updated dependencies [84d209d]
- Updated dependencies [77d1564]
- Updated dependencies [444dce6]
- Updated dependencies [1a3eb7f]
- Updated dependencies [1fe9c62]
- Updated dependencies [1f92981]
- Updated dependencies [dc4a2cd]
- Updated dependencies [93e0354]
- Updated dependencies [ee43199]
- Updated dependencies [3dfffef]
- Updated dependencies [cef9a80]
- Updated dependencies [f7c791f]
- Updated dependencies [53ca731]
- Updated dependencies [3818f27]
- Updated dependencies [06d5dff]
- Updated dependencies [0c45d66]
- Updated dependencies [b98173c]
- Updated dependencies [c19307a]
- Updated dependencies [b706ec6]
- Updated dependencies [1f95c61]
- Updated dependencies [1e0063f]
- Updated dependencies [1536c07]
- Updated dependencies [08255e0]
- Updated dependencies [93a189f]
- Updated dependencies [69061e8]
- Updated dependencies [599a005]
- Updated dependencies [6a3e3ac]
- Updated dependencies [1a66d75]
- Updated dependencies [2b06762]
- Updated dependencies [f32b7d6]
- Updated dependencies [724b369]
- Updated dependencies [9743edf]
- Updated dependencies [c9ea363]
- Updated dependencies [8c023b2]
- Updated dependencies [cf90b4b]
- Updated dependencies [1b8349f]
- Updated dependencies [291563f]
- Updated dependencies [d07ece7]
- Updated dependencies [6b2e596]
- Updated dependencies [c99c8a5]
- Updated dependencies [ad4984f]
- Updated dependencies [37a2151]
- Updated dependencies [5c00c57]
- Updated dependencies [f00ab66]
- Updated dependencies [eb947b6]
- Updated dependencies [bb2c500]
- Updated dependencies [05e97de]
- Updated dependencies [531d132]
- Updated dependencies [91954d3]
- Updated dependencies [31a291a]
- Updated dependencies [dee265e]
- Updated dependencies [6aa7b9f]
- Updated dependencies [bc67b32]
- Updated dependencies [d7ac4ab]
- Updated dependencies [4868231]
- Updated dependencies [5c2a41a]
- Updated dependencies [79d7153]
- Updated dependencies [726956e]
- Updated dependencies [801dda1]
- Updated dependencies [9e6a192]
- Updated dependencies [bbc6411]
- Updated dependencies [c335a23]
- Updated dependencies [64188fb]
- Updated dependencies [3787cb6]
- Updated dependencies [526d87e]
- Updated dependencies [8f241d4]
- Updated dependencies [d6508b1]
- Updated dependencies [91d5e9b]
- Updated dependencies [09a1d7b]
- Updated dependencies [3c0e8b4]
- Updated dependencies [4494911]
- Updated dependencies [5f55f96]
- Updated dependencies [54e71e9]
- Updated dependencies [3e83ef2]
- Updated dependencies [6477f39]
- Updated dependencies [0b9a11b]
- Updated dependencies [e57fb78]
- Updated dependencies [d582996]
- Updated dependencies [44cf0fc]
- Updated dependencies [e15e96e]
- Updated dependencies [4b7826d]
- Updated dependencies [42bf4c9]
- Updated dependencies [c8bfac1]
- Updated dependencies [f61773f]
- Updated dependencies [d11b7fd]
- Updated dependencies [1177710]
- Updated dependencies [789893a]
- Updated dependencies [8d081ed]
- Updated dependencies [259cc46]
- Updated dependencies [fcfe54b]
- Updated dependencies [b92c9b8]
- Updated dependencies [ec3df88]
- Updated dependencies [c0724ea]
- Updated dependencies [14de0ff]
- Updated dependencies [347998b]
- Updated dependencies [5796b9b]
- Updated dependencies [6e07cd8]
- Updated dependencies [458575c]
- Updated dependencies [fcdb79d]
- Updated dependencies [fb26c1c]
- Updated dependencies [9979315]
- Updated dependencies [6e9dd28]
- Updated dependencies [73bb48c]
- Updated dependencies [8fdb82a]
- Updated dependencies [538565c]
- Updated dependencies [7642f26]
- Updated dependencies [2475dac]
- Updated dependencies [1224c54]
- Updated dependencies [b88d069]
- Updated dependencies [ef4e8c5]
- Updated dependencies [c9a2c40]
- Updated dependencies [2affdcd]
- Updated dependencies [cadf919]
- Updated dependencies [715cb7f]
- Updated dependencies [0632f7e]
- Updated dependencies [7017e4e]
- Updated dependencies [8e8b136]
- Updated dependencies [38dc0b5]
- Updated dependencies [8b98deb]
- Updated dependencies [40bc109]
- Updated dependencies [c5e4900]
- Updated dependencies [aa37e2d]
- Updated dependencies [2f640d9]
- Updated dependencies [b9be251]
- Updated dependencies [ec852d7]
- Updated dependencies [b37e2a0]
- Updated dependencies [b4fe7d7]
- Updated dependencies [b8b7727]
- Updated dependencies [9d033b7]
- Updated dependencies [43b0afa]
- Updated dependencies [3d1482a]
- Updated dependencies [04c6bb7]
- Updated dependencies [7e7f128]
- Updated dependencies [c8bd98f]
- Updated dependencies [ac67006]
- Updated dependencies [b1df2c9]
- Updated dependencies [1265a30]
- Updated dependencies [4bdc776]
- Updated dependencies [a817739]
- Updated dependencies [478d982]
- Updated dependencies [111b057]
- Updated dependencies [28ed967]
- Updated dependencies [d89b4a4]
- Updated dependencies [b0478d0]
- Updated dependencies [adfb29e]
- Updated dependencies [51ec127]
- Updated dependencies [10023a6]
- Updated dependencies [e913b3b]
- Updated dependencies [14fce1d]
- Updated dependencies [b9183ea]
- Updated dependencies [08f57e2]
- Updated dependencies [3591ecf]
- Updated dependencies [6eb313c]
- Updated dependencies [04bd17a]
- Updated dependencies [c385d91]
- Updated dependencies [e4ac351]
- Updated dependencies [4e8b349]
- Updated dependencies [e5d395d]
- Updated dependencies [39f28e8]
- Updated dependencies [a7886d3]
- Updated dependencies [7b7b4c0]
- Updated dependencies [81c37c2]
- Updated dependencies [9804d81]
- Updated dependencies [af545ea]
- Updated dependencies [d4e6020]
- Updated dependencies [296c0e9]
- Updated dependencies [860fa47]
- Updated dependencies [01503f8]
- Updated dependencies [95469b0]
- Updated dependencies [eb7cce2]
- Updated dependencies [5d570e0]
- Updated dependencies [cf4d9b2]
- Updated dependencies [784e769]
- Updated dependencies [1602a49]
- Updated dependencies [a660413]
- Updated dependencies [57bffa6]
- Updated dependencies [cf323ff]
- Updated dependencies [59afb6c]
- Updated dependencies [af29db1]
- Updated dependencies [40b59f0]
- Updated dependencies [03e32b3]
- Updated dependencies [33a4274]
- Updated dependencies [b82e007]
- Updated dependencies [48f8bd4]
- Updated dependencies [c39a23b]
- Updated dependencies [3fd287b]
- Updated dependencies [04a5aaf]
- Updated dependencies [c0f7d0e]
- Updated dependencies [5c80f89]
- Updated dependencies [00347b5]
- Updated dependencies [b4077a5]
- Updated dependencies [2c9ddde]
- Updated dependencies [b5b76c3]
- Updated dependencies [6642e7a]
- Updated dependencies [58c5982]
- Updated dependencies [92fef93]
- Updated dependencies [7692477]
- Updated dependencies [1fa1195]
- Updated dependencies [809c0d5]
- Updated dependencies [0ef4264]
- Updated dependencies [727ac98]
- Updated dependencies [5e48ee7]
- Updated dependencies [bc3a0ac]
- Updated dependencies [a071255]
- Updated dependencies [01e2725]
- Updated dependencies [a5e49ac]
- Updated dependencies [5d8d69d]
- Updated dependencies [b89f1b5]
- Updated dependencies [da7c559]
- Updated dependencies [e8740c5]
- Updated dependencies [66c854d]
- Updated dependencies [4a1e898]
- Updated dependencies [793e077]
- Updated dependencies [5baf187]
- Updated dependencies [98a4b0c]
- Updated dependencies [372ce7c]
- Updated dependencies [398a798]
- Updated dependencies [3aa008d]
- Updated dependencies [57357ab]
- Updated dependencies [04eba3d]
- Updated dependencies [69dd4b0]
- Updated dependencies [fd06b7a]
- Updated dependencies [69dd4b0]
- Updated dependencies [7d3b8d6]
- Updated dependencies [15f8357]
- Updated dependencies [378c955]
- Updated dependencies [56fa31b]
- Updated dependencies [babd660]
- Updated dependencies [0defe10]
- Updated dependencies [5fbb899]
- Updated dependencies [7d50dc8]
- Updated dependencies [425b0ab]
- Updated dependencies [595e9cb]
- Updated dependencies [20d025f]
- Updated dependencies [64b278e]
- Updated dependencies [695b9db]
- Updated dependencies [39e9a82]
- Updated dependencies [9c5fb3e]
- Updated dependencies [dabe860]
- Updated dependencies [5a0bb8d]
- Updated dependencies [abb5449]
- Updated dependencies [d5be690]
- Updated dependencies [d280de9]
- Updated dependencies [f9dd033]
- Updated dependencies [6296909]
- Updated dependencies [660e7cd]
  - @objectstack/spec@19.0.0
  - @object-ui/i18n@19.0.0
  - @object-ui/fields@19.0.0
  - @object-ui/types@19.0.0
  - @object-ui/core@19.0.0
  - @object-ui/components@19.0.0
  - @object-ui/react@19.0.0
  - @object-ui/permissions@19.0.0

## 18.6.0

### Patch Changes

- 4443014: fix(charts): the default categorical palette has ten distinct theme colours, so a pie or donut with six to ten slices no longer repeats a colour
  
  Clause-②: no
  Metadata-protocol: none
  
  The theme stylesheets (`@object-ui/components` and the Console) now define `--chart-6` to `--chart-10` beside `--chart-1` to `--chart-5`, in light and dark, with matching `--color-chart-N` aliases. The chart fallback palette (`AdvancedChartImpl`) and the dashboard relay palette (`DashboardRenderer`, `DashboardGridLayout`) read all ten. Before, they read five and cycled, so slice six took slice one's colour and the legend could not tell them apart. An authored `colors` palette still wins over the default. Apps generated by the `objectui` CLI declare the same ten tokens in their stylesheet, and the `responsiveStyles` lint (`style-unknown-token`) accepts `var(--chart-6)` to `var(--chart-10)`.
- 6d2db1d: fix(dashboard): a drill on a dimension across a relationship lists its records, and a failed drill says so in the viewer's language
  
  Clause-②: no
  Metadata-protocol: none
  
  A dataset dimension can read a field of a related object (`crm_account.owner_id`). Clicking such a bucket in a dashboard widget or a report built a drill filter on the dotted path itself, which the data API refuses with `INVALID_FIELD` / 400, and the drill drawer then printed that English developer message to the viewer.
  
  - **The drill resolves the relationship first.** `resolveDatasetDrillFilter` (`@object-ui/core`) reads the related object's ids matching the clicked value through the surface's own data source, as the viewer, and filters the base object on the relationship field: `{ crm_account: { $in: [...] } }`. A path of up to three hops (ADR-0071's limit) is read innermost first, one read per hop, and dimensions that share a hop are read together. A bucket with no relationship path drills exactly as before, with nothing extra read.
  - **No drill rather than a wrong list.** A path past three hops offers no drill. A relationship the object does not declare as a single-valued lookup, the empty bucket of a relationship dimension, and more than 200 related records at a hop open the drawer on a localized notice instead of a list. The id list is never truncated. A report emits no drill in those cases and logs why.
  - **The drawer speaks to the viewer.** When the drawer's list read fails, it shows a localized sentence (`dashboard.drillFailed`) instead of the server's message. New keys `dashboard.drillTooMany`, `dashboard.drillUnavailable` and `dashboard.drillFailed` are in every built-in locale.
  - `buildDatasetDrillFilter` now refuses a relationship-path dimension with a `FilterOperatorError` instead of writing a dotted key, and takes the resolved conditions as an optional sixth argument.
- Updated dependencies [e53e02e]
- Updated dependencies [1f923d7]
- Updated dependencies [64c4285]
- Updated dependencies [0e2ead3]
- Updated dependencies [b1efa37]
- Updated dependencies [ffa6db1]
- Updated dependencies [c493adb]
- Updated dependencies [84e6bbb]
- Updated dependencies [69783b7]
- Updated dependencies [bb17350]
- Updated dependencies [3372da0]
- Updated dependencies [a061708]
- Updated dependencies [c59198f]
- Updated dependencies [fb3d1ff]
- Updated dependencies [2068e03]
- Updated dependencies [5c7e448]
- Updated dependencies [de3538c]
- Updated dependencies [5326028]
- Updated dependencies [f7b2d02]
- Updated dependencies [bb3c163]
- Updated dependencies [d635555]
- Updated dependencies [0ac112f]
- Updated dependencies [c934631]
- Updated dependencies [b019048]
- Updated dependencies [63e47fe]
- Updated dependencies [b005638]
- Updated dependencies [a78781a]
- Updated dependencies [e5c2d76]
- Updated dependencies [db3bbd3]
- Updated dependencies [9f32c0f]
- Updated dependencies [109a903]
- Updated dependencies [2539ad9]
- Updated dependencies [98a4449]
- Updated dependencies [fdfccbf]
- Updated dependencies [fa1fb6f]
- Updated dependencies [d10f652]
- Updated dependencies [ba03d5e]
- Updated dependencies [3e49033]
- Updated dependencies [1078c73]
- Updated dependencies [6091b64]
- Updated dependencies [61ded62]
- Updated dependencies [75ab117]
- Updated dependencies [071323e]
- Updated dependencies [39fa82b]
- Updated dependencies [41ff7c3]
- Updated dependencies [aab8b31]
- Updated dependencies [e0670b9]
- Updated dependencies [50d655f]
- Updated dependencies [3a08833]
- Updated dependencies [0e2e4f5]
- Updated dependencies [b4eea88]
- Updated dependencies [bef80d3]
- Updated dependencies [e0670b9]
- Updated dependencies [8436f67]
- Updated dependencies [9e6fee1]
- Updated dependencies [52ec26f]
- Updated dependencies [c2cabce]
- Updated dependencies [4c0cf65]
- Updated dependencies [31eb2ae]
- Updated dependencies [6fb3d0c]
- Updated dependencies [2c296cf]
- Updated dependencies [fa9d695]
- Updated dependencies [d9c4b62]
- Updated dependencies [8c6ddc5]
- Updated dependencies [5a75579]
- Updated dependencies [1bf90a0]
- Updated dependencies [27c0b20]
- Updated dependencies [6a7403b]
- Updated dependencies [04e7b90]
- Updated dependencies [3b1307e]
- Updated dependencies [842637a]
- Updated dependencies [227ae36]
- Updated dependencies [1177058]
- Updated dependencies [dc54c60]
- Updated dependencies [a8e794f]
- Updated dependencies [d57d6ee]
- Updated dependencies [bdd5176]
- Updated dependencies [22bf910]
- Updated dependencies [2b267b7]
- Updated dependencies [371e5f1]
- Updated dependencies [11e0441]
- Updated dependencies [f23c71e]
- Updated dependencies [4240719]
- Updated dependencies [6302c2c]
- Updated dependencies [7b3e955]
- Updated dependencies [518baca]
- Updated dependencies [066177b]
- Updated dependencies [6c7d730]
- Updated dependencies [ddab49d]
- Updated dependencies [1538596]
- Updated dependencies [21d84a8]
- Updated dependencies [4fb8790]
- Updated dependencies [b86331d]
- Updated dependencies [a1082f3]
- Updated dependencies [f02f4f6]
- Updated dependencies [e2d3514]
- Updated dependencies [e95210d]
- Updated dependencies [26cab15]
- Updated dependencies [e9f65a3]
- Updated dependencies [13c62a6]
- Updated dependencies [77b42a1]
- Updated dependencies [4db3750]
- Updated dependencies [2e29287]
- Updated dependencies [8bc0808]
- Updated dependencies [e61af97]
- Updated dependencies [b1da9f5]
- Updated dependencies [a931063]
- Updated dependencies [14619f5]
- Updated dependencies [e47c1cb]
- Updated dependencies [758bbe7]
- Updated dependencies [99bd220]
- Updated dependencies [13057ce]
- Updated dependencies [a8aa6ab]
- Updated dependencies [9cf74ae]
- Updated dependencies [81ea504]
- Updated dependencies [c81f498]
- Updated dependencies [4bdbdac]
- Updated dependencies [3bbda33]
- Updated dependencies [d656d62]
- Updated dependencies [6c1f9b3]
- Updated dependencies [e05445e]
- Updated dependencies [90f2b1c]
- Updated dependencies [b633afe]
- Updated dependencies [0584eb5]
- Updated dependencies [94c9491]
- Updated dependencies [fff0ad0]
- Updated dependencies [65ec3c5]
- Updated dependencies [4aeeca5]
- Updated dependencies [aa0fde3]
- Updated dependencies [421f180]
- Updated dependencies [2fcc9cf]
- Updated dependencies [7b7272f]
- Updated dependencies [cb7d514]
- Updated dependencies [743308b]
- Updated dependencies [97cd541]
- Updated dependencies [2487242]
- Updated dependencies [4443014]
- Updated dependencies [343c49c]
- Updated dependencies [6d2db1d]
- Updated dependencies [92a5cac]
- Updated dependencies [db1a05c]
- Updated dependencies [d4b2a75]
- Updated dependencies [ad9b74b]
- Updated dependencies [3c535ee]
- Updated dependencies [59defa0]
- Updated dependencies [e2a4c66]
- Updated dependencies [c37e47a]
- Updated dependencies [a6c2b83]
- Updated dependencies [1354d2a]
- Updated dependencies [a2bb7d5]
  - @object-ui/i18n@18.6.0
  - @objectstack/spec@18.6.0
  - @object-ui/core@18.6.0
  - @object-ui/types@18.6.0
  - @object-ui/components@18.6.0
  - @object-ui/fields@18.6.0
  - @object-ui/permissions@18.6.0
  - @object-ui/react@18.6.0

## 18.5.0

### Patch Changes

- 68972cd: fix(plugin-dashboard): drill-down and auto-derived table columns head each column with the field's own label and leave out hidden fields
  
  Clause-②: no
  Metadata-protocol: none
  
  A dashboard drill-down drawer that names no columns derives them from the object. Its headers used to fall back to the humanized field key, so a field whose label was written only on the field (no translation bundle entry) showed an English, key-made header, and fields the object declares `hidden: true` were listed as columns. Headers now resolve as list views resolve them: a translation bundle entry first, then the field's declared `label` (an inline locale map is picked in the UI language), then the humanized key. Auto-derived columns skip `hidden: true` fields. An explicit `columns` list is never filtered, and a header written on a column still wins; a column listed only by its key, as a string or as a drill column, falls back to the field's label the same way an auto-derived one does.
- Updated dependencies [f229dfd]
- Updated dependencies [322ded7]
- Updated dependencies [f4cafd5]
- Updated dependencies [c747cf0]
- Updated dependencies [30e364e]
- Updated dependencies [f530d25]
- Updated dependencies [605d712]
- Updated dependencies [f31f784]
- Updated dependencies [7ffbb1a]
- Updated dependencies [89d7bef]
- Updated dependencies [51ceb43]
- Updated dependencies [d635599]
- Updated dependencies [548f8ff]
- Updated dependencies [16e3486]
- Updated dependencies [d38ceba]
- Updated dependencies [6538ba4]
- Updated dependencies [9673030]
- Updated dependencies [84c66d3]
- Updated dependencies [6c5d31f]
- Updated dependencies [f5121e8]
- Updated dependencies [b462444]
- Updated dependencies [82838e8]
- Updated dependencies [61ed314]
- Updated dependencies [40c73a8]
- Updated dependencies [2c98485]
- Updated dependencies [ba32e79]
- Updated dependencies [9317833]
- Updated dependencies [8ed2b89]
- Updated dependencies [1f8ce6e]
- Updated dependencies [c312b26]
- Updated dependencies [a9da547]
- Updated dependencies [5b2ec82]
- Updated dependencies [3e19223]
- Updated dependencies [1b878e7]
- Updated dependencies [6482c08]
- Updated dependencies [6222ecb]
- Updated dependencies [4c32b96]
- Updated dependencies [12d090d]
- Updated dependencies [728be58]
- Updated dependencies [1fd5d8a]
- Updated dependencies [26b5994]
- Updated dependencies [0ba30eb]
- Updated dependencies [27d042f]
- Updated dependencies [4dbcbdd]
- Updated dependencies [09da8c7]
- Updated dependencies [53f5a4c]
- Updated dependencies [d574341]
- Updated dependencies [bc50d11]
- Updated dependencies [de476f1]
- Updated dependencies [0be91f0]
- Updated dependencies [df9fe94]
- Updated dependencies [8f9eb3d]
- Updated dependencies [1da43fe]
- Updated dependencies [6ff3eee]
- Updated dependencies [8b53cc8]
- Updated dependencies [b392ff7]
- Updated dependencies [489ef5f]
- Updated dependencies [020ce3d]
- Updated dependencies [ee627c6]
- Updated dependencies [6446935]
- Updated dependencies [53b3544]
- Updated dependencies [3cbf1f2]
- Updated dependencies [89defde]
- Updated dependencies [f06f064]
- Updated dependencies [06e53a7]
- Updated dependencies [5604aeb]
- Updated dependencies [f64c0f9]
- Updated dependencies [dd291b8]
- Updated dependencies [e997113]
- Updated dependencies [615c67f]
- Updated dependencies [67274ac]
  - @objectstack/spec@18.5.0
  - @object-ui/i18n@18.5.0
  - @object-ui/fields@18.5.0
  - @object-ui/components@18.5.0
  - @object-ui/react@18.5.0
  - @object-ui/core@18.5.0
  - @object-ui/permissions@18.5.0
  - @object-ui/types@18.5.0

## 18.4.0

### Patch Changes

- 48b3ae6: refactor(plugin-dashboard)!: retire five zero-consumer exports (the config panel's defaults table and hook, the retired-node tombstone and its report and reset helpers)
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (runtime-export-retired @object-ui/plugin-dashboard#CONFIG_PANEL_DEFAULT_TRANSLATIONS, @object-ui/plugin-dashboard#useConfigPanelTranslation, @object-ui/plugin-dashboard#RetiredDashboardNodeTombstone, @object-ui/plugin-dashboard#reportRetiredDashboardNodeType, @object-ui/plugin-dashboard#resetRetiredDashboardNodeTypeReports) the retired operands are a provider-less English defaults table, the translation hook that reads it, the React widget that refuses a retired dashboard node type and its two console-report helpers; nothing in the workspace or in hotcrm imports any of them from the package entry, and no packages/spec schema, registered node type, conversion surface or stored shape names them, so there is nothing for `objectstack migrate meta` to rewrite -->
  
  **BREAKING** for a host that imports any of these five names from `@object-ui/plugin-dashboard`. None had an importer anywhere in the workspace or in hotcrm, so the Console and every `@object-ui/*` package are unaffected. Every module stays in the package: the config panels keep using the hook and its table, and the package still registers the tombstone for every retired dashboard node type, so an authored `view:dashboard` is refused by name exactly as before. Only the entry stops publishing them. `RETIRED_DASHBOARD_NODE_TYPES`, `ConfigPanelTranslate`, `DashboardMetricNodeSchema`, the three `WidgetDataset*` types and every component stay exported unchanged.
  
  What leaves, and what to write instead (none has a replacement export):
  
  - FROM `CONFIG_PANEL_DEFAULT_TRANSLATIONS`, `useConfigPanelTranslation` TO no replacement: `DashboardConfigPanel` and `WidgetConfigPanel` translate their own labels; mount an `I18nProvider` to change them.
  - FROM `RetiredDashboardNodeTombstone` TO no replacement: the package registers it under every key of `RETIRED_DASHBOARD_NODE_TYPES` itself, so rendering a retired node through `SchemaRenderer` still shows the refusal.
  - FROM `reportRetiredDashboardNodeType`, `resetRetiredDashboardNodeTypeReports` TO no replacement: the tombstone reports on its own, once per retired type; read the migration text from `RETIRED_DASHBOARD_NODE_TYPES`.
- 14c67d4: feat(plugin-dashboard): a dataset-bound KPI tile opens the records behind its number
  
  Clause-②: no
  Metadata-protocol: none
  
  A dashboard metric tile bound to a dataset now opens the same drill drawer its charts and tables already open, by click or by Enter/Space. The list is the widget's filter (the dashboard's filters included) AND the answer's date window AND the measure's `drillScopes` entry, which carries the dataset's own filter and the measure's own filter, so the records listed are the records the number counts. A tile whose measure has no `drillScopes` entry (a derived measure, or a scope that names a relationship path) offers no click, as does a tile whose filter the list cannot express; its markup is unchanged. Nothing to author: the click follows from the dataset answer.
- ea5807e: fix(console): four copy and display details from a real-user walkthrough: Latin object names spaced in zh form titles, a title on the lookup's create dialog, a success toast that names the action, and money metrics at the currency's decimals
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **zh form titles space a Latin object name.** `新建{{object}}`, `编辑{{object}}` and `查看{{object}}` (and the AI chat's record-write card titles) read `新建 Repair Ticket` when the object has no Chinese label, and still `新建联系人` when it has one. `createI18n` applies the spacing to those keys only, through an i18next post-processor; the packs keep the plain `{{object}}` spelling.
  - **The lookup's "create the referenced record" dialog has a title.** A `{ objectName, mode: 'create' }` modal descriptor with no `title` now reads `form.createTitle` with the object's label, the title of the console's own New dialog. An authored title still wins.
  - **The default success toast names the action.** An action with a `label` and no `successMessage` (and no matching `outcomeMessages` entry) toasts the new pack key `actions.completedNamed` (`Resolve completed`, zh `“解决”已完成`) instead of the generic `Action completed successfully`. An action with no label keeps the generic text.
  - **Money metrics keep the currency's decimals.** A dataset metric over a currency measure with no `format`, and a static metric card with a `currency` and no `format`, show the currency's own minor-unit width (CNY `¥1,293.00`, JPY `¥1,293`), the width the list cell shows. Before, the dataset metric printed the shortest form (`¥1,293`, `¥1,280.5`) and the static card rounded to whole units. An authored `format` pattern still states its width.
- ff12aed: fix(core): a compareTo widget on a forward date range (next month, next quarter, next 30 days) compares with the period just before it, not with itself
  
  Clause-②: no
  Metadata-protocol: none
  
  - **`@object-ui/core`: `shiftFilterByCompareTo`** with `kind: 'previousPeriod'` moved only `current_*` / `today` tokens, so a dashboard filtered to `next_month` or `next_quarter` compared the window with itself and the delta always read 0, and `next_30_days` (`{today}` … `{30_days_from_now}`) moved only its start and compared with a window that overlapped it on all but one day. A forward window now steps back one period: `{next_month_*}` becomes this month, `{next_quarter_*}` this quarter, and a `{today}` … `{N_days_from_now}` pair on one field becomes the N + 1 days that end yesterday (`{(N+1)_days_ago}` … `{yesterday}`), the same window the dataset executor computes for that range. Every other token, and the 13 backward presets, compare as before.
  - **`@object-ui/core`: `compareToTrendLabelKey`** names that window: `vsThisMonth` for a forward month, `vsThisQuarter` for a forward quarter, and `vsPreviousPeriod` for a forward rolling window (it read `vsLastMonth`, `vsLastQuarter` and `vsYesterday`).
  - **`@object-ui/i18n`:** `dashboard.trend.vsThisMonth` and `dashboard.trend.vsThisQuarter` in all ten locale packs (zh: 较本月, 较本季度).
  - **`@object-ui/plugin-dashboard`, `@object-ui/plugin-charts`:** English fallbacks for the two keys in the metric tile and in the chart's comparison series label.
- f4d568b: fix(plugin-report,plugin-dashboard): a report, chart, table or cross-tab drill on a filtered measure lists the records the number counted
  
  Clause-②: no
  Metadata-protocol: none
  
  A drill used to list the clicked bucket AND the report or widget filter only. The number also carries the dataset's own `filter` and the measure's own `filter`, so a drill on a filtered measure listed a superset: on the app-showcase Revenue Pulse dashboard, the Paid Invoices cell of the Sent row reads 0 and its drill listed all 4 sent invoices. The drill now also ANDs in the answer's `drillScopes` entry for the measure it stands for (the server's per-measure list filter; `{}` adds nothing, so a drill on an unfiltered measure is unchanged).
  
  - **What a click stands for.** A chart mark stands for its series' measure (a pivoted chart for its one measure), a cross-tab or matrix cell for its column's measure, and a table row for every measure it holds.
  - **A table row whose measures select different records drills cell by cell.** When the row's measures all share one scope (one measure, or several plain ones), the row drills as before. Otherwise each measure cell with a scope is its own drill target (test id `dataset-drill-cell`) and the row is not.
  - **No list that does not match the number.** A measure with no `drillScopes` entry (a derived measure, or a scope naming a relationship path) offers no drill, and neither does any measure of an answer that carries no `drillScopes`. A comparison (`<measure>__compare`) series opens nothing. A chart none of whose drawn measures has an entry gets no click handler.
  - **Unchanged:** a report answer with no `object` (a server older than ADR-0021 D2) still hands the host its group-key fallback drill.
- 7b2e557: fix(drill): "Open in list" from a dashboard or report drill is offered only when the list can show exactly the drawer's records
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A drill filter is the clicked bucket AND the widget's filter AND the measure's drill scope. The list route holds one value per filter param and has no spelling for `$in`, so a drill with two conditions on one field (a `status = sent` bucket under a `status = paid` measure scope) or an `$in` scope opened a wider list than the drawer: the drawer showed 0 invoices and the list showed every sent one. The Console now offers "Open in list", and follows `drillDown.target: 'navigate'`, only when the route can write every condition of the drill filter, after resolving its placeholders; otherwise the drill stays in the drawer. A plain equality or date-range drill opens the same URL as before.
  
  `DrillNavigationValue` (`@object-ui/react`) gains an optional `canOpenRecordList(objectName, filter)`. The drill drawers (`DrillDownDrawer`, `OpenInListButton`, `ObjectChart`) offer the escape hatch only when `openRecordList` is present and `canOpenRecordList` is absent or answers `true`. A host that does not provide it behaves exactly as before.
- 0a81d2a: fix(ui)!: dashboards, reports and dataset charts send their package on dataset queries (ADR-0150 D5)
  
  Clause-②: yes (narrowing + widening) — a dashboard, report or list-view chart whose dataset only a dependency of its own package holds is refused where it was served (BREAKING below); and `@object-ui/data-objectstack`'s `queryDataset` accepts an optional `packageId` option, `@object-ui/core` exports `servedPackageId`, `DatasetWidget` (`@object-ui/plugin-dashboard`) and `ObjectChart` (`@object-ui/plugin-charts`) accept an optional `packageId` prop. Nothing an item with no package sends changes.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) no metadata shape, schema, stored row or registered node type changes: what changes is which package a dataset query names, and the stored dashboard, report and dataset rows are read exactly as before, so there is nothing for `objectstack migrate meta` to rewrite -->
  
  `POST /api/v1/analytics/dataset/query` resolves a bare `datasetName` by ADR-0150 D3, and answers a name two packages hold with `409 RESOURCE_CONFLICT` naming both. A saved dataset is now read under the package of the item that references it, sent as the exact qualifier `?package=`:
  
  - a dashboard's dataset widgets name the dashboard's own served package (`_packageId`), on both `DashboardRenderer` and `DashboardGridLayout`;
  - a dataset-bound report names the report's own served package on every selection, the joined blocks' included;
  - a dataset-bound list-view chart names the view's own served package.
  
  An item authored in the environment (no `_packageId`, or the package-less `sys_metadata` sentinel) sends no `?package=`, so its read stays caller-less exactly as before. An inline dataset (the dashboard filter bar's option query, the Studio dataset preview) names no saved item and sends none. A `409` is shown as the server's sentence, naming every candidate, and is never retried with the bare name.
  
  **BREAKING** (the dataset query of a package item, interim under the epic's ruling A): `?package=` is the exact qualifier (ADR-0150 D5), not the dependency-closure read of D3. **FROM:** a dashboard, report or list-view chart in package P, whose dataset only a dependency of P holds, is served by the bare read. **TO:** it is refused `409 RESOURCE_CONFLICT` (`not-held-by-qualifier`), naming the holder, and the item's widget or block shows that sentence. **The interim fix:** ship the dataset in the item's own package. No first-party package references a dataset across packages (read in this repository; **corrected by #32929:** one first-party app outside this repository does — HotCRM's CRM Overview dashboard, in its app package `app.objectstack.hotcrm`, binds the dataset `product_metrics` that its module package `app.objectstack.hotcrm.revenue` holds, so once the console sends the item's package the tile is refused where it drew on 18.3.0; the module depends on the app, so declaring the module from the app is a cycle the kernel refuses at boot. Other first-party apps outside this repository: not measured). Follow-ups #32310 (a caller-package arm on the dataset query door, with closure semantics) and #32311 (the console switches to it) restore the dependency case.
- 3f3fa9b: feat(ui): a dashboard render sends its dataset queries as one batch request
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A dashboard used to send one `POST /api/v1/analytics/dataset/query` per dataset-bound widget. It now sends the queries one render asks as one `POST /api/v1/analytics/dataset/query/batch` per package, through the batch door `@objectstack/rest` serves. Nothing to author and nothing to change in a host.
  
  - `@object-ui/data-objectstack`: `ObjectStackAdapter.queryDatasetBatch(queries, { packageId?, previewDrafts? })` runs several dataset queries and resolves to one outcome per query, in order, in `Promise.allSettled`'s shape. Each outcome is what `queryDataset` gives that query alone: its answer, or the error it throws for that query's refusal, classified by the same ladder. Queries are grouped by the package they are read from (an inline draft goes without one) and sent at most `DATASET_QUERY_BATCH_MAX_QUERIES` to a request; a lone query takes the single door. A batch refused whole for a reason that is no query's own (not signed in, no analytics service) refuses each query with the single door's error for that answer. A server that does not serve the batch door (`404 ROUTE_NOT_FOUND`, or a bare 404/501) has each query answered by the single door, and the adapter stops asking it for batches.
  - `@object-ui/plugin-dashboard`: `DashboardRenderer` and `DashboardGridLayout` gather the dataset queries their widgets and filter bar ask in one render and hand them to the data source's `queryDatasetBatch`. Each widget keeps its own query, answer, refusal state and invalidation refetch. A query alone in its render window (a widget mounted alone, a one-widget refetch) and every query of a data source with no `queryDatasetBatch` take `queryDataset` unchanged.
- 6440802: fix(plugin-dashboard): a KPI tile drops a subtitle that repeats its title, and draws a long figure whole on a data screen
  
  Clause-②: no
  Metadata-protocol: none
  
  - **No repeated subtitle.** Every metric tile in the package (the dataset-bound tile on a dashboard, `MetricWidget` and through it every `object-metric` block, and `MetricCard`) now picks its subtitle through one rule, `metricTileSubtitle`: the first candidate whose localized text is not the localized title (compared after trimming, collapsing spaces and folding case). The Chart Gallery's "Avg Progress / 47.0 / Avg Progress" now reads "Avg Progress / 47.0": a measure label equal to the title draws no caption, a description equal to the title gives way to the measure label or the trend label, and a distinct subtitle is drawn as before. The title's tooltip no longer repeats a line.
  - **A long figure on a data screen.** The `bare` face (`variant: 'bare'`, the big number data screens draw) now scales a long value before it clips, against the tile's own box, through the same size ladder the card tiles use (`METRIC_TILE_BARE_VALUE_LADDER`, 14 px up to the 32 px face), with the full figure as its tooltip. The Command Center's budget, `$1,090,000.00` in a 166 px tile, drew "$1,090,0…" at 32 px and now draws whole at 20 px; a short value keeps the 32 px face, and the value's line box stays 32 px so labels line up.
  
  No metadata, server or `@objectstack/spec` change; an app that authors a description equal to its title needs no edit.
- 66fa70d: fix(ui): dashboards, reports and dataset charts send their package as the reader's package (`?callerPackage=`) on dataset reads, so a package item reads a dependency's dataset (ADR-0150 D3)
  
  Clause-②: yes (widening) — `@object-ui/data-objectstack`'s `queryDataset(dataset, selection, options)` and `queryDatasetBatch(queries, options)` accept an optional `callerPackage` option, sent as `?callerPackage=` with a saved dataset name. A dashboard, report or list-view chart in package P whose dataset only a dependency of P holds is now served where the exact qualifier refused it. Nothing an item with no package sends changes.
  Metadata-protocol: none
  
  A saved dataset is read for the package of the item that references it, sent as the reader's package `?callerPackage=` (ADR-0150 D3) instead of the exact qualifier `?package=` (ADR-0150 D5). The server reads that package's own dataset, else the one holder among its dependencies (transitively) plus `sys`, else refuses `409 RESOURCE_CONFLICT` naming the candidates:
  
  - a dashboard's dataset widgets, on `DashboardRenderer` and `DashboardGridLayout`, and the batch request a dashboard render sends (one request per caller package: two packages' queries never share one);
  - a dataset-bound report's selections, the joined blocks' included, and the definition read that finds the date dimension a `dateRange` with no `dimension` windows on;
  - a dataset-bound list-view chart's query, and the definition read its option colours come from.
  
  The package stays part of each query's signature, so a cached answer never crosses packages. An item authored in the environment (no `_packageId`, or the `sys_metadata` and `__runtime__` sentinels) sends no package, and its read stays caller-less exactly as before. An inline dataset names no saved item and sends none. A `409` is shown as the server's sentence on the widget and the report block, and as its status (`HTTP 409`) on the date range; the option-colour read keeps the theme palette. None of them is retried with the bare name. The `packageId` option (`?package=`) stays on both adapter methods for a caller that means the holder.
  
  **What this does to the BREAKING note of the `?package=` change** (`32077-dataset-query-package`, the interim this follows up). That note refuses a dashboard, report or list-view chart in package P whose dataset only a dependency of P holds, with `409 RESOURCE_CONFLICT` (`not-held-by-qualifier`). After this change such an item is served again: the dependency's dataset, resolved for P. Two cases stay refused, now as `outside-closure`: a dataset held only by a package P does not declare in its `dependencies` (transitively), and a dataset authored in the environment rather than in a package. **The fix for those:** add the holder to P's `dependencies`, or ship the dataset in P. When the holder already depends on P (a module of the app that reads it), that dependency is a cycle: move the reading item into the holder instead. **First-party (corrected by #32929):** HotCRM's CRM Overview dashboard, in its app package `app.objectstack.hotcrm`, binds the dataset `product_metrics` that its module package `app.objectstack.hotcrm.revenue` holds; the module depends on the app, not the app on the module, so once the console sends the reader's package the tile answers `409 RESOURCE_CONFLICT` (`outside-closure`) where it drew on 18.3.0, and declaring the module from the app would be a dependency cycle the kernel refuses at boot. HotCRM fixes it in its own release, by moving the dashboard into the module or the dataset into the app package; the HotCRM lane chooses (#32929). Other first-party apps outside this repository: not measured.
- Updated dependencies [96b5dab]
- Updated dependencies [7da99b7]
- Updated dependencies [85d9264]
- Updated dependencies [3214615]
- Updated dependencies [d0512c2]
- Updated dependencies [4261169]
- Updated dependencies [8b90442]
- Updated dependencies [8fefefd]
- Updated dependencies [7a5f73e]
- Updated dependencies [8fefefd]
- Updated dependencies [b5fd350]
- Updated dependencies [ac5d0ce]
- Updated dependencies [2cf269f]
- Updated dependencies [604a2b3]
- Updated dependencies [e396095]
- Updated dependencies [f810c34]
- Updated dependencies [7a5f73e]
- Updated dependencies [2e33533]
- Updated dependencies [2a32bd4]
- Updated dependencies [ba875d2]
- Updated dependencies [bb61872]
- Updated dependencies [4211f50]
- Updated dependencies [a1d243e]
- Updated dependencies [7d0b47c]
- Updated dependencies [9728ab1]
- Updated dependencies [8aa2e91]
- Updated dependencies [c17719d]
- Updated dependencies [b90a6f7]
- Updated dependencies [e8dc483]
- Updated dependencies [bcdb1db]
- Updated dependencies [9ebca94]
- Updated dependencies [1e6f542]
- Updated dependencies [140d8ce]
- Updated dependencies [699ebd8]
- Updated dependencies [b379262]
- Updated dependencies [7945a3b]
- Updated dependencies [4c2cd29]
- Updated dependencies [4be8a2e]
- Updated dependencies [471add3]
- Updated dependencies [b5eb61d]
- Updated dependencies [97e4249]
- Updated dependencies [9037b13]
- Updated dependencies [c2be734]
- Updated dependencies [e3b56b2]
- Updated dependencies [9049be2]
- Updated dependencies [a52761f]
- Updated dependencies [6db9198]
- Updated dependencies [e8afd1e]
- Updated dependencies [bd65cb6]
- Updated dependencies [217ba78]
- Updated dependencies [cde492d]
- Updated dependencies [eee4149]
- Updated dependencies [f3a52d3]
- Updated dependencies [d59a1eb]
- Updated dependencies [af3451b]
- Updated dependencies [3a27208]
- Updated dependencies [f0ad1f7]
- Updated dependencies [03be565]
- Updated dependencies [7e9fa4b]
- Updated dependencies [bc8945f]
- Updated dependencies [42afac7]
- Updated dependencies [0c666c3]
- Updated dependencies [38717d3]
- Updated dependencies [a9fb14b]
- Updated dependencies [6f095b9]
- Updated dependencies [ac890f5]
- Updated dependencies [5f80129]
- Updated dependencies [0c7e95a]
- Updated dependencies [aa57c76]
- Updated dependencies [fc869c2]
- Updated dependencies [fef212b]
- Updated dependencies [c8e6d38]
- Updated dependencies [d99cd3b]
- Updated dependencies [dc51811]
- Updated dependencies [b77c160]
- Updated dependencies [09720e2]
- Updated dependencies [b6caa14]
- Updated dependencies [a77c2e9]
- Updated dependencies [25fea77]
- Updated dependencies [ea5807e]
- Updated dependencies [d3f23d2]
- Updated dependencies [ff12aed]
- Updated dependencies [6c48d48]
- Updated dependencies [3da9a4c]
- Updated dependencies [4be9734]
- Updated dependencies [bff5ba2]
- Updated dependencies [bb86ff9]
- Updated dependencies [31260ca]
- Updated dependencies [ef2ad31]
- Updated dependencies [2046d21]
- Updated dependencies [18870c9]
- Updated dependencies [243eba1]
- Updated dependencies [fa9c0aa]
- Updated dependencies [5174603]
- Updated dependencies [f6faf75]
- Updated dependencies [fd749a4]
- Updated dependencies [d9d42d4]
- Updated dependencies [6a70821]
- Updated dependencies [9d939c5]
- Updated dependencies [d4a8439]
- Updated dependencies [69c7cd6]
- Updated dependencies [25e1c1a]
- Updated dependencies [6a8f415]
- Updated dependencies [56cac5e]
- Updated dependencies [47226e6]
- Updated dependencies [c7d1367]
- Updated dependencies [f5aaa0b]
- Updated dependencies [0005fec]
- Updated dependencies [2d6402c]
- Updated dependencies [77c203a]
- Updated dependencies [8293c74]
- Updated dependencies [648089d]
- Updated dependencies [10ecafd]
- Updated dependencies [b6f4c0e]
- Updated dependencies [b4f4781]
- Updated dependencies [042efb7]
- Updated dependencies [48231b0]
- Updated dependencies [0d54279]
- Updated dependencies [8e5fabe]
- Updated dependencies [ac56acf]
- Updated dependencies [a91409c]
- Updated dependencies [ab12a3b]
- Updated dependencies [2b35374]
- Updated dependencies [29702d5]
- Updated dependencies [a839020]
- Updated dependencies [a7b8876]
- Updated dependencies [7b10a30]
- Updated dependencies [8b0fbb8]
- Updated dependencies [4dde0ae]
- Updated dependencies [590724f]
- Updated dependencies [38d416f]
- Updated dependencies [d2e2f6f]
- Updated dependencies [b55d6ab]
- Updated dependencies [aad1603]
- Updated dependencies [ad2393f]
- Updated dependencies [5bca14f]
- Updated dependencies [a058413]
- Updated dependencies [7145bf3]
- Updated dependencies [55d9dd4]
- Updated dependencies [af8aab1]
- Updated dependencies [062236c]
- Updated dependencies [a59d00a]
- Updated dependencies [4bf9a2d]
- Updated dependencies [d996c38]
- Updated dependencies [0c9aa82]
- Updated dependencies [49c8568]
- Updated dependencies [47c457b]
- Updated dependencies [4564d6f]
- Updated dependencies [f2ea193]
- Updated dependencies [5268f50]
- Updated dependencies [5268f50]
- Updated dependencies [5268f50]
- Updated dependencies [7b2e557]
- Updated dependencies [115a43a]
- Updated dependencies [a30c4f4]
- Updated dependencies [0cba0ce]
- Updated dependencies [c893b3d]
- Updated dependencies [677d542]
- Updated dependencies [9bdeed2]
- Updated dependencies [c1da957]
- Updated dependencies [3479c33]
- Updated dependencies [000a4c0]
- Updated dependencies [f4d9c09]
- Updated dependencies [c77dd17]
- Updated dependencies [ebe0a98]
- Updated dependencies [9038187]
- Updated dependencies [f108e6d]
- Updated dependencies [40eaae7]
- Updated dependencies [45916c9]
- Updated dependencies [b2ce250]
- Updated dependencies [5cb7d7e]
- Updated dependencies [b631573]
- Updated dependencies [78d4fe9]
- Updated dependencies [78eb352]
- Updated dependencies [a0b40f2]
- Updated dependencies [6ddf827]
- Updated dependencies [d9d3eb7]
- Updated dependencies [2ce2646]
- Updated dependencies [bd1b768]
- Updated dependencies [468e0c1]
- Updated dependencies [6106b73]
- Updated dependencies [0f920b9]
- Updated dependencies [0f920b9]
- Updated dependencies [33bc8ae]
- Updated dependencies [ed4b832]
- Updated dependencies [b70d9aa]
- Updated dependencies [1c66988]
- Updated dependencies [584f7b8]
- Updated dependencies [065bba7]
- Updated dependencies [d8d0791]
- Updated dependencies [66b17a3]
- Updated dependencies [f5e23e2]
- Updated dependencies [a1afbb9]
- Updated dependencies [150f740]
- Updated dependencies [42eb126]
- Updated dependencies [3f61e4f]
- Updated dependencies [8cf1fd0]
- Updated dependencies [51992df]
- Updated dependencies [a5cb4f1]
- Updated dependencies [3c1eb63]
- Updated dependencies [d57be87]
- Updated dependencies [2b752f1]
- Updated dependencies [c0068ed]
- Updated dependencies [7fe019f]
- Updated dependencies [1f37085]
- Updated dependencies [534a287]
- Updated dependencies [71d094c]
- Updated dependencies [8b16445]
- Updated dependencies [9a63ecb]
- Updated dependencies [8c75f83]
- Updated dependencies [3aa0b42]
- Updated dependencies [82e6da1]
- Updated dependencies [acfc86c]
- Updated dependencies [eff90af]
- Updated dependencies [18ed2db]
- Updated dependencies [39aa3f6]
- Updated dependencies [ce965cf]
- Updated dependencies [f88ca70]
- Updated dependencies [f67f3b3]
- Updated dependencies [76e4c2c]
- Updated dependencies [1ff1d45]
- Updated dependencies [47bc621]
- Updated dependencies [efbe1a0]
- Updated dependencies [2c6b936]
- Updated dependencies [46ec2ec]
- Updated dependencies [2d1a76b]
- Updated dependencies [3b7219e]
- Updated dependencies [e728d7a]
- Updated dependencies [3fed8ce]
- Updated dependencies [907fdca]
- Updated dependencies [f25414e]
- Updated dependencies [75d7fb1]
- Updated dependencies [41106b5]
- Updated dependencies [8aaa69f]
- Updated dependencies [ef4af73]
- Updated dependencies [7e697ff]
- Updated dependencies [d9a232f]
- Updated dependencies [2b3e3eb]
- Updated dependencies [0cd594b]
- Updated dependencies [8beac67]
- Updated dependencies [f56354c]
- Updated dependencies [5f84ef0]
- Updated dependencies [fdfcc7a]
- Updated dependencies [e627eaa]
- Updated dependencies [6be71ab]
- Updated dependencies [c8223fb]
- Updated dependencies [3224545]
- Updated dependencies [26d30d7]
- Updated dependencies [3684d18]
- Updated dependencies [3684d18]
- Updated dependencies [ac8fede]
- Updated dependencies [60996d4]
- Updated dependencies [2715a09]
- Updated dependencies [6180c87]
- Updated dependencies [bc41e01]
- Updated dependencies [52ffd5a]
- Updated dependencies [f6b8985]
- Updated dependencies [93ff5dd]
- Updated dependencies [c7dd505]
- Updated dependencies [016ec88]
- Updated dependencies [94019a6]
- Updated dependencies [60f8149]
- Updated dependencies [01559b8]
- Updated dependencies [8075338]
- Updated dependencies [93f0d43]
- Updated dependencies [c7dc143]
- Updated dependencies [7d4fcb6]
- Updated dependencies [4c928f5]
- Updated dependencies [171cf6d]
- Updated dependencies [f75466c]
- Updated dependencies [a127a45]
- Updated dependencies [49bc3be]
- Updated dependencies [ff04ad8]
- Updated dependencies [36b216b]
- Updated dependencies [84aabea]
- Updated dependencies [b96d492]
- Updated dependencies [ed95466]
- Updated dependencies [91d88ec]
- Updated dependencies [f714b0a]
- Updated dependencies [ba8e993]
- Updated dependencies [0a81d2a]
- Updated dependencies [1368536]
- Updated dependencies [cc8c4b0]
- Updated dependencies [88282a7]
- Updated dependencies [d074c28]
- Updated dependencies [de6d893]
- Updated dependencies [33c3b5e]
- Updated dependencies [326453e]
- Updated dependencies [f1d1f6c]
- Updated dependencies [a03cf66]
- Updated dependencies [90106d6]
- Updated dependencies [26f4e6d]
- Updated dependencies [6ff08b0]
- Updated dependencies [f09517e]
- Updated dependencies [2ae811e]
- Updated dependencies [1216abf]
- Updated dependencies [4820ea2]
- Updated dependencies [e336a33]
- Updated dependencies [4d9ac62]
- Updated dependencies [e47da23]
- Updated dependencies [c04aa29]
- Updated dependencies [f0f729e]
- Updated dependencies [1af8253]
- Updated dependencies [c4b6160]
- Updated dependencies [be0c0a2]
- Updated dependencies [c54d60c]
- Updated dependencies [8a3eeef]
- Updated dependencies [101adaf]
- Updated dependencies [6219588]
- Updated dependencies [6cec006]
- Updated dependencies [245afc1]
- Updated dependencies [ee230a2]
- Updated dependencies [a888c5c]
- Updated dependencies [967822a]
- Updated dependencies [9ae8291]
- Updated dependencies [fa1134c]
- Updated dependencies [4f1de9f]
- Updated dependencies [8c77203]
- Updated dependencies [386891e]
- Updated dependencies [d094752]
- Updated dependencies [6aa95dc]
- Updated dependencies [6cde924]
- Updated dependencies [9891065]
- Updated dependencies [870ce55]
- Updated dependencies [5b1fe45]
- Updated dependencies [c54a23d]
- Updated dependencies [9af0766]
- Updated dependencies [fd63747]
- Updated dependencies [1a6c330]
- Updated dependencies [1ff2c7f]
- Updated dependencies [8ce5827]
- Updated dependencies [5c0f113]
- Updated dependencies [0b23b2a]
- Updated dependencies [b232220]
- Updated dependencies [fc45328]
- Updated dependencies [04c35f0]
- Updated dependencies [a596c03]
- Updated dependencies [ccaee99]
- Updated dependencies [8004529]
- Updated dependencies [152b53c]
- Updated dependencies [3a83b53]
- Updated dependencies [e003ebb]
- Updated dependencies [6739719]
- Updated dependencies [9dbcc1f]
- Updated dependencies [19f9053]
- Updated dependencies [133f75a]
- Updated dependencies [f84205b]
- Updated dependencies [d0fbe11]
- Updated dependencies [eca7cd2]
- Updated dependencies [eca7cd2]
- Updated dependencies [cf4b9bf]
- Updated dependencies [cf4b9bf]
- Updated dependencies [614e831]
- Updated dependencies [767f110]
- Updated dependencies [767f110]
- Updated dependencies [341448e]
- Updated dependencies [14754c7]
- Updated dependencies [766a5df]
- Updated dependencies [6303e74]
- Updated dependencies [e1dac19]
- Updated dependencies [136eba4]
- Updated dependencies [44a030b]
- Updated dependencies [21510bb]
- Updated dependencies [0fd363d]
- Updated dependencies [f127b04]
- Updated dependencies [d6b88f1]
- Updated dependencies [4123865]
- Updated dependencies [6ffe37e]
- Updated dependencies [63a470a]
- Updated dependencies [b463ec6]
  - @object-ui/components@18.4.0
  - @object-ui/core@18.4.0
  - @object-ui/fields@18.4.0
  - @object-ui/react@18.4.0
  - @object-ui/types@18.4.0
  - @object-ui/i18n@18.4.0
  - @objectstack/spec@18.4.0
  - @object-ui/permissions@18.4.0

## 18.3.0

### Minor Changes

- c26d643: Clause-②: yes (widening)
  Metadata-protocol: added
  
  A dataset-bound KPI tile and a cross-tab cell colour their period-over-period delta by the measure's declared `polarity` (`fields[].polarity` on the dataset answer, objectstack#26602). `'lower'` draws a rise red and a fall green, so a slower approval turnaround no longer reads as good news. `'neutral'` draws the delta in the muted text colour, with no green and no red. `'higher'`, and an undeclared polarity, keep the colours every delta had before: a rise green, a fall red. The arrow still shows which way the number moved under every polarity.
- dbf576b: feat(spec): an inline `object-metric` tile declares `polarity`, so a lower-is-better KPI draws a rise red
  
  Clause-②: yes (widening)
  Metadata-protocol: added (object-metric polarity)
  
  A dataset measure has declared `polarity` since the dataset-bound KPI tile learned to colour its delta by it, but a page-level `object-metric` tile aggregates a field, not a dataset measure, so it had nothing to attach to and coloured its trend badge by direction alone: an average turnaround that rose 23% was drawn green.
  
  - **Spec.** `ObjectMetricPropsSchema` (`ComponentPropsMap['object-metric']`) declares an optional top-level `polarity`, the dataset measure's own `DatasetMeasurePolarity` by reference: `higher`, `lower` or `neutral`. Any other value is refused at the key. `betterWhen`, `goodDirection` and `trendDirection` are pointed at `polarity`; a top-level `direction` is answered with both keys it could mean (`trend.direction` for the static badge's arrow, `polarity` for good news); `higherIsBetter` / `lowerIsBetter` get the three values.
  - **Renderer.** `ObjectMetricWidget` forwards `polarity` to `MetricWidget`, which colours the badge it draws, the `compareTo`-derived one or the static `trend`, by the same rule the dataset-bound tile uses (`deltaToneClass`, now one shared helper): `lower` draws a rise red and a fall green, `neutral` draws it muted. The arrow always shows which way the number moved. The `object-metric` registration publishes the input.
  - **Undeclared keeps today's colours exactly**: a rise green, a fall red. Nothing infers a polarity from the aggregated field's name.
  - **Skills.** `objectstack-ui` `rules/dashboards.md` says an inline `object-metric` declares its own `polarity`.
  
  Nothing to do for existing tiles. To use it, add `polarity: 'lower'` to an `object-metric` node whose number is better when it falls.

### Patch Changes

- 4daad78: docs: the README's Contributing Guide and Roadmap links point at the ObjectStack repository (objectstack#26080)
  
  Every package README linked its "Contributing Guide" and "Roadmap" to `CONTRIBUTING.md` and `ROADMAP.md` in the archived `objectstack-ai/objectui` repository. Those documents now live at the root of `objectstack-ai/objectstack`, which is where the links point; the `@object-ui/console` README's roadmap links move there too. No code, export or behaviour changes.
  
  Clause-②: no
  Metadata-protocol: none
- 4aeb054: fix(plugin-dashboard): a dashboard tile whose data the viewer may not read is left out, not drawn as a permission error
  
  Clause-②: no
  Metadata-protocol: none
  
  A viewer who may not read the data behind one dataset tile used to see that tile draw "You don't have permission to view the data behind this widget" among tiles that answered. Outside design mode, `DashboardRenderer` now leaves such a tile out of the layout, frame and title included, once the server refuses its query as a read refusal (403 / `PERMISSION_DENIED`), and the remaining tiles reflow. The server's refusal stays the only verdict: every tile is still queried, and nothing is hidden on a guess.
  
  - In design mode the tile stays and draws the no-access state, so an author can still see and select it.
  - A failure that is not a read refusal keeps the tile and its error, as before.
  - The editable grid layout (`DashboardGridLayout`) keeps the tile and its no-access state, unchanged.
- 7587fd4: docs(ui): package homepages and README links point at objectstack.ai/docs; objectui.org is retired
  
  Clause-②: no
  Metadata-protocol: none
  
  The ObjectUI documentation site at objectui.org is retired. Its pages now live in the ObjectStack docs, mostly under [User Interface](https://objectstack.ai/docs/frontend). Every `@object-ui/*` package's `homepage` and README links now go to the matching page there, and the old objectui.org addresses answer with a permanent redirect to the same page. The `description` fields spell the product name "ObjectUI". The `@objectstack/skills` bundle's ObjectUI skill links to the same pages. Nothing else changes in what these packages ship.
- 1ed3360: feat(ui): a `record`-mode currency amount shows each record's own currency; the code field is an ISO 4217 select pre-filled with the organization currency; Studio edits the mode and the pointer (ADR-0144 D2, D6, D8 rule 4)
  
  Clause-②: no
  Metadata-protocol: none
  
  An amount declaring `currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' }` now renders in the currency its record's `currency_code` holds, on every face that holds the record:
  
  - **Cells and widgets.** `resolveFieldCurrency(field, tenantDefault, record)` takes the record in scope as an optional third argument. Under `record` mode it reads only that record's code field; no record, or a blank code, resolves to no currency, so the amount shows as a plain number and never in the tenant default. `dynamic` and `fixed` fields resolve exactly as before. The list cell, the form and inline amount box (symbol, decimals and spinner step follow the selected code), formula cells returning `currency`, the record page's summary chips, the dashboard table and record drawer, and Gantt tooltips all pass the record. `recordCurrencyField(field)` names the pointer.
  - **The code field.** A `text` field declaring `valueDomain: 'iso_4217_currency'` renders a searchable select instead of a free-text box, grouped "Available" (the organization currency, then rated currencies, then the codes the object's records already hold) and "All currencies (ISO 4217)". It offers only codes the value domain accepts. The form reads the used codes once per object, with one grouped query, and hands them to the field on its own metadata (`usedCurrencyCodes`); a data source without grouped queries offers home + the record's own code. The rated group is empty until the exchange-rate table ships. The picker itself is `CurrencyCodePicker` in `@object-ui/components`.
  - **Filters.** In the list's filter builder, a condition on a `record`-mode amount gains a required currency picker, defaulting to the organization currency, and the filter reads `amount op X AND code = C`: the code condition is a second row of the same group, so stored filters keep their shape. A group holding such a pair stays on AND (under OR the pair would split), and a stored OR group says so. Presence checks (`is null`, `is empty`, …) need no currency.
  - **Create forms.** A code field that a `record`-mode amount points at opens pre-filled with `localization.currency`, as a value the user submits; a declared `defaultValue` and the caller's record win, and nothing is seeded while the setting is unset.
  - **Totals.** The grid footer draws no sum, average, minimum or maximum for a `record`-mode amount (its rows are in different currencies); counts stand. A group header keeps those aggregates only when the grid is grouped by the amount's code field. Consolidated totals belong to the home field, a `dynamic` amount that totals as before.
  - **Dataset answers.** A grouped analytics answer over a `record`-mode amount marks its measure column with `currencyField`, the result column holding each row's code. The dashboard `table` widget, the report table (and its export) and the Studio dataset preview format each row in that row's currency; a row without a code, and the totals row, show a plain number. `measureCellCurrency(field, row)` in `@object-ui/core` is the one read. Columns without `currencyField` format exactly as before.
  - **Studio.** A currency field (or a formula returning `currency`) gains a currency section: the mode (dynamic, fixed, record), the fixed code, and under `record` a `currencyField` picker listing the object's ISO 4217 code fields, with "Create currency field", which adds `currency_code` (`text`, `valueDomain: 'iso_4217_currency'`, required) and points the amount at it.
  
  ⛔ Not released alone: this ships in the same release as `currencyMode: 'record'` itself and its aggregate refusals.
- 1c87beb: fix(plugin-dashboard): a dataset-bound `metric` tile captions its value with the widget's `description`, falling back to the measure label
  
  Clause-②: no
  Metadata-protocol: none
  
  A `metric` dashboard tile drew the measure's label (for example "Total Amount") under its value, and the widget's `description`, which says what the number counts, only in the title's tooltip. When a widget declares a `description`, the tile now draws it as the caption under the value, in the measure label's place. A widget with no description (or an empty one) keeps the measure label as its caption. The measure label still rides in the title's tooltip, under the description, so it stays reachable at every tile width.
  
  Both dashboard surfaces (`DashboardRenderer` and `DashboardGridLayout`) show the same caption. The tile keeps its two lines of text, and no new metadata key is read: `description` is the existing widget-level key of `DashboardWidgetSchema`.
- 9e73c08: fix(plugin-charts): a sankey with two dimensions draws every flow from the first dimension to the second, instead of only the first second-dimension group's
  
  Clause-②: no
  Metadata-protocol: none
  
  A dashboard widget (or a dataset-bound chart) of type `sankey` with `dimensions: ['status', 'category']` and one measure used to draw a single root node, the first `category` value, with only that value's flows; every other `category` value was dropped and nothing on the chart said so. The second dimension reaches the renderer pivoted into one series per value, and the sankey read the first series only.
  
  - **Every cell is a flow.** Two or more series on a sankey are now drawn as two columns of nodes: each first-dimension value flows into each second-dimension value it has records for, and the flow's width is the measure. A combination the dataset did not answer is no flow and is not reported as missing.
  - **A partial flow says so.** A cell that is not above zero cannot be drawn as a flow; the chart prints the existing omitted-rows note once per second-dimension value that lost a cell, and a chart with no cell above zero shows the existing "no flow to draw" refusal, naming every column it tested.
  - **Clicking a flow drills to its cell**, the one dataset row for that pair. A node spans several cells, so a node click does not drill.
  - **Unchanged:** a sankey with one series draws the same one-level flow from the measure to each category. A comparison overlay (`compareTo`) is never drawn as a flow. A stored sankey widget that declares several measures (refused at publish by the spec) is handed only its first measure, as before, so its other measures are not drawn as groups.
- e7dda2c: fix(plugin-dashboard): a viewer whose every dashboard tile is refused sees one no-access panel, not an empty canvas
  
  Clause-②: no
  Metadata-protocol: none
  
  A tile whose data the viewer may not read is left out of the dashboard outside design mode. When every tile was left out, the viewer saw the dashboard's header over an empty canvas, with no message. `DashboardRenderer` now draws one no-access panel in the canvas in that case (lock icon, "You don’t have access", "You don’t have permission to view the data behind this dashboard."), the same face the console shows for a dashboard the viewer may not open. The header, its description and the refresh control stay as they are.
  
  - A partial refusal is unchanged: the refused tiles leave, the rest reflow, no message.
  - In design mode every tile stays and draws its own no-access state; no panel.
  - A failure that is not a read refusal keeps every tile and its error; no panel.
  - A dashboard with no widgets draws no panel.
  - `@object-ui/i18n` adds `dashboard.allWidgetsForbiddenMessage` in all ten locales.
- 9e4f1cf: Clause-②: yes (widening: @object-ui/core gains the public export formatMonthBucketLabel; no accept set moves)
  Metadata-protocol: none
  
  Dashboard numbers and chart labels stay readable on a phone:
  
  - **KPI value.** A dataset-bound KPI tile's value now shrinks to fit its tile, the way the plain metric tiles already did, instead of being cut with an ellipsis (`$1,090,00...` on a phone). Past the smallest size it keeps the ellipsis and shows the full figure as a tooltip. A short value looks as before.
  - **Month axis.** A chart over a month-bucketed date dimension labels its axis `Oct 2025` in the reader's locale, not the raw bucket key `2025-10`. The chart tooltip's header reads the same label. The key itself is unchanged in the data, so drill-through and ordering are unaffected. `@object-ui/core` adds `formatMonthBucketLabel(value, locale)`, which answers that label for a `YYYY-MM` key and `undefined` for anything else.
  - **Legend swatches.** A bar or area chart's legend draws a colour swatch for every series; it drew none, because those marks fill from a gradient. A comparison (`compareTo`) series' swatch is drawn hollow, so it reads apart from the solid swatch of the series it overlays in the same colour.
  - **Horizontal bar labels.** A horizontal bar chart's category labels are drawn in full on a phone, wrapped to at most two lines inside the axis, instead of cut to eight characters (`In Progr…`). A label still too long ends in an ellipsis and shows the full text as a tooltip.
- d7625ea: fix(plugin-charts): a pie, donut, funnel or treemap with two dimensions draws every second-dimension group or refuses on the tile, instead of silently drawing the first group only
  
  Clause-②: no
  Metadata-protocol: none
  
  A dashboard widget (or a dataset-bound chart) of type `pie`, `donut`, `funnel` or `treemap` with `dimensions: ['stage', 'owner']` and one measure used to draw only the first `owner` value's amounts; every other owner was dropped and nothing on the chart said so. The second dimension reaches the renderer pivoted into one series per value, and these arms read the first series only.
  
  - **Treemap draws every cell.** Two or more series on a treemap are now drawn as two levels: each first-dimension value is a parent, and each second-dimension value it has records for is a leaf inside it, sized by the measure and named `stage / owner`. A cell that is not above zero is left out, and the chart prints the existing "not drawn to scale" note once per second-dimension value that lost a cell; a chart with no cell above zero shows the existing "nothing to size" refusal, naming every value it tested. Clicking a leaf drills to its cell.
  - **Pie, donut and funnel refuse on the tile.** A pie slice is one share of one whole and a funnel stage one total, so neither has a place for a second series. Handed two or more, they now draw nothing and show a refusal (`data-chart-error="one-series-family"`) that names every group, instead of the first group's chart.
  - **Several measures outside a dashboard.** The renderer cannot tell a second-dimension group from a second measure, so a pie, donut or funnel chart block that authors a `yAxis` list, or a page chart with one dimension and two measures, now shows the same refusal naming every measure instead of drawing the first one alone, and such a treemap nests the measures under each category.
  - **Unchanged:** a chart with one dimension and one measure draws exactly as before on all four types, a comparison overlay (`compareTo`) is never read as a group, and a chart with no rows is the empty chart it was. A stored dashboard widget of these types that declares several measures (refused at publish by the spec) is handed only its first measure, as before, so its other measures are not read as groups.
- 6dda0ce: fix(console): dashboards meet the 44 px touch-target floor at phone width
  
  Clause-②: no
  Metadata-protocol: none
  
  Measured on a real Console at 375 and 390 px (objectstack#29078, part of the #29040 phone-width audit), the Dashboards flow had no horizontal page scroll, every overlay fit and scrolling stayed smooth at 4× CPU throttling, but most of its controls were 16 to 36 px tall. Below `sm` they are now 44 px touch targets; from `sm` up nothing changes:
  
  - the dashboard page's Refresh All;
  - the filter bar's date, select and text controls, its Reset, and the option rows of its lists;
  - the custom-range calendar, which opens one month with 44 px days below `md` (two stacked months at that size ran past the viewport);
  - the dataset table's sort buttons and drillable rows, the pivot's drillable cells, and Export CSV, which on a phone takes its own row above the table instead of covering the last column's sort button;
  - the drill drawer's Open in list, and the Close button of every Sheet.
- Updated dependencies [ea025d3]
- Updated dependencies [0ea90c7]
- Updated dependencies [dbf7e04]
- Updated dependencies [2302b92]
- Updated dependencies [a9f654e]
- Updated dependencies [b49b752]
- Updated dependencies [3e195be]
- Updated dependencies [7990fb0]
- Updated dependencies [3bfb357]
- Updated dependencies [f486e9c]
- Updated dependencies [3eeb81d]
- Updated dependencies [8a12a17]
- Updated dependencies [4d8095b]
- Updated dependencies [8a12a17]
- Updated dependencies [8a12a17]
- Updated dependencies [c59b1bf]
- Updated dependencies [8a12a17]
- Updated dependencies [4b59358]
- Updated dependencies [f708cf2]
- Updated dependencies [4485536]
- Updated dependencies [500bc9d]
- Updated dependencies [94e29cd]
- Updated dependencies [49b5059]
- Updated dependencies [9ff8154]
- Updated dependencies [6e5f909]
- Updated dependencies [d8a9cc5]
- Updated dependencies [b53d9f3]
- Updated dependencies [a260556]
- Updated dependencies [8eeb3b3]
- Updated dependencies [607d3bb]
- Updated dependencies [3cc4563]
- Updated dependencies [4daad78]
- Updated dependencies [4f05de4]
- Updated dependencies [95f818d]
- Updated dependencies [b3f7344]
- Updated dependencies [d90657b]
- Updated dependencies [ff26bc4]
- Updated dependencies [21a13f1]
- Updated dependencies [c8ed4c9]
- Updated dependencies [c68869c]
- Updated dependencies [162f668]
- Updated dependencies [43714ca]
- Updated dependencies [63e3873]
- Updated dependencies [9bf6598]
- Updated dependencies [a89074a]
- Updated dependencies [319d6fa]
- Updated dependencies [d9bf777]
- Updated dependencies [bb91ae8]
- Updated dependencies [47b6392]
- Updated dependencies [8222fa8]
- Updated dependencies [785a7c3]
- Updated dependencies [d434481]
- Updated dependencies [f9f27a0]
- Updated dependencies [6866e2e]
- Updated dependencies [6866e2e]
- Updated dependencies [a90163d]
- Updated dependencies [02b1392]
- Updated dependencies [c26d643]
- Updated dependencies [dc9d1ff]
- Updated dependencies [74db43e]
- Updated dependencies [13e85be]
- Updated dependencies [13dc413]
- Updated dependencies [a20824f]
- Updated dependencies [eab4bba]
- Updated dependencies [bd504f5]
- Updated dependencies [38490db]
- Updated dependencies [e438a55]
- Updated dependencies [2205863]
- Updated dependencies [a122269]
- Updated dependencies [9fab076]
- Updated dependencies [74801d1]
- Updated dependencies [74801d1]
- Updated dependencies [17b5152]
- Updated dependencies [34c2407]
- Updated dependencies [7414fc8]
- Updated dependencies [031d97a]
- Updated dependencies [0c47e87]
- Updated dependencies [e01edb2]
- Updated dependencies [da46b2a]
- Updated dependencies [aeb9cf0]
- Updated dependencies [f79fa74]
- Updated dependencies [b358e79]
- Updated dependencies [5374967]
- Updated dependencies [8a218fc]
- Updated dependencies [1539aad]
- Updated dependencies [e1bfde3]
- Updated dependencies [cdd9f0a]
- Updated dependencies [fc92c62]
- Updated dependencies [3fe9d25]
- Updated dependencies [e9e344a]
- Updated dependencies [5ec398d]
- Updated dependencies [a8ee8a2]
- Updated dependencies [ee2aaf0]
- Updated dependencies [7eb613c]
- Updated dependencies [1986d25]
- Updated dependencies [2ecf6a7]
- Updated dependencies [fbe344b]
- Updated dependencies [8074feb]
- Updated dependencies [354dfcd]
- Updated dependencies [d887aa9]
- Updated dependencies [39fd5fb]
- Updated dependencies [4049efa]
- Updated dependencies [2d05cd4]
- Updated dependencies [5866877]
- Updated dependencies [ff648d7]
- Updated dependencies [27e4d65]
- Updated dependencies [2fe4a74]
- Updated dependencies [6aba7cb]
- Updated dependencies [0892156]
- Updated dependencies [81b4599]
- Updated dependencies [d7df639]
- Updated dependencies [c13ef04]
- Updated dependencies [6eaf404]
- Updated dependencies [79ed6f7]
- Updated dependencies [40320f1]
- Updated dependencies [49d652e]
- Updated dependencies [0fb0dda]
- Updated dependencies [0fb0dda]
- Updated dependencies [69df290]
- Updated dependencies [e3470ed]
- Updated dependencies [9ac5ae5]
- Updated dependencies [c082af6]
- Updated dependencies [9dacccf]
- Updated dependencies [6dbff8e]
- Updated dependencies [829fcf2]
- Updated dependencies [fd73f2b]
- Updated dependencies [eef8373]
- Updated dependencies [ee29ac3]
- Updated dependencies [c63ce2a]
- Updated dependencies [12b5aec]
- Updated dependencies [8b1740a]
- Updated dependencies [b88519e]
- Updated dependencies [e5b5c5b]
- Updated dependencies [ec66ac0]
- Updated dependencies [10f27b6]
- Updated dependencies [fe9e856]
- Updated dependencies [d4ff1a0]
- Updated dependencies [ae16687]
- Updated dependencies [b5e4ce6]
- Updated dependencies [7587fd4]
- Updated dependencies [efdf11a]
- Updated dependencies [2655ebd]
- Updated dependencies [14e9685]
- Updated dependencies [48bffe3]
- Updated dependencies [0cd578f]
- Updated dependencies [a33fce2]
- Updated dependencies [385aa12]
- Updated dependencies [8bb2c31]
- Updated dependencies [8d79bbd]
- Updated dependencies [b8f4acc]
- Updated dependencies [4145210]
- Updated dependencies [194e66c]
- Updated dependencies [57c51aa]
- Updated dependencies [3604371]
- Updated dependencies [1ed3360]
- Updated dependencies [73b7270]
- Updated dependencies [6762dd9]
- Updated dependencies [556f323]
- Updated dependencies [b445807]
- Updated dependencies [6abcb72]
- Updated dependencies [7735d1d]
- Updated dependencies [0c8c27e]
- Updated dependencies [273137d]
- Updated dependencies [9c51314]
- Updated dependencies [86edcaf]
- Updated dependencies [16d151b]
- Updated dependencies [10755db]
- Updated dependencies [ad3a640]
- Updated dependencies [fbaacfe]
- Updated dependencies [dbf576b]
- Updated dependencies [f0857d2]
- Updated dependencies [6b125a7]
- Updated dependencies [49a078e]
- Updated dependencies [062a232]
- Updated dependencies [7f80732]
- Updated dependencies [d770b15]
- Updated dependencies [ad2c286]
- Updated dependencies [9462d8a]
- Updated dependencies [4fa4f2c]
- Updated dependencies [b223072]
- Updated dependencies [e199adf]
- Updated dependencies [76b4ae4]
- Updated dependencies [ddbd08e]
- Updated dependencies [7614f8f]
- Updated dependencies [0368504]
- Updated dependencies [6663a66]
- Updated dependencies [03069ca]
- Updated dependencies [4c5023a]
- Updated dependencies [c63e998]
- Updated dependencies [34dc09b]
- Updated dependencies [fbb8bec]
- Updated dependencies [c47f5eb]
- Updated dependencies [aad9ad5]
- Updated dependencies [a552e86]
- Updated dependencies [efa2915]
- Updated dependencies [aa874c8]
- Updated dependencies [d220b9b]
- Updated dependencies [e7dda2c]
- Updated dependencies [9ab75ee]
- Updated dependencies [144702c]
- Updated dependencies [9324232]
- Updated dependencies [e0aed00]
- Updated dependencies [0561a98]
- Updated dependencies [4278c3b]
- Updated dependencies [e35db83]
- Updated dependencies [50d05cb]
- Updated dependencies [af6ca00]
- Updated dependencies [0ac6dab]
- Updated dependencies [9e4f1cf]
- Updated dependencies [5da3a8c]
- Updated dependencies [75ecaf4]
- Updated dependencies [f40b777]
- Updated dependencies [d07e8d1]
- Updated dependencies [637cfc6]
- Updated dependencies [72b08ee]
- Updated dependencies [3d2da4f]
- Updated dependencies [ad030d8]
- Updated dependencies [bf74607]
- Updated dependencies [3d2da4f]
- Updated dependencies [55a1feb]
- Updated dependencies [bf658d1]
- Updated dependencies [bf658d1]
- Updated dependencies [bf658d1]
- Updated dependencies [a7af1c1]
- Updated dependencies [3702be4]
- Updated dependencies [022e2d0]
- Updated dependencies [c1b52de]
- Updated dependencies [277275a]
- Updated dependencies [4a5396b]
- Updated dependencies [9d29223]
- Updated dependencies [7538f27]
- Updated dependencies [8a1f467]
- Updated dependencies [21c4bdd]
- Updated dependencies [2c683cf]
- Updated dependencies [2f2c6b9]
- Updated dependencies [5c083e8]
- Updated dependencies [86c9d53]
- Updated dependencies [bfdaba4]
- Updated dependencies [a5d7098]
- Updated dependencies [8441a01]
- Updated dependencies [0027c4a]
- Updated dependencies [0027c4a]
- Updated dependencies [c5d51f0]
- Updated dependencies [684f2f6]
- Updated dependencies [869fa76]
- Updated dependencies [74aae1e]
- Updated dependencies [2b4b970]
- Updated dependencies [e063a87]
- Updated dependencies [7811c3f]
- Updated dependencies [946395d]
- Updated dependencies [755e285]
- Updated dependencies [07585bf]
- Updated dependencies [2695de7]
- Updated dependencies [0a4b0fb]
- Updated dependencies [b373263]
- Updated dependencies [d3b0a40]
- Updated dependencies [5e1342a]
- Updated dependencies [a68430a]
- Updated dependencies [6da8c3c]
- Updated dependencies [fec60e0]
- Updated dependencies [c0f9fdb]
- Updated dependencies [2e20454]
- Updated dependencies [88d6020]
- Updated dependencies [1ea3fe9]
- Updated dependencies [3e0fd7a]
- Updated dependencies [f552fa8]
- Updated dependencies [b339465]
- Updated dependencies [e15a87c]
- Updated dependencies [dc4755c]
- Updated dependencies [4793aa4]
- Updated dependencies [25b8ef3]
- Updated dependencies [4799600]
- Updated dependencies [3a054cb]
- Updated dependencies [f934a41]
- Updated dependencies [0c64014]
- Updated dependencies [13d85bb]
- Updated dependencies [a7bdac4]
- Updated dependencies [a7bdac4]
- Updated dependencies [c3842ac]
- Updated dependencies [916531a]
- Updated dependencies [916531a]
- Updated dependencies [7e3822c]
- Updated dependencies [f91ab5a]
- Updated dependencies [7e3822c]
- Updated dependencies [3cc45cc]
- Updated dependencies [3a2f4c0]
- Updated dependencies [5b7dbb8]
- Updated dependencies [8d36669]
- Updated dependencies [3ba5206]
- Updated dependencies [e26cf9a]
- Updated dependencies [6e0b16a]
- Updated dependencies [7c3cc88]
- Updated dependencies [9b1dc99]
- Updated dependencies [f3fe660]
- Updated dependencies [3739d8d]
- Updated dependencies [f4a8eed]
- Updated dependencies [8f36f6b]
- Updated dependencies [80a9f99]
- Updated dependencies [11a7f96]
- Updated dependencies [9f13ee8]
- Updated dependencies [b357250]
- Updated dependencies [75c2658]
- Updated dependencies [35f2055]
- Updated dependencies [fb4e0bb]
- Updated dependencies [7d846b5]
- Updated dependencies [fc5d509]
- Updated dependencies [71de060]
- Updated dependencies [0afb1b2]
- Updated dependencies [6fd87b7]
- Updated dependencies [d359857]
- Updated dependencies [3238750]
- Updated dependencies [86dc686]
- Updated dependencies [f23e051]
- Updated dependencies [aaa5c1d]
- Updated dependencies [bed8306]
- Updated dependencies [04c8930]
- Updated dependencies [91e4652]
- Updated dependencies [001c04b]
- Updated dependencies [ef777b8]
- Updated dependencies [be25e2d]
- Updated dependencies [8ce974c]
- Updated dependencies [2d3aa8c]
- Updated dependencies [85a1b9d]
- Updated dependencies [361ea24]
- Updated dependencies [ba5c754]
- Updated dependencies [be646ed]
- Updated dependencies [0fd2d08]
- Updated dependencies [69c39b1]
- Updated dependencies [488b3ed]
- Updated dependencies [501c864]
- Updated dependencies [7eda096]
- Updated dependencies [ea1751b]
- Updated dependencies [3fd4d6b]
- Updated dependencies [a00f335]
- Updated dependencies [b1e1dcf]
- Updated dependencies [700ec85]
- Updated dependencies [8bceb6a]
- Updated dependencies [9da2f4b]
- Updated dependencies [8771726]
- Updated dependencies [ef0f6a1]
- Updated dependencies [9eaa209]
- Updated dependencies [ac09e7b]
- Updated dependencies [768ec4b]
- Updated dependencies [4bc963c]
- Updated dependencies [ba0084e]
- Updated dependencies [a8d2fd7]
- Updated dependencies [462935d]
- Updated dependencies [0ecc2c4]
- Updated dependencies [d6e0967]
- Updated dependencies [519089e]
- Updated dependencies [16e7a80]
- Updated dependencies [61de599]
- Updated dependencies [bede9de]
- Updated dependencies [044d201]
- Updated dependencies [12333ba]
- Updated dependencies [82b29fe]
- Updated dependencies [e7a6cc7]
- Updated dependencies [e7a6cc7]
- Updated dependencies [8c3f9d9]
- Updated dependencies [4d278c9]
- Updated dependencies [76bf6c5]
- Updated dependencies [76bf6c5]
- Updated dependencies [1a95c74]
- Updated dependencies [d5da45b]
- Updated dependencies [5114b0e]
- Updated dependencies [3694d3b]
- Updated dependencies [d62d973]
- Updated dependencies [e62dcc5]
- Updated dependencies [5e879ea]
- Updated dependencies [1404938]
- Updated dependencies [9182ff6]
- Updated dependencies [272fec0]
- Updated dependencies [693e100]
- Updated dependencies [7253344]
- Updated dependencies [da6f0ce]
- Updated dependencies [0c1829a]
- Updated dependencies [7fa9873]
- Updated dependencies [bc02a77]
- Updated dependencies [0aaad18]
- Updated dependencies [67103cc]
- Updated dependencies [36fa4ff]
- Updated dependencies [c594e1c]
- Updated dependencies [e170d42]
- Updated dependencies [f5a400a]
- Updated dependencies [7b293c4]
- Updated dependencies [3fb74b6]
- Updated dependencies [d3175d5]
- Updated dependencies [70aa4c7]
- Updated dependencies [b399cb8]
- Updated dependencies [a9782b3]
- Updated dependencies [8196881]
- Updated dependencies [8d208a4]
- Updated dependencies [5493b88]
- Updated dependencies [663b7c0]
- Updated dependencies [c708de6]
- Updated dependencies [50df124]
- Updated dependencies [3cb8553]
- Updated dependencies [70943dd]
- Updated dependencies [794e71c]
- Updated dependencies [3e05ed1]
- Updated dependencies [2081a5e]
- Updated dependencies [892eb66]
- Updated dependencies [2cba2eb]
- Updated dependencies [839aae5]
- Updated dependencies [bf03ebb]
- Updated dependencies [2c3574c]
- Updated dependencies [1335c6b]
- Updated dependencies [bdb19ca]
- Updated dependencies [d8c611d]
- Updated dependencies [ec0316e]
- Updated dependencies [8bb2417]
- Updated dependencies [946a173]
- Updated dependencies [c88467d]
- Updated dependencies [2ac698b]
- Updated dependencies [462b4f9]
- Updated dependencies [138dacf]
- Updated dependencies [7f4258f]
- Updated dependencies [1ac1c24]
- Updated dependencies [97ca257]
- Updated dependencies [b889c40]
- Updated dependencies [104cd1a]
- Updated dependencies [f1d795b]
- Updated dependencies [b3d1415]
- Updated dependencies [ea150b7]
- Updated dependencies [636432c]
- Updated dependencies [078e581]
- Updated dependencies [18e4ac1]
- Updated dependencies [51058ef]
- Updated dependencies [8c93af7]
- Updated dependencies [f125ce4]
- Updated dependencies [b16ee8b]
- Updated dependencies [bbfccbd]
- Updated dependencies [86d0a8c]
- Updated dependencies [d089dac]
- Updated dependencies [3557366]
- Updated dependencies [29c70ca]
- Updated dependencies [b5e7ba5]
- Updated dependencies [1e4841a]
- Updated dependencies [38a278b]
- Updated dependencies [bb82da1]
- Updated dependencies [85ea12f]
- Updated dependencies [e9fb529]
- Updated dependencies [7b55ea9]
- Updated dependencies [eed73a3]
- Updated dependencies [39951d2]
- Updated dependencies [46e2400]
- Updated dependencies [6dda0ce]
- Updated dependencies [b95b1ef]
- Updated dependencies [d8b7ef4]
- Updated dependencies [276ca30]
- Updated dependencies [5901871]
- Updated dependencies [2771575]
- Updated dependencies [57cde8c]
- Updated dependencies [0e0ddac]
- Updated dependencies [53dda03]
- Updated dependencies [ba1f164]
- Updated dependencies [20f052d]
- Updated dependencies [f2bf293]
- Updated dependencies [32b9c6b]
- Updated dependencies [9467a1b]
- Updated dependencies [18a7f60]
- Updated dependencies [5780fa4]
- Updated dependencies [4e0ff3e]
- Updated dependencies [e5a24dd]
- Updated dependencies [8b65633]
- Updated dependencies [c268b72]
- Updated dependencies [2f380dd]
- Updated dependencies [d68d129]
- Updated dependencies [28d0dbb]
- Updated dependencies [5651647]
- Updated dependencies [a20dcae]
- Updated dependencies [5d46f43]
- Updated dependencies [c9aaee9]
- Updated dependencies [3d6f230]
- Updated dependencies [7eb0b19]
- Updated dependencies [8e6ab05]
- Updated dependencies [e756782]
- Updated dependencies [aee9c47]
- Updated dependencies [0e75081]
- Updated dependencies [45b4922]
- Updated dependencies [31204d1]
- Updated dependencies [ec2f5d5]
- Updated dependencies [2c881fb]
- Updated dependencies [1bdf674]
- Updated dependencies [86d36e9]
- Updated dependencies [5f99582]
- Updated dependencies [63f962f]
- Updated dependencies [df8d020]
- Updated dependencies [6f09464]
- Updated dependencies [772b356]
- Updated dependencies [4008e62]
- Updated dependencies [b64bb72]
- Updated dependencies [b861525]
- Updated dependencies [6903c93]
- Updated dependencies [4b06a54]
- Updated dependencies [ebbb5b8]
- Updated dependencies [3ab9136]
- Updated dependencies [a81b7cb]
- Updated dependencies [eeb3117]
- Updated dependencies [a5fcd06]
- Updated dependencies [56076fd]
- Updated dependencies [fdb9a07]
- Updated dependencies [57958aa]
- Updated dependencies [59775a0]
- Updated dependencies [cd65eb7]
- Updated dependencies [744211f]
- Updated dependencies [87956dc]
- Updated dependencies [3482f3d]
- Updated dependencies [a6a369e]
- Updated dependencies [9dd93d0]
- Updated dependencies [0b2b309]
- Updated dependencies [b824a66]
- Updated dependencies [5c4e752]
- Updated dependencies [4ab2e7e]
- Updated dependencies [589049b]
- Updated dependencies [10e4a77]
- Updated dependencies [d0f308c]
- Updated dependencies [7f328cd]
- Updated dependencies [69dbb3c]
- Updated dependencies [e9e31e9]
- Updated dependencies [4dc41e6]
- Updated dependencies [eb05ea2]
- Updated dependencies [aeeb13f]
- Updated dependencies [4985dde]
- Updated dependencies [a7e6e07]
- Updated dependencies [55a4898]
- Updated dependencies [b62463f]
- Updated dependencies [f87239a]
- Updated dependencies [2ae8c89]
- Updated dependencies [a4daa85]
- Updated dependencies [72877bc]
- Updated dependencies [99c0696]
- Updated dependencies [b64980a]
- Updated dependencies [2a0f0b7]
- Updated dependencies [bbb98c4]
- Updated dependencies [118bee4]
- Updated dependencies [1bb9536]
- Updated dependencies [2bf71ce]
- Updated dependencies [c1af99c]
- Updated dependencies [14208f2]
- Updated dependencies [99a6a78]
- Updated dependencies [99a6a78]
- Updated dependencies [1a8ba3f]
- Updated dependencies [1a8ba3f]
- Updated dependencies [3ac22c9]
- Updated dependencies [ceef714]
- Updated dependencies [b388cfe]
- Updated dependencies [6bc7643]
- Updated dependencies [672bda0]
- Updated dependencies [3e54f99]
- Updated dependencies [710c2da]
- Updated dependencies [5d759b1]
- Updated dependencies [847e424]
- Updated dependencies [64bc7fa]
- Updated dependencies [86aaff3]
- Updated dependencies [ddab8b9]
- Updated dependencies [e41642d]
- Updated dependencies [ff784ef]
- Updated dependencies [3d2e8fd]
- Updated dependencies [165bc50]
- Updated dependencies [cd49bd5]
- Updated dependencies [cfd237f]
  - @objectstack/spec@18.3.0
  - @object-ui/fields@18.3.0
  - @object-ui/i18n@18.3.0
  - @object-ui/react@18.3.0
  - @object-ui/components@18.3.0
  - @object-ui/types@18.3.0
  - @object-ui/core@18.3.0
  - @object-ui/permissions@18.3.0

## 18.2.0

### Minor Changes

- 9a0af4e: **BREAKING** Object UI's changes from its 18.1.0 release to the day it moved into this repository, released here as one entry. They are objectui commits `a3c0da9`..`9e1fe03`, the release commit to the freeze. Their 65 changesets came across with the code under `ui/.changeset/`, which `changeset version` does not read, so this entry carries them into the release. Each of those 65 files stays in `ui/.changeset/` unchanged, as the full record of its change. Five of the changes are breaking retirements; each has a paragraph below and points at the file that holds its migration table.
  
  <!-- adr-0087: not-required (no-migration-prescription) The five retirements below shipped in objectui before it merged into this repository, and each one is an `@object-ui/*` surface: a renderer node type and its schema (`html`), a widget source member (`module`), exports nothing read, three providers that duplicated `@object-ui/react` and `@object-ui/app-shell` names, and nine `@object-ui/types` schema keys. None is an `@objectstack/spec` key, object definition or stored shape, so the ADR-0087 registries in `packages/spec` have no entry to write and `objectstack migrate meta` has nothing to rewrite. objectui had no conversion registry; each old spelling is refused by name, at validation or by the compiler, and each change ships its own migration in the original changeset this entry points to, which is why this entry does not restate them (maintainer ruling 28 = B on objectstack#25831). -->
  
  ### The raw-HTML `html` node type is retired (objectui#13449, PR #13475)
  
  `@object-ui/components` no longer registers `html` or `ui:html`, `@object-ui/core` drops it from the public blocks, and `@object-ui/types` no longer exports `HtmlSchema`. Its renderer wrote the authored string into the page with no sanitiser. A page that still names the node draws the unknown-component panel, and `objectui validate` refuses `type: "html"` by name. The `html` field type is a different layer and stays. Migration: `ui/.changeset/13449-retire-html-renderer.md`.
  
  ### The `module` widget source is retired (objectui#13450, PR #13473)
  
  `WidgetRegistry` no longer loads a widget's code from a URL at runtime, and `@object-ui/types` no longer exports `WidgetSourceModule`. That loader was a runtime dynamic import and needed `unsafe-eval` under a strict content security policy. A manifest that still declares the `module` source is refused before anything is fetched, with a message that names both replacement sources. Migration: `ui/.changeset/13450-retire-widget-module-source.md`.
  
  ### Nine zero-consumer modules are retired and the runner is private (objectui#13453 part 1, PR #13506)
  
  `@object-ui/core` drops the fluent schema builders and the drag-and-drop, keyboard and sharing protocol bridges. `@object-ui/react` drops `useFocusTrap`, `useFocusReturn`, `useRovingFocus`, `usePageTransition`, `useSchemaPersistence` and `createLocalStorageAdapter`. `@object-ui/collaboration` drops `LiveCursors`. The test-only reset helpers are no longer on the package roots of `@object-ui/core`, `@object-ui/app-shell`, `@object-ui/types` and `@object-ui/plugin-detail`. Nothing in ObjectUI read any of them. `@object-ui/runner` is now private. Details: `ui/.changeset/13453-core-retire-dead-modules.md`, `13453-react-retire-dead-hooks.md`, `13453-collaboration-retire-live-cursors.md` and `13453-test-helpers-off-barrels.md`.
  
  ### The providers trio is retired (objectui#13453 part 2, PR #13507)
  
  `@object-ui/providers` no longer exports `DataSourceProvider` / `useDataSource`, `MetadataProvider` / `useMetadata` or `ThemeProvider` / `useTheme`. They duplicated names that `@object-ui/react` and `@object-ui/app-shell` publish with different implementations. `UploadProvider` and the upload adapters are unchanged. Migration: `ui/.changeset/13453-providers-retire-trio.md`.
  
  ### Nine duration keys carry their unit in their name (objectstack#25762, PR #13515)
  
  Nine keys on `carousel`, the three chatbot nodes, `ActionSchema`, `ActionSchema.retry`, `toast`, `tooltip`, `hover-card` and `report` now end in `Ms` or `Seconds`. The value and its unit do not change. An old key is refused at its own path with a message that names the new key, and its TypeScript member is `never`. Migration table: `ui/.changeset/25762-duration-keys-carry-unit.md`.
  
  ### Also in this range
  
  - Every package's `react` / `react-dom` peer range is `^19.0.0` (was `^18.0.0 || ^19.0.0`): a React 18 host is no longer supported (objectui#13465, PR #13481).
  - The `react-pages` capability (`kind: 'react'` pages) now defaults to off in `@object-ui/core`; a host turns it on. The Console sets zod's `jitless` before any module runs, so zod no longer probes for `eval` (PR #13526).
  - An invalid `gantt` block is refused with each schema issue named, instead of drawn (objectui#13459, PR #13490). An action's `confirmText` or `successMessage` with no template hole is shown exactly as written (objectui#13476, PR #13482).
  - A record section whose fields are all empty folds into one "Show N empty fields" row (objectui#13386, PR #13483). The list, gallery, map and timeline record preview mounts `RecordDetailPanel` (PR #13486).
  - Bulk actions keep each failed record's id and reason, and refresh the bound list once per run (objectui#13442, PR #13474). The AI build chat's plan card says how the build will land (objectui#12724, PR #13508). Assistant answers render text and charts in stream order (objectui#13492, PR #13500).
  - Inline locale-map labels and descriptions on reports and pages show in the viewer's language (objectui#13470, #13488; PRs #13487, #13501). Positions show by label in a permission set's assigned users (objectui#13477, PR #13493). The translation preview draws the `positions` and `permissions` groups (objectui#13478, PR #13485). Calendar events with a lookup `titleField` show the record's display name (PR #13480). Unlabeled datasource enum selects get readable option labels (objectui#13353, PR #13499).
  - More console pages are translated (objectui#13460, PRs #13489, #13503). Icon-only buttons have accessible names and clickable controls are keyboard-reachable (objectui#13461, PR #13494).
  - Every published package declares `sideEffects` (objectui#13464, PR #13495). One `react` 19.3.0 line and one `zod` `^4.6.5` range across the packages, and single-copy pins for `@ai-sdk/react`, `ai` and `better-auth` (objectstack#25685, #25727; PRs #13472, #13496, #13512).
  - Tooling and test-only changes for the merge, which publish nothing: workspace-root readers and test assumptions (objectstack#25723, #25733; PRs #13484, #13498) and warm test imports (objectstack#25763, PR #13513).
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed

### Patch Changes

- 80f267d: refactor(ui)!: the renderer runs `@objectstack/sdui-parser`, and `@object-ui/sdui-parser` is deleted (#25712)
  
  Clause-②: yes (narrowing: a `type-mismatch` or `member-type-mismatch` the html-tier compile used to grade `warning` is now an `error`, so a page that carried one now refuses to compile instead of rendering with the value dropped)
  Metadata-protocol: none
  
  The renderer and the save gate each ran their own copy of the SDUI parser. The previous change under this card made `@objectstack/sdui-parser` the one body. This change moves every `@object-ui/*` package, the console and the examples onto it, and deletes `ui/packages/sdui-parser`. There is no forwarding release of `@object-ui/sdui-parser`: it leaves the fixed version group, and the 18.1 line on npm is its last.
  
  - **Dependencies.** Each package above now depends on `@objectstack/sdui-parser` where it depended on `@object-ui/sdui-parser`. The console's `gen-manifest.ts` moved from the deleted package to `ui/apps/console/scripts/`.
  - **Severity, the one narrowing.** The renderer's copy graded a `type-mismatch` as an `error` only beside an `enum` arm, and as a `warning` otherwise. The kept rule grades every `type-mismatch` and `member-type-mismatch` an `error`, which is what the save gate already did. So an html-tier page whose attribute does not fit the declared type now shows the compile-error block naming the prop, where it rendered the block with that value dropped. Example: `<list-view columns='["name","amount"]' />` (a string where `columns` is declared `array`). A page the save gate accepted is not affected, because the save gate already refused it.
  - **Body-dialect messages.** The retired `body` child-list key's `unknown-prop` message now ends `("body" is its retired spelling)`, and its `not-a-container` message drops the `(objectui#6771)` parenthetical.
  
  Migration: none for a page the save gate accepted. A page that relied on the warning has a value the declared type does not take: write it in the declared type, for example `columns={['name','amount']}`.
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling, object definition, stored row or stored shape is added, removed, renamed or re-shaped, so there is nothing for `objectstack migrate meta` to rewrite. What narrows is the renderer's grading of a value that does not fit its declared type, which the save gate already refused, so no page saved through the gate changes verdict. The repair of a page written around the gate is the author's per diagnostic, which no ledger entry can derive. The other categories are closed on facts: no ADR-0087 id is named or touched (not registered or already-registered); the deleted `@object-ui/sdui-parser` stays published on npm at 18.1 and is deprecated there by the maintainer after 18.2, and no package in this change is unpublished (not unpublished); nothing exported by a package above is removed or narrowed (not runtime-interface-only, type-surface-only or runtime-export-retired). -->
- 4391c50: fix(plugin-dashboard): a `compareTo` KPI tile shows its number when the reader picks All time, instead of the executor's "compareTo needs a dated window to shift" error
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** A dataset-bound widget with `compareTo` always sent `compareTo` to the dataset executor, but lowered a `timeDimensions` window only when its resolved filter held a closed `{ $gte, $lte }` date pair. Picking **All time** on the dashboard's date-range filter removes that pair, so the executor refused the query and the tile showed a 400 error where its number belonged. The same tile without `compareTo` showed its number.
  - **Now.** When the resolved filter carries no date condition at all on the compared field (on any field when `compareTo.dimension` is omitted), the widget asks for no comparison: the query is the one a widget without `compareTo` sends, and the tile shows its number with no comparison badge.
  - **Unchanged: an author-written window that is not closed stays an error.** A one-bound window (`{ $gte: '{current_year_start}' }`, a YTD tile), an exclusive bound or a single day is still sent with `compareTo`, and the executor still refuses it and names the fix. The executor and the spec define a comparison only against a two-bound window. Two dated fields with no `compareTo.dimension` stay the executor's ambiguity error.
- 6ea429d: chore(ui): every ui package whose `test` script calls `vitest` now declares `vitest` as a devDependency, so `pnpm --filter @object-ui/PKG test` runs from the repository root
  
  Clause-②: no
  Metadata-protocol: none
  
  The package `test` scripts run `vitest run --root ../.. packages/PKG/`. A pnpm script resolves its binaries from the package's own `node_modules/.bin` and the workspace root's, and vitest was installed only under `ui/node_modules/.bin`, so 24 of the 41 ui packages with a `test` script failed with `vitest: not found` from both the repository root and `ui/`. Each of them now declares `vitest: ^4.1.10`, the range `ui/package.json` and the other 17 packages already declare; the lockfile resolves every new entry to the snapshot those packages already use, so no package gains a copy. Nothing a consumer installs changes: only the `devDependencies` field of the published `package.json` moves.
- Updated dependencies [384bb7b]
- Updated dependencies [fc4ac58]
- Updated dependencies [a0fac02]
- Updated dependencies [ab0bc89]
- Updated dependencies [42d9fe8]
- Updated dependencies [2af790f]
- Updated dependencies [cc10e74]
- Updated dependencies [8654435]
- Updated dependencies [888d686]
- Updated dependencies [f6ba134]
- Updated dependencies [b77bb37]
- Updated dependencies [f1ddace]
- Updated dependencies [9993165]
- Updated dependencies [557973d]
- Updated dependencies [49653f9]
- Updated dependencies [6021b5e]
- Updated dependencies [7cd2ebf]
- Updated dependencies [4bcc4df]
- Updated dependencies [47af3dd]
- Updated dependencies [07586f5]
- Updated dependencies [fa44dd2]
- Updated dependencies [0c81694]
- Updated dependencies [4034f47]
- Updated dependencies [52f3f51]
- Updated dependencies [d727348]
- Updated dependencies [80f267d]
- Updated dependencies [5e113b3]
- Updated dependencies [493a6c4]
- Updated dependencies [d65cbb6]
- Updated dependencies [f00e8d5]
- Updated dependencies [d1663ba]
- Updated dependencies [2163e80]
- Updated dependencies [b00fc55]
- Updated dependencies [dd5e355]
- Updated dependencies [e2a4b6a]
- Updated dependencies [934810c]
- Updated dependencies [3446d43]
- Updated dependencies [436d284]
- Updated dependencies [dc71845]
- Updated dependencies [6d9d3ef]
- Updated dependencies [be531f6]
- Updated dependencies [f0b33ee]
- Updated dependencies [9ca36b1]
- Updated dependencies [39a78b1]
- Updated dependencies [9a0af4e]
- Updated dependencies [dfaad4d]
- Updated dependencies [c8cb510]
- Updated dependencies [c7aa9cd]
- Updated dependencies [326a559]
- Updated dependencies [054652b]
- Updated dependencies [9c3097e]
- Updated dependencies [326a559]
- Updated dependencies [4f7e041]
- Updated dependencies [326a559]
- Updated dependencies [7bbc0b9]
- Updated dependencies [cc378e9]
- Updated dependencies [c86c823]
- Updated dependencies [ef025fe]
- Updated dependencies [326a559]
- Updated dependencies [1bbb7bf]
- Updated dependencies [e843b5b]
- Updated dependencies [4f48d2b]
- Updated dependencies [9598405]
- Updated dependencies [0b76a1f]
- Updated dependencies [9494dd8]
- Updated dependencies [8061f33]
- Updated dependencies [617f27e]
- Updated dependencies [f00cbe3]
- Updated dependencies [9f16f16]
- Updated dependencies [b3ed6c8]
- Updated dependencies [b029c90]
- Updated dependencies [495fa07]
- Updated dependencies [0e7be7e]
- Updated dependencies [b727956]
- Updated dependencies [3b480e0]
- Updated dependencies [af13616]
- Updated dependencies [14b5597]
- Updated dependencies [6ea429d]
- Updated dependencies [4548ba3]
- Updated dependencies [0489214]
- Updated dependencies [6a2866a]
- Updated dependencies [48a9d9d]
- Updated dependencies [57ab06b]
- Updated dependencies [3a2d38c]
- Updated dependencies [17f8217]
- Updated dependencies [5e7cf63]
- Updated dependencies [6e47e16]
  - @objectstack/spec@18.2.0
  - @object-ui/components@18.2.0
  - @object-ui/react@18.2.0
  - @object-ui/i18n@18.2.0
  - @object-ui/types@18.2.0
  - @object-ui/core@18.2.0
  - @object-ui/fields@18.2.0
  - @object-ui/permissions@18.2.0

## 18.1.0

### Patch Changes

- 1d178e0: dashboard: a dataset chart draws its null bucket under the name the dataset declares for it (`fields[].nullLabel`, the dimension's `nullLabel` resolved by the server), over the global `chart.nullCategory` default. System Overview's "Events by User" now reads "System" for the rows the platform writes itself instead of "(None)". A column without one keeps the locale default, and a two-dimension pivot takes a declared name only when both dimensions declare the same one (objectstack#25330).
- Updated dependencies [8556295]
- Updated dependencies [cd14d8e]
- Updated dependencies [8701f1e]
- Updated dependencies [5235d6d]
- Updated dependencies [8e649da]
- Updated dependencies [7c405b7]
- Updated dependencies [0093b2c]
- Updated dependencies [813c3d9]
- Updated dependencies [3aafc0d]
- Updated dependencies [601c406]
- Updated dependencies [b911ebb]
- Updated dependencies [0d12e95]
- Updated dependencies [ff77cfc]
- Updated dependencies [49a536d]
- Updated dependencies [241cb78]
- Updated dependencies [404ccae]
- Updated dependencies [ec627ab]
- Updated dependencies [0f4adc3]
- Updated dependencies [fa31856]
- Updated dependencies [8e90779]
- Updated dependencies [f1a4b08]
- Updated dependencies [7f60e9d]
- Updated dependencies [d9aff15]
- Updated dependencies [4eeb174]
- Updated dependencies [afcf654]
- Updated dependencies [2c3dc72]
- Updated dependencies [cee3bc5]
- Updated dependencies [2958f17]
- Updated dependencies [a78608f]
- Updated dependencies [1d178e0]
- Updated dependencies [2c4e5f5]
- Updated dependencies [6fb31dc]
- Updated dependencies [fbb4b23]
- Updated dependencies [f3044f7]
- Updated dependencies [c8f8b10]
- Updated dependencies [ad74e98]
  - @object-ui/types@18.1.0
  - @object-ui/components@18.1.0
  - @object-ui/fields@18.1.0
  - @object-ui/i18n@18.1.0
  - @object-ui/react@18.1.0
  - @object-ui/permissions@18.1.0
  - @object-ui/core@18.1.0

## 18.0.0

### Major Changes

- 6f3299f: objectui moves to major 18, following `@objectstack/*` from 17 to 18 (objectui#12334). objectui's major is not a count of its own breaking changes: it tracks the major of the `@objectstack/spec` its packages depend on, so that the same major means compatible across the two projects. These packages already declare `@objectstack/*` on the 18 line (objectui#12030), so every package in the fixed release group crosses to 18 together. It is the one `major` that rule admits: objectui's own breaking changes ship as `minor`, described in their entries.
  
  The 18 line is released from Changesets pre mode on the `next` tag (`.changeset/pre.json`), as `@objectstack/*` 18 is: these releases are `18.0.0-next.N` on the npm `next` dist-tag, and they do not move `latest`. The first `18.0.0` on `latest` comes when `@objectstack` 18 is generally available and this repository leaves pre mode.
  
  What a consumer must do to take it is in the `@objectstack/*` 18 entry of this release (objectui#12030): move its own `@objectstack/*` packages to the 18 line at the same time.

### Minor Changes

- d92b2a1: The metric sub-caption is retired on the reader side (objectui#11389, ruling C, the objectui half after `@objectstack/spec` 17.7.0). **BREAKING** for any dashboard that drew a caption under a metric's value.
  
  A metric tile used to draw a sub-caption under its value from the widget's `options.description`, translated by a client bundle entry at `dashboards.NAME.widgets.ID.subCaption`. The spec never declared that options key, and its only writer was the server's `translateDashboard` overlay. `@objectstack/spec` 17.7.0 removed the overlay and refuses a `subCaption` translation entry by name. objectui now stops reading both:
  
  - **`@object-ui/plugin-dashboard`.** No metric tile draws a sub-caption, on either dashboard surface (`DashboardRenderer`, `DashboardGridLayout`), whether the tile is dataset-bound or a stored inline metric. An authored `options.description` (a string or a per-locale map) draws nothing, and neither does a bundle `subCaption` entry. A widget's one authored description, `widget.description`, still draws as the card-header subtitle on `DashboardRenderer`, translated through the widget's `description` bundle key. Nothing on the package entry is removed: the sub-caption resolver module and `DatasetWidget`'s `subCaption` prop were internal.
  - **`@object-ui/i18n`.** `useObjectLabel()` no longer returns `widgetSubCaption`. This removes a member of a published hook's return value: a caller that destructured it no longer compiles, and has nothing to call instead, because the key it read is refused by the spec.
  - **`@object-ui/sdui-parser`.** `CONSUMED_WIDGET_OPTION_KEYS` drops `'description'` and is now exactly the five keys the spec declares (`dateGranularity`, `limit`, `sortBy`, `sortOrder`, `stageOrder`). So `validateTree` reports an authored `options.description` on a dataset-bound dashboard widget as an `unconsumed-widget-option` **warning**, where it used to report nothing. It is a warning, not an error, and the widget's `suppressWarnings` escape hatch still applies.
  
  **Clause-②: no (narrowing).** One export member is removed (`useObjectLabel().widgetSubCaption`) and one exported constant loses a member (`CONSUMED_WIDGET_OPTION_KEYS`). Nothing is added and no accepted input widens.
  
  If a caption under a metric's value is wanted again, it returns as a declared widget-level key outside `options`, not as `options.description` (ruling C).
- fd060f0: The `object-metric` and `object-pivot` registrations no longer declare
  `objectName` required, so the page compile accepts a node whose `dataSource`
  binding names the object, and a node that names its object in neither place
  shows a hint instead of a value or an empty table (objectui#11605).
  
  `@objectstack/spec`'s `object-metric` row leaves `objectName` optional, because
  the node's `dataSource` binding can supply it; `object-pivot` has no spec row,
  and the binding doc says a bound node needs no `objectName` of its own. Both
  renderers agree: `dataSource.object` lands on `objectName` before the block
  reads the node. The registrations still declared `required: true`, and the page
  compile reads them, so a bound node with no `objectName` of its own was refused
  with `missing-required-prop` and the save failed.
  
  **Clause-②: yes (widening)** — an `object-metric` or `object-pivot` node that
  names its object through `dataSource.object` and sets no `objectName` now
  compiles and saves. A node that names its object in neither place also compiles
  now, and shows "No object named: set objectName or dataSource.object." where the
  metric used to draw a bare dash and the pivot an empty state saying its query
  returned no records. A metric with an authored `fallbackValue`, and a pivot with
  inline `data` or a `bind` path, show no hint and render as before.
  `object-data-table` is unchanged: it reads no binding, so its `objectName` stays
  required. The published `objectName` inputs now carry a description that says
  the binding can supply them.
- c5406c2: Depend on the `@objectstack/*` 18 prerelease line (objectui#12030).
  
  Every `@objectstack/*` range these packages declare in `dependencies` or `peerDependencies` moves from `^17.x` to `^18.0.0-next.0`, the `next` prerelease of `@objectstack/*` 18 (raised to `^18.0.0-next.1` by objectui#12370 before release).
  
  **Breaking for consumers:** an install that resolves `@objectstack/spec` (or `@objectstack/client`, `@objectstack/formula`, `@objectstack/lint`) 17.x no longer satisfies these ranges. A consumer must move its own `@objectstack/*` packages to the 18 line, starting with `18.0.0-next.1` (objectui#12370), at the same time as it takes this release.
  
  **objectui's own surface moves with it:**
  
  - `element:record_picker`'s registration stops publishing the `object`, `filter`, `sort` and `limit` inputs, which spec 18 retires; a JSX page that writes one now gets `unknown-prop`.
  - The `CapabilityMultiSelectField` widget's curated capability set (`@object-ui/fields`) follows spec 18: `manage_mailboxes` in, `manage_org_presentation` out.
  - `element:number` and `element:repeater` nodes that bind no object are accepted, as spec 18's row and `PageComponentSchema` accept them; the two `ELEMENT_*_OBJECT_REQUIRED` refusals are gone.
  
  **Retired with the spec:** `@objectstack/spec` 18 tombstones `object-grid`'s `defaultFilters` and refuses it by name, and `ObjectGrid` and `ObjectView` stop reading it (`table.defaultFilters` on an `object-view` included). A view that still carries it renders unfiltered: rename the key to `filter`, whose value is the same rule array.
- e8fc452: Both dashboard surfaces draw a widget's legacy `component` envelope the way it is authored: a `metric-card` node draws as before, and any other node draws the retired-format prompt (objectui#12254, the follow-on ruling C on objectui#12163 named).
  
  BREAKING (`@object-ui/plugin-dashboard`): a stored widget whose `component` holds any node other than a `metric-card` (a `custom` widget's `text`, `statistic`, `object-chart`, `object-data-table`, `card`, a node with no `type`, or a primitive) no longer draws that node. `DashboardRenderer` and `DashboardGridLayout` draw "This widget uses a retired data format. Edit it to bind a dataset." in its tile instead, and the node sends no query. (The bump is `minor` by this repo's release model: objectui's major follows the `@objectstack` family major, and its own breaking changes ship as `minor` with the breaking semantics stated here.)
  
  - FROM `{ "id": "w", "type": "custom", "component": { "type": "object-chart", "objectName": "invoice", "chartType": "bar" } }` drawing the chart, the dashboard filter bar scoping its query.
  - TO the same stored widget drawing the retired-format prompt. Write it in the spec form, bound to a dataset (ADR-0021): `{ "id": "w", "type": "bar", "dataset": "invoices", "dimensions": ["region"], "values": ["amount"] }`, or put a `metric-card` in the slot: `{ "id": "w", "component": { "type": "metric-card", "title": "Revenue", "value": "$1.2M" } }`.
  
  Why: since objectui#12163 both zod faces and `DashboardWidgetSchema['component']` take a `metric-card` only in this slot and refuse every other node by name, while the surfaces still drew whatever a stored envelope held. `@objectstack/spec` declares neither the envelope nor a `custom` widget, and its strict `DashboardWidget` refuses a `component` key outright. A read-only census of stored use found no producer of a non-`metric-card` envelope node outside tests and docs (the count is on objectui#12254), so the draw now matches the authoring rule. The accept set is read from the same closed list, `DASHBOARD_COMPONENT_WIDGET_TYPES`, through one predicate both surfaces share, `isRetiredEnvelopeNode`. The `object-metric` node objectui#11466 retired in this slot is one case of it.
  
  Also changed with it:
  
  - A `custom` widget with no `component` drew a prompt to "set `component` to a UIComponent schema" on `DashboardRenderer`, which this change made false. It now draws the labelled placeholder `DashboardGridLayout` already drew for it, "「custom」chart type is not supported yet".
  - The dashboard filter bar no longer scopes an `object-chart` or `object-data-table` placed in the envelope, since neither draws there.
  
  Unchanged: a `metric-card` in the envelope or directly in `widgets[]`, a widget with no `component`, and the retired-format prompt's wording. No placeholder, prop, export or i18n key is added.
- ff9df88: Depend on `@objectstack/*` `18.0.0-next.1` (objectui#12370).
  
  Every `@objectstack/*` range these packages declare moves from `^18.0.0-next.0` to `^18.0.0-next.1`; the console and the runner bundle `18.0.0-next.1`. A consumer moves its own `@objectstack/*` packages to `18.0.0-next.1` with this release.
  
  **Accept sets that narrow with it.** `@object-ui/types` validates page action rows and view data bindings through the spec's own rows, so its faces (`safeValidateSchema` and `StrictAnyComponentSchema`) now refuse what `18.0.0-next.1` refuses. Each was accepted on `18.0.0-next.0`:
  
  - `onSuccess` on an `action:button` / `action:icon` row, or an `action:group` / `action:menu` member, whose executor is the `url`, `navigation`, `modal`, `flow` or `form` built-in, or that has no executor at all. Write the hop on an `api` or `script` action (or a host handler name), or drop it.
  - `onSuccess` beside `operation: 'update'`, and an `onSuccess` block carrying a key outside `{ navigate, openIn }`.
  - `actionType: 'navigation'` on a row (and `type: 'navigation'` on a container member): write `'url'`.
  - A `url` executor's `target` that is not openable, judged on the executor the runner runs, including a row whose `name` selects it.
  - A view `data` binding with `provider: 'api'`: bind the object or static rows; an API call is the page element's binding.
- 96dea1b: **A dashboard's "Refresh All" sits in the console page header** (objectui#12554). The console's dashboard page draws the button at the right of its page header's one row, among its actions. The renderer no longer draws a second one in its own row below the header.
  
  **Clause-②: yes (widening).** `DashboardRenderer` gains one optional prop, `onRefreshStateChange`. Nothing else on the public surface changes.
  
  - **`@object-ui/plugin-dashboard`.** Set `onRefreshStateChange` and the renderer draws no refresh button of its own. It calls the callback with `{ refreshing, handleRefresh }`: on mount, each time `refreshing` changes, and with `null` when no `onRefresh` is wired or the renderer unmounts. `handleRefresh` is the run the renderer's own button calls. The auto-refresh timer stays the renderer's: `onRefresh` still arms the authored `refreshIntervalSeconds`. The record-count badge stays where the renderer draws it. A host that leaves the prop unset gets the renderer's button, exactly as before.
  - **`@object-ui/app-shell`.** `DashboardView` passes the prop and draws the button from the report, with the same three `dashboard.*` pack keys, icon, spin and disabled-while-refreshing as the renderer's own button. A click runs the renderer's refresh, so the button spins on manual and timed runs alike. When the dashboard declares a filter bar, the bar keeps its row; when it declares nothing else above its widgets, the row the button stood in is gone.

### Patch Changes

- 2e818d0: The dashboard surfaces read every `widgets[]` entry without leaning on `BaseSchema`'s index signature: a widget key is read on the widget arm alone, and the `chart` node is built as a private hand-off type (objectui#11598).
  
  **N1, the `chart` producers.** `DashboardRenderer` and `DashboardGridLayout` build a `chart` node for a series widget bound to inline rows, and compose two render keys onto it: the dashboard palette (`colors`) and `isAnimationActive: false`, the deterministic first paint inside the grid (#2756). `ChartSchema` declares neither key, on either face, and the chart renderer reads both. Each producer now checks its literal against a hand-off type private to this package, `ChartSchema` plus those two keys, and hands the node on with no cast; the type is not exported, and the keys stay off `@object-ui/types`, because the strict authoring face refuses both on an authored `chart` node. Nothing drawn changes.
  
  **N2, widget keys on the slot entry.** An entry of `widgets[]` is a widget or a component node placed in the slot (a `metric-card`), and only the widget declares the widget keys (`dataset`, `options`, `chartConfig`, `filter`, `component`, `colorVariant`, `values`, `dimensions`, …). Every read of one now narrows the entry to the widget first, on `DashboardRenderer`, `DashboardGridLayout`, `DashboardWithConfig` and `DashboardEditor`. What changes is confined to a `metric-card` entry that carries a widget key, which `@object-ui/types/zod`'s strict face refuses and only the tolerant face accepts:
  
  - a `metric-card` carrying `dataset` draws its card; it used to draw the dataset tile in the card's place, on both dashboard surfaces;
  - a `metric-card` carrying `options` draws its own keys; `options` used to be spread over them, so `options.value` replaced `value`;
  - a `metric-card` carrying a `component` draws its card; the envelope's node used to be drawn instead.
  
  A document the strict face accepts draws exactly as before. `@object-ui/types`' docblocks on `DASHBOARD_COMPONENT_WIDGET_TYPES` and the Zod widget vocabulary, which described the dataset tile in the card's place and the `options` spread as live, were corrected to match; no type in it changes. In `DashboardEditor`, a `metric-card` entry is no longer offered the Color Variant select: the card declares no `colorVariant`, `MetricCard` draws nothing from it, and a pick stored a key publish refuses. A widget is offered it as before.
- e398a54: A dataset-bound dashboard widget names its comparison window from `compareTo.kind` (objectui#11632). `previousPeriod` reads "vs previous period" and `previousYear` reads "vs last year", in every locale the `dashboard.trend.*` keys already cover. The label used to be guessed from the widget filter's date-macro tokens. A dashboard date range of `last_30_days` (`{30_days_ago}` to `{today}`) with `compareTo: { kind: 'previousPeriod' }` therefore read "vs yesterday", although the analytics executor had compared the previous 30 days. A quarter's macros read "vs last quarter" in the same way, although the executor compares the equal-length window before the quarter. The fix applies to every place the widget names the window: the KPI delta, the table's comparison column header and its CSV export, the cross-tab caption, and the chart's comparison series. The compared values were already right and do not change.
  
  Inline (non-dataset) metric and chart widgets keep their filter-based label. There the comparison filter really does swap `{today}` for `{yesterday}` and `current_*` tokens for `last_*`, so the label matches what was compared.
  
  **Clause-②: no.** No export, prop, type member or i18n key is added or removed.
- 96fcf30: **Clause-②: yes (an export widens, and an accept set narrows)**
  
  A chart's value axis over a count now draws whole-number ticks (objectui#11681). Dashboard charts over a `count` measure ("Tasks by Status", "Projects by Health", "Invoices by Month") used to read 0.5, 0.8, 1.5 or 2.3 on their value axis. The dataset answer states each measure column's aggregate (`fields[].aggregate`, from `@objectstack/spec` 18). The chart now carries it to the axis, and an axis whose series all plot `count` or `count_distinct` sets `allowDecimals: false`. Any other measure on the axis keeps the previous ticks, so a sum over currency keeps its decimals. Every cartesian value axis is covered, including the horizontal-bar value axis that runs across the plot. Each side of a dual-axis chart decides for itself.
  
  - `@object-ui/core` (widens): `buildChartSeries` copies a result field's `aggregate` onto the series it derives. `ChartResultField` and `ChartSeriesBinding` gain an optional `aggregate`. `INTEGER_AGGREGATES` and `isIntegerAggregate` are new exports.
  - `@object-ui/plugin-dashboard`: the dataset widget keeps the aggregate on the series it builds. That includes the comparison overlay and the series a dimensionless chart transposes, which states an aggregate only when every measure shares it.
  - `@object-ui/plugin-charts` (widens): the `dataKey` arm of `ChartRendererProps.schema.series` and `NormalizedSeries` (carried by the exported `NormalizedChartSchema`) gain an optional `aggregate`, read by `normalizeSeries`. The accept set only widens: nothing that compiled before is refused. The member is renderer-internal.
  - `@object-ui/types` (narrows): `aggregate` on a chart series is refused by name. FROM: `ChartDataSeriesSchema` (and so `ChartSchema.series[]`) accepted `{ name, aggregate: 'count' }` and stripped the key. TO: it refuses that series with an `invalid_type` issue at `aggregate`, and `ChartDataSeries.aggregate` is typed `?: never`. The key is internal: declare the aggregate on the dataset measure instead.
- 02a3896: Dashboards and reports no longer waste the first screen (objectui#11694).
  
  - **"Refresh All" shares a row instead of taking one.** On a dashboard the refresh button (with its record count) was a full-width row of its own between the filter bar and the widgets. It now sits at the right end of the filter bar's row. On a dashboard without filters it sits at the right of the dashboard's own header when the dashboard draws one, and otherwise stands alone in a row only as tall as the button.
  - **The rows above the widgets are as tall as their content.** On a dashboard that declares `columns`, every grid row had a 5rem minimum, the floor chart widgets need. The header and the filter bar row no longer take that minimum. On a filtered dashboard the first row of charts moves up by the height of the old refresh row plus the space the filter bar row left below its controls.
  - **A report's card follows its content.** The console report page drew every report inside a card with a 37.5rem minimum height, so a short table sat at the top of a mostly empty frame. The card is now as tall as the report.
  
  Nothing is added to the package entry: no export, prop, type member or language-pack key.
- c0862c1: objectui now resolves `@objectstack/*` 17.7.0 (objectui#11717). Two declared `@objectstack/spec` floors move, each because the package's published code now imports something an older release does not export:
  
  - `@object-ui/types`: `^17.6.0` to `^17.7.0`. Its zod mirrors chain `checkDashboardWidgetChartMeasureArity` and `checkPageRequiresKind`, which the spec first exports in 17.7.0.
  - `@object-ui/plugin-dashboard`: `^17.5.0` to `^17.6.0`. `DatasetWidget` reads `DASHBOARD_WIDGET_MULTI_MEASURE_TYPES`, which the spec first exports in 17.6.0, instead of restating it. What the widget draws does not change.
  
  No other declared range moves.
  
  - `@object-ui/console`: the bundle inlines the 17.7.0 packages, so its client-side validation answers as a 17.7.0 server does, refusals included. The first screen is heavier: the eager closure grows by 183,008 gzipped bytes against a `main` build, nearly all of it in the `vendor-objectstack` chunk, and the bundle budget is re-pinned over the new reading on a maintainer ruling. It comes down again by whatever objectstack#22044 recovers.
- 8aebc6f: A grid grouped by a select field, and a dashboard chart over a select dimension, now list the field's values in the order the field declares its options, not in alphabetical order (objectui#11809).
  
  Grouped by a task's Status, a grid read Backlog, Done, In Progress, In Review, To Do. A dataset chart drew its bars in the same order, and a donut over Priority listed its legend as High, Low, Medium, Urgent. The field declares Backlog → To Do → In Progress → In Review → Done and Low → Medium → High → Urgent, and the Kanban board over the same field already draws its lanes in that order.
  
  - **Grid grouping.** When the grouping field has options, the groups follow the declared order, and `order: 'desc'` reverses it. A stored value that no option declares comes after the declared ones, sorted by label, and the empty group comes last, in both directions. A grouping field with no options keeps label order, as before. This holds whether the grid groups the rows itself or the server answers the groups.
  - **Dataset charts.** A dashboard dataset widget charts the first dimension's values in its declared order on the category axis, and on a pie or donut in the slices and the legend. A value no option declares comes after the declared ones, in the order the dataset returned it, and the empty bucket comes last. When a chart splits one measure by a second select dimension, its series and legend follow that dimension's declared order. An explicit `options.sortBy` on the widget is the author's order and is left as the dataset returned it. Clicking a bar still opens that bar's records. Tables and pivot tables keep the dataset's row order.
  
  Nothing is added to either package's entry: no export, prop, type member or language-pack key. The published `useGroupedData` hook keeps its signature, and with no option order to read it keeps label order.
- 74964ad: A dashboard header action of type `url`, or of no declared type, now goes through the action runner, like every other header action (objectui#12275).
  
  The click used to navigate by a url check of its own and never reached the runner's `classifyNavigationTarget`, which decides what a click may open (ruling A+ on objectui#12191). So:
  
  - **A protocol-relative `//host` target is refused at the click.** It used to be opened with `location.assign`. A bare relative value such as `thanks` is refused too; it used to be pushed as a route. Under the console the runner's error toast reports the refusal; with no action provider the dashboard logs it.
  - **A `mailto:` target opens the mail client in place.** It used to throw in `history.pushState`.
  - **A header action with no `actionType` runs as a `url` action.** The contract and the dashboard's own action list read an omitted type as `url`, but the click dropped it with a "missing actionType" warning, so the button did nothing.
  - **An `https://` target opens the way every runner `url` action opens one**: through the host's navigation handler, which in the console opens it in a new tab. It used to replace the current page.
  - **An in-app path such as `/apps/...` still navigates in the app**: through the host's router under the console, and, with no action provider, by the same history push as before.
  
  Following a `url` header action raises no success toast, as before.
  
  Nothing is added to the package entry: no export, prop, type member or language-pack key.
- d88e351: A dataset-bound metric tile on a dashboard is two lines, not four (objectui#12528).
  
  `DashboardRenderer` framed a dataset-bound `metric` widget in its shared card: a header with the title and, under a rule, the description as a paragraph, then the tile with the value and, under it, the measure label. That is four lines for one number. The card now draws no header for that widget. The tile draws the title and the measure label on one line above the value, and the widget's description is the title's tooltip. The spec declares no widget key to show it inline, so it is not drawn anywhere else. Loading, refused and failed tiles keep the title line. Every other widget's card, and `DashboardGridLayout`, are unchanged.
  
  **Clause-②: no.** `DatasetWidget` and its new `heading` parameter are not exported from the package entry.
- f96f771: A dataset-bound metric tile on `DashboardGridLayout` is two lines, not three (objectui#12573).
  
  `DashboardGridLayout` framed a dataset-bound `metric` widget in its card: a header with the title (and, in edit mode, the drag handle), then the value, then the measure label. It now draws the tile the way `DashboardRenderer` does since objectui#12528: no card header, and `DatasetWidget` draws the title and the measure label on one line above the value. Both surfaces hand `DatasetWidget` the same `heading`, so that line has one derivation. The widget's description, which this surface did not draw before, is the title's tooltip. In edit mode the drag handle sits over the tile's top-right corner. Every other widget's card is unchanged, and so is what `layout.h` buys.
- 63d00da: Metric tiles keep their title readable in narrow tiles. The title now owns the first line (up to two lines, with an ellipsis on the second), the value never wraps and steps down one size in a tile narrower than 160 px, and a dataset-bound tile's measure label moves to a small line under the value, hidden below 160 px and always available in the title's tooltip. The width rules follow the tile's own width, not the window's, so dashboard tiles, page KPI blocks and the Studio canvas all behave the same.
- 0666a66: A period-over-period delta from a zero baseline no longer claims "100%" (objectui#12677).
  
  A metric whose comparison window was 0 drew "↑100% vs previous period" when the current value was anything but 0. Going from 0 to 10 is not a 100% increase: a percent change from zero is undefined. The delta now keeps its arrow and draws an em dash in place of the number, on every surface that shows one: the dataset metric tile, the cross-tab's in-cell comparison, and the `object-metric` tile. `0 → 0` still reads a neutral `0%`, and a non-zero baseline keeps its percentage. The spec declares no marker for "new from zero", so the face is a symbol and no locale pack changes.
  
  `MetricWidget` gains a host-only `derivedTrend` prop, the `compareTo`-derived trend whose `value` may be `null`; it replaces `trend` when set. It is not a node key, and the authored `trend.value` stays a number.
- db4417e: A metric widget with no `layout` on a dashboard that declares `columns` now spans one grid row instead of two, the same height the dashboard designer gives a new widget. The tile grows to its content, so it no longer draws an empty lower half. Widgets with an authored `layout.h` keep it, and other widget types keep their four-row default.
- 1e6d83b: Data-bound blocks title their "data source could not be resolved" panel in the page's language (objectui#12920, the family of objectui#12910). The panel shows when a block's `dataSource.view` names a view its object does not have. Each block's title now reads `@object-ui/i18n` through `useObjectTranslation`, with the `en` pack's value as the inline default, so a page with no `I18nProvider` draws the same English it drew before.
  
  - **Plugin blocks.** `object-calendar`, `object-chart`, `object-metric`, `object-pivot`, `detail-view`, `record:related_list`, `object-form`, `embeddable-form`, `object-master-detail-form`, `record:line_items`, `object-gantt`, `object-grid`, `object-kanban`, `list-view`, `object-map` and `object-timeline` read one `element.KIND.sourceUnresolved` key per block kind. `object-metric` reads `element.number.sourceUnresolved`, the key `element:number` already reads for the same sentence. The three forms share `element.form.sourceUnresolved`. `record:related_list`'s panel for a failed `parentDataSource` read reads `element.relatedList.parentUnreadable` ("This related list’s parent record could not be read").
  - **`@object-ui/react` panel defaults.** `ElementDataSourceErrorPanel` with no `title` reads `element.component.sourceUnresolved`, and `NoDataSourcePanel` with no `title` reads `element.component.noDataSource`. A passed `title` still wins, an empty string included. Props and markup do not change.
  
  Clause-②: yes
  
  The new keys in `@object-ui/i18n` widen its exported `TranslationKeys`. No prop, input or export of these packages changes.
- 0707b4a: A metric tile's value now scales before it would clip. A long value, such as a seven-digit money figure with cents (`1,290,000.00`), steps down from 24 px to 14 px as the tile narrows, so it fits whole in a 156 px tile instead of ending in an ellipsis. A short value keeps its 20 px / 24 px face. A value too wide for its tile even at 14 px keeps the ellipsis and shows the full figure as its tooltip. This applies to `MetricCard`, `MetricWidget` and every `object-metric` page block.
- a600924: The metric cards no longer write authored keys they do not read onto the page (objectui#4425). Rendered through `SchemaRenderer`, which is how every dashboard draws its KPI tiles (`plugin-dashboard:metric` and `plugin-dashboard:metric-card` nodes), `MetricWidget` and `MetricCard` now spread onto their card element only what `toDomProps` from `@object-ui/core` passes: `id`, `className`, `role`, `tabIndex`, the `aria-*` and `data-*` families and the rest of that whitelist. They used to strip seven named non-DOM props and spread everything else, so `name`, and any key an author wrote that the card does not read (a `colorVariant` or a `label` on a `metric-card`, an extra key in a `metric` widget's `options`), landed on the element as an attribute, with objects written as `[object Object]`.
  
  **Behaviour change.** On a dashboard node, an HTML attribute outside that whitelist no longer reaches the card either: an authored `name` or `style` on either node, or a `title` on a `metric` node (a card reads `title` as its heading), is now dropped. An authored `label` on a `metric-card` is no longer a `label="…"` attribute. It is still not the card's heading, which is `title`.
  
  Rendering the components directly as React components is unchanged: `<MetricWidget …>` and `<MetricCard …>` still forward every `HTMLAttributes` key their props interfaces declare.
  
  **Clause-②: no.** No exported type, prop, registration input or export changes. The helper that tells the two paths apart is internal and is not exported from the package entry.
- d758f2f: The props of the dashboard's read-only record drill drawer are declared as `DashboardRecordDetailDrawerProps` instead of `RecordDetailDrawerProps` (objectui#6349, batch 8). `@object-ui/plugin-detail` publishes `RecordDetailDrawerProps` for its own record drawer, which is a different, editable component. This package's entry does not export the dashboard drawer, so no import changes and the props are the same.
  
  No runtime behaviour changes.
- Updated dependencies [18d7b48]
- Updated dependencies [172acc3]
- Updated dependencies [f0496bd]
- Updated dependencies [c4c506b]
- Updated dependencies [9db9ff3]
- Updated dependencies [c096f03]
- Updated dependencies [d92b2a1]
- Updated dependencies [92f4e2b]
- Updated dependencies [b10c68e]
- Updated dependencies [bdc9049]
- Updated dependencies [e8c0b96]
- Updated dependencies [b92329c]
- Updated dependencies [2e818d0]
- Updated dependencies [fd060f0]
- Updated dependencies [fd060f0]
- Updated dependencies [8b14aec]
- Updated dependencies [2abec3a]
- Updated dependencies [9dfaca6]
- Updated dependencies [c000398]
- Updated dependencies [73b5d77]
- Updated dependencies [7b17705]
- Updated dependencies [fc3c2cc]
- Updated dependencies [f9f4a62]
- Updated dependencies [848ba0e]
- Updated dependencies [57d82cb]
- Updated dependencies [de96f3d]
- Updated dependencies [9ca3cac]
- Updated dependencies [c910630]
- Updated dependencies [ce464d9]
- Updated dependencies [e6dcd85]
- Updated dependencies [96fcf30]
- Updated dependencies [7a2c60b]
- Updated dependencies [055d350]
- Updated dependencies [834c559]
- Updated dependencies [22b503c]
- Updated dependencies [9fc68aa]
- Updated dependencies [d50f724]
- Updated dependencies [17acfbb]
- Updated dependencies [6be0f7a]
- Updated dependencies [db4cb6b]
- Updated dependencies [89cc738]
- Updated dependencies [c0862c1]
- Updated dependencies [c0862c1]
- Updated dependencies [c0862c1]
- Updated dependencies [c0862c1]
- Updated dependencies [c0862c1]
- Updated dependencies [c0862c1]
- Updated dependencies [ded4494]
- Updated dependencies [d172f63]
- Updated dependencies [4c0de52]
- Updated dependencies [a80fef7]
- Updated dependencies [3bf8894]
- Updated dependencies [e06365c]
- Updated dependencies [3035948]
- Updated dependencies [1e1f09e]
- Updated dependencies [455c646]
- Updated dependencies [f34e877]
- Updated dependencies [f34e877]
- Updated dependencies [f34e877]
- Updated dependencies [9844bbf]
- Updated dependencies [cef0eee]
- Updated dependencies [7ebff39]
- Updated dependencies [054fd84]
- Updated dependencies [5275d1f]
- Updated dependencies [7241a81]
- Updated dependencies [74add0c]
- Updated dependencies [aaba865]
- Updated dependencies [f1781be]
- Updated dependencies [5ab2f19]
- Updated dependencies [fbad078]
- Updated dependencies [45d5853]
- Updated dependencies [4f4fc03]
- Updated dependencies [2312bd9]
- Updated dependencies [6d5eb34]
- Updated dependencies [c5406c2]
- Updated dependencies [c5406c2]
- Updated dependencies [d99b731]
- Updated dependencies [2571a3e]
- Updated dependencies [a368ccb]
- Updated dependencies [2a48bd4]
- Updated dependencies [8a55f0c]
- Updated dependencies [c7b30bd]
- Updated dependencies [20c6d35]
- Updated dependencies [417e245]
- Updated dependencies [69bca0a]
- Updated dependencies [023f00d]
- Updated dependencies [158c75d]
- Updated dependencies [7525045]
- Updated dependencies [5af42db]
- Updated dependencies [ce991bd]
- Updated dependencies [3c0f806]
- Updated dependencies [1071393]
- Updated dependencies [5f75cfa]
- Updated dependencies [29b9949]
- Updated dependencies [6757a93]
- Updated dependencies [b7cd5c8]
- Updated dependencies [5330038]
- Updated dependencies [2498a07]
- Updated dependencies [898bd2c]
- Updated dependencies [c9fc10b]
- Updated dependencies [dc6d28e]
- Updated dependencies [c0c2f79]
- Updated dependencies [0665c3b]
- Updated dependencies [d2500d8]
- Updated dependencies [e723f58]
- Updated dependencies [82bb1d5]
- Updated dependencies [f3d5408]
- Updated dependencies [b231607]
- Updated dependencies [b231607]
- Updated dependencies [466a219]
- Updated dependencies [466a219]
- Updated dependencies [6fb281d]
- Updated dependencies [54159d3]
- Updated dependencies [fa778e6]
- Updated dependencies [334f0cf]
- Updated dependencies [c08c933]
- Updated dependencies [92f979d]
- Updated dependencies [c4dd707]
- Updated dependencies [c4dd707]
- Updated dependencies [7578323]
- Updated dependencies [a491b64]
- Updated dependencies [38bb373]
- Updated dependencies [923504f]
- Updated dependencies [5b45c0d]
- Updated dependencies [923504f]
- Updated dependencies [5c2982a]
- Updated dependencies [97e7d4e]
- Updated dependencies [5d3f437]
- Updated dependencies [10aba37]
- Updated dependencies [5d3f437]
- Updated dependencies [51c661e]
- Updated dependencies [7af0ab3]
- Updated dependencies [b434f5f]
- Updated dependencies [9f282ef]
- Updated dependencies [fd4872f]
- Updated dependencies [f0532d8]
- Updated dependencies [cea429b]
- Updated dependencies [3092aca]
- Updated dependencies [82e5f53]
- Updated dependencies [d81e460]
- Updated dependencies [8106db1]
- Updated dependencies [068a540]
- Updated dependencies [ca45c6d]
- Updated dependencies [093d55b]
- Updated dependencies [b64fda3]
- Updated dependencies [a8051d6]
- Updated dependencies [72594f2]
- Updated dependencies [524136e]
- Updated dependencies [2b06a91]
- Updated dependencies [6f3299f]
- Updated dependencies [065a1cf]
- Updated dependencies [f2b17c6]
- Updated dependencies [52d6194]
- Updated dependencies [23bf859]
- Updated dependencies [1c72d77]
- Updated dependencies [789cb16]
- Updated dependencies [2b4d3f1]
- Updated dependencies [d75f212]
- Updated dependencies [37db09f]
- Updated dependencies [ff9df88]
- Updated dependencies [70e843f]
- Updated dependencies [caac3b2]
- Updated dependencies [a2225f9]
- Updated dependencies [5c4deb5]
- Updated dependencies [a8e5b73]
- Updated dependencies [d9d9d98]
- Updated dependencies [c950345]
- Updated dependencies [21f9577]
- Updated dependencies [044f231]
- Updated dependencies [f8267df]
- Updated dependencies [023087f]
- Updated dependencies [9b82ced]
- Updated dependencies [3821a3a]
- Updated dependencies [3eb3ec1]
- Updated dependencies [92c2a69]
- Updated dependencies [518a8e3]
- Updated dependencies [646caea]
- Updated dependencies [1ffd6a2]
- Updated dependencies [5f8ecf6]
- Updated dependencies [7d0c174]
- Updated dependencies [8ed7e5a]
- Updated dependencies [6c4d00d]
- Updated dependencies [db8ce2f]
- Updated dependencies [726d8c9]
- Updated dependencies [f0e760a]
- Updated dependencies [a5bb7ac]
- Updated dependencies [f78efdd]
- Updated dependencies [8a8bcf3]
- Updated dependencies [f74638c]
- Updated dependencies [278bc29]
- Updated dependencies [ef71a09]
- Updated dependencies [8614705]
- Updated dependencies [619e3f7]
- Updated dependencies [ca7a4c3]
- Updated dependencies [c9e6742]
- Updated dependencies [f62b6ff]
- Updated dependencies [608033b]
- Updated dependencies [c6b7d82]
- Updated dependencies [611566b]
- Updated dependencies [efa9cb4]
- Updated dependencies [d66d7e8]
- Updated dependencies [15d8ca6]
- Updated dependencies [378896d]
- Updated dependencies [9d857c9]
- Updated dependencies [670ea10]
- Updated dependencies [ff215d9]
- Updated dependencies [71243db]
- Updated dependencies [a8add5c]
- Updated dependencies [33ee9de]
- Updated dependencies [4839f5c]
- Updated dependencies [a23e804]
- Updated dependencies [c7462e7]
- Updated dependencies [36e2f7b]
- Updated dependencies [ac59073]
- Updated dependencies [44cb469]
- Updated dependencies [e058d76]
- Updated dependencies [c999d4c]
- Updated dependencies [8df2608]
- Updated dependencies [5483297]
- Updated dependencies [ed43c79]
- Updated dependencies [260ef71]
- Updated dependencies [655e897]
- Updated dependencies [655e897]
- Updated dependencies [020d178]
- Updated dependencies [8d80845]
- Updated dependencies [69a408f]
- Updated dependencies [d2b21a1]
- Updated dependencies [5ff64ef]
- Updated dependencies [64acb7e]
- Updated dependencies [4ff5b6b]
- Updated dependencies [473e5a0]
- Updated dependencies [b279016]
- Updated dependencies [bb6c38c]
- Updated dependencies [26323c4]
- Updated dependencies [9753811]
- Updated dependencies [2727527]
- Updated dependencies [3da39ae]
- Updated dependencies [bc281f4]
- Updated dependencies [d637be3]
- Updated dependencies [2cfdc99]
- Updated dependencies [2cfdc99]
- Updated dependencies [8523e81]
- Updated dependencies [1e6d83b]
- Updated dependencies [1e6d83b]
- Updated dependencies [32b492b]
- Updated dependencies [6058bf8]
- Updated dependencies [c219165]
- Updated dependencies [a7ae252]
- Updated dependencies [fb501bc]
- Updated dependencies [30083da]
- Updated dependencies [7f9cc37]
- Updated dependencies [b7fe09e]
- Updated dependencies [025130c]
- Updated dependencies [76f91f8]
- Updated dependencies [ea34d9b]
- Updated dependencies [8aa8e3e]
- Updated dependencies [024b7b6]
- Updated dependencies [cb80001]
- Updated dependencies [909c64e]
- Updated dependencies [9e7e1a5]
- Updated dependencies [2493e85]
- Updated dependencies [d0b9648]
- Updated dependencies [46dbf32]
- Updated dependencies [a928aaa]
- Updated dependencies [47508f3]
- Updated dependencies [61ed5ad]
- Updated dependencies [1b94d50]
- Updated dependencies [6f877f1]
- Updated dependencies [988aa9f]
- Updated dependencies [1ce0711]
- Updated dependencies [fb85637]
- Updated dependencies [9f1dd79]
- Updated dependencies [df71568]
- Updated dependencies [d11174a]
- Updated dependencies [2d8a8b7]
- Updated dependencies [cbac9d7]
- Updated dependencies [5129caa]
- Updated dependencies [9eb1479]
- Updated dependencies [74e37aa]
- Updated dependencies [961b69f]
- Updated dependencies [52907d7]
- Updated dependencies [f466b0a]
- Updated dependencies [673a71c]
- Updated dependencies [616df65]
- Updated dependencies [f48a4d5]
- Updated dependencies [58798ec]
- Updated dependencies [8803ca5]
- Updated dependencies [e70c21d]
- Updated dependencies [4b92c5a]
- Updated dependencies [06be396]
- Updated dependencies [3650d94]
- Updated dependencies [7c05f21]
- Updated dependencies [8cd4db4]
- Updated dependencies [daeb77f]
- Updated dependencies [eb4552e]
- Updated dependencies [3c3115e]
- Updated dependencies [55e90fd]
- Updated dependencies [9b75509]
- Updated dependencies [b13ea3c]
- Updated dependencies [d7e9e9a]
- Updated dependencies [cf62edf]
- Updated dependencies [0253416]
- Updated dependencies [5d77c09]
- Updated dependencies [3fd8625]
- Updated dependencies [1473757]
- Updated dependencies [d73d987]
- Updated dependencies [12ff256]
- Updated dependencies [35a2b59]
- Updated dependencies [26b0bd2]
- Updated dependencies [26b0bd2]
- Updated dependencies [d328698]
- Updated dependencies [d328698]
- Updated dependencies [d328698]
- Updated dependencies [b4e0787]
- Updated dependencies [53ee2f8]
- Updated dependencies [088e0f7]
- Updated dependencies [78b07f4]
- Updated dependencies [0df67f2]
- Updated dependencies [f962cdc]
- Updated dependencies [b403bb3]
- Updated dependencies [8a25fee]
- Updated dependencies [4016370]
- Updated dependencies [12dc7b4]
  - @object-ui/types@18.0.0
  - @object-ui/components@18.0.0
  - @object-ui/core@18.0.0
  - @object-ui/i18n@18.0.0
  - @object-ui/react@18.0.0
  - @object-ui/fields@18.0.0
  - @object-ui/permissions@18.0.0

## 17.7.0

### Minor Changes

- 0651e7a: The grid summary footer and the dashboard metric tile take a currency amount's
  decimal places from the currency, never from `scale`, and the field designer no
  longer offers `Scale` on a currency field (objectui#10221).
  
  The currency arm of the grid column-summary footer (`useColumnSummary` in
  `@object-ui/plugin-grid`) and the currency face of `ObjectMetricWidget` in
  `@object-ui/plugin-dashboard` each took the number of decimal places from the
  field's `scale`, with none when `scale` was absent. The currency list cell
  never read `scale`. So a USD column declaring no `scale` totalled
  `1234.5` as `$1,235` under cells reading `$1,234.50`, and a JPY field carrying
  `scale: 4` showed `¥1,234.5000`.
  
  Both faces now format an amount in a resolved currency with `formatCurrency`
  from `@object-ui/fields`, the list cell's own formatter, so footer, tile and
  cell agree. The width is the resolved currency's own ISO 4217 minor-unit count: two
  decimals for USD or CNY, none for JPY, three for KWD. A whole amount shows no
  fraction (`$1,234`), as the cell does. When no currency resolves, the amount is
  a plain number with two decimals, or none when it is whole, as the cell renders
  it. Neither `scale` nor
  `precision` is read on a currency. This follows the maintainer ruling recorded
  on objectstack-ai/objectstack#19910 that a currency's decimal places are the
  currency's, not a setting, and the ruling on objectstack-ai/objectstack#19629
  that takes `scale` off the `currency` type. The footer keeps its existing
  tenant-locale fallback for a currency code `Intl` does not accept, and a metric
  tile with an authored `format` pattern still renders that pattern.
  
  The field designer's numeric section (`ObjectFieldInspector` in
  `@object-ui/app-shell`) no longer offers a `Scale` control on a `currency`
  field. `number` and `percent` fields keep it. The `Precision` control stays on
  all three: it writes the field-level `precision`, the total digit count of the
  stored decimal, not a number of decimal places.
  
  **Behaviour change** for currency amounts on the footer and the tile, filed as
  `minor` because this repo's fixed release group forbids `major`. Where the
  field's `scale` differed from what the cell renders, the output moves:
  
  - `scale: 2` on a JPY field used to show `¥1,234.50` and now shows `¥1,235`.
  - A USD field with no `scale` used to show `$1,235` for `1234.5` and now shows
    `$1,234.50`.
  - A whole USD amount under `scale: 2` used to show `$1,234.00` and now shows
    `$1,234`, like the cells.
  
  Percent columns and fields still take their width from `scale`.
  
  **Migration.** Nothing to restate: a currency amount's decimal places follow its
  currency. Delete `scale` from currency fields. A dashboard that wants a fixed
  pattern on a metric tile declares it with `format`.
  
  ⚠️ **Dated note, 2026-10-02 — the whole-amount sentences above were made false in this same release — objectui#11444.**
  The sentences saying a whole amount shows no fraction (`$1,234`, "as the cell does"), that an amount with no currency resolved has no decimals when it is whole, and the bullet saying a whole USD amount under `scale: 2` now shows `$1,234`, no longer hold. Later in this release triage ruled that a currency's declared width, its ISO 4217 minor-unit count, is the protocol's convention, and `formatCurrency` stopped dropping the fraction of a whole amount (objectui#11444, comment 5946462862). The footer and the tile still take `formatCurrency` by reference, so they move with the cell: a whole USD amount reads `$1,234.00`, a whole amount with no currency resolved reads `1,234.00`, and a whole JPY amount still reads `¥1,234`. The rest of this entry is kept as the reading of this change.
- 6dc82a3: fix(plugin-dashboard): a metric tile counting rows over a currency field shows a plain number, not money
  
  `ObjectMetricWidget` decided to dress its number as money from the aggregated
  field's TYPE alone, so `aggregate: { field: 'amount', function: 'count' }` over a
  `currency` field showed `$3` for three records — a number of rows read as an
  amount. The grid footer already reads the same count on a currency column as a
  plain `3`.
  
  The field's unit now applies only to an aggregate that answers in it: `sum`,
  `avg`, `min` and `max` keep the currency face exactly as before (the list cell's
  own `formatCurrency`), while `count` and `count_distinct` render as plain,
  locale-formatted numbers. The same rule withholds a `percent` field's pattern
  from a count, so three rows no longer read `3%` either — the footer's rule for a
  percent column.
  
  Visible behaviour change for dashboards that count over a currency or percent
  field: the tile loses its currency symbol or percent sign. An authored `format`
  or `currency` on the tile is the author's declaration and is not second-guessed.
- 37140f4: refactor(plugin-dashboard)!: retire the `dashboard-grid` node type key, and register the `metric` / `metric-card` node keys without a bare fallback (objectui#10859, batch 8 phase 2b)
  
  **BREAKING (authoring):**
  
  - **`dashboard-grid` is unregistered** (with `plugin-dashboard:dashboard-grid`). It was builder chrome published as a node key: `objectui validate` refused it at `type`, and nothing authored or emitted it. `DashboardGridLayout` stays a named export; mount it directly.
  - **`metric` and `metric-card` register with `skipFallback: true`.** Both dashboard surfaces (`DashboardRenderer`, `DashboardGridLayout`) now hand `SchemaRenderer` `plugin-dashboard:metric` / `plugin-dashboard:metric-card` through one table, `DASHBOARD_NODE_TYPES` in `widgetDispatch.ts`. That covers the static metric tile, the `metric-card` widget-slot entry and a `metric` / `metric-card` node in a widget's legacy `component` envelope. The dashboard WIDGET vocabulary is unchanged: `widgets[].type: 'metric'` and the 2026-08-14 `metric-card` slot entry author exactly as before.
  - **`dashboardComponents`** drops `dashboard-grid`, and its `metric` / `metric-card` entries are keyed `plugin-dashboard:metric` / `plugin-dashboard:metric-card`, the type each now serves, so iterating the map cannot re-create the retired bare keys.
  - A rendered KPI tile's `data-obj-type` reads `plugin-dashboard:metric` (or `plugin-dashboard:metric-card`) instead of the bare spelling.
  
  Migration:
  
  - `{ "type": "dashboard-grid", "widgets": [ … ] }` → `{ "type": "dashboard", "widgets": [ … ] }`, or mount `DashboardGridLayout` directly for the drag/resize editor.
  - a standalone `{ "type": "metric", … }` node → `{ "type": "plugin-dashboard:metric", … }`; inside a dashboard, keep authoring the `metric` widget.
  - a standalone `{ "type": "metric-card", … }` node → put it in a dashboard's `widgets[]` (the slot entry), or write `plugin-dashboard:metric-card`.
  - `dashboardComponents['metric']` / `dashboardComponents['metric-card']` → `dashboardComponents['plugin-dashboard:metric']` / `dashboardComponents['plugin-dashboard:metric-card']`; `dashboardComponents['dashboard-grid']` → import `DashboardGridLayout`.
  - a selector `[data-obj-type="metric"]` / `[data-obj-type="metric-card"]` → `[data-obj-type="plugin-dashboard:metric"]` / `[data-obj-type="plugin-dashboard:metric-card"]`.
  
  **Clause-②: yes** — registrations leave the runtime (narrowing), released as `minor` with this banner.
  
  ⚠️ **Dated note, 2026-10-02 — `metric-card` leaves the widget vocabulary — objectui#11483.** At this change, "The dashboard WIDGET vocabulary is unchanged" held, and that vocabulary named `metric-card`. Now the widget `type` vocabulary (`DashboardWidgetTypeSchema` / `DashboardWidgetTypeName`) names no component type. The `metric-card` slot entry is still authored as before when it carries its `value`; without one it is refused. `.changeset/11483-metric-card-needs-value.md` states what ships. The rest of this entry is kept as the reading of this change.
- cc4e476: `drillDown` is retired on the bare `pivot` node: author `object-pivot` to drill (objectui#10932)
  
  **Breaking for authored metadata, graded `minor` by this repo's convention (AGENTS.md: a
  breaking change here is `minor`, never `major`):** a `pivot` node no longer accepts
  `drillDown` on either published face. The TypeScript `PivotTableSchema.drillDown` is a
  `?: never` tombstone, and the `pivot` arm of the zod mirror, the door `objectui validate` /
  `safeValidateSchema` run, refuses the key by name with `invalid_type` at `drillDown`. The
  refusal names the remedy. Migration: delete the key, or, for a pivot whose cells open the
  records behind a value, author an `object-pivot` (`objectName` plus the same `rowField` /
  `columnField` / `valueField`) and put the `drillDown` there. Every other `pivot` member is
  accepted exactly as before.
  
  Nothing ever honoured the key on this node. `PivotTable` fired a drill only when its host
  passed an `onDrillDown` handler. The one host that does is `ObjectPivotTable`, which renders
  `object-pivot`, and the `pivot` registration passes none. So an authored `drillDown`
  validated and clicking a cell did nothing, with no signal. A pivot over inline `data` also
  names no object to list the drilled records from. No shipped or example document authors
  the key on a `pivot` node.
  
  This supersedes what three pending entries say about the `pivot` arm's `drillDown`: the
  objectui#10859 (batch 2) entry ("`drillDown` is the shared `DrillDownConfigSchema`"), and the
  dated notes on the objectui#7352 and objectui#10685 entries, which read that key as the shared
  mirror (a third referencing declaration, and `mode` accepted there). As of this change the
  arm refuses the key.
  
  - `@object-ui/types`: `PivotTableSchema.drillDown` is `?: never`, and the zod `pivot` arm's
    `drillDown` is a `retirementTombstone()`. The content-channel refusal on `body` / `children`
    no longer lists `drillDown` among what a `pivot` renders.
  - `@object-ui/plugin-dashboard`: `PivotTable` reads nothing off `schema` for its drill.
    **Behaviour change for React callers:** its `onDrillDown` prop is now the only switch. A
    caller that passes a handler gets interactive cells, headers and totals, and a
    `schema.drillDown` no longer gates them (the type refuses that key anyway). A caller that
    wants no drill passes no handler. `ObjectPivotTable` already passed its handler only when
    its own `drillDown` was enabled, so `object-pivot` behaves exactly as before, and its
    `schema.drillDown` keeps the `ObjectPivotDrillDownConfig` type.
- 27ae632: A `record:path` whose stage labels are per-locale maps now shows the viewer's language instead of failing to render, and five label inputs on `object-metric`, `object-grid` and `record:related_list` now accept the per-locale map their renderers already resolve (objectui#10993, batch 2).
  
  **`record:path`, `stages[].label`.** `@objectstack/spec` types each stage's `label` as `I18nLabel`: a plain string or an inline per-locale map such as `{ en: 'Draft', 'zh-CN': '草稿' }`. `RecordPathRenderer` read it raw, as the stage's visible text and inside the stage's accessible name, so a map threw "Objects are not valid as a React child" and the node rendered `Component "record:path" failed to render` instead of the path. It now resolves each map with `pickLocalized` against the active UI language (`useObjectTranslation().language`) before the stages are translated, classified or drawn:
  
  - Both rows (desktop and mobile) paint the entry for the viewer's language, and each stage's accessible name carries the same text beside its state words, in one language.
  - A stage with no `terminal` is still classified from its label: a lost stage whose label is a map (for example `{ en: 'Closed Lost', 'zh-CN': '丢单' }`) still reads as lost.
  - A plain string renders exactly as authored. A picklist translation of the status field still outranks the authored label, as it did for a string.
  
  **The registry inputs.** These inputs declared `type: 'string'` only, while their renderers already resolve a per-locale map, so the manifest built from `ComponentRegistry.getPublicConfigs()` made `validateTree` report `type-mismatch` on a map the spec accepts. Each now declares both arms, `type: ['string', 'object']`, with a description that teaches the map:
  
  - `@object-ui/plugin-dashboard`: `object-metric`'s `label` (the tile heading), `description` (the sub-caption under the value) and `title` (the drill-down panel heading), resolved against the active UI language.
  - `@object-ui/plugin-grid`: `object-grid`'s `label` (the table caption, the export title and the record-detail overlay heading), resolved against the display locale: the workspace's regional default when one is configured, otherwise the active UI language. `view:grid` registers the same inputs, so its declared `label` carries the same two arms.
  - `@object-ui/plugin-detail`: `record:related_list`'s `title` (the list heading), resolved against the active UI language.
  
  A value that matches neither arm, such as a number, is still reported. No renderer changes for these five: each already resolved the map.
  
  **Clause-②: yes** — five published registry inputs widen from `'string'` to `['string', 'object']`, so `validateTree` accepts a locale map on them (and `view:grid`'s `label`, which shares `object-grid`'s inputs, declares the same arms). Nothing that was accepted before is refused now.
- b28bde8: fix(plugin-dashboard): a served dashboard draws its own title, description and sub-caption, not the packaged catalog's (objectui#11295)
  
  A dashboard read from the server's `/meta` route is already translated for the
  request's locale. Since objectstack#20680 the server also keeps a published edit
  over the packaged catalog: an explicit override beats the packaged default.
  `DashboardRenderer` still ran the client bundle over the served strings. It passed
  each served widget title, description and sub-caption to the bundle as the
  fallback, and a bundle entry beats its fallback. So the packaged catalog won again
  on the client, and a published edit drew as the shipped string, in `en` as well as
  `zh-CN`.
  
  `DashboardRenderer` gains a `localized` prop. A host that read its document from
  `/meta` sets it, and the console's dashboard page does. With it, these texts are
  drawn as given: the widget `title`, `description` and sub-caption
  (`options.description`), and the renderer's own header `label` and `description`.
  An inline per-locale map is still collapsed to the active language.
  `useWidgetSubCaption` takes the same flag as an optional second argument.
  
  What does not change:
  
  - Without the prop, the bundle composition is unchanged. That covers a page's
    inline `dashboard` block, a preview and a design surface, none of which the
    server translated.
  - Header-action labels keep their bundle lookup either way, because the server
    does not translate them.
- 1a88ce2: **BREAKING (rendering):** a dataset-bound dashboard widget no longer reads `chartConfig.series`, `chartConfig.xAxis` or `chartConfig.yAxis` (objectui#11315).
  
  `@objectstack/spec` 17.5.0 refuses these keys on a dashboard widget's chart config
  (`DashboardWidgetChartConfigSchema`, ADR-0021 · ADR-0049 D2), together with `chartConfig.type`, which
  the widget never read. Until now the dataset widget still merged their presentation half onto the
  dataset-derived chart: a per-series mark and axis side from `series[]`, and axis titles, number
  formats, min/max and a second value axis from `xAxis` / `yAxis`.
  
  - A widget that still carries the keys (stored metadata that was never re-validated) now renders
    the dataset's own derivation: one series per measure in `values`, the category axis from
    `dimensions`, and no authored axis.
  - A `combo` widget still draws as a combo, but each series takes the chart renderer's own mark
    rather than an authored `series[].type`. A `bar` / `line` / `area` widget that declared one series
    as a different mark draws as its own family.
  - A comparison overlay (`compareTo`) no longer copies its measure's authored mark or axis; there is
    none to copy.
  - The chart chrome in `chartConfig` (`title`, `subtitle`, `description`, `colors`, `height`,
    `showLegend`, `showDataLabels`, `annotations`, `interaction`) is lowered exactly as before.
  
  What to do: run `os validate` (or the spec's `os migrate meta --from 17`) on dashboards that author
  these keys, delete them, and select `dimensions` / `values` on the widget. A chart that needs
  per-series marks or a second value axis belongs on an `object-chart` node with inline `data`, where
  the spec keeps `series`, `xAxis` and `yAxis` authorable.
  
  This is released as `minor`, following this repository's version policy: breaking semantics are
  marked `minor` and described here.
- 00ccdf7: The `object-pivot` registration publishes `drillDown` as an input (objectui#11440).
  
  `ObjectPivotTable` has always read `drillDown` (whether the drill is on, its filter, title, target, columns, row cap and report), and the `pivot` node's refusal of `drillDown` names `object-pivot` as where a pivot drill is authored. The registration did not list it, so the `sdui-parser` manifest and the designer did not offer it. Its description says `drillDown.mode` does not apply: every click point on a pivot is an aggregated bucket, so the pivot always drills through. `@object-ui/types/zod`'s new `object-pivot` arm declares the same member (`.changeset/11440-arm-passing-types.md`). Nothing else about the block changes.
- 83e3f83: The dashboards' metric card node, `plugin-dashboard:metric`, is a declared node type, and both dashboard surfaces hand `SchemaRenderer` declared nodes with no cast (objectui#11466).
  
  - **New export `DashboardMetricNodeSchema`:** the node `MetricWidget` renders under `plugin-dashboard:metric`, with the keys it reads off the node, typed by `MetricWidgetProps`. This package enters it in `@object-ui/types`' `CustomNodeRegistry` under that key, so a program that loads this package's typings has the node as a member of `DeclaredNode`: authorable in a node slot and at `SchemaRenderer`'s `schema` prop, with its keys checked.
  - **`DashboardGridLayout`'s static `pivot` node** (a `pivot` widget drawn from inline rows) states the keys `PivotTableSchema` declares and `PivotTable` draws, read from `options`: `title`, `rowField`, `columnField`, `valueField`, `aggregation`, `showRowTotals`, `showColumnTotals`, `format`, `columnColors` and `className`. It used to spread `options` whole, so every option key became a key of the node, and `SchemaRenderer` handed each one on as a React prop. Now no other option key reaches the node: not a host prop of `PivotTable`'s (such as `rowLabels`), and not a `BaseSchema` node key other than `className` (such as `id`, `style` or `hidden`). Each key listed above draws as before.
  - **The two surfaces' casts before `SchemaRenderer` are gone** (`DashboardGridLayout`'s `as BaseSchema | string | null | undefined` and `DashboardRenderer`'s `as BaseSchema`). Each surface's node builder returns `SchemaRenderer`'s own prop type, so every node is checked against its declared type where it is built. No runtime change.
- 83e3f83: **An `object-metric` node in a dashboard widget's legacy `component` envelope now draws the retired-format prompt instead of its number (objectui#11466).** This follows the maintainer's ruling A on objectui#11466, which extends ruling C on objectui#11525 (a dashboard metric takes its number only through a `dataset`) to this last inline metric form.
  
  **What changes on screen.** The change covers a stored widget written in objectui's legacy envelope format, `{ id, component: { type: 'object-metric', objectName, aggregate, … }, layout }`, which the spec's widget has no member for:
  
  - **Before:** `DashboardRenderer` and `DashboardGridLayout` drew the aggregated number in the tile, and on `DashboardRenderer` the dashboard filter bar's value was merged into the node as a flat `filter`.
  - **Now:** both surfaces draw "This widget uses a retired data format. Edit it to bind a dataset." and send no query. The same holds when the node is written under its registration's full name, `plugin-dashboard:object-metric`. The filter bar's broadcast no longer covers `object-metric`.
  
  Breaking for stored dashboards that still carry this form; `minor` because objectui never declares `major`. No producer of the form was measured in objectui or objectstack outside the pin that covered it (the measurement is on objectui#11466); stored customer dashboards are unmeasured, the gap ruling C accepted.
  
  **The fix.** Replace the envelope with a dashboard widget bound to a dataset: set `dataset` and select its `values` by name, as for any metric widget. A dataset-bound metric draws its number.
  
  **What does not move:**
  
  - Every other node in a `component` envelope draws as before, and the filter bar still scopes an envelope's `object-chart` and `object-data-table`.
  - An `object-metric` block authored on a page (`{ type: 'object-metric', properties: { … } }`) draws as before.
  - The zod and TypeScript authoring faces are unchanged.
- f560ded: Dashboard percent faces read the storage they are told, never a storage guessed
  from the value (objectui#11475).
  
  - **`object-metric` over a `percent` field** renders its `sum` / `avg` / `min`
    / `max` at the field's own storage (`percentCellScale`, the spec's
    `percentScaleOf`), through the list cell's `formatPercent`, the way it already
    renders a currency. A field declaring `max: 100` that averages `50` reads
    `50%`. The width is the authored `%` pattern's decimals, or else the
    field's width.
  - **`metric` with a `%` pattern** holds no field, so the pattern states the
    storage: numeral's `%` multiplies by 100, so the value is a fraction. A ratio
    of exactly `1` reads `100%` again. A stored value of `1` or more is
    multiplied by 100 now, where the old guess passed it through.
  - **`renderFieldValue`** (the data table and the record drawer) reads a
    `percent` or `progress` field's storage from its declaration. `FieldMeta` gains
    `max`, copied from the schema field def by `buildFieldMeta`. As a `FieldMeta`
    member it joins `ObjectDataTable`'s read-side refusal band, so an authored
    column cannot restate how its field stores. Any other field with a `%`
    pattern reads its value as a fraction, numeral's reading.
- 8366acc: The drill-down drawer scopes a dataset-bound drill report by `runtimeFilter`, and the pre-9.0 object-bound drill report is retired (objectui#11506).
  
  **Fixed (`@object-ui/plugin-dashboard`) — a drilled report showed the whole dataset.** The drawer opened by an `object-pivot` or `object-metric` `drillDown.report` wrote the widget's resolved filter into the report as `filter`. `ReportSchema` refuses that key and `DatasetReportRenderer` does not apply it (objectui#5137; it only warns in development), so a drill from a filtered widget queried the dataset unscoped. The drawer now writes the filter as the report's `runtimeFilter`, joined to the report's own `runtimeFilter` with `$and` when it has one, the same single join the `filter` write used. A `filter` that an unvalidated stored report still carries is not read as a scope, and it is not removed: the renderer still says in development that it was not applied.
  
  **Changed (`@object-ui/plugin-dashboard`) — which value the drawer draws as a report.** The drawer used to treat a `report` as a report when it carried a `columns` array or an `objectName` key, both markers of the pre-9.0 object-bound form. It now treats it as a report when it is dataset-bound: a non-empty `dataset`, or a `joined` report with a block that binds one (the reading `@object-ui/plugin-report`'s `isDatasetReport` uses). A tabular, summary or joined dataset report, which carries no `columns`, is now drawn as a report; it used to list the records. A `{ name }` reference and the retired object-bound form list the records, scoped by the drill filter, as a drill with no `report` does.
  
  BREAKING (`@object-ui/types`): `DrillDownConfig.report` narrows to the dataset-bound report. (The bump is `minor` by this repo's release model: objectui's major follows the `@objectstack` family major, and its own breaking changes ship as `minor` with the breaking semantics stated here.)
  
  - FROM: `report?: { name: string; objectName: string; type?: 'tabular' | 'summary' | 'matrix' | 'joined'; columns: Array of unknown; [k: string]: unknown } | { name: string }`
  - TO: `report?: SpecReportInput | { name: string }`, where the inline arm is `@objectstack/spec`'s `ReportSchema` author shape by reference, the same schema the `report` node's `report` member declares (objectui#11440).
  
  The zod mirror, `DrillDownConfigSchema.report`, takes the spec's `ReportSchema` the same way, ahead of the unchanged `{ name }` reference arm, so the spec's required keys and refusals apply to an inline drill report: `name` and `label` are required, a report that is not `joined` needs a `dataset` and a non-empty `values` (measure names), a `joined` one needs non-empty `blocks`, and the inline arm refuses `filter` and `objectName`, each naming its replacement. The retired form had no producer when this change was measured (this repository, and `@objectstack`'s examples and docs), and through the real drawer it drew an empty presentation and issued no query, so it applied no filter under either key. There is no alias window. Migration: rewrite an object-bound drill report as a dataset-bound one, a `dataset` with `rows`, `values` and, for a matrix, `columns` as dimension names, and put a fixed scope in `runtimeFilter`.
  
  Which face refuses the retired form: the TypeScript declaration does (`objectName` is a member of neither arm), and so does the strict authoring face, `StrictAnyComponentSchema`, which refuses it at the report, naming `objectName`. `objectui validate` does not: it runs `safeValidateSchema`, the tolerant face, where a value that fails the inline arm and carries a string `name` still parses as a `{ name }` reference, stripped to that member, as before, and the document is reported valid. At runtime the drawer then lists the records, as for any `{ name }` reference.
  
  ⚠️ **Dated note, 2026-10-03 — the `{ name }` reference arm is retired — objectui#11517.** At this change `DrillDownConfig.report` was `SpecReportInput | { name: string }`, the zod mirror kept the `{ name }` reference arm unchanged, and `objectui validate` read the retired object-bound form as a `{ name }` reference and reported the document valid; now, later in this same release, the reference arm is retired on the TypeScript face and both zod faces. So the TO line above reads `report?: SpecReportInput`, a bare `{ name }` is refused by name, and the tolerant face refuses the object-bound form at its `objectName`, naming this entry's retirement; "`objectName` is a member of neither arm" reads "is no report member". The drawer is unchanged: it lists the records for either form. `.changeset/11517-drill-report-name-retired.md` states what ships. The rest of this entry is kept as the reading of this change.
- 9d7419b: `DashboardRenderer`'s `onWidgetsReorder` hands back the slot's own array type, `DashboardComponentSchema['widgets']`, instead of `DashboardWidgetSchema[]`; the dashboard's `object-chart` producers name `ObjectChartSchema`; and a widget with no `type`, or with a `type` that names nothing, draws what the spec says it is (objectui#11514). `minor`, per this repository's version alignment: a reorder handler typed `(widgets: DashboardWidgetSchema[]) => void` stops compiling, because the component arm of a `widgets[]` entry is no longer assignable to `DashboardWidgetSchema`. Type the handler's parameter as `DashboardComponentSchema['widgets']`.
  
  - **A widget with no `type` is a `metric` widget.** `@objectstack/spec`'s `DashboardWidget.type` defaults to `metric`; both surfaces read that default from the spec and draw the widget exactly as the same widget with `type: 'metric'`: inline, bound to a dataset (where a typeless widget with a dimension drew a bar chart), and in `DashboardRenderer`'s mobile metric row. It used to reach the slot-component passthrough and draw the registry's red "Unknown component type" (OBJUI-001) panel.
  - **A `type` that names no family** (and no component type) draws the labelled placeholder "「type」chart type is not supported yet", as a known family with no renderer does, instead of that red panel. Both validator faces already refuse such a widget at `type`.
  - **The slot-component passthrough** serves the slot's component arm (`metric-card`) alone, unchanged for it.
  - **Slot-entry reads.** `DashboardRenderer`, `DashboardGridLayout`, `DashboardWithConfig` and the retired-widget detector read a `widgets[]` entry by the slot's element type, `DashboardComponentSchema['widgets'][number]`, which is what lets `@object-ui/types` drop the component type from `DashboardWidgetSchema['type']`.
  - **The `object-chart` producers.** A series dispatch carries the family as a literal union whose members are all families `ObjectChartSchema.chartType` declares, so the node both surfaces build for a `provider: 'object'` series widget satisfies `ObjectChartSchema` with no cast.
  - **README.** "Reading a widget key off `widgets[]`" narrows an entry on `type` before reading a widget key, and a new section states what a widget with no `type`, or an unknown one, draws.
  - **What does not move.** Every widget that names a known family draws as before: the dispatch routes the same families, and each `object-chart` node carries the same `chartType` it carried. A legacy `component` envelope with no `type` is not the spec's widget and is not given its default; it draws under its card heading as before, and a number or `true` in its `component` draws the same text, now forwarded through `toRenderableSchema`.
  
  ⚠️ **Dated note, 2026-10-03 — a dataset-less `provider: 'object'` metric is retired — objectui#11525.** At this change, "Every widget that names a known family draws as before" held for the single-value family's inline `provider: 'object'` widget, which drew its number through a flat `object-metric` node. Now a `metric`, `gauge`, `solid-gauge`, `kpi` or `bullet` widget, or a typeless one, with no `dataset` and an `options.data` (or widget-level `data`) of `{ provider: 'object', … }` draws the retired-format placeholder on both surfaces, by the maintainer's ruling C on objectui#11525. A typeless widget still draws exactly as the same widget with `type: 'metric'`, so it draws that placeholder too. `.changeset/11525-inline-metric-retired.md` states what ships. The rest of this entry is kept as the reading of this change.
  
  ⚠️ **Dated note, 2026-10-03 — the grid's static pivot node states its keys — objectui#11466.** At this change, "Every widget that names a known family draws as before" held for a `pivot` widget drawn from inline rows on `DashboardGridLayout`, whose node spread the widget's `options` whole. Now that node states the keys `PivotTableSchema` declares and `PivotTable` draws, read from `options`, and no other option key reaches it. `.changeset/11466-dashboard-metric-node.md` states what ships. The rest of this entry is kept as the reading of this change.
  
  ⚠️ **Dated note, 2026-10-03 — an envelope's `object-metric` draws the placeholder — objectui#11466.** At this change, a legacy `component` envelope "draws under its card heading as before" whatever node it held. Now an `object-metric` node in it draws the retired-format placeholder under that heading and sends no query, by the maintainer's ruling A on objectui#11466; every other envelope node draws as before. `.changeset/11466-envelope-object-metric-retired.md` states what ships. The rest of this entry is kept as the reading of this change.
- 160c6c6: **A dashboard metric widget bound inline to an object now shows the
  retired-format prompt instead of its number (objectui#11525).** This follows
  the maintainer's ruling C on objectui#11525.
  
  **What changes on screen.** The change covers a stored single-value widget:
  `metric`, `gauge`, `solid-gauge`, `kpi`, `bullet`, or a widget with no `type`,
  which draws as `metric`. If it has no `dataset` and its `options.data` (or
  widget-level `data`) is `{ provider: 'object', object, aggregate }`, it is
  affected:
  
  - **Before:** both `DashboardRenderer` and `DashboardGridLayout` aggregated the
    object and drew the number in the tile.
  - **Now:** the tile shows "This widget uses a retired data format. Edit it to
    bind a dataset." and sends no query. This is the same placeholder a `pivot`
    widget with that config already showed (objectui#10528).
  
  Breaking for stored dashboards that still carry this form; `minor` because
  objectui never declares `major`. Under ADR-0021 a widget binds a
  semantic-layer `dataset`, and both validator faces already refuse a widget
  without one, so nothing authored against the current contract is affected. No
  example, objectui authoring surface, cloud dashboard or AI Studio path was
  measured emitting the form (the measurements are on objectui#11525).
  
  **The fix.** Rebind the widget to a dataset: set `dataset` and select its
  `values` by name. A dataset-bound metric draws its number as before.
  
  **What does not move:**
  
  - The inline `provider: 'object'` chart and table widgets still draw.
  - A static metric (`options.value` or an inline row array) still draws its value.
  - The zod and TypeScript authoring faces are unchanged.
  - An `object-metric` node an author places in a widget's legacy `component`
    envelope still receives the dashboard filter bar's values.
  
  The flat `object-metric` node the two surfaces used to build carried an
  ObjectQL-dialect `filter` that no node type declares; it is gone.
  
  ⚠️ **Dated note, 2026-10-03 — the envelope's `object-metric` is retired too — objectui#11466.** At this change, "An `object-metric` node an author places in a widget's legacy `component` envelope still receives the dashboard filter bar's values" held, because `object-metric` stayed in the filter broadcast's filterable set for that node. Now, by the maintainer's ruling A on objectui#11466 (extending this change's ruling C), that envelope node draws the same retired-format placeholder on both surfaces and sends no query, and `object-metric` left the filterable set. `.changeset/11466-envelope-object-metric-retired.md` states what ships. The rest of this entry is kept as the reading of this change.
- 64dae8e: Six user-visible fixes across the maker surface, the assistant rail and the
  dataset captions.
  
  **The maker's start chips now promise only what ADR-0112 v1 builds
  (cloud#1984).** Two of the five asked for automation the first version has no
  flows or actions for — the ticket chip said 「状态流转」, the inventory chip said
  「低库存预警」 — and the measured behaviour was not a refusal but a silent
  degrade: a status kanban and a low-stock view. The chip promised an alert and
  delivered a page. All five are reworded in all ten packs (and in the call-site
  `defaultValue` fallbacks, which are a second copy of the same strings) to ask
  for objects, fields, views, pages, dashboards and sample data, keeping each a
  real business scenario — the ticket chip now asks for a status field and a board
  grouped by it, the inventory chip for a view that filters below the reorder
  point. A note beside the keys says to revert when v2 re-adds flows.
  
  **Five newer AI tools get their step labels (objectui#7481).** A zh conversation
  read `✓ Get authoring rules 已完成` between 「读取元数据结构」 and 「列出对象」:
  `get_authoring_rules` (cloud#1837), plus `load_tools`, `open_record`,
  `test_flow` and `toggle_flow`, are registered by the cloud AI runtime but are
  newer than the pinned spec's tool registry, so they had no `chatbot.tool.*`
  entry in any pack and fell through to the English title-caser.
  
  **The assistant rail follows the thread when you send (objectui#7480).** The
  rail and the full-page maker are the same component; what differs is width. A
  reply that still ends on screen in the wide column runs two or three times
  taller in a ~360px rail, so `StickToBottom`'s lock is escaped by the time the
  user types and the new bubble, the tool steps and the streaming answer all land
  below the fold. Every send path now re-arms the lock — including the plan-card
  "Build it" and 确认修改 approvals, whose own code comments already named this
  miss. Message APPENDS deliberately do not, so a user reading back through the
  thread mid-answer is never yanked to the bottom.
  
  **Console toasts move off the assistant composer (objectui#7482).** 「客户更新
  成功」 sat on the ChatDock composer's send button and stayed there. One defect,
  two symptoms: `apps/console` pinned the toaster to `bottom-right` — an override
  that predates ADR-0057 P3a — so a toast both covered the button and, because
  sonner pauses a toast's dismiss timer while the pointer is inside the toaster
  region, never got to run its 4s timer with a pointer resting on the composer
  underneath. The override is gone; the console takes `ConsoleToaster`'s own
  documented top-right anchor, and the 4s success duration is now pinned.
  
  **Built-in aggregate captions follow the locale everywhere (objectui#7534).**
  objectui#7258 taught `buildChartSeries()` to resolve a server-minted default
  measure through the locale map, so a chart legend read `计数` while the table
  beneath it, the KPI caption, the pivot header and the dataset preview still
  printed the server's hard-coded English `Count`. `buildDatasetFieldHelpers()`
  takes the same optional `builtinAggregateLabels`, resolving through the one
  `resolveMeasureLabel` order, and the five call sites pass it. Omitting the
  argument reproduces the previous output byte for byte, and an author-declared
  measure still keeps its own label verbatim (objectui#4106).
  
  **The activity feed stops asking for an object the environment does not have
  (objectui#7476).** A tenant environment has no `sys_activity`, so every page
  load issued a request that 404'd. Everything downstream was already correct —
  the adapter memoizes the missing collection, its logger demotes the failure, the
  feed retires as an ANSWER and the panel renders its earned empty state — so what
  is left is the request itself, and `data-objectstack` states the rule for it:
  the cure for a doomed request is not issuing it. New `useObjectPresence` reads
  the object registry the shell loads for the nav anyway; only a registry that has
  ANSWERED and lists other objects without this one skips the read. Every
  uncertainty — no provider, empty registry, still loading, errored — reads as
  before, because a wrong skip would cost a real deployment its feed.
- 8a6ecac: Retire `FieldMeta.referenceTo` and withdraw the README line documenting it as an
  author-facing column override (objectui#6597, enforce-or-remove — withdraw branch).
  
  **The measurement.** The README documented `referenceTo` as an author override you could
  pass on a `object-data-table` column to "bypass auto-detection" of a lookup's related
  object. Two `keyof FieldMeta` populations exist, kept separate per the card's own trap
  warning: `DatasetRelationship.referenceTo` (a resolver's *output*, unrelated) and this
  package's `FieldMeta.referenceTo` (the card's actual subject). For the latter, neither the
  schema-derived value nor an authored column override ever reached a reader:
  `LookupCellRenderer` (`@object-ui/fields`) resolves its lookup target from
  `field.reference_to` / `field.reference` — never `field.referenceTo` — and
  `computeLookupExpand` builds `$expand` from the OBJECT SCHEMA's field types, never from an
  authored column key. Re-measured on this branch's base (`881d5c292`) with the
  `referenceTo`-vs-`options` positive control already in
  `ObjectDataTable.overrideSource-6425.test.tsx`: `options` (a live override) separates two
  equal-valued columns; `referenceTo` does not — an authored override renders
  byte-identical to its absence.
  
  **No authoring story survived the search either.** `ObjectGrid`'s own relational-meta
  pass-through (`applyRelationalMeta`, `plugin-grid/src/ObjectGrid.tsx`) copies
  `reference_to` / `reference` / `display_field` / etc. from the SCHEMA field def only, at
  all three of its call sites — never from an authored column override. No doc, example, or
  fixture in this repo shows a table column pinning a lookup's target away from what its
  schema field already says. Under the maintainer's standing startup-stage rule
  (2026-08-27: deprecated/alias spellings retire immediately, no transition windows), no
  measured demand selects withdraw.
  
  **Both `keyof FieldMeta` seam bands, both in scope.** `ObjectDataTable` derives two
  refusal bands from `keyof FieldMeta` — `EnrichedColumn`'s write-side tombstones
  (objectui#6373) and `AuthoredColumnOverrides`' read-side band (objectui#6425) — so
  deleting the member would have dropped `referenceTo` from both as a side effect, silently
  un-enforcing objectui#6425's "not declared as spelled, still HELD" verdict. A new
  hand-written `ObjectDataTableRetiredReferenceToTombstone` (`{ referenceTo?: never }`) is
  intersected into both halves of the seam, the exact sibling of
  `ObjectDataTableRetiredDecimalsTombstone` (objectui#6625) — same mechanism, same reason.
  `ObjectDataTableColumnHolds` — the interface that carried the HELD verdict — is now empty
  (kept, not deleted, as the documented extension point a future ruling holds a new key
  onto).
  
  **Ablation.** Removing the tombstone intersection (replacing it with the old
  `{ referenceTo?: unknown }` HELD shape) turns two `@ts-expect-error` directives unused
  (TS2578) — `tsc -p tsconfig.test.json` exits 2. Restoring the intersection returns a clean
  exit 0. This proves the tombstone, not the derived band or a lingering hold, is what
  refuses the key now.
  
  **Behaviour is unchanged** — pinned by the unchanged `referenceTo reaches NOTHING on this
  path` runtime assertion, and by two new counter-control tests (mirroring the ones
  objectui#6625 added for `decimals`) proving the tombstone specifically is what refuses the
  key at both seam bands.
  
  Marked `minor` per this repo's version-alignment rule (AGENTS.md 版本号策略), which
  reserves `major` for following `@objectstack` across a major. Scope note, measured rather
  than assumed: `FieldMeta`, `AuthoredColumnOverrides`, `EnrichedColumn` and
  `ObjectDataTableColumnHolds` are absent from `dist/index.d.ts` — `plugin-dashboard`'s
  barrel re-exports only the `ObjectDataTable` component, and the package's `exports` map
  publishes only `"."`. No downstream type moves; this is a package-internal contract change
  plus a README correction, not a removal from a published type surface.
  
  ⚠️ **Dated note, 2026-09-30 — `reference_to` has since left the cell and the grid's copy — objectui#11070.** The measurement above read `LookupCellRenderer` resolving its target from `field.reference_to` / `field.reference`, and `applyRelationalMeta` copying `reference_to`. Later in this same release objectui#11070 (round 4) narrowed the cell to `reference` alone and dropped `reference_to` from both copy sets. The verdict on `referenceTo` is unchanged. `.changeset/11070-reference-to-round4.md` states what ships; the text above is kept as the reading of this change.
- 891a188: Retire `FieldMeta.decimals` and the now-unfed `BuildFieldMetaParams.overrides.decimals`
  from `plugin-dashboard`'s shared field-rendering helpers (objectui#6625,
  enforce-or-remove).
  
  `buildFieldMeta` computed `decimals: overrides.decimals ?? meta?.decimals ?? meta?.scale`
  on **every** call and the value **reached nothing**. Re-measured on this branch's base
  (`efdc6c62`): **zero `.decimals` member reads** across `@object-ui/fields`,
  `@object-ui/i18n`, `@object-ui/components`, `@object-ui/core` and `plugin-dashboard`
  itself — the only non-comment occurrence was the write being removed here. The
  **positive control in the same query shape** fires: `.scale` member reads hit
  `NumberField.tsx`, `GridField.tsx` and `fields/src/index.tsx`. So the zero is a
  finding, not a broken query. The `overrides.decimals ??` head of that chain had already
  lost its only feeder when objectui#6425's ruling removed the authored read from
  `ObjectDataTable.enrich()`; `RecordDetailDrawer`, the only other `buildFieldMeta`
  caller, passes no overrides at all. Both halves retire together, so the key leaves in
  one move.
  
  Behaviour is unchanged — no reader existed to notice, pinned by the unchanged runtime
  assertion in `ObjectDataTable.overrideSource-6425.test.tsx` that an authored `decimals`
  renders byte-identical to its absence.
  
  **The refusal did NOT leave with the member.** `ObjectDataTable` derives *two* refusal
  bands from `keyof FieldMeta` — `EnrichedColumn`'s write-side tombstones (objectui#6373)
  and `AuthoredColumnOverrides`' read-side band (objectui#6425) — so deleting the member
  would have dropped `decimals` from both as a side effect, silently un-enforcing
  objectui#6425's retire. A new hand-written `ObjectDataTableRetiredDecimalsTombstone`
  (`{ decimals?: never }`) is intersected into both halves of the seam, the same shape and
  for the same reason as `ObjectGrid`'s `ObjectGridRetiredOptionsTombstone`. The verdict
  is unchanged since 2026-08-27; only the artefact enforcing it moved, from derived to
  hand-written.
  
  Marked `minor` per this repo's version-alignment rule (AGENTS.md 版本号策略), which
  reserves `major` for following `@objectstack` across a major. Scope note, measured rather
  than assumed: `FieldMeta`, `BuildFieldMetaParams`, `AuthoredColumnOverrides` and
  `EnrichedColumn` are **absent from `dist/index.d.ts`** — they are not re-exported by the
  package barrel, and the `exports` map publishes only `"."`, so no consumer can name them.
  No downstream type moves; this is a package-internal contract change.
- 220c18d: Dashboard/analytics widgets get a self-explaining DEFAULT empty state, stated
  once for the surface (objectui#7063).
  
  Maintainer ruling 2026-08-31 (hotcrm#1212, following hotcrm#1203): a widget that
  renders a bare row-placeholder on an empty result is the PLATFORM's defect and
  must be fixed uniformly — apps must not compensate widget by widget
  (objectstack#13848). The measured scenario is a fresh flagship-demo install:
  eleven populated tiles and one reading exactly `暂无数据行` mid-page, which reads
  as "the dashboard failed to load" even though the widget, its declaration and
  its (not yet produced) data are all legitimate.
  
  - New `WidgetEmptyState` is the seam the three dashboard surfaces now share.
    There was no shared placeholder to fix: `DatasetWidget` wrote
    `dashboard.noRows`, while `ObjectDataTable` and `PivotTable` wrote
    `dashboard.noDataAvailable` — three renders, two strings, no common code.
  - The default now reads as a STATE, not a failure: `role="status"` (the empty
    branches previously carried no role at all, while the failure branches beside
    them are `role="alert"`), muted treatment with an inbox glyph rather than a
    warning triangle, and a title plus an explanation where the placeholder was a
    single terse fragment.
  - It names WHAT is empty with zero authored copy — the widget's data source,
    which is the half the reader cannot already see (the tile's title is rendered
    by the card header directly above). That is `widget.dataset` on the dataset
    path and `schema.objectName` on the object-bound table/pivot; `PivotTable`
    takes it as a new optional `sourceLabel` prop, which `ObjectPivotTable`
    forwards.
  - Copy is platform i18n: `dashboard.empty.title` / `.message` / `.sourceLabel`
    added to `en` and all nine sibling packs. No inline `defaultValue` and no
    interpolation — the source renders as a labelled value, so no separator is
    concatenated in code and every pack spells its own punctuation.
  
  No new authoring obligation and no new spec key. Note that the `emptyState`
  override the card assumes for this surface does not exist: `emptyState` is a
  LIST-view contract, and `@objectstack/spec`'s `DashboardWidgetSchema` declares no
  such key — so there is nothing here for an author to override, and adding one
  would be a contract question rather than a rider.
- 2ceb43a: Retire the widget `dataProvider` key. It was declared and written, but nothing
  read it (objectui#7353, ADR-0049 remove arm).
  
  Both dashboard surfaces build a node for the table and pivot widgets from a
  `provider: 'object'` widget. They copied the whole provider config onto that node
  as `dataProvider`, next to `objectName`. The widgets read only `objectName`, so
  `dataProvider` repeated the same information in a second place that no code used.
  
  **`@object-ui/plugin-dashboard` — BREAKING (declared `minor` per the repo's
  version policy).** Compared with the released 17.6.0:
  
  - `DashboardRenderer` no longer writes `dataProvider` on the `object-data-table`
    node, and `DashboardGridLayout` no longer writes it on any node it builds for a
    `provider: 'object'` widget. Since objectui#10528 the grid builds that same
    self-fetching `object-data-table` node for such a table widget, and shows the
    retired-widget placeholder for such a pivot widget. The `object-data-table`
    node still writes `objectName` on both surfaces, and the object-backed table
    widget fetches through it.
  - In 17.6.0, the `schema` prop types of `ObjectPivotTable` and `ObjectDataTable`
    both declare `dataProvider?: { provider: string; object?: string }`. Both now
    declare it as a retirement tombstone (`dataProvider?: never`). TypeScript code
    that sets `dataProvider` on these props no longer compiles.
  - To migrate, delete `dataProvider` and set `objectName` to the object the widget
    should load. `ObjectPivotTable`'s node has no zod schema, so for that widget
    the type check is the only place the key is refused.
  
  **`@object-ui/types`.** Released 17.6.0 declares neither `ObjectDataTableSchema`
  nor `dataProvider`, so this part changes no released declaration and no released
  validator's verdict. `ObjectDataTableSchema` itself is new after 17.6.0
  (objectui#6576). With this change it ships with `dataProvider` retired on both
  faces:
  
  - the TS interface declares `dataProvider?: never`;
  - the zod mirror (`ObjectDataTableSchema` in `@object-ui/types/zod`) refuses the
    key by name, with a message that says to write `objectName`.
  
  The refusal applies to any value, well-formed or malformed. Other undeclared keys
  are still accepted, as they are on every `BaseSchema` node.
  
  **Why a tombstone rather than a plain deletion.** Both of these types extend
  `BaseSchema`. Its TypeScript index signature and its `.passthrough()` zod schema
  accept any key that is not declared. A deleted member would therefore still
  compile and still parse, and it would still do nothing. The tombstone turns that
  silent no-op into a named refusal that points at `objectName`. It reads nothing,
  so no reader was added.
  
  **DOM.** All three producer paths were rendered for real before the change. The
  key never reached a DOM attribute: there was no `dataprovider` or
  `data-provider` attribute and no React unknown-prop warning. So this change does
  not close any objectui#4357-class leak.
- 0dc2c93: `compareTo` on a `scatter` chart is no longer supported — scatter joins pie / donut /
  funnel on the list of chart families that ignore it (objectui#7402, maintainer ruling
  2026-09-03).
  
  **This removes a published capability, deliberately.** Until now a `chartType: 'scatter'`
  chart (and the dashboard widget types `scatter` and `bubble`, which both render as one)
  with `compareTo` set synthesised a muted "previous period" overlay series. It drew the
  wrong picture: a scatter binds ONE measure, and the renderer reads y through the single
  `YAxis dataKey={series[0].dataKey}`, so the overlay was plotted on the PRIMARY series' y
  — "previous period" painted exactly on top of "current" (objectui#7194).
  
  Enforce-or-remove: rather than keep drawing that, the capability is removed until it can
  be drawn honestly. Drawing a real second measure on a scatter needs the multi-measure
  projection recorded as option A of objectui#7194, which is not built (zero authored
  callers). **If and when that projection lands, `compareTo` on a scatter returns with
  it** — it is the same missing mechanism, one payment.
  
  What changes for authors:
  
  - A `compareTo` on a scatter is now IGNORED rather than drawn. The primary series still
    renders exactly as before — nothing refuses, nothing goes blank, and no comparison
    query is issued on the inline chart path.
  - No `<measure>__comparison` (inline chart) / `<measure>__compare` (dashboard) series is
    appended for a scatter, so a compare-to scatter document also never reaches the
    two-or-more-series scatter refusal being added under objectui#7194.
  - Charts that keep the overlay: line, area, bar, horizontal-bar, combo. Charts that
    ignore `compareTo`: pie, donut, funnel and — as of this change — scatter (and the
    `bubble` widget type that renders as a scatter).
  
  Reachability at the time of the change: **0** authored scatter/bubble instances in-repo
  across both spellings (control `"type": "bar"` fires at 5 example files); incidence in
  deployed tenant metadata is not measurable from this repo.
- 721d1e0: One declaration of which chart families ignore `compareTo` (objectui#7495).
  
  **New in `@object-ui/core`:** `chartTypeIgnoresCompareTo(chartType)`, exported from
  `chart-presentation`. It answers `true` for `pie`, `donut`, `funnel` and `scatter` and
  `false` for every other chart family, an unknown string, and `undefined` — the answers
  `@object-ui/plugin-charts`' ObjectChart already gave through its own local predicate.
  ObjectChart now reads the core predicate instead of keeping that list, so the inline chart
  path behaves exactly as before.
  
  **Behaviour change in `@object-ui/plugin-dashboard`:** a dataset chart widget whose chart
  family ignores `compareTo` no longer asks the executor for a comparison. That covers the
  widget types `pie`, `donut`, `funnel`, `pyramid` (renders as a funnel), `scatter` and
  `bubble` (renders as a scatter). The dashboard used to carry its own, narrower copy of the
  list (scatter only), and it gated only the overlay series, never the query: every one of
  these widgets still forwarded `compareTo`, still had its date window lowered into
  `timeDimensions`, and so made the executor run the comparison pass and attach
  `MEASURE__compare` columns. A pie, donut or funnel then appended an overlay series the
  renderer dropped; a scatter discarded the columns. Those widgets now send the same selection as the same
  widget without `compareTo`: one pass on the server instead of two, and nothing on screen
  changes for a widget whose filter carries one bounded date window. One case does change on
  screen, for the better: the dataset executor refuses a `compareTo` it has no single dated
  window to shift, and the widget showed that refusal in place of the chart — a compare-to
  pie, donut, funnel or scatter widget with no dated window now draws its chart, since no
  comparison is asked for.
  
  Unchanged: line / area / bar / horizontal-bar / combo chart widgets keep their comparison
  overlay, and metric, gauge, table and pivot widgets keep their comparison. The gate is the
  chart branch, not the widget type, so a `pie` widget with no dimensions — which renders as
  a metric tile and shows the comparison as a delta — keeps it too.
  
  Reachability at the time of the change: `compareTo` appears in no example app metadata in
  this repository; incidence in deployed tenant metadata is not measurable from here.
- 1cca678: Retire the dashboard-**root** `title` read across all five surfaces (objectui#7509,
  maintainer ruling 2026-09-04, decision batch #29, option C, under ADR-0049).
  
  **What changes for an operator.** A stored dashboard whose header came from a legacy
  root `title` now shows its `label`. `label` is the only header source, then the raw
  `name`.
  
  Per surface:
  
  - Console dashboard page (`DashboardView`) — header falls to `label`, then `name`.
  - Standalone dashboard embed (`DashboardRenderer`) — `header` shows `label`; a document
    with no `label` now shows no header title at all.
  - The `dashboard-grid` SDUI component (`DashboardGridLayout`) — heading falls to
    `label`, then the generic `Dashboard`.
  - Studio dashboard designer (`DashboardEditor` preview panel, `DashboardDesignPage`
    heading) — both fall to `label`, then `name` / the generic heading.
  
  **Why now.** `@objectstack/spec`'s `DashboardSchema` refuses a root `title` **by name**
  (`unrecognized_keys(title)`), and the save route answers `422 INVALID_METADATA` — so no
  authored dashboard can acquire the key, and what retires is compatibility with documents
  stored before that refusal existed. Until now five surfaces read the legacy spelling
  independently, which meant a legacy document could show one header in the console and a
  different one in the designer. One spelling now answers everywhere.
  
  **Migration.** `label` is REQUIRED on `DashboardSchema`, so a spec-valid stored dashboard
  already carries it and needs no change — it simply starts showing that `label` instead of
  the legacy `title`. A document carrying `title` and no `label` was already invalid; give
  it a `label`. No in-repo document needed migrating: a sweep of all 627 tracked JSON found
  9 dashboard-shaped nodes, and the 6 carrying a root `title` are `type: 'dashboard'`
  component examples that declare no `header`, so none of them rendered a header title
  either before or after.
  
  **Not affected: widget titles.** `DashboardWidget.title` is a different, spec-**declared**
  key (the spec's `I18nLabel`) on a different receiver, and is untouched — widget headings,
  the designer's widget-title input and its per-locale write path all behave exactly as
  before. Root and widget arms were separated by receiver, and the retirement's pins carry
  widget-level controls on every surface for that reason.
  
  ⚠️ **Dated note, 2026-10-02 — the `dashboard-grid` node key is retired — objectui#10859.**
  Later in this same release objectui#10859 batch 8 (phase 2b) unregistered the `dashboard-grid`
  node key, so `DashboardGridLayout` is no longer an SDUI component; the heading rule above holds
  for it wherever a host mounts it directly. The rest of this entry is kept as the reading of this
  change.
- edea22a: **BREAKING** — `SchemaRendererProvider`'s `dataSource` prop, and the context
  type every `useSchemaContext()` consumer reads back, are the published
  `DataSource` contract instead of `any`.
  
  **FROM** `dataSource={anything}` **TO** `dataSource={adapter}` — a `DataSource`
  from `@object-ui/types`, or `null` / `undefined` when the host has no adapter
  bound.
  
  ```ts
  // before — compiled, and failed at runtime on the first find()
  <SchemaRendererProvider dataSource={'not-an-adapter'}>
  // before — compiled, and no reader can do anything with it
  <SchemaRendererProvider dataSource={{}}>
  // after
  <SchemaRendererProvider dataSource={adapter}>       // a DataSource
  <SchemaRendererProvider dataSource={undefined}>     // "I have no adapter"
  ```
  
  Both sites are typed `DataSource | null | undefined` — the spelling
  `useSettledSchema` in this same package already used. The two absences are part
  of the contract, not a weakening of it: a Studio preview, a `kind:'react'` page
  rendered before the host's adapter connects, and a widget probe driving
  `apiFetch` alone all render with nothing bound, and every reader in the tree
  already guards for it. What the union refuses is everything that is not an
  adapter: a string, an empty object, a plain data bag, a partial adapter missing
  a required member.
  
  The measured cost, both halves, because the two `any`s have different blast
  radii (measured separately on `origin/main`, whole-repo type-check over the 33
  packages that depend on `@object-ui/react`):
  
  - the **context type** — the `any` that reaches every `useSchemaContext()`
    reader — reds **7 diagnostics at 7 sites in 4 packages**, all of them
    production code or a mocked module factory.
  - the **provider prop** — the injection points — reds **52 diagnostics at 27
    sites in 11 packages**, all but one of them test doubles.
  
  That ordering is the reverse of the prediction on the card: the context `any`
  was expected to be the expensive one because it infects the whole tree, and it
  is the cheap one, because every reader in the tree already guarded and none of
  them ever reached past `find` / `getObjectSchema`. The prop is the expensive
  one, because the injection points are overwhelmingly test doubles that were
  never complete adapters. The full accounting is on objectui#7912.
  
  Two runtime behaviours change, both in the "no adapter" direction and both
  strictly closer to what the surrounding code already intended:
  
  - `@object-ui/components`' `kind:'react'` page passed an empty object as its
    "no adapter yet" stand-in. An empty object is TRUTHY, so it walked past every
    `if (!dataSource)` guard written to catch exactly that state and failed later,
    at the call. It now passes the absent adapter itself, so the guard fires where
    it was meant to. The module-constant identity that stand-in existed for is
    preserved: `null` is a primitive, so the provider's memo is unaffected.
  - `@object-ui/plugin-calendar`, `@object-ui/plugin-gantt` and
    `@object-ui/plugin-kanban` collapse a `null` adapter from the context to
    `undefined` before handing it to their widget, whose prop declares the single
    spelling `dataSource?: DataSource`.
  
  Nothing else moves at runtime: no value flowing through this key changes, and
  no data path is touched. A TypeScript consumer outside this repo that handed
  this prop something other than an adapter now gets a compile error naming the
  key (TS2322 / TS2739 / TS2740), which is why the FROM/TO is spelled out above.
  
  Five `as any` reads of this context in `@object-ui/fields` are gone — they were
  redundant the moment the seam became honest — and `LookupField`'s local
  re-declaration of the imported context as a `Context` of `any`, which laundered
  its `dataSource` read while looking typed, is gone with them. Both directions of
  the contract are pinned against the real compiler in
  `SchemaRendererContext.dataSourceType.pin.test.ts`, and the card's planted
  documentation probe (a bare string in `packages/react/README.md`'s provider
  example) now fails `pnpm check:doc-snippets`, where it used to exit 0 with zero
  diagnostics.
  
  objectui#7912.
- 0ea7054: Remove 37 runtime dependencies that no file in the declaring package consumes, and gate
  the direction so the next one cannot land (objectui#8198).
  
  `check:phantom-deps` judges imports that are not declared; nothing judged the reverse,
  so a declaration could outlive its last consumer indefinitely. That is what happened to
  `recharts` in `@object-ui/components` after objectui#7397 deleted its only importer — it
  was removed by hand on objectui#7625, and nothing would have reported the next one. The
  new `pnpm check:unused-deps` asks the reverse question over `dependencies` and
  `optionalDependencies` of every released package.
  
  **Potentially breaking, for consumers relying on hoisting.** Nothing these packages ship
  changes: their Vite `external` predicates are path-based and never read `dependencies`,
  so no built artifact moves. What changes is the install graph — a project that imports
  one of the removed packages while depending only on the ObjectUI package that used to
  drag it in will no longer resolve it. Declare it directly; that is the correct
  dependency edge in either case. The removals, by package:
  
  - `@object-ui/plugin-designer`: `@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities`, `@object-ui/fields`
  - `@object-ui/plugin-chatbot`: `react-markdown`, `react-syntax-highlighter`, `remark-gfm` (and the orphaned `@types/react-syntax-highlighter`)
  - `@object-ui/plugin-report`: `@object-ui/plugin-grid`, `clsx`, `react-i18next`, `tailwind-merge`
  - `@object-ui/plugin-map`: `@objectstack/spec`, `lucide-react`, `zod`
  - `@object-ui/runner`: `class-variance-authority`, `clsx`, `tailwind-merge`
  - `@object-ui/core`: `lodash`, `zod`
  - `@object-ui/layout`: `clsx`, `tailwind-merge`, and `react-dom` — which it pinned at an exact version in `dependencies` while also declaring it as a peer range, i.e. a library hard-depending on the renderer it asks its host to supply
  - `@object-ui/plugin-dashboard`: `clsx`, `tailwind-merge`, and the same `react-dom` defect
  - `@object-ui/plugin-ai`: `@object-ui/react`, `clsx`, `tailwind-merge`
  - `@object-ui/fields`: `clsx`, `tailwind-merge`
  - `@object-ui/console`: `@object-ui/react-runtime`, `sucrase`
  - `@object-ui/auth`: `@object-ui/types`
  - `@object-ui/plugin-calendar`: `@object-ui/fields`
  - `@object-ui/plugin-editor`, `@object-ui/plugin-markdown`: `@object-ui/react`
  - `@object-ui/react`: `react-hook-form`
  
  Every one was verified by a whole-package grep before removal — the name appeared nowhere
  under the package but its own manifest and CHANGELOG — and the whole workspace builds,
  type-checks and tests green afterwards.
- 270f282: Six hand-rolled em-dash placeholders now draw the shared `EmptyValue` from
  `@object-ui/components` (objectui#8504), closing the *no accessible name* half
  of the class objectui#8491 / PR #8503 opened.
  
  **The accessibility defect.** Each site built its own `<span>` holding a bare em
  dash. `EmptyValue` carries three things none of them had: a `data-slot` of
  `empty-value`, an `aria-label` resolved through the i18n label hook, and
  `select-none` / `no-underline` / `pointer-events-none`. So a screen-reader user
  reaching one of these cells heard a naked punctuation mark, while a neighbouring
  cell drawn by a type-aware renderer was announced as "No value". Two of the
  sites make the inconsistency reachable inside one surface: the metadata list
  renders column 0's placeholder *inside the row's `<Link>`*, where the
  hand-rolled span inherited the link colour and stayed selectable, and the
  dashboard record drawer sits next to renderers that already returned the shared
  component.
  
  The six: the metadata list's `defaultCell` and the Audit tab's lock column
  (`@object-ui/app-shell`), the dashboard record drawer's empty `<dd>`
  (`@object-ui/plugin-dashboard`), the import wizard's saved-mapping transform
  cell (`@object-ui/plugin-grid`), the AI-approvals `JsonBlock`
  (`@object-ui/plugin-chatbot`), and the Public Forms object column
  (`@object-ui/console`).
  
  **A deliberate visual change, not a no-op.** Five sites drop
  `text-muted-foreground` (or `/60`) for the shared `text-muted-foreground/50`, so
  every placeholder in the workspace is now one colour. The glyph is unchanged
  everywhere. The sixth, `JsonBlock`, keeps its `text-xs` through `className`
  because it stands where a `text-xs <pre>` would and has no shared neighbour to
  match — its delta is the accessible name and the three affordances only.
  
  **Two adjacent lines in the same file, taken deliberately.** The AI-approvals
  drawer's `proposed_by` / `decided_by` fields fell back to a bare `'—'` text node
  inside a plain `<div>` — a different source spelling of the same rendered
  defect, individually verified on the card rather than swept up. They are
  converted too. `formatRelative`'s `if (!s) return '—'` is not: that helper is
  declared `: string`, so its fallback is not a node.
  
  Filled values are untouched in every path.
- 0a174f3: fix(plugin-dashboard,core,plugin-charts): route a structured `aggregate.groupBy` on `object-metric` to the spec-shape wire
  
  An authored `aggregate.groupBy` is a union — a bare field name, or the
  structured date-bucketing node `{ field, dateGranularity?, alias? }` — and the
  two need different queries. The spec-shape
  `{ groupBy: GroupByNode[], aggregations, where }` reaches `engine.aggregate` and
  runs the server-side date-bucket engine; the legacy
  `{ field, function, groupBy, filter }` query reaches the cube/analytics wire,
  whose `dimensions` the contract declares as an array of dimension NAMES and
  which does not honour `dateGranularity` at all.
  
  `ObjectChart.runAggregate` has routed between the two since objectui#7946.
  `ObjectMetricWidget.computeOne` had no such branch: it forwarded the authored
  value straight through, so a metric widget carrying a structured node posted
  `dimensions: [{ field: 'closed_at', dateGranularity: 'month' }]` — an object
  where a name is declared. Nothing refused it and nothing reported it, so the
  author asked for one question and the platform answered another (objectui#8613).
  
  - The routing test and the payload are now one function,
    `objectAggregateSpecQuery` (with `isStructuredGroupBy`) in `@object-ui/core`.
    `ObjectChart.runAggregate` and `ObjectMetricWidget.computeOne` both call it,
    so the two renderers cannot post different wires for one authored shape. The
    measure alias is `chartMeasureKey`'s answer, i.e. what the chart's own
    `aggregateValueKey` already delegated to — the chart's posted payload is
    unchanged.
  - `ObjectMetricWidgetProps.aggregate.groupBy` said `string`. That was a claim
    about the author which nothing upstream backed: the value crosses two `any`
    seams on the way in, so the declaration refused the node at neither compile
    time nor runtime. It is now the contract's union, taken by reference through
    `ObjectChartSchema['aggregate']`.
  
  Unchanged, and pinned as controls: a plain string `groupBy` and an absent one
  (floored at the single `'_all'` bucket) still take the legacy query byte for
  byte, and an ARRAY `groupBy` still travels there too — it is not this union's
  object arm, and it must keep reaching the producer-side refusal `503cd8b89`
  landed in the adapter.
- 093af32: Take the `@objectstack/*` line to 17.4.0 and follow every contract it moved
  (objectui#8772, with #7783 · #7663 · #8172 · #7845 · #8785).
  
  **Breaking on one authored key, deliberately.** A dashboard node's
  `refreshInterval` is now `refreshIntervalSeconds` — the value is unchanged
  (seconds), and the spec refuses the old spelling by name with a message naming
  the new one, so an existing document fails loudly at parse rather than silently
  losing its auto-refresh. `os migrate meta --from 17` lists the mechanical edits.
  The report component's own `refreshInterval` is a different key and is NOT
  affected. (Scored `minor`, not `major`: this repo's fixed group tracks the
  `@objectstack` major — AGENTS.md §版本号策略.)
  
  Also authored-surface changes, all following a published spec move rather than a
  local decision:
  
  - `element:record_picker`'s `filter` input is now the `ViewFilterRule` array
    form `[{ field, operator, value }, …]`. The MongoDB-style record form is
    refused by the contract (objectstack#14406 converged the last record-form
    `filter` in the map), so a JSX page writing the array form no longer draws a
    false `type-mismatch` and one writing the record form is told.
  - `object-kanban` now publishes `limit`, the row cap its renderer has always
    lowered to `$top`. The spec declares it as of objectstack#16503, so the key
    the docs teach is finally one the save gate stores.
  - `object-gantt`'s ten extension keys (`timeSegments`, `interactions`,
    `lockField`, …) are derived from the spec's `GanttConfigSchema` instead of
    being re-declared locally. Same accept set on the flat face; the nested
    `gantt` block narrows to the spec's, which now refuses an undeclared sub-key
    by name where its `.passthrough()` window used to admit one.
  - The console's preview-gallery samples — the worked examples an author copies —
    move with two spec changes of their own: a job's `timeout` is now `timeoutMs`
    (same unit-in-the-key-name ruling as the dashboard key above), and a flow's
    end node writes `outcome: 'completed'`, the enum having narrowed to
    `completed | refused`.
- 2596b1b: Route `object-metric`'s drill-down through the shared `DrillDownDrawer` (objectui#8970).
  
  `ObjectMetricWidget` built its own drill panel inline — a Radix `Dialog` when
  `drillDown.target` was the literal `dialog`, a `Sheet` otherwise, with a record-list
  body it constructed itself. That copy read `enabled`, `target`'s two in-place arms,
  `title` and `report`, and had no read site for the rest of the `DrillDownConfig` the
  designer inspector offers. Three members were therefore accepted from the author and
  discarded on this block alone, while acting on every other block that shares the same
  config — no diagnostic, no rejection, and the identical tile on a `dataset` widget in a
  metric presentation worked.
  
  **Now delivered on `object-metric`:**
  
  - **`target: 'navigate'`** — opens the object's full list page through the host's drill
    navigation, scoped by the metric's own filter. Previously it fell into the panel
    branch and drew the side sheet *unconditionally*. That mattered beyond the missing
    feature: `DrillDownConfig.target` documents this arm as falling back to `'drawer'`
    "when none is available", so the old behaviour read as the documented one while being
    a different one. The fallback is now genuinely conditional.
  - **`columns`** — column whitelist for the drilled record list.
  - **`maxRows`** — page size of the drilled record list.
  
  **Two deliberate behaviour changes that come with the shared component:**
  
  - The drilled record list no longer shows a search box. The inline panel never chose
    this; it inherited the record table's default while the shared drawer opts out, so a
    metric drill is now the same self-contained peek as a pivot, chart or dataset drill.
  - The drill sheet's widest breakpoint narrows by one step, from `lg:max-w-5xl` to the
    shared drawer's `lg:max-w-4xl`. The centred `dialog` arm is unchanged.
  
  The list's default page size is **unchanged at 25** — the value the inline panel
  hard-coded is kept as this block's fallback, so a config that never authored `maxRows`
  drills exactly as before rather than dropping to the record table's default of 10.
  
  **Unchanged, and left to objectui#8970's own open question:** `drillDown.filter` and
  `drillDown.mode` still have no read site on this block. The drilled list stays scoped by
  the metric's resolved filter, which is what the block's registration promises ("the same
  filter narrows the drill-down list, so the number and the records behind it always
  agree"); a metric also has no click event for `${event.*}` to interpolate against. The
  shared drawer honours neither member either, so routing through it does not settle them.
- 8120866: Converge the metric tile's percent `format` branch onto the repo's single percent
  display rule (objectui#9165).
  
  `formatMetricValue` in `MetricWidget.tsx` held a **second, drifted copy** of the
  percent display rule. It was spelled inside out — a pass-through guarded by a
  greater-than-one test with the multiply in the else arm — so it scaled everything
  at or below `1` and passed through everything above, where the declared source
  (`percentDisplayValue` in `@object-ui/core`) is the symmetric
  `value > -1 && value < 1`. The negative half was unguarded and the boundary sat
  on the wrong side of `1`. Because of that spelling, objectui#9071's census could
  not see it: "the only `num <= 1` spelling in the repo" was true of the SPELLING
  and false of the DRIFT.
  
  The branch now hands the raw stored value to `formatPercent` — the identical call
  this package's own `renderFieldValue` already makes (objectui#5607) and the one
  the list-view percent cell makes — so it takes BOTH halves the shared helper's doc
  comment demands of a third surface: the SCALING and the locale's percent
  CONVENTION. The decimal count still comes from this surface's numeral pattern
  (`'0.00%'` renders two decimals), which is an author declaration on the widget
  rather than a guess about the value.
  
  **BREAKING — stored data renders differently on a KPI tile after this change.**
  Nothing about the stored value moves; what moves is how the tile prints it. On a
  `metric-card` with a percent pattern such as `'0%'`, measured against the
  list-cell path in the same run:
  
  | stored | before | after | why |
  |---|---|---|---|
  | `1` | `100%` | `1%` | exactly `1` is percentage points, not a fraction |
  | `-1` | `-100%` | `-1%` | the negative half was unguarded |
  | `-5` | `-500%` | `-5%` | same |
  | `1234.5` | `1235%` | `1,235%` | the locale's grouping (objectui#4553's move) |
  | `1234.5` (`de-DE`) | `1235%` | `1.235 %` | the locale's percent affix, no-break space included |
  | `0.25` | `25%` | `25%` | unchanged — a fraction, scaled as before |
  | `12.3` | `12%` | `12%` | unchanged — already percentage points |
  
  The first three rows are the defect: the same stored number read `100%` on a KPI
  tile and `1%` in the list cell beside it, which users report as a data bug rather
  than a formatting one. The next two are the convention half, which brings the tile
  in line with the list cell, the summary chip and the dataset measure formatter.
  
  **Level.** `minor`, not `major` and not `patch`. This repo keeps its major aligned
  with `@objectstack`'s (see AGENTS.md, "版本号策略") and ships breaking changes as
  `minor` with a written breaking note; `scripts/check-changeset-no-major.mjs`
  enforces that mechanically, and all packages sit in one `fixed` group so a split
  changeset could not produce split levels anyway. `patch` would be wrong because
  values that render correctly today (four-digit percents, every non-`en` session)
  render differently afterwards.
  
  **Migration.** If a dashboard stored whole-percent values in the `0`–`1` band and
  relied on the tile's old scaling to print them (a stored `1` shown as `100%`), it
  was already disagreeing with every other percent surface in the console; store the
  fraction (`0.01`) or the points (`1`) consistently and both surfaces now agree.
  
  ⚠️ **Dated note, 2026-10-02 — the magnitude guess is retired in this same release — objectui#11475.**
  Later in this same release `percentDisplayValue` (`@object-ui/core`) stopped
  inferring a percentage's storage from the value: it takes the storage as a
  required argument, and every percent face passes the storage the field
  declares (`percentScaleOf` in `@objectstack/spec/data`: a fraction unless the
  field declares a `max` above 1). So a `metric` tile's `%` pattern states a fraction, numeral's own reading, and
  a stored `1` reads `100%` on that tile again; an `object-metric` tile over a
  `percent` field renders at that field's storage. The `1` → `1%` row above no
  longer describes the tile. The rest of this entry is kept as the reading of this change.
- e356c39: Converge the bare `dashboard` key on `plugin-dashboard`, and retire
  `view:dashboard` with a by-name tombstone (objectui#9533).
  
  **Breaking for authored metadata.** `{ "type": "view:dashboard" }` no longer
  renders a dashboard. It now resolves to a refusal that names the spelling and
  names its replacement. `objectui validate` refuses the document at `type`
  (`invalid_union`). `{ "type": "dashboard" }` and
  `{ "type": "plugin-dashboard:dashboard" }` both render `DashboardRenderer`,
  unchanged and newly-working respectively.
  
  ⚠️ **Dated note, 2026-09-25 — `objectui check` names the spelling only in a
  file it recognises — objectui#10606.** This entry first said `objectui check`
  reports `{ "type": "view:dashboard" }` as an unknown schema type, and **What
  changed** below said, unscoped, that `check` names the spelling. `check` checks
  the `type` of each file it recognises, and a file whose root carries an ObjectUI
  structural key (`children`, `className`, `body`, …) is recognised by that key
  alone. A file with none of those keys is parsed against the schema and
  recognised only if it validates; one that does not validate is listed by name
  when its root `type` is on the known-type list `check` reads, and is otherwise
  counted as skipped. `view:dashboard` is withheld from that list, so the document
  above is counted as skipped ("no ObjectUI recogniser admitted") and gets no
  unknown-type line, while `{ "type": "view:dashboard", "className": "h-64" }` gets one.
  `check` exits non-zero on unreadable JSON only; the verdict is
  `objectui validate`'s.
  
  **What was wrong.** `apps/console` declares the lazy stub for bare `dashboard`
  under `plugin-dashboard` — twice, in `preview-gallery.tsx` and
  `register-plugins.ts` — while this package registered the renderer as
  `view:dashboard`. Neither site passed `skipFallback`, so both also claimed the
  bare key (`Registry.register` and `Registry.registerLazy` share the
  `meta?.namespace && !meta?.skipFallback` branch, and `registerLazy` has no
  collision check at all, so nothing warned). Two consequences followed, and both
  were reproduced against a real `Registry` before anything here was written:
  
  1. **The bare key was double-claimed, phase-dependently.** After the stub step
     bare `dashboard` declared namespace `plugin-dashboard`; after the chunk
     loaded the same key declared `view`. Which answer a host got depended on when
     it asked — the objectui#6416 shape, which converged `plugin-report` off it.
  2. **The namespaced stub was never cleared.** `register()` clears the lazy stub
     of the type IT registers, and that type was `view:dashboard`. So
     `hasLazy('dashboard', 'plugin-dashboard')` read `true` after the package had
     fully loaded and `get('dashboard', 'plugin-dashboard')` read `undefined`,
     while the generated CLI whitelist listed that spelling as renderable. A node
     authored with it could only ever paint `Loading plugin-dashboard:dashboard…`
     forever: `Registry.loadLazy` resolves whether or not the loaded module
     registered the expected type, and `SchemaRenderer` re-checks `hasLazy` on
     every pass. That is the objectui#8760 shape — a key that passes every
     authoring check and fails only in front of a user.
  
  **What changed.** The renderer registers as `plugin-dashboard:dashboard`, the
  namespace every sibling plugin, both console stubs and the CLI whitelist already
  use, so the console stubs are cleared on load and all three claimants of the bare
  key name ONE full type. The retired `view:dashboard` key answers
  `RetiredDashboardNodeTombstone` — an inline refusal, plus a `console.error`
  carrying the same text — registered with `skipFallback: true` so it claims no
  bare key. Its spelling is withheld from the derived key universe by declaration
  in `scripts/check-doc-component-types.mjs`, the same disposition the
  `RETIRED_FIELD_TYPES` tombstones take, so `objectui check` names it in a file it
  recognises rather than blessing it; `packages/cli/src/utils/known-schema-types.ts`
  regenerates and loses that one entry.
  
  **Also published: four new symbols on the package entry.** `src/index.tsx`
  re-exports `RETIRED_DASHBOARD_NODE_TYPES`, `RetiredDashboardNodeTombstone`,
  `reportRetiredDashboardNodeType` and `resetRetiredDashboardNodeTypeReports` from
  `./retired-node-types`, and `exports["."]` is what publishes them — so these are
  **published** surface, not an internal one, and removing or renaming one later is
  a breaking change like any other export. They exist for the same reason
  `@object-ui/fields` publishes its tombstone: the pin has to import the refusal
  text it asserts rather than restate it.
  
  **Also visible in the DOM: the `data-obj-type` value on a dashboard grid.** That
  attribute carries the type the node was AUTHORED with, so the spelling that puts
  a dashboard grid on the page moves with the registration.
  `[data-obj-type="view:dashboard"]` no longer selects one — that node now renders
  the tombstone, which publishes `data-retired-node-type` and no `data-obj-type` at
  all — while `[data-obj-type="plugin-dashboard:dashboard"]` now does.
  `{ "type": "dashboard" }` is unchanged and still reads `dashboard`. A stylesheet,
  a selector or a DOM assertion keyed on the retired value stops matching, and
  stops matching silently, so it is declared here rather than left to be found.
  
  **Ruled, not chosen.** Director seat summon #24, batch #152 item 5 letter 1,
  maintainer 「其他同意」 2026-09-18. The two rejected routes are on the record:
  converging on `view` would leave the whitelist advertising a dead
  `plugin-dashboard:dashboard`, and standing one side down resolves the naming
  contest but not the unsatisfiable stub.
  
  **`Clause-②: yes`**, declared by that ruling: the published full name moves. Note
  the shape, because it is unusual — the accept set **narrows** (an authored
  `view:dashboard` stops resolving) and the clause is `yes` anyway, on the
  published-name move rather than on a widened surface. `minor` per AGENTS.md's
  版本号策略: objectui's own breaking changes take `minor`, with the breaking
  semantics written out here.
  
  `packages/plugin-dashboard/src/__tests__/dashboardBareKeyOwnership.test.tsx` is
  the half that outlives the fix. It reads the package's real declared metadata
  back out of the registry and replays it into a fresh `Registry` in **both**
  orders — eager-then-lazy and lazy-then-eager — checking the bare key's declared
  namespace after every step, so order- and phase-independence are properties under
  test rather than properties of the file it imports. It also asserts `hasLazy` is
  false after the load, and asserts the `view:dashboard` refusal **together with**
  the tombstone's own migration text, because a pin that asserts only "no dashboard
  rendered" passes identically against a registration that was simply deleted —
  the one outcome the ruling refuses. `objectui#9264`'s shrink-only bare-name
  collision ledger loses its row: it is now empty.
- 2e471a6: `dashboard` now publishes the authoring inputs its renderer already honours — `widgets`, `label`, `description`, `header`, `globalFilters`, `dateRange`, `refreshIntervalSeconds` — so `validateTree`, the generated `sdui.manifest.json` and `sdui-intrinsics.d.ts` stop warning authors off keys that work (previously only `columns`/`gap`/`className` were published, and every other honoured key drew `unknown-prop`). Each declared key is accepted by the spec's strict `DashboardSchema`, so the manifest never offers a key the save gate refuses. The legacy `title` spelling and the retired `aria` key stay deliberately unpublished and are pinned as such; the `schema.title || schema.label` fallback read is unchanged, so documents in the wild keep rendering their header title.
- 91af675: dashboard: honour a widget's declared `chartConfig` on the inline chart relays, not only on the dataset path
  
  `DashboardWidget.chartConfig` is declared on **every** dashboard widget, but only the ADR-0021 dataset path (`DatasetWidget`) read it. The two inline relays — `DashboardRenderer` and `DashboardGridLayout`, which compose the chart node for a widget bound to inline rows or to a `provider: 'object'` aggregate — mentioned `chartConfig` zero times, so an author who wrote `chartConfig.title` / `.subtitle` / `.description` / `.colors` / `.height` / `.showLegend` / `.showDataLabels` / `.annotations` / `.interaction` on such a widget parsed clean and got nothing on screen.
  
  Both relays now lower those keys through the same `chartConfigPresentation` whitelist `DatasetWidget` uses (`@object-ui/core`), so one authored chart config means the same thing on every dashboard surface.
  
  **Behaviour change, stated explicitly** — this is why the bump is `minor` and not a patch: a dashboard whose stored metadata ALREADY carries `chartConfig` on an inline-bound chart widget renders differently after this change. It draws the authored titles, accessible description, palette, plot height, data labels, annotations and interaction toggles that were previously dropped. Widgets that declare no `chartConfig` compose exactly what they composed before.
  
  Five of the fourteen keys of the spec's `ChartConfigSchema` are not forwarded, and `@objectstack/spec` 17.5.0 refuses all five on a dashboard widget's chart config at parse. `type` is refused because the widget's own `type` already picks the chart family on this path. `xAxis` / `yAxis` / `series` are refused because the widget's derived bindings own the chart's structure: the spec's `DashboardWidgetChartConfigSchema` refuses all three (ADR-0021 · ADR-0049 D2), which answered the precedence question objectstack-ai/objectstack#17385 raised. `aria` is refused because nothing on this path reads it in EITHER spelling — measured by forwarding it anyway, as the nested object and again flattened onto the node's own `ariaLabel` / `ariaDescribedBy` / `role`: neither changed a single attribute on screen, because `ChartRenderer` drops every prop but `schema` and `onChartClick`. Rather than give it a reader, the spec retired the key (objectstack-ai/objectstack#17751).
- 1d9100e: Dashboard `table` widget — a numeric **measure** column now sorts **descending
  on the first click** (objectui#5845).
  
  The sortable headers shipped in objectui#5827 started every column ascending,
  which left the card's own motivating complaint — the largest industry rendering
  last — two clicks away. For a measure in an analytics widget the question a
  click asks is "who is biggest", so that column now cycles
  **descending → ascending → the dataset's own order**.
  
  Unchanged: a **dimension** column, and a measure whose values are not numbers
  (a `min()`/`max()` over a text field), keep **ascending → descending → the
  dataset's own order** — the idiom the console's own DataTable uses. The
  first-click direction is decided by the same measure-and-all-values-are-numbers
  classification that decides right-alignment, so it follows the column's *role*
  rather than "it looks like digits": a digit-keyed dimension (a year, a quarter)
  still starts ascending.
  
  Blanks still sort **last in both directions** — that arm is now what a measure
  column's very first click runs — and `aria-sort` reports the direction actually
  applied.
- 62c0fa1: Dashboard `table` widget (dataset-backed, flat grouped table) — four rendering
  fixes so it reads as a table rather than a raw dump (objectui#5827):
  
  - **Numeric columns right-align**, header and cells. `tabular-nums` was already
    applied to every cell and could not do its job while the digits were flushed
    left. A column qualifies when it is a MEASURE and every non-null value in it
    is a number — the declared column `type` cannot decide it, because the
    analytics executor stamps `type: 'number'` on every measure regardless of the
    aggregate, so a `min()`/`max()` over a text field would have been
    right-aligned on the strength of a label. Dimensions stay left-aligned even
    when their bucket keys are digits: a grouping axis is not a quantity.
  - **Sortable headers.** Each header is a keyboard-reachable button that cycles
    ascending → descending → back to the dataset's own order, with the console's
    existing sort indicator and `aria-sort` on the `th`. Blanks sort last in
    BOTH directions. The sort is client-side over the rows already fetched — the
    widget issues one `queryDataset` call and paginates nothing, so no round trip
    is involved.
  - **The empty-dimension bucket sorts last** in the default order instead of
    floating to the top. It keeps its `—` label; only its position moves.
  - **Row hover feedback on every row**, not only on a drillable one. A drillable
    row keeps its stronger accent fill.
  
  The CSV export now follows the order the table is showing, which is the same
  "the CSV is the table's data" convention its cell text already followed.
  Drill-through is unaffected: rows are reordered as `(row, incoming index)`
  pairs, so a drill still resolves through the server's parallel raw-value
  sidecar.
  
  Unchanged: the cross-tab (a `pivot` with ≥2 dimensions) renderer, the KPI and
  chart paths, and every non-dataset table in the console.
- e719ebd: `data-table` reads the declared `header`; the producers translate `label` into it.
  
  `TableColumn` declares `header: string` and does not declare `label`. The
  renderer's column normalization nonetheless read `header: col.header || col.label`,
  so the same key had one spelling the type admits and one only the runtime did.
  That alias is gone (objectui#5351), and the translation it used to perform happens
  once at each producer instead: metadata vocabulary in, adapter vocabulary out.
  
  **This narrows what `data-table` accepts, so read this if you author `data-table`
  nodes by hand.** A column spelled `{ label: 'Stage', accessorKey: 'stage' }` on a
  directly authored `data-table` now renders a **headerless** column over live
  cells. Spell it `header` — the key `TableColumn` has always declared. Columns
  reaching `data-table` through `object-data-table`, `object-grid` or a related
  list are unaffected: those producers resolve `header` for you from the spec's
  `ListColumnSchema.label`, so every spelling they accepted before they still
  accept.
  
  `@object-ui/core` gains `columnHeader()` alongside `columnIdentity()` — the reader
  producers use to cross that boundary. It is adapter-first (`header` wins over
  `label`), so an author who addressed the table directly is never overwritten.
  
  `object-data-table` also gains a fix from the same move: a column carrying a
  `label` used to render a **blank** header there even while the alias existed,
  because the widget's field-meta enrichment overwrote the authored `label` before
  the adapter ever saw it. `{ field: 'stage', label: 'Stage' }` now renders "Stage".
  
  The sibling `accessorKey: col.accessorKey || col.name` alias is **unchanged** here
  and still resolves. Retiring it is objectui#5120's remaining step, which is
  gated on two published skill guides that teach that spelling.
- 9e725e0: Dashboard flat `table` widget: render the server's grand total as a `tfoot` row (objectui#5846).
  
  The flat branch now requests the `[]` marginal grouping — the same server-side
  totals machinery the cross-tab has used since framework#1753 — and renders the
  answer under the console's existing `dashboard.total` label. Totals are computed
  by the server with each measure's TRUE aggregate (a `sum` sums, an `avg`/`min`/
  `max` reports the whole-set aggregate); nothing is recombined client-side. The
  row lives in `tfoot`, so it is exempt from sorting, renders below the `—` null
  bucket, and never joins the drillable rows.
  
  No footer is rendered when the executor answers no `[]` grouping, and none is
  requested for a table truncated by `options.limit`, whose visible rows a
  whole-set total could not be reconciled against.

### Patch Changes

- 061f5e8: fix(dashboard): a dashboard filter declaring `object` now resolves its translated labels; the axis-title half reaches no surface
  
  `@objectstack/spec` declares two dashboard surfaces translatable — a filter's `object` and an
  axis `title` — and the Console resolved neither, so an author could set a key the contract
  documents and nothing happened. They turned out to be **two defects, not one** — a key never
  read, and a value that bypassed a resolver already in the tree — and they were fixed
  separately. Only the first reaches an author in this release: see the note at the end.
  
  **1. `GlobalFilterSchema.object` was never read.** The spec's describe text for the key is
  "Object whose `fields.<object>.<field>` translation-bundle entry resolves this filter's field
  label and option labels". `resolveDashboardFilterDefs` names the keys it copies onto a
  `DashboardFilterDef` and this one was not among them, so the authored value could not reach a
  renderer even in principle: a dashboard filter declaring `object` and no `label`, viewed on a
  translated console, painted the RAW FIELD NAME and left its option labels in the authored
  English. The definition now carries `object` through, and `DashboardFilterBar` resolves the
  field label through `useSafeFieldLabel().fieldLabel` and the option labels through the same
  object's `translateOptions` — the convention resolver every list and form already calls, which
  is the "one resolver path" the key's own spec text asks for. No second resolver was written.
  Precedence follows that resolver's signature: the translator's bundle wins, the authored label
  is the fallback. A filter that names no `object` never reaches it and renders exactly as
  before.
  
  **2. `ChartAxisSchema.title` bypassed a resolver two modules downstream.** The key is
  `I18nLabel`, so an inline locale map parses, builds and validates — and `axisPresentation`
  collapsed it with `labelText`, a first-string-in-KEY-ORDER pick. Measured both ways round on
  one map: English to a `zh-CN` viewer and Chinese to an `en` viewer, decided by nothing but
  which key the author typed first. `normalizeChartSchema` already resolves an axis title
  through `pickLocalized` against the viewer's language, so the map only had to survive the
  lowering. The fix forwarded it verbatim through `forwardedI18nLabel` — the neighbour in the
  same module that already carries a chart's own `title` / `subtitle` / `description` for
  exactly this reason — and that lowering was then removed in the same release (the note at the
  end).
  
  This moves one entry of the objectui#4020 first-string-wins ledger. That ledger's
  justification is "a locale-unaware pick a caller can OVERRIDE", which holds for a series
  `label` — the report renderer outranks it with objectui#4020's three-level display name — and
  never held for an axis title, which is spread onto the chart schema and drawn. `seriesPresentation` keeps the pick and
  is still pinned.
  
  What an author sees change: a filter that opted in with `object` now shows its translated
  field and option labels instead of the raw field name and English options. Nothing that omits
  `object` renders differently, and point 2 changes nothing an author sees (below).
  
  ⚠️ Point 2 reaches no surface in this release, which also carries objectui#11315 and
  objectui#11372. `@objectstack/spec` 17.5.0 refuses `chartConfig.xAxis` / `yAxis` / `series` on
  a dashboard widget, and the dashboard's dataset widget no longer reads them (objectui#11315), so
  a dashboard draws no authored axis title at all, in any language. That widget was the only
  caller of `axisPresentation` and `mergeAuthoredPresentation`, and objectui#11372 removes both
  from `@object-ui/core` in the same release, so the fixed lowering never ships. The react
  `ObjectChart` tier, which still authors its own axes, never went through that lowering: it hands
  `xAxis` / `yAxis` to `normalizeChartSchema`, which resolves a locale-map axis title against the
  viewer's language since objectui#8943 (released alongside this, under its own changeset).
  `ObjectChart.axisTitleLocale-10132.test.tsx` in `@object-ui/plugin-charts` pins that surface at
  two languages.
- e2bd3e4: fix(plugin-dashboard): a field's `format` is read as a date pattern only on a `date` / `datetime` field
  
  The dashboard table (`object-data-table`) and the record-detail drawer render a
  value through `renderFieldValue`, whose date branch fired on any `format` string
  containing one of the letters Y, M, D, H, m or s, whatever the field's type. A
  text field hinted `format: 'email'` — which the shared cell-renderer resolver
  promotes to a `mailto:` link — contains an `m`, so its address went to
  `formatDate` and was painted as an em dash: the value disappeared. A text field
  hinted `format: 'money'` holding a number rendered as a 1970 date, an
  `autonumber` pattern with date tokens such as `ORD-{YYYYMMDD}-{00}` and a `time`
  field's `HH:mm` rendered as an em dash, all with no error.
  
  The branch now runs only when the field's type is `date` or `datetime`. Those
  fields render exactly as before. A field of any other type no longer takes the
  date branch and falls through to the cell renderer its type and `format` hint
  select; the currency and percent branches ahead of it are unchanged. A column whose field
  type is unknown — no object-schema field and no `type` on the column — is no
  longer date-formatted from its `format` alone: declare `type: 'date'` on the
  column to keep the date face.
- d461b0d: A fixed-currency field shows its own currency in the dashboard table widget and
  in the record drawer it opens, not the tenant's (objectui#10463).
  
  `@objectstack/spec` refuses a field-level `currency`, so a fixed currency is
  declared as `currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'JPY' }`.
  `buildFieldMeta`, the helper both `ObjectDataTable` and `RecordDetailDrawer`
  build their field metadata with, read only the flat `currency` and
  `defaultCurrency` keys and never `currencyConfig`. In a USD tenant, a JPY-fixed
  amount of 1234 read `$1,234` in the table cell and in the drawer, while the
  grid and the metric tile read `¥1,234` for the same field.
  
  `buildFieldMeta` now resolves the field's currency through
  `resolveFieldCurrency` from `@object-ui/i18n`, the resolver the grid, the
  metric tile and the currency cell already share. A column's own `currency`
  still wins over the field's. The resolver is called without the tenant
  default, so a column `format` that starts with a currency symbol still wins
  over the tenant currency, as before.
  
  **Behaviour change.** In the dashboard table widget and the record drawer, a
  field whose `currencyConfig` is in `fixed` mode now shows
  `currencyConfig.defaultCurrency` where it used to show the tenant currency. A
  field in `dynamic` mode, or with a `currencyConfig` that names no
  `currencyMode`, still shows the tenant currency, because the resolver reads
  `currencyConfig.defaultCurrency` only in `fixed` mode (objectui#10422). A field
  that carries both a fixed `currencyConfig` and the legacy top-level
  `defaultCurrency` now shows the fixed code, which is the resolver's order.
- 668dd59: Fix: the editable dashboard grid (`dashboard-grid`, `DashboardGridLayout`) now
  treats widgets whose data is `{ provider: 'object', object }` the way the
  read-only `DashboardRenderer` already does (objectui#10528). Before this change
  the grid turned a table, list or pivot widget with that config into a static
  node with `data: []`. The tile showed an empty table or cross-tab and sent no
  query.
  
  **Table and list widgets now fetch their rows.** The grid builds the same node
  `DashboardRenderer` builds for the widget: an `object-data-table`, which loads
  the object's rows through the data source. The props match too:
  
  - the provider's `filter` (or the widget's `filter`) reaches the query;
  - the widget's `searchable` and `pagination` are honoured, and a `list` never
    gets them;
  - a row click opens the record in a drawer by default, as on the read-only
    dashboard. `options.drillDown` still overrides this. In edit mode, dragging
    still starts only from the drag handle.
  
  **Pivot widgets with that config now show the retired-widget placeholder.**
  It is the same placeholder `DashboardRenderer` already shows for them ("This
  widget uses a retired data format. Edit it to bind a dataset."). Under ADR-0021
  a pivot is bound to a dataset, and a dataset-bound pivot still renders as
  before.
  
  Widgets bound to inline rows are unchanged, including static-data pivots.
  
  ⚠️ **Dated note, 2026-10-02 — the `dashboard-grid` node key is retired — objectui#10859.**
  Later in this same release objectui#10859 batch 8 (phase 2b) unregistered the `dashboard-grid`
  node key. `DashboardGridLayout` is unchanged and stays exported, so this fix still holds wherever
  a host mounts it; it is no longer reachable as a schema `type`. The rest of this entry is kept as
  the reading of this change.
  
  ⚠️ **Dated note, 2026-10-03 — the grid's static pivot node states its keys — objectui#11466.** At this change, "Widgets bound to inline rows are unchanged, including static-data pivots" held, and the grid's static-data pivot node spread the widget's `options` whole. Now that node states the keys `PivotTableSchema` declares and `PivotTable` draws, read from `options`, and no other option key reaches it. `.changeset/11466-dashboard-metric-node.md` states what ships. The rest of this entry is kept as the reading of this change.
- 4a3d500: `object-metric` (`ObjectMetricWidget`) re-reads its value when the data-invalidation bus (`notifyDataChanged` from `@object-ui/react`) reports a change to the object it aggregates (objectui#10572). A write that bypasses the data source — a page action over raw HTTP, a flow, a server action — used to leave the tile stale until the whole page was remounted.
- 9fbbb17: BREAKING (`@object-ui/components`): `RefreshIndicator`'s `ariaLabel` prop is now required and has no default. It used to default to the English literal "Refreshing", so the progress bar on every view that passed no name was announced in English to screen-reader users in every locale (objectui#10580). A `RefreshIndicator` rendered without `ariaLabel` now fails to type-check.
  
  (The bump is `minor` by this repo's release model: objectui's major follows the `@objectstack` family major, and its own breaking changes ship as `minor` with the breaking semantics stated here.)
  
  Migration: pass the bar's accessible name from your own translation layer, for example `ariaLabel={t('grid.refreshing')}`. The component renders the string you pass as the bar's `aria-label` and does not translate it.
  
  `ObjectGrid`, `ListView`, `ObjectChart` and `ObjectDataTable` now name their refresh bar in the active locale. The grid and the list read the `grid.refreshing` and `list.refreshing` keys their pull-to-refresh text already uses. The chart reads `chart.refreshing` and the dashboard data table reads `dashboard.refreshing`, both with no English literal behind them, so a host that renders either one with no i18next instance at all gets the key itself as the bar's name.
  
  `@object-ui/i18n`: new keys `chart.refreshing` and `dashboard.refreshing` in every built-in locale pack.
- 9c78ebe: `object-data-table` sets `TableColumn.masked` on its columns, so a `password` / `secret` column no longer copies, exports, searches, sorts or sizes by its raw value (objectui#10657, which folded objectui#10658).
  
  The dashboard table widget draws a `password` / `secret` cell as `••••••`, but it never set
  the flag the table reads. So the table handed the raw value out anyway: Ctrl+C / Cmd+C on
  the masked cell, its tooltip, the CSV export, the search box (which runs in the browser
  here) and the header sort all read it, and the column's width grew with it.
  
  The widget now sets the flag on every column whose cell is drawn as a mask, from
  `isMaskedFieldType()` in `@object-ui/fields` over the column's authored `type` and the
  object's field type (a narrow-only union: a column authored as `text` over a `secret`
  field keeps the flag), for declared and derived columns alike.
  
  It fails closed. Bound and inline rows are drawn before the object definition arrives, and
  a failed read never delivers one. In that window the widget cannot tell a masked column
  from any other, so it sets the flag on every column: no cell copies, shows a tooltip or is
  exported, the search matches nothing, no header sorts, and widths come from the headers.
  Not covered: in the same window a field the object declares as `password` / `secret` is
  drawn as text, because the mask comes from that declaration.
  
  This is defence in depth. The real guard is still the server: ObjectStack's read mask
  replaces `secret` and `password` values with its mask before they reach the browser.
- 12809a5: `object-data-table` no longer draws an untyped column as text while the object definition is loading or after its read failed: it draws the mask instead (objectui#10657, the objectui#10706 class at this producer).
  
  A cell here draws from the column's authored `type`, or the object's. Bound and inline
  rows are drawn before the object definition arrives, and a failed read never delivers
  one, so in that window a column that authors no `type` drew its value as text, a
  `password` / `secret` field included. objectui#10657's first change already set
  `TableColumn.masked` on every column in that window, but the flag withholds; it does not
  draw.
  
  Now, in that window, a column with no `type` of its own is drawn as the mask
  (`MaskedCellRenderer` from `@object-ui/fields`), declared and derived columns alike, and
  stays so when the read failed: fail closed, never back to text. A column that authors its
  `type` draws from it, and a column with a `cell` of its own draws what that `cell`
  returns. Once the definition lands, each column draws from its declared type as before.
  
  The record drawer a row opens (record drill-down) drew the clicked record's fields from
  the same unknown types, so after a failed read it printed a `password` / `secret` field
  as text too. In that window it now draws every value as the mask.
  
  The pending objectui#10657 `object-data-table` changeset says a `password` / `secret`
  field is still drawn as text in that window; that no longer holds once this change ships
  with it.
  
  This is defence in depth. The real guard is still the server: ObjectStack's read mask
  replaces `secret` and `password` values with its mask before they reach the browser.
- 7afc81d: The dashboard's `object-data-table` reads its rows once per mount, already expanded, and a dashboard filter re-reads its options when `optionsFrom.filter` changes (objectui#10664).
  
  - `object-data-table` loaded the object definition in an effect of its own and listed it among the fetch effect's dependencies, so every object-bound mount issued two `find` calls, the first without `$expand`. It now reads the definition through `useSettledSchema` from `@object-ui/react` and its query waits until that read settles; a failed read, or an adapter with no `getObjectSchema`, still loads the rows, unexpanded. Its expansion also depends on `columns`, which did not re-run the read: adding a lookup column to a mounted table now re-reads with the new `$expand`, and relabelling a column does not.
  - The filter bar's option list sends `optionsFrom.filter` on both of its reads, the dataset query and the record fallback, but did not re-read when only that filter changed. It now does, and an equal filter in a new object does not re-read.
- 5ad3b88: `object-data-table` refuses `drillDown.filter`, `.maxRows`, `.report` and `target: 'navigate'`, and `object-pivot` refuses `drillDown.mode` (objectui#10685)
  
  **Breaking for authored metadata, graded `minor` by this repo's convention (AGENTS.md: a
  breaking change here is `minor`, never `major`):** `object-data-table` no longer accepts
  `drillDown.filter`, `drillDown.maxRows`, `drillDown.report` or `drillDown.target: 'navigate'`
  on either published face — the TypeScript `ObjectDataTableSchema.drillDown` and its zod
  mirror, the door `objectui validate` / `safeValidateSchema` run — so a stored JSON table
  config that parsed green before is refused by name now. Each refusal names the key and the
  blocks that do read it. None of the four was ever read by this block. Migration: delete the
  key; for the drill target write `'drawer'` or `'dialog'`. `enabled`, `mode`, `title` and
  `columns` are accepted exactly as before.
  
  Its row drills to the one record it already is, so a drilled list's filter, row cap and
  report had nothing to act on, and `'navigate'` was drawn as a drawer. Before this change the
  table's zod mirror took the shared `DrillDownConfigSchema` and accepted all four.
  
  `object-pivot` is refused at the TypeScript door only. A stored JSON pivot config carrying
  `mode` is still accepted and ignored at render, as it was before: neither `object-pivot` nor
  `PivotTableSchema` has a zod mirror, so no validator in this repository reads the members of
  a pivot's `drillDown`. `mode` never had a read site on a pivot. Every pivot click point is an
  aggregated bucket (a cell, a row or column header, or a total), so the block always drills
  through, and `mode`, which chooses drill-to-record for a clicked row, had nothing to choose.
  
  - `@object-ui/types` adds two per-block shapes beside `ObjectMetricDrillDownConfig`, both
    published on the root entry `@object-ui/types` and on the `@object-ui/types/data-display`
    subpath. Each tombstone's docblock names the blocks that do read the key.
    - `ObjectDataTableDrillDownConfig`: `DrillDownConfig` with `filter?: never`,
      `maxRows?: never` and `report?: never`, and `target?: 'drawer' | 'dialog'`.
      `ObjectDataTableSchema.drillDown` is typed with it, and the `drillDown` member of its zod
      mirror (`@object-ui/types/zod`) refuses the same members by name.
    - `ObjectPivotDrillDownConfig`: `DrillDownConfig` with `mode?: never`.
  - The shared `DrillDownConfig` keeps every member for the blocks that read them. Its `mode`
    docblock now names only `object-data-table` instead of charts, pivot tables and metric
    cards, none of which read it.
  - `@object-ui/plugin-dashboard` types `ObjectPivotTable`'s `schema.drillDown` with
    `ObjectPivotDrillDownConfig`, and the component reads its drill config through that type
    instead of through `any`. `ObjectDataTable`'s prop is `ObjectDataTableSchema`, so it takes
    the table's shape with it.
  
  TSX code now fails to compile in two places. The first is a refused member inside
  `ObjectDataTableSchema.drillDown`, or inside `ObjectPivotTable`'s `schema.drillDown`. The
  second is a value typed as the shared `DrillDownConfig` handed to either. Delete the key.
  Runtime rendering is unchanged.
  
  ⚠️ **Dated note, 2026-09-28 — the plain `pivot` node has a mirror now — objectui#10859.**
  Later in this same release `PivotTableSchema` (the `pivot` node, not `object-pivot`) gains a
  zod mirror whose `drillDown` is the shared `DrillDownConfigSchema`, so a validator does read
  the members of a `pivot` node's `drillDown`, and accepts `mode` there, as `DrillDownConfig`
  declares it. `object-pivot` still has no mirror, so what the paragraph above says of a stored
  `object-pivot` config stands. The rest of this entry is kept as the reading of this change.
  
  ⚠️ **Dated note, 2026-09-29 — the `pivot` node refuses `drillDown` whole now — objectui#10932.**
  Later in this same release `drillDown` was retired on the `pivot` node on both faces:
  `PivotTableSchema.drillDown` is a `?: never` tombstone, and the `pivot` arm of the zod mirror
  declares it as a `retirementTombstone()`, which refuses the key by name whatever it holds
  (`invalid_type` at `drillDown`). So "a validator does read the members of a `pivot` node's
  `drillDown`, and accepts `mode` there" in the 2026-09-28 note above no longer holds: the
  validator refuses the whole key before reading any member, so it accepts no `mode` on a `pivot`
  node. Nothing ever drilled a `pivot` node; a pivot drill is authored on `object-pivot`, whose
  `drillDown` type, `ObjectPivotDrillDownConfig`, refuses `mode` at the TypeScript door, as this
  entry says. `object-pivot` still has no zod mirror, so what this entry says of a stored
  `object-pivot` config stands. `.changeset/10932-pivot-drilldown-retired.md` (PR objectui#10972)
  states what ships; the text above is kept as the reading of this change.
  
  ⚠️ **Dated note, 2026-10-02 — `object-pivot` has a zod arm now — objectui#11440.**
  Later in this same release `object-pivot` gained an arm in `@object-ui/types/zod`,
  `ObjectPivotBlockSchema`, whose `properties.drillDown` is this entry's per-block shape: the shared
  drill config with `mode` refused by name (`invalid_type` at `properties.drillDown.mode`). So "A
  stored JSON pivot config carrying `mode` is still accepted" and "neither `object-pivot` nor
  `PivotTableSchema` has a zod mirror, so no validator in this repository reads the members of a
  pivot's `drillDown`" above, and "`object-pivot` still has no zod mirror" in the 2026-09-29 note, no
  longer hold: `safeValidateSchema` and the strict face refuse that `mode`.
  `.changeset/11440-arm-passing-types.md` states what ships. The rest of this entry is kept as the
  reading of this change.
- 8c3d7fc: fix(plugin-dashboard): `object-pivot` and `object-data-table` re-read on the data-invalidation bus
  
  The fetch effects of `ObjectPivotTable` and `ObjectDataTable` now name the
  `useDataInvalidation` nonce for `schema.objectName`, so a write declared on the
  bus (`notifyDataChanged`, as a page action over raw HTTP does) re-reads the rows
  in place. Before, both refreshed after such a write only when their host
  remounted them, and `PageView` is about to stop doing that (objectui#10519).
  
  The pivot's element-bound spelling (`dataSource: { object }`) resolves onto the
  same key. The table is also what a `dashboard` block draws for a table widget
  over `{ provider: 'object' }` and what a drill-down drawer lists the underlying
  records with, so those re-read too. A drill that opens a report
  (`drillDown.report`) and the single-record drawer a table row opens do not
  re-read. Bound rows and authored `data` rows do not subscribe.
  
  ⚠️ **Dated note, 2026-09-27 — the report a drill opens does re-read — objectui#10853.**
  The sentence above that a drill opening a report (`drillDown.report`) does not
  re-read stopped holding with objectui#10814 (PR objectui#10836), pending in the
  same release: the drawer's `drillDown.report` arm renders `spec-report` through
  `SchemaRenderer`, and the dataset report renderer's own reader re-reads it on the
  bus. `drillDownReport.invalidationRefetch-10814.test.tsx` in `apps/console` pins
  that through the real drawer. The single-record drawer a table row opens still
  does not re-read. The rest of this entry is kept as the reading of this change.
  
  ⚠️ **Dated note, 2026-10-02 — the drawer renders a `report` node — objectui#11440.**
  Later in this same release the drawer's `drillDown.report` arm renders `{ type: 'report', report }`
  through `SchemaRenderer`, not `spec-report`, which `@object-ui/plugin-report` retired. So "renders
  `spec-report` through `SchemaRenderer`" in the 2026-09-27 note no longer holds; the report it opens
  still re-reads on the bus, as that note says. `.changeset/11440-drill-drawer-report-node.md` states
  what ships. The rest of this entry is kept as the reading of this change.
- 256b4c9: A filter refused as malformed (`INVALID_FILTER`) no longer throws out of render or out of a click
  handler at the sites that merge filters there. That holds whether this layer's filter converter
  refused it or, at the drill seam, the spec's own `parseFilterAST`. Each site now surfaces the
  refusal the way its siblings already do (objectui#10789). The filter stays **refused**: nothing
  that was refused is accepted, and no site falls back to "no filter".
  
  - **`ElementDataSourceGate` / `useElementDataSource`** (`@object-ui/react`): the gate's merge of
    the component's `filter` with the composed binding, and the merge of a saved view's filter
    with the binding's own, lowered through the throwing converter inside render. A refused
    filter from either now makes the binding `missing` with a new optional `filterRefusal` on the
    result (`error` carries its message). The gate then draws, in place of the block, the
    malformed-filter notice the wrapped blocks draw: `view.malformedFilter`, naming the refused
    operator or field. `element:record_picker`, which reads the same hook, shows its
    configuration-error panel with the refusal.
  - **`PeoplePicker` / `RecordPickerDialog`** (`@object-ui/fields`): the recents merge and the
    dialog's `mergedFilter` lower through `toFilterNodeSafely`; a refusal is shown in the picker's
    existing error state and no query runs without the filter.
  - **Drill-downs** (`ObjectChart`, `ObjectPivotTable`, `DatasetWidget`, `DatasetReportRenderer`):
    a widget or report filter refused at the drill seam made the drill click throw. The converter
    refuses some (a spec `$not`, say). The spec's `parseFilterAST` refuses others, such as a scalar
    on a list operator in either dialect: `[['stage', 'in', 'won']]` or `{ stage: { $in: 'won' } }`.
    The drill is now not opened or emitted (never with the scope dropped), and the refusal is logged
    with `console.warn`, naming the operator. `composeDrillFilter` (`@object-ui/core`) now throws
    one refusal type: the spec's `INVALID_FILTER` error is re-raised as a `FilterOperatorError` with
    its message and the same `INVALID_FILTER` / 400 envelope, and any other error passes through
    unchanged.
  - **`ListView` export** (`@object-ui/plugin-list`): the server export builds its filter inside
    its `try`, so a refusal is named in the export menu instead of escaping the click.
  - **`convertFiltersToAST`** (`@object-ui/core`): an `$or` member that is the TRUE identity no
    longer stops the members after it from being read. `{ $or: [{}, { a: {} }] }` is now refused
    like `{ $or: [{ a: {} }, {}] }` already was, instead of answering TRUE (every row); a TRUE
    disjunct beside members that lower still absorbs its `$or`.
- c5ec15c: fix: every `Calendar` picker opens on its selected date's month, not today's (objectui#10799)
  
  react-day-picker opens on `month`, else `defaultMonth`, else today, and
  `selected` does not move it. Five `Calendar` mounts passed `selected` only, so
  a value outside the current month opened the picker on today's month: with
  the calendar on 4 March 2020 and today in September 2026, the header of
  `CalendarView` read `March 2020` while the popover under it opened on
  `September 2026`, with no selected day in view.
  
  Each mount now passes its first selected day as `defaultMonth`:
  
  - `CalendarView`'s header date popover (`@object-ui/plugin-calendar`) opens on
    the date the header names, and follows Previous / Next between opens;
  - `ui:calendar` opens on its day in `single` mode, on the first valid listed
    day in `multiple` mode (an entry that is not a date is skipped) and on `from`
    in `range` mode. It reads that month once, when it mounts: a value that
    changes afterwards does not move the month it shows;
  - the form date picker (`date-picker`) and `DatePicker` open on their value;
  - the dashboard date filter's custom-range calendar
    (`@object-ui/plugin-dashboard`) opens on the range's `from`.
  
  With no value, each still opens on today. react-day-picker throws on an
  invalid `defaultMonth`, so a day that names no instant is not passed as one: an
  unparseable `ui:calendar` day, a range `from` that does not parse, and an
  invalid `Date` a host hands `CalendarView` each open on today, as before. The
  two date pickers are unchanged in this respect: an invalid value already fails
  in their trigger's label, before any calendar mounts. The `Calendar` primitive
  itself is unchanged.
- d425b8c: fix(plugin-dashboard): a `dashboard` block on a page loads its dataset widgets, and they re-read on the data-invalidation bus
  
  `DashboardRenderer` read its adapter from its `dataSource` prop only. A page
  renders its blocks through `SchemaRenderer`, which passes no adapter prop, so a
  `dashboard` block held on a page sent no `queryDataset` call and every
  dataset-bound widget showed "This data source does not support dataset
  queries." although the page had a capable adapter. The renderer now resolves
  its adapter the way `object-grid`, `object-form` and `detail-view` do
  (`useResolvedDataSource`): the prop first, the `SchemaRendererProvider` context
  second. The widgets, the filter bar's `optionsFrom` read and the drill drawers
  all get that one adapter. A host with no capable adapter anywhere still sees
  the alert.
  
  `DatasetWidget`'s query now also names the `useDataInvalidation` nonce for the
  dataset's base object (the `object` its answer names), so a write declared on
  the bus (`notifyDataChanged`) re-reads the tile in place. This holds on both
  dashboard surfaces. The current rows stay on screen under a refresh indicator
  during the re-read, not the loading skeleton. A widget whose adapter cannot run
  dataset queries subscribes to nothing.
- fab627f: The dashboard date filter's "Custom…" item now opens the range calendar,
  including over a stored custom range, and the calendar stays open
  (objectui#10843).
  
  Two defects, both measured in Chromium. With a custom range stored, the
  select's value already is the "Custom…" item, and Radix Select reports a pick
  only when it changes the value, so picking it again did nothing: a stored range
  could not be reopened for editing. From a preset, picking "Custom…" from the
  list did open the calendar, but the select then returned focus to its trigger,
  and focus leaving the calendar's popover dismissed it as soon as the select
  finished closing.
  
  Picked from the list (pointer, touch, Enter or Space), "Custom…" now opens the
  calendar whether the value changes or not, and only after the list has closed,
  so the calendar keeps focus. Typing its first letter on the focused, closed
  select still opens the calendar when that changes the value (from a preset or
  "All time"), as it did before this change. A stored range reopens on the month
  of its first day. Closing the calendar with Escape returns focus to the date
  select. Closing the select without picking "Custom…" (Escape, a click outside)
  still opens nothing, and picking a preset commits it as before.
- a60539b: fix(plugin-dashboard,components,plugin-report): three more read sites show the day a stored date-only value names, in every zone (objectui#10844)
  
  Each read below parsed a date-only `YYYY-MM-DD` string with the engine's own `Date`
  parse, which reads it as UTC midnight. West of UTC that is the evening before, so
  each face showed the previous day. Each now reads the value through `toDisplayDate`
  (`@object-ui/core`), which rebuilds a date-only string at local midnight of the day it
  names. For a real day, a viewer in UTC or east of it sees no change.
  
  - **Dashboard date filter, custom range.** The range calendar highlighted the day
    before each stored bound and could open on the previous month: clicking 15 Sep stored
    `2026-09-15` and then highlighted the 14th. It now highlights and opens on the stored
    days. A bound naming a day its month does not have (`2026-02-30`) no longer rolls
    into March: it selects no day, and a `from` like that opens the calendar on today, as
    an unparseable `from` already did.
  - **`date-picker` renderer, an ISO string `value`.** An authored or bound
    `value: '2024-01-15'` was labelled "January 14th, 2024" and selected the 14th. It now
    labels and selects the 15th. Only a date-only string naming a real day is read this
    way: a `Date`, a date-time string and any other string reach date-fns exactly as
    before. So an unparseable string still makes the trigger's `format` throw, as it did
    before, and a date-only string naming a nonexistent day is still rolled forward
    rather than refused, because refusing it would make `format` throw where it rendered
    before.
  - **Report cell date face (`formatValue`).** The `yyyy-MM-dd` face `ReportViewer` gives
    an untyped ISO-looking value and an aggregated column read `2026-09-14` for a stored
    `2026-09-15`. It now reads `2026-09-15`. A value naming a nonexistent day now renders
    as the raw stored string, this face's existing answer for an unparseable value,
    instead of a rolled-forward day.
  
  A date-time value (one with a time part) still renders in the viewer's zone at every
  site.
- 9f0c84a: fix(plugin-dashboard): a dashboard filter's `optionsFrom` options re-read on the data-invalidation bus
  
  A `select` or `lookup` entry in a dashboard's `globalFilters` that reads its
  options through `optionsFrom` now re-reads them when the bus reports a change to
  `optionsFrom.object` (`notifyDataChanged`, as a page action over raw HTTP
  does), or an unscoped `'*'`, on either read: the server-side dataset GROUP BY
  and the client-side `find` fallback. A change to another object does not
  re-read. The options on screen stay until the re-read answers, and the value the
  user selected is kept: it is the dashboard variable's, and the read never writes
  it. Before, the options refreshed after such a write only when the host
  remounted the dashboard, and `PageView` is about to stop doing that
  (objectui#10519).
  
  A filter with authored `options` and no `optionsFrom` reads nothing and does not
  subscribe.
  
  **Clause-②: no** — no exported symbol, prop or authored key is added, removed,
  renamed or retyped, and no accept set moves. What changes is when an existing
  read runs.
- ac15833: fix(data-objectstack, plugin-dashboard): a dataset tile the viewer may not read shows a localized "no access" state (objectui#10899)
  
  When the analytics read admission refused a dashboard dataset query — `403`
  with ADR-0112 `PERMISSION_DENIED` — `queryDataset` had no branch for that code,
  so it threw the generic `Dataset query failed: 403 Forbidden — [Analytics]
  Access denied: …` string, and `DatasetWidget` printed it verbatim in a red
  alert. The list view over the same object already says 「无权访问」.
  
  - `queryDataset` now throws a typed `AnalyticsForbiddenError` for that code,
    carrying `httpStatus: 403` and `code: 'PERMISSION_DENIED'` (plus the server's
    code and message for diagnostics). A code-less 403 — no ObjectStack route
    wrote it — keeps the generic error.
  - `DatasetWidget` classifies a failed query with the shared `classifyLoadError`
    and, for `forbidden`, renders a localized no-access state
    (`dashboard.widgetForbiddenTitle` / `dashboard.widgetForbiddenMessage`, new in
    all ten packs) instead of the exception text. Every other failure keeps the
    detailed alert.
- 6466a09: fix(plugin-dashboard): the auto-refresh interval reads its handler through a ref, not a memoised identity
  
  `useDashboardAutoRefresh`, the one timer behind `DashboardGridLayout` and
  `DashboardRenderer`, armed its interval in an effect keyed on
  `[seconds, onRefresh, handleRefresh]`, and `handleRefresh` is a `useCallback`
  result. AGENTS.md #10 bans exactly that: React may throw a memo away and hand
  back a new function while nothing it depends on changed, and every such
  identity change cleared the interval and set it again, restarting its phase. A
  host that passed a new `onRefresh` identity at the same period restarted it the
  same way.
  
  The interval is now keyed on the two values it reads, the period and whether a
  handler is wired. The handler is read through a ref when a run happens, so the
  run still calls the CURRENT `onRefresh`, and a new handler identity, from the
  host or from a discarded memo, leaves the phase where it was. The manual
  "Refresh All" button reads the same ref.
  
  The existing timer pin keeps every case green, the equal-period phase case and
  the handler-swap case among them, and adds one case per surface that forces a
  memo discard mid-period and then swaps the host handler mid-period, asserting
  both times that the run still lands on the original schedule.
- f61dab1: `reference` is now the only spelling ObjectUI writes or reads for a relational field's target object (objectui#11070, round 4, under the objectui#6837 ruling: 「objectui不是前端的项目吗？后端的元数据只要对，前端按协议执行就行了呀」).
  
  - **Types.** `LookupFieldMetadata`, `MasterDetailFieldMetadata` and `DetailViewField` (with its zod mirror `DetailViewFieldSchema`) declare `reference` and no longer declare `reference_to`. On the two field metadata types the member is typed by reference to `@objectstack/spec`'s `FieldSchema.reference`. `@object-ui/plugin-form`'s `FieldDefaultsSchemaLike` drops its `reference_to` member the same way.
  - **Readers.** `LookupField`, `UserField`, `LookupCellRenderer`, `UserCellRenderer`, the inline editor's reference fallback, the form's `current_user` seeding and the inline-subform parent lookup read `reference` alone.
  - **Emitters.** Every in-repo producer that builds a field definition or a widget `field` prop writes `reference`: the action-param dialog (`paramToField`), the bulk-action dialog, the record detail page, drawer, footer, related list and synthesised page, the gallery card, the form's section-field override and the flow designer's reference picker. The grid's and the dashboard's relational copy sets carry `reference` and no longer copy `reference_to`.
  - **Ingestion.** `normalizeFieldReferenceKeys` (behind `ObjectStackAdapter.getObjectSchema` and `MetadataProvider`) still folds a legacy `reference_to` / `referenceTo` onto `reference` when `reference` is absent, and still warns in dev. It no longer stamps `reference_to` onto every relational definition, and it still never drops or overwrites a key.
  
  `@objectstack/spec`'s `FieldSchema` refuses `reference_to` by name, and objectstack#13847 rewrites stored ones on the serve path and in `os migrate meta`, so a definition served by an ObjectStack backend is unaffected.
  
  ## ⚠️ BREAKING for a host that hands `reference_to` to the widgets directly
  
  The type change is a compile error for TypeScript that writes `reference_to` on `LookupFieldMetadata`, `MasterDetailFieldMetadata` or `DetailViewField`: rename it to `reference`.
  
  At runtime the break reaches exactly one kind of host: one that serves object definitions spelling the target only as `reference_to` through a `DataSource` other than `ObjectStackAdapter`, or that passes such a definition straight into `LookupField`, `UserField` or a cell renderer. Those definitions never pass the ingestion fold. Measured with an object-bound lookup field on `ObjectForm` and a lookup column on `ObjectGrid`, both fed by a hand-written `DataSource` whose `getObjectSchema` returns `{ type: 'lookup', reference_to: 'account' }`:
  
  - before this change, opening the picker queried `account` and the cell resolved the record's name;
  - after it, the picker has no object to query (no `find` call is made) and the cell shows the raw id beside the unresolved-reference marker.
  
  The same definition served through `ObjectStackAdapter.getObjectSchema` still works, before and after: the fold adds `reference`, the picker queries `account`, the cell resolves the name, and the dev warning names the field. **Fix:** spell the target `reference` in the definition your `DataSource` serves.
  
  ⚠️ **Dated note, 2026-09-30 — the break reaches more than the paragraph above states — objectui#11070.** Two corrections from the contract review of this change, appended rather than edited in; neither changes what ships.
  
  - "The break reaches exactly one kind of host" above is too narrow. Host code that read `reference_to` off a definition after ingestion — from `ObjectStackAdapter.getObjectSchema()` or `useMetadata().objects` — also loses that key, because the ingestion pass no longer stamps it (the **Ingestion** bullet above states the fact, and `reference_to` was never a declared member of those definitions). **Fix:** read `reference`.
  - The measured break above is a `lookup` field's. A `user` field handed a `reference_to`-only definition directly does not end at "no query": `UserField` falls back to `sys_user`, so its picker queries `sys_user` rather than the object `reference_to` named. **Fix:** spell the target `reference` there too.
  
  The text above is kept as the reading of this change.
- dd5ff19: The text-family field types and every length reader use `@objectstack/spec`'s own `minLength` / `maxLength`, and the snake_case `min_length` / `max_length` are retired at once, with no alias (objectui#11070, the text-family round). Two switches nothing read, `auto_compute` and `auto_update`, are retired too.
  
  - **Types.** `TextFieldMetadata` and `TextareaFieldMetadata` declare `minLength` and `maxLength`; `MarkdownFieldMetadata`, `HtmlFieldMetadata`, `RichtextFieldMetadata`, `EmailFieldMetadata` and `UrlFieldMetadata` declare `maxLength`. Each is `FieldSchema`'s member by reference, and each replaces the snake_case member the type declared before. `FormulaFieldMetadata.auto_compute` and `SummaryFieldMetadata.auto_update` are removed: nothing in ObjectUI read either.
  - **Readers.** The form renderer's built-in `input`, `textarea` and fallback branches, the form's validation rules (`buildValidationRules`), `TextAreaField`, `RichTextField`, `EmbeddableForm`'s default long-text cap and `ObjectForm`'s length forwarding read `maxLength` / `minLength` alone. The built-in branches no longer strip a `max_length` key off the element: nothing reads it, so it is treated like any other undeclared key.
  - **Dashboard.** `ObjectDataTable` and `RecordDetailDrawer` no longer copy a lookup's `display_field` onto their internal cell meta. The lookup cell has read the display pointer as `displayField` since objectui#7155, so nothing changes on screen.
  
  `FieldSchema` refuses `min_length`, `max_length`, `auto_compute` and `auto_update` by name, so no spec-compliant producer writes them. A definition served through `ObjectStackAdapter.getObjectSchema` or `MetadataProvider` is unaffected even if it was stored with a snake_case length: the ingestion pass folds `max_length` / `min_length` onto `maxLength` / `minLength` before any reader sees it. Measured with an object-bound `textarea` field declaring `max_length: 111` on `ObjectForm`, served through `ObjectStackAdapter`: the editor has `maxlength="111"` and a `0/111` counter before and after this change.
  
  ## ⚠️ BREAKING, priced as minor under the fixed group's version policy
  
  The type change is a compile error for TypeScript that writes `min_length`, `max_length`, `auto_compute` or `auto_update` on one of these types (an excess-property error naming the key). Rename the first two to `minLength` / `maxLength`, and delete the other two.
  
  At runtime, a length spelled only `max_length` or `min_length` now applies nowhere the ingestion fold does not run first. Measured before and after this change:
  
  - **A hand-authored `form` document handed straight to the renderer.** A built-in `input` field with `max_length: 5` and a `textarea` field with `max_length: 7` rendered `maxlength="5"` and `maxlength="7"`. They now render no `maxlength`, and the element carries `max_length` as an inert attribute, as it would any key the renderer does not read. The same fields spelled `maxLength` render identically before and after.
  - **An object definition served to `ObjectForm` by a `DataSource` other than `ObjectStackAdapter`.** A `textarea` field with `max_length: 111` had `maxlength="111"` and a `0/111` counter; it now has neither. The same field spelled `maxLength` is unchanged.
  - **Submit-time validation.** `buildValidationRules` on a field carrying only `max_length: 9` / `min_length: 2` produced `maxLength` and `minLength` rules; it now produces no rules.
  - **`EmbeddableForm`.** A custom `textarea` field carrying `max_length: 40` used to opt out of the default cap and got no `maxLength`; it now gets the 5000-character long-text default.
  
  **Fix:** spell the bounds `maxLength` / `minLength`.
- cff8641: The dashboard's refresh button now speaks the session language (objectui#11097). `DashboardRenderer` and `DashboardGridLayout` hard-coded "Refresh All", "Refreshing…" and the accessible name "Refresh dashboard", so a zh-CN session read English on the button that every console dashboard shows since the console began wiring `onRefresh`. Both components now read the pack keys `dashboard.refreshAll`, `dashboard.refreshDashboard` and the existing `dashboard.refreshing`. The English wording is unchanged.
  
  `@object-ui/i18n`: new keys `dashboard.refreshAll` and `dashboard.refreshDashboard` in every built-in locale pack.
- b149617: fix(plugin-dashboard): the `object-metric` tile shows a percent or number aggregate at the field's declared width
  
  A metric tile over a `percent` or `number` field picked its pattern from the
  field's type alone, so it never showed the decimals the field declares. A
  `number` field declaring `scale: 2` whose average is 3.75 read `4`, and a
  `percent` field declaring `scale: 2` read `12%` beside list cells reading
  `12.34%`.
  
  The tile now reads the field's width through `resolveFieldScale` from
  `@objectstack/spec/data`, the same answer the list cell, the record header chip,
  the grid footer and the percent edit widget use:
  
  - a declared `scale` shows as declared: `3.75`, `12.34%`, and `scale: 3` pads to
    `1.500`;
  - a `percent` that declares nothing keeps whole percents, the protocol's width;
  - a `min` or `max` over a `number` that declares nothing shows the value at its
    own decimals (`0.99`, not `1`), since that value is one of the records' own
    values.
  
  A `sum` or `avg` over a `number` that declares no `scale` keeps its
  whole-number display: the tile does not see the values the server aggregated,
  so their widths are not known to it. An authored `format` on the widget still
  wins, and a `count` is still a plain number of rows.
  
  `@object-ui/plugin-dashboard` now depends on `@objectstack/spec` at runtime,
  from `^17.5.0`, the first release exporting `resolveFieldScale`.
- b4333ab: fix(plugin-dashboard): a dimensionless table renders a row of every measure, and a dimensionless chart one mark per measure
  
  `DatasetWidget` treated every widget that declares no `dimensions` as a
  one-number tile. So `{ type: 'table', dataset: 'sales', values: ['revenue', 'cost', 'margin'] }`
  rendered `revenue` alone, and `cost` and `margin` were queried and never
  shown. Every door accepts that widget, and the spec's metric-family arity
  refusal sends authors to it: "`type: 'table'` renders a row of measures, and
  the chart families (`bar` / `line` / `area` / `combo`) render one mark per
  measure".
  
  Only a metric-family type is now a tile by type. With no dimension and two or
  more measures:
  
  - a `table` / `pivot` renders one row carrying every measure, with no totals
    footer (that one row is the grand total);
  - a `bar` / `line` / `area` / `combo` chart plots one mark per measure, with the
    measures' labels on the category axis, under one series labelled with the
    existing `dashboard.total` string. A comparison the widget asks for is drawn
    beside each measure.
  
  Unchanged: a widget with one measure and no dimension is still a tile on every
  type, since nothing is dropped. A dimensionless widget of a type the spec's
  text does not name (`pie`, `donut`, `funnel`, `scatter`, `column`,
  `horizontal-bar`, `radar`, `treemap`, `sankey`) also keeps its tile. The query
  still selects exactly the declared measures.
- 6e9c8d2: fix: the widget width / height editors write a whole four-number `layout` (objectui#11388)
  
  The three dashboard widget width / height editors (Studio's widget inspector in
  `@object-ui/app-shell`, `DashboardWithConfig` in `@object-ui/plugin-dashboard` and
  `DashboardEditor` in `@object-ui/plugin-designer`) each spread the one edited
  dimension onto the widget's possibly-absent `layout` and cast the result past the
  declared four-number type. On a widget with no `layout`, which is how Studio adds
  one, they stored `{ w }` or `{ h }`, and `@objectstack/spec`'s widget `layout`
  refuses that box at `x`, `y` and the other dimension.
  
  `@object-ui/types` gains two exports on its main entry:
  
  - `defaultWidgetPlacement(index)`: the box the dashboard grid auto-places the
    widget at that position of `widgets[]` in when it has no `layout`, the fallback
    the spec's widget `layout` states (`x: (i % 4) * 3`, `y: Math.floor(i / 4) * 4`,
    `w: 3`, `h: 4`).
  - `completeWidgetLayout(layout, patch, placement)`: the whole box after an edit,
    each coordinate taken from the edit, else from the stored `layout`, else from
    the placement.
  
  All three editors now write through `completeWidgetLayout`, seeding from
  `defaultWidgetPlacement` for the widget's index, and the casts are gone, so the
  compiler judges each write. A widget that has a `layout` keeps its `x` and `y`.
  The width and height inputs (and `DashboardWithConfig`'s sliders) show the same
  completed box, so a widget with no `layout` now shows the auto-placed 3 × 4 where
  it showed 1 × 1, and the dimension an edit leaves alone is the one on screen.
  `DashboardGridLayout` places a widget with no `layout` through
  `defaultWidgetPlacement`, with no change to where it lands.
  
  `DashboardWithConfig`'s `onWidgetSave` payload keeps its flattened `layoutW` /
  `layoutH` shape. For a widget with no `layout` that the author did not resize,
  the two values it carries are now the auto-placed 3 and 4, not 1 and 1.
- 175df47: fix(plugin-dashboard): a dimensioned `pie` / `donut` / `funnel` / `treemap` / `sankey` widget with several measures now says which measures it drops (objectui#11417)
  
  A dataset-bound chart widget hands every measure it declares to the shared chart
  renderer as a series. On the `pie` / `donut`, `funnel`, `treemap` and `sankey` families
  the renderer draws the first series and no other, so a widget such as
  `{ type: 'pie', dataset, dimensions: ['stage'], values: ['revenue', 'cost'] }` drew
  revenue per stage and nothing of cost. The query computed both measures, every door
  accepted the document, and nothing said that cost was dropped.
  
  `DatasetWidget`'s dropped-measure warning (objectui#8894) now covers that shape. It names
  the widget, the measure it renders and the measures it queried and never displayed, and
  says that the chart family draws a single series, the first declared measure. It points
  to no ADR-0087 entry for this shape: the metric-family entry the tile warning points to
  answers for a one-number tile, and a chart with a dimension is not one. A `pyramid`
  widget, which renders as a funnel, is covered too.
  
  **Nothing is drawn differently.** The chart still receives every measure and draws what
  it drew before. A single measure on these charts stays silent, and so does every chart
  that draws each measure (`bar`, `line`, `area`, `combo`, `radar`, and so on). A `scatter`
  with several measures is unchanged: the chart already shows a notice naming the series
  it cannot plot.
  
  The spec is to refuse two or more measures on these five types with a dimension
  (objectstack#21293); until objectui's pin carries that refusal, every door accepts the
  shape and this warning is the signal.
- 9d9ed54: The drill-down drawer renders a `drillDown.report` as a `report` node, `{ type: 'report', report }` (objectui#11440).
  
  It used to render a `spec-report` node, the alias `@object-ui/plugin-report` retires in this same release. The drilled report still carries the widget's resolved filter in its `filter` member, joined to the report's own `filter` with `$and` when it has one; a dataset-bound report does not apply that member (objectui#5137), which this release does not change (objectui#11506). What the drawer draws is unchanged, provided `@object-ui/plugin-report` is at this release too: an older `ReportRenderer` unwraps the `report` member only on `spec-report`. Nothing authored changes. The README's `object-pivot` row no longer calls the block an internal wrapper: it is a public block whose props go in `properties`.
  
  ⚠️ **Dated note, 2026-10-02 — the drilled report is scoped by `runtimeFilter` — objectui#11506.**
  Later in this same release the drawer writes the widget's resolved filter into
  a dataset-bound report as `runtimeFilter`, joined to the report's own
  `runtimeFilter` with `$and` when it has one, and the dataset renderer applies
  it: a drill from a filtered widget into a dataset report queries the slice that
  was clicked. The sentence above that says the drilled report carries the filter
  in its `filter` member, which a dataset-bound report does not apply and which
  "this release does not change", no longer describes the drawer. The same change
  retires the pre-9.0 `objectName` drill report, and the drawer now recognises a
  report by its `dataset`. The rest of this entry is kept as the reading of this change.
- 6007dd4: fix(fields): a read-only percent or currency field shows its value the way its table cell does, and a whole currency amount keeps its minor units (objectui#11444)
  
  A read-only `PercentField` printed the percentage with a literal `%` and no display
  locale. A field declaring `scale: 2` and holding `0.25` read `25.00%` in a German
  read-only form while its table cell read `25,00 %`, and a four-digit percentage lost
  its grouping (`1234.5%` against the cell's `1,234.5%`). The read-only face now renders
  through the same call the cell's `formatPercent` uses, so the locale's percent
  convention, its grouping and the declared width match. The width is still the one
  `resolveFieldScale` answers, and the face still reads a value as a fraction unless the
  field declares `max > 1`.
  
  A read-only `CurrencyField` and `CurrencyCellRenderer` disagreed on a whole amount: the
  form read `$3,456.00` while the cell read `$3,456`. Triage ruled that the declared
  width, a currency's ISO 4217 minor-unit count, is the protocol's convention, and retired
  the whole-amount trimming `formatCurrency` applied since objectui#4033 (objectui#11444,
  comment 5946462862). The read-only face now calls `formatCurrency` itself.
  
  **Visible change in table cells.** `formatCurrency` no longer drops the fraction of a
  whole amount. Every face that formats through it moves with it: the currency table
  cell, the record detail panel, the grid column-summary footer, the dashboard metric
  tile and table widget, and the gantt tooltip. A whole USD amount reads `$3,456.00`
  instead of `$3,456`, a whole KWD amount `KWD 3,456.000` instead of `KWD 3,456`, and an
  amount with no currency resolved `3,456.00` instead of `3,456`. A currency with no
  minor unit is unchanged: a whole JPY amount still reads `¥3,456`. Fractional amounts
  render exactly as before. The dashboard metric tile restated the cell's no-currency
  width for a field with no currency resolved (no decimals for a whole amount); it now
  restates two decimals, so a whole amount reads `3,456.00` on the tile as in the cell.
  
  `formatCurrency` keeps its name, its signature and its `@object-ui/fields` export.
  Nothing changes in the editable inputs.
- 8bfc001: fix(plugin-dashboard): an `object-metric` with a structured `groupBy` and a rule-list `filter` draws its number
  
  An authored node such as
  
  ```ts
  {
    type: 'object-metric',
    properties: {
      objectName: 'opportunity',
      aggregate: { field: 'amount', function: 'sum', groupBy: { field: 'close_date', dateGranularity: 'month' } },
      filter: [{ field: 'stage', operator: 'equals', value: 'won' }],
    },
  }
  ```
  
  passes both authoring faces (`safeValidateSchema`, which `objectui validate` runs, and
  `StrictAnyComponentSchema`), and on `ObjectStackAdapter` it drew the adapter's refusal
  ("the spec-shape branch received a `where` array that is not a filter") instead of its number
  (objectui#11526).
  
  A structured `groupBy` sends the tile down the spec-shape aggregate query (objectui#8613), and
  `ObjectMetricWidget` passed the bag's `filter`, a `ViewFilterRule[]`, into that query's `where`
  as written. The adapter posts that `where` verbatim and refuses a rule list there with
  `UnloweredAggregateWhereError` (objectui#6825), so the query was never sent. The same rule list
  with a string `groupBy` drew its number, because the legacy aggregate bag carries it as
  `filter` and the adapter lowers that key itself.
  
  The tile now lowers the rule list before it builds the spec-shape query: `toFilterNode` from
  `@object-ui/core` turns it into filter AST, and `parseFilterAST` from `@objectstack/spec/data`
  turns that into the `FilterCondition` that `QuerySchema.where` declares. These are the same two
  stages the adapter applies to the rule list on the legacy bag, where its own translator is
  private to `@object-ui/data-objectstack`. An array that is neither a rule list nor filter AST is
  passed on unparsed, so the adapter still refuses it rather than receiving no filter and
  aggregating every row.
  
  What does not move:
  
  - a string or absent `groupBy`: the legacy bag still carries the rule list as `filter`, and the
    adapter lowers it as before;
  - a flat record filter (`{ stage: 'won' }`): it is already a `FilterCondition` and still travels
    verbatim as `where`;
  - the drill-down drawer: it still receives the tile's resolved filter, unchanged;
  - `UnloweredAggregateWhereError`: the adapter still refuses an unlowered rule list from any
    caller that skips the lowering.
  
  One posted body changes without changing its answer: an empty rule list on the spec-shape query
  now sends no `where`. It used to send `where: []`, which the platform engine reads as no filter.
- baac3f4: Fix four `find()` calls that passed a query option without its `$`, and gate the shape.
  
  `QueryParams` declares every query option `$`-prefixed and `convertQueryParams` copies
  exactly those keys, so an unprefixed spelling reaches no branch and is dropped — no throw,
  no warning, and it type-checks because the type carries `[key: string]: any` for
  adapter-specific params. For a dropped cap the result is an **unbounded** read rather than
  a truncated one: the platform's GET list route has no default page size, so the query
  returns the whole match set and stays invisible until the object is large.
  
  - `app-shell` `ObjectView` fetched the footer's record count with `{ limit: 0 }`. This one
    **inverted** rather than widened — `$top: 0` is honoured end to end as "no records", so
    the dropped key turned "count only, fetch nothing" into "fetch every row in the object",
    on every mount and every refresh of every list view. It now sends `$top: 0` and reads
    the count off `total` only; the row-counting fallbacks are gone rather than repointed,
    because once zero rows are requested an empty `data` means "you asked for none", not
    "the object is empty", and counting it would assert a confident `0`. With no total the
    footer line is omitted instead.
  - `app-shell` `AssignedUsersSection` looked a permission set up with `{ …, limit: 1 }`,
    one line from three correct `$top` calls.
  - `plugin-dashboard` `DashboardFilterBar` passed `fields` **and** `top` in one literal, so
    a filter's option list read every row and every column of its source object while its
    own comment described it as capped at 200. The same call read `records.items`, which is
    not a `QueryResult` member, so against a real adapter the fallback produced no options
    at all.
  - `console` `sdui-workbench-preview` passed `{ top: 200 }` and read `.records` off the
    result in its page-source metadata.
  
  A new `object-ui/no-unprefixed-query-params` ESLint rule rejects the shape at write time:
  a known query-option name missing its `$` in the second argument of a `find`/`findOne`
  call. It is narrow on purpose — a closed list of spellings, anchored to the call — because
  the index signature exists so adapters can take adapter-specific params, and a rule that
  flagged any unprefixed key would report the shape the type was written to allow. Its
  sibling `no-query-params-under-options` (the `{ options: { $top } }` half) is unchanged.
- 39f4309: Published typings from every `vite-plugin-dts` package now carry an explicit extension on
  every relative specifier, and a type error in the declaration build now fails the build
  instead of being printed and ignored (objectui#5439, objectui#5483).
  
  **Consumers on `moduleResolution: nodenext` or `node16` may see NEW type errors, and that
  is the fix working.** These packages re-export mostly through NAMED re-exports —
  `export { useObjectChat } from './useObjectChat'`. TypeScript could not follow the
  extensionless hop, but it still DECLARED the name, so the symbol resolved to a silent
  `any`. Nothing errored; consumers simply got no types. With the extension emitted, the
  symbol carries its real type, and any call site that was relying on the `any` now type
  checks for the first time. This is the mode that produced the 21 residual `TS7006` on
  `@object-ui/app-shell` reported against objectui#5365 — a type hole that opened quietly,
  unlike objectui#5365's own `export * from './ui'` packages where the same defect surfaced
  immediately as `TS2305: has no exported member`.
  
  410 extensionless relative specifiers across 19 packages were emitted before this change;
  the count is now 0 in all 22 packages that build typings through `vite-plugin-dts`.
  `@object-ui/fields` was already clean — its sources write explicit `.js` specifiers — and
  is wired so it stays that way.
  
  The second half changes no emitted output today: 22/22 packages built green unmodified, so
  making the declaration step's exit code honest turns nothing red. It changes what a FUTURE
  regression does — print and exit 0, versus fail the build.
- fc62bb4: `TableColumn.type` now has ONE canonical value set across all three ends that disagreed
  (maintainer ruling 2026-08-25, Option B: the 8-literal interface union is
  canonical). The interface declared `'text' | 'number' | 'date' | 'datetime' | 'currency' |
  'percent' | 'boolean' | 'action'`; the zod mirror declared `z.string()` and accepted
  anything; the renderer branched on a third set and could only read the key through an
  `as any` cast.
  
  ## ⚠️ Accept-set narrowing — these spellings stop validating
  
  `TableColumnSchema.type` was `z.string().optional()`. **Any string parsed green.** It is now
  `z.enum(TABLE_COLUMN_TYPES).optional()`, so a value outside the eight is refused at parse
  time with `type` named in the error path. Spellings that validated before and are **refused
  now**, grouped by why they were being written:
  
  - **Typos and invented names** — `'money'`, `'datetime2'`, `'string'`, `'int'`, `'integer'`,
    `'float'`, `'double'`, `'datetime-local'`, and every other free-form string. `'money'` is
    the card's headline case: it validated, matched no renderer branch, and the column fell
    through to plain text rendering with nothing reported. That silent fall-through is the
    lenient-validation face that lets AI-authored metadata errors through, and it is now a
    loud parse failure.
  - **Object-schema field types written into a column slot** — `'select'`, `'lookup'`,
    `'user'`, `'file'`, `'formula'`, `'textarea'`, `'email'` and the other 35 members of
    `@objectstack/spec`'s `FieldType` that are not among the eight. These belong on the FIELD,
    not on the column: a column gets its dedicated widget from the field definition behind its
    `accessorKey`, never from `type`.
  
  **Authored metadata in this repo needs no migration.** Measured before tightening, across
  `examples/`, `content/`, `apps/`, `e2e/`, `docs/` and every package (591 JSON schema files
  plus the docs and playground sources): **zero** authored `TableColumn.type` values outside
  the eight, and zero occurrences of `int` / `integer` / `float` / `double` in a column
  position anywhere in the repository. If you author `type` on a table column, check it
  against the eight; if the value describes the FIELD rather than the column, remove it.
  
  ## The renderer's undeclared vocabulary disappears instead of being declared
  
  `int` / `integer` / `float` / `double` were members of the data-table's `NUMERIC_EDIT_TYPES`
  and `datetime-local` had its own editor branch, none of them declared. They arrived because
  column-inference producers forwarded an object schema's field type **verbatim** into
  `TableColumn.type`. Rather than publishing that dialect, producers now fold their inferred
  value onto the declared vocabulary at their emit seam via the new
  `normalizeTableColumnType()`: `int`/`integer`/`float`/`double` → `number`,
  `datetime-local` → `datetime`, and **anything else drops the `type` annotation — never the
  column**. Two producers do this, not the one the card named: `ObjectGrid` (`@object-ui/plugin-grid`)
  and `ObjectDataTable` (`@object-ui/plugin-dashboard`), whose `buildFieldMeta` spread wrote
  the raw field type into the same slot.
  
  Dropping the annotation is behaviour-preserving at the only consumer that reads the key.
  `data-table`'s inline editor branches on `date`, `datetime` and the numeric set and
  otherwise falls through to a text input — which is exactly the `undefined` path. The
  dedicated widget a `select` or `lookup` column gets comes from the host's `renderCellEditor`,
  which resolves the field through `column.accessorKey` and never reads `type`.
  
  ## New public API
  
  `@object-ui/types` exports `TABLE_COLUMN_TYPES` (the canonical tuple — the single
  declaration the zod mirror builds its enum from, so the two cannot drift), the
  `TableColumnType` union, and `normalizeTableColumnType()` for producers. The `as any` cast
  in `data-table.tsx` is deleted and the read is typed, so re-introducing an undeclared
  spelling is a tsc error rather than a silent widening.
  
  A value-level parity pin covers all three ends
  (`packages/types/src/__tests__/table-column-type-canonical.test.ts` and
  `packages/components/src/renderers/complex/__tests__/table-column-type-read-set.test.tsx`).
  objectui#5684's guard is key-set only and cannot see value drift — `type` was present on
  both sides the whole time — which is how this instance survived while its siblings were
  caught. A future inference value turning that pin red is by design; the note at the pin says
  so, and names the two correct repairs.
- a100f77: The dashboard package now holds ONE relation predicate instead of two that
  agreed only because a sweep had just aligned them (objectui#5876).
  
  `computeLookupExpand` in `ObjectDataTable.tsx` carried its own `isLookup`,
  byte-identical to the exported `isLookupType` in `recordFields.tsx` after
  objectui#5692 pointed both at `@object-ui/core`'s `EXPANDABLE_FIELD_TYPES`.
  Nothing kept them aligned: a future edit to either — a member added, the
  retirement gate moved — would have re-forked the `$expand` decision from the
  predicate whose docblock claims to drive it. `computeLookupExpand` now calls
  `isLookupType`, which gains its first production consumer, and the module no
  longer imports the shared family or the retirement gate at all.
  
  **No behaviour changes**, and that is measured rather than assumed:
  
  - The two bodies were identical, so every boolean answer — `tree` is expanded,
    `reference` is not, ordinary relations are — is the same before and after.
  - The retired-spelling warning is not emitted a different number of times.
    `reportRetiredFieldType` dedupes per SPELLING in one module-level set inside
    `@object-ui/core`, which both bodies already shared, so routing two callers
    through one function cannot change the count.
  
  Nothing published moves: `isLookupType` is not re-exported from
  `@object-ui/plugin-dashboard`'s entry, so this is internal shape only.
  
  Because a refactor with no observable delta cannot be pinned by a behavioural
  test — a byte-identical local copy satisfies every assertion you can write
  about `$expand` — the pin is identity, in
  `__tests__/expandableFamily.identity-5692.test.ts`: `computeLookupExpand` is
  observed CALLING `isLookupType`, and `ObjectDataTable.tsx` is read at source
  level to confirm no second body survives for it to call instead.
- 99a3c2d: `BaseSchema` declares `bind`, the data-scope binding path, on both halves — the TypeScript
  interface and its Zod mirror (objectui#6357).
  
  `bind` was read by ten production sites and declared by no schema shape. It resolved as `any`
  through `BaseSchema`'s index signature and rode `.passthrough()` on the validator, while three
  separate documents taught it as an authorable key of *every* node: this repo's own `AGENTS.md`
  §4 ("Every node in the UI tree follows this shape (`@object-ui/types`)"), the published
  agent-facing `skills/objectui/rules/protocol.md` ("Every UI component node MUST follow this
  shape"), and `content/docs/fields/grid.mdx`. So the agent-facing protocol told authors to write
  a key the published types did not know existed.
  
  The census chose the home rather than guessing it. Nine reads go through
  `useDataScope(schema.bind)` — `list` and `tree-view` in `@object-ui/components`, and the
  `object-*` widgets in `plugin-charts`, `plugin-dashboard` (×2), `plugin-grid`, `plugin-kanban`,
  `plugin-list`, `plugin-timeline`. A tenth is `plugin-grid`'s `gridNeedsDataSource` predicate,
  where a present `bind` is one of the escape hatches that makes a missing data-source adapter
  legitimate. Two more sites destructure the key out so `SchemaRenderer`'s prop spread cannot
  write `bind="data.revenue"` onto the DOM. Per-component declaration was measured and rejected:
  it costs nine copies of one key and buys nothing extra, because neither half can refuse the key
  on a non-reader either way. `placeholder` is the standing precedent for a cross-cutting key
  declared on `BaseSchema` and honoured only by a subset.
  
  **Accept-set narrowing, on the value and not the key.** `bind: 42` type-checked and parsed green
  before this change and is refused by both halves now. It only refuses what already crashed:
  `useDataScope` is `(path?: string)` and resolves via `path.split('.')`, so a non-string `bind`
  threw a `TypeError` at render time. Every `bind` authored in this repo is a string, and the
  declaration is optional, so nothing that renders today stops.
  
  **What this does NOT change**, stated because the pin would otherwise be read as more than it is:
  an *undeclared* key is still accepted by both halves, so this did not buy rejection of a
  misspelling such as `bindTo` (objectui#5155 / objectui#6269 own that ceiling). And `data-table`
  still does not call `useDataScope`, so a `bind` on it is still ignored and still renders a header
  over an empty body with no error — a documented silent failure that this declaration neither
  causes nor cures, since the key was accepted on every node before it existed.
  
  `ObjectPivotTable` drops its local `bind?: string`: its `PivotTableSchema & {…}` intersection
  extends `BaseSchema`, so the member was a true duplicate. Two other local declarations are left
  in place and ratcheted rather than removed — their containing types never reference `BaseSchema`,
  so deleting the member would delete the declaration rather than inherit it.
- 129c7a9: `ObjectDataTable` no longer writes six undeclared keys into the `data-table` columns slot
  (objectui#6373). `enrich()` returned `NormalizedColumn`, whose `[key: string]: any` accepts
  anything, so nothing checked the producer's output against
  `DataTableSchema.columns: TableColumn[]`: `{ ...col, ...fieldMeta }` spread `label`,
  `options`, `referenceTo`, `format`, `currency` and `decimals` onto every emitted column, and
  `TableColumn` declares none of them.
  
  The measured read set of the consumer (`data-table.tsx`, comments stripped) contains none of
  the six, so all six retire from the emit rather than being declared — declaring a key nothing
  reads is the same `declared != enforced` defect facing the other way. Rendering is unchanged
  because none of those keys was the live path for its own value: the `FieldMeta` the `cell`
  closure captures is what this widget's type-aware rendering has always read, and it is
  untouched. Authored spellings still pass through, so a column the author wrote as
  `{ format: '$0,0' }` keeps its `format` exactly as before.
  
  `type` is unchanged — the fold `fc62bb490` put at this seam still applies. `name` is unchanged
  and still written: `data-table` reads `col.accessorKey || col.name` and objectui#5120 holds
  that alias while two published skill guides still teach a `{ name, label }` column. The hold
  is now declared at the seam instead of arriving anonymously inside a spread.
  
  The seam's emit type carries ADR-0049 `?: never` tombstones for the retired keys rather than
  being a bare `TableColumn` annotation. Measured before the shape was chosen: a bare annotation
  raises no error at all here, because TypeScript's excess-property check exempts properties
  that arrive through a spread — it would have type-checked the boundary without enforcing it.
- 38a123c: Land objectui#6425's per-key ruling for `ObjectDataTable`'s authored column
  override keys (maintainer, 2026-08-27):
  
  - **Declare `format`, `options`, `currency`** on `TableColumn` and its
    `TableColumnSchema` zod mirror, in the same stroke. All three are honoured
    by `object-data-table`'s cell pipeline — `format` / `options` were
    documented author overrides the published types refused (a typed author got
    a compile error and the zod parse silently stripped the key); `currency`
    shipped in production but was never promised. The zod mirror now passes the
    keys through instead of stripping them; `StaticTableColumn` and its mirror
    tombstone all three under the #5474 lockstep rule (the static renderer
    reads no field-meta overrides).
  - **Retire `decimals`**, immediately: zero readers measured anywhere
    (`NumberCellRenderer` reads `scale`, `PercentCellRenderer` reads
    `precision`), so no authored `decimals` could reach a render. The authored
    read is removed and the key falls into `AuthoredColumnOverrides`' derived
    refusal band — render output is pinned unchanged.
  - **Re-arm plugin-grid's #6004 `options` retirement with an explicit
    tombstone**: that refusal rested on the key's NON-membership (excess-property
    freshness), which declaring `options` on `TableColumn` silently ended.
    `ObjectGridRetiredOptionsTombstone` (`?: never`, intersected into both
    `ObjectGridColumnDraft` and `ObjectGridColumn`) restores the refusal by
    assignability; #6004's verdict itself is unchanged.
  - **`referenceTo` is deliberately NOT declared as spelled** — it stays held,
    owned by objectui#6597 (fix the spelling chain or withdraw the README
    line). The remaining hold is that card's scope, not unfinished work here.
- aff3d7a: A `bind` authored on a `data-table` is now diagnosed at render instead of ignored in
  silence (objectui#6575).
  
  `bind` is the data-scope vocabulary: a path string resolved by `useDataScope()`.
  `list`, `tree-view` and the `object-*` plugin widgets read it. `data-table` does not
  — it takes its rows from an inline `data` array on the node and never calls the hook.
  A `bind` on a `data-table` was nevertheless accepted by every gate: the TS side via
  `BaseSchema`'s index signature, the zod side via `BaseSchema` being `.passthrough()`,
  which `DataTableSchema.extend(…)` inherits. Nothing read it at render, so the author
  got a table drawing a correct-looking header over the "No results found" empty state,
  with no error and no warning — a success receipt for a disagreement between the
  author and the renderer, and the hardest failure shape for a human or an AI author to
  self-check.
  
  The platform was already paying for this in teaching rather than in diagnostics:
  `skills/objectui/rules/protocol.md` documents the pothole verbatim and a pin test
  locks the behaviour. The warning now also reaches the console, where the author who
  did not read the docs is standing:
  
  > `bind: 'customers'` is ignored: data-table does not read `bind`; it reads its rows
  > from the inline `data` array on the node. This node has no inline rows, so the
  > table renders its header over an empty body.
  
  It names the node's address, the path that was spelled, and the way out. The
  consequence clause is measured rather than asserted: a node carrying BOTH `data` and
  `bind` is not empty, and is told that its rows came from `data` and its `bind`
  contributed nothing.
  
  **No behaviour change.** `data-table` still does not read `bind`, and per the
  2026-08-27 ruling it must not start — making it a `useDataScope` reader is a separate
  published-surface question needing its own ruling, including a `data`-vs-`bind`
  precedence. Refusing the key at parse stays blocked on the `.passthrough()` ceiling
  (objectui#5155 / objectui#6269). The trap stops being silent; it does not stop being
  a trap. The channel is the one `plugin-grid`'s `columnSpellingDiagnostics.ts` already
  uses for this exact shape of failure — a pure describe function, a `useEffect` keyed
  on the schema slice, one `console.warn`, no NODE_ENV branch.
  
  `ObjectDataTable` (`@object-ui/plugin-dashboard`) stops forwarding a `bind` it has
  already consumed. It resolves the binding itself via `useDataScope(schema.bind)` and
  then delegated with `{ ...schema, type: 'data-table', … }`, which handed the spent
  key to a component that cannot read one. Without this, a correctly authored and
  published-guide-taught `object-data-table` would have tripped the new diagnostic on
  every render, over rows that were on screen precisely because its `bind` had been
  honoured. The key is stopped where it was spent — the same shape its sibling
  `DashboardGridLayout` already uses for `data`. Nothing else about that delegation
  moved, and the bound rows still arrive.
- 4ca30d0: Two widget prop types anchor their `schema` to exported schema types that extend
  `BaseSchema`, instead of hand-rolled inline literals with no `BaseSchema` in
  their ancestry (objectui#6576, maintainer ruling 2026-08-31 option A; folds
  objectui#6914).
  
  - `@object-ui/types` exports `ObjectGallerySchema` (`type: 'object-gallery'`)
    and `ObjectDataTableSchema` (`type: 'object-data-table'`), each `extends
    BaseSchema`, beside the other `Object*Schema` declarations, with zod mirrors
    of the same names under `@object-ui/types/zod`. `ObjectDataTableSchema`
    declares the two keys the widget was reading behind casts — `drillDown`
    (`DrillDownConfig`, at this change) and `onRowClick` — which no declaration
    carried before.
  
    ⚠️ **Dated note, 2026-09-25 — `drillDown` now takes the table's own shape —
    objectui#10685.** `ObjectDataTableSchema.drillDown` is
    `ObjectDataTableDrillDownConfig`, on both faces: `filter`, `maxRows` and
    `report` are refused by name, and `target` is `'drawer'` or `'dialog'`. None of
    the four was ever read by this block. The rest of this entry is kept as the
    reading of this change.
  - `@object-ui/plugin-list`: the published `ObjectGalleryProps.schema` is
    `ObjectGallerySchema`. Its accept set WIDENS — every `BaseSchema` member is
    writable (`visibleWhen`, a real base member, was a compile error on the
    literal) — and NARROWS in one place: `type` is now required and pinned to
    `'object-gallery'`. `data` stays `Record<string, unknown>[]`.
  - `@object-ui/plugin-dashboard`: `ObjectDataTableProps.schema` (not exported
    from the plugin index) is `ObjectDataTableSchema`. The literal's own
    `[key: string]: any` is gone, so a wrong-typed base member (`visible: 42`) and
    a wrong-shaped `drillDown` are refused, and `type` is pinned to
    `'object-data-table'` instead of bare `string`.
  
  Unchanged on both, stated plainly: an UNKNOWN key still compiles, because
  `BaseSchema`'s index signature is inherited (objectui#5155, open). No runtime
  behaviour changes; the widgets render exactly as before.
- 3beef6d: The spec's `dataSource` element binding is now DECLARED by the blocks that read
  it, so the html tier stops reporting the one working saved-view spelling as
  `unknown-prop` (objectui#6678).
  
  `PageComponentSchema.dataSource` — `{ object, view, filter, sort, limit }` — is
  the one spelling that resolves a saved view for an object-bound block. It works,
  and it drew the identical `unknown-prop` warning as the two spellings that do
  nothing (`viewName`, `view`), because `validateTree` looks a prop up in the
  block's declared `inputs` and no registration declared this key. On the tier
  built to accept AI-authored pages, where the diagnostic IS the contract, the
  only signal pointed away from the key that works.
  
  Adopting the maintainer ruling of 2026-08-29 — option B **in the injection
  form**:
  
  - `ELEMENT_DATA_SOURCE_INPUT` is the single declaration, in `@object-ui/core`
    beside the binding's own semantics; `Registry.register` emits it for any
    registration whose renderer passed through the new `elementDataSourceBlock()`
    seam. One mechanism, one copy — not a hand-kept declaration per block, which is
    the shape that drifts and that a new block forgets. The seam lives in
    `@object-ui/core` and is re-exported by `@object-ui/react` beside
    `ElementDataSourceGate` for discoverability; call sites take the core import,
    because a registration runs at module scope and this repo's suites partially
    mock `@object-ui/react`.
  - Seventeen renderers, in thirteen files across twelve packages, reach the seam
    and now publish the key to the save gate, the parser whitelist, the generated
    JSX authoring types and the block list. The card named nine blocks; the tree
    also has `plugin-grid`, `plugin-timeline`, two further `plugin-form` blocks and
    `element:record_picker` — nothing was hand-listed, so the mechanism covered
    them. `element:record_picker` consumes the gate's HOOK and status panels rather
    than the wrapper tag (its object lives under `properties`), and was found by a
    render probe rather than by reading sources.
  - `dataSource` on a block that does NOT read it (`flex`, `card`) still reports
    `unknown-prop`. Adding the key to `sdui-parser`'s `BASE_PROPS` was refused for
    exactly this reason — that set mirrors `BaseSchema`, and silencing the key
    everywhere would make the diagnostic lie in the other direction.
  - New `check:element-data-source-declaration` fails any source that consumes the
    gate without reaching the seam, so a block added tomorrow cannot forget.
  
  Behaviour of the binding itself is unchanged — this is a declaration, not a
  resolution change. The saved view still resolves its columns, and an
  unresolvable `view` still fails loudly rather than widening to the object's full
  scope.
  
  The spec/registry parity gates (repo-wide and the `record:related_list` per-block
  pin) now derive their accepted set from the WHOLE node contract rather than from
  `ComponentPropsMap[type]` alone. `PageComponentSchema` accepts and keeps
  `dataSource` on a page-component node — it is a node-level key, a sibling of
  `type` and `className`, not a per-block prop — so the gates' previous complaint
  was measurably wrong. Derived from the spec, not exempted, and both still
  discriminate against an invented key.
- d636743: Feed the lookup cells in `ObjectDataTable` and `RecordDetailDrawer` their reference target,
  so schema-aware display-name resolution and drill-through links engage for the first time
  (objectui#6694).
  
  Both widgets build their cell meta with `buildFieldMeta` and render it through
  `renderFieldValue` → `getCellRenderer` → `LookupCellRenderer` (`@object-ui/fields`). That
  renderer resolves its target from `field.reference_to || field.reference`, and `FieldMeta`
  carried neither spelling — nor `display_field`. So the renderer resolved `undefined` and two
  things failed, independently and both silently:
  
  - `useRefObjectSchema` never loaded the referenced object's schema, so the ADR-0079 /
    objectui#2357 resolution never ran and every cell fell back to `pickRecordDisplayName`'s
    generic `.name` / `.title` heuristic. Quiet, because that heuristic usually still produces
    a readable name — it diverges only when the referenced object's display field is not
    literally `name` / `title`, and then it silently shows the wrong one.
  - `ReferencedRecordLink`'s `objectName` was always `undefined`, so `navigable` was always
    `false` and no lookup cell in either widget ever rendered a real anchor — no
    drill-through, no middle-click-new-tab, no copy-link. Quiet, because the cell still
    rendered its value as plain text.
  
  This RESTORES intended behaviour rather than adding surface. `ReferencedRecordLink` was
  placed in the shared cell renderer precisely so every surface would get the affordance once
  ("Both surfaces resolve through `LookupCellRenderer`, so the affordance belongs here,
  once"), and `plugin-grid`'s `ObjectGrid` has fed it all along via `applyRelationalMeta` at
  all three of its column-building call sites. These two widgets simply never adopted that
  copy. Nothing new is authorable: the keys come off the OBJECT SCHEMA field def authors
  already write, never off a column override — the distinction objectui#6597 measured when it
  retired `referenceTo`, and the reason this needs no new column hold.
  
  The copy is made once in `buildFieldMeta`, the seam both widgets funnel through, so the two
  surfaces cannot drift — which is what that module exists for.
  
  ⚠️ The copy set is three keys where `ObjectGrid`'s `RELATIONAL_META_KEYS` is nine, and the
  difference is measured per key, not preferred. The grid's cells are EDITABLE, so its extra
  keys drive the inline picker's query (`LookupField` / `UserField` read `id_field`,
  `description_field`, `lookup_filters`, `lookupFilters`); these two widgets are read-only and
  their render path ends at a cell renderer. `packages/fields/src/index.tsx` reads exactly
  `reference_to`, `reference` and `display_field` off a cell's `field` prop; `titleFormat` is
  never read off a field meta at all (its readers take it off the object schema, which arrives
  here through `useRefObjectSchema(reference_to)`), and `reference_to_field` has zero member
  reads anywhere in the repo. Copying the other six would mint six members written on every
  call and read by nothing — precisely what objectui#6625 (`decimals`) and objectui#6597
  (`referenceTo`) retired from this same file.
  
  No published type widened: `FieldMeta` is internal to the package — it is not re-exported
  through the barrel (`dist/index.d.ts` names neither it nor `recordFields`) and the `exports`
  map publishes only `"."`, so Node refuses `@object-ui/plugin-dashboard/recordFields` with
  `ERR_PACKAGE_PATH_NOT_EXPORTED`.
  
  Behaviour note for existing dashboards: a lookup cell whose referenced object declares a
  `nameField` other than `name` / `title` will now show that declared name instead of the
  heuristic's pick, and valued lookup cells become links wherever the host publishes
  `recordHref`.
  
  ⚠️ **Dated note, 2026-09-30 — the cell's reads and the copy set have since moved — objectui#11070.** Later in this same release objectui#11070 (round 4) narrowed `LookupCellRenderer` to `reference` alone, so "reads exactly `reference_to`, `reference` and `display_field`" and `useRefObjectSchema(reference_to)` above no longer describe what ships: the cell reads `reference`, and `buildFieldMeta` no longer copies `reference_to` (its `FieldMeta` member is retired, and `ObjectDataTable` refuses it by a hand-written tombstone). `.changeset/11070-reference-to-round4.md` states what ships; the text above is kept as the reading of this change.
  
  ⚠️ **Dated note, 2026-09-30 — `display_field` has left the copy set too — objectui#11070.** The copy set above includes `display_field`. Later in this same release objectui#11070 (its text-family round) removed it from `buildFieldMeta`'s copy and from `FieldMeta`: `LookupCellRenderer` has resolved the display pointer as `displayField`, then `reference_field`, since objectui#7155, so the copied key reached no reader. The copy set that ships is `reference` and `displayField`, and `ObjectDataTable` refuses `display_field` on an authored column by a hand-written tombstone. `.changeset/11070-text-family-round5.md` states what ships; the text above is kept as the reading of this change.
- 9700dd9: A lookup cell in `ObjectGrid` now honours the author's `displayField`
  (objectui#6875).
  
  `ObjectGrid` copies a set of relational keys off the object-schema field def
  onto each column's `fieldMeta`, and that bag is what the lookup cell renderer
  and the inline picker receive. The set was hand-kept and had become a strict
  SUBSET of what those two consumers read — `displayField`, `descriptionField`
  and `lookupColumns` were read on the grid's own path and never copied.
  
  They are the spellings that matter. `@objectstack/spec` 17.2.0's `FieldSchema`
  is strict and declares `displayField` / `descriptionField` / `lookupColumns` /
  `lookupFilters` / `reference`, and none of the snake_case twins the copy set
  mostly carried — those parse to `unrecognized_keys`, so a spec-compliant
  producer cannot emit them. Nothing renames anything on the way in either: the
  adapter's `getObjectSchema` choke point rewrites only the `reference` ⇄
  `reference_to` pair. So an author who declared `displayField: 'project_code'`
  got a grid cell showing the referenced record's generic `.name` instead.
  
  - The copy set is now DERIVED, in `plugin-grid/src/relationalMetaKeys.ts`, from
    a table that classifies every key the consumers read off this bag. A gate
    re-extracts that read set from the consumer sources on each run and fails on
    any unclassified spelling or orphan, so the two cannot drift apart again.
  - `reference_field` and `lookup_columns` — the other two never-copied keys —
    stay out on purpose: `FieldSchema` declares neither, so no producer can fill
    them. The gate proves that against the installed spec rather than asserting it
    in prose.
  - `plugin-dashboard`'s `CELL_RELATIONAL_META_KEYS` had the same omission in the
    same fallback chain and gains `displayField` too.
  
  ⚠️ **Dated note, 2026-09-30 — the choke point's one reference rewrite is now one-way — objectui#11070.** "rewrites only the `reference` ⇄ `reference_to` pair" above held when this change landed. Later in this same release objectui#11070 (round 4) made that rewrite a fold onto `reference` that never stamps `reference_to`. Nothing else is rewritten on the way in, so the reasoning above is unaffected. `.changeset/11070-reference-to-round4.md` states what ships; the text above is kept as the reading of this change.
- 5ad86dd: **Breaking for authored metadata:** `TextSchema.value` is RETIRED
  (maintainer ruling A1 of 2026-09-04; objectui#7016; ADR-0049 enforce-or-remove).
  A `text` node that authors `value` no longer validates: the parse fails loudly on
  the `value` path with the explanation in the message, the TS member is a
  `?: never` tombstone so the same document is refused at compile time, and the
  renderer no longer reads the key. Write `content`.
  
  **What was measured, on this branch's base.** `TextSchema` declared two spellings
  for its one content slot — `content` (read first) and `value` (the fallback limb
  of `{schema.content || schema.value}` at `renderers/basic/text.tsx:162` and
  `:167`) — both declared by objectui#6150, whose docblock called the pair "a
  dialect, not a design" and deferred the choice. The ruling's premise, that
  `value` is the minority spelling, was measured before any edit over the four
  roots it named: **776 `content`-only `text` nodes, 25 `value`-only, 0 authoring
  both** across `examples/` (674 / 13), `apps/` (59 / 0), the `examples/`
  directories under `packages/` (0 / 1) and `content/docs/**` (43 / 11) — a
  thirty-to-one majority for `content`, so the retirement went ahead as ruled.
  (A further 14 `{ value, label, type: "text" }` objects in the filter-builder
  catalog entries are field descriptors whose `type` is a field type, not `text`
  nodes, and were excluded by kind.)
  
  **Who is affected — a `value` authored on a `text` node:**
  
  ```json
  { "type": "text",
    "value": "Hello" }   // ← was tolerated (rendered as the fallback)
  ```
  
  now fails validation with:
  
  > RETIRED (ADR-0049) — `value` is no longer part of TextSchema; write
  > `content`. It was a second spelling of the one content slot, read only as the
  > fallback limb of `schema.content || schema.value`, and was retired under
  > ADR-0049 enforce-or-remove with no deprecation window (maintainer ruling A1,
  > 2026-09-04). The renderer reads `content` alone now, so an authored `value`
  > would render nothing. Rename the key; the string is unchanged.
  
  **Two published faces, one retirement.** The TypeScript interface `TextSchema`
  (`@object-ui/types`, `layout.ts`) declares `value?: never`; the Zod mirror
  `TextSchema` (`@object-ui/types/zod`, `layout.zod.ts`) declares `value` as a
  `retirementTombstone()`, so the key stays DECLARED and is refused BY NAME —
  a plain deletion would have let an authored `value` ride `BaseSchema`'s
  `.passthrough()` into a silent blank, which is worse than the tolerated
  fallback it replaces. The `value?: string` members of `TextSpanSchema` and
  `TabsSchema` in the same file are other schemas' contracts and are unchanged.
  
  **`@object-ui/components`** — the `text` renderer renders `{schema.content}` at
  both arms (the `|| schema.value` limb is gone from each), and the `context-menu`
  renderer's built-in fallback trigger node now spells `content`. Nothing else in
  the package moves. **`@object-ui/plugin-dashboard`** — its three placeholder
  `text` nodes ("chart type is not supported yet", "Custom widget — set
  `component`…", the retired-widget notice) spell `content` so they keep rendering;
  their wording is unchanged and still pinned.
  
  **Who is NOT affected.** A document that already wrote `content` is untouched;
  `content`, `variant`, `align` and `className` are unchanged; `absent` stays
  valid (`{ "type": "text" }` still parses). Every in-repo document that authored
  `value` on a `text` node was rewritten to `content` in the same change: nine
  `examples/schema-catalog` entries, `packages/types/examples/zod-validation-example.ts`,
  eleven doc fences under `content/docs/`, and the `@object-ui/components`,
  `@object-ui/react` and `@object-ui/types/zod` README samples; the catalog is now
  pinned tree-wide against the retired spelling.
  
  **Migration:** rename `value` to `content` on every `text` node; the string is
  unchanged. If a document authored both, `content` was already the value that
  rendered — delete `value`.
  
  Graded `minor`, not `patch`: this narrows the accepted input set, which is
  breaking for any author who wrote the tolerated spelling. It is not `major` per
  this repo's fixed-group convention (objectui's own breaking changes ship as
  `minor`; the group's major tracks `@objectstack` — AGENTS.md 版本号策略,
  mechanically enforced by `scripts/check-changeset-no-major.mjs`).
- 6411def: FLS-gate the `$expand` projection at the five remaining build sites (objectui#7230).
  
  objectui#7215 / PR #7229 gated `$expand` at the two projection sites in its scope
  (`ObjectGrid`, `ListView`). The helper is reached from more places than that. This
  closes the five that were left: `ObjectCalendar`, `ObjectGantt`, `RecordDetailView`,
  `DetailView`, and `ObjectDataTable` (which builds its own whitelist in
  `computeLookupExpand` rather than calling `buildExpandFields`).
  
  **Three of them pass no column list at all**, which makes them the sharp ones:
  `buildExpandFields` reads an absent column list as "no column restriction" and falls
  back to **every declared relation on the object**, denied ones included. So a standalone
  calendar, a gantt, and every record page in the console asked the server to resolve the
  object's full relation set by default rather than by configuration.
  
  **`DetailView` was input-gated, and that is the defect rather than the fix.** Its column
  list is already FLS-filtered field by field, which is exactly the route PR #7229 measured
  as unsound: an emptied column list reads as "no column restriction", so a detail view
  whose authored fields are all denied had its `$expand` **widened** from the relations it
  asked for to every relation the object declares. The principal who may read least was
  asking for the most.
  
  **Reproduced before it was fixed**, as a failing test per site.
  
  **Grading, measured rather than assumed.** Against ObjectStack's own server this is
  defence-in-depth, exactly as objectui#6898 and #7215 are: `plugin-security`'s
  `FieldMasker.maskRecord` deletes every unreadable key from each returned row and
  objectql's expand path writes the resolved record back under that same key, so one
  statement removes the expanded object and the bare id alike; the expansion sub-read is
  itself gated (`__expandRead` takes the referenced object's full CRUD + RLS + FLS
  treatment). It is load-bearing for any backend that does not strip, and the
  client-request side is real regardless.
  
  **Nothing a permitted view did stops working.** The gate judges each helper's OUTPUT,
  which contains only the object's declared reference-bearing fields, so the "`checkField`
  answers false for an undeclared key" trap cannot be reached and derived / host-joined
  columns are untouched. An unanswered permission policy filters nothing. Neither
  `buildExpandFields` nor `computeLookupExpand` is changed.
- 47547d0: Localize the server's built-in aggregate measure titles on dataset charts
  (objectui#7258 — consumer half of the objectstack#14492 contract; maintainer
  ruling B, 2026-09-02).
  
  A dataset-bound chart's aggregate axis / legend title read the analytics
  service's hard-coded English `Count` on a zh console whose category labels were
  already Chinese. The renderer was passing `fields[].label` through verbatim —
  correctly, for an author-declared measure (objectui#4106) — and had no way to
  tell the server's built-in default apart from an author's label.
  
  The wire now can: `AnalyticsResult.fields[]` gains an OPTIONAL structural
  discriminator, `builtinAggregate?: 'count' | 'sum' | 'avg' | 'min' | 'max' |
  'count_distinct'`, populated only on the server-side built-in defaults
  (objectstack#14492). This change is the consumer side of that contract:
  
  - `@object-ui/core`: `buildChartSeries` now accepts `ChartMeasureField[]` —
    `ChartResultField` plus the optional `builtinAggregate` carrier
    (`BuiltinAggregateCarrier`), declared beside the renderer shape rather than
    on it because the spec this release is built against does not carry the key
    yet; new `BUILTIN_AGGREGATES` / `BuiltinAggregate` / `isBuiltinAggregate` /
    `resolveMeasureLabel`; `ChartSeriesOptions.builtinAggregateLabels` carries
    the locale strings in (core stays React-free and i18n-free — the same
    division as `nullCategoryLabel`). A field carrying a recognised
    discriminator resolves through that map; every other field keeps its wire
    `label` verbatim — never by matching the label's text or the field's name
    (the rejected option A).
  - `@object-ui/i18n`: `builtinAggregateLabels(tt)` resolves the six strings
    through the existing `report.aggregate.*` keys (zh already carried 计数 /
    求和 / 平均 / …; all ten packs are pinned to cover the vocabulary).
  - `plugin-charts` (`ObjectChart`), `plugin-dashboard` (`DatasetWidget`),
    `plugin-report` (`DatasetReportRenderer`): pass the resolved map to
    `buildChartSeries`.
  
  Before: 合作中 / 已流失 / 潜在 under an axis titled `Count`. After: the same
  chart titled `计数`; an `en` session still reads `Count`; an author-labelled
  measure (`Tasks`) and a measure literally named `count` without the
  discriminator are byte-for-byte unchanged. Until the upstream field is
  populated the wire carries no discriminator and every chart renders exactly as
  before.
- faf5269: A dataset-bound KPI tile now renders the sub-caption its author declared in
  `options.description` (objectui#7293).
  
  The sub-caption slot was wired end to end and consumed by nothing. It has its own
  translation key (`{ns}.dashboards.{dash}.widgets.{id}.subCaption`), the server's
  `translateDashboard` overlays that translation onto `options.description`, and
  `DashboardRenderer`'s `tWidgetSubCaption` resolves it — but only onto the two
  inline arms of `getComponentSchema()`. `dataset` is REQUIRED on
  `DashboardWidgetSchema` (published `@objectstack/spec@17.4.0`: the required keys
  are exactly `id` / `dataset` / `values`), so every spec-legal widget renders
  through `DatasetWidget` instead, which read the key nowhere. Every author who
  wrote a sub-caption got silence.
  
  `DatasetWidget`'s metric branch now reads the key and renders it in the caption
  row, resolving it through the same `pickLocalized` seam every other authored
  label channel uses, so an inline per-locale map resolves instead of being
  dropped. A tile that declares no sub-caption renders byte-identical markup.
  
  Read in `DatasetWidget` rather than passed down as a prop on purpose: both
  dashboard surfaces (`DashboardRenderer` and `DashboardGridLayout`) route a
  dataset-bound widget to that one component, so a prop from one dispatch site
  would have fixed one surface and left the other unchanged.
  
  `@object-ui/sdui-parser` carries no behaviour change — its `unconsumed-widget-option`
  census recorded `description` as accepted *despite* having no read site on the
  dataset-bound path, and that note is now stale prose.
- c6198c2: **Breaking for authored metadata:** `ComponentInput.label`, `ComponentInput.defaultValue` and
  `ComponentInput.advanced` are RETIRED on both faces (objectui#7493 item ① and objectui#7781;
  maintainer ruling A of 2026-09-06, immediate, no deprecation window; ADR-0049 enforce-or-remove).
  They are the three keys the manifest serializer does not forward, and nothing read them on any
  publication or consumption path.
  
  No manifest ever published them, so no consumer could ever have read them. `sdui-parser`'s
  serializer (`packages/sdui-parser/src/index.ts`) forwards exactly seven keys per input — `name`,
  `type`, `of`, `required`, `enum`, `binding`, `description` — so a value authored under any of the three
  never reached `sdui.manifest.json`, the generated JSX `.d.ts`, or a diagnostic; its boundary type
  has no slot for them; the registry's data-source seam reads `name` only; and neither the designer
  nor the app-shell inspectors consult registry `inputs` at all. A structural census over every
  `inputs:` array in the repository (re-measured on this change's merge-base, `name` 951 and `type`
  951 as the controls) counted the writes: `label` 908, `defaultValue` 245, `advanced` 9 — written on
  nearly every registration, read by nothing.
  
  FROM → TO, per key — all three **TOMBSTONED, not removed**, because the route was measured on
  the built face before it was chosen: `ComponentInputSchema` is a non-strict `z.object`, and an
  undeclared key parses GREEN and is silently STRIPPED, so a deletion would have swallowed 1,162
  authored values in silence. The tombstone is what makes the refusal loud and by name.
  
  - `label?: string` → `label?: never` on the interface, `retirementTombstone()` on the Zod mirror.
    Migration: delete the key. An input is identified by its `name` on every path that reaches it;
    nothing ever rendered a label for it.
  - `defaultValue?: any` → `defaultValue?: never` / `retirementTombstone()`. Migration: delete the
    key. The renderer's own fallback read IS the default; tell the author about it in `description`,
    which IS published. (Tightening the type to `unknown` was ruled out: it closes no error class,
    since nothing reads the value.)
  - `advanced?: boolean` → `advanced?: never` / `retirementTombstone()`. Migration: delete the key.
    No designer surface ever hid an "advanced" input; there is nothing to write instead.
  
  The retirement kit: `?: never` on `ComponentInput` (`packages/types/src/base.ts`), so authoring one
  is a `tsc` error at the registration site; `retirementTombstone()` on `ComponentInputSchema`
  (`packages/types/src/zod/base.zod.ts`), so an authored value is REFUSED at parse time with
  `code: 'invalid_type'`, the key named in the issue `path`, and the migration note as the message
  (one string, both channels). Pinned in
  `packages/types/src/__tests__/component-input-retired-keys-7493.test.ts`, which also holds a
  tree-scoped absence census over every `inputs:` array under `packages/**` and `apps/**`.
  
  Accept-set change, stated plainly for reviewers: a document that sets any of the three keys on a
  `ComponentInput` used to parse GREEN (the value was then dropped by the serializer) and now parses
  RED. Every in-repo authoring site — 1,199 keys across 110 registration files, the three standalone
  `ComponentInput[]` arrays and the two named input arrays `tsc` found included — is deleted in the same change, as the ruling's split rule
  requires; the `WidgetRegistry` seam no longer copies the widget-manifest values onto the synthesized
  `ComponentInput` (they fed nothing), and the data-source declaration `ELEMENT_DATA_SOURCE_INPUT`
  drops its `label`. The patch entries on the other packages record exactly that: their registrations
  stop authoring inert keys, with no runtime or published-manifest change.
  
  The nine test files that read `defaultValue` off a registration were re-pinned against the
  renderer's ACTUAL default (its own fallback read, or the `defaultProps` it ships) instead of the
  declaration that went away; two assertions that only restated the shadow default were dropped with
  the reason on the line.
  
  The in-repo zero is what was measured. Whether anything OUTSIDE this repository writes these keys
  is not measurable from here (the objectui#5674 limit); converting such a write from a silent drop
  into a named refusal is exactly what the tombstones buy. `WidgetInput`'s own `label` /
  `defaultValue` / `advanced` (the widget-manifest face) stay declared and writable — nothing has
  ruled on that face; that it now has no reader either is recorded as objectui#7911.
- 1422a92: `DashboardComponentSchema.header` and `.globalFilters` now state
  `@objectstack/spec`'s `DashboardSchema` member on both faces, the TypeScript
  interface and the Zod validator (objectui#7759 group A). Both keys are declared
  by the spec, and each face used to refuse something the other accepted.
  
  **`header` (TypeScript interface).** The hand-written restatement is gone. The
  interface inherits the spec's `DashboardHeader` through the same
  `Omit` projection of the spec `Dashboard` type as its other spec-owned keys. Breaking for code
  that builds header actions in TypeScript:
  
  - `actions[].label` is `I18nLabel`: a string or an inline per-locale map. It used
    to be `string`.
  - `actions[].actionUrl` is required. It used to be optional.
  - `actions[].actionType` is the spec's `ActionType` (`url`, `script`, `modal`,
    `flow`, `api` or `form`). It used to be any string.
  
  The validator is unchanged here: it always took the spec's `header`.
  
  **`globalFilters` (Zod validator).** `GlobalFilterSchema` is now the spec's
  `GlobalFilterSchema` by reference, and its local `options` / `optionsFrom`
  restatement is gone. Breaking for documents that relied on the looser validator:
  
  - the bare-string option shorthand (`options: ['EMEA']`) is refused with
    `invalid_type` at `globalFilters.N.options.M`. Write
    `{ "value": "EMEA", "label": "EMEA" }`;
  - an option with no `label` is refused at `globalFilters.N.options.M.label`;
  - an `optionsFrom` with no `labelField` is refused with `invalid_type` at
    `globalFilters.N.optionsFrom.labelField`. Name the value field again if the
    options have no separate label column;
  - an `optionsFrom.filter` must be a filter-condition object. An array is
    refused;
  - an unknown key in a filter is refused with `unrecognized_keys` at
    `globalFilters.N`. It used to be removed without a message.
  
  Widening: an option `label` may now be an inline per-locale map, which the spec
  has always allowed and the filter bar already resolves. The TypeScript type is
  unchanged, because it already bound the spec's `GlobalFilter`. The runtime is
  unchanged too: `@object-ui/core` still converts a STORED bare-string option into
  a pair when it reads the document, and logs a deprecation warning. That
  conversion keeps its own retirement schedule (objectstack#7917).
  
  **`@object-ui/plugin-dashboard`.** Before this change, a header action whose
  `label` was an inline per-locale map crashed the renderer: React reported
  `Objects are not valid as a React child`. The mirror accepted that document.
  `DashboardRenderer` now shows the label in the active language, both as the
  button text and as the fallback for the
  `dashboards.NAME.actions.KEY.label` bundle lookup.
  
  ⚠️ **Dated note, 2026-09-29 — the runtime bare-string lift has since retired —
  objectui#4356.** Later in this same release `@object-ui/core`'s
  `normalizeFilterOptions` stopped converting a STORED bare-string option into a
  pair: a `globalFilters[].options` member that is not a `{ value, label }` object
  now yields no option, a shorthand-only filter resolves with no `options`, and a
  mixed array keeps only its object members; in development a once-per-filter
  `console.warn` names the filter and the dropped members. The objectstack#7917
  retirement window is closed (maintainer, 2026-09-02, verbatim 「objectstack#7917
  不考虑现有数据」). So "The runtime is unchanged too: `@object-ui/core` still
  converts a STORED bare-string option into a pair when it reads the document, and
  logs a deprecation warning" and "That conversion keeps its own retirement
  schedule (objectstack#7917)" above no longer hold; the validator's refusal of
  `options: ['EMEA']` described above is unchanged and now matches the read path.
  `.changeset/retire-options-shorthand-lift-4356.md` (PR objectui#10930) states
  what ships; the text above is kept as the reading of this change.
- fc32921: Fix a dashboard chart widget with a FIELDLESS `count` aggregate plotting nothing
  (objectui#8266).
  
  A widget bound to an object with `aggregate: { function: 'count', groupBy: 'status' }`
  and no `field` — the normal way to author "how many records per status" — rendered an
  empty chart. No error, no empty state: a plot frame with the category ticks drawn and
  not one mark in it, which reads exactly like "this object has no rows yet".
  
  **Cause.** The two dashboard relays (`DashboardGridLayout`, `DashboardRenderer`) each
  built the series binding as `aggregate?.field || (options.yField || 'value')`, which for
  a fieldless count resolves to `'value'`. The rows an object-bound fieldless count
  returns are keyed `'count'` — the alias the engine projects `COUNT(*)` under, pinned
  since framework#3701. A `dataKey` naming a column no row carries plots nothing, and
  neither of the renderer's two guards fires on it: the rows DO carry the category key,
  and the series array is not empty.
  
  **Fix.** `chartMeasureKey` is a new `@object-ui/core` export delegating to
  `chartAggregateValueKey` in `@objectstack/spec/ui` — the contract's own derivation of
  "the value column an object-bound aggregate produces". Both relays now consult it, and
  the row-projection side (`aggregateValueKey` in `@object-ui/plugin-charts`) is routed
  through the same function, so the two halves of the question cannot drift again.
  
  **What moves on screen.** A chart that was blank now draws. Charts that already drew are
  unaffected: a field-bearing aggregate resolves to its raw field under both the old and
  the new reading, and a chart with no `aggregate` at all keeps the author's `yField`.
  One authored key changes meaning: a `yField` written on an object-bound chart that
  ALSO declares an aggregate no longer wins over the aggregate's own column — it named a
  record column that a grouped aggregate never returns, so it plotted nothing before.
  
  **Not fixed here, and out of scope.** The same widget with no `options.xField` is
  refused by the category-axis guard naming `name`, a key the author never wrote (they
  wrote `aggregate.groupBy`). That is the category half of the same relay gap and is
  filed separately.
- 8f9d87a: Fix a dashboard chart widget that declares its category as `aggregate.groupBy` being
  refused for lacking a `name` column (objectui#8269).
  
  A widget bound to an object with `aggregate: { function: 'count', groupBy: 'status' }`
  and no `options.xField` rendered a refusal instead of a chart:
  
  > This chart cannot plot its category axis: no row has a `name` field.
  
  The author wrote `groupBy: 'status'`. Nothing on screen said `groupBy` was the key that
  had been ignored, and `name` appeared nowhere in their metadata — so the diagnostic sent
  them to debug the wrong layer.
  
  **Cause.** The two dashboard relays (`DashboardGridLayout`, `DashboardRenderer`) each
  floored the category binding on a literal — `options.xField || 'name'` — and handed it to
  the `object-chart` node without ever consulting the aggregate that decides it. An
  object-bound aggregate returns one row per group keyed by the raw `groupBy` field, so no
  row carried `name` and the category-axis guard (framework#4033) fired correctly on a
  binding that was already wrong when it arrived.
  
  **Fix.** `chartCategoryKey` is a new `@object-ui/core` export delegating to
  `chartAggregateCategoryKey` in `@objectstack/spec/ui` — the contract's own derivation of
  "the category column an object-bound aggregate produces", and the published sibling of the
  `chartAggregateValueKey` that objectui#8266 adopted for the measure axis. Both relays now
  consult it for the object-provider branch.
  
  **What moves on screen.** A widget that rendered a refusal now draws. Measured through
  `ChartRenderer` at 480x320 over the rows a fieldless count returns
  (`[{status:'open',count:2},{status:'paid',count:5}]`): the composed binding went from
  `xAxisKey: 'name'` — a `missing-category-key` refusal, 0 marks — to `xAxisKey: 'status'`,
  1 series and 2 marks with the category ticks drawn.
  
  **Unaffected.** A chart with no `aggregate` at all keeps the author's `xField` (its rows
  are raw records, so that key is the right one), an UNGROUPED aggregate keeps it too (it
  returns a single row with no category column), and the authored-literal-rows branch — the
  `chart` node composed after the object-provider check fails — keeps its floor unchanged.
  One authored key changes meaning, exactly as objectui#8266's `yField` did: an `xField`
  written on an object-bound chart that ALSO declares a `groupBy` no longer wins over the
  aggregate's own column — it named a record column a grouped aggregate never returns, so it
  produced the same refusal before.
- f4abff4: `@object-ui/layout` and `@object-ui/plugin-dashboard` no longer install a React of their
  own. `react` moves from `dependencies` to `devDependencies` at the same pin (`19.2.8`);
  `peerDependencies` is untouched, so both packages still ask their host for
  `^18.0.0 || ^19.0.0` (objectui#8303).
  
  Both manifests were making two contradictory statements at once: asking the host for React
  as a peer, and pinning an exact React 19 of their own. The peer range is the one a consumer
  reads; the pin is the one their installer acts on. A consumer on React 18 therefore
  satisfied the peer range and **still** got a second, pinned React 19 pulled into their
  graph on these two packages' account. Two React copies in one tree is the classic cause of
  `Invalid hook call`, and the failure is not at install time — it is at first render, in the
  consumer's own component, with nothing pointing back at these manifests.
  
  Re-measured on `origin/main` at `348725a7c` across all four `pnpm-workspace.yaml` globs
  (46 packages), rather than inherited from the card:
  
      declares a react peer AND pins react in dependencies    2   layout, plugin-dashboard
      declares a react-dom peer AND pins it in dependencies    0   (objectui#8198 took that half)
      pins react in dependencies with NO react peer            5   runner, site, 3 examples
  
  The last row is the control that keeps the fix narrow. Those five are applications that
  supply React rather than libraries that ask for it: one statement, not two, and correctly
  untouched. Against the 20+ sibling libraries the two packages fixed here were the only
  outliers, so this converges on the existing house shape — `app-shell`, `auth`,
  `collaboration`, `i18n`, `mobile` and `permissions` already carry `react` in
  `devDependencies` at exactly this pin.
  
  `scripts/__tests__/react-peer-range-norm-3741.test.ts` gains the invariant so a regression
  goes red rather than being re-found by a consumer. That file already owns React manifest
  norms across the fixed version group, already walks the workspace globs, and already
  governs `react` + `react-dom`, so this is a second assertion on an existing guard rather
  than a new one. It asserts the CONTRADICTION, not "React in `dependencies`" — widening it
  further would go red on the five applications above for doing the right thing.
  
  Two gates are green on this shape by construction and neither green was a reading of it.
  `check:unused-deps` asks whether a declared runtime dependency has a consumer, and `react`
  is imported by both packages — which is exactly why objectui#8198 could see and remove the
  `react-dom` half here and could not see this one. `check-changeset-presence.mjs` reads an
  eight-field allowlist that includes `peerDependencies` and deliberately excludes
  `dependencies`; its own docblock states the trade ("a runtime dependency bump can be just
  as user-visible as any of the eight, and this gate still does not see it"). This changeset
  is therefore owed by the house rule, not demanded by the gate.
- 1f5a644: `DashboardGridLayout` and `DashboardRenderer` now share one auto-refresh timer
  (objectui#8820).
  
  Each surface used to carry its own copy of the auto-refresh logic: the
  refreshing indicator, the handler behind the "Refresh All" button, and the
  interval that reads `refreshIntervalSeconds`. The two copies were identical in
  logic. They are now one internal hook, `useDashboardAutoRefresh`, that both
  surfaces call, so the authored period is read in one place.
  
  Behaviour is unchanged. The timer runs only when the host passes `onRefresh`
  and `refreshIntervalSeconds` is greater than zero; it is cleared when the
  dashboard unmounts and re-armed when the period changes.
  
  A new test mounts both surfaces and counts `onRefresh` calls under fake timers,
  so a timer that stops firing on either surface fails a test.
- 5b6deed: A client i18n bundle sub-caption now reaches a DATASET-BOUND KPI tile
  (objectui#8889).
  
  `{ns}.dashboards.{dash}.widgets.{id}.subCaption` had two consumers and only one
  of them worked on a dataset-bound widget. objectui#7293 taught `DatasetWidget`
  to render the AUTHORED value (`widget.options.description`), which also carried
  the server path — `translateDashboard` overlays the resolved translation onto
  that very key, so a platform-served dashboard arrived pre-translated. But the
  limb where a bundle entry OVERRIDES the authored value needs the dashboard name,
  and neither dispatch site handed the component anything but `widget` and
  `dataSource`.
  
  The visible effect: a dashboard loaded from an app bundle, whose sub-caption was
  written only in the i18n bundle and not as `options.description`, rendered
  nothing on a dataset-bound tile — a shape the field's own documentation calls
  legitimate ("A translation with no authored counterpart is legitimate and
  matches the server"). A tile that declared both rendered the untranslated
  authored string instead of the translation.
  
  The resolution now happens once, in a new `useWidgetSubCaption` hook, and BOTH
  dashboard surfaces (`DashboardRenderer` and `DashboardGridLayout` — both route a
  dataset-bound widget to the same component, objectui#4614) pass the resolved
  answer down. One decision point, because the field's invariant is that its two
  channels can never disagree.
  
  **No behaviour changes for a tile that declares no bundle entry.** The authored
  limb is untouched, an inline per-locale map still collapses through the same
  `pickLocalized` seam, and a tile with neither channel still grows no caption
  node at all. `DatasetWidget` rendered outside a dashboard surface resolves the
  authored limb for itself exactly as before.
  
  `@object-ui/sdui-parser` is touched in the same change but releases nothing new: the
  renderer-consumed-keys census watches `plugin-dashboard`'s source text from inside that
  package, so moving the sub-caption read moved its evidence anchor. Only the census test
  and one prose paragraph in the census module's header changed there — no runtime
  behaviour, no key set, no diagnostic.
- db0e9d3: fix(plugin-dashboard): a dimensionless `column` / `horizontal-bar` draws every measure; the dropped-measure warning speaks whenever the widget's own branch leaves a declared measure off the screen; the widget panel stops offering a measure the widget door refuses (objectui#8894)
  
  **`column` and `horizontal-bar` draw every measure of a dimensionless widget.** They are
  the bar family in another orientation, so the spec's "the chart families render one mark
  per measure" covers them, and they now take the same measure transposition `bar` took in
  objectui#11261: one mark per measure, the measures' labels along the bottom on a `column`
  and down the side on a `horizontal-bar`. Before, a `horizontal-bar` over revenue, cost and
  margin with no dimension rendered as a one-number tile showing revenue alone. A
  single-measure dimensionless widget keeps the tile, as on every type.
  
  **The dropped-measure warning fires on what the widget's own branch does not render.**
  `DatasetWidget` derives the measures it renders once, from its branch decision, and both
  the tile and the console warning read that derivation; the warning speaks when a declared
  measure is not among them, never from a list of types. Two shapes take the tile with
  several measures: a metric-family tile stored before `@objectstack/spec` 17.5.0 refused
  that shape at its door, and a dimensionless widget of a type the spec gives no rendering
  of several measures (`pie`, `donut`, `funnel`, `scatter`, `radar`, `treemap`, `sankey`),
  which takes the tile until the spec refuses that shape too. The warning is a diagnostic:
  it names the widget, the measures it renders and the ones it queried and never displayed,
  and points to the `replacement` of the spec's ADR-0087 entry
  `dashboard-widget-metric-family-multi-measure-refused`. It names no widget types and
  gives no advice of its own. A table, a chart that draws every measure and a
  single-measure tile stay silent. A dimensioned `pie`, `donut`, `funnel`, `treemap` or
  `sankey` with several measures draws only the first, and the warning names the measures
  it drops there too (objectui#11417).
  
  **`WidgetConfigPanel`'s measure picker follows the widget door.** It asks objectui's
  `DashboardWidgetSchema` (which re-attaches the spec's own measure check) instead of
  carrying a list of types: when one more measure would be refused, as on any
  metric-family widget that already has one, the add control is not offered; when the
  widget's measures are already refused (a stored document, or a type switched under
  them), the door's own message is shown under them at once rather than at publish. Every
  other widget type keeps offering further measures exactly as before.
- 0c5cf8b: A dataset-bound metric tile now warns when it drops measures it was told to show
  (objectui#8894).
  
  Declaring three measures on a `metric` / `kpi` / `gauge` / `solid-gauge` / `bullet`
  widget was legal until `@objectstack/spec` 17.5.0, which refuses a second measure on
  that family at its door; a document stored before then still reaches the tile. So does
  a widget with no dimensions whose type does not render several measures. The query
  runs every declared measure, and `DatasetWidget`'s tile rendered the first and stopped
  there in silence: no warning, no console message, no visual tell. A tile answering a
  narrower question than its metadata asked read as a finished product, which is the
  hard part of the defect — not the numbers that never appeared. That is the ADR-0049
  declared-but-unenforced shape, closed here the same way `warnSuppressedListNav`
  (ADR-0047, objectui#2338) closes it for a suppressed list-view control.
  
  **Nothing renders differently on the tile.** Its markup is byte-for-byte what it was,
  the measures after the first are still dropped, and a tile declaring exactly one
  measure says nothing at all. Rendering `values[1..]` on a tile is not part of this
  change: ruling D on objectui#8894 judged the protocol wrong for the metric family and
  narrowed the spec instead.
  
  The warning names the widget, its dataset, the measures it renders and each measure
  it queried and never displayed, and points to the spec's ADR-0087 replacement for a
  one-number tile with several measures. Its wording is deliberate: the dropped
  measures are **queried and then never displayed**, not "ignored". They are computed
  by the server, they join the widget's refetch signature, and `options.sortBy` accepts
  any of them — which on a `metric`-typed widget that also declares dimensions decides
  which row is read. Only the display drops them.
- 0ab1de2: An authored drill `columns` whitelist no longer degrades the headers of the table it
  narrows (objectui#9000).
  
  `ObjectDataTable` derives its column headers on two branches of one memo, and both call
  the same `fieldLabel` lookup. Only the fallback differed: the auto-derived branch fell
  back to the humanized field key, the explicit-whitelist branch fell back to whatever
  `header` the caller supplied. Both drill callers build `{ accessorKey: c, header: c }`
  out of a `drillDown.columns` string list, so that fallback was the raw field key — and
  with no bundle entry to resolve, which is the ordinary case in a drill, authoring
  `columns` rendered `close_date` where the same table without a whitelist rendered
  `Close Date`. The more deliberate configuration produced the less finished table.
  
  The whitelist branch now falls back to the same humanized key the auto-derived branch
  uses. **Visible change:** a drill-through list configured with `drillDown.columns` (the
  pivot, metric and chart drill surfaces) renders humanized headers where it previously
  rendered raw field names. Nothing else about the whitelist changes — it still narrows
  the table to exactly the listed columns, in the listed order.
  
  The fallback is **conditional**, and deliberately so: it fires only where the column
  carries no display text, or carries the raw field key itself. An author-written label —
  `{ accessorKey, header }` or the spec-canonical `{ field, label }`, both of which
  `normalizeColumns` resolves onto the same key, and both of which `DashboardRenderer`
  forwards here verbatim from an authored widget — is left exactly as authored. A
  translated bundle entry still wins over both, unchanged.
- 526fc11: `object-metric` refuses `drillDown.filter` and `drillDown.mode` on its prop type (objectui#9002)
  
  Refused at the TypeScript door only. A stored JSON metric config carrying either key is
  still accepted and ignored at render, as it was before: no runtime validator in this
  repository reads the members of an `object-metric` `drillDown`.
  
  Neither key ever had a read site on a metric. A metric is one aggregated number, so it has
  no clicked point for a drill `filter` to interpolate `${event.*}` against, and no row for
  `mode` to open as a record. Its drilled list is always scoped by the block's own `filter`,
  which is the registration's promise that the number and the records behind it agree. Both
  keys still type-checked on the widget's `drillDown` prop and then did nothing, with no
  diagnostic.
  
  - `@object-ui/types` adds `ObjectMetricDrillDownConfig`, published on the root entry
    `@object-ui/types` and on the `@object-ui/types/data-display` subpath: `DrillDownConfig`
    with `filter?: never` and
    `mode?: never` tombstones whose docblocks name the blocks that do read each key
    (`object-chart` and `object-pivot` for `filter`, `object-data-table` for `mode`). The
    shared `DrillDownConfig` is unchanged and keeps both keys for those blocks.
  - `@object-ui/plugin-dashboard` types `ObjectMetricWidget`'s `drillDown` prop with it, and the
    `object-metric` registration's `drillDown` description now says in one sentence that the
    two keys do not apply to a metric and where they do.
  
  TSX code that passes `filter` or `mode` inside `ObjectMetricWidget`'s `drillDown` now fails
  to compile. Delete the key: the drilled list was already scoped by the metric's own
  `filter`, and nothing read `mode`. Runtime behaviour is unchanged.
- 9b8bb84: Compose an `ObjectPivotTable` drill-down filter instead of spreading it, so the pivot's own
  filter survives into the drilled query for BOTH dialects it reads (objectui#9024).
  
  **The defect.** The drill seam composed the pivot's filter with the click context by spreading
  the first into an object literal — the identical statement objectui#8944 removed from
  `ObjectChart` one block over. Spreading an array yields index keys, so a pivot scoped by
  `[['region','=','emea']]` drilled as `{ '0': ['region','=','emea'], stage: 'won', source: 'web' }`
  — the pivot's conditions replaced by a stray index key. Nothing errored; the drawer opened and
  looked right. Measured at the two sinks: the URL writer skips a bare array comparand, so the list
  landed scoped by the clicked cell ALONE (the superset), and the in-memory matcher refuses that
  comparand and returns nothing at all. Neither carries the pivot's own conditions.
  
  **Direction of the failure.** The pivot's filter is what narrows. Dropping it made the drilled
  list a **superset** — it showed records the pivot itself was scoped to exclude.
  
  **Why the array arm is reachable here.** `PivotTableSchema` declares no `filter` at all (the
  type that admits the value is a local props-intersection `filter?: any`), so nothing refuses the
  array form — and it is not only a hand author who can produce it. `object-pivot`'s registry entry
  advertises `{ name: 'filter', type: 'array' }` in its designer inputs, and `ElementDataSourceGate`
  writes the array arm mechanically: binding a pivot the way the spec documents
  (`dataSource: { object, view }`) sets `schema.filter` to `mergeFilterNodes(schema.filter,
  view.filter)`, an ObjectQL AST node, for every saved view that carries a filter. So the pre-fix
  drill dropped the scope of every view-bound pivot, not just of a pivot whose author happened to
  pick the array spelling.
  
  **The fix.** `composeDrillFilter` (`@object-ui/core`, added by objectui#8944) already names and
  applies the rule — `widget.filter` conjoined with `drill.filter`, via the repo's single filter
  sink `mergeFilterNodes` — and lowers the result back to the object dialect both of this widget's
  drill sinks take. Routing this site through it replaces the local spread with the shared answer
  rather than deriving a second one.
  
  **Compatibility.** The drilled ROW SET is unchanged wherever it was already correct, which is the
  oracle this change is measured by. The composed VALUE can change shape: a pivot cell click derives
  two conditions (row field and column field), which are themselves a conjunction, so a pivot with no
  filter of its own now drills by `{ $and: [{ stage: 'won' }, { source: 'web' }] }` where the spread
  produced one flat object. Every sink accepts both — `$filter` takes `$and`, and
  `serializeDrillFilterParams` flattens nested `$and` into the same `filter[...]` params it always
  wrote (pinned since objectui#8944). When neither source carries anything the seam now answers
  `undefined` rather than `{}`; `DrillDownDrawer.filter` is optional, so the drilled list is unscoped
  either way.
- 5e9b502: Fix `DashboardGridLayout` composing chart series with no `label` at all
  (objectui#9172), so a grid-laid-out dashboard legended a measure like
  `close_date` under the raw field key while the read-only `DashboardRenderer`
  relay legended the same widget "Close Date". The three-arm label decision
  (synthetic aggregate name / bundle-or-humanized field label) is now
  `composeSeriesLabel` (`packages/plugin-dashboard/src/utils.ts`), a single
  authority both relays call, rather than a second copy of the logic.
- a78cd37: Dates and numbers across the console and the plugins format in the session's
  display locale instead of the machine's (objectui#9909).
  
  Every one of these faces handed `Intl` — directly, or through a formatter called
  without one — either no locale tag or an explicit `undefined`, which is not "the
  user's locale": it is the locale of the machine the browser runs on, which is
  neither of this repository's two locale channels.
  A German or Spanish session therefore read, beside a translated label, a date or
  an amount grouped and decimal-marked the machine's way — and an amount with
  inverted separators does not read as unformatted, it reads as a different
  number. They now go through `useDisplayLocale()` (tenant regional default, then
  the active UI language, then `'en'`), and a plain helper takes that tag from its
  caller. The surfaces:
  
  - **`@object-ui/fields`** — `GridField`'s numeric and currency cells (list mode
    and computed columns) and both total cells. The same cell helper's date branch
    already used the display locale, so a single grid row read two conventions at
    once.
  - **`@object-ui/plugin-charts`** — ISO-date x-axis ticks, compact y-axis ticks,
    the single-value face, spec `format` strings and the tooltip value.
  - **`@object-ui/app-shell`** — the organization invitations, members and
    accept-invitation dates; marketplace version dates; the AI conversation row's
    older-than-a-week date and its tooltip; the build-debug token count; the
    record approvals timeline; and the metadata-admin audit, history, external
    datasource snapshot, schema-browser row estimate, flow-run start and job
    next-fire faces. The audit, history and flow-run panels format these in the
    DISPLAY locale, not in the `locale` prop they take for their UI strings
    (`AuditPanel` defaults that prop to `'en-US'`; `HistoryPanel` and
    `FlowRunsPanel` leave it optional).
  - **`@object-ui/console`** — the approvals inbox's timestamp tooltips, amounts
    and payload summary; the audit log's timestamp column; the flow runs table and
    its run detail.
  - **`@object-ui/components`** — the export dialog's record counts and the debug
    panel's event times.
  - **`@object-ui/plugin-form`** — the analytics submission count, the
    master-detail subtotal / tax / total stack and the edit-conflict dialog's
    "their save" time.
  - **`@object-ui/plugin-chatbot`** — the approvals inbox's past-30-days date and
    the times stamped on local-mode chat messages (the user's and the
    auto-response).
  - **`@object-ui/plugin-dashboard`** — the record-count badge, and the currency
    and date-format branches of `renderFieldValue`, which was handed the display
    locale and spent it only on its percent branch.
  - **`@object-ui/plugin-grid`** — the record-detail panel's inferred currency
    value and the mobile card's amount line, siblings of date cells already on the
    display locale.
  - **`@object-ui/plugin-designer`** — `VersionHistory`'s version times.
  
  A host that mounts one of the components that newly read the display locale with
  NO `I18nProvider` now gets react-i18next's once-per-module `NO_I18NEXT_INSTANCE`
  notice in the console on the first such mount; the faces still render, in the
  channel's `'en'` last resort, and mounting an `I18nProvider` (as the console
  does) avoids the notice.
  
  **Additive API** (nothing that compiled before stops compiling):
  
  - `@object-ui/types`: `ValidationContext` gains an optional `locale`. At this
    change, the `@object-ui/core` validation engine prints the `date_min` /
    `date_max` bound in it; omitted, `Intl` follows the runtime default, as
    `formatDisplayNumber` already declares for a caller with no locale in hand.
  
    ⚠️ **Dated note, 2026-09-25 — that engine (`ValidationEngine`) is removed from
    `@object-ui/core` by a later change; `ValidationContext.locale` stays declared in
    `@object-ui/types`, and at that change nothing in `@object-ui/core` reads it —
    objectui#7659.**
  
    ⚠️ **Dated note, 2026-09-27 — `ValidationContext` itself is removed from
    `@object-ui/types` by a later change, with the rest of the Phase 3.5
    validation types it belonged to, so the `locale` member this entry adds no
    longer exists — objectui#10719.**
  - `@object-ui/plugin-report`: `exportReport`, `exportAsHTML` and `exportAsPDF`
    take a trailing optional `locale` for the exported file's "Generated:" time,
    and `LiveExportOptions` gains an optional `locale` that `exportWithLiveData`
    forwards. Omitted, the time uses the display channel's own last resort
    (`'en'`), never the machine's locale. `ReportViewer` passes the session's
    display locale. The locale is deliberately NOT a `ReportExportConfig` member:
    that type is authored report metadata, and a display locale belongs to the
    session.
  
  **One census, repository-wide.** `plugin-detail`'s machine-locale census pin
  (objectui#9786) is now a single test, `machineLocaleCensus-9909.test.ts` in
  `@object-ui/i18n`, covering every workspace package whose manifest depends on
  `@object-ui/i18n`. It refuses any call site that passes nothing, `undefined`,
  the `'default'` pseudo-tag (a subtag no locale data answers, so `Intl` resolves
  it to the machine's locale) or a hard-coded tag, unless the site is declared
  with its reason — for example the `catch` fallback for a tag `Intl` itself
  rejected, or an ISO formatter feeding `<input type="date">`. Each declared site
  is counted exactly, so deleting one without its entry is refused too. The
  per-package pin it replaces is deleted. The runtime tripwire that observes the
  argument each locale-taking call (`Intl` constructors, `Date` and `Number`
  `toLocale*`) actually receives moved into the private `@object-ui/test-support`
  package, and every surface above is pinned with it: the same data under two
  declared locales must render differently, NO locale-taking call may receive the
  machine's locale (nothing, `undefined` or `'default'`), and the surface's own
  calls must receive the declared tag. A call carrying another declared tag, such
  as the `'en'` of the session's UI language, is tolerated by design: only the
  machine's locale is the defect.
- 3d79455: `plugin-dashboard`'s two private copies of the reference-bearing field family now
  read `@object-ui/core`'s published `EXPANDABLE_FIELD_TYPES` instead of restating
  it — `LOOKUP_TYPES` in `recordFields.tsx` and the inline disjunction inside
  `computeLookupExpand` in `ObjectDataTable.tsx`. Both carry the identity pin the
  already-converged consumers carry, so a member-identical private copy fails
  rather than quietly re-forking the table.
  
  Two behaviour changes on the dashboard table's `$expand`, in opposite directions:
  
  - **A `tree` column is now expanded.** A self-referencing hierarchy field is
    reference-bearing and a member of the shared family, so its cell renders the
    parent record's display name instead of a bare id — the same treatment the form
    and grid roads already gave it.
  - **A `reference`-typed column is no longer expanded.** Measured before removing
    it: `reference` is absent from `@objectstack/spec`'s closed `FieldType`
    vocabulary and is refused by `FieldSchema.safeParse`, so no spec-compliant
    object schema can declare a field whose stored type is `reference`. Dropping it
    is a no-op on real data; the spelling is a legacy dialect alias on the
    action-param surface, folded to `lookup` before any field-type data is read.
  
  `EXPANDABLE_FIELD_TYPES` itself is unchanged — the measurement did not license
  widening a published shared set.
- cc5de5c: `DashboardRenderer` no longer emits an empty dashboard header wrapper. The
  wrapper used to render whenever `header` was declared, while each of its
  children — title, description, actions — was additionally suppressible. With
  the console page chrome present (`hideHeaderText`, set because the chrome
  already renders the dashboard's title and description) and no `header.actions`,
  every child evaluated falsy and the DOM still received
  `<div class="col-span-full mb-4"></div>`: zero children, yet a full grid row
  (measured 64px) plus `mb-4` of dead band above the filter bar, on every console
  dashboard page (objectui#5812, measured on HotCRM 17.1.0).
  
  The three children are now computed first and the wrapper renders only if one
  of them survives. Nothing else changes: a standalone embed (no chrome) renders
  title and description exactly as before, and declared `header.actions` keep the
  wrapper alive even under the chrome, since the chrome renders text only. Authors
  needed this — dropping `header` from the metadata to reclaim the pixels would
  have cost the standalone embed its title, which is what `header` is for.
- 84d2e98: `DashboardRenderer` drops the unreachable `DatasetWidget` fork from its self-contained
  (card-less) branch, leaving that branch to render `SchemaRenderer` unconditionally
  (objectui#4620).
  
  `isSelfContained` is defined as `widget.type === 'metric' && !datasetBound`, and the
  `isSelfContained` arm of `renderedNode` then forked on `datasetBound` a second time. The
  `datasetBound` side of that inner fork could never execute: reaching it required
  `isSelfContained` to be true, which requires `!datasetBound`. Behaviour is unchanged —
  the removed arm never ran, and the reachable fork in the Card branch (the one that gives
  a dataset-bound metric its title and border chrome) is untouched.
  
  The cost was to readers, not to users: the shape read as "both branches handle
  dataset-bound widgets" when only one can, and a previous PR mirroring this fork onto
  `DashboardGridLayout` had to pay for the reachability argument before it could decline to
  copy the dead limb. A comment now names the invariant in place so the arm is not re-added.
- f24195a: `ObjectDataTable` and `ObjectPivotTable` now use a module-scope frozen empty for
  "no rows yet" instead of a fresh array literal per render (objectui#4629).
  
  Both spelled the resolved row list as `Array.isArray(rawData) ? rawData : []`, so
  whenever `rawData` was a truthy non-array — a provider-config `data`, or a `bind`
  path that resolves to an object — the fallback produced a NEW array identity on
  every render. In `ObjectDataTable` that value keys the `derivedColumns` memo, so
  every column was re-derived (`buildFieldMeta`, a fresh `cell` closure, the
  `isSystemField` pass, the `fieldLabel` lookups) and then discarded by the
  `finalData.length === 0` early return. In `ObjectPivotTable` the value is handed
  straight to `PivotTable`, where it keys the cross-tabulation memo, so the pivot
  rebuilt its row/column sets, bucket map and totals on every render over no rows
  at all.
  
  Nothing rendered wrong before or after; this is wasted work in the empty window,
  plus the live `react-hooks/exhaustive-deps` warning the conditional raised. It is
  the same module-scope frozen empty `data-table.tsx` adopted for its own
  `EMPTY_ROWS` (objectui#4618), applied to the `provider: 'object'` siblings.
- 56f4e34: A dashboard table's auto-derived column headers spell a field key the same way every other path in the `table` widget family does.
  
  `ObjectDataTable` derives headers on two paths — from the author's declared
  `columns`, and from the object schema when no columns were declared. The
  declared path (and the static `data-table` half of the same widget family)
  already used `humanizeFieldKey`, whose docstring names it "the single home for
  the convention, because both halves of the `table` widget family need it and
  they must agree". The auto-derived path carried a third, inline spelling that
  split camelCase but never turned `_` into a space, so it left a raw underscore
  on screen. Measured over the same object's columns:
  
  ```
  path                                     close_date    needs_analysis
  object-bound, AUTO-DERIVED   (before)    Close_date    Needs_analysis
  object-bound, AUTO-DERIVED   (after)     Close Date    Needs Analysis
  object-bound, DECLARED columns           Close Date    Needs Analysis
  static `data-table`, no columns          Close Date    Needs Analysis
  ```
  
  One dashboard can hold all three widgets over one object, so a single field key
  rendered under two spellings — the defect class this change rules out. The odd
  path adopts the shared convention rather than the convention gaining a fourth
  dialect. camelCase keys are unaffected (`unitPrice` read `Unit Price` before and
  after — the coincidence that kept the snake_case divergence unnoticed), and a
  translated header still wins: only the fallback handed to `fieldLabel` changed.
  
  Dimension MEMBER labels are untouched by this. The same card reported dashboard
  members rendering a prettified enum instead of the picklist's translated label,
  measured on 17.1.0; re-measured on this branch it no longer reproduces — the
  analytics label net shipped in 17.5.0 routes every non-metric dataset dimension
  through the field's declared options and the locale bundle. That behaviour had
  no test stated in the card's terms and now has one, over the four dashboards the
  card measured, including the property that a bar axis and a pivot header cannot
  disagree about one stored value.
- b9cefe6: One field key now renders under one spelling across a dashboard drill chain: the record drawer and the chart series label both derive their display string with `humanizeFieldKey`, the single home for the KEY convention (objectui#9055).
  
  **The record drawer, on the same click.** `RecordDetailDrawer` built its field label from a fourth inline spelling that upper-cased only the FIRST word. `ObjectDataTable`'s drill list is drill-to-record by default and the record it opens is this drawer, so one click moved from a column headed `Close Date` to a field labelled `Close date` — same key, same widget, one uninterrupted interaction. Measured on the rendered DOM of one chain, before the fix: headers `Close Date · Needs Analysis · Unit Price · Amount` against drawer labels `Close date · Needs analysis · Unit Price · Amount`. camelCase agreed under both spellings, which is why it went unnoticed.
  
  **The chart series label, on two of its three arms.** `resolveSeriesLabel` in `DashboardRenderer` handed back the RAW field key twice: as `fieldLabel`'s fallback on the object-bound arm, and outright on the arm every static-data chart takes. A chart grouped on `close_date` legended it `close_date` while the table widget beside it headed that column `Close Date`. The static-data arm is not named by the card; it is the same defect reached through the other call site, and it is fixed here rather than left for a follow-up. The synthetic-key arm — a count aggregation with no real field, which resolves an i18n'd aggregate name (Count / 计数) — is a different vocabulary and is deliberately untouched.
  
  The i18n wrapper is unchanged everywhere: a bundle entry still wins and the derived spelling is only its fallback, and the `objectName` guards are as they were. No published export, schema key or registry entry moves. The KEY prefixer stays distinct from `humanizeLabel`, the VALUE prefixer in `@object-ui/core` — converging those two is a separate decision its own docblock already reserves for its own card.
- fb336df: Move `lucide-react` from `^1.31.0` to `^1.43.0` in every package that declares it, and
  repair what the jump breaks, so icons resolved from a STRING keep drawing a glyph.
  
  Measured once against the installed 1.43.0 artifact when this change was made; nothing in
  the repository re-derives these readings. Across the jump lucide removes no runtime export,
  no public type name and no `lucide-react/dynamic.mjs` name, and every name this repository
  imports from `lucide-react` resolves. Exactly one key leaves the runtime `icons` record:
  `Trash2`, retired in favour of `trash`.
  
  What a user sees change:
  
  - Icons the lazy icon seam draws (`resolveIcon`, objectui#9251) get their path data again.
    lucide 1.43.0 icon modules export their path data inside `__iconData` and no longer
    export `__iconNode`; the seam now reads both. Reading only `__iconNode` against 1.43.0
    leaves every such glyph an empty box, with nothing thrown or logged.
  - `DetailView`'s delete action and three schema-catalog examples spell their icon
    `trash`, not `trash-2`, so they keep resolving. The glyph is unchanged: 1.43.0's `trash`
    path data is byte-identical to the `trash-2` path data of 1.31.0 and 1.35.0. Anything
    that already authored `trash` now draws that same artwork, because lucide moved it under
    the `trash` name; a few other glyphs were also redrawn upstream.
  - Icons imported as COMPONENTS carry lucide 1.43.0's own classes: one class per declared
    alias (a spinner renders `class="lucide lucide-loader-circle lucide-loader-2 ..."`), and
    no longer the class lucide used to derive from the PascalCase key where that differs
    (`ArrowDown01` no longer carries `lucide-arrow-down01`). The canonical
    `lucide-<icon name>` class is still there, so a `.lucide-loader-circle` selector still
    matches.
  - Icons resolved from a STRING through the seam keep the classes they had: `lucide`, the
    canonical `lucide-<icon name>` class and the key-derived class. They do not carry
    lucide's per-alias classes. That is a maintainer ruling (objectui#8941, option C): the
    alias list lives only inside each lazily loaded icon module, and it was not moved into
    the eager name list. A selector that targets an alias class matches a component-imported
    icon and not a string-resolved one. This also dates the example in the objectui#9251
    entry: `trash-2` no longer resolves as a string, so no seam-drawn glyph carries
    `lucide-trash2 lucide-trash-2`; a digit-bearing name that still resolves, such as
    `arrow-down-0-1`, carries `lucide-arrow-down01 lucide-arrow-down-0-1`.
- 84d70bb: `ObjectPivotTable` now depends on the `fieldLabel` / `fieldOptionLabel`
  resolvers directly instead of holding them behind refs, so a pivot re-derives
  its header and option labels when the resolver genuinely changes
  (objectui#5625).
  
  The refs existed for a reason that no longer holds. `useSafeFieldLabel()`
  returned a fresh object on every render outside an i18next provider, so a direct
  dependency would have re-run the metadata-derivation effect on every render —
  and that effect ends in `setFieldLabelMaps` / `setFieldNameLabels` with freshly
  built objects, so each run scheduled the next one: an unbounded derive loop.
  `ObjectPivotTable` worked around that locally with `fieldLabelRef` /
  `fieldOptionLabelRef` plus a `useEffect` keeping them current.
  `useObjectLabel`'s memo now holds with or without an i18next instance bound
  (objectui#5564), so both resolvers have a stable identity on both paths and the
  indirection buys nothing.
  
  It did cost something, and that is the user-visible half: a ref-hidden
  dependency meant the derivation did NOT re-run when the resolver changed. A
  pivot mounted before its `I18nProvider`, or rendered across a language switch,
  kept showing its top-left header label and its select-option cell labels as
  resolved by the old resolver — until some unrelated dependency (the data source,
  the object name) happened to move. It now re-derives once on that transition and
  renders in the active language.
  
  This is the same removal objectui#5587 made in `ObjectChart`, one package over.
  
  Pinned by `ObjectPivotTable.i18nResolverDeps.test.tsx`, which counts derivations
  across forced re-renders both outside and inside a provider, checks that the two
  derived state maps settle, and asserts the language-switch re-derivation.
  Reverting `useObjectLabel.ts` to its pre-objectui#5585 state turns the
  no-provider case red (derivations in the dozens instead of 1), so the removal is
  pinned to the fix that unlocked it rather than to a comment.
- f1c27f0: Dashboard record fields: percent columns now render through the one percent
  scaling decision instead of a second, drifted copy of it.
  
  `renderFieldValue`'s `%`-format branch normalised the value itself before
  calling `formatPercent` (`const normalized = value > 1 ? value / 100 : value`,
  then `normalized * 100`). `formatPercent` already applies `percentDisplayValue`,
  which `@object-ui/core` documents as the single source of truth for percent
  display scaling, so the branch was re-deciding what core owns — and its copy had
  drifted from it in three measured ways:
  
  - `(value / 100) * 100` is not value-preserving in binary floating point,
    re-introducing one call frame upstream the round trip that was removed from
    inside `formatPercent`. On the 0.001-step grid to 200, 19,978 of 199,000
    values change bit pattern and 1,108 rendered strings move, every one a
    last-digit off-by-one: a stored `1.605` rendered `1.60%` where half-up is
    `1.61%`.
  - A stored fraction below `0.01` was scaled twice — the local `* 100` put it
    back under 1, so core's fraction arm scaled it again. `0.005` (0.5%) rendered
    `50.00%`.
  - The local test was `value > 1` rather than core's symmetric `|value| < 1`, so
    a negative already in percentage points took the fraction arm: `-5` rendered
    `-500.00%`.
  
  The branch now hands the raw stored value to `formatPercent` — the identical
  call the list-view percent cell already makes for an ordinary percent column —
  so a percent reads the same as a record field, as a grid cell and as a dashboard
  measure. Output moves where it was wrong: values at or above 1 whose round trip
  lost a digit, fractions below `0.01`, negatives at or below `-1`, and exactly
  `1`, which is one percentage point by core's convention and now renders
  `1.00%` at two decimals, where the local `value > 1` test had made it
  `100.00%`.
  
  ⚠️ **Dated note, 2026-10-02 — the magnitude guess is retired in this same release — objectui#11475.**
  Later in this same release `percentDisplayValue` (`@object-ui/core`) stopped
  inferring a percentage's storage from the value: it takes the storage as a
  required argument, and every percent face passes the storage the field
  declares (`percentScaleOf` in `@objectstack/spec/data`: a fraction unless the
  field declares a `max` above 1). So exactly `1` on a `percent` field that declares no `max` renders `100.00%`,
  one on a field declaring `max: 100` renders `1.00%`, and a non-percent field
  with a `%` pattern reads its value as a fraction, numeral's own reading. The rest of this entry is kept as the reading of this change.
- 0ccbdc1: `PivotTable` no longer re-runs its cross-tabulation memo on every render when it
  has no rows (objectui#5562).
  
  The component spelled the empty array twice — as the destructuring default for
  `schema.data` and as the `Array.isArray` fallback that keeps a provider-config
  object out of iteration — so a schema declaring no `data` key, or one whose
  `data` is a provider config rather than rows, produced a fresh array identity on
  every render. That value is the first entry of the memo's dependency list, so
  the memo rebuilt its two ordered key sets, its `bucket[row][col]` map, the
  aggregated matrix and the row/column/grand totals on every render, over nothing.
  Both spellings now resolve to one module-scope frozen empty, so "no rows" is a
  stable value and the memo holds.
  
  Wasted work only: the churn feeds a memo rather than a `setState`, and
  `PivotTable` holds no prop-to-state sync, so nothing rendered wrong and no
  render loop was possible. The identical fix landed for `data-table` in
  objectui#4618 and for `ObjectPivotTable` in objectui#4629; this closes the
  direct-use path those two did not cover, where `DashboardRenderer` and
  `DashboardGridLayout` construct pivot schemas without `ObjectPivotTable` in the
  chain.
- 6c6cee7: A RETIRED field-type spelling is now refused — out loud, once — by every
  field-type predicate in the renderer, not just by the widget road
  (objectui#4914, maintainer ruling B of 2026-08-18).
  
  `@object-ui/fields` exports a single `isRetiredFieldType(t)` gate, and it runs
  ahead of six predicate faces that previously granted a retired spelling
  first-class treatment: the filter builder's operator buckets and its value
  control (`@object-ui/components`), the detail page's highlight-strip picker
  (`@object-ui/plugin-detail`), `normalizeFieldType` (`@object-ui/plugin-view`),
  the dashboard's `$expand` whitelist and `isLookupType`
  (`@object-ui/plugin-dashboard`), and the list toolbar's lookup-like filter
  control (`@object-ui/plugin-list`). Each one now fires the migration
  prescription on the console — once per spelling across all of them, never once
  per predicate — and then answers as it would for a spelling it does not
  recognise.
  
  This closes the whole CLASS rather than one word: the gate is quantified over
  `RETIRED_FIELD_TYPES`, so the next retirement covers all seven consumers on the
  day it lands. It is the shape objectui#4932 and objectui#4942 already
  established for the form and inline-edit roads.
  
  Measured before the change, and the reason the fix is a gate rather than a
  deletion: `owner` was not dead in these faces. `operatorsForFieldType('owner')`
  equalled the `user` bucket item for item, `computeLookupExpand` actively
  requested `$expand` for it, `isLookupType('owner')` was `true` alongside
  `reference`, and `normalizeFieldType('owner')` answered `'select'` exactly as
  `picklist` does. Deleting the members alone would have traded a visible
  contradiction for a SILENT degradation — a filter picker collapsing to a bare id
  box, `$expand` quietly stopping so cells show raw foreign-key ids — which is
  verbatim the failure mode `RETIRED_FIELD_TYPES`' own docblock exists to prevent.
  The gate keeps that fallback and adds the half that was missing: the author is
  told.
  
  The boundary question is answered on record: `owner` arriving through a
  backend-vocabulary normalizer is an authoring error to refuse loudly, not
  legitimate foreign input to tolerate. The open backend vocabulary those
  normalizers exist for is untouched — `reference`, `picklist`, `money`, `int`,
  `datetime_tz` and the rest are equally absent from the spec's closed `FieldType`
  and are equally unretired, so they classify exactly as before.
  
  `RETIRED_FIELD_TYPES`, `reportRetiredFieldType` and `resetRetiredFieldTypeReports`
  move to `@object-ui/core` and are re-exported from `@object-ui/fields`, so that
  package's published surface is unchanged apart from the newly ruled gate.
  `@object-ui/components` is a consumer of the gate and `@object-ui/fields`
  depends on it, so a single shared table could not live in `fields` — and a
  second copy would have meant a second dedupe set and two console lines for one
  spelling. No package gained a new dependency.
  
  A retired spelling never loses a stored value: `retypeFilterValue` is
  deliberately not gated, and the refused filter row stays operable rather than
  drawing a blank operator trigger.
- cfcff30: Each package's README now states, up front, that it needs a bundler: importing it from plain Node ESM fails, and that is a supported-configuration boundary rather than a defect.
  
  `@object-ui/plugin-dashboard` imports `react-grid-layout/css/styles.css` at module
  scope and `@object-ui/plugin-map` imports `maplibre-gl/dist/maplibre-gl.css`;
  `@object-ui/app-shell` reaches the first of those through the static
  `@object-ui/plugin-dashboard` imports in `DashboardView` and `ReportView`. Node has
  no loader for `.css` at all, so all three resolve and then die during evaluation:
  
  ```
  TypeError [ERR_UNKNOWN_FILE_EXTENSION]: Unknown file extension ".css"
    for .../react-grid-layout/css/styles.css
  ```
  
  Nothing about how these packages load has changed — every supported host bundles
  them (Vite, webpack, or Next with the package in `transpilePackages`), and that is
  still the only supported way to consume them. What changed is that the boundary is
  now written where a consumer meets it, instead of being learned from a red import.
  
  objectui#5384 ruled unbundled Node consumption **unsupported** for style-carrying
  plugin packages — permanently, over the three packages as a group — rather than
  moving the stylesheet imports out of module scope. No unbundled-Node consumer
  exists, and buying permanent machinery to close a capability gap nobody is pulling
  on was the trade the ruling declined. A real consumer request reopens it as a
  design question, not as a defect: the READMEs say so and name the issue.
- fb96ecb: `WidgetConfigPanel` reads an inline-locale-map title, and a save no longer destroys the other locales.
  
  The dashboard widget config panel carried a private `resolveLabel` documented as
  resolving an `I18nLabel` while reading `defaultValue || key` — the key-reference
  form `@objectstack/spec` retired at 17.0.0-rc.6 (objectstack#5055). The inline
  per-locale map `I18nLabelSchema` actually admits has neither limb, so
  `{ en: 'Revenue', zh: '收入' }` resolved to `''`. It was the fourth private copy
  of that resolver; objectui#4032 swept the other three out of `DashboardRenderer`,
  `MetricWidget` and `MetricCard`.
  
  This was not a display bug. The resolved value seeds the panel's editable draft,
  so a widget whose stored title was a map opened with an **empty** Title field and
  the next save wrote `''` over the author's map — on the ordinary path, not an
  exotic one: open the widget, change anything, save.
  
  Both halves are fixed, per the maintainer's 2026-08-20 ruling on objectui#5301:
  
  - **Reading** goes through `pickLocalized(value, language)`, so the panel shows
    the active locale like every sibling surface post-objectui#4032.
  - **Writing** replaces only the active locale's entry and carries every other
    locale across. A title the author never touched round-trips the stored object
    itself through an unrelated config edit; an edited one merges into the entry
    that was displayed. The live-update callback (`onFieldChange`) forwards the
    merged map for the same reason — hosts feed it back into the widget the panel
    re-opens from, so a bare string there dropped the map before a save ever ran.
  
  `@object-ui/i18n` gains `setLocalized(value, language, next)`, the write-side
  inverse of `pickLocalized`, so the rule is stated once instead of re-derived per
  panel. It follows `pickLocalized`'s first three limbs — exact tag, base language,
  region-qualified sibling — and deliberately stops there: the `default` / `en` /
  first-value limbs are display fallbacks that hand back *another* locale's string,
  and writing to one would let an author editing in `fr` overwrite English. With no
  entry for the active locale the edit adds one. The pairing
  `pickLocalized(setLocalized(map, lang, s), lang) === s` is pinned, because a
  write that lands where the read does not look is how a "saved" string disappears.
  
  A full multi-locale editing UI remains out of scope (objectui#4163).
- Updated dependencies [7b10bef]
- Updated dependencies [97abedc]
- Updated dependencies [b46c58f]
- Updated dependencies [a507334]
- Updated dependencies [ad694ac]
- Updated dependencies [6f96fca]
- Updated dependencies [afb2284]
- Updated dependencies [3ac2de8]
- Updated dependencies [0aacecc]
- Updated dependencies [63f4f92]
- Updated dependencies [777fca2]
- Updated dependencies [c131d9e]
- Updated dependencies [5f00ff4]
- Updated dependencies [c9e073a]
- Updated dependencies [0361d6b]
- Updated dependencies [7b395d8]
- Updated dependencies [0879812]
- Updated dependencies [8cedb0d]
- Updated dependencies [162621b]
- Updated dependencies [4c6f549]
- Updated dependencies [80c5412]
- Updated dependencies [6cc910b]
- Updated dependencies [061f5e8]
- Updated dependencies [2dd4d3f]
- Updated dependencies [e686f4d]
- Updated dependencies [212c451]
- Updated dependencies [a04b06d]
- Updated dependencies [4ab4f1b]
- Updated dependencies [b57107d]
- Updated dependencies [e3ea4f9]
- Updated dependencies [65f1e8d]
- Updated dependencies [1f8ef0a]
- Updated dependencies [bb5d4ee]
- Updated dependencies [dc666f7]
- Updated dependencies [3335767]
- Updated dependencies [8b1f066]
- Updated dependencies [af243c1]
- Updated dependencies [cff4b77]
- Updated dependencies [31938f0]
- Updated dependencies [961ceaa]
- Updated dependencies [f3f4e4c]
- Updated dependencies [a05c350]
- Updated dependencies [1dbb993]
- Updated dependencies [2b5f509]
- Updated dependencies [808f339]
- Updated dependencies [6cf5999]
- Updated dependencies [274e14a]
- Updated dependencies [8c10f4f]
- Updated dependencies [90dac98]
- Updated dependencies [6096f20]
- Updated dependencies [544aca2]
- Updated dependencies [ea02938]
- Updated dependencies [a14fb23]
- Updated dependencies [ae98f1d]
- Updated dependencies [f98eddf]
- Updated dependencies [ce6bd99]
- Updated dependencies [a5b08c9]
- Updated dependencies [86982ac]
- Updated dependencies [8c929e6]
- Updated dependencies [cdefa2a]
- Updated dependencies [2fc2a24]
- Updated dependencies [0961d5e]
- Updated dependencies [9d25b9b]
- Updated dependencies [6276478]
- Updated dependencies [5e67837]
- Updated dependencies [ff14e29]
- Updated dependencies [9b28151]
- Updated dependencies [64563a9]
- Updated dependencies [1a5003f]
- Updated dependencies [09ab32b]
- Updated dependencies [8acc51b]
- Updated dependencies [ea9d17f]
- Updated dependencies [45362a3]
- Updated dependencies [2a943bf]
- Updated dependencies [111fa4c]
- Updated dependencies [93a689d]
- Updated dependencies [4357a27]
- Updated dependencies [e5f4343]
- Updated dependencies [3261e64]
- Updated dependencies [f5178a2]
- Updated dependencies [2ad3671]
- Updated dependencies [39bf246]
- Updated dependencies [8740e86]
- Updated dependencies [d22b37b]
- Updated dependencies [8c0e550]
- Updated dependencies [fde4caf]
- Updated dependencies [caf0ed0]
- Updated dependencies [1daf477]
- Updated dependencies [3d614ea]
- Updated dependencies [a7df45f]
- Updated dependencies [6c2f3c5]
- Updated dependencies [fb13e85]
- Updated dependencies [c2d8659]
- Updated dependencies [6516320]
- Updated dependencies [98b1a7c]
- Updated dependencies [e0f8202]
- Updated dependencies [ac2d6f1]
- Updated dependencies [9fbbb17]
- Updated dependencies [c3a26cc]
- Updated dependencies [a66e58e]
- Updated dependencies [d89492c]
- Updated dependencies [9a5f998]
- Updated dependencies [1c5ee33]
- Updated dependencies [9327397]
- Updated dependencies [17cc3a3]
- Updated dependencies [a9c5ea0]
- Updated dependencies [02e6d36]
- Updated dependencies [4758b33]
- Updated dependencies [4758b33]
- Updated dependencies [4758b33]
- Updated dependencies [f905090]
- Updated dependencies [3cd6c5e]
- Updated dependencies [5bb855d]
- Updated dependencies [9c78ebe]
- Updated dependencies [12809a5]
- Updated dependencies [9c78ebe]
- Updated dependencies [12809a5]
- Updated dependencies [7afc81d]
- Updated dependencies [f9c06ef]
- Updated dependencies [5ad3b88]
- Updated dependencies [f9d772b]
- Updated dependencies [bf14b64]
- Updated dependencies [4345558]
- Updated dependencies [97b6c21]
- Updated dependencies [26ca2ad]
- Updated dependencies [41ae65b]
- Updated dependencies [baac95a]
- Updated dependencies [13220af]
- Updated dependencies [29b45f6]
- Updated dependencies [39b8d51]
- Updated dependencies [17b323e]
- Updated dependencies [b956e69]
- Updated dependencies [b32e7de]
- Updated dependencies [ff94a12]
- Updated dependencies [33e58d8]
- Updated dependencies [256b4c9]
- Updated dependencies [97672ba]
- Updated dependencies [c5ec15c]
- Updated dependencies [fec3b1a]
- Updated dependencies [b8e0941]
- Updated dependencies [0c50f18]
- Updated dependencies [1dae95a]
- Updated dependencies [e32dae1]
- Updated dependencies [d0c0c7f]
- Updated dependencies [30b11ad]
- Updated dependencies [4aebea0]
- Updated dependencies [f976774]
- Updated dependencies [3d6badf]
- Updated dependencies [25cb364]
- Updated dependencies [a60539b]
- Updated dependencies [de1b879]
- Updated dependencies [c6678b1]
- Updated dependencies [0638322]
- Updated dependencies [e3782d2]
- Updated dependencies [db0beb2]
- Updated dependencies [997ce38]
- Updated dependencies [ae0b9d3]
- Updated dependencies [ad1785c]
- Updated dependencies [3b469c8]
- Updated dependencies [990a2d6]
- Updated dependencies [990a2d6]
- Updated dependencies [1c84036]
- Updated dependencies [1c84036]
- Updated dependencies [6650259]
- Updated dependencies [4f8b7f8]
- Updated dependencies [9e6619f]
- Updated dependencies [f6ae5e2]
- Updated dependencies [eb97ce6]
- Updated dependencies [7343376]
- Updated dependencies [b2683a2]
- Updated dependencies [dded788]
- Updated dependencies [b45d463]
- Updated dependencies [54a7830]
- Updated dependencies [f3135a4]
- Updated dependencies [b5696d3]
- Updated dependencies [3f9d926]
- Updated dependencies [e978ed5]
- Updated dependencies [6a7f24e]
- Updated dependencies [b3c96d6]
- Updated dependencies [8d0ca91]
- Updated dependencies [c30c8dd]
- Updated dependencies [244d516]
- Updated dependencies [deca847]
- Updated dependencies [ac15833]
- Updated dependencies [ac15833]
- Updated dependencies [e2dffc9]
- Updated dependencies [328abeb]
- Updated dependencies [dd0d78f]
- Updated dependencies [24d3e65]
- Updated dependencies [95a7c8d]
- Updated dependencies [e227156]
- Updated dependencies [cc4e476]
- Updated dependencies [92970c4]
- Updated dependencies [d570eaa]
- Updated dependencies [4b742f4]
- Updated dependencies [42687ba]
- Updated dependencies [6cd8f66]
- Updated dependencies [24a0f14]
- Updated dependencies [797a30f]
- Updated dependencies [b4075c0]
- Updated dependencies [9b85600]
- Updated dependencies [e327c89]
- Updated dependencies [2eaf5be]
- Updated dependencies [bf7ab35]
- Updated dependencies [99878d8]
- Updated dependencies [3c13675]
- Updated dependencies [63ab761]
- Updated dependencies [0eb9f36]
- Updated dependencies [ae582b7]
- Updated dependencies [51c2949]
- Updated dependencies [a4b017e]
- Updated dependencies [8732846]
- Updated dependencies [559a2e2]
- Updated dependencies [db11afd]
- Updated dependencies [154075a]
- Updated dependencies [582edef]
- Updated dependencies [19f484f]
- Updated dependencies [0a78a20]
- Updated dependencies [615346d]
- Updated dependencies [75dcc81]
- Updated dependencies [55a12a8]
- Updated dependencies [edfcf5a]
- Updated dependencies [0a3e540]
- Updated dependencies [c021b35]
- Updated dependencies [f61dab1]
- Updated dependencies [b0a05dd]
- Updated dependencies [dd5ff19]
- Updated dependencies [54997ff]
- Updated dependencies [81f8498]
- Updated dependencies [a782fa7]
- Updated dependencies [1d6a23d]
- Updated dependencies [0645133]
- Updated dependencies [76e9df0]
- Updated dependencies [0ecaa7d]
- Updated dependencies [b24f93a]
- Updated dependencies [6158e4c]
- Updated dependencies [cff8641]
- Updated dependencies [c27b575]
- Updated dependencies [84b275c]
- Updated dependencies [0e6e76b]
- Updated dependencies [bf43afa]
- Updated dependencies [385ebc5]
- Updated dependencies [3a0e7ab]
- Updated dependencies [858eafb]
- Updated dependencies [a8c5509]
- Updated dependencies [c2a8d23]
- Updated dependencies [0ffc423]
- Updated dependencies [3cc4fe5]
- Updated dependencies [cd5b19a]
- Updated dependencies [cd5b19a]
- Updated dependencies [17dc167]
- Updated dependencies [20d23be]
- Updated dependencies [20d23be]
- Updated dependencies [2e3da72]
- Updated dependencies [1263e40]
- Updated dependencies [e6bc087]
- Updated dependencies [9419df1]
- Updated dependencies [8bab157]
- Updated dependencies [a7557a7]
- Updated dependencies [7d074ba]
- Updated dependencies [6158e4c]
- Updated dependencies [6158e4c]
- Updated dependencies [52aad5c]
- Updated dependencies [18d1a0a]
- Updated dependencies [7fed09d]
- Updated dependencies [c1763e5]
- Updated dependencies [58da8ae]
- Updated dependencies [a8b9889]
- Updated dependencies [138ad45]
- Updated dependencies [138ad45]
- Updated dependencies [5262f7d]
- Updated dependencies [6aa029b]
- Updated dependencies [2124d04]
- Updated dependencies [be52115]
- Updated dependencies [770cc5b]
- Updated dependencies [1a88ce2]
- Updated dependencies [a1a44d6]
- Updated dependencies [e0a9c67]
- Updated dependencies [5638529]
- Updated dependencies [5638529]
- Updated dependencies [d0fba91]
- Updated dependencies [c476be0]
- Updated dependencies [c82ff39]
- Updated dependencies [6c3da53]
- Updated dependencies [31987bd]
- Updated dependencies [3c3ce15]
- Updated dependencies [063119f]
- Updated dependencies [e100589]
- Updated dependencies [304f611]
- Updated dependencies [e46ee77]
- Updated dependencies [f9c8c4e]
- Updated dependencies [6e9c8d2]
- Updated dependencies [9547063]
- Updated dependencies [3f6efd6]
- Updated dependencies [52c95a1]
- Updated dependencies [55d18c6]
- Updated dependencies [c4ab6d0]
- Updated dependencies [0e9058b]
- Updated dependencies [c4ab6d0]
- Updated dependencies [5988b6b]
- Updated dependencies [6158e4c]
- Updated dependencies [00ccdf7]
- Updated dependencies [9d9ed54]
- Updated dependencies [6007dd4]
- Updated dependencies [4a1adb7]
- Updated dependencies [4a1adb7]
- Updated dependencies [4a1adb7]
- Updated dependencies [185b7a0]
- Updated dependencies [50c73fe]
- Updated dependencies [ca3de72]
- Updated dependencies [83e3f83]
- Updated dependencies [401611b]
- Updated dependencies [2c0ddf2]
- Updated dependencies [4abc0aa]
- Updated dependencies [f560ded]
- Updated dependencies [2b188fa]
- Updated dependencies [b654d4e]
- Updated dependencies [f68e0a0]
- Updated dependencies [aea682a]
- Updated dependencies [fcdc8ec]
- Updated dependencies [2d576e4]
- Updated dependencies [8366acc]
- Updated dependencies [95e58a3]
- Updated dependencies [9d7419b]
- Updated dependencies [fc7db05]
- Updated dependencies [9ed8d0f]
- Updated dependencies [c73cdb5]
- Updated dependencies [6f5719e]
- Updated dependencies [d0097af]
- Updated dependencies [432882b]
- Updated dependencies [64dae8e]
- Updated dependencies [b06e374]
- Updated dependencies [06a8af5]
- Updated dependencies [6a91586]
- Updated dependencies [a04d7c6]
- Updated dependencies [5ccc500]
- Updated dependencies [f3c2bb0]
- Updated dependencies [978507b]
- Updated dependencies [778138e]
- Updated dependencies [9801765]
- Updated dependencies [9cebfca]
- Updated dependencies [460575f]
- Updated dependencies [d796c8d]
- Updated dependencies [594704f]
- Updated dependencies [d3995fe]
- Updated dependencies [1b1d772]
- Updated dependencies [d88e20f]
- Updated dependencies [2d7304d]
- Updated dependencies [636b236]
- Updated dependencies [4172589]
- Updated dependencies [d6d8fb9]
- Updated dependencies [64d624d]
- Updated dependencies [053fdc8]
- Updated dependencies [41b7ce3]
- Updated dependencies [ae476b8]
- Updated dependencies [39f4309]
- Updated dependencies [95bad12]
- Updated dependencies [d2fb6ef]
- Updated dependencies [7cd3987]
- Updated dependencies [ee3b878]
- Updated dependencies [e304a4e]
- Updated dependencies [fda49e5]
- Updated dependencies [490d9a9]
- Updated dependencies [fc62bb4]
- Updated dependencies [41df893]
- Updated dependencies [0cba1b7]
- Updated dependencies [00f3eb5]
- Updated dependencies [1ec291c]
- Updated dependencies [453dbaa]
- Updated dependencies [95f8704]
- Updated dependencies [f8cdbf2]
- Updated dependencies [69a2163]
- Updated dependencies [24e027e]
- Updated dependencies [2c3cd1b]
- Updated dependencies [e176053]
- Updated dependencies [e30ed15]
- Updated dependencies [90665e0]
- Updated dependencies [8d3a529]
- Updated dependencies [5ac2e2c]
- Updated dependencies [194fae1]
- Updated dependencies [7e19d03]
- Updated dependencies [b08b7eb]
- Updated dependencies [1e946c9]
- Updated dependencies [546ddf7]
- Updated dependencies [864154e]
- Updated dependencies [b023625]
- Updated dependencies [75bd83d]
- Updated dependencies [44d075b]
- Updated dependencies [40c479a]
- Updated dependencies [971d387]
- Updated dependencies [ee851c3]
- Updated dependencies [6414dfd]
- Updated dependencies [a8d5c71]
- Updated dependencies [905b21f]
- Updated dependencies [88e9109]
- Updated dependencies [2c45966]
- Updated dependencies [db3a600]
- Updated dependencies [3a3db76]
- Updated dependencies [0d723a3]
- Updated dependencies [0c95d3d]
- Updated dependencies [3e4fa2c]
- Updated dependencies [b5b928a]
- Updated dependencies [6fd2cf7]
- Updated dependencies [5fa06c4]
- Updated dependencies [52a43de]
- Updated dependencies [195052f]
- Updated dependencies [e4559d1]
- Updated dependencies [2c71482]
- Updated dependencies [129bcc5]
- Updated dependencies [a26b9e4]
- Updated dependencies [5ef9c4f]
- Updated dependencies [46f0bb4]
- Updated dependencies [06b82b8]
- Updated dependencies [8ec11e1]
- Updated dependencies [6f81384]
- Updated dependencies [22ba927]
- Updated dependencies [8631c32]
- Updated dependencies [f8c70f4]
- Updated dependencies [5d3a2d1]
- Updated dependencies [8f1d995]
- Updated dependencies [b362c1b]
- Updated dependencies [f9c34df]
- Updated dependencies [dddb942]
- Updated dependencies [00c665e]
- Updated dependencies [29754cf]
- Updated dependencies [d7de534]
- Updated dependencies [3c2b6f7]
- Updated dependencies [6e88630]
- Updated dependencies [b84dc18]
- Updated dependencies [ac8abb0]
- Updated dependencies [9d86e1d]
- Updated dependencies [3a5817f]
- Updated dependencies [99a3c2d]
- Updated dependencies [5961030]
- Updated dependencies [f24de8b]
- Updated dependencies [c8ea8af]
- Updated dependencies [9602dc8]
- Updated dependencies [3190414]
- Updated dependencies [4e480f5]
- Updated dependencies [38a123c]
- Updated dependencies [299102e]
- Updated dependencies [30c73cd]
- Updated dependencies [830ed58]
- Updated dependencies [d7acad6]
- Updated dependencies [45a9aeb]
- Updated dependencies [713db46]
- Updated dependencies [c71e14d]
- Updated dependencies [bf3a03c]
- Updated dependencies [cb55718]
- Updated dependencies [748494b]
- Updated dependencies [5967be0]
- Updated dependencies [831be72]
- Updated dependencies [29cb85b]
- Updated dependencies [3e028c8]
- Updated dependencies [d0889e2]
- Updated dependencies [ce503e5]
- Updated dependencies [f20dcf0]
- Updated dependencies [12402a9]
- Updated dependencies [aff3d7a]
- Updated dependencies [4ca30d0]
- Updated dependencies [7a5da14]
- Updated dependencies [fff9645]
- Updated dependencies [9c3b7ce]
- Updated dependencies [2c1c967]
- Updated dependencies [9486ac6]
- Updated dependencies [9486ac6]
- Updated dependencies [4d5f9b4]
- Updated dependencies [d6ceb8d]
- Updated dependencies [dc4365c]
- Updated dependencies [e321d52]
- Updated dependencies [969ba84]
- Updated dependencies [98188c2]
- Updated dependencies [4c68077]
- Updated dependencies [7977ff9]
- Updated dependencies [3beef6d]
- Updated dependencies [06b8c42]
- Updated dependencies [46b9bc9]
- Updated dependencies [f46bd39]
- Updated dependencies [b98352a]
- Updated dependencies [b76ca67]
- Updated dependencies [45ac2cb]
- Updated dependencies [b97790a]
- Updated dependencies [dbd5194]
- Updated dependencies [7c9b044]
- Updated dependencies [e552c31]
- Updated dependencies [d47de51]
- Updated dependencies [3fe6463]
- Updated dependencies [b392674]
- Updated dependencies [4f3a1e2]
- Updated dependencies [31ab372]
- Updated dependencies [846889b]
- Updated dependencies [2acd8e1]
- Updated dependencies [7b90231]
- Updated dependencies [26896c6]
- Updated dependencies [67fc3b0]
- Updated dependencies [8579e34]
- Updated dependencies [d57db5d]
- Updated dependencies [33a3b3c]
- Updated dependencies [b87f15b]
- Updated dependencies [045d20b]
- Updated dependencies [a2d2515]
- Updated dependencies [c18d099]
- Updated dependencies [0caacca]
- Updated dependencies [adb2a86]
- Updated dependencies [03380aa]
- Updated dependencies [4562ea5]
- Updated dependencies [3619792]
- Updated dependencies [3561bd2]
- Updated dependencies [bf97b98]
- Updated dependencies [320374d]
- Updated dependencies [b0d308d]
- Updated dependencies [b458300]
- Updated dependencies [40f34b4]
- Updated dependencies [bd0376d]
- Updated dependencies [8063bcb]
- Updated dependencies [b74a859]
- Updated dependencies [d4493fd]
- Updated dependencies [240b80f]
- Updated dependencies [77cb489]
- Updated dependencies [bfaa158]
- Updated dependencies [777e5c6]
- Updated dependencies [0c386dd]
- Updated dependencies [39d69ad]
- Updated dependencies [9e37d9b]
- Updated dependencies [5ad86dd]
- Updated dependencies [16a725f]
- Updated dependencies [4dfdcc3]
- Updated dependencies [6a449fc]
- Updated dependencies [446d93d]
- Updated dependencies [ecd9cb2]
- Updated dependencies [f08bcd9]
- Updated dependencies [98d4108]
- Updated dependencies [0e3b3be]
- Updated dependencies [a29ae2d]
- Updated dependencies [220c18d]
- Updated dependencies [00d3f09]
- Updated dependencies [4388f71]
- Updated dependencies [0b1ac58]
- Updated dependencies [c93b4d5]
- Updated dependencies [c1fe272]
- Updated dependencies [3cab570]
- Updated dependencies [8ad218d]
- Updated dependencies [3e41187]
- Updated dependencies [5f78953]
- Updated dependencies [639114c]
- Updated dependencies [639114c]
- Updated dependencies [1490691]
- Updated dependencies [e8e4c4d]
- Updated dependencies [1f31d3a]
- Updated dependencies [d1842ab]
- Updated dependencies [78ca238]
- Updated dependencies [d8ec8d6]
- Updated dependencies [351eb31]
- Updated dependencies [866cd1d]
- Updated dependencies [20c04b2]
- Updated dependencies [01c9023]
- Updated dependencies [48c19bd]
- Updated dependencies [a6d8b8d]
- Updated dependencies [4b5bb95]
- Updated dependencies [b652514]
- Updated dependencies [adbda1b]
- Updated dependencies [adbda1b]
- Updated dependencies [8952395]
- Updated dependencies [e2b3826]
- Updated dependencies [0348bc9]
- Updated dependencies [e8c553b]
- Updated dependencies [2e32ed4]
- Updated dependencies [554e647]
- Updated dependencies [3ed3eec]
- Updated dependencies [7c3df8f]
- Updated dependencies [a4514e8]
- Updated dependencies [db3896c]
- Updated dependencies [b9f5ff1]
- Updated dependencies [e75f4c9]
- Updated dependencies [19f1639]
- Updated dependencies [4704aa4]
- Updated dependencies [47547d0]
- Updated dependencies [1bee5d0]
- Updated dependencies [858cd72]
- Updated dependencies [cfc9b6d]
- Updated dependencies [554f2b6]
- Updated dependencies [72f55c9]
- Updated dependencies [26e06d7]
- Updated dependencies [669d71b]
- Updated dependencies [ed27d7c]
- Updated dependencies [52c8cf7]
- Updated dependencies [2ceb43a]
- Updated dependencies [7cdd2b9]
- Updated dependencies [52c8cf7]
- Updated dependencies [3399704]
- Updated dependencies [71a4a53]
- Updated dependencies [7bf244b]
- Updated dependencies [f0bb9fa]
- Updated dependencies [81a2eb1]
- Updated dependencies [caa0cd3]
- Updated dependencies [caa0cd3]
- Updated dependencies [20cb8db]
- Updated dependencies [25c7d58]
- Updated dependencies [00d2fa6]
- Updated dependencies [77b2a18]
- Updated dependencies [c6198c2]
- Updated dependencies [721d1e0]
- Updated dependencies [c2f0f48]
- Updated dependencies [1237ae4]
- Updated dependencies [2f61238]
- Updated dependencies [51eb515]
- Updated dependencies [c354ce5]
- Updated dependencies [8fe8e5c]
- Updated dependencies [feac439]
- Updated dependencies [9ae871d]
- Updated dependencies [efbd566]
- Updated dependencies [2a5bf45]
- Updated dependencies [9587fc9]
- Updated dependencies [e62c44e]
- Updated dependencies [daf9d57]
- Updated dependencies [23b9958]
- Updated dependencies [c15d7ec]
- Updated dependencies [5d0876c]
- Updated dependencies [f7ace0a]
- Updated dependencies [b041b9c]
- Updated dependencies [ce2aaef]
- Updated dependencies [544ecba]
- Updated dependencies [2ce2612]
- Updated dependencies [bc640ec]
- Updated dependencies [1e215c4]
- Updated dependencies [da6e191]
- Updated dependencies [3e377c9]
- Updated dependencies [a3eb5d0]
- Updated dependencies [4ce14f1]
- Updated dependencies [aef97e5]
- Updated dependencies [2af1fa7]
- Updated dependencies [c14d3a0]
- Updated dependencies [a137d0c]
- Updated dependencies [caf477f]
- Updated dependencies [f6375da]
- Updated dependencies [967e5d8]
- Updated dependencies [c907a9c]
- Updated dependencies [a4611b3]
- Updated dependencies [20316ba]
- Updated dependencies [d3499b3]
- Updated dependencies [91f9276]
- Updated dependencies [309c75e]
- Updated dependencies [c9f9bae]
- Updated dependencies [18897a4]
- Updated dependencies [8b7ea39]
- Updated dependencies [a915064]
- Updated dependencies [dcbf0b2]
- Updated dependencies [52cac38]
- Updated dependencies [93fea2e]
- Updated dependencies [1422a92]
- Updated dependencies [d05fe17]
- Updated dependencies [a480f79]
- Updated dependencies [f08d1a8]
- Updated dependencies [64a252d]
- Updated dependencies [786bc91]
- Updated dependencies [75fca96]
- Updated dependencies [7ca6ddd]
- Updated dependencies [f1cd290]
- Updated dependencies [5a41ce7]
- Updated dependencies [8d50bc2]
- Updated dependencies [604476d]
- Updated dependencies [d1bebb0]
- Updated dependencies [95bf128]
- Updated dependencies [335abea]
- Updated dependencies [edea22a]
- Updated dependencies [0f5cadf]
- Updated dependencies [4f9f1ee]
- Updated dependencies [66e8b2a]
- Updated dependencies [aa083cd]
- Updated dependencies [12b5992]
- Updated dependencies [b93e245]
- Updated dependencies [c842594]
- Updated dependencies [290de37]
- Updated dependencies [e1c27e4]
- Updated dependencies [8c8da45]
- Updated dependencies [8cd8eb5]
- Updated dependencies [f52a9d7]
- Updated dependencies [cf1d29e]
- Updated dependencies [1bd79c8]
- Updated dependencies [af9e957]
- Updated dependencies [b1030c7]
- Updated dependencies [c974edf]
- Updated dependencies [ad852b6]
- Updated dependencies [6778809]
- Updated dependencies [3a3dd28]
- Updated dependencies [7fb22a1]
- Updated dependencies [ad66d79]
- Updated dependencies [0758bd8]
- Updated dependencies [ee4d19f]
- Updated dependencies [496d31d]
- Updated dependencies [7ed9808]
- Updated dependencies [0ea7054]
- Updated dependencies [ac0e39a]
- Updated dependencies [9a853f2]
- Updated dependencies [cb847fd]
- Updated dependencies [ee70287]
- Updated dependencies [3e98e13]
- Updated dependencies [a695f50]
- Updated dependencies [fc32921]
- Updated dependencies [4eaa835]
- Updated dependencies [8f9d87a]
- Updated dependencies [b1777ae]
- Updated dependencies [24845c4]
- Updated dependencies [6f864cf]
- Updated dependencies [24d1edd]
- Updated dependencies [645087c]
- Updated dependencies [33f4a19]
- Updated dependencies [6e9a3d4]
- Updated dependencies [4a292d2]
- Updated dependencies [5323168]
- Updated dependencies [841dd2b]
- Updated dependencies [3014fc0]
- Updated dependencies [dacb402]
- Updated dependencies [846cec0]
- Updated dependencies [91facae]
- Updated dependencies [b38014e]
- Updated dependencies [474797d]
- Updated dependencies [704e695]
- Updated dependencies [a407bd6]
- Updated dependencies [317dbce]
- Updated dependencies [309728c]
- Updated dependencies [c03d03b]
- Updated dependencies [aa08d7e]
- Updated dependencies [3a43a15]
- Updated dependencies [868e825]
- Updated dependencies [f76f436]
- Updated dependencies [ce45a03]
- Updated dependencies [421544b]
- Updated dependencies [fb01022]
- Updated dependencies [e9d9212]
- Updated dependencies [ecfb693]
- Updated dependencies [639ca9d]
- Updated dependencies [2152962]
- Updated dependencies [abc1b18]
- Updated dependencies [81a51db]
- Updated dependencies [67749c7]
- Updated dependencies [507b61b]
- Updated dependencies [512c84b]
- Updated dependencies [c300267]
- Updated dependencies [fb3a101]
- Updated dependencies [d4733f2]
- Updated dependencies [7c9145f]
- Updated dependencies [1570eac]
- Updated dependencies [f391ede]
- Updated dependencies [f5cfbbd]
- Updated dependencies [f5cfbbd]
- Updated dependencies [8b532cb]
- Updated dependencies [64c3cdd]
- Updated dependencies [4d65991]
- Updated dependencies [c42554e]
- Updated dependencies [3e71b26]
- Updated dependencies [b89583b]
- Updated dependencies [70c4523]
- Updated dependencies [555b4ec]
- Updated dependencies [64f1cf1]
- Updated dependencies [da5e4f6]
- Updated dependencies [1ccfc23]
- Updated dependencies [542718f]
- Updated dependencies [7f27bc5]
- Updated dependencies [0a174f3]
- Updated dependencies [676f677]
- Updated dependencies [f95b140]
- Updated dependencies [541ce4e]
- Updated dependencies [6479086]
- Updated dependencies [d79f525]
- Updated dependencies [d1865d2]
- Updated dependencies [88a629d]
- Updated dependencies [cdd2542]
- Updated dependencies [ab77513]
- Updated dependencies [55ba3ff]
- Updated dependencies [3ecc369]
- Updated dependencies [f1190b0]
- Updated dependencies [561abef]
- Updated dependencies [ef52001]
- Updated dependencies [6a4680b]
- Updated dependencies [c3a4273]
- Updated dependencies [abf710d]
- Updated dependencies [093af32]
- Updated dependencies [1bd1be7]
- Updated dependencies [d234fa9]
- Updated dependencies [adf5812]
- Updated dependencies [0eaed83]
- Updated dependencies [e36acd4]
- Updated dependencies [5058336]
- Updated dependencies [2f6b2bf]
- Updated dependencies [2028b31]
- Updated dependencies [63601ab]
- Updated dependencies [c372b29]
- Updated dependencies [152f0a7]
- Updated dependencies [8693b85]
- Updated dependencies [e82dad1]
- Updated dependencies [58b7b3d]
- Updated dependencies [84defab]
- Updated dependencies [681d3f1]
- Updated dependencies [969d4f2]
- Updated dependencies [f3bc481]
- Updated dependencies [b79aac2]
- Updated dependencies [93fc0e7]
- Updated dependencies [a4b723f]
- Updated dependencies [2b10ca0]
- Updated dependencies [7db4a81]
- Updated dependencies [19a0b0e]
- Updated dependencies [526fc11]
- Updated dependencies [f8e3e9a]
- Updated dependencies [b9d47ec]
- Updated dependencies [3b6bc69]
- Updated dependencies [6214db6]
- Updated dependencies [6732df4]
- Updated dependencies [fe9e0d0]
- Updated dependencies [63fb72c]
- Updated dependencies [804831c]
- Updated dependencies [279e48e]
- Updated dependencies [8700d6d]
- Updated dependencies [8db2a0f]
- Updated dependencies [689953a]
- Updated dependencies [30443fb]
- Updated dependencies [8d3dbb2]
- Updated dependencies [efc1c9c]
- Updated dependencies [da45e6b]
- Updated dependencies [7533465]
- Updated dependencies [835f0f3]
- Updated dependencies [6d5db7b]
- Updated dependencies [a9d97be]
- Updated dependencies [ed35b44]
- Updated dependencies [9ba7e9c]
- Updated dependencies [729e851]
- Updated dependencies [96919a4]
- Updated dependencies [345e24a]
- Updated dependencies [20b507a]
- Updated dependencies [2e471dc]
- Updated dependencies [6748587]
- Updated dependencies [be50942]
- Updated dependencies [775e079]
- Updated dependencies [7e8b3c0]
- Updated dependencies [53374dc]
- Updated dependencies [f6fb83f]
- Updated dependencies [2049b03]
- Updated dependencies [2bf34f7]
- Updated dependencies [15b33ae]
- Updated dependencies [7cbc724]
- Updated dependencies [4a94c38]
- Updated dependencies [7098eed]
- Updated dependencies [3df7c5c]
- Updated dependencies [fb91ac9]
- Updated dependencies [fb91ac9]
- Updated dependencies [641fb55]
- Updated dependencies [8524372]
- Updated dependencies [7cbefa5]
- Updated dependencies [72d6587]
- Updated dependencies [a272a4f]
- Updated dependencies [55f39ee]
- Updated dependencies [0ce32d5]
- Updated dependencies [0970a0e]
- Updated dependencies [e427e9c]
- Updated dependencies [bbc9dc3]
- Updated dependencies [02f1813]
- Updated dependencies [1ef89c0]
- Updated dependencies [ba0b61a]
- Updated dependencies [ba0b61a]
- Updated dependencies [ac716ff]
- Updated dependencies [e05553c]
- Updated dependencies [f0f3cd5]
- Updated dependencies [ab856ed]
- Updated dependencies [f0f2046]
- Updated dependencies [20f3e65]
- Updated dependencies [bbba098]
- Updated dependencies [87af769]
- Updated dependencies [3be720e]
- Updated dependencies [43c0d17]
- Updated dependencies [c3df43a]
- Updated dependencies [d16d0e9]
- Updated dependencies [bbe57fd]
- Updated dependencies [272a530]
- Updated dependencies [1779e8d]
- Updated dependencies [9aa2a57]
- Updated dependencies [f7fcc2c]
- Updated dependencies [f0f4d6c]
- Updated dependencies [4128188]
- Updated dependencies [b253c4e]
- Updated dependencies [78a9c67]
- Updated dependencies [2e97c8c]
- Updated dependencies [4a7ef0d]
- Updated dependencies [4598f6d]
- Updated dependencies [dea17b4]
- Updated dependencies [89bb77a]
- Updated dependencies [06611e4]
- Updated dependencies [44152c4]
- Updated dependencies [3939545]
- Updated dependencies [66abbde]
- Updated dependencies [dc3893d]
- Updated dependencies [1bbaa16]
- Updated dependencies [6ee259a]
- Updated dependencies [7649f43]
- Updated dependencies [e708426]
- Updated dependencies [3b6d53b]
- Updated dependencies [e22fa12]
- Updated dependencies [1560d46]
- Updated dependencies [276d174]
- Updated dependencies [2982ed9]
- Updated dependencies [741864f]
- Updated dependencies [a8198de]
- Updated dependencies [0c789a4]
- Updated dependencies [05a49f2]
- Updated dependencies [b234a84]
- Updated dependencies [a78cd37]
- Updated dependencies [5ea623e]
- Updated dependencies [4d7d322]
- Updated dependencies [5eabe86]
- Updated dependencies [ca5d671]
- Updated dependencies [32bf2d6]
- Updated dependencies [ff0c384]
- Updated dependencies [af4fb29]
- Updated dependencies [c698a81]
- Updated dependencies [ff5ef1c]
- Updated dependencies [befd40c]
- Updated dependencies [9a97800]
- Updated dependencies [6bca0e4]
- Updated dependencies [81c0bc4]
- Updated dependencies [3c76801]
- Updated dependencies [60500cb]
- Updated dependencies [2fcefb9]
- Updated dependencies [77f846a]
- Updated dependencies [bc5870c]
- Updated dependencies [b55a346]
- Updated dependencies [065bba7]
- Updated dependencies [f760064]
- Updated dependencies [dd19463]
- Updated dependencies [6791717]
- Updated dependencies [8ea3bee]
- Updated dependencies [100547e]
- Updated dependencies [3a58149]
- Updated dependencies [6d1c155]
- Updated dependencies [d7573b3]
- Updated dependencies [bf3edfe]
- Updated dependencies [2c8474c]
- Updated dependencies [6ce89da]
- Updated dependencies [0e05aac]
- Updated dependencies [ae61ad4]
- Updated dependencies [5aed9e4]
- Updated dependencies [83c77dc]
- Updated dependencies [3c9fca3]
- Updated dependencies [18a8e7d]
- Updated dependencies [e7957ab]
- Updated dependencies [f7e34ca]
- Updated dependencies [e719ebd]
- Updated dependencies [516583b]
- Updated dependencies [f9e4f91]
- Updated dependencies [6ef48b1]
- Updated dependencies [58be55e]
- Updated dependencies [fa429cf]
- Updated dependencies [ed8df3e]
- Updated dependencies [fe76ece]
- Updated dependencies [8b446f5]
- Updated dependencies [8e74b27]
- Updated dependencies [7102b20]
- Updated dependencies [8ebd57f]
- Updated dependencies [968dc1e]
- Updated dependencies [9a1fb41]
- Updated dependencies [617707a]
- Updated dependencies [c40f3b8]
- Updated dependencies [58770f3]
- Updated dependencies [aefe428]
- Updated dependencies [485f096]
- Updated dependencies [7357447]
- Updated dependencies [199d31b]
- Updated dependencies [b655a9d]
- Updated dependencies [a865c73]
- Updated dependencies [3e01cb5]
- Updated dependencies [7138bc1]
- Updated dependencies [cef27e2]
- Updated dependencies [4e8622b]
- Updated dependencies [dffd752]
- Updated dependencies [06973aa]
- Updated dependencies [50798f3]
- Updated dependencies [6a576c9]
- Updated dependencies [105f3c5]
- Updated dependencies [3ccd9e8]
- Updated dependencies [689b979]
- Updated dependencies [c70f865]
- Updated dependencies [e546222]
- Updated dependencies [fd13f52]
- Updated dependencies [d7bd274]
- Updated dependencies [98c3a74]
- Updated dependencies [fffa30d]
- Updated dependencies [e4e9557]
- Updated dependencies [7a28e1e]
- Updated dependencies [ebce5a3]
- Updated dependencies [fb336df]
- Updated dependencies [4dc80d0]
- Updated dependencies [9d9040d]
- Updated dependencies [20e317c]
- Updated dependencies [0fce2ef]
- Updated dependencies [42df928]
- Updated dependencies [0e2ddd4]
- Updated dependencies [b7479ab]
- Updated dependencies [9850c6e]
- Updated dependencies [de570cc]
- Updated dependencies [b2ea297]
- Updated dependencies [5b5a5c3]
- Updated dependencies [14582b8]
- Updated dependencies [51e144e]
- Updated dependencies [19cbf10]
- Updated dependencies [b6e83be]
- Updated dependencies [ab92940]
- Updated dependencies [a691c0b]
- Updated dependencies [0b1326d]
- Updated dependencies [1e66879]
- Updated dependencies [c5200f0]
- Updated dependencies [af3861f]
- Updated dependencies [2609812]
- Updated dependencies [515f171]
- Updated dependencies [1f4e029]
- Updated dependencies [4f14ad7]
- Updated dependencies [258d264]
- Updated dependencies [cac64b3]
- Updated dependencies [4bb940b]
- Updated dependencies [8033ad1]
- Updated dependencies [fa140b8]
- Updated dependencies [71cba28]
- Updated dependencies [190fbd0]
- Updated dependencies [c00bf28]
- Updated dependencies [93127bd]
- Updated dependencies [f2158ec]
- Updated dependencies [759606e]
- Updated dependencies [fd8dace]
- Updated dependencies [72ffc34]
- Updated dependencies [a51fa0c]
- Updated dependencies [51f3d8d]
- Updated dependencies [bf28341]
- Updated dependencies [78cbdb5]
- Updated dependencies [b7543a9]
- Updated dependencies [6c6cee7]
- Updated dependencies [42887e0]
- Updated dependencies [f1690d4]
- Updated dependencies [83fe6e7]
- Updated dependencies [d1ab06f]
- Updated dependencies [38a9568]
- Updated dependencies [f90b8fb]
- Updated dependencies [91783c4]
- Updated dependencies [982885d]
- Updated dependencies [dba7d84]
- Updated dependencies [ca39427]
- Updated dependencies [bd09957]
- Updated dependencies [5a07e67]
- Updated dependencies [2d36552]
- Updated dependencies [45d8288]
- Updated dependencies [b2437a7]
- Updated dependencies [f157423]
- Updated dependencies [7a90afd]
- Updated dependencies [eddc1dd]
- Updated dependencies [490f482]
- Updated dependencies [27308c5]
- Updated dependencies [8689166]
- Updated dependencies [c9327c9]
- Updated dependencies [920165d]
- Updated dependencies [9101be5]
- Updated dependencies [f53a8d0]
- Updated dependencies [30266cf]
- Updated dependencies [968dc1e]
- Updated dependencies [57f9b07]
- Updated dependencies [3c73d99]
- Updated dependencies [d91aed9]
- Updated dependencies [ed71d9e]
- Updated dependencies [7776fc2]
- Updated dependencies [e76634c]
- Updated dependencies [c86185e]
- Updated dependencies [fb96ecb]
- Updated dependencies [1170ed1]
- Updated dependencies [92814db]
- Updated dependencies [4d73b07]
  - @object-ui/react@17.7.0
  - @object-ui/core@17.7.0
  - @object-ui/types@17.7.0
  - @object-ui/i18n@17.7.0
  - @object-ui/components@17.7.0
  - @object-ui/fields@17.7.0
  - @object-ui/permissions@17.7.0

## 17.6.0

### Minor Changes

- 4dbcae7: BREAKING: `dashboardComponents` is re-keyed from 11 PascalCase component class
  names to the 8 schema `type` keys the package actually registers
  (`dashboard`, `metric`, `metric-card`, `object-metric`, `pivot`,
  `object-pivot`, `dashboard-grid`, `object-data-table`), aligning the map with
  its four sibling `*Components` maps (objectui#5064, Route A per the
  2026-08-18 maintainer ruling). Every value is the exact component the
  side-effect import registers for that type — for the two `object-*` types
  that is the internal data-source-gate wrapper, not the exported widget. The
  three config-panel components (`DashboardConfigPanel`, `WidgetConfigPanel`,
  `DashboardWithConfig`) leave the map; they remain named exports. Any code
  reading the old keys (e.g. `dashboardComponents.DashboardRenderer`) breaks —
  two independent word-boundary greps measured zero such consumers in-tree.
  Per AGENTS.md §版本号策略, objectui's major tracks `@objectstack`'s major, not
  its own breaking-change count — this package's own breaking changes are
  scored `minor` with the break spelled out in this body, which is what makes
  this a `minor` (maintainer ruling, 2026-08-19).
- 58398ba: fix(plugin-dashboard): `ObjectDataTable` resolves column identity before it hands columns to the table
  
  `normalizeColumns` converted the `string[]` shorthand and returned every object
  column **raw**. `data-table` is an adapter, and its column key is `accessorKey`
  (`TableColumn.accessorKey`) — a key `@object-ui/core` deliberately holds outside
  the metadata identity fold, where `column-identity.ts` names it
  `TABLE_ADAPTER_COLUMN_KEY`. So a column authored in the spec-canonical spelling,
  `{ field: 'stage' }`, reached the adapter carrying no `accessorKey` at all: the
  widget rendered a header over `row[undefined]` — every cell blank, nothing said
  — and `computeLookupExpand`'s `$expand` whitelist, which resolved
  `c.accessorKey || c.name`, missed the same column, so a `field`-spelled lookup
  also lost its related record and showed a raw FK id.
  
  Identity is now resolved once, here, through the shared `columnIdentity` reader
  and stamped onto the adapter's key. This is the move objectui#5022 made in
  `RelatedList` and objectui#5068 generalized in `ObjectGrid`: metadata vocabulary
  in, adapter vocabulary out, one translation in one place.
  
  **Affected input.** A column authored `{ field: … }` on an `object-data-table`
  now renders its cells and, when the field is relational, enters `$expand`. Both
  were previously empty. Columns authored `{ accessorKey: … }` are untouched, by
  reference. An author-supplied `accessorKey` is never overwritten — a deliberate
  divergence between the table slot and the metadata key belongs to the author —
  and an entry whose identity resolves to nothing is returned untouched, so
  nothing is invented for it.
  
  The other half of objectui#5120 — retiring `data-table`'s undeclared `col.name`
  alias — is **not** in this change. The card's census-first fork clause tripped:
  `skills/objectui/guides/data-integration.md` and
  `skills/objectui/guides/schema-expressions.md` both instruct authors to spell a
  `data-table` column `{ "name": …, "label": … }`, so the limb has real authorized
  usage and the deletion went back to the maintainer. This change is a
  prerequisite for that deletion rather than a substitute: it is what stops
  `object-data-table` from depending on the alias.
- f6fc565: `ObjectMetricWidgetProps` now speaks `@objectstack/spec`'s `I18nLabel` vocabulary on `label`, `trend.label`, `description` and `title`.
  
  These four members still declared `string | { key?: string; defaultValue?: string }`
  — the key-reference label form `@objectstack/spec` RETIRED at 17.0.0-rc.6
  (objectstack#5055). The sibling `MetricWidgetProps` was migrated to
  `string | I18nLabel` for exactly this reason in objectui#4358; this interface was
  missed in that pass, and it was the last declaration of the retired shape in any
  package's shipped `src` (objectui#5264).
  
  It was not inert. `ObjectMetricWidget` forwards `label` / `description` / `trend`
  straight to `MetricWidget`, which resolves them with `pickLocalized`. The retired
  object matches no locale limb, so resolution fell through to that resolver's last
  resort — the first string property in insertion order — and a metric authored in
  the natural `{ key, defaultValue }` spelling painted the RAW DOTTED TRANSLATION KEY
  onto the KPI card as its visible label. Written the other way round the English
  fell out instead. That property-order dependence is why the defect never read as
  systematic in review.
  
  Breaking semantics, stated per this repo's version policy (objectui's own
  breaking changes ship as `minor` so the fixed group's major stays aligned with
  `@objectstack`; see AGENTS.md §版本号策略):
  
  - **What starts type-checking:** the inline per-locale map — `label={{ en:
    'Revenue', 'zh-CN': '收入' }}` — which is the ONLY object form the spec admits
    today. Against the old declaration it was a compile error (TS2322/TS2353,
    excess property `en`), so a consumer writing the correct vocabulary could not
    build. This is the substance of the change and it is a WIDENING.
  - **What stops type-checking:** nothing in practice. `I18nLabel`'s object half is
    `InlineLocaleMap`, which erases to `Record<string, string>` in the emitted
    `.d.ts` — the BCP-47 key regex is a Zod runtime refinement and does not survive
    into the type — so `{ key, defaultValue }` remains structurally assignable. The
    retired form is refused where refusal is expressible: `I18nLabelSchema` rejects
    it at authoring time, in both property orders. No renderer-side tolerance was
    added for it (AGENTS.md #0.1).
  - **Behaviour change on the drill-down panel title.** `drawerTitle` read
    `title?.defaultValue` / `label?.defaultValue` directly. An inline per-locale map
    has no such limb, so an authored drill title resolved to `''` and the drawer
    silently fell back to the literal word "Details". It now resolves through the
    same `pickLocalized` and the same UI language as the tile, so the drawer and the
    card that opened it can no longer disagree. A metric still passing the retired
    form (only reachable by cast, or from stored metadata) sees the drawer follow
    the card instead of diverging from it.
- 9ce096f: Give a chart bucket an identity distinct from its display label
  
  objectui#4508. `buildChartSeries` used the bucket's DISPLAY string as the
  bucket's own key, so two pairs of genuinely different groups were conflated —
  and the segment click that drills a bar back to its records inherited both
  conflations. The maintainer ruling (2026-08-14) approved the sentinel-identity
  direction, aligning the chart branch with the distinct-bucket-id form the pivot
  TABLE (`buildPivot`) already uses over the same dataset rows.
  
  Two collisions, one cause:
  
  - **A null group and an empty-string group drew ONE bar.** The pivot branch
    keyed buckets by `String(xRaw ?? '')`, which spells `null` and `''`
    identically. The bar took its label from whichever row created the bucket, and
    the other group's segment then resolved to no row at all — a visible bar whose
    click did nothing.
  - **A record whose stored value spells the bucket label stole the null bucket's
    drill.** A row storing the literal text `(None)` (or any localized
    `chart.nullCategory` — `(未指定)` and the other nine packs) kept its own
    bucket, so two bars carried the same axis text and BOTH resolved to the first.
    That one is a wrong drill, not a dead one: clicking the null bucket's bar
    opened the drawer on another group's records.
  
  What changed:
  
  - **`chartBucketId`** (`@object-ui/core`) is the bucket identity — the SAME
    encoder `buildPivot` keys its buckets with (`pivotBucketId` over
    `pivotDimensionValue`), so the two surfaces stop answering one question two
    ways. The pivot branch now buckets by it, which is what makes null and `''`
    two groups again.
  - **`CHART_BUCKET_ID_KEY`** carries that identity on an emitted row, written
    exactly where two DISTINCT buckets paint the same axis text — the complete set
    of cases where the display string cannot name what was clicked. An ordinary
    chart's rows are returned untouched (by identity), so no renderer-internal key
    reaches an authoring surface.
  - **`findChartSeriesRow`** takes that identity back as `options.bucketId` and
    treats it as authoritative. The renderers forward it: the drill event gains
    `categoryId` (`ChartSegmentClickEvent`, now declared once in
    `@object-ui/core` instead of inline in three packages), `AdvancedChartImpl`
    reads it off the clicked row on the cartesian, pie and funnel paths, and
    `DatasetWidget.handleChartDrill` hands it to the lookup.
  
  Behaviour change worth noting: an empty-string category no longer resolves to a
  null-valued row. That tolerance was justified as the drill layer's own spelling
  of "no group value", but no producer of this lookup's `category` writes it,
  while `''` IS the axis text a genuine empty-string group paints — so the
  tolerance was giving that group's bar a different group's records. A host that
  forwards no `categoryId` keeps its existing drill unchanged.

### Patch Changes

- ef0d150: The dashboard config sidebar translates: `WidgetConfigPanel` and `DashboardConfigPanel` are wired through `t()`.
  
  Both panels build a `ConfigPanelSchema` — breadcrumb, section titles, field
  labels, placeholders, help text and option labels — and neither imported a
  translation hook at all, so all 61 of their user-visible strings were English
  literals. Both are exported from the package barrel and mounted by
  `DashboardWithConfig` as the dashboard editing sidebar, so a user on any
  non-English console opened a panel that stayed English inside chrome that had
  translated around it.
  
  They now resolve through a new `dashboard.config.*` namespace — 75 keys, added
  to all ten locale packs. The namespace sits beside `dashboard.trend.*` and
  `dashboard.filters.*`, which is where this package's other translated surfaces
  already read from, and the panels reach it through
  `useConfigPanelTranslation`, a `createSafeTranslation` hook whose
  `CONFIG_PANEL_DEFAULT_TRANSLATIONS` map carries the English defaults for hosts
  that mount no `I18nProvider`.
  
  The keys are authored fresh against the wording the panels actually ship rather
  than restored from the retired `configPanel.*` block: that vocabulary had no
  reader, was never validated against a shipped label, and covered 16 of the 61
  strings. Where the two name the same word the translations are reused.
  
  Every `en` pack value and every built-in default is byte-identical to the
  literal it replaces, so English rendering and provider-less rendering are
  unchanged — asserted row by row, in both directions, against a frozen table of
  the pre-change literals.
- 375efb4: Publish the authoring surfaces of the four GA `object-*` blocks
  
  `object-form`, `object-grid`, `object-master-detail-form` and `object-metric`
  each honoured far more keys than they declared as registry `inputs`. An author —
  very often an AI author — who wrote one of the undeclared keys got an
  `unknown-prop` report from `sdui-parser` on a key that works, while the designer
  panel and the generated `sdui-intrinsics.d.ts` denied it existed.
  
  68 keys are now declared with descriptions written to teach correct authoring:
  `object-form` +20 (record binding, button labels, post-submit behaviour, mobile
  overrides), `object-grid` +21 (sorting, pagination, grouping, selection, row and
  bulk actions, navigation, export), `object-master-detail-form` +10, and
  `object-metric` +14 (formatting, comparison, drill-down). No renderer behaviour
  changes — this documents what already shipped, so the manifest, the generated
  `.d.ts`, the designer panel and the renderers finally agree.
  
  Ten of `object-grid`'s spec-declared keys are deliberately NOT published:
  its own `@deprecated` legacy spellings (`fields`, `staticData`, `selectable`,
  `pageSize`, `showSearch`, `showPagination`, `defaultSort`, `defaultFilters`,
  `resizableColumns`, `title`). The renderer keeps reading them so existing
  documents render, but recommending a deprecated alias as new authoring surface
  would harden it into a second dialect. Each canonical replacement — `columns`,
  `data`, `selection`, `pagination`, `searchableFields`, `sort`, `filter`,
  `resizable`, `label` — is declared, and each carries a description naming the
  legacy spelling it supersedes.
- bea374e: A KPI card's sub-caption now translates from its own convention key
  
  objectui#4032 item 4. The metric card renders two authored strings, and they
  are two different authored fields:
  
  | authored field        | rendered as             | bundle key                                |
  |-----------------------|-------------------------|-------------------------------------------|
  | `widget.description`  | the shared card header  | `dashboards.<d>.widgets.<id>.description` |
  | `options.description` | the KPI sub-caption     | `dashboards.<d>.widgets.<id>.subCaption`  |
  
  Only the first resolved. The metric dispatch spread `...options` straight
  through, so the sub-caption reached `MetricWidget` as the raw authored English
  and a `zh` dashboard showed a translated header above an untranslated caption.
  
  They get two keys, not one — the objectstack#5428 item-4 ruling (2026-08-06):
  "两个作者字段两个 key". That is why PR #4358 landed items 1-3 and deliberately
  stopped here: at the time `@objectstack/spec` accepted no segment for the
  sub-caption and the only key it would take was `description`, the shared key the
  ruling forbids. objectstack#8056 added `subCaption` to the widget translation
  node, and it ships in `@objectstack/spec@17.0.0` — the version this repo pins.
  
  The server half already existed: `translateDashboard` overlays `subCaption` onto
  `options.description` on the `/meta` path, so a served document was already
  correct. This is the client half — the same key path, for the app bundles
  objectui loads into `I18nProvider` itself.
  
  - `@object-ui/i18n` gains `widgetSubCaption(dashboardName, widgetId, fallback?)`,
    mirroring `widgetDescription` limb for limb rather than re-implementing
    namespace discovery inside the plugin.
  - `DashboardRenderer`'s `tWidgetSubCaption` composes the two channels in the
    order `tWidgetTitle` already fixed — the authored value is collapsed to the
    active language first (an inline per-locale map, the `pickLocalized` seam),
    and the plain string that falls out is offered to the bundle as its fallback —
    so a bundle entry always wins over an inline map, and neither channel is
    replaced by the other. The resolved value is assigned after the `...options`
    spread in both the `object-metric` and static-value branches.
  
  The separation is pinned in both directions, because a shared key is exactly
  what a later tidy-up would reach for: the `description` key never reaches
  `options.description`, and `subCaption` never reaches `widget.description`. On a
  `kpi` / `gauge` / `bullet` widget both are on screen at once, so one shared key
  would make a single translation entry overwrite the other field's text.
  
  Untranslated dashboards are unchanged: with no bundle entry the resolver hands
  back exactly what the spread would have, and with nothing authored and nothing
  translated it answers `undefined` rather than `''`, so a card that has no
  sub-caption grows no caption row.
- e6cd3c2: Docs only: `packages/plugin-dashboard/README.md`'s TypeScript section no longer
  imports two type names that exist nowhere (objectui#5015). Every README import was
  judged against the entry module's real export surface — 20 names, read from the
  build product's `dist/index.d.ts` through the TypeScript compiler API — and every
  corrected snippet was type-checked against that same build product under `strict`.
  
  - **`DashboardSchema`** — taught as the dashboard's schema type, imported from this
    package. Not on its export surface, and not on `@object-ui/types`' either. It
    *looks* present because it occurs in three comments here
    (`src/DashboardRenderer.tsx:884`, `src/DashboardGridLayout.tsx:76` and `:88`) and
    as the name of the metadata-level Zod schema in `@objectstack/spec/ui` — an
    identifier grep hits both, an export-surface check hits neither. The authored
    type does exist under its real name, so the example is rewritten around it rather
    than dropped: `DashboardComponentSchema` from `@object-ui/types`.
  - **`MetricCardSchema`** — pure fiction: zero hits repo-wide under a word boundary,
    outside this README. There is no per-widget-family schema type at all — one
    `DashboardWidgetSchema` covers every `type`, and family-specific settings live
    under `options` — so the name could not be corrected to a sibling. The example now
    types its widgets as `DashboardWidgetSchema` and shows the three authored forms
    the type really carries: a dataset-bound KPI, a static single-value widget with
    its number under `options`, and a registered component node in the widget's
    `component` slot.
  
  The section also states what the type set does *not* cover, because the old snippet
  implied otherwise: `value`, `trend` and `trendValue` are `MetricCard`'s **component**
  props, and `DashboardWidgetSchema` declares none of the three (each measured on its
  own, since the first excess property short-circuits the rest of the diagnostic).
  `MetricCard`'s props interface is not on this package's export surface either.
  
  No export was added, re-exported or renamed to make the old names true, and the
  package's real `dashboardComponents` export is untouched. No code, types or runtime
  behaviour change — the diff is one README and this changeset. The correction reaches
  npm with the package's next publish, which is why it declares a patch: `README.md`
  is in the package's published `files`.
- 671c0d3: `packages/plugin-dashboard/README.md`: two teaching snippets did not survive being
  copied. Both were verified against the package's **build artifact**
  (`dist/index.d.ts`) — export names via the TS compiler API
  (`checker.getExportsOfModule`), each changed TypeScript block compiled against
  those same declarations under `strict`.
  
  - **The `onSchemaChange` persistence example (`TS2345` as written).** The callback
    receives a `DashboardComponentSchema`, whose `name` is optional (`BaseSchema.name`
    in `@object-ui/types`), and `client.meta.saveItem(type, name, item)` declares
    `name: string` (`@objectstack/client@17.0.0`) — so
    `saveItem('dashboard', next.name, next)` is `Argument of type 'string | undefined'
    is not assignable to parameter of type 'string'` in any `strict` consumer. This was
    the one snippet on the page marked `✅ Preferred`, directly under the paragraph
    telling readers that persistence is theirs to wire, i.e. the block most likely to be
    copied whole. It now handles the missing name explicitly (narrow, then write) and
    says why in prose: the type requires it, and what the server does with an absent
    name is **not** measured here, so the example declines to send one rather than
    guessing. No production code was touched to make the old line true — `name` stays
    optional, and the identity question for SDUI dashboard nodes stays with objectui#4600.
  - **The `Object.entries(dashboardComponents).forEach(register)` loop.** `dashboardComponents`
    is a real export, but its eleven keys are component class names
    (`DashboardRenderer`, `MetricCard`, `WidgetConfigPanel`, …), not schema types — so
    the loop registered eleven names no schema author writes, tripped the
    no-namespace deprecation warning once per key
    (`packages/core/src/registry/Registry.ts:198`), and registered none of the eight
    types this package actually claims. It did not need to: those eight are already
    registered by the side-effect import on the line above it. The section is replaced
    by the family form used for the sibling plugins — the real register-key table
    (`view:dashboard`, `plugin-dashboard:metric`, `metric-card`, `object-metric`,
    `pivot`, `object-pivot`, `dashboard-grid`, `object-data-table`, with the bare-name
    fallback rule and the two internal `object-*` wrappers named honestly), plus the
    thing the old snippet was reaching for: registering an exported component under a
    key of your own. `dashboardComponents` itself keeps only a statement of measured
    fact, with no recommended usage, because the shape of that export is under
    adjudication in objectui#5064.
  
  No code, types or runtime behaviour change — the diff is one README plus this
  changeset. It declares a patch because `README.md` is in the package's published
  `files`, so the correction reaches npm with the next release.
- e05db88: A clicked cartesian mark names its own series, and the drill title reads its label
  
  objectui#4672, objectui#4682.
  
  **The dead pivoted drill.** objectui#4680 fixed what a cartesian click could
  read out of recharts 3's `MouseHandlerDataParam`, and measured the wall it could
  not get past: a chart-level click is an AXIS interaction, and recharts
  dispatches those with `activeDataKey` hard-coded `undefined`, because the shared
  cursor spans every series at that tick. A pivoted dataset chart — 2 dimensions,
  1 measure, the shape ADR-0021 introduced — needs the series to resolve its drill
  row, so every segment of every such dashboard chart stayed a dead click. The
  series was left unresolved rather than guessed, and the card carried the rest.
  
  The answer is the mark itself. This renderer draws the `Bar` / `Line` / `Area`,
  so an item-level `onClick` closes over the very `dataKey` it was rendered with —
  the series is statically known, not inferred from tooltip state.
  
  Both handlers fire for one gesture (measured: item first, chart second, sharing
  one `nativeEvent` object), so the item handler does not emit. It RECORDS its
  series, stamped with that gesture, and the chart-level handler composes the one
  event. That is the double-fire answer and the additive property together:
  
  - **one click, one drill event**, because there is one emit site — not a second
    event suppressed after the fact;
  - **a click that lands on no mark is untouched**: it records nothing and falls
    through to the objectui#4680 axis answer exactly as shipped — category, bucket
    identity, and the series only where one series is plotted. Empty plot area
    stays category-only, and "drill the whole category" was rejected as a
    different product question. Nothing that resolved before stops resolving; a
    line's `dot={false}` stroke simply GAINS the exact series where it is hit;
  - pairing on the shared DOM event rather than on a flag means a record left by
    one gesture can never be adopted by a later click.
  
  The clicked key is forwarded exactly as rendered, `''` included: the
  empty-string second-dimension group draws its own bar since objectui#4673, and
  `''` is falsy, so a truthiness test on the way out would send no series at all
  and leave that bar's drill standing on the reader's coercion instead of on what
  was clicked.
  
  **The opaque drill title.** `ChartSegmentClickEvent` gains `seriesLabel`, and
  `DatasetWidget`'s drill drawer titles itself from `seriesLabel ?? series`.
  `ev.series` stays the LOOKUP key — `findChartSeriesRow` resolves it through the
  same assignment `buildChartSeries` made — and only the title reads the label.
  
  The two strings are equal for every ordinary group, which is why reading the key
  as a title went unnoticed. They part company when a group's label cannot name
  it: the null bucket beside a record whose stored value literally spells
  `(None)`, which is objectui#4508's collision on the series axis, reachable since
  objectui#4673. Both groups then key by `chartBucketId`, and the drawer opened on
  the right records under the title `Backlog / [null]`. An internal id where a
  label belongs reads as broken DATA rather than as a broken title.
  
  Neither string can do the other's job, which is why this is a second field
  rather than a change to the first: the label is not resolvable (it is exactly
  what the colliding groups share) and the key is not showable. `seriesLabel` is
  optional and absent wherever a renderer resolved no label, so every other
  chart's title is byte-identical.
- 5ffcc14: fix(plugin-report): forward the chart chrome and series presentation `ReportChartSchema` declares (objectui#4877)
  
  A report's embedded chart forwarded exactly six keys to the registered chart
  component — `chartType`, `data`, `height`, `isAnimationActive`, `series`,
  `xAxisKey`. Everything else `ReportChartSchema` declares as authorable never
  left the report renderer, so it was inert metadata: the author writes it, the
  schema accepts it, nothing reads it.
  
  `showLegend` was the sharpest case because dropping it does not merely ignore
  the author, it INVERTS them: `AdvancedChartImpl` computes
  `legendVisible = showLegend !== false`, so an absent value means the legend is
  on and an explicit `showLegend: false` still drew one.
  
  Now lowered, under objectui#4229's ruled data/presentation split:
  
  - chrome — `showLegend`, `showDataLabels`, `colors` (both the positional-palette
    array and the per-category record), `subtitle`, `description`, `annotations`,
    `interaction`, `height`;
  - per-series presentation — `color`, `stack`, `type`, `yAxis`, `dashArray`,
    `opacity`, `variant`, matched by `series[].name` so series MEMBERSHIP stays
    with the dataset.
  
  `title` is deliberately not forwarded: the report renderer paints it as its own
  heading above the plot, and forwarding it would draw a second one inside the
  chart's frame. `aria` is not lowered either — nothing on this path reads it
  (`AdvancedChartImpl` has no `aria` prop, and this renderer hands the component a
  schema directly rather than through `SchemaRenderer`'s flat ARIA injection), so
  forwarding it would move declared-but-unread one layer down.
  
  The two helpers (`chartConfigPresentation`, `mergeAuthoredPresentation`) moved
  from `plugin-dashboard`'s `DatasetWidget` to `@object-ui/core` beside
  `buildChartSeries`, the derivation they merge onto, so both surfaces lower one
  vocabulary once instead of keeping a second copy (the duplication objectui#4389
  filed as a defect). `@object-ui/core` additionally exports `mergeAuthoredSeries`
  — the series merge alone — for a surface whose axes are bare dimension/measure
  NAME strings rather than spec `ChartAxis` objects, which is what a report chart
  declares. `DatasetWidget` re-exports both names, so its public surface and its
  rendering are unchanged.
- Updated dependencies [88085e3]
- Updated dependencies [69251bf]
- Updated dependencies [57e668f]
- Updated dependencies [516663d]
- Updated dependencies [41ac1b7]
- Updated dependencies [1eaf0a1]
- Updated dependencies [a09bc33]
- Updated dependencies [460c4d0]
- Updated dependencies [0ae27f7]
- Updated dependencies [2533ec5]
- Updated dependencies [78c0f9a]
- Updated dependencies [bbe8b86]
- Updated dependencies [8477be5]
- Updated dependencies [279fb13]
- Updated dependencies [2e82ab2]
- Updated dependencies [ad07b65]
- Updated dependencies [41f498b]
- Updated dependencies [ef0d150]
- Updated dependencies [f34226e]
- Updated dependencies [564b605]
- Updated dependencies [e1d4251]
- Updated dependencies [40d3a33]
- Updated dependencies [8b9dc62]
- Updated dependencies [1184192]
- Updated dependencies [a2a9747]
- Updated dependencies [65e88e6]
- Updated dependencies [a1609a6]
- Updated dependencies [53f23bc]
- Updated dependencies [c4533dc]
- Updated dependencies [be60815]
- Updated dependencies [37f6844]
- Updated dependencies [93de4f6]
- Updated dependencies [2b50261]
- Updated dependencies [384f30d]
- Updated dependencies [ac600e5]
- Updated dependencies [97fba31]
- Updated dependencies [232f61a]
- Updated dependencies [d374caf]
- Updated dependencies [5673576]
- Updated dependencies [c1ef923]
- Updated dependencies [911ceaa]
- Updated dependencies [98eab36]
- Updated dependencies [af5e292]
- Updated dependencies [3fbbea1]
- Updated dependencies [0bffb18]
- Updated dependencies [800f455]
- Updated dependencies [5458414]
- Updated dependencies [3241559]
- Updated dependencies [7f96b10]
- Updated dependencies [167ec42]
- Updated dependencies [616a2a5]
- Updated dependencies [6c68b13]
- Updated dependencies [0046d8f]
- Updated dependencies [f1d4748]
- Updated dependencies [bea374e]
- Updated dependencies [b1119ec]
- Updated dependencies [5607092]
- Updated dependencies [9f23d2b]
- Updated dependencies [578e025]
- Updated dependencies [af025ee]
- Updated dependencies [d109a4d]
- Updated dependencies [598c89a]
- Updated dependencies [4a0bd17]
- Updated dependencies [b8b9af4]
- Updated dependencies [31676be]
- Updated dependencies [8c0d52e]
- Updated dependencies [aff10e2]
- Updated dependencies [70a774b]
- Updated dependencies [9ce096f]
- Updated dependencies [e05db88]
- Updated dependencies [7458a41]
- Updated dependencies [ad13d63]
- Updated dependencies [5ffcc14]
- Updated dependencies [d971e51]
- Updated dependencies [97abb24]
- Updated dependencies [deb157a]
- Updated dependencies [9c60144]
- Updated dependencies [e7747f1]
- Updated dependencies [d2ce342]
- Updated dependencies [9695da7]
- Updated dependencies [ac2f332]
- Updated dependencies [a777058]
- Updated dependencies [75444e3]
- Updated dependencies [58b8346]
- Updated dependencies [2d0bd16]
- Updated dependencies [a9e17b4]
- Updated dependencies [b8ce7dc]
- Updated dependencies [dad51e5]
- Updated dependencies [1c9c342]
- Updated dependencies [787c738]
- Updated dependencies [8396656]
- Updated dependencies [dbbd38a]
- Updated dependencies [8871c14]
- Updated dependencies [93fe362]
- Updated dependencies [dfc6975]
- Updated dependencies [3cf4de0]
- Updated dependencies [c9dc811]
- Updated dependencies [144ef9b]
- Updated dependencies [138ab04]
- Updated dependencies [a0b9e91]
- Updated dependencies [99bd015]
- Updated dependencies [21e4585]
  - @object-ui/types@17.6.0
  - @object-ui/fields@17.6.0
  - @object-ui/i18n@17.6.0
  - @object-ui/react@17.6.0
  - @object-ui/components@17.6.0
  - @object-ui/core@17.6.0

## 17.5.0

### Minor Changes

- 7084f7d: `DashboardRenderer` and `ListView` serve the props they declare — the index signature stops erasing them

  Both components declared a full props interface and neither was enforced. A `[key: string]: any` on `DashboardRendererProps` and `ListViewProps` puts `string` into `keyof Props`, so `'ref' extends keyof Props` is always true and React's `PropsWithoutRef` takes its `Omit` branch — and `Omit` over a type carrying a string index signature keeps only the index signature. Every declared property was dropped from the resolved type, on both sides: the render function received `{ [x: string]: any }` (so even `schema` was `any` inside the component), and every JSX call site was unchecked. Measured on the pre-fix source, `keyof ComponentProps<typeof DashboardRenderer>` was `string | number` and `ComponentProps<typeof DashboardRenderer>['onWidgetClick']` was `any`, while the interface went on declaring `(widgetId: string | null) => void`. `ListView` measured identically for `onRowClick`. This is objectui#4422 / PR #4438's trap in the two packages that issue left unswept.

  Graded **minor, not major**: the interfaces have always DECLARED these props; the index signature erased them from the resolved type. Restoring what the interface documents is a FIX to the published contract, not a contract break — no documented capability is removed, and `any`-typed accidental passthrough was never the documented surface. Nothing in either package's README or docs endorses relying on it.

  The props each component genuinely reads but never declared are now declared by name, at the type each one lands on: `dataSource` on both, plus `onAddRecord` / `onBulkAction` / `onPageSizeChange` / `onEdit` / `onDelete` / `onBulkDelete` on `ListView`. `DashboardRenderer`'s DOM pass-through keys are derived from `toDomProps`' whitelist constant itself, so the declaration and the runtime filter cannot drift — the "declare it and forward it by name" direction `@object-ui/core`'s `dom-props` doctrine asks for, rather than reopening the spread.

  Type-only: the emitted JS for both packages is byte-identical before and after (verified by sha256 on `dist/index.js` and `dist/index.umd.cjs`), and both packages' runtime suites are untouched and green.

  Three latent defects the erasure had been hiding are fixed with it, each surfaced by the repo-wide type-check: `DashboardWithConfig` typed its widget-select handler `(widgetId: string)` while `DashboardRenderer` calls `onWidgetClick(null)` to deselect; `InterfaceListPage` built a list schema whose `viewType` was a bare `string`; and `StudioDesignSurface` forwarded a `refreshKey` prop that no component in the chain declares or reads, so it was silently dropped. Per-package structural guards now pin the shape in both packages, covering the public `forwardRef` that takes its props whole — the spelling objectui#4438's `schema`-destructuring scan could not see.

- b8bda9a: The editable dashboard grid renders dataset-bound widgets — and says so visibly when it cannot

  `DashboardGridLayout` had no dataset path at all. It never read `widget.dataset`, never imported `DatasetWidget`, and took no `dataSource` prop — so a widget authored the way ADR-0021 says to author them (`{ id, type: 'bar', dataset: 'invoices', values: ['count'] }`) fell straight through to the static-data branch and rendered nothing. Measured on the node the grid handed `SchemaRenderer`, the silence had three flavours rather than the one reported: a `bar` became `{ type: 'chart', data: [] }` (a chart drawn over nothing), a `metric` became `{ type: 'metric', value: '—' }` (an em dash, which reads as a rendered value rather than an error), and a `table` became `{ type: 'data-table', data: [] }`. No data, no diagnostic, no path to fix — on the surface registered as the `dashboard-grid` SDUI component and exported by name from the package entry.

  This is the defect objectui#4612 fixed for the RETIRED authoring shape, one level up: same surface, same silence, but the shape that is current. The sibling `DashboardRenderer` has routed these widgets through the governed `queryDataset` path since ADR-0021, so the cure is that surface's own mechanics rather than a second dispatch idiom — the `datasetBound` predicate decided per widget, and `DatasetWidget` picked at the render site.

  `DashboardGridLayout` therefore gains an optional `dataSource` prop, forwarded to `DatasetWidget` for dataset-bound widgets. A dataset-bound metric now also takes the shared `Card` wrapper, matching the sibling: `DatasetWidget` renders just the value, so without the card it would show as bare text with no title beside its neighbours.

  A dataset-bound widget arriving with NO data source renders a visible state, never a blank. No new placeholder was declared for it: `DatasetWidget`'s own no-capability rendering — an alert reading "This data source does not support dataset queries." — was measured to render visibly when handed no adapter, so routing through it unconditionally cures both halves with one diagnostic and one wording. That case is not hypothetical: `dashboard-grid`'s SDUI registration declares only `title` and `className` inputs, so schema-driven hosts render this component with no adapter at all, and every such host keeps working exactly as before.

  Nothing else moves. The objectui#4612 legacy sentinel keeps its position and its verdict — the two conditions are mutually exclusive by construction, since the shared detector returns false the moment a widget carries `dataset` — and static-data widgets, `options.data` provider widgets and legacy-retired widgets all render as they did and never reach the dataset query. The new prop is additive and optional, so existing call sites are untouched.

- 8640cec: One legacy detector, two dashboard surfaces — the editable grid stops rendering a silent blank chart

  framework#3320 retired the pre-ADR-0021 inline-analytics widget shape (top-level `object` + `categoryField` / `valueField` / `aggregate`, pivot `rowField` / `columnField`) and shipped a graceful fallback for the stored metadata that still carries it: a visible tile reading "This widget uses a retired data format. Edit it to bind a dataset." The fallback was applied to `DashboardRenderer` and to nothing else. `DashboardGridLayout` — separately exported, and registered as the `dashboard-grid` SDUI component — had no sentinel at all, so the identical stored widget fell through to its static-data branch with `data: []`. Same metadata, same product, two different outcomes: a rebind prompt on one surface, a silent blank chart on the other. The blank is worse for the author than the pre-retirement state, because it carries no chart, no diagnostic and no path to fix — the exact outcome the retirement's own test header says must not happen.

  The fix is not a second copy of the condition, because one copy is why the defect existed. The detector and the placeholder now live in a single module (`legacyRetiredWidget.ts`) that both surfaces import; `DashboardRenderer`'s observable behaviour is unchanged, pinned by its existing suite, and the new grid suite mirrors that suite's structure on the surface nobody had pinned. Four positive cases go from blank to placeholder, two of them the widget shapes stored byte-for-byte in the schema catalog's `filtered-dashboard` entry.

  The negative controls are the load-bearing half, because the retired shape is one character away from a live one. `options.data = { provider: 'object', … }` carries its OWN nested `object` and `aggregate`: it is a different, still-live authoring surface, read off the widget's data rather than off the widget top level, and it keeps rendering untouched — as do dataset-bound widgets and static-data widgets, on both surfaces. `DashboardRenderer`'s pivot arm stays deliberately surface-local rather than shared: it returns the placeholder for the entire pivot family because that surface emits no pivot block at all, which is a fact about what it can draw, not about the widget being legacy. The grid does draw pivots, from static data and from the provider config, so exporting that arm would have retired two working branches. A legacy pivot is caught on both surfaces by the shared sentinel instead, via the top-level `object` it carries.

- f244273: `MetricWidgetProps` / `MetricCardProps` declare the DOM pass-through their spread has always accepted

  Both KPI components end their prop list with a `...domProps` spread onto the Shadcn `Card`, and objectui#4357 (PR #4428) kept that spread deliberately — it is their only accessibility pass-through, and removing it would delete the only way a host can put an `id`, a `role` or an `aria-label` on a KPI card. Neither props interface declared any of it. So the type refused what the runtime accepted: a JS consumer, and every SDUI author going through `SchemaRenderer` (untyped at that boundary), got the pass-through, while a TypeScript consumer importing the component directly got `error TS2322` on `id` / `role` / `aria-label` and needed a cast.

  `MetricWidgetProps` now extends `React.HTMLAttributes<HTMLDivElement>`, and `MetricCardProps` extends the same minus `title`. That is the repo's measured convention for an exported props interface that spreads onto a host element (`PageHeaderComponentProps`, `ChatbotProps`, `ChatbotEnhancedProps`, `TypingIndicatorProps`, `RefreshIndicatorProps`, `FieldProps`, and shadcn's `BadgeProps`), and the `Omit` carve-out is `ComboboxProps`'s spelling for a name the component's own contract owns.

  Graded `minor` rather than `patch` per the objectui#4403 precedent: two exported interfaces widen. The widening is purely additive for existing callers — every prop that compiled before still compiles, and nothing narrows — so no source change is required to upgrade.

  Semantics worth knowing, because both are contract statements rather than incidental:

  - **`MetricCard.title` stays the heading.** HTML's `title` is a tooltip; this card's `title` is its heading, in the `I18nLabel` vocabulary, destructured out and rendered into `CardTitle`. No `title` attribute has ever reached this element, so the inherited DOM `title` is omitted rather than declared and silently dropped — the "declared but not delivered" failure this repo treats as first-class (objectui#3290, objectui#3222). `MetricWidget` has no such collision (its heading is `label`) and extends the DOM attributes whole.
  - **`MetricWidget.onClick` stays zero-arg**, narrower than the inherited `MouseEventHandler`, because the same handler is wired to Enter/Space where there is no mouse event to hand over. A zero-arg function is assignable to the inherited signature, so callers already passing `(e) => …` keep compiling.

  Not declared, deliberately: the schema-shaped keys `SchemaRenderer` injects (`schema` / `bind` / `events` / `props` / `ariaLabel` / `ariaDescribedBy` / `dataSource`). None is an HTML attribute name, all seven are destructured out before the spread, and declaring them would re-assert as public contract exactly what PR #4428 stripped from the DOM. They stay in `SchemaHostProps`, intersected in at each component's own signature — accepted so the renderer can inject them, never part of the documented authoring surface.

  Zero runtime change: no component body was touched, and PR #4428's pins pass untouched.

- c1d939f: One `SchemaNode`, and one label vocabulary — the union wins, and labels resolve where the locale lives

  Two packages published a type called `SchemaNode` and they were not the same type. `@object-ui/core` hand-declared `interface SchemaNode { type: string; … [key: string]: any }`; `@object-ui/types` exported `type SchemaNode = BaseSchema | string | number | boolean | null | undefined`, whose own doc comment names `'Plain string'` a valid node. Both were exported under one name from packages the same consumers import together, so which declaration a call site got depended on which package it happened to import from — #4548's canary measured 19 of 35 errors as exactly that collision. Core's declaration is now a re-export of types', so there is one declaration left to disagree with. Core's entry surface is unchanged: `dist/index.d.ts` is byte-identical across the change.

  Reconciling it exposed a real defect rather than a mechanical narrowing, which is why the first attempt was withdrawn instead of forced. The spec bridges write `spec.label` — the spec's `I18nLabel`, an INLINE locale map like `{ en: 'Owner', 'zh-CN': '负责人' }` — into `node.label`, and `BaseSchema.label` declared `string`. Under core's old index signature that assignment was invisibly `any`; under one honest `SchemaNode` it is a type error. `BaseSchema.label` and `.description` therefore now accept `string | I18nLabel`, and the two bridge assignments compile with their expressions untouched.

  Resolution happens at READ time, in the renderer, against the display locale — not at the bridge. Resolving at the bridge was measured unimplementable: it is a plain class method that cannot call a hook, `BridgeContext` declares no locale, and `updateContext()` has zero callers, so a bridge-resolved label would freeze one audience's language into the node tree with no re-translation channel. React's own invalidation re-translates for free at the read site.

  The widening turned every blind `schema.label`-as-string read into a named compiler error, and that inventory is the audit: it named four sites repo-wide, all one class — the label reaching a React child position, where a map does not render as `[object Object]` but THROWS `Objects are not valid as a React child`, failing the whole subtree. Three are `@object-ui/components` renderers (`filter-builder`, `sidebar-group`, `dropdown-menu`), which now resolve with the spec's own `resolveI18nLabel` against `useDisplayLocale()`. The fourth is `plugin-dashboard`'s `DashboardGridLayout` heading, which resolves with `pickLocalized` against the active UI language — matching the widget-title resolution already in that same component rather than putting two resolvers and two disagreeing locale channels in one render; the two resolvers are limb-for-limb twins with a parity test pinning them.

  One interface now carries both label vocabularies two properties apart — `label`/`description` are the spec's INLINE map, `ariaLabel` is the KEYED bundle reference — and each accepts the other's shape vacuously. That confusability is objectui#4167's known hazard, inherent to the spec's `I18nLabel` design; both shapes are named with cross-referenced doc comments stating which resolver owns which slot, and a pin asserts the two unions do not collapse into each other.

  Finally, the spec bridges declare their return type as `BaseSchema` instead of the union. Both bridges end in a single `return node` on an object literal, so the union described nothing real while forcing a narrowing at every read — 272 mechanical errors across five suites in the first round. That change is a type annotation only; the emitted JavaScript is byte-identical.

- 36310dc: `formatPercent` groups its output and follows the display locale — the last
  tooltip/cell channel (objectui#4553).

  PR #4557 threaded the gantt tooltip's number and currency rows and measured that
  the percent row could not follow: `formatPercent(value, precision)` took no
  locale parameter, and its whole body was
  `${percentDisplayValue(value).toFixed(precision)}%`. It built no
  `Intl.NumberFormat` and never reached `formatDisplayNumber` — so unlike its
  siblings it did not render in the MACHINE's locale, it rendered in **no** locale:
  an ASCII decimal mark, never a grouping separator, byte-identical on every
  machine.

  **English output MOVES, and that is the fix.** Because the function never
  grouped, `1235%` was wrong in en-US too, not only in German. Grouping and locale
  therefore land together:

  |            | before  | after          |
  | ---------- | ------- | -------------- |
  | en, 1234.5 | `1235%` | `1,235%`       |
  | de, 1234.5 | `1235%` | `1.235\u00a0%` |
  | de, 80     | `80%`   | `80\u00a0%`    |

  Values below the grouping threshold are unchanged in English (`80%`, `12.5%`,
  `33.33%`), so the move is confined to four digits and up. German changes at every
  magnitude, because the no-break space before the sign is part of the locale's
  percent convention — which is what routing through `Intl` buys over appending a
  literal `%`.

  The scaling contract is untouched: `percentDisplayValue` still disambiguates a
  fraction-stored percent (`0.8` → 80%) from a whole one, so the list cell and the
  dashboard measure formatter still agree.

  Consumers are threaded in the same change, the parameter never landing
  speculatively:

  - **fields** — `PercentCellRenderer`, on BOTH of its paths. Its whole-percent
    branch (`progress` / `completion` fields, which store 0-100 and must skip the
    fraction scaling) was a second bare `toFixed` call; leaving it behind would
    have made one grid internally inconsistent, so both branches now share one
    locale-aware body and differ only in the scaling policy.
  - **plugin-gantt** — the tooltip percent row, completing objectui#4553's switch.
  - **plugin-grid** — the mobile card's percent cell, which sits in the same
    density row as a date cell objectui#4272 had already localized.
  - **plugin-dashboard** — `renderFieldValue`'s percent branch. It is a plain
    function rather than a component, so it takes the locale as an optional fourth
    parameter beside the `tenantCurrency` already threaded that way, and both of
    its callers pass it and declare it in their memo dependency arrays.

  Bumps follow each package's own `.d.ts` diff, measured in both directions.
  `@object-ui/fields` and `@object-ui/plugin-dashboard` are `minor` on the
  objectui#4272 / PR #4544 precedent — quoted from that changeset: "`@object-ui/fields`
  is `minor` because `formatDateTime`'s new optional parameter is visible in the
  package's entry `.d.ts`; the plugin packages' own `.d.ts` files are
  byte-identical, so their change is module-local." Here `formatPercent` and
  `renderFieldValue` each gain an entry-visible optional parameter, while
  plugin-gantt's and plugin-grid's `.d.ts` files are byte-identical and stay
  `patch`.

### Patch Changes

- ee26e65: Analytics: the dimension label net's fetch-and-memo glue is written once, not once per surface

  PR #4388 (objectui#4330) put the same React glue on two surfaces — the dashboard's `DatasetWidget` and plugin-report's dataset block. The resolution RULES were never duplicated (both call the same `@object-ui/core` helpers), but the wiring around them was: read the object schema through the host's authenticated `apiFetch`, keep the fetched metadata locale-free in state, derive the label maps in a render memo. Two copies meant two statements of the same two bug fixes, which is a drift surface rather than a defect — nothing a user could hit today, filed as objectui#4389 so it was retired deliberately.

  It is now split along the layer that can actually hold each half. `@object-ui/core` gains the React-free parts — `loadDimensionFieldMeta` (the base-object read composed with the dimension walk), `deriveDimensionLabelMaps` (the locale-applying derivation) and `dimensionOptionTranslator` (binding the bundle resolver to the object that OWNS a terminal field, which for a dotted path is the relationship target). `@object-ui/react` gains `useDatasetDimensionLabels` / `useDatasetDimensionMeta`, the React wiring that cannot live in core, beside the `useViewData` / `useElementDataSource` / `useDiscovery` hooks that already read `SchemaRendererContext` the same way. Both plugins consume it; the dashboard keeps its chart-only per-category colour and category-order derivation layered locally, since a table renders no palette.

  The card originally proposed `@object-ui/core` as the whole glue's home. That home was disproven by measurement and retired in the card's PM RULING #2: `SchemaRendererContext` is defined in `@object-ui/react`, which depends on core, so core importing it back is a cycle — and core is React-free by declaration, by content, and by the topology in AGENTS.md. objectui#3367 had already ruled this direction for the same family (core-canonical logic, react re-exports).

  Behaviour is unchanged by construction: same read count, same best-effort fallback, same memoization boundary. The two bug fixes are now stated once and pinned at the shared hook — the read rides the host's authenticated `apiFetch` (objectui#4121, pinned by asserting that a new channel re-issues the read, i.e. that it really is in the effect's deps), and the fetched metadata stays locale-free (objectui#4030 / PR #4324, pinned by switching language at runtime and asserting the labels flip with no second metadata read). All 39 assertions PR #4388 landed across both surfaces pass unchanged, and their files are byte-identical to before.

- 5900ac5: Analytics surfaces now run resolved select-option labels through the locale bundle — the chart legend and the related list on one page stop disagreeing

  A dashboard widget grouped by a `select` field rendered the option's authored English label while the related list beside it rendered the translation. The decisive evidence in objectui#4030 is the stored value `orion`: the chart read `Orion Engineered Carbons`, a string with no resemblance to the value and matching the object's `label` byte for byte. So the analytics path had already RESOLVED the option label — it simply never ran the result through the i18n bundle before display. (`domestic → Domestic` differs from its value by case alone, which is why the first diagnosis, "the report groups by stored value", was wrong.)

  There is exactly one resolution channel and this change reuses it rather than adding a chart-side dialect: `fieldOptionLabel` from `useObjectLabel`, i.e. `{ns}.fieldOptions.<object>.<field>.<value>` — the convention `@objectstack/spec` names objectui as the reader of, and the one list, form, kanban and record-picker surfaces already translate select options through. The bundle is applied ONCE, at the output of the label net that landed in objectui#4053/#4263, on the shared option list every consumer reads: chart axis and legend, the table/pivot cells of a dotted dimension, that table's CSV export, per-category colours and the declared category order. `@object-ui/core` gains `localizeFieldOptions` (the pure mirror of `translateOptions`), an optional translator on `buildDimensionLabelMap`, and `resolveDimensionFieldMeta` — the same single relationship walk `resolveDimensionFieldOptions` performs, now keeping the object that OWNS the terminal field, because for `crm_account.industry` the bundle key is `crm_account`, not the dataset's base object.

  Two properties the fix is shaped around. The rows reach this net keyed either way — by stored value when the server did not resolve the dimension, by the English label when it did (ADR-0021) — and the reported screen is the second case, so the map answers to both keys and lands on the same translated display. And identity is untouched: `relabelDimensions` still rewrites display only, so a drilled chart segment clicked as `欧励隆` filters by `orion`, bucket ids and pivot totals keep their raw keys, and an option with no bundle entry (or an `en` console) renders exactly the authored label it renders today.

  The per-locale work moved from the metadata fetch into the render, so switching language now re-labels in place instead of waiting for a refetch.

  Not covered, and unchanged here: a LOCAL select dimension on a table/pivot, whose label the server resolves and whose client-side net is deliberately off (objectui#4263), and a dashboard global filter's own field label, which has no object name in its metadata to key a bundle lookup with — tracked on objectui#4030.

- 3c6e84c: Dashboard `combo` widgets draw as combos on the dataset path — the dataset owns the data, the author owns the presentation

  A widget authoring the spec's own combo shape — `series[].type` plus `series[].yAxis: 'left'|'right'` and two `yAxis` entries — rendered as two bar series on one shared axis. Measured in the DOM: 2 bars, 0 lines, 1 y-axis, where 1 bar, 1 line and 2 axes were authored, so a percentage measure was plotted against a raw count's scale.

  Two halves caused it, and fixing either alone leaves a worse state than before. `CHART_TYPE_MAP` had no `combo` entry, so a `combo` widget fell through its `?? 'bar'` default — bars, whatever the series said. And `chartConfigPresentation` refused to forward `series` / `xAxis` / `yAxis` at all, on the stated grounds that they are derived from the dataset selection, so the per-series mark and the axis binding could never reach the renderer even once the family resolved.

  That belief was half right. The dataset does own the series MEMBERSHIP — which columns become series, which rows, which buckets — and it still does: an authored entry naming a measure the dataset did not select is ignored, and a derived series the author said nothing about keeps the family default. What the dataset never owned is the PRESENTATION carried on those same objects: the per-series mark, its left/right axis binding, label, colour, stack, and the axis definitions' title, format, min, max, step, grid and position. Those are the author's, and they now merge onto the derived bindings by name/key match with the explicit binding winning — one merge function, not a spread per attribute. The split runs through the two binding keys: `ChartSeries.name` and `ChartAxis.field` name a column and stay with the dataset; everything else on the object travels.

  This is objectui#2880's S2 rule, which PR #2883 landed in `ObjectChart` and which the dataset path never carried over. Dropping `ChartAxis.field` on the way through is what makes forwarding the axes safe rather than merely guarded: it is the one key by which an authored axis could have named a series, since the renderer synthesises series from `yAxis[].field` when a chart declares none.

  Two consequences beyond the reported bug. A non-combo widget can now declare one line series and get the combo the renderer already knew how to derive from disagreeing series types. And a `compareTo` overlay inherits its own measure's mark and axis, so the comparison of a bar-on-the-left measure no longer draws as a line on the right the moment the chart becomes a combo.

  Dashboards that never authored `chartConfig.series` or `chartConfig.yAxis` emit exactly what they emitted before.

- 0bf3f44: `DashboardRenderer`'s widget grid now passes only whitelisted DOM props to its container (objectui#4432)

  `view:dashboard` resolves to this component, so `SchemaRenderer` handed it the dashboard node's own keys, the contents of the node's `props` container, the ARIA it resolved and the host's trailing props — and every key the component did not destructure was spread raw onto the grid container. React writes unknown lowercase attributes through in silence and stringifies object values, so the failure was invisible. Measured through the real SDUI path: **13 non-DOM attributes**, including `events="[object Object]"`, `props="[object Object]"` and a camelCase `arialabel` sitting next to the resolved `aria-label`, so the element carried each ARIA value twice under two spellings — one of them meaningless to assistive technology.

  The container is now consume-or-whitelist per objectui#4425 phase 2: only `toDomProps`' output reaches the element, and it is spread FIRST so the component's own computed attributes stay authoritative. The resolved `aria-label` / `aria-describedby`, `role`, `id`, `tabIndex`, `className` and the `data-*` family still arrive — dropping them would have been an accessibility regression dressed as a leak fix, so the new pin asserts the delivered set exactly, not just the absent one. Both layout branches are covered: the responsive desktop grid and the mobile stack spread the same props onto the same host element.

  Three behaviours move with the spread, all of them consequences of a trailing spread that used to override the component's own computed props:

  - **`onClick` now has one carrier.** It is a declared DOM pass-through key AND this container computes a design-mode background handler, and the old spread let the incoming handler replace the computed one — so a host that passed `onClick` silently lost background deselection. Both run now, container affordance first. An authored non-function `onClick` (SDUI spells click behaviour `events: { onClick }`, which is data and is dropped) is ignored instead of handed to React, which used to throw on it.
  - **An authored `style` no longer replaces the computed grid layout.** `style` is not in the SDUI pass-through set, and this container computes its own `gridTemplateColumns` / `gridAutoRows` / `gap`; an authored `style` used to overwrite all of it and collapse the grid.
  - **An authored `data-user-actions` no longer overrides the value computed from the `userActions` prop.** The `data-*` family still passes the whitelist; only this one collision with a computed attribute resolves the other way now.

  The injected `disabled` verdict is also dropped rather than forwarded. Nothing in this component ever read it: it only became a `disabled` attribute on a container element that has no such attribute, which is the leak, not a behaviour.

- eb7f586: Dashboard dataset measures follow the display locale (objectui#4566).

  `formatMeasure` and `formatDimensionValue` in `@object-ui/core` formatted every
  value with a bare `undefined` locale tag at all three of their `Intl` sites.
  `undefined` is not "the user's locale", it is the MACHINE's — neither of the
  repo's two locale channels. A German session read a dashboard KPI as `1,234.5`
  next to a grid cell rendering the same number as `1.234,5`, and inverted
  separators read as a different number, not as an unstyled one.

  Both functions take the display locale as a new OPTIONAL LAST parameter, and
  `DatasetWidget` threads `useDisplayLocale()` into every site it formats through:
  the KPI, the grouped table's measure and dimension cells, and the cross-tab's
  header labels and cells.

  **English output does not move**, and that is the discriminator against the
  sibling fix. These sites already went through `Intl` with default grouping, so
  the only thing that changes is WHOSE locale is used:

  |                   | before      | after                 |
  | ----------------- | ----------- | --------------------- |
  | en, 1234.5 `0.0`  | `1,234.5`   | `1,234.5` (unchanged) |
  | de, 1234.5 `0.0`  | `1,234.5`   | `1.234,5`             |
  | de, 1234.5 EUR    | `€1,234.50` | `1.234,50 €`          |
  | de, 0.6083 `0.0%` | `60.8%`     | `60,8%`               |

  Contrast objectui#4553, where `formatPercent` had never grouped at all and
  moving en `1235%` → `1,235%` WAS the fix.

  Omitting the new argument reproduces the previous output byte for byte, so
  callers that do not thread a locale yet are unaffected.

  Two behaviours are deliberately preserved rather than "improved" alongside the
  locale fix, both measured:

  - **Integers stay verbatim.** The integer branch renders no separator and no
    decimal mark, so a locale has nothing to change there — and routing it through
    `Intl` WOULD change it (a locale with its own numbering system re-digits it,
    and `1e21` expands to 22 digits).
  - **The percent sign stays a literal suffix.** `Intl`'s `style: 'percent'`
    re-scales by 100, and that round trip loses precision at the top of the range
    (en `100,000,000,000,000,000,000,000%` becomes
    `99,999,999,999,999,990,000,000%`). The consequence — a German list cell
    writing `1.234,5 %` with a no-break space where a dashboard measure writes
    `1.234,5%` — is filed separately rather than smuggled in behind a locale fix.

  `@object-ui/core` is `minor` because two of its ENTRY exports gained an optional
  parameter (measured in the built `.d.ts`). `@object-ui/plugin-dashboard` is
  `patch`: its published declarations are unchanged — `buildPivot`'s new optional
  parameter is internal, as that function is not on the package's `exports`
  surface.

- 54d34d2: A dashboard chart's null-value bucket now reads the app's language instead of the English `(None)`

  `buildChartSeries` groups rows whose category value is `null` under a labelled bucket, so the group draws as a bar instead of vanishing off the axis (objectui#4466). The label comes from the caller: `@object-ui/core` is React-free, cannot read the locale bundle, and falls back to the English constant `(None)`. `ObjectChart` passes its resolved label and localizes; `DatasetWidget` called the same helper with no options, so a dashboard widget in a zh app labelled the bucket `(None)` while the standalone chart one panel over labelled it `(未指定)`. It now passes `chart.nullCategory` from the i18n channel, which every locale pack already carries.

  The same label goes to `findChartSeriesRow`, and that half is what keeps the bar clickable. That helper is the inverse map behind segment-click drill-through: it compares the clicked category against its own copy of the bucket label, defaulting to the same English floor. Passing the localized label to only the forward call would draw a bar reading `(未指定)` while the drill matched `(None)` — the click resolves to no row and the drawer never opens, which is a worse outcome than the untranslated word this fixes. Both calls now read one binding, so they cannot drift apart.

  Nothing else moves: non-null categories chart and drill exactly as before, an `en` app still reads `(None)` (now via its locale pack rather than the hardcoded floor), and a widget over data with no null group is untouched.

- ee7a68d: `DatasetWidget`'s option-color / dimension-label probe now rides the host's
  authenticated fetch (`SchemaRendererContext.apiFetch`) instead of the bare global
  `fetch`.

  The one metadata read the effect makes — `GET /api/v1/meta/object/{object}` — went
  out on the global `fetch`, so in a hosted console it skipped whatever the host
  supplies on that channel (Authorization / tenant headers, base-URL rewrite,
  draft-preview params). A bearer-token session carries its credential in a header
  rather than a cookie, so `credentials: 'include'` alone left this read
  unauthenticated. The effect is best-effort and swallows every failure, which made
  the symptom silent: a dataset chart's semantic per-category colors and its
  dimensions' value → label maps simply never applied, and the widget fell back to
  the positional theme palette and the raw stored values on the axis.

  Standalone embeds are unaffected — with no provider (or a provider that supplies no
  `apiFetch`) the probe still uses the global `fetch`, the same documented fallback
  `useRecordEditable` and `provider: 'api'` view sources use.

  This is the `plugin-dashboard` twin of the same fix made to `plugin-charts`'
  `ObjectChart`.

- 436681e: fix(dashboard): resolve a dotted dimension's labels on table and pivot dataset widgets

  A dataset widget's client-side dimension-label safety net returned early for
  `table` / `pivot` / metric widgets, so a DOTTED dimension (`crm_account.industry`)
  rendered the raw stored enum (`education`) there — the same symptom objectui#4053
  fixed for charts, on the widget types its fix did not reach.

  The early return stays for LOCAL dimensions, which is what made it correct in the
  first place: on a table the server resolves those labels (ADR-0021), so running
  the client net for them would be a second resolution of an already-resolved
  value. It now opens only for dotted paths — the case the server is silent on too —
  reusing the existing `resolveDimensionFieldOptions` walk unchanged, multi-hop
  paths included. A table with no dotted dimension resolves nothing and issues no
  metadata read at all, so those widgets render byte-identically.

  A pivot's marginal totals take the same relabel as its rows, because their bucket
  ids are re-derived from the dimension values that the headers are built from; the
  CSV export follows the table's cells for the same reason. Drill-through still
  filters by the stored value — the relabel preserves row order and count, so the
  raw rows it indexes stay aligned.

  Metric widgets are unaffected by design: that branch renders one measure value
  and its header label and puts no dimension value on screen, so it has nothing to
  resolve.

- 613b167: A dataset dimension on a dotted relationship path now renders its option labels instead of the raw stored enum

  A `DatasetDimension` whose `field` is a relationship path (`crm_account.industry`) got no select-option resolution at all: the chart plotted `education`, `finance`, `manufacturing` — the database column, unresolved — while the **same underlying field** reached as a **local** dimension rendered `Education`, `Finance`, `Manufacturing` beside it on the same dashboard. Nothing errored, so the widget just quietly showed database enum values to end users; on a non-English deployment those are words that appear nowhere else in the UI, since every form and list shows the translated label.

  The label lookup read options as `baseObject.fields[<path>]`, which only ever matches the local spelling. For a dotted path the options live on the **related** object, so the lookup missed and the renderer fell through to the stored value.

  The object-resolution step of that one lookup now walks the path: each segment before the last must be a declared relationship (`lookup` / `master_detail`, target read from `reference` / `reference_to` / `referenceTo` / `reference_to_object`), and the terminal field's options are read off the object that actually owns it. This is the same lookup for both spellings rather than a dotted-path variant beside it — a single-segment path never enters the walk and resolves exactly as before, so the local and joined paths cannot drift apart. Multi-hop paths (`crm_account.owner.department`) resolve too, which is the shape the dataset designer already emits.

  Hops ride the caller's existing `GET /meta/object/:name` channel — the same authenticated read that fetched the base object — so no new fetch layer is introduced, and objects are fetched once per resolution even when several dimensions share a prefix. Every failure stays best-effort: a segment that is not a relationship, a target that cannot be loaded, or a terminal field with no options yields no mapping and the raw value survives, exactly as it does today.

  Applies to both surfaces that carried this lookup: dashboard dataset widgets (`DatasetWidget`) and the chart view's dataset path (`ObjectChart`).

  Scope: this ends at "the label is in hand". Whether that label then passes through the i18n bundle is a separate gap tracked upstream as objectstack#5076.

- bb68488: An inline per-locale label now renders its locale's string at the thirteen read sites the `@objectstack/spec` 17.0.0-rc.6 bump exposed

  rc.6 widened `I18nLabel` from `string` to `string | Record<string, string>`, so an author may write `label: { en: 'Owner', 'zh-CN': '负责人' }` anywhere the spec accepts a display label. PR #4169 repaired eight such sites; these thirteen were invisible to it because the five packages involved build through vite/rolldown, so `turbo run build` never type-checks their sources — only `turbo run type-check` does. All thirteen are now resolved through a shared resolver against a real locale, and `turbo run type-check` is 78/78 with zero errors.

  | package                       | what an author can now write and see                                                    |
  | ----------------------------- | --------------------------------------------------------------------------------------- |
  | `@object-ui/layout`           | `NavigationArea.label` — the sidebar area switcher's button and its tooltip             |
  | `@object-ui/plugin-list`      | `ViewTab.label` — the inline pill row, and the mobile dropdown's trigger and menu items |
  | `@object-ui/plugin-dashboard` | `DashboardWidget.title` — the widget card heading and its `title` attribute             |
  | `@object-ui/plugin-designer`  | `DashboardWidget.title` — the widget card and the preview tile                          |
  | `@object-ui/app-shell`        | `ActionParam.label` **and** each `ActionParam.options[].label`                          |

  **Patch, not minor, in every case: no public surface changes meaning.** Every entry above is a read site that previously could only be reached with a value the type system rejected, so no caller's working code changes behaviour. `@object-ui/app-shell` is the only package with an exported-type change and it is purely additive on the authoring side — `RawActionParam.label` and `RawActionParam.options[].label` widen to `I18nLabel` (they accept strictly more), `ResolveActionParamsContext` gains an optional `locale`, and the new `RawActionParamOption` names the authoring shape that was previously spelled with the resolved one. What `resolveActionParams` **emits** is unchanged: `ActionParamDef.label` and its options' labels are still plain `string`s.

  Two consequences worth knowing:

  - **The dashboard designer's title input is deliberately read-only for a map-valued title.** Resolving a per-locale map into a single-line input and writing `e.target.value` back would collapse every other locale on the first keystroke, so the write is guarded and an inline map survives an unrelated edit-and-save round trip untouched — the same conservative branch #4169 took for `DashboardWidgetInspector`. What Studio should actually offer for authoring a per-locale label is objectui#4163 part 2, which is unclaimed and pending design.
  - **`@object-ui/layout` resolves at the spec's `en` default, not the viewer's language.** That package carries no i18n dependency by design (its whole i18n story is injection), and `AppSchemaRendererProps` exposes no locale to thread. The choice and what would change it are documented at the call site.

- 326a70f: Analytics: a LOCAL select dimension on a table / pivot widget — and on a dataset-bound report — now renders its option label through the locale bundle

  A dashboard table grouped by a select field showed `Domestic` on a zh-CN console while the related list on the same screen showed 国内. The value was never untranslated by accident: the server resolves that dimension's display label (ADR-0021) and hands the row over carrying the object's AUTHORED English label. The locale bundle is keyed by the option's stored VALUE (`{ns}.fieldOptions.<object>.<field>.<value>`), so translating one needs the option LIST — and the table path deliberately loaded no object metadata at all, which is why objectui#4030 / PR #4324 fixed charts and dotted dimensions and left this half open.

  Table, pivot and the dataset report block now take the one metadata read that gives the bundle something to translate against, and feed it to the SAME seam #4324 landed (`resolveDimensionFieldMeta` → `localizeFieldOptions` / `buildDimensionLabelMap` → `relabelDimensions`). No second resolution dialect: the map carries both the stored value and the authored label as keys, and the relabel is value-wise and idempotent, so a value the server already resolved lands on the same display it would have from the raw value. Cells, pivot headers on both axes, the server's marginal totals, the CSV export and a report's embedded chart all read the one map, which is what keeps a subtotal's bucket lookup meeting the header it belongs to.

  Untranslated apps are unchanged by construction: with no bundle entry the display equals the authored label, no key is emitted, and the rows come back by identity. Identity keys stay untranslated — a drilled row or cell still filters records by the values the server sent, and measures still export as bare numbers.

  This deliberately amends the acceptance boundary objectui#4263 landed ("a local-only table issues no metadata read"), which was ruled for label RESOLUTION before the read had a second consumer. The pins that stated it are rewritten in place, in the same change, and say so.

- 7e4f0e5: fix(dashboard,i18n): KPI cards and dashboard filters resolve authored labels instead of dropping them (#4032)

  A `type: 'metric'` dashboard widget rendered raw English while every other widget
  type on the same dashboard rendered the translation, and dashboard filter chips
  rendered `[object Object]` or the raw stored value. Both come from the same
  cause: authored labels reaching a render site that could not read the
  vocabulary `@objectstack/spec` actually admits.

  - **KPI cards rejoin the widget translation channel.** The self-contained
    `metric` branch built its own label from the raw `widget.title`, so the
    `{ns}.dashboards.{dash}.widgets.{id}.title` value the renderer had already
    resolved was computed and thrown away. It now reads that channel like every
    other widget header.
  - **The three private `resolveLabel` copies** (`DashboardRenderer`,
    `MetricWidget`, `MetricCard`) are gone. Each read the retired
    `{ key, defaultValue }` key-reference form and ended `defaultValue || key`, so
    handed the inline per-locale map the spec admits today they returned nothing —
    a KPI card with a map title rendered the literal string `metric`. All three
    now use `pickLocalized`, the resolver already used for this vocabulary
    elsewhere in the package.
  - **Dashboard filter labels and static option labels resolve per locale.**
    `DashboardFilterDef.label` widens to `string | I18nLabel`, the filter bar
    resolves before rendering (fixing `[object Object]: All` in the trigger, and
    in `aria-label` / `placeholder`), and the `def.label || def.name` gate now
    tests the RESOLVED string — an object is always truthy, so it never reached
    the fallback before.
  - **Option labels are no longer discarded.** `normalizeFilterOptions` coerced a
    map label to the raw stored value in every locale, English included, so
    `{ value: 'domestic', label: { en: 'Domestic', … } }` displayed as `domestic`.
    The pair shape is still normalized; the label vocabulary is preserved for the
    render side to resolve.
  - **`DashboardComponentSchema.globalFilters` is bound to the spec's
    `GlobalFilter`** instead of restated by hand. The restatement was both too
    narrow (`label?: string`, which is what made these read sites invisible to
    `tsc`) and too wide (it declared a bare-string option shorthand the spec
    rejects at publish).

  Plain-string labels are unaffected and render byte-identically.

- 306c101: KPI cards no longer write their own schema onto the DOM — `MetricWidget` and
  `MetricCard` keep `SchemaRenderer`'s schema-shaped props out of the `...props`
  spread (objectui#4357).

  Both components are two things at once: an SDUI block reached through
  `SchemaRenderer`, and a plain React component a host may render directly. The
  React half wants a `...props` spread on its root so callers can pass `aria-*`,
  `data-*`, `id`, `role`. The SDUI half means that spread also received the node's
  own metadata — and React writes unknown lowercase attributes straight to the DOM,
  stringifying object values. Every KPI card therefore carried
  `schema="[object Object]"`, and a widget authored with events, a binding or a
  props container carried `events="[object Object]"`, `bind="data.revenue"` and
  `props="[object Object]"` beside it.

  Seven props were measured arriving at the call site that are not HTML attribute
  names — `schema`, `events`, `props`, `bind`, `ariaLabel`, `ariaDescribedBy` (the
  last two are the camelCase authored forms of ARIA the renderer already emits in
  their dashed spelling) and `dataSource`. They are destructured out; the spread
  survives untouched for everything that IS a DOM attribute: `id`, `name`, `role`,
  `disabled`, `aria-*`, `data-*`, `className`. Nothing else about the render moves
  — no text, no class, no element.

  `dataSource` is the one that only a live dashboard shows. It is not a schema key
  (the renderer strips the schema's own `dataSource` binding by name); it is the
  injected adapter `DashboardRenderer` hands its `SchemaRenderer` call, which
  arrives through the renderer's trailing props. Every fixture in this package
  renders without an adapter, so it read `undefined` and wrote nothing — while
  every deployment that actually loads data put `datasource="[object Object]"` on
  the card. The pin renders a dashboard with an adapter so the case that only
  production had is now a test.

  The cost of this was never visible; it was that the defect poisoned the
  assertion this area attracts. objectui#4163 pins
  `not.toContain('[object Object]')` on the dashboard grid, and objectui#4032
  wanted the same pin on the metric path but could not write it: the card carried
  the attribute before and after any i18n fix, so the container assertion was red
  for a reason unrelated to labels and the tempting repair was to loosen it. That
  suite asserted on the card heading instead, with a comment. The workaround is
  now removed and the container assertion is back.

  The exported `MetricWidgetProps` / `MetricCardProps` interfaces are unchanged —
  the components' accepted props widen only by the optional, ignored
  `SchemaHostProps` keys, so no consumer type narrows.

- 45e1949: Numbers render in the user's locale, and a `Field.number` year is no longer `2,026`

  Every numeric field the console rendered went through an `Intl.NumberFormat` built with the locale hardcoded to `en-US` and `useGrouping` never set. Two defects rode in that one construction: a `zh-CN` or `de-DE` console still grouped and pointed decimals the US way, and a four-digit **year** stored as `Field.number({ scale: 0 })` rendered as `2,026` — in every locale, with no field property able to turn it off. Apps had been converting year columns to `Field.text` to escape it, permanently trading numeric comparison, range filters and dataset dimension types for a display detail.

  The construction had been copied into five places — the number cell renderer, the currency cell renderer, the `CurrencyField` widget, the compact `formatNumber` helper, and the dashboard `MetricWidget` — so fixing any one surface never changed the answer. They now share one formatter, `formatDisplayNumber` in `@object-ui/i18n`, which owns the locale and the grouping policy together, plus one locale resolver, `useDisplayLocale`.

  `useDisplayLocale` composes the two locale channels this repo already had rather than adding a third: the tenant's regional default (`useLocalization().locale`, ADR-0053) when an org has configured one, otherwise the active UI language (`useObjectTranslation().language`) so grouping and decimal marks follow a language switch. That second step is what covers the case the report was measured in — a fresh database, where the tenant localization endpoint has no locale to give.

  Grouping is now suppressed when a field declares `scale: 0` and carries no currency, which is what makes years, fiscal periods and other ordinals render plainly. This is an **interim default** with an accepted cost: a large scale-0 _count_ loses its separators too. It holds only until the spec gains an authorable presentation hint, which is being specified separately, contract-first; when that lands it overrides this heuristic.

  Three surfaces deliberately keep their separators, because a zero-decimal display there does not come from a field declaration: the dashboard `MetricWidget` (its decimals are parsed from a numeral.js format pattern, and its own contract calls the separators load-bearing — "`1,930,000` not `1930000`"), the `element:number` aggregate renderer, and every currency path including amounts whose currency code could not be resolved. An **undeclared** `scale` also keeps grouping — absent means "decimals unknown", not "integer".

  `formatCurrency`, `formatCompactCurrency` and `formatNumber` each take a new optional trailing `locale` argument. Existing calls are unaffected; omitting it now follows the runtime default rather than forcing US conventions.

- 844ed3a: Dashboard global filters sourced from `optionsFrom` now commit the RAW value instead of the display label.

  The option source is a server GROUP BY whose response carries both forms of every grouped value: `rows` holds the resolved display labels (`{status: 'In Review'}`) and the index-aligned `drillRawRows` holds the raw stored values (`{status: 'in_review'}`). `DashboardFilterBar` read the value off `rows`, so picking an option broadcast a label no record carries into every bound widget's `runtimeFilter` and each widget repainted to "No rows". Options are now paired index-wise — value from `drillRawRows`, label from the displayed row — mirroring how the drill path has always read the same response. The trigger still displays the label, and statically declared `options` are unaffected. When the raw rows are absent, disagree in length with `rows`, or carry no such field, the previous read is kept rather than guessing at a pairing.

- 49ae9f4: Pivot buckets encode an empty dimension value as JSON `null`, so it no longer collides with a row whose value is literally the placeholder character

  objectstack#5473 / objectstack#5665 replaced the pivot's delimiter-joined ids
  with `JSON.stringify`, because every delimiter that had been tried — an empty
  string, a plain space, a control character — assumed the data would not contain
  it, and each assumption failed on ordinary data. This closes the last place the
  same assumption survived: the ids were JSON, but the VALUES fed into them were
  spelled `String(row[d] ?? '∅')`, so an absent dimension value became the
  ordinary string `"∅"` and shared a bucket with a row whose value literally is
  that character (U+2205). One bucket, later row overwriting the earlier one — the
  cell showed a different row's measure, the overwritten row was unreachable, and
  drill-through followed the same wrong index into the wrong records, all without
  an error. The trigger requires that character to appear as a dimension value, so
  this is the assumption being removed rather than a defect users hit today.

  An empty value now encodes as JSON `null`, which `JSON.stringify` renders as a
  bare `null` that no string can spell. The normalization lives in
  `@object-ui/core` as `pivotDimensionValue` (absent ⇒ `null`, everything else ⇒
  its string form) rather than at each call site, because a placeholder spelled by
  a caller is a placeholder that can collide again — which is exactly how this one
  survived the previous fix. `pivotBucketId` accepts `Array<string | null>`
  accordingly; that is a widening, so existing callers passing `string[]` are
  unaffected.

  Both renderers' bucket keys move together, which the fix requires: a bucket id
  and the subtotal map keyed by it are built from the same expression, so changing
  one alone would split the headers while the subtotal map still merged, landing
  every column subtotal under the wrong header. In `plugin-dashboard`'s
  `DatasetWidget` that is the row bucket id, the column bucket id, the cell key,
  and both the `rowTotalById` and `colTotalById` lookups; in `plugin-report`'s
  `DatasetReportRenderer` the single `bucketId` helper already feeds all five.

  The dashboard's column bucket id also stops being a bare string and becomes a
  one-element tuple through the same shared encoder. It was the one id in the
  family still built by hand, on the reasoning that a single value needs no
  boundary — true of the boundary, false of everything else the encoder does, and
  it is why the across axis kept carrying this collision after the row ids were
  fixed.

  No display change: these placeholders only ever entered ids, never labels. An
  unset dimension still renders through `formatDimensionValue` exactly as before,
  and data containing neither an absent value nor that character buckets
  identically — the ids are opaque lookup keys, never parsed back into a value,
  never shown, never persisted.

- a3ae404: fix(components,plugin-dashboard): a static-data `table` widget renders instead of crashing

  A dashboard widget authored as `{ type: 'table', options: { data: [ … ] } }` fell into the
  error boundary with "Maximum update depth exceeded" the moment its tile re-rendered, while
  every chart family on the identical static surface rendered clean.

  - `data-table` no longer re-renders itself to death. Its `columns` / `data` fallbacks are
    module-scope empties instead of per-render array literals, and the prop→state column sync
    re-seeds on a value change rather than on a new identity — so a consumer that derives its
    columns each render (which both dashboard surfaces do) costs the table nothing.
  - Both dashboard surfaces now give the static table the `columns` key `DataTableSchema`
    requires, derived from the rows when the author declared none — the same derivation the
    `provider: 'object'` half of the widget family already performed. Previously such a table
    drew one empty row per record: no headers, no cells.
  - `DashboardGridLayout` reads an authored `options.data` ARRAY for its static table, which
    its `widgetData?.items` expression resolved to `[]`. `DashboardRenderer` had the arm all
    along.

- 3f5f87c: `SchemaRenderer` states its real contract — a typed, required `schema` and a deliberate forwarding surface

  `SchemaRenderer` is the renderer loop: every registered SDUI component is rendered through it. It handed `forwardRef` a props type of `{ schema: SchemaNode } & Record<string, any>`, which puts `string` into `keyof Props`, so `'ref' extends keyof Props` was always true, React's `PropsWithoutRef` took its `Omit` branch, and `Omit` over a type carrying a string index signature keeps only the index signature. Every declared prop was erased. Measured on the pre-fix source: `keyof ComponentProps<typeof SchemaRenderer>` was `string` and `ComponentProps<typeof SchemaRenderer>['schema']` was `any`, while the type argument went on declaring `SchemaNode`. The other half is the same defect seen from the call site — `<SchemaRenderer />` with no schema at all, `<SchemaRenderer schema={12345} />`, and an arbitrary misspelled prop each type-checked in silence. This is objectui#4422 / PR #4438's trap in the most central component in the repo, spelled `Record<string, any>` rather than `[key: string]: any`, which is why every previous sweep's grep and both shipped guards' detector reported the site as clean.

  Graded **minor, not major**, on objectui#4528's reasoning: the type argument has always DECLARED `schema`; the index signature erased it from the resolved type, and restoring what the declaration documents is a fix to the published contract rather than a contract break.

  **The forwarding surface is kept, deliberately.** This component forwards every prop it does not read to the component the schema names, resolved at runtime from a plugin-extensible registry — `packages/react/README.md` documents exactly that, and `@object-ui/components`' form renderer consumes the `onSubmit` it shows being forwarded. Closing that surface would state a false contract and would force every leaf plugin's props into this package. So the two halves are separated: the `forwardRef` type argument is the honest `SchemaRendererProps`, with no index signature for `PropsWithoutRef` to collapse, and the open surface is stated once in an explicit export annotation, which nothing routes through `Omit`. The published `.d.ts` shows the erasure disappearing: `ForwardRefExoticComponent<Omit<{ schema: SchemaNode } & Record<string, any>, "ref"> & RefAttributes<any>>` becomes `ForwardRefExoticComponent<SchemaRendererProps & Record<string, any> & RefAttributes<any>>`.

  `SchemaRendererProps.schema` is declared as `BaseSchema | string | null | undefined` — what this component actually handles. It previously declared `@object-ui/core`'s `SchemaNode` interface, which requires `type: string` and so contradicted the component's own early returns for strings and nullish, while every caller held `@object-ui/types`' wider union. The erasure hid that mismatch completely.

  **One declared behaviour change.** A non-object, non-string primitive schema now renders as its own text. It previously fell through to the shallow copy `{ ...schema }`, which spreads a primitive to an empty object, lost the `type` the renderer then looked up, and surfaced the red "Unknown component type: undefined" box — an accident of the spread rather than a decision. The declared props type excludes `number` / `boolean` so no author is invited to pass them; the runtime handling is defence-in-depth for untyped callers and stored metadata. Strings, `null`, `undefined`, `0` and `false` render exactly as before, and an object naming an unregistered type still gets the error box; all four are pinned.

  Latent defects the erasure had been hiding, each surfaced by the repo-wide type-check and fixed at its call site: `DashboardRenderer` cast its widget schema to `Record<string, any>`, dropping the `type` every branch of `getComponentSchema` sets; `DashboardGridLayout`'s equivalent now states its return type instead of inferring a union that admitted a shape with no `type`; and `ReportViewer` handed a section's `content` array to the renderer whole, so a multi-node section rendered the unknown-component box instead of its content — arrays are mapped rather than widened into the renderer's declared input.

  A repo-wide structural guard replaces the two per-package siblings' blocked direction: it judges every `forwardRef` in `packages/*/src` (219 sites) and its detector resolves `Record<string, …>` and `string`-keyed mapped types in addition to literal index signatures — the spelling the previous detector went blind on. It judges the type argument only, where an index signature is an accidental eraser, and never an export annotation, where one is a stated contract.

- Updated dependencies [0e67b53]
- Updated dependencies [ceccdcf]
- Updated dependencies [d6e5124]
- Updated dependencies [debad27]
- Updated dependencies [dc2aa3e]
- Updated dependencies [ee66e2e]
- Updated dependencies [e2e6360]
- Updated dependencies [ee26e65]
- Updated dependencies [5900ac5]
- Updated dependencies [932cbcd]
- Updated dependencies [734d186]
- Updated dependencies [f650253]
- Updated dependencies [3d9769a]
- Updated dependencies [8f85f8b]
- Updated dependencies [d0c3b26]
- Updated dependencies [3fc2971]
- Updated dependencies [aca27fa]
- Updated dependencies [dde7283]
- Updated dependencies [f7c6430]
- Updated dependencies [4dadf0d]
- Updated dependencies [ae10a01]
- Updated dependencies [0f21348]
- Updated dependencies [d2e2caf]
- Updated dependencies [92876f0]
- Updated dependencies [f279deb]
- Updated dependencies [4b70d28]
- Updated dependencies [eb7f586]
- Updated dependencies [e901131]
- Updated dependencies [ebb4e0e]
- Updated dependencies [3a9021e]
- Updated dependencies [d9d3463]
- Updated dependencies [2a40f69]
- Updated dependencies [bec3e14]
- Updated dependencies [613b167]
- Updated dependencies [b4d3c22]
- Updated dependencies [1f9b905]
- Updated dependencies [8f60d73]
- Updated dependencies [cb13400]
- Updated dependencies [828549a]
- Updated dependencies [e1ade8f]
- Updated dependencies [bc64bfe]
- Updated dependencies [abb0f81]
- Updated dependencies [38ab505]
- Updated dependencies [3e19fe7]
- Updated dependencies [bb58d1d]
- Updated dependencies [433ff9f]
- Updated dependencies [5cc847c]
- Updated dependencies [e7663f2]
- Updated dependencies [fa21254]
- Updated dependencies [33c32bf]
- Updated dependencies [66fb4fa]
- Updated dependencies [b953a97]
- Updated dependencies [d7f3e30]
- Updated dependencies [6d641c9]
- Updated dependencies [7e4f0e5]
- Updated dependencies [a84385b]
- Updated dependencies [45e1949]
- Updated dependencies [92250d6]
- Updated dependencies [c1d939f]
- Updated dependencies [58bebf6]
- Updated dependencies [36310dc]
- Updated dependencies [52d878a]
- Updated dependencies [405e808]
- Updated dependencies [49ae9f4]
- Updated dependencies [a3ae404]
- Updated dependencies [bfdf3d4]
- Updated dependencies [bb68488]
- Updated dependencies [c0f9a4b]
- Updated dependencies [b1e42d0]
- Updated dependencies [2459a3e]
- Updated dependencies [ac853ce]
- Updated dependencies [fa51109]
- Updated dependencies [d6aa172]
- Updated dependencies [fe52a04]
- Updated dependencies [d46f9b8]
- Updated dependencies [3f5f87c]
- Updated dependencies [2fea4d2]
- Updated dependencies [f5e1143]
- Updated dependencies [7f1cb33]
- Updated dependencies [f148a64]
- Updated dependencies [bb68488]
- Updated dependencies [2e3b0c0]
- Updated dependencies [9461dd3]
- Updated dependencies [78fa331]
- Updated dependencies [47f551b]
- Updated dependencies [31ab1ac]
- Updated dependencies [0082db8]
- Updated dependencies [ab04728]
- Updated dependencies [5bf09fd]
- Updated dependencies [06915b0]
- Updated dependencies [ff84b05]
  - @object-ui/i18n@17.5.0
  - @object-ui/react@17.5.0
  - @object-ui/components@17.5.0
  - @object-ui/core@17.5.0
  - @object-ui/fields@17.5.0
  - @object-ui/types@17.5.0

## 17.4.0

### Patch Changes

- 4bc6c23: Converge dashboard widget `compareTo` on the executor's `{ kind, dimension? }` contract, and make the dataset path actually render a comparison

  `CompareToConfig` was a three-branch union (`'previousPeriod' | 'previousYear' | { offset }`). `@objectstack/spec` collapsed it to the shape the analytics executor already implements — `DatasetCompareTo`, a plain strict object `{ kind: 'previousPeriod' | 'previousYear'; dimension?: string }` (objectstack#5011) — so this renderer now reads that one shape:

  - `shiftFilterByCompareTo` / `compareToTrendLabelKey` dispatch on `compareTo.kind`. The `{ offset }` duration shift is gone: `{ offset: '1y' }` is `kind: 'previousYear'`, while `'7d'` / `'1M'` have no faithful target and are restated by the author on the widget's own `filter` plus `kind: 'previousPeriod'`. No trend label key is retired — the offset arm resolved to `vsPreviousPeriod`, which survives as the `previousPeriod` fallback.
  - `DatasetWidget` no longer discards part of `compareTo`. It used to forward only the object form because the two string forms had no meaning downstream; with one shape there is nothing to discard, and a stale string is now invalid metadata rejected where it is authored rather than silently reinterpreted here.
  - **The comparison now actually runs on the dataset path.** A widget states its window in its own `filter` (a date macro, or the dashboard date-range filter merged in), but the executor shifts a `timeDimensions` entry carrying a `dateRange` — so a dataset widget asking for a comparison got "compareTo needs a dated window to shift" and rendered none. When (and only when) a comparison is requested, the resolved filter's bounded date windows are lowered into `selection.timeDimensions[].dateRange` and moved out of `runtimeFilter` (a copy left behind would intersect the shifted window with the current one and empty every comparison column). Which dimension gets shifted stays the executor's decision: every window found is lowered under the name the author wrote, and zero or two candidates surfaces the executor's own error, listing them.
  - The `<measure>__compare` columns that come back are now shown: a delta + window label on KPI widgets, a comparison column on tables, and a `variant: 'comparison'` overlay series on charts — the same treatment and the same `dashboard.trend.*` labels the inline object-provider widgets already use.

- 230ffd8: Dashboard metadata's `chartConfig` presentation keys now take effect for the first time

  `DashboardWidgetSchema.chartConfig` is declared as the full spec
  `ChartConfigSchema`, but the ADR-0021 dataset path lowered exactly one key onto
  the chart renderer: `showLegend` (objectui#3135). Everything else an author wrote
  there — the chart's own `title`/`subtitle`, the accessibility `description`, an
  explicit plot `height`, a `colors` palette or per-category colour map,
  `showDataLabels`, `annotations`, `interaction` — parsed as valid metadata,
  reached `DatasetWidget`, and was dropped before the chart schema was built. The
  underlying chart block draws all of them; only the dashboard's hand-off was
  missing.

  `DatasetWidget` now lowers each of those keys, on two mechanical criteria, both
  of which have to hold:

  1. **The chart block draws it end to end on this path.** `{ type: 'chart' }`
     resolves to `ChartRenderer` → `AdvancedChartImpl`, which draws
     `title`/`subtitle` above the plot, turns `description` into the chart
     container's `role="img"` + `aria-label`, applies `height` as that container's
     inline height, paints `colors`, prints `showDataLabels` as per-point labels,
     draws `annotations` as reference lines/bands and honours `interaction` as the
     tooltip toggle plus the range selector. Each is pinned at the DOM level, so a
     key is never forwarded to a prop that ignores it.
  2. **It does not fight the dataset derivation.** `xAxis`, `yAxis` and `series`
     are derived from the widget's dataset selection, so an authored one would
     shadow the derived binding and blank the chart; they stay unforwarded, as does
     `type` (the widget's own `type` already picks the chart family). `aria` stays
     unforwarded too, for the other reason: nothing on this path reads it.

  `colors` is split the way the react tier already splits it, because the two arms
  reach the renderer through different props: a `string[]` is the positional
  palette, a `{ value: color }` record is a per-category map merged over the
  category dimension's own option colours.

  **Behaviour-opening surface.** A dashboard that already wrote any of these keys
  goes from having them ignored to having them applied — the point of the change,
  but visible: a widget that declared `chartConfig.title` now shows that title
  inside the plot area (in addition to the widget card's own `title`, which is a
  separate key), one that declared `height` no longer fills its card, one that
  declared `colors` stops using the theme palette, and `showDataLabels`,
  `annotations` and `interaction.brush` start drawing. Widgets with no
  `chartConfig`, or with only `showLegend`, render exactly as before: undeclared
  keys are never emitted, so the renderer's own defaults stay in charge.

  Part of objectstack#5175 (the enforce half); the narrowing half — what to do
  about `aria`, and about `xAxis`/`yAxis`/`series` being declared on a surface that
  derives them — is still open there.

- c4c0ac8: Dataset-bound metric cards honour their declared `colorVariant` (objectui#3359, objectstack#5010 ruling B)

  `DashboardWidgetSchema.widgets[].colorVariant` has been spec-declared, offered by
  every authoring surface (the widget inspector, the dashboard editor, the config
  panel) and authored **16 times** in shipped metadata — `system_overview` ×7 in
  `platform-objects`, app-showcase's `ops-dashboard` / `revenue-pulse` ×9 — with
  every one of those a `type: 'metric'` widget bound to a dataset. None of them
  ever rendered a colour.

  The reason is structural rather than a missing branch: `dataset` is **required**
  on `DashboardWidgetSchema`, so every legal widget reaches `DatasetWidget` through
  one of `DashboardRenderer`'s two dispatch sites, and `DatasetWidget` read the key
  nowhere. Only the inline (`object` + `valueField`) path had a colour affordance,
  via the `...options` spread into `MetricWidget` — a path the current schema
  cannot produce. Declared, authored, offered in the designer, and inert: the
  renderer painted all sixteen the same.

  The metric card now maps the declaration onto the accent system this package
  already has, instead of a second one:

  - the vocabulary is the spec's `WidgetColorVariantSchema` enum, read from the
    spec **in a test** rather than restated in prose — `default`, `blue`, `teal`,
    `orange`, `purple`, `success`, `warning`, `danger`;
  - the accent lands on the big number, the way `MetricWidget`'s chrome-less
    `bare` layout carries it, because a dataset-bound metric renders no icon chip
    and no card of its own. A dataset-bound KPI and an inline `bare` KPI declaring
    the same variant now read the same;
  - the two class tables both layouts use moved into one shared module
    (`colorVariants.ts`) rather than being copied — the designer's swatch picker
    already calls itself a mirror of "the renderer's colorVariant tokens", and a
    second copy of a palette is how a declared-but-unenforced key becomes the
    harder bug: a key declared two disagreeing ways.

  Nothing changes for a widget that declares no `colorVariant`: its markup is
  pinned byte-for-byte against the pre-change render, as is the enum's own
  `'default'` (its name for "no accent"). Off-spec tokens — including the swatch
  picker's three display-only aliases `green` / `red` / `amber`, which exist so a
  legacy stored value can still be drawn as a swatch — get no accent and no
  aliasing here: the spec enum rejects them where metadata is authored and
  published, and teaching the renderer a second spelling would hand AI-authored
  metadata a dialect the contract does not have.

- 5bfaabd: `PageComponentSchema.dataSource` now reaches every object-bound block, not just
  `list-view` — and `element:record_picker` stops discarding `view`
  (objectstack#6953).

  objectstack#5576 wired the spec's per-element data binding
  (`dataSource: { object, view?, filter?, sort?, limit? }`) to `list-view` and left
  the same declaration inert on every other page component. Two gaps remained, and
  both were silent:

  - **`element:record_picker` read four of the five keys and dropped `view`.** So
    `dataSource: { object: 'account', view: 'hot' }` — the spec's own example —
    built a picker over EVERY account instead of the rows the saved view selects.
    Nothing threw and nothing rendered an error; the option list was simply wider
    than what was authored, which also means a user could select a record the page
    said was out of scope.
  - **`object-grid` / `object-form` / `object-kanban` / `object-calendar` /
    `object-chart` / `object-metric` / `record:related_list` read none of it.**
    Each gates its fetch on its own `objectName`, and nothing mapped
    `dataSource.object` onto it, so a page written the way the spec documents
    rendered an empty grid / a field-less form / a board with no cards / an empty
    month / an empty chart / a static metric number — with no request and no
    diagnostic anywhere. Spec-valid metadata rendering nothing is the
    objectstack#4413 shape.

  Composition follows objectstack#5576's landed semantics unchanged on every block:
  a named saved view supplies the baseline, a key written on the component itself
  overrides it, an explicit binding key overrides both, `filter` AND-combines
  ("additional filter criteria" — a binding can narrow a view, never widen it), and
  a `view` name that does not resolve renders a configuration error instead of
  degrading to the object's full scope.

  - `@object-ui/react` — new `useElementDataSourceSchema(schema, mapping, dataSource?)`
    and `ElementDataSourceGate` apply a resolved binding to the schema keys a given
    block reads, plus `ElementDataSourceErrorPanel` / `ElementDataSourceLoadingPanel`
    for the two non-final states. One precedence table for all blocks rather than
    one copy per block — that copy is how "additional filter criteria" would have
    become two dialects.
  - A mapping names **only** keys its block genuinely reads. A composed value
    written onto a key the block ignores would be accepted and dropped, which is
    the defect being removed, one layer deeper — so a kanban's swimlane `columns`
    never receive a view's field list, and a block with no row cap leaves `limit`
    unmapped. The per-block coverage table, including two residual gaps that are
    named rather than papered over, is in `content/docs/guide/data-source.md`.

  No behaviour changes for a block that carries no `dataSource`: the binding-free
  path returns the schema by reference, so nothing remounts and nothing refetches.

- 022002a: `PageComponentSchema.dataSource` now reaches the remaining object-bound public
  blocks: `object-gantt` / `object-timeline` / `object-map` / `object-pivot` /
  `object-master-detail-form` / `embeddable-form` / `record:line_items`
  (objectstack#7121).

  objectstack#6953 wired the spec's per-element data binding
  (`dataSource: { object, view?, filter?, sort?, limit? }`) to the eight blocks it
  named and left the same declaration inert on these seven. Each gates its fetch on
  its own object key and nothing mapped `dataSource.object` onto it, so a page
  written the way the spec documents rendered an empty gantt / an empty timeline
  rail / a map with no markers / an empty cross-tab / a field-less form — with no
  request and no diagnostic anywhere. Spec-valid metadata rendering nothing is the
  objectstack#4413 shape.

  Composition follows objectstack#5576's landed semantics unchanged, through the
  shared `ElementDataSourceGate` (no change to it or to the resolution layer): a
  named saved view supplies the baseline, a key written on the component itself
  overrides it, an explicit binding key overrides both, `filter` AND-combines
  ("additional filter criteria" — a binding can narrow a view, never widen it), and
  a `view` name that does not resolve renders a configuration error on every one of
  these blocks instead of degrading to the object's full scope.

  Each block maps **only** the keys it genuinely reads, which for this batch means
  several keys stay deliberately unmapped rather than being parked somewhere
  plausible:

  - `object-gantt` and `object-map` take `object` / `filter` / `sort`; neither has a
    row cap or a field-list read site.
  - `object-pivot` takes `object` / `filter`; a cross-tab orders itself by its own
    row/column grouping and cannot be computed over a truncated page.
  - `object-timeline` takes `object` only — its fetch is
    `find(objectName, { options: { $top: 100 } })`, with no filter/sort read site
    at all, so a named view is error-checked and then contributes nothing.
  - `embeddable-form` and `object-master-detail-form` take `object` only (the
    parent object, in the master-detail case); a form that writes one record has no
    collection query for `filter` / `sort` / `limit` to narrow.
  - `record:line_items` takes `object` onto **`childObject`** — the collection it
    actually lists — and nothing else: its query is the parent FK plus a fixed
    `$top: 500`, and its `columns` are editable `GridColumn` objects rather than a
    field-name projection a view could supply.

  The per-block coverage table, including every residual gap named above, is in
  `content/docs/guide/data-source.md`.

  No behaviour change for a block that carries no `dataSource`: the binding-free
  path returns the schema by reference, so nothing remounts and nothing refetches.

- 02eb444: Show the `compareTo` comparison in a dataset pivot cross-tab instead of dropping it

  A dataset widget with `type: 'pivot'` and two or more `dimensions` renders a true cross-tab, and that branch was the one render path the `compareTo` work left out (objectui#3614, following objectui#3337 / PR #3612). It laid out its columns as `bucket × measure` and never admitted the `<measure>__compare` columns the executor returns — so a pivot with a bounded date window and a `compareTo` ran a correct comparison query, received correct comparison data, and displayed none of it: headers, cells and all three subtotals were silent.

  The comparison is now **stacked inside the cell** — current value on top, comparison value and its delta percentage beneath in smaller type:

  - The pivot's column structure is unchanged. Giving the comparison a column of its own would turn `bucket × measure` into `bucket × measure × window`, doubling the width and adding a third header level on the widget family whose width is already the scarce resource.
  - **Row, column and grand subtotals stack it the same way.** A Total that alone showed no comparison would read as "this row has none", which is a different and false statement.
  - One caption names the comparison window ("vs last year") for the whole table, from the same `dashboard.trend.*` vocabulary the KPI and flat-table paths use, and the delta comes from the same helper — so a KPI and a cross-tab cell comparing the same two windows agree on sign and rounding.
  - **CSV export stays data-shaped.** The cross-tab now exports a flat `<measure>__compare` column per compared measure, with bare numbers in the cells: a spreadsheet can compute on the export, and no stacked display string ("$120 $100 20%") ever reaches it.

  Presence is detected from the returned data, as on every other path, so there is no new option to set — and a pivot the executor sent no comparison for renders exactly as it did before.

- c1e1e6b: Studio's widget config panel no longer authors the retired `actionUrl` widget key

  `actionUrl` / `actionType` / `actionIcon` were retired at the WIDGET level in
  `@objectstack/spec` 17.0.0-rc.3 (objectstack#5010, ADR-0049 D2). They are
  `retiredKey` tombstones: `DashboardWidgetSchema` types them `never` and refuses
  any value, so authoring one is a tsc error and a parse error. Two producers in
  `plugin-dashboard` were still emitting the widget-level key anyway
  (objectstack#7129):

  - `WidgetConfigPanel` offered a Behavior-group field labelled "Click-through
    URL", bound to `actionUrl`. That control was inert twice over: no dashboard
    widget renderer has ever read `widget.actionUrl`, so a URL typed there never
    navigated anywhere, and the value it wrote was refused by the spec.
  - `DashboardWithConfig` seeded `actionUrl: widget.actionUrl ?? ''` into every
    widget config handed to the panel. Because the ADR-0021 save scrub only knew
    the dataset-shape keys, that seed rode through to `onWidgetSave` on EVERY
    save — so a Studio author who merely renamed a widget still persisted
    `actionUrl: ''` into stored metadata, a key the spec then refuses. This is
    the wider half of the defect: it did not require anyone to use the field.

  The Behavior group and the seed are both gone, and `sanitizeDraftForType` now
  scrubs all three keys as a second line of defence, for stored widgets that
  already carry them and for hosts that drive `WidgetConfigPanel` directly.

  Behaviour change surface: the widget config panel loses its Behavior section
  (that section contained only this one field). Nothing that rendered before stops
  rendering — the field had no consumer. `header.actions[]` keeps its own,
  unrelated and still-live `actionUrl`; only the widget-level key is a tombstone.

  Also corrects the `DashboardWidgetSchema` docblock in `@object-ui/types`, which
  listed the three retired keys among those that "flow in from the spec" next to
  live keys like `colorVariant`. They do flow in — as `?: never`. The docblock now
  says so, and notes that while authoring one is a tsc error, _reading_ one still
  type-checks (`never | undefined`), which is exactly how these producers survived
  the 2026-08-04 sweep that removed the renderer-side reads.

- Updated dependencies [794c497]
- Updated dependencies [993336f]
- Updated dependencies [f0a625a]
- Updated dependencies [b5980f4]
- Updated dependencies [8aad9fd]
- Updated dependencies [6719877]
- Updated dependencies [56ff091]
- Updated dependencies [0186cdc]
- Updated dependencies [7864f03]
- Updated dependencies [ea41a59]
- Updated dependencies [0cbdca8]
- Updated dependencies [d229dfa]
- Updated dependencies [ecae400]
- Updated dependencies [4bc6c23]
- Updated dependencies [d3e738a]
- Updated dependencies [c3b01a7]
- Updated dependencies [f5f8744]
- Updated dependencies [7ed3360]
- Updated dependencies [69becd2]
- Updated dependencies [5e52495]
- Updated dependencies [0fa5e4d]
- Updated dependencies [b750823]
- Updated dependencies [5bfaabd]
- Updated dependencies [e06810e]
- Updated dependencies [ab3ad4f]
- Updated dependencies [65bb513]
- Updated dependencies [c97a45e]
- Updated dependencies [b19162d]
- Updated dependencies [c2fd122]
- Updated dependencies [1bd6faa]
- Updated dependencies [ac2139c]
- Updated dependencies [b14ab3a]
- Updated dependencies [e24d767]
- Updated dependencies [8c60819]
- Updated dependencies [aca561a]
- Updated dependencies [e64a52e]
- Updated dependencies [844d17f]
- Updated dependencies [d8a0be4]
- Updated dependencies [48132f7]
- Updated dependencies [4dcd52a]
- Updated dependencies [42ae5c6]
- Updated dependencies [0ef9dfd]
- Updated dependencies [f4b97c8]
- Updated dependencies [1d723e3]
- Updated dependencies [0109f54]
- Updated dependencies [7e5bb5d]
- Updated dependencies [fbc23e0]
- Updated dependencies [6d762da]
- Updated dependencies [e6fdbdc]
- Updated dependencies [54233b1]
- Updated dependencies [c2ecbae]
- Updated dependencies [f9faa7d]
- Updated dependencies [97b63d7]
- Updated dependencies [6bb454a]
- Updated dependencies [11c1e71]
- Updated dependencies [523be48]
- Updated dependencies [7e2b7e9]
- Updated dependencies [33526fd]
- Updated dependencies [32413ec]
- Updated dependencies [c1e1e6b]
  - @object-ui/components@17.4.0
  - @object-ui/react@17.4.0
  - @object-ui/core@17.4.0
  - @object-ui/fields@17.4.0
  - @object-ui/i18n@17.4.0
  - @object-ui/types@17.4.0

## 17.3.0

### Patch Changes

- 509104a: Fix matrix report cells showing another bucket's numbers when dimension values run together.

  The cross-tab in `DatasetReportRenderer` built its bucket ids by joining dimension values with the EMPTY string, so adjacent values had no boundary at all: `"x"` + `"yz"` and `"xy"` + `"z"` were the same bucket on both axes, and the later row silently overwrote the earlier one. Its cell key then joined the two bucket ids with a plain space, while dimension values contain spaces constantly ("New York", "In Progress"), so `"New"` × `"York Q1"` and `"New York"` × `"Q1"` also met in one key. A merged bucket showed a different row's measure, the overwritten row's value was unreachable, the per-row and per-column subtotals matched the wrong header, and drill-through followed the same wrong index into another record's list — none of it with an error.

  Bucket ids and cell keys are now encoded with `JSON.stringify`, which carries the boundary in its own quoting rather than in a character the data is assumed never to contain. All four lookups in the renderer (row headers, column headers, row subtotals, column subtotals) share the one encoder, so they agree by construction.

  The encoders moved to `@object-ui/core` as `pivotBucketId` / `pivotCellKey` and are now shared with the dashboard `DatasetWidget`, which carried the same defect and fixed it separately: two packages each hand-rolling the same key is why one fix left the other broken. The dashboard keeps its existing exports and behaviour.

- ce7cbe5: Fix dataset pivot cells showing another row's numbers when a dimension value contains a space.

  The cross-tab cell key joined the row bucket id and the column bucket id with a plain space, so two rows whose ids met at a different point of the same string produced ONE key — `"New"` × `"York Q1"` and `"New York"` × `"Q1"` both spelled `New York Q1`. The later row silently overwrote the earlier one: the cell showed a different row's measure, the overwritten row's value was unreachable, and drill-through followed the same wrong index into the wrong records. Row and cell ids are now encoded with `JSON.stringify`, which needs no assumption about characters the data will not contain.

  The row-subtotal lookup builds the same row bucket id and now shares that single encoder. It previously rolled its own join, which agreed with the row headers only when a pivot had exactly one row dimension, so the Total column rendered blank for any pivot with three or more dimensions.

- Updated dependencies [18cd432]
- Updated dependencies [b7165ce]
- Updated dependencies [532cf8b]
- Updated dependencies [680080a]
- Updated dependencies [a7651e6]
- Updated dependencies [d915c47]
- Updated dependencies [b71fc92]
- Updated dependencies [65516ba]
- Updated dependencies [94c5b7c]
- Updated dependencies [ca0fa8f]
- Updated dependencies [34595eb]
- Updated dependencies [3889ffb]
- Updated dependencies [5781fb1]
- Updated dependencies [7e2406a]
- Updated dependencies [9e9e9a9]
- Updated dependencies [19b8c9b]
- Updated dependencies [56409c2]
- Updated dependencies [042e09d]
- Updated dependencies [7d08c3f]
- Updated dependencies [9cbcbf4]
- Updated dependencies [85c4c9c]
- Updated dependencies [fd54c3e]
- Updated dependencies [4eeb932]
- Updated dependencies [6fe485b]
- Updated dependencies [5c856ec]
- Updated dependencies [23018cc]
- Updated dependencies [53811d1]
- Updated dependencies [68b6a28]
- Updated dependencies [0554e88]
- Updated dependencies [d915c47]
- Updated dependencies [f44d872]
- Updated dependencies [28b2e65]
- Updated dependencies [509104a]
- Updated dependencies [825bbe3]
- Updated dependencies [6195841]
- Updated dependencies [5dd0127]
- Updated dependencies [06632e9]
- Updated dependencies [a415684]
- Updated dependencies [a4cff5b]
- Updated dependencies [175bd79]
- Updated dependencies [5af2852]
- Updated dependencies [34d9169]
- Updated dependencies [5881a2c]
- Updated dependencies [9bc3709]
- Updated dependencies [f833d3a]
- Updated dependencies [30ae33a]
- Updated dependencies [a6ec93d]
- Updated dependencies [2a9513d]
- Updated dependencies [49f7449]
- Updated dependencies [71be406]
- Updated dependencies [d22ae31]
- Updated dependencies [c7ed4c3]
- Updated dependencies [2409e1d]
- Updated dependencies [789fe3e]
- Updated dependencies [f789c3b]
- Updated dependencies [a321fa4]
- Updated dependencies [8d8094a]
  - @object-ui/core@17.3.0
  - @object-ui/fields@17.3.0
  - @object-ui/components@17.3.0
  - @object-ui/types@17.3.0
  - @object-ui/i18n@17.3.0
  - @object-ui/react@17.3.0

## 17.2.0

### Patch Changes

- d9668a7: Honor the server's declared percent scale, so a ratio of exactly 1 renders as 100.0% (#3136)

  A dataset measure declared `format: '0.0%'` rendered every ratio below 1
  correctly and got the single most consequential one wrong: a rate of exactly
  `1` printed as **`1.0%`**. On an SLA / pass-rate dashboard that turns
  "everything met the SLA" into "1% met the SLA", on both surfaces the issue
  names — the KPI card and the dataset-bound table (they share `formatMeasure`).

  The cause was never a bad multiplier; it was a missing fact. `formatMeasure`
  scaled by magnitude — `percentDisplayValue` multiplies by 100 only strictly
  inside `(-1, 1)` — because the column arrived with a `%` format string and
  nothing saying what scale its numbers were on. That guess is undecidable at
  exactly 1, which is both a full-compliance ratio ("100%") and one percentage
  point ("1%"), and it resolved to the reading almost nobody means.

  The server now answers the question instead (framework: `percentScaleOf` +
  `AnalyticsResult.fields[].percentScale`, the sibling of the ADR-0053 currency
  chain): a `derived: { op: 'ratio' }` measure is a `fraction` by definition, and
  a measure over a `percent` field inherits that field's scale. `formatMeasure`
  takes the declared scale as a fourth argument and, when present, scales by it —
  `fraction` ×100, `whole` verbatim — instead of inspecting the value. Every
  dataset-bound call site passes the column's `percentScale`: the dashboard
  metric/table/pivot cells, the report renderer's cells, totals and KPI, and the
  dataset preview.

  `percentDisplayValue` is untouched and still the fallback for a column that
  arrives without the annotation (an older server, or a non-dataset percent cell
  in a list view), so nothing that renders correctly today changes.

- 022e4c3: Upgrade to `@objectstack/spec@17.0.0-rc.1`, stop offering the retired `wait` timeout fields (#3101), and route the newly-adopted `combo` chart type.

  **Breaking for authoring, and the reason to do it now**: the `wait` panel no longer offers
  `waitEventConfig.timeoutMs` or `.onTimeout`. Both are `retiredKey()` tombstones as of spec
  17.0.0-rc.1 (framework#4158), which means a value written there is **rejected at load** —
  so until this lands, Studio can produce flow metadata the author's own runtime refuses.
  That hazard opened the moment rc.1 published, independent of when this repo bumps.

  `wait` never had a timeout: `onTimeout` had zero readers, so neither `'fail'` nor
  `'continue'` ever happened, and `timeoutMs`'s only reader used it as the timer **duration**
  when `timerDuration` was absent. Use **Duration** — it accepts a bare number as
  milliseconds, making the old `timeoutMs: 60000` and `timerDuration: '60000'` the same wait.
  Stored flows are converted by framework's D2 conversion; the designer simply stops offering
  the entry. The two `zh` label overrides go with the fields.

  #3101 asked for this to ride along with the bump rather than land alone, and that is
  load-bearing: the sibling-block assertion is **bidirectional**, so deleting the fields
  against a spec that still declares them fails in the other direction.

  **`combo` is now a spec chart type** — the sole addition to `ChartTypeSchema` in rc.1 (19
  members → 20). It had been a renderer-local family the chart renderer derived from the
  series, so nothing classified it on the two surfaces that route a _spec_ chart type: a
  spec-valid `combo` fell through to the red "Unknown component type" panel on a dashboard
  and to the out-of-spec notice on a report. Both now route it
  (`widgetDispatch.SERIES_CHART_TYPES`, `planReportChart`). The renderer-local derivation
  stays — it is what makes an authored `type: 'combo'` render rather than merely validate.

  **Retired spec exports this repo bound to**, all removed upstream in spec 17.0.0:

  - `JoinStrategy` / `WindowFunction` (framework#4286 tombstoned `query.joins` and
    `query.windowFunctions`: no engine or driver ever read either on the query path). They
    were derived off the spec enums under objectstack#4115's "come off the spec enum, not a
    restatement" rule; with no enum left, `data-protocol.ts` now restates the members locally
    — verbatim from the last spec that published them — as the objectui query-AST vocabulary
    they have become. The AST itself is unchanged.
  - `PerformanceConfig`, retired with `dashboard.performance` (framework#3896). Nothing bound
    to it — `@object-ui/react`'s `usePerformance` declares its own interface and is untouched.
    The dashboard form is derived from the spec's own `dashboardForm`, so the field
    disappears from the inspector for free; its test now pins the absence.

  **Three inverted pins fired, and are recorded rather than resolved.** objectstack#4171's
  tripwires asserted that `NavigationItem`, `FormField` and `ConditionalValidation`'s branches
  still erased to `any`/`unknown` upstream — the premise that justified objectui keeping local
  declarations. rc.1 types them properly, so the assertions are inverted to state the new
  fact. The burn-down each one asks for — deriving those types from the spec — touches
  widely-used public types and is deliberately **not** bundled into a version bump; it is
  tracked in #3177. `JoinNode`'s pin is gone outright: the symbol no longer exists.

  **What the bump arms.** The reconciliation ledger's `subflow` and `decision` panels
  feature-detect their spec exports and had never actually run — rc.0 predates the exports
  (framework#4278). They now execute and pass. The `script` panel's full bidirectional check
  stays deliberately skipped: rc.1 predates framework#4343, so the retired dispatch branches
  are still contract keys there, and only the "offers nothing the executor ignores" direction
  is meaningful. It arms itself on the next rc.

- Updated dependencies [4ae0ac4]
- Updated dependencies [696e3c1]
- Updated dependencies [bca45cc]
- Updated dependencies [a889e31]
- Updated dependencies [09d30a4]
- Updated dependencies [4bf612c]
- Updated dependencies [335041c]
- Updated dependencies [b414983]
- Updated dependencies [256f8cc]
- Updated dependencies [d9668a7]
- Updated dependencies [4b470b9]
- Updated dependencies [785b8a5]
- Updated dependencies [cb82705]
- Updated dependencies [f572849]
- Updated dependencies [4a51e77]
- Updated dependencies [f6e8d78]
- Updated dependencies [ea96284]
- Updated dependencies [d3584c6]
- Updated dependencies [a8ad6c0]
- Updated dependencies [444457c]
- Updated dependencies [850033c]
- Updated dependencies [022e4c3]
- Updated dependencies [009e25d]
- Updated dependencies [726b89c]
  - @object-ui/types@17.2.0
  - @object-ui/components@17.2.0
  - @object-ui/core@17.2.0
  - @object-ui/react@17.2.0
  - @object-ui/i18n@17.2.0
  - @object-ui/fields@17.2.0

## 17.1.0

### Patch Changes

- Updated dependencies [62311b6]
- Updated dependencies [fc0272a]
- Updated dependencies [9e7349e]
- Updated dependencies [8864971]
- Updated dependencies [1cf0de7]
- Updated dependencies [752e18f]
- Updated dependencies [c785740]
- Updated dependencies [b41f401]
- Updated dependencies [19e9fa0]
- Updated dependencies [d61efd1]
- Updated dependencies [95b7214]
- Updated dependencies [7d9734d]
- Updated dependencies [6ae818e]
- Updated dependencies [9eb932b]
- Updated dependencies [746dd00]
- Updated dependencies [aebfa4f]
- Updated dependencies [38ca8be]
- Updated dependencies [3cb9646]
- Updated dependencies [68ef584]
- Updated dependencies [4952edf]
- Updated dependencies [7f0252e]
- Updated dependencies [c4d7b20]
- Updated dependencies [c769d3d]
- Updated dependencies [7639a61]
- Updated dependencies [94e63ef]
- Updated dependencies [c735bf7]
- Updated dependencies [02aef0c]
- Updated dependencies [6f29aa5]
- Updated dependencies [d21794c]
- Updated dependencies [c4db402]
- Updated dependencies [5319bf1]
- Updated dependencies [49e5671]
- Updated dependencies [9a04d25]
- Updated dependencies [b5b97e2]
- Updated dependencies [f59f2c1]
- Updated dependencies [07de839]
- Updated dependencies [2a40b5e]
- Updated dependencies [df613fa]
- Updated dependencies [4874117]
- Updated dependencies [ad0183a]
- Updated dependencies [ce08d55]
- Updated dependencies [eb4b740]
- Updated dependencies [aecc934]
- Updated dependencies [5b084eb]
- Updated dependencies [aa1240a]
- Updated dependencies [2374a49]
- Updated dependencies [390c071]
- Updated dependencies [d10f526]
- Updated dependencies [2d5d594]
- Updated dependencies [ea7f477]
- Updated dependencies [379728f]
- Updated dependencies [7f23cd0]
- Updated dependencies [0ded602]
- Updated dependencies [24e0e0a]
- Updated dependencies [f8a95e5]
- Updated dependencies [3a6cf24]
- Updated dependencies [aa35561]
- Updated dependencies [03bd53b]
- Updated dependencies [3c1f321]
- Updated dependencies [a045a32]
- Updated dependencies [912496d]
- Updated dependencies [80edbd4]
- Updated dependencies [9867281]
  - @object-ui/core@17.1.0
  - @object-ui/components@17.1.0
  - @object-ui/react@17.1.0
  - @object-ui/types@17.1.0
  - @object-ui/i18n@17.1.0
  - @object-ui/fields@17.1.0

## 17.0.0

### Patch Changes

- 7b35e4b: fix(dashboard,charts): resolve `{current_user_id}` in widget filters (framework #3574)

  A dashboard widget filtered on `{current_user_id}` rendered `0`. The token
  reached SQL as a literal, matched no row, and nothing was logged on the client
  or the server — a silent zero that reads as "you have no work" rather than
  "this filter did not resolve". The same token in a list-view filter resolved
  correctly, so a user-scoped list and a user-scoped widget over the same data
  disagreed.

  There was no shared resolver. Three ad-hoc implementations had grown up
  independently — `ObjectView` for list views, `ObjectDataPage` for URL filter
  triples, `NavigationRenderer` for hrefs — and each understood only the filter
  shape its own surface used. `ObjectView`'s opened with
  `if (!Array.isArray(filter)) return filter`, so it could not have been reused
  by dashboard widgets even in principle: widget filters are MongoDB-style
  objects. Widgets therefore got no resolution at all — `DatasetWidget` called
  `resolveDateMacros` and nothing else, which is why `{today}` worked in a widget
  and `{current_user_id}` silently did not.

  - **`@object-ui/core`** — new `utils/filter-tokens.ts` with
    `resolveContextTokens` and `resolveFilterPlaceholders`. The latter expands
    _every_ placeholder vocabulary in one call and is what surfaces should use;
    resolving only some of them is the whole defect. The walk handles arrays and
    plain objects uniformly, so one resolver covers both platform filter shapes.
  - **`@object-ui/react`** — new `FilterScopeProvider` / `useFilterScope`. The
    renderer packages deliberately do not depend on `@object-ui/auth`, so the
    shell supplies the session values. This is a separate context from
    `PredicateScopeContext`, which is the expression evaluation scope and carries
    no organization.
  - **`@object-ui/plugin-dashboard` / `@object-ui/plugin-charts`** — all six
    widgets that previously resolved date macros only now resolve both
    vocabularies: `DatasetWidget`, `ObjectMetricWidget`, `ObjectDataTable`,
    `ObjectPivotTable`, and `ObjectChart` (dataset-bound and inline paths). The
    chart's `compareTo` comparison filter gets the session pass too — otherwise
    the overlay series silently ignored the owner clause the primary series
    honoured.
  - **`@object-ui/app-shell`** — `ObjectView`'s local `substituteFilterTokens`
    and `ObjectDataPage`'s inline `=== '{current_user_id}'` ternary now delegate
    to the shared resolver, so both also gain `{current_org_id}` and date macros.
    Two of the three ad-hoc implementations are gone rather than joined by a
    fourth.

  An unresolvable token is left intact rather than dropped: leaving it yields an
  empty result, whereas dropping the clause would _widen_ the result set and show
  a signed-out viewer everyone's data. It is no longer silent — the resolver
  warns, naming the token, and suggests the intended spelling for known
  near-misses (`{current_user}`, `{user_id}`, `{organization_id}`). Authoring-time
  enforcement lands separately as `filter-token-unknown` in `@objectstack/lint`.

- e16ed2d: fix(dashboard,charts): send widget `dateGranularity`/`sortBy`/`limit` to the query, and give funnels a real stage order (framework#3588)

  `DatasetWidget` never read `widget.options`. Four keys an author writes there
  change the query the server compiles, so a widget declaring
  `options: { dateGranularity: 'month' }` grouped by the raw timestamp and drew
  one bar per record, and `sortBy`/`sortOrder` produced no ordering at all.

  - `DatasetWidget` lowers `options.dateGranularity`, `options.sortBy` +
    `options.sortOrder`, and `options.limit` into the `DatasetSelection` it posts.
    A `sortBy` naming something the widget does not project is dropped rather than
    sent, so a stale sort key left by an edit degrades to "unordered" instead of
    failing the widget against the server's stricter validation. These keys also
    join the refetch signature, so editing one in the designer refetches instead
    of re-rendering the previous grid.
  - Funnel stages follow a **declared order**. `AdvancedChartImpl` sorted funnel
    segments by value descending, unconditionally — which overrode any server
    ordering and rendered a sales pipeline as a tidy narrowing shape whatever the
    stages' real sequence, hiding the very anomaly (a bulge at Proposal) the chart
    exists to show. It now honours a `categoryOrder`, which `DatasetWidget`
    derives from the dimension field's picklist option order — the pipeline order
    an author already declared on the object — or from an explicit
    `options.stageOrder`. With no declared order the value-descending default is
    unchanged, and a category missing from the order is kept (after the declared
    ones), never dropped.
  - New `@object-ui/core` helpers `buildCategoryOrder` / `buildCategoryRank`,
    keyed by both the stored value and the display label like the existing
    `buildOptionColorMap`, so ordering works whether or not the server resolved
    the dimension's labels.

  Requires the framework-side fix in objectstack#3588 for the selection keys to
  take effect server-side.

- 2cb8d78: fix(console): dispatch flow actions from every surface, and cover the screen-flow round trip (framework#3528)

  The resume half of screen flows is fixed; these are the two launch-side holes
  found while mapping every path that dispatches a `type: 'flow'` action — on
  both, a screen flow could not even be started.

  - **plugin-dashboard** — a dashboard header action only dispatched when its type
    was `modal` or `script`. `flow` (and `api` / `form` / `navigation`) fell
    through to `console.warn("Unknown header actionType")` and did nothing at all.
    The click handler now routes everything that is not a raw `url` navigation
    through the ActionRunner, which owns the type registry; there is nothing for
    the renderer to second-guess.
  - **app-shell** — the console-root `<ActionProvider>` was mounted with no
    `handlers` map. It exists to give every field widget a modal handler, but an
    `ActionProvider` also decides what a `useAction()` consumer _below_ it can
    dispatch, so any `action:button` outside ObjectView / RecordDetailView /
    PageView / DeclaredActionsBar bound to a runner that could only open modals:
    a `flow` action there failed with "Flow handler not registered", and `api` /
    `script` were equally dead. The root now carries the shared console runtime's
    api / flow / script handlers plus its confirm / param / result / screen-flow
    dialogs. `modal` deliberately stays on the client-side `useActionModal`
    handler — registering it in `handlers` would take precedence over `onModal`
    and reroute the inline-create affordance to `/api/v1/actions/...`.

  Both changes ship with regression tests that were verified to fail without them.
  Also adds the first coverage of the screen-flow seam itself, which had none:

  - `FlowRunner.suspense.test.tsx` — a lazily-loaded screen body must not unwind
    past the dialog. Reproduces the real shape (lazy body, route-level boundary
    above the host, host state that must survive) and fails against the
    pre-boundary runner, which is how a paused run's screen used to vanish before
    it could be submitted.
  - `e2e/live/screen-flow.spec.ts` — the live round trip: a row flow action
    triggers the run, the paused screen renders, Submit POSTs to
    `/automation/{flow}/runs/{runId}/resume` with the collected values, and the
    flow's downstream `update_record` shows up in the list. The unit tests stub
    the runner out of the action runtime and the runner's own tests feed it a
    screen directly, so trigger → dialog → resume → refresh was previously only
    ever exercised by hand.

- 341bfb5: fix: read spec-canonical keys for dashboard header title and field length rules

  Two naming-drift closeouts (framework#1878 / framework#1891):

  - `DashboardRenderer` header now falls back to the spec-canonical `label` when
    the legacy `title` is absent (mirrors the `DashboardGridLayout` fallback from
    #2666) — a spec-compliant dashboard gets its header title.
  - Field validation rules now read the spec-canonical camelCase
    `minLength`/`maxLength` (what the server record-validator enforces) with the
    legacy snake_case `min_length`/`max_length` kept as fallback — authored
    length constraints reach the client form.

- 5b9cf96: fix(plugin-map): drop the `maplibre-gl@6` default import, and put type-check behind a CI gate that cannot be silently skipped (#2911)

  `maplibre-gl@6.0.0` removed its default export (arrived via #2848, dependabot),
  so `ObjectMap.tsx`'s `import maplibregl from 'maplibre-gl'` has been a TS1192
  error on `main` for a day. The binding was never used — the map instance comes
  from `react-map-gl/maplibre`, and the stylesheet from the side-effect import on
  the next line — so the import is simply deleted rather than rewritten to
  `import * as`.

  Removing it is runtime-neutral, which the issue had explicitly left unverified.
  `@vis.gl/react-maplibre` (what `react-map-gl/maplibre` re-exports) does
  `Promise.resolve(mapLib || import('maplibre-gl'))` in `components/map.js`, so it
  loads the library itself when no `mapLib` prop is passed. Verified in a browser
  against the `store-locator-map` catalog schema: `maplibre-gl` is fetched as its
  own lazy chunk, the WebGL canvas comes up 800x600, and all three markers mount —
  byte-identical probe output with and without the static import. That also matches
  what `apps/console/src/main.tsx` already intends, where the plugin is registered
  lazily specifically to keep `maplibre-gl` out of the initial bundle.

  **The reason it survived a day of green CI is the part worth fixing.** No
  workflow ran `type-check` at all, and `turbo build` only checks types for
  packages whose `build` script happens to invoke `tsc` — the 22 `vite build`
  packages transpile without checking. A sweep of all 45 packages found ten with
  broken types, `plugin-map` merely being the one that had a script to notice it.

  Adding a `pnpm type-check` job alone would not have been a gate: **turbo silently
  skips any package with no `type-check` script**, so 17 packages read as passing
  because nothing ran. With `plugin-map` fixed, `pnpm type-check` reports 63/63
  green while nine packages are still broken. So:

  - `plugin-ai` and `plugin-report` gain the `paths` override their type-checked
    peers already carry, which detaches workspace deps from sibling _source_ and
    resolves them through built `.d.ts` — the sole cause of the 104-error TS6059
    `rootDir` floods, and the same trick their own `vite.config.ts` already applies
    to the dts program.
  - Seven packages gain `"type-check": "tsc --noEmit"` (`plugin-ai`,
    `plugin-report`, `plugin-dashboard`, `create-plugin`, `console`, and the two
    console examples). Coverage goes 28 -> 35 of 45.
  - New `scripts/check-type-check-coverage.mjs` makes the invisibility impossible:
    a package with no `type-check` script must be declared, with a reason, and the
    lists only shrink — gaining a script without deleting the entry fails the
    guard. The nine known-broken packages are recorded there with error counts
    (`@object-ui/runner` has no `tsconfig.json` at all), tracked as follow-ups.
  - New `Type Check` CI job runs the coverage guard first (instant, no install),
    then `pnpm type-check`.

  Both halves were proven to fail before being trusted: the guard was exercised in
  all four of its failure modes, and re-introducing the `maplibre-gl` import turns
  the job red again, as does a fresh error injected into `plugin-ai` — a package
  that had no type checking whatsoever before this change.

- Updated dependencies [7b21891]
- Updated dependencies [0b3be01]
- Updated dependencies [3c4d935]
- Updated dependencies [4b1ed7d]
- Updated dependencies [4b60d2d]
- Updated dependencies [952b978]
- Updated dependencies [de5e40c]
- Updated dependencies [1a03af6]
- Updated dependencies [3e886eb]
- Updated dependencies [cfc675e]
- Updated dependencies [20df08c]
- Updated dependencies [1767124]
- Updated dependencies [8ecf5a6]
- Updated dependencies [af705b9]
- Updated dependencies [0502a7c]
- Updated dependencies [7b35e4b]
- Updated dependencies [8fb1295]
- Updated dependencies [e16ed2d]
- Updated dependencies [c6fd752]
- Updated dependencies [f9bbddb]
- Updated dependencies [dfd3705]
- Updated dependencies [c77108c]
- Updated dependencies [2735de6]
- Updated dependencies [697cda4]
- Updated dependencies [c19ac11]
- Updated dependencies [6dee2cb]
- Updated dependencies [e05f052]
- Updated dependencies [0502a7c]
- Updated dependencies [faad45e]
- Updated dependencies [09c6a17]
- Updated dependencies [c7cff19]
- Updated dependencies [ba73a02]
- Updated dependencies [cd09a7b]
- Updated dependencies [f1abf0e]
- Updated dependencies [f05b84e]
- Updated dependencies [9b4b952]
- Updated dependencies [341bfb5]
- Updated dependencies [2f947e4]
- Updated dependencies [7d46648]
- Updated dependencies [9b53d72]
- Updated dependencies [bb4aa25]
- Updated dependencies [75f1cdf]
- Updated dependencies [662bdf9]
- Updated dependencies [059a052]
- Updated dependencies [53642d4]
- Updated dependencies [8aae006]
- Updated dependencies [c6cfdf1]
- Updated dependencies [d147a13]
- Updated dependencies [c6aaed8]
- Updated dependencies [263f885]
- Updated dependencies [dc334da]
  - @object-ui/components@17.0.0
  - @object-ui/i18n@17.0.0
  - @object-ui/fields@17.0.0
  - @object-ui/react@17.0.0
  - @object-ui/types@17.0.0
  - @object-ui/core@17.0.0

## 16.1.0

### Minor Changes

- 94d4876: feat(dashboard): Studio authors the ADR-0021 dataset shape only (framework#3251)

  Finishes the dashboard analytics migration on the authoring side so the
  framework can enable `DashboardWidgetSchema.strict()`. Both Studio surfaces now
  emit only the semantic-layer shape (`dataset` + `dimensions` + `values`); no
  surface authors the removed pre-ADR-0021 inline query.

  **FROM → TO** (authoring)

  - charts: `object` + `categoryField` + `valueField` + `aggregate`
    → `dataset` + `dimensions` + `values`
  - pivots: `object` + `rowField` + `columnField` + `valueField` + `aggregation`
    → `dataset` + `dimensions` + `values` (last dimension spreads across columns)

  **Changes**

  - `@object-ui/types` — `DashboardWidgetSchema` gains `dataset` / `dimensions` /
    `values`; the inline analytics keys (`object`, `categoryField`,
    `categoryGranularity`, `valueField`, `aggregate`, `measures`) are marked
    `@deprecated` (retained only so the renderer can still read legacy/static
    metadata during the transition).
  - `@object-ui/plugin-dashboard` — `WidgetConfigPanel` is rewritten as a dataset
    picker (chart AND pivot). **Breaking prop change:** the unused
    `availableObjects` / `availableFields` props are replaced by a new
    `datasets?: WidgetDatasetCatalogEntry[]` (+ `datasetsLoading?`) catalog prop,
    also forwarded by `DashboardWithConfig`. Hosts resolve the catalog (e.g. via
    the metadata client's `list('dataset')`); without it the panel falls back to
    free-text authoring. New exports: `WidgetDatasetCatalogEntry` and
    `sanitizeDraftForType`.
  - `@object-ui/app-shell` — the metadata-admin `DashboardWidgetInspector` drops
    the legacy inline fields (object / value field / category field / aggregate);
    the dataset section is now the primary (and only) analytics binding, and the
    filter-binding field picker sources options from the bound dataset's
    dimensions. The "Add widget" catalog drops `list` / `custom` — neither is a
    member of `@objectstack/spec` `ChartTypeSchema`, so a widget authored with
    them could never publish.

  **Not changed:** `DashboardRenderer` keeps its legacy/static read branches and
  the `ObjectPivotTable` / `PivotTable` blocks (still public SDUI blocks and the
  backward-compat path for stored/static widgets) — only the dashboard authoring
  flow stops emitting the legacy keys. Retiring those renderer branches is a
  follow-up gated on migrating stored dashboards.

- 2331ac9: feat(report): drill a date-bucket cell into its time range, not a superset (#1752)

  Clicking a report/dashboard cell grouped by a `dateGranularity` date dimension
  ("2026-Q2") used to drill into a **superset** — the date dimension was skipped,
  so the record list spanned every time bucket. It now scopes to the clicked
  bucket's half-open range, consuming the framework's new `drillRanges` sidecar.

  - **`@object-ui/core`** — `buildDatasetDrillFilter` accepts the per-row
    `drillRanges` and emits an ObjectQL range operator object
    (`{ [field]: { $gte, $lt } }`) alongside the equality dims.
  - **`@object-ui/plugin-report` / `@object-ui/plugin-dashboard`** — the report
    renderer and dashboard widget forward `drillRanges`, and a **date-only**
    report (no equality drill dim) is now drillable via the range alone.
  - **`@object-ui/app-shell`** — the "Open in list →" escape hatch
    (`useOpenRecordList`) now targets the ADR-0055 **bare data surface**
    (`/:object/data`, "the URL is the view" — no baked-in view filter to
    over-narrow the drill) and serializes a range to the
    `filter[field][gte|lt]` operator contract. `ObjectDataPage` parses those
    operators (equality shorthand unchanged), renders a range as a single chip,
    and removes both bounds together. A new `drillUrlFilters` module owns the
    write/read serialization so both sides can't drift (round-trip tested).

  Companion to the framework analytics change (objectstack-ai/objectstack#3256).

- 199fa83: feat(dashboard): retire the pre-ADR-0021 inline-analytics renderer branches (framework#3320)

  Follow-up to the dashboard analytics migration (framework#3251 / objectui#2703).
  Authoring already emits only the semantic-layer shape (`dataset` + `dimensions` +
  `values`); this removes the renderer's now-unauthored legacy read-branches.

  - **types**: drop the `@deprecated` inline-analytics keys (`object`,
    `categoryField`, `categoryGranularity`, `valueField`, `aggregate`, `measures`)
    from `DashboardWidgetSchema`. They were retained in #2703 only so the renderer
    could read legacy/static metadata during the transition.
  - **plugin-dashboard**: `DashboardRenderer` no longer emits the object-bound
    metric / chart / pivot / table / list branches from the top-level `object` +
    analytics keys. It keeps the renderer-internal static paths (`options.data` /
    `widget.data` array and the `provider: 'object'` async config) and
    `widget.component`. The dashboard renderer no longer emits `object-pivot` /
    `pivot` at all — dataset pivots render through `DatasetWidget` (grouped table /
    cross-tab); the `ObjectPivotTable` / `PivotTable` components stay as public
    SDUI blocks for other surfaces. `DashboardGridLayout` gets the same treatment.
  - **graceful fallback**: a widget that still carries the retired inline shape in
    stored metadata (top-level `object`, no `dataset`, no inline `options.data`)
    now renders a visible error placeholder prompting a rebind to a dataset, rather
    than a blank chart/grid.
  - **plugin-designer**: `DashboardEditor` drops its inline object / value-field /
    aggregate fields (analytics binding is authored via the dataset picker in
    app-shell's `DashboardWidgetInspector` / plugin-dashboard's `WidgetConfigPanel`).

### Patch Changes

- 0c3209a: chore(lint): clear the baseline lint errors in plugin-dashboard (objectui#2713 Wave 3)

  First package of Wave 3 in the #2713 lint-gate restoration. `@object-ui/plugin-dashboard`
  was red at baseline on `main`; cleared every **error** (no behavior change;
  warnings out of scope):

  - **`react-hooks/rules-of-hooks`** (`ObjectDataTable`) — `useObjectTranslation`
    was wrapped in try/catch; removed the wrapper (the hook is provider-safe and
    never throws — the #2709 fix). English defaults still stand until a
    translation resolves.
  - **`react-hooks/static-components`** (`MetricCard`, `MetricWidget`) —
    `getLazyIcon(name)` returns a module-cached, stable component per name (not a
    component created during render), so the render sites carry a justified scoped
    disable.
  - **`no-irregular-whitespace`** (`DatasetWidget`) — the literal U+FEFF BOM
    prepended to the exported CSV blob (Excel UTF-8 detection) is written as the
    `﻿` escape: byte-identical at runtime, no literal irregular-whitespace char.
  - **`no-useless-escape`** (`recordFields`) — dropped a needless `\$` inside a
    character class (`[\$¥€£]` → `[$¥€£]`).
  - **`no-sparse-arrays`** (`recordFields`) — the `|| [, '']` match fallback is
    written `[undefined, '']` so index 0 is an explicit hole, not a sparse one.
  - **`no-useless-assignment`** (`PivotTable`) — the `suffix` accumulator is now a
    single `const` at its one assignment site instead of a dead-initialized `let`.
  - **`no-require-imports`** (`DashboardRenderer.designMode` test) — the hoisted
    `vi.mock` factory uses an `async` factory with `await import('react')`.

- Updated dependencies [0318118]
- Updated dependencies [1c8935a]
- Updated dependencies [af1b0db]
- Updated dependencies [8b8b744]
- Updated dependencies [7cf4051]
- Updated dependencies [803558e]
- Updated dependencies [aefcf39]
- Updated dependencies [2e7d7f0]
- Updated dependencies [ef14f69]
- Updated dependencies [94d4876]
- Updated dependencies [1100a8b]
- Updated dependencies [7abe4cd]
- Updated dependencies [69fa5d1]
- Updated dependencies [549c67d]
- Updated dependencies [ebe6494]
- Updated dependencies [2b17339]
- Updated dependencies [31b77d4]
- Updated dependencies [6d4fbe6]
- Updated dependencies [0a3710b]
- Updated dependencies [f80aaf2]
- Updated dependencies [62b9ab5]
- Updated dependencies [14cb729]
- Updated dependencies [1629313]
- Updated dependencies [29c6040]
- Updated dependencies [faebac3]
- Updated dependencies [2331ac9]
- Updated dependencies [199fa83]
- Updated dependencies [eee4ded]
- Updated dependencies [3b2e4d9]
  - @object-ui/fields@16.1.0
  - @object-ui/i18n@16.1.0
  - @object-ui/core@16.1.0
  - @object-ui/types@16.1.0
  - @object-ui/react@16.1.0
  - @object-ui/components@16.1.0

## 16.0.0

### Patch Changes

- Updated dependencies [d3e19ed]
- Updated dependencies [59d4fa9]
- Updated dependencies [4c7c47f]
- Updated dependencies [210806a]
- Updated dependencies [b4ef588]
- Updated dependencies [ca0f5f0]
- Updated dependencies [5534535]
- Updated dependencies [9b8f978]
- Updated dependencies [195a651]
- Updated dependencies [33b4995]
  - @object-ui/react@16.0.0
  - @object-ui/components@16.0.0
  - @object-ui/types@16.0.0
  - @object-ui/i18n@16.0.0
  - @object-ui/fields@16.0.0
  - @object-ui/core@16.0.0

## 15.0.0

### Patch Changes

- @object-ui/types@15.0.0
- @object-ui/core@15.0.0
- @object-ui/i18n@15.0.0
- @object-ui/react@15.0.0
- @object-ui/components@15.0.0
- @object-ui/fields@15.0.0

## 14.1.0

### Minor Changes

- 5523fc4: Dashboard-level filters — the three #2578 item-5 enhancements (framework#2501):

  - **react**: nested `PageVariablesProvider`s now MERGE instead of shadowing
    wholesale. A filtered dashboard embedded in a Page with its own `variables`
    keeps the outer page variables readable inside widget subtrees (`page.*`);
    an inner definition shadows only the SAME name; writes route to the scope
    that defines the variable (writing an outer-defined name from inside the
    nested subtree updates the outer provider); `resetVariables` stays local.
    Names defined nowhere still write locally, exactly as before.
  - **core**: `buildWidgetScopedFilter` accepts an optional `knownFields` set —
    a DEFAULT binding whose target field is not on the widget's object is
    skipped with a console warning instead of emitting a query the backend
    empty-matches. Explicit `filterBindings` strings are always honoured (a
    typo surfaces as a visibly empty widget, never a silently dropped filter).
    Omitting `knownFields` preserves the previous unchecked behaviour.
  - **plugin-dashboard**: `DashboardRenderer` feeds `knownFields` from
    `dataSource.getObjectSchema` for inline `object` widgets (best-effort —
    unchecked while metadata loads or when the source can't describe objects).
    `optionsFrom` dynamic filter options now resolve DISTINCT values
    server-side via a dataset GROUP BY (`queryDataset` with an inline draft)
    when the data source supports it, falling back to the previous client-side
    top-200 dedupe otherwise.

- 887062c: feat(dashboard): dashboard-level filters (date / region) driving multiple charts (framework#2501)

  A dashboard's `dateRange` + `globalFilters` declarations are now wired end to
  end: the filter values live as dashboard-level variables (the page variables
  primitive, so they're also readable as `page.<name>` in widget expressions),
  a filter bar renders above the widgets, and at render time the dashboard
  broadcasts the active values into every bound widget's inline query —
  `AND`-merged with the widget's own `filter`. Charts stay inline and
  self-contained; each widget maps a filter to **its own** field.

  - **`@object-ui/types`** — `globalFilters[].name` (stable filter/variable key,
    defaults to `field`) and `DashboardWidgetSchema.filterBindings`
    (`Record<string, string | false>`: per-widget field override / `false`
    opt-out). Zod mirrors included. **Pending paired `@objectstack/spec`
    alignment (framework#2501)** — same precedent as `dataset` /
    `categoryGranularity`.
  - **`@object-ui/core`** — new pure `dashboard-filters` module
    (`resolveDashboardFilterDefs`, `dashboardFilterVariableDefs`,
    `buildFilterCondition`, `buildWidgetScopedFilter`); `mergeFilters` lifted
    from plugin-report (re-exported there unchanged). Date presets emit
    date-macro tokens (`{30_days_ago}` …) so widgets resolve them at query time
    like hand-authored filters.
  - **`@object-ui/plugin-dashboard`** — `DashboardFilterBar` (date presets +
    custom range calendar, select with static `options` or `optionsFrom`,
    text/number inputs, reset); `DashboardRenderer` mounts a
    `PageVariablesProvider` when filters are declared and merges the
    widget-scoped condition into inline widgets' `filter` and dataset widgets'
    `runtimeFilter`. Dashboards without filters render exactly as before.

  Binding precedence: explicit `filterBindings` string/`false` → legacy
  `targetWidgets` allow-list → the filter's own `field` (dateRange defaults to
  `created_at`). Static-data widgets are not filtered.

### Patch Changes

- 2ded18c: Fix: a dashboard filter declaring its static `options` in the
  `@objectstack/spec` object form (`options: [{ value, label }]` — the shape
  the spec validates and what framework-authored dashboards ship) crashed the
  whole dashboard with "Objects are not valid as a React child". Caught driving
  the showcase Revenue Pulse dashboard in a real browser.

  `resolveDashboardFilterDefs` now normalizes both the spec object form and the
  bare-string shorthand (`options: ['EMEA']`) to `{ value, label }` pairs —
  `DashboardFilterDef.options` is typed accordingly — and the filter bar's
  select renders labels (the trigger now shows the selected option's label, not
  its raw value). `@object-ui/types` aligns the `GlobalFilterSchema.options`
  shape with the spec union.

- Updated dependencies [82441e4]
- Updated dependencies [2efa9fd]
- Updated dependencies [0890fa7]
- Updated dependencies [2ded18c]
- Updated dependencies [e628d1f]
- Updated dependencies [5523fc4]
- Updated dependencies [887062c]
- Updated dependencies [579b24d]
- Updated dependencies [2b30583]
- Updated dependencies [23d65c3]
- Updated dependencies [055e1d2]
- Updated dependencies [9e2d58f]
- Updated dependencies [dea65f7]
- Updated dependencies [f30ff68]
- Updated dependencies [073e7aa]
- Updated dependencies [3e8bf07]
- Updated dependencies [6c0135c]
- Updated dependencies [5b52624]
- Updated dependencies [4afb251]
- Updated dependencies [d5b1bc0]
- Updated dependencies [f94905d]
- Updated dependencies [2712fc1]
- Updated dependencies [f0f10f5]
  - @object-ui/i18n@14.1.0
  - @object-ui/fields@14.1.0
  - @object-ui/core@14.1.0
  - @object-ui/types@14.1.0
  - @object-ui/react@14.1.0
  - @object-ui/components@14.1.0

## 14.0.0

### Patch Changes

- Updated dependencies [443360a]
- Updated dependencies [c70bca7]
- Updated dependencies [86c69c3]
- Updated dependencies [05e56ca]
- Updated dependencies [a44e7b6]
- Updated dependencies [5971cc4]
- Updated dependencies [6a74160]
  - @object-ui/core@14.0.0
  - @object-ui/i18n@14.0.0
  - @object-ui/react@14.0.0
  - @object-ui/types@14.0.0
  - @object-ui/components@14.0.0
  - @object-ui/fields@14.0.0

## 13.2.0

### Patch Changes

- Updated dependencies [80901aa]
- Updated dependencies [53c40c2]
- Updated dependencies [e492b9d]
  - @object-ui/components@13.2.0
  - @object-ui/i18n@13.2.0
  - @object-ui/fields@13.2.0
  - @object-ui/react@13.2.0
  - @object-ui/types@13.2.0
  - @object-ui/core@13.2.0

## 13.1.0

### Patch Changes

- @object-ui/types@13.1.0
- @object-ui/core@13.1.0
- @object-ui/i18n@13.1.0
- @object-ui/react@13.1.0
- @object-ui/components@13.1.0
- @object-ui/fields@13.1.0

## 13.0.0

### Patch Changes

- Updated dependencies [9e38270]
- Updated dependencies [ac04b76]
- Updated dependencies [619097e]
  - @object-ui/i18n@13.0.0
  - @object-ui/components@13.0.0
  - @object-ui/types@13.0.0
  - @object-ui/fields@13.0.0
  - @object-ui/react@13.0.0
  - @object-ui/core@13.0.0

## 12.1.0

### Patch Changes

- Updated dependencies [6cbccf3]
- Updated dependencies [e1840bf]
- Updated dependencies [c31874d]
  - @object-ui/components@12.1.0
  - @object-ui/fields@12.1.0
  - @object-ui/i18n@12.1.0
  - @object-ui/types@12.1.0
  - @object-ui/react@12.1.0
  - @object-ui/core@12.1.0

## 12.0.0

### Patch Changes

- Updated dependencies [226fde9]
- Updated dependencies [e36a9c7]
- Updated dependencies [e4de456]
- Updated dependencies [68e2d1c]
  - @object-ui/types@12.0.0
  - @object-ui/core@12.0.0
  - @object-ui/components@12.0.0
  - @object-ui/fields@12.0.0
  - @object-ui/react@12.0.0
  - @object-ui/i18n@12.0.0

## 11.5.0

### Patch Changes

- Updated dependencies [544d8eb]
- Updated dependencies [6fffd3d]
- Updated dependencies [9255686]
- Updated dependencies [fae75e2]
- Updated dependencies [1072701]
  - @object-ui/i18n@11.5.0
  - @object-ui/react@11.5.0
  - @object-ui/components@11.5.0
  - @object-ui/types@11.5.0
  - @object-ui/fields@11.5.0
  - @object-ui/core@11.5.0

## 11.4.0

### Patch Changes

- Updated dependencies [8bf6295]
- Updated dependencies [1948c5b]
- Updated dependencies [bce581a]
- Updated dependencies [9cd9be1]
- Updated dependencies [5160832]
- Updated dependencies [69d6b94]
- Updated dependencies [c38d107]
- Updated dependencies [243a9ba]
- Updated dependencies [289be5b]
- Updated dependencies [7782698]
- Updated dependencies [19f2533]
- Updated dependencies [790558b]
- Updated dependencies [09e1b26]
- Updated dependencies [e84d64d]
  - @object-ui/types@11.4.0
  - @object-ui/components@11.4.0
  - @object-ui/fields@11.4.0
  - @object-ui/i18n@11.4.0
  - @object-ui/core@11.4.0
  - @object-ui/react@11.4.0

## 11.3.0

### Patch Changes

- Updated dependencies [d88c8ec]
- Updated dependencies [b7237bb]
- Updated dependencies [d23d6eb]
  - @object-ui/components@11.3.0
  - @object-ui/i18n@11.3.0
  - @object-ui/core@11.3.0
  - @object-ui/fields@11.3.0
  - @object-ui/react@11.3.0
  - @object-ui/types@11.3.0

## 11.2.0

### Patch Changes

- Updated dependencies [9e7a986]
- Updated dependencies [1311749]
  - @object-ui/components@11.2.0
  - @object-ui/core@11.2.0
  - @object-ui/fields@11.2.0
  - @object-ui/react@11.2.0
  - @object-ui/types@11.2.0
  - @object-ui/i18n@11.2.0

## 11.1.0

### Patch Changes

- Updated dependencies [6726a2b]
  - @object-ui/i18n@11.1.0
  - @object-ui/components@11.1.0
  - @object-ui/fields@11.1.0
  - @object-ui/react@11.1.0
  - @object-ui/types@11.1.0
  - @object-ui/core@11.1.0

## 7.3.0

### Patch Changes

- Updated dependencies [788dbf9]
  - @object-ui/fields@7.3.0
  - @object-ui/types@7.3.0
  - @object-ui/core@7.3.0
  - @object-ui/i18n@7.3.0
  - @object-ui/react@7.3.0
  - @object-ui/components@7.3.0

## 7.2.0

### Patch Changes

- Updated dependencies [8e7c1da]
- Updated dependencies [d23db5c]
  - @object-ui/i18n@7.2.0
  - @object-ui/types@7.2.0
  - @object-ui/components@7.2.0
  - @object-ui/fields@7.2.0
  - @object-ui/react@7.2.0
  - @object-ui/core@7.2.0

## 7.1.0

### Minor Changes

- 677f7ed: feat(charts,dashboard): data-screen customization primitives

  - object-metric `variant:'bare'` — big tinted number + label, no card chrome
    (data-screen KPIs that stay data-bound).
  - object-chart `colors` prop overrides the theme `--chart-1..n` palette so a
    page/dashboard can brand its charts; compact metric formatting (`'0.0a'` →
    "1.1M").
  - ObjectChartSchema.chartType widened to donut/horizontal-bar/column.

### Patch Changes

- 08c47da: feat(dashboard): dataset chart widgets paint select/lookup dimensions in their option colors

  A dashboard `DatasetWidget` chart grouped by a select/lookup dimension (e.g.
  project `health`) painted its categories from the generic `--chart-1..5`
  palette — the same gap the chart view (`object-chart`) had before #1932. It now
  resolves the dimension field's option colors (using the dataset's base `object`

  - dimension→field map the query already returns) and threads them to the
    renderer as a per-category `categoryColors` map, so health green/red/yellow
    paints semantically.

  The value/label→color resolution is extracted into a shared `buildOptionColorMap`
  (`@object-ui/core`) now used by both `DatasetWidget` and `ObjectChart`.

- Updated dependencies [677f7ed]
- Updated dependencies [08c47da]
- Updated dependencies [a71be60]
- Updated dependencies [cb03bc3]
  - @object-ui/types@7.1.0
  - @object-ui/core@7.1.0
  - @object-ui/react@7.1.0
  - @object-ui/components@7.1.0
  - @object-ui/fields@7.1.0
  - @object-ui/i18n@7.1.0

## 7.0.0

### Minor Changes

- 78f9c16: Dataset-bound dashboard widgets now use the measure's display label + format and
  render metric widgets with a consistent card.

  - KPI value and chart legend use the measure `label` (carried on the analytics
    result `fields`) instead of the raw measure name — "Tasks" not "task_count".
  - The KPI value is formatted via the measure `format` hint ("$0,0" → "$616,000").
  - A dataset-bound `metric` widget takes the shared Card wrapper (title + border)
    like kpi/gauge, instead of rendering as bare untitled text.

  Requires `AnalyticsResult.fields[].label`/`format` (objectstack-ai/objectstack#1683).

- 92449ef: Dataset-bound dashboard widgets now render their TRUE chart family instead of
  always a bar chart.

  `DatasetWidget` routes by `widget.type` to the shared advanced chart renderer:
  pie/donut/line/area/scatter/radar/funnel/treemap/sankey/column/horizontal-bar
  each draw distinctly (one series per measure, carrying the measure label).
  `table`/`pivot` render a grouped table of dimensions + measures (formatted via
  the measure `format`). `metric`/`kpi`/`gauge`/`solid-gauge`/`bullet` keep the
  single-value KPI rendering. Families without a distinct renderer map to their
  closest relative (e.g. `spline`→line, `stacked-area`→area, `pyramid`→funnel) so
  a widget never renders as a silently-wrong bar.

### Patch Changes

- cb2fdb1: feat(dashboard): expand drill-in — table/list row→record + scatter/treemap/sankey drill-through

  Drill-in now covers the widgets that were missing it, and formalizes the two
  interaction semantics mainstream BI/low-code platforms separate. `DrillDownConfig`
  gains a `mode` discriminator: `'filter'` (drill-through: aggregate bucket → filtered
  record list) and `'record'` (drill-to-record: a table/list row → that record's detail).

  - Scatter, treemap and sankey charts now wire click → the existing filtered-record
    drill drawer (radar excluded — no single clickable category point). The
    Recharts-payload → drill-event mapping is extracted to pure, tested functions.
  - Object-backed table/list widgets drill to the clicked record in a read-only detail
    drawer (Sheet/Dialog), on by default (`drillDown:{enabled:false}` opts out). Field
    labels and value formatting (incl. tenant-default currency) are shared with the
    table cells so a value reads identically in both. An author-supplied `onRowClick`
    still wins.
  - The chart/KPI drill-through record lists now drill into a record too, completing the
    segment → list → record chain.

- c3749eb: feat(dashboard): dataset chart widgets drill through to records

  Dataset-bound **chart** widgets (bar/line/pie/area/donut/funnel/…) are now
  click-drillable, matching table/pivot. Clicking a segment maps it back to its
  dataset row and opens the same governed drill drawer (raw group keys preserved),
  so a chart-only dashboard is no longer an exploration dead-end. This closes the
  "object-backed chart drills but dataset chart doesn't" inconsistency and aligns
  with mainstream BI (click a chart → see records).

  - `@object-ui/core`: `findChartSeriesRow` — inverse of `buildChartSeries`,
    maps a clicked `{category, series}` back to the source dataset row index
    (matches both dims when a 2nd dimension is pivoted into series).
  - `ObjectChart`: optional `onSegmentClick` lets a host own the chart click
    (and suppress the widget's own object-drill).
  - `DatasetWidget`: lifts the drill machinery to cover both table/pivot and
    chart, and wires the chart's segment click to the precise dataset drill.

- 3d036a9: fix(dashboard): complete the drill chain in the shared DrillDownDrawer

  The chart and KPI drill-through record lists already let you click a row to open
  that record, but the shared `DrillDownDrawer` (used by **pivot** and **dataset**
  widget drill-through) did not — so the segment → list → record chain was
  inconsistent across widget types. `DrillDownDrawer` now enables record drill on
  its filtered list (dialog target, stacking over the drawer), so every
  drill-through list lands on a clickable record.

- 6cfa330: feat(dashboard): drill "Open in list" escape hatch + unify report drill

  Adopts the mainstream BI peek-then-escalate drill model. Drill-through opens an
  in-place drawer (keep context) and offers an "Open in list →" affordance to
  escalate to the object's full list page (sort / bulk-select / export / shareable
  URL) — the Looker / Power BI "see records → open in page" pattern.

  - New `DrillNavigationContext` (`@object-ui/react`): the app shell provides
    `openRecordList`; the renderer stays decoupled from console routing.
  - The drill drawers (pivot / dataset / chart / KPI) render the escape hatch when
    a host navigation handler is present, and hide it otherwise (self-contained
    peek). `DashboardView` provides the handler via `useOpenRecordList`.
  - `DrillDownConfig.target` gains `'navigate'` — skip the drawer and open the
    list directly; degrades to `'drawer'` when no host handler is available.
  - `ReportView` drill-through now opens the same in-place drawer (peek records →
    click a row to open a record) instead of navigating away; the escape hatch
    preserves the previous navigate-to-list behavior. Dashboard and report drill
    are now unified.
  - i18n: `dashboard.openInList` (en / zh).

- bd8b054: fix(currency): resolve the tenant default currency across the long-tail renderers

  Phase 2b of the currency-resolution work (ADR-0053). The cell/field renderers
  already funnelled through `resolveFieldCurrency` + `useLocalization` (#1856),
  but the rest of the renderers still hard-coded `USD` or read only one of
  `currency`/`defaultCurrency`. They now share the same resolution chain — explicit
  field currency -> `currencyConfig.defaultCurrency` -> legacy `defaultCurrency` ->
  tenant `localization.currency` -> plain number:

  - `plugin-dashboard` `ObjectMetricWidget` (inferred currency), `ObjectDataTable`
    (symbol-format fallback).
  - `plugin-grid` `useColumnSummary` (footer agrees with the cells) and
    `ObjectGrid` (compact amount + name-inferred currency cells).
  - `plugin-detail` `DetailView` summary metrics.
  - `plugin-gantt` `ObjectGantt` currency tooltips.
  - `components` `element:number` (`format: 'currency'`) — tenant default instead
    of a baked-in `USD`, and renders with the tenant locale.

  `resolveFieldCurrency` now lives in `@object-ui/i18n` (co-located with
  `useLocalization`, which supplies the tenant default); `@object-ui/fields`
  re-exports it, so the existing import path is unchanged. No behavior change when
  no tenant currency is configured — a field that declares its own currency, or a
  deployment with no `localization.currency`, renders exactly as before.

- 650bd1f: fix(forms/dashboard/related-list): four business-facing rendering fixes found while QA-ing a showcase workspace

  - **plugin-form / WizardForm**: a multi-step `object-form` with `formType: 'wizard'` posted an empty/partial body on submit, so the server rejected every required field. Two causes: (1) the footer Next/Create buttons bypassed the inner form and submitted the wizard's own (never-collected) `formData`; (2) the create-mode data-seeding effect re-ran on `dataSource`/`objectSchema` identity churn and reset `formData` to `{}` mid-wizard. Now the buttons submit the inner form natively (`<form id>` + `type="submit"`, which validates each step and collects values via `getValues()`), and the create seed is made idempotent.
  - **plugin-dashboard / DashboardRenderer**: chart widgets rendered as empty cards (recharts logged `width(-1) height(-1)`) because the positioned grid used `auto-rows-min`, collapsing any widget with no intrinsic height. The explicit-columns grid now uses `gridAutoRows: minmax(5rem, auto)` so spanned chart rows get a real height while tables can still grow.
  - **plugin-detail / RelatedList**: auto-derived related-list columns led with system audit fields (`created_at`, `updated_at`, …) for child objects without a name/title field, pushing business columns past the column cap. System audit fields are now sorted last.
  - **plugin-form / ObjectForm + WizardForm**: a successful create/update gave no feedback for metadata-only pages (which can't pass an `onSuccess` function). They now show a default `toast.success('Created'/'Saved')` when no `onSuccess` handler is supplied (guarded so a `submitHandler` host like MasterDetailForm never double-toasts).

- Updated dependencies [5976ba3]
- Updated dependencies [a00e16d]
- Updated dependencies [eaccefd]
- Updated dependencies [f7f325d]
- Updated dependencies [c12986e]
- Updated dependencies [71d7ce0]
- Updated dependencies [053c948]
- Updated dependencies [89e113c]
- Updated dependencies [ddbe4a2]
- Updated dependencies [2d47e94]
- Updated dependencies [9049bbe]
- Updated dependencies [77cc6bb]
- Updated dependencies [6c0c92c]
- Updated dependencies [97c6831]
- Updated dependencies [cb2fdb1]
- Updated dependencies [c3749eb]
- Updated dependencies [c09f44e]
- Updated dependencies [6cfa330]
- Updated dependencies [ad8ade6]
- Updated dependencies [d54346c]
- Updated dependencies [5332639]
- Updated dependencies [3870c20]
- Updated dependencies [2eb3096]
- Updated dependencies [b88c560]
- Updated dependencies [0ad72a6]
- Updated dependencies [bd398df]
- Updated dependencies [3fa23a7]
- Updated dependencies [18d0339]
- Updated dependencies [66ed3ad]
- Updated dependencies [c6445b6]
- Updated dependencies [80c133c]
- Updated dependencies [5e1b838]
- Updated dependencies [59b6bbb]
- Updated dependencies [d16566f]
- Updated dependencies [90acb7f]
- Updated dependencies [7913390]
- Updated dependencies [514f426]
- Updated dependencies [1394e34]
- Updated dependencies [e95cc25]
- Updated dependencies [abe8ebc]
- Updated dependencies [300d755]
- Updated dependencies [bd8b054]
- Updated dependencies [4eb9cb6]
- Updated dependencies [7c239fd]
- Updated dependencies [858ad94]
- Updated dependencies [2270239]
- Updated dependencies [db8cd00]
- Updated dependencies [2f31406]
- Updated dependencies [18728c1]
- Updated dependencies [8d1195d]
  - @object-ui/core@7.0.0
  - @object-ui/components@7.0.0
  - @object-ui/react@7.0.0
  - @object-ui/i18n@7.0.0
  - @object-ui/types@7.0.0
  - @object-ui/fields@7.0.0

## 6.2.3

### Patch Changes

- @object-ui/types@6.2.3
- @object-ui/core@6.2.3
- @object-ui/i18n@6.2.3
- @object-ui/react@6.2.3
- @object-ui/components@6.2.3
- @object-ui/fields@6.2.3

## 6.2.2

### Patch Changes

- Updated dependencies [a66f788]
  - @object-ui/react@6.2.2
  - @object-ui/components@6.2.2
  - @object-ui/fields@6.2.2
  - @object-ui/types@6.2.2
  - @object-ui/core@6.2.2
  - @object-ui/i18n@6.2.2

## 6.2.1

### Patch Changes

- @object-ui/types@6.2.1
- @object-ui/core@6.2.1
- @object-ui/i18n@6.2.1
- @object-ui/react@6.2.1
- @object-ui/components@6.2.1
- @object-ui/fields@6.2.1

## 6.2.0

### Patch Changes

- @object-ui/react@6.2.0
- @object-ui/components@6.2.0
- @object-ui/fields@6.2.0
- @object-ui/types@6.2.0
- @object-ui/core@6.2.0
- @object-ui/i18n@6.2.0

## 6.1.0

### Minor Changes

- 991b62d: Add `compareTo` field to dashboard widgets for period-over-period
  comparison. Supports `'previousPeriod'`, `'previousYear'`, and
  `{ offset: '7d' | '4w' | '1M' | '1y' }`.

  - **Metric / gauge widgets** now compute a delta percentage when `compareTo`
    is set and surface it as a derived `trend` (auto-labelled via
    `dashboard.trend.vsLast*` i18n keys sniffed from the filter macros).
  - **Chart widgets** (line / area / bar / horizontal-bar / scatter / combo)
    overlay a muted comparison-period series (dashed line, lower fill opacity).
    Pie / donut / funnel ignore `compareTo`.
  - New core utilities: `shiftFilterByCompareTo`, `compareToTrendLabelKey`,
    `computeMetricDelta`, and `CompareToConfig` type.
  - `ChartSeries` now accepts `variant: 'comparison'`, `dashArray`, and
    `opacity` overrides for visual treatment.

  See `packages/plugin-dashboard/SKILL.md` for usage examples.

### Patch Changes

- Updated dependencies [991b62d]
  - @object-ui/core@6.1.0
  - @object-ui/types@6.1.0
  - @object-ui/components@6.1.0
  - @object-ui/fields@6.1.0
  - @object-ui/react@6.1.0
  - @object-ui/i18n@6.1.0

## 6.0.4

### Patch Changes

- @object-ui/types@6.0.4
- @object-ui/core@6.0.4
- @object-ui/i18n@6.0.4
- @object-ui/react@6.0.4
- @object-ui/components@6.0.4
- @object-ui/fields@6.0.4

## 6.0.3

### Patch Changes

- @object-ui/types@6.0.3
- @object-ui/core@6.0.3
- @object-ui/i18n@6.0.3
- @object-ui/react@6.0.3
- @object-ui/components@6.0.3
- @object-ui/fields@6.0.3

## 6.0.2

### Patch Changes

- @object-ui/types@6.0.2
- @object-ui/core@6.0.2
- @object-ui/i18n@6.0.2
- @object-ui/react@6.0.2
- @object-ui/components@6.0.2
- @object-ui/fields@6.0.2

## 6.0.1

### Patch Changes

- @object-ui/types@6.0.1
- @object-ui/core@6.0.1
- @object-ui/i18n@6.0.1
- @object-ui/react@6.0.1
- @object-ui/components@6.0.1
- @object-ui/fields@6.0.1

## 6.0.0

### Patch Changes

- @object-ui/types@6.0.0
- @object-ui/core@6.0.0
- @object-ui/i18n@6.0.0
- @object-ui/react@6.0.0
- @object-ui/components@6.0.0
- @object-ui/fields@6.0.0

## 5.4.2

### Patch Changes

- @object-ui/types@5.4.2
- @object-ui/core@5.4.2
- @object-ui/i18n@5.4.2
- @object-ui/react@5.4.2
- @object-ui/components@5.4.2
- @object-ui/fields@5.4.2

## 5.4.1

### Patch Changes

- @object-ui/types@5.4.1
- @object-ui/core@5.4.1
- @object-ui/i18n@5.4.1
- @object-ui/react@5.4.1
- @object-ui/components@5.4.1
- @object-ui/fields@5.4.1

## 5.4.0

### Patch Changes

- Updated dependencies [3a8c754]
  - @object-ui/types@5.4.0
  - @object-ui/components@5.4.0
  - @object-ui/core@5.4.0
  - @object-ui/fields@5.4.0
  - @object-ui/react@5.4.0
  - @object-ui/i18n@5.4.0

## 5.3.2

### Patch Changes

- @object-ui/types@5.3.2
- @object-ui/core@5.3.2
- @object-ui/i18n@5.3.2
- @object-ui/react@5.3.2
- @object-ui/components@5.3.2
- @object-ui/fields@5.3.2

## 5.3.1

### Patch Changes

- @object-ui/types@5.3.1
- @object-ui/core@5.3.1
- @object-ui/i18n@5.3.1
- @object-ui/react@5.3.1
- @object-ui/components@5.3.1
- @object-ui/fields@5.3.1

## 5.3.0

### Patch Changes

- @object-ui/types@5.3.0
- @object-ui/core@5.3.0
- @object-ui/i18n@5.3.0
- @object-ui/react@5.3.0
- @object-ui/components@5.3.0
- @object-ui/fields@5.3.0

## 5.2.1

### Patch Changes

- @object-ui/types@5.2.1
- @object-ui/core@5.2.1
- @object-ui/i18n@5.2.1
- @object-ui/react@5.2.1
- @object-ui/components@5.2.1
- @object-ui/fields@5.2.1

## 5.2.0

### Patch Changes

- 87bc8ff: `DataEmptyState` (re-exported as `EmptyState`) is now the canonical
  platform primitive for "no records / no data" states. Two new props
  keep it flexible enough to absorb the hand-rolled variants that lived
  in `plugin-list`, `plugin-kanban`, and `plugin-dashboard`:

  - `showIcon?: boolean` — drops the icon container entirely. Used by the
    kanban board-level empty banner, which is a status banner rather than
    a true empty-state.
  - `iconWrapperClassName?: string` — overrides the default muted rounded
    square. Pass `""` to render the icon raw (used by `ListView`'s grid
    empty state, which uses a large standalone glyph).

  Adopters:

  - `plugin-list` (`ListView` grid empty-state) — preserves the existing
    large icon, title, message, add-record button and `data-testid`s,
    but delegates the structural markup to `DataEmptyState`.
  - `plugin-kanban` (board-level "all columns empty" banner) — keeps the
    dashed border + `role="status"` / `aria-live="polite"` semantics.
  - `plugin-dashboard` (`PivotTable` zero-rows branch) — keeps the
    custom 4-quad SVG icon and `pivot-empty-state` test id.

  No public-API change for consumers; the older inline markup is gone
  but the rendered output, translation keys, and test hooks are
  preserved.

- e919433: Stop silently assuming USD when a currency field has no `currency`
  configured. For non-USD orgs (e.g. a CNY-based CRM seeded without an
  explicit currency) the cells now render as plain locale-formatted
  numbers (`150,000.00`) instead of `$150,000.00` — which was the #1
  "why is my RMB showing as dollars?" bug.

  Behavior change is opt-in via omission: when `currency` /
  `defaultCurrency` is set on the field/column, formatting is unchanged.

  Fixed call sites:

  - `@object-ui/fields`: `formatCurrency`, `formatCompactCurrency`, and
    `CurrencyCellRenderer` no longer default-param `'USD'`.
  - `@object-ui/i18n`: `formatCurrency()` falls back to `formatNumber`
    semantics when `currency` is omitted.
  - `@object-ui/plugin-grid`: column-summary formatter (`Sum: 5,000,000`
    instead of `Sum: $5,000,000.00`).
  - `@object-ui/plugin-detail`: header-highlight currency formatter.
  - `@object-ui/plugin-dashboard`: `ObjectMetricWidget` inferred
    currency now resolves to `undefined` (not `'USD'`) for un-tagged
    fields, so `MetricWidget`'s `isCurrency` heuristic falls through
    to plain number formatting.

- Updated dependencies [de0c5e6]
- Updated dependencies [9997cae]
- Updated dependencies [321294c]
- Updated dependencies [b2d1704]
- Updated dependencies [0a644f0]
- Updated dependencies [a3cb88f]
- Updated dependencies [5425608]
- Updated dependencies [6c3f018]
- Updated dependencies [d912a60]
- Updated dependencies [87bc8ff]
- Updated dependencies [3ebba63]
- Updated dependencies [e919433]
- Updated dependencies [a8d12ec]
- Updated dependencies [70b5570]
- Updated dependencies [aa063db]
- Updated dependencies [d9c3bae]
- Updated dependencies [d1442e3]
- Updated dependencies [7c7400a]
  - @object-ui/types@5.2.0
  - @object-ui/core@5.2.0
  - @object-ui/i18n@5.2.0
  - @object-ui/react@5.2.0
  - @object-ui/fields@5.2.0
  - @object-ui/components@5.2.0

## 5.1.1

### Patch Changes

- Updated dependencies [8955b9c]
  - @object-ui/components@5.1.1
  - @object-ui/fields@5.1.1
  - @object-ui/types@5.1.1
  - @object-ui/core@5.1.1
  - @object-ui/i18n@5.1.1
  - @object-ui/react@5.1.1

## 5.1.0

### Patch Changes

- Updated dependencies [bd8447d]
- Updated dependencies [fbd5052]
- Updated dependencies [d51a577]
- Updated dependencies [1976691]
- Updated dependencies [d1ec6a2]
- Updated dependencies [cf30cc2]
- Updated dependencies [5b80cfd]
- Updated dependencies [49b1760]
- Updated dependencies [c0b236f]
- Updated dependencies [d548d6b]
  - @object-ui/components@5.1.0
  - @object-ui/react@5.1.0
  - @object-ui/i18n@5.1.0
  - @object-ui/types@5.1.0
  - @object-ui/core@5.1.0
  - @object-ui/fields@5.1.0

## 5.0.2

### Patch Changes

- Updated dependencies [cab6a93]
  - @object-ui/i18n@5.0.2
  - @object-ui/components@5.0.2
  - @object-ui/fields@5.0.2
  - @object-ui/react@5.0.2
  - @object-ui/types@5.0.2
  - @object-ui/core@5.0.2

## 5.0.1

### Patch Changes

- @object-ui/types@5.0.1
- @object-ui/core@5.0.1
- @object-ui/i18n@5.0.1
- @object-ui/react@5.0.1
- @object-ui/components@5.0.1
- @object-ui/fields@5.0.1

## 5.0.0

### Patch Changes

- Updated dependencies [8930b15]
- Updated dependencies [95b6b21]
- Updated dependencies [ddb08a7]
- Updated dependencies [765d50f]
- Updated dependencies [927187a]
- Updated dependencies [bae8ba8]
- Updated dependencies [8435860]
- Updated dependencies [bb2ea48]
- Updated dependencies [b14fe09]
- Updated dependencies [a7bef6e]
- Updated dependencies [74962b0]
- Updated dependencies [3154334]
- Updated dependencies [fa4c2cb]
- Updated dependencies [7213027]
  - @object-ui/components@5.0.0
  - @object-ui/i18n@5.0.0
  - @object-ui/react@5.0.0
  - @object-ui/types@5.0.0
  - @object-ui/fields@5.0.0
  - @object-ui/core@5.0.0

## 4.8.0

### Patch Changes

- @object-ui/types@4.8.0
- @object-ui/core@4.8.0
- @object-ui/i18n@4.8.0
- @object-ui/react@4.8.0
- @object-ui/components@4.8.0
- @object-ui/fields@4.8.0

## 4.7.0

### Patch Changes

- @object-ui/types@4.7.0
- @object-ui/core@4.7.0
- @object-ui/i18n@4.7.0
- @object-ui/react@4.7.0
- @object-ui/components@4.7.0
- @object-ui/fields@4.7.0

## 4.6.0

### Patch Changes

- Updated dependencies [3ee436d]
  - @object-ui/components@4.6.0
  - @object-ui/fields@4.6.0
  - @object-ui/types@4.6.0
  - @object-ui/core@4.6.0
  - @object-ui/i18n@4.6.0
  - @object-ui/react@4.6.0

## 4.5.0

### Patch Changes

- e9efa55: Clean up TypeScript errors in `plugin-dashboard`:
  - `DashboardGridLayout.tsx`: replace bare `process.env.NODE_ENV` with `globalThis` cast (package doesn't include `@types/node`, and the dev-mode warning shouldn't pull it in)
  - `DashboardRenderer.tsx`: annotate widget callback params explicitly so `noImplicitAny` is happy; guard `widgetType` before indexing
  - `ObjectDataTable.tsx`: cast normalised column return value to the narrow `NormalizedColumn` shape
  - `ObjectMetricWidget.tsx`: fix stale `target === 'modal'` check — the type allows `'dialog'`, never `'modal'`
- Updated dependencies [ab5e281]
- Updated dependencies [d714e85]
- Updated dependencies [6b6afd1]
- Updated dependencies [22fa558]
- Updated dependencies [aa7855f]
- Updated dependencies [170d89f]
  - @object-ui/types@4.5.0
  - @object-ui/fields@4.5.0
  - @object-ui/components@4.5.0
  - @object-ui/i18n@4.5.0
  - @object-ui/core@4.5.0
  - @object-ui/react@4.5.0

## 4.4.0

### Patch Changes

- Updated dependencies [63eb66d]
- Updated dependencies [2bd45af]
  - @object-ui/fields@4.4.0
  - @object-ui/components@4.4.0
  - @object-ui/types@4.4.0
  - @object-ui/core@4.4.0
  - @object-ui/i18n@4.4.0
  - @object-ui/react@4.4.0

## 4.3.1

### Patch Changes

- Updated dependencies [5f4ac6e]
- Updated dependencies [6b683c8]
  - @object-ui/i18n@4.3.1
  - @object-ui/components@4.3.1
  - @object-ui/fields@4.3.1
  - @object-ui/react@4.3.1
  - @object-ui/types@4.3.1
  - @object-ui/core@4.3.1

## 4.3.0

### Patch Changes

- Updated dependencies [f196cf4]
- Updated dependencies [ee1cc96]
- Updated dependencies [0b032be]
- Updated dependencies [115d36a]
- Updated dependencies [4e7bc1b]
- Updated dependencies [8442c05]
  - @object-ui/i18n@4.3.0
  - @object-ui/components@4.3.0
  - @object-ui/fields@4.3.0
  - @object-ui/react@4.3.0
  - @object-ui/types@4.3.0
  - @object-ui/core@4.3.0

## 4.2.1

### Patch Changes

- @object-ui/types@4.2.1
- @object-ui/core@4.2.1
- @object-ui/i18n@4.2.1
- @object-ui/react@4.2.1
- @object-ui/components@4.2.1
- @object-ui/fields@4.2.1

## 4.2.0

### Patch Changes

- Updated dependencies [eb738bd]
- Updated dependencies [650392e]
- Updated dependencies [84b4bf1]
  - @object-ui/i18n@4.2.0
  - @object-ui/components@4.2.0
  - @object-ui/fields@4.2.0
  - @object-ui/react@4.2.0
  - @object-ui/types@4.2.0
  - @object-ui/core@4.2.0

## 4.1.0

### Minor Changes

- c26e0d5: Gauge widgets bound to an object (`type: 'gauge' | 'solid-gauge'` + `object`) now honor display options that were previously dropped on the floor when the renderer fell back to `object-metric`:
  - `format` (e.g. `'0%'`), `currency`, `prefix`, `suffix` are now forwarded to the underlying metric widget.
  - New `invert` option on `ObjectMetricWidget`: when the aggregated value is a rate in `[0, 1]`, displays `1 - value`. Useful for "compliance" / "uptime" gauges that aggregate the opposite signal (e.g. `avg(is_sla_violated)` → display the SLA compliance rate).

### Patch Changes

- @object-ui/types@4.1.0
- @object-ui/core@4.1.0
- @object-ui/i18n@4.1.0
- @object-ui/react@4.1.0
- @object-ui/components@4.1.0
- @object-ui/fields@4.1.0

## 4.0.12

### Patch Changes

- @object-ui/types@4.0.12
- @object-ui/core@4.0.12
- @object-ui/i18n@4.0.12
- @object-ui/react@4.0.12
- @object-ui/components@4.0.12
- @object-ui/fields@4.0.12

## 4.0.11

### Patch Changes

- Updated dependencies [1909bc3]
  - @object-ui/i18n@4.0.11
  - @object-ui/components@4.0.11
  - @object-ui/fields@4.0.11
  - @object-ui/react@4.0.11
  - @object-ui/types@4.0.11
  - @object-ui/core@4.0.11

## 4.0.10

### Patch Changes

- @object-ui/types@4.0.10
- @object-ui/core@4.0.10
- @object-ui/i18n@4.0.10
- @object-ui/react@4.0.10
- @object-ui/components@4.0.10
- @object-ui/fields@4.0.10

## 4.0.9

### Patch Changes

- @object-ui/types@4.0.9
- @object-ui/core@4.0.9
- @object-ui/i18n@4.0.9
- @object-ui/react@4.0.9
- @object-ui/components@4.0.9
- @object-ui/fields@4.0.9

## 4.0.8

### Patch Changes

- Updated dependencies [3d58eaa]
  - @object-ui/i18n@4.0.8
  - @object-ui/components@4.0.8
  - @object-ui/fields@4.0.8
  - @object-ui/react@4.0.8
  - @object-ui/types@4.0.8
  - @object-ui/core@4.0.8

## 4.0.7

### Patch Changes

- Updated dependencies [7c9b85c]
- Updated dependencies [fd15918]
  - @object-ui/core@4.0.7
  - @object-ui/react@4.0.7
  - @object-ui/components@4.0.7
  - @object-ui/i18n@4.0.7
  - @object-ui/types@4.0.7

## 4.0.6

### Patch Changes

- Updated dependencies [925051d]
- Updated dependencies [1b6dc64]
  - @object-ui/components@4.0.6
  - @object-ui/types@4.0.6
  - @object-ui/core@4.0.6
  - @object-ui/i18n@4.0.6
  - @object-ui/react@4.0.6

## 4.0.5

### Patch Changes

- 1dc6061: fix(build): inline dynamic imports in library outputs

  Library `vite build --lib` outputs were emitting separate code-split chunks
  (`rolldown-runtime-*.js`, `LookupField-*.js`, etc.) when source files used
  `React.lazy()` / dynamic `import()`. When consumer apps re-bundled these
  multi-file dists, the library's per-chunk rolldown-runtime collided with the
  consumer's own runtime, causing "TypeError: i is not a function" at runtime
  when lazy components tried to register themselves (e.g. TextField in
  `@object-ui/fields` after 4.0.4).

  Adding `output.inlineDynamicImports: true` to all `@object-ui/*` library vite
  configs forces a single `dist/index.js` per package, which lets consumer
  bundlers handle the library as an opaque ESM module without identifier
  mismatches across chunks.

  Affected packages: components, fields, layout, plugin-aggrid, plugin-ai,
  plugin-calendar, plugin-charts, plugin-chatbot, plugin-dashboard,
  plugin-designer, plugin-detail, plugin-editor, plugin-form, plugin-gantt,
  plugin-grid, plugin-kanban, plugin-list, plugin-map, plugin-markdown,
  plugin-report, plugin-timeline, plugin-view, plugin-workflow.

- Updated dependencies [1dc6061]
  - @object-ui/components@4.0.5
  - @object-ui/types@4.0.5
  - @object-ui/core@4.0.5
  - @object-ui/i18n@4.0.5
  - @object-ui/react@4.0.5

## 4.0.4

### Patch Changes

- d2b6ece: fix: externalize all bare imports in library builds

  Library builds (vite lib mode) now externalize every non-relative import instead of bundling third-party CJS dependencies into the published dist. This avoids inlined `require("react")` / `require("react-dom")` calls that cause `Calling \`require\` for "react" in an environment that doesn't expose the \`require\` function` runtime errors when consumer apps re-bundle the published dist.

  Specifically fixes:

  - `@object-ui/plugin-dashboard` no longer inlines `react-grid-layout` (and its transitive `react-draggable` / `react-resizable` CJS bundles). `react-grid-layout` is now declared as a peer dependency so consumers install a single ESM-friendly copy.
  - `@object-ui/components`, `@object-ui/plugin-calendar`, `@object-ui/plugin-charts`, `@object-ui/plugin-designer` no longer inline `react-i18next` / `i18next` / `use-sync-external-store` CJS shims.
  - All plugin packages now use a unified `external: (id) => !/^[./]/.test(id) && !id.startsWith(__dirname)` rule, ensuring future additions of CJS deps are automatically externalized.

- Updated dependencies [d2b6ece]
  - @object-ui/components@4.0.4
  - @object-ui/types@4.0.4
  - @object-ui/core@4.0.4
  - @object-ui/i18n@4.0.4
  - @object-ui/react@4.0.4

## 4.0.3

### Patch Changes

- 4be43e2: **Page-mode record forms (`editMode: 'page'`).** New per-object metadata flag that opts a record's create/edit form into a dedicated full-screen route (`/apps/:appName/:objectName/new`, `/apps/:appName/:objectName/record/:recordId/edit`). Two new declarative actions `navigate_create` and `navigate_edit` open these routes from JSON action buttons. Default modal behavior is preserved for objects that do not set `editMode`.

  **`@object-ui/plugin-list` & `@object-ui/plugin-detail`: `ComponentRegistry` singleton fix.** Both plugins' Vite configs now mark all `@object-ui/*` packages as external so each plugin no longer bundles its own private copy of `@object-ui/core`. Cross-plugin component lookups now resolve correctly from the same singleton registry. `plugin-list` dist shrank from multi-MB to 67 kB (gzip 16 kB); `plugin-detail` to 124 kB (gzip 28 kB).

  **`@object-ui/app-shell` `CreateViewDialog` churn fix.** `existingSet` is now memoised on the joined string key of `existingLabels` rather than the raw array reference, preventing the name-suggest `useEffect` from re-firing on every parent render.

  **CI fixes.** `ReportViewer` conditional-formatting test now accepts both `rgb(...)` and hex color representations. `ObjectView` i18n mocks rewritten to mirror the real hook shapes (`useObjectTranslation`, `useObjectLabel`).

- Updated dependencies [4be43e2]
  - @object-ui/types@4.0.3
  - @object-ui/core@4.0.3
  - @object-ui/i18n@4.0.3
  - @object-ui/react@4.0.3
  - @object-ui/components@4.0.3

## 4.0.1

### Patch Changes

- @object-ui/types@4.0.1
- @object-ui/core@4.0.1
- @object-ui/i18n@4.0.1
- @object-ui/react@4.0.1
- @object-ui/components@4.0.1

## 4.0.0

### Patch Changes

- Updated dependencies
  - @object-ui/types@4.0.0
  - @object-ui/components@4.0.0
  - @object-ui/core@4.0.0
  - @object-ui/react@4.0.0
  - @object-ui/i18n@4.0.0

## 3.4.0

### Patch Changes

- Updated dependencies [a2d7023]
- Updated dependencies [f1ca238]
- Updated dependencies [de881ef]
  - @object-ui/components@3.4.0
  - @object-ui/types@3.4.0
  - @object-ui/core@3.4.0
  - @object-ui/react@3.4.0
  - @object-ui/i18n@3.4.0

## 3.3.2

### Patch Changes

- @object-ui/types@3.3.2
- @object-ui/core@3.3.2
- @object-ui/react@3.3.2
- @object-ui/components@3.3.2

## 3.3.1

### Patch Changes

- Updated dependencies [b429568]
  - @object-ui/components@3.3.1
  - @object-ui/types@3.3.1
  - @object-ui/core@3.3.1
  - @object-ui/react@3.3.1

## 3.3.0

### Patch Changes

- @object-ui/types@3.3.0
- @object-ui/core@3.3.0
- @object-ui/react@3.3.0
- @object-ui/components@3.3.0

## 3.2.0

### Patch Changes

- @object-ui/types@3.2.0
- @object-ui/core@3.2.0
- @object-ui/react@3.2.0
- @object-ui/components@3.2.0

## 3.1.5

### Patch Changes

- @object-ui/react@3.1.5
- @object-ui/components@3.1.5
- @object-ui/types@3.1.5
- @object-ui/core@3.1.5

## 3.1.4

### Patch Changes

- @object-ui/types@3.1.4
- @object-ui/core@3.1.4
- @object-ui/react@3.1.4
- @object-ui/components@3.1.4

## 3.1.3

### Patch Changes

- @object-ui/types@3.1.3
- @object-ui/core@3.1.3
- @object-ui/react@3.1.3
- @object-ui/components@3.1.3

## 3.1.2

### Patch Changes

- @object-ui/types@3.1.2
- @object-ui/core@3.1.2
- @object-ui/react@3.1.2
- @object-ui/components@3.1.2

## 3.1.1

### Patch Changes

- Updated dependencies
  - @object-ui/types@3.1.1
  - @object-ui/components@3.1.1
  - @object-ui/core@3.1.1
  - @object-ui/react@3.1.1

## 3.0.3

### Patch Changes

- @object-ui/types@3.0.3
- @object-ui/core@3.0.3
- @object-ui/react@3.0.3
- @object-ui/components@3.0.3

## 3.0.2

### Patch Changes

- @object-ui/types@3.0.2
- @object-ui/core@3.0.2
- @object-ui/react@3.0.2
- @object-ui/components@3.0.2

## 3.0.1

### Patch Changes

- Updated dependencies [adf2cc0]
  - @object-ui/react@3.0.1
  - @object-ui/components@3.0.1
  - @object-ui/types@3.0.1
  - @object-ui/core@3.0.1

## 3.0.0

### Minor Changes

- 87979c3: Upgrade to @objectstack v3.0.0 and console bundle optimization
  - Upgraded all @objectstack/\* packages from ^2.0.7 to ^3.0.0
  - Breaking change migrations: Hub → Cloud namespace, definePlugin removed, PaginatedResult.value → .records, PaginatedResult.count → .total, client.meta.getObject() → client.meta.getItem()
  - Console bundle optimization: split monolithic 3.7 MB chunk into 17 granular cacheable chunks (95% main entry reduction)
  - Added gzip + brotli pre-compression via vite-plugin-compression2
  - Lazy MSW loading for build:server (~150 KB gzip saved)
  - Added bundle analysis with rollup-plugin-visualizer

### Patch Changes

- Updated dependencies [87979c3]
  - @object-ui/types@3.0.0
  - @object-ui/core@3.0.0
  - @object-ui/react@3.0.0
  - @object-ui/components@3.0.0

## 2.0.0

### Major Changes

- b859617: Release v1.0.0 — unify all package versions to 1.0.0

### Patch Changes

- Updated dependencies [b859617]
  - @object-ui/types@2.0.0
  - @object-ui/core@2.0.0
  - @object-ui/react@2.0.0
  - @object-ui/components@2.0.0

## 0.1.1

### Patch Changes

- Maintenance release - Documentation and build improvements
- Updated dependencies
  - @object-ui/types@0.3.1
  - @object-ui/core@0.3.1
  - @object-ui/react@0.3.1
  - @object-ui/components@0.3.1
