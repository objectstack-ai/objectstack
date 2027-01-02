# @object-ui/plugin-kanban

## 19.2.0

### Patch Changes

- 665a296: fix(ui): a country code reads as the country's name in lists, groups and filters
  
  Clause-②: no
  Metadata-protocol: none
  
  - A text field with `valueDomain: 'iso_3166_alpha2'` shows the country's name in the reader's language in list cells, cards, related lists, dashboard tables and the record page, under the name the form shows. Before, only the form did; everywhere else read `FR`. A value that is no country code is shown as stored.
  - The record page follows the form for every text field with a `valueDomain`. A country code is edited in place with the country picker, and a currency code (`iso_4217_currency`) reads "EUR — Euro" and is edited with the currency picker. Before, both were plain text boxes that took any text and let the server refuse it, and the currency read "EUR".
  - Grouping by such a field heads each group, and each kanban swimlane, with the country's name. Grid groups are ordered by that name.
  - A filter on such a field offers the country list, searched by name, English name or code, and still stores the code. It takes the operators of a select; a saved filter that searches part of the text keeps working.
- 0ba0e49: fix(ui): kanban, gantt, timeline and map views whose title field points at another record name their items by that record
  
  Clause-②: yes
  Metadata-protocol: none
  
  - A kanban board whose `cardTitle` or `titleField` is a lookup or a person field opens. Before, the whole board was an error ("Objects are not valid as a React child") for everybody who may read the related record.
  - Cards, gantt bars, timeline entries and map markers are named by the related record's own name field. Before, a gantt bar read `[object Object]`, a timeline entry had no title, and a map marker had its own record's name.
  - Where the reader may not read the related record, or it is deleted, the item has its own record's name. Before, it showed the stored id. The heading of a card or bar opened in a side panel follows the same rule.
  - A card title field that holds a list, such as a multi-select, leaves the card its own record's name. Before, the values were drawn run together.
  - A text typed over such a title in the gantt's row editor is refused with the read-only message: it is no value for the reference that is stored.
  - `@object-ui/core` exports `recordTitleResolver` and `titleReferenceObject` (and the type `RecordTitleResolverOptions`): the naming rule the calendar follows, now one helper for all five views. The calendar names its events as before.
- 3808ddb: fix(ui): kanban, gantt, timeline, map and calendar views titled by a select show the option's label
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - A card, bar, entry, marker or event whose title field is a select or a radio field shows the option's label, in the reader's language. Before, it showed the stored value, such as `in_progress`. The heading of a record opened from one in a side panel follows the same rule, and so does an object whose name field is a select.
  - A stored value that is none of the field's options is shown as it is stored.
  - A timeline entry whose select is empty has its own record's name, as in the other views. Before, it had no title.
  - A text typed over such a title in the gantt's row editor is refused with the read-only message: it is no value for the field.
  - `recordTitleResolver` in `@object-ui/core` takes an optional `fieldOptionLabel`, which translates an option's label. Without it the declared label is used.
- 45bc6f2: fix(ui,types): a field's `nullLabel` is drawn on cards, approval requests, line tables and shared records
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - A number, currency, percent, formula or summary field that declares a `nullLabel` ("Unlimited" on a credit limit nobody set) now shows that word on kanban and gallery cards, in the submitted, changed and current values of an approval request, in the cells of a line table that are not typed in, and on the page a share link opens. They showed a dash, a blank box, or left the field out.
  - `GET /share-links/:token/resolve` serves the word as `fields.NAME.nullLabel`, in the request's language, only for a field the shared record already shows. `ShareLinkFieldDisplay` of `@objectstack/types` has the new optional member.
  - Only a stored `null` shows the word. A value the answer does not carry and a line that is not saved yet stay as they were, and filters, sums and exports still read `null`.
- Updated dependencies [e1d36f7]
- Updated dependencies [0c0078b]
- Updated dependencies [fdda891]
- Updated dependencies [27b8969]
- Updated dependencies [fd5087b]
- Updated dependencies [7e7c522]
- Updated dependencies [75e7010]
- Updated dependencies [8c1dfcb]
- Updated dependencies [8296b7c]
- Updated dependencies [bb96735]
- Updated dependencies [bc9425a]
- Updated dependencies [e17e924]
- Updated dependencies [19b3a05]
- Updated dependencies [4955acc]
- Updated dependencies [eb32ecb]
- Updated dependencies [556bb39]
- Updated dependencies [96c6120]
- Updated dependencies [aa7ddab]
- Updated dependencies [9c6edae]
- Updated dependencies [ff843bd]
- Updated dependencies [68c857a]
- Updated dependencies [ef38c19]
- Updated dependencies [5276acf]
- Updated dependencies [6faed66]
- Updated dependencies [8b8f26c]
- Updated dependencies [dac45cc]
- Updated dependencies [664512c]
- Updated dependencies [b0c4ac0]
- Updated dependencies [6df145f]
- Updated dependencies [276c32d]
- Updated dependencies [9dfba4d]
- Updated dependencies [6f306be]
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
- Updated dependencies [1998006]
- Updated dependencies [4193be5]
- Updated dependencies [27aab87]
- Updated dependencies [39a473a]
- Updated dependencies [cfbcd7e]
- Updated dependencies [b124dce]
- Updated dependencies [4e954e0]
- Updated dependencies [6a8f881]
- Updated dependencies [d531fa0]
- Updated dependencies [6ce4b47]
- Updated dependencies [e6fa97d]
- Updated dependencies [a7f1dd2]
- Updated dependencies [79d54d5]
- Updated dependencies [e695ce2]
- Updated dependencies [306d68e]
- Updated dependencies [8033542]
- Updated dependencies [9e695fb]
- Updated dependencies [98454d1]
- Updated dependencies [65d1718]
- Updated dependencies [ae00e2e]
- Updated dependencies [b66f79f]
- Updated dependencies [2f5ccda]
- Updated dependencies [6403dff]
- Updated dependencies [fc92fa5]
- Updated dependencies [2b2fdbd]
- Updated dependencies [2e31d94]
- Updated dependencies [0790d3a]
- Updated dependencies [723acd5]
- Updated dependencies [9f11e99]
- Updated dependencies [0fca788]
- Updated dependencies [4186391]
- Updated dependencies [6297f4d]
- Updated dependencies [c559465]
- Updated dependencies [fd8c895]
- Updated dependencies [68ee6e5]
- Updated dependencies [6e2a33c]
- Updated dependencies [d55cdd7]
- Updated dependencies [62958b6]
- Updated dependencies [8890a8a]
- Updated dependencies [665a296]
- Updated dependencies [0151091]
- Updated dependencies [43bc4f3]
- Updated dependencies [33b2c23]
- Updated dependencies [1d92ce2]
- Updated dependencies [3d54f13]
- Updated dependencies [a89456d]
- Updated dependencies [6630475]
- Updated dependencies [5b4ba4c]
- Updated dependencies [fcb5470]
- Updated dependencies [01d0e5f]
- Updated dependencies [0ba0e49]
- Updated dependencies [b105abe]
- Updated dependencies [08e5053]
- Updated dependencies [4c276df]
- Updated dependencies [1f0727c]
- Updated dependencies [3fdfe7b]
- Updated dependencies [60458d9]
- Updated dependencies [c69b5c7]
- Updated dependencies [b7ad9a0]
- Updated dependencies [9b5c434]
- Updated dependencies [5121f62]
- Updated dependencies [540ddcb]
- Updated dependencies [64a5643]
- Updated dependencies [3808ddb]
- Updated dependencies [f953682]
- Updated dependencies [c446666]
- Updated dependencies [81a66a5]
- Updated dependencies [750145f]
- Updated dependencies [8c2c781]
- Updated dependencies [dd23f16]
- Updated dependencies [8fd0f42]
- Updated dependencies [a6d7a1c]
- Updated dependencies [45bc6f2]
- Updated dependencies [78ab109]
- Updated dependencies [3b1dfa9]
  - @object-ui/i18n@19.2.0
  - @object-ui/types@19.2.0
  - @object-ui/react@19.2.0
  - @object-ui/components@19.2.0
  - @object-ui/core@19.2.0
  - @object-ui/fields@19.2.0
  - @object-ui/plugin-detail@19.2.0
  - @object-ui/permissions@19.2.0

## 19.1.0

### Patch Changes

- 02487c5: fix(ui): views whose filter, sort or date binding names a field a disabled package withholds load their records
  
  Clause-②: yes
  Metadata-protocol: none
  
  When a package that adds a field to an object is disabled, the served object leaves the field out and lists it under `_withheldFields`, and the data API refuses any read that names it (`400 INVALID_FIELD`). A view saved while the package was on can still name that field. Before, such a view failed: a calendar whose filter, sort or start date named the field showed an error instead of events, and a standalone kanban, gallery, gantt, timeline, map or grid whose authored filter or sort named it showed no records; a grid's export failed the same way.
  
  Each of these views now reads its records without the comparisons and sort entries that name a withheld field, and keeps the rest of its filter and sort. A calendar whose start or end date field is withheld reads without a date window on that field, and a calendar that opens on its first or next record (`initialDate: first_record` / `next_record`) opens on today when its start date field is withheld. A list view whose kanban lane, calendar, gallery, timeline, gantt or map binding names a withheld field says so in its notice line, as it already did for the filter and sort. A gantt search leaves the withheld field out of its search fields; when every search field it names is withheld, it sends the term without search fields, so the server searches its default fields. A kanban asked to page its lanes whose lane field is withheld reads its records in one query instead of one query per lane. The view's saved definition is not changed: enabling the package again brings the field back into every read.
  
  `@object-ui/core` exports the helpers the views share: `withoutWithheldFilterFields`, `withoutWithheldSort`, `omitFilterFieldsNamed` and `viewBindingFieldRefs`. No prop or metadata changed. Nothing to migrate.
- c678858: fix(ui): a standalone view says when it leaves out a filter or sort on a field a disabled package withholds
  
  Clause-②: yes
  Metadata-protocol: none
  
  While a package that adds a field to an object is disabled, a view reads its records without the filter comparisons and sort entries that name that field, because the data API refuses the name. A list view already says so in a notice line above its records. A kanban, calendar, gallery, gantt, timeline, map or grid placed on its own (a page or dashboard element) left them out silently, so it showed more records than its filter selects, or in a different order, and nothing on screen said why.
  
  Each of these views now draws the list view's notice line, in the same words, naming the fields its own read left out; a kanban also names a lane field it cannot page on. The line is not drawn when the package is enabled, and not drawn by a view whose records come from a list view, which draws its own. What the view reads is unchanged.
  
  `@object-ui/core` exports `withheldNamesLeftOut` (the withheld names a read leaves out of a filter, sort and other references) and `NO_WITHHELD_NAMES_LEFT_OUT`; `@object-ui/components` exports `WithheldFieldsNotice`. No prop or metadata changed. Nothing to migrate.
- d606018: fix(ui): a kanban keeps its lane totals, and standalone views name every field they leave out, while a package whose field they use is disabled
  
  Clause-②: no
  Metadata-protocol: none
  
  While a package that adds a field to an object is disabled, the data API refuses any read that names the field. A kanban placed on its own (a page or dashboard element) asked its lane totals and swimlane counts with its full filter, so when the filter named such a field those reads were refused and the lanes showed no totals. They now leave that comparison out, as the board's own record read already does, and a board whose lane field is withheld asks for no lane totals.
  
  The notice line a standalone kanban, calendar, gallery, gantt, timeline or map draws now also names a withheld field the view itself is bound to (a calendar's or timeline's start date, a map coordinate, a gallery cover, a kanban's card fields and similar), and a gantt or grid names a withheld field in its `searchableFields`, as the list view's notice already does. The view's saved definition is not changed: enabling the package again brings everything back.
  
  No prop or metadata changed. Nothing to migrate.
- aef95d2: fix(ui): kanban swimlanes and gallery sections draw a grouping level's own heading and empty-group word
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A `grouping.fields[]` entry's `label` and `nullLabel` were drawn by the grid only. A kanban now draws `label` beside each swimlane's title and `nullLabel` as the title of the swimlane of cards with no value, and a gallery draws both in its section headers, each level its own. Both take a string or an inline locale map. For example `{ field: 'client_id', label: 'OAuth client', nullLabel: 'No client' }`. A view that sets neither key looks as it did: the value alone, "Uncategorized" on a kanban and "(empty)" in a gallery. The groups, their order and their counts do not change.
  
  `@object-ui/core` exports the resolver the three surfaces share: `groupingLevelLabel`, `groupingLevelEmptyLabel`, `groupingLevelOf` and the type `GroupingLevelText`.
- 17cede1: fix(ui): in Arabic, the icons, notes and texts of the lookup list, the phone's list panels, the swimlane heads, the access pages and the package page stand on the right side of their text
  
  Clause-②: no
  Metadata-protocol: none
  
  In the Arabic console:
  
  - A lookup field's list has its magnifier at the start of the search box, clear of the typed text.
  - On a phone, the rows of the filter panel start on the right.
  - On a board with swimlanes, the count and the total of a column keep their gap to its name, and the arrow of a closed lane points where the reading goes.
  - On the access overview and the permission set pages, table heads stand over their column, and a note such as "adjusted" keeps its gap to the text before it.
  - The icons of the package page's menus and buttons keep the same gap to the label as in English.
  
  A left-to-right console looks the same as before.
- 75748cd: fix(ui): in Arabic, the icons of the list, board, view and comment menus stand on the right side of their text
  
  Clause-②: no
  Metadata-protocol: none
  
  In the Arabic console:
  
  - The icons in the menus of a list row, a list cell, a board lane, a view tab and a comment stand at the row's edge with the same gap to the label as in English.
  - The tick of the default view stands at the far end of its row, and the magnifier of the view manager at the start of its search box.
  - The toolbar of a comment opens at the far end of the comment, clear of the author's name.
  - A view tab keeps its padding and the gap to its menu button on the right sides.
  
  A left-to-right console looks the same as before.
- 30c2eb5: fix(ui): a unit reads by its name on board cards, compact lists, hover cards, trees and header chips
  
  Clause-②: no
  Metadata-protocol: none
  
  - **The unit's name in five more places.** A board card, the compact list, a record's hover card, the tree and the chips beside a record's title printed the unit's code (`KGM`, `BOX_12`). They now print its name (`kilogram`, `Box of 12`), as a list and the record page do, also for a field that a quantity of the same object points at with `unitField`.
  - **A quantity there shows its unit.** A quantity with `unitMode: 'record'` drew a bare `8.40` in these places. It now draws `8.40 kilogram`.
  - **Whose unit.** The unit comes from the record's own organization. Another organization's unit with the same code is never shown in its place: the code stays.
  - **What stays the same.** A retired unit and a code nobody knows still show the code. Sorting, filtering and copying still use the stored code. A board column's total is unchanged.
- 7c35bb7: In a right-to-left language such as Arabic, the left and right keys and the edges you drag work the way the page reads: the tiles of "All apps", a dashboard's cards, the rows of a Gantt chart, a form's fields in Studio, a carousel, the width of the chat panel, of Studio's right-hand panel and of a table's columns, and a swipe over the calendar. The switches of Studio's flows keep their thumb inside the track, the fade of a tab row is on the side with more tabs, and code, commands and error details keep their left-to-right order. A date range in a list's filter line is now written with a dash instead of an arrow, in every language. In Studio, the Align list of a text block has a first entry, Default, that takes a chosen side away. Everything else in left-to-right languages looks and works as before.
  
  Clause-②: no
  Metadata-protocol: none
- 412c4ec: fix(ui): a board's lane totals a quantity only inside one unit, and names the unit
  
  Clause-②: no
  Metadata-protocol: none
  
  - **A lane of one unit names it.** The total of a lane (`kanban.summarizeField`) over a quantity with `unitMode: 'record'` was a bare number (`32.50`). It now shows the unit's name (`32.50 kilogram`), also when no card shows the quantity.
  - **A lane of more than one unit shows no total.** The lane added 20 jin, 12.5 jin and 6.8 kilogram to `39.30`. It now leaves the total out, as a list's footer does. The same holds for a lane where a quantity names no unit.
  - **The statistic at a lane's foot.** `kanban.summary` with `sum`, `avg`, `min` or `max` over such a quantity drew nothing, because the server refuses a figure over mixed units. It now draws the figure of each lane of one unit.
  - **Counts on a board over a lookup field.** On such a board that totals a quantity of this kind, the same refusal also took the lanes' record counts. They are back.
  - **Amounts in each record's own currency.** An amount with `currencyMode: 'record'` follows the same rule: `$30.00` on a lane of one currency, no total on a lane of several.
  - **What stays the same.** A quantity with a fixed unit, a plain number and an amount in one currency total as before.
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
- d8c67a5: fix(ui): a copy of a shared view staged on an unsaved field keeps its layout
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - "Save as my view", while a shared view is changed in Design mode so that it stands on a field not saved yet, stores the layout the view has instead of a board without a lane, which was refused, or with lanes of the other field. A board picked and copied at once, on such a field or on none, is stored with the lane field a board of the object draws by itself; it was refused too.
  - A view of one's own made from a view that holds a board's settings without card fields, and of another type, leaves them out instead of being refused.
  - Only the entries that name such a field are left out of the copy. A sort or a filter beside them stays, also when its value or direction is spelled like the field.
  - The board lane of an option removed from its field takes no card and offers no "New", and a copied line starts without such an option: the server refused all three. Nor does the lane offer "Hide column", which did nothing.
  - "Visible columns" of a board counts and lists a removed option's lane when the view lists it itself.
  - "Move left" and "Move right" are not offered where a column would cross the pinned ones, where they changed nothing, nor in the Studio Records tab of a read-only package, where they ordered the columns in that browser alone.
  - In Chinese, the bar lists the fields created or changed without a pair of quotes around the whole list.
  - After a change of names in one language alone, the bar says that readers in that language see it, no longer that everyone does.
- b3d02b5: feat(ui): an administrator edits a column's field from its header menu
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - The menu of a column's header moves the column: "Move left", "Move right". For an administrator who may author metadata it ends with "Edit field": name, description, options and default, kept in Design mode until "Save" and written for everyone. An installed app's field changes its texts alone, in its customization. A name typed over a translation is that language's.
  - An option removed stays on the field under a `visibleWhen` that is never met, `false` or `false && (…)` around its own: records that hold it keep its value, name and color, it is offered to nobody and is no default. Added back, it has its own condition again. A line-item table names it on the line that holds it alone, and a board whose lanes are the field's options draws its lane while a card is in it.
  - A record form and an inline editor no longer clear a value whose option was removed from the field. One the option's own condition hides is cleared as before.
  - A column header shows the field's description on hover.
  - `ListView` takes an optional `fieldEditing`; `GridFieldAuthoring` takes `columnMenuEntry` and `columnLabels`; `GridHeaderMenuProvider` takes `describeColumn`.
  - `@object-ui/core` exports `isOptionWithdrawn`, `withdrawnOptionCondition`, `offeredOptionCondition` and `removedChoices`; `isValueStillOffered` takes the authored options as an optional third argument.
- df884c1: fix(ui): a save or delete the server crashes on says what to do, in the reader's language
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - When the server crashed on a save or a delete of a record, the Console showed its fixed phrase `Internal server error`, in English in every language. The record form, the inline edit and the edit state of a record page, line items, related lists, a move on a kanban board or a calendar, the record path and the delete toast now show the sentence a crashed action shows: the action did not finish, try again, and contact the administrator if it keeps happening. A sentence the server did write, and one marked for the user, are shown as before. When the server cannot tell whether the write was stored, the sentence says to check the list before trying again.
  - `@object-ui/core` and `@object-ui/react` export the reader behind it, `serverFaultMessage(err, t)`. It answers one of those sentences for such a crash, and `null` for any other failure.
- a4a4e24: Clause-②: yes (widening)
  Metadata-protocol: none
  
  Dragging a card on a board, an event on a calendar or a bar on a gantt no longer writes over a change somebody else made to the same field since the view was read. Such a drag writes nothing: the view shows their value and says that the record was modified by someone else. The same holds for a move that waits for its required fields in a dialog, for a gantt reschedule or auto-schedule that waits to be confirmed, and for a title, a date or a progress edited in the gantt. A change of any other field does not refuse the drag. Several quick moves of one record are written one after the other, so the last one stays. The gantt's row editor writes only the fields that were edited, and an edit that was not written leaves no Undo. A list that has a board or a calendar now reads `updated_at` with its rows. A record without `updated_at` is still written without this check.
  
  `@object-ui/plugin-detail` exports `updateAsSeen` and `currentValuesOf`, the write the three views share.
  
  In `@object-ui/plugin-gantt`, `GanttView`'s `onTaskUpdate` may now answer `false`, or a promise of it, for an edit it did not write. A handler that answers anything else works as before. In `@object-ui/plugin-kanban`, the board takes an optional `onCardGrab`, called when a card is picked up; the `fromColumnId` of `onCardMove` is the lane it was picked up from.
- e3f5050: chore(ui): the Console and the `@object-ui/*` packages are licensed under Apache-2.0
  
  Clause-②: no
  Metadata-protocol: none
  
  The packages under `ui/` move from MIT to Apache-2.0, the license of the rest of the repository. Versions already published under MIT stay under MIT. Each package ships the Apache-2.0 text as `LICENSE` and keeps the earlier notice as `LICENSE-MIT`. Plugins that `create-plugin` scaffolds are not affected: the author still picks the license.
  
  The Vercel AI Elements files in `@object-ui/plugin-chatbot` are now marked Apache-2.0 with Vercel's copyright line. They were marked MIT by mistake: the upstream license was already Apache-2.0 when they were copied.
- 6698810: fix(ui): a unit field a quantity points at is chosen in the unit picker outside the form too
  
  Clause-②: no
  Metadata-protocol: none
  
  A `text` field that is a unit only because a quantity's `unitConfig.unitField` points at it opened the
  searchable unit picker in a form, and a plain text box with the code everywhere else. It now opens the same
  picker, limited to the quantity's `unitDimension` and the record's organization, in a list cell, on the record
  page (in place, in the edit session and in the highlight strip) and in the dialog that asks for the fields a
  change makes required. The edit session and the highlight strip also draw the picker for a field that declares
  `unitMode: 'code'` itself, where they drew a text box. On the record page, Enter on a closed picker opens its
  list instead of closing the editor.
- Updated dependencies [4c6923d]
- Updated dependencies [3342d36]
- Updated dependencies [a173a3c]
- Updated dependencies [3240c8a]
- Updated dependencies [70e4759]
- Updated dependencies [02487c5]
- Updated dependencies [2052180]
- Updated dependencies [d5bf219]
- Updated dependencies [4907260]
- Updated dependencies [312b9ef]
- Updated dependencies [37ac366]
- Updated dependencies [8053007]
- Updated dependencies [662dcf5]
- Updated dependencies [c4da115]
- Updated dependencies [6f1a5ad]
- Updated dependencies [37a76a9]
- Updated dependencies [0516b23]
- Updated dependencies [038c0ac]
- Updated dependencies [306f882]
- Updated dependencies [6b8f044]
- Updated dependencies [b2e8b8a]
- Updated dependencies [719ffe0]
- Updated dependencies [287c473]
- Updated dependencies [984a3cf]
- Updated dependencies [8d5d777]
- Updated dependencies [caaadc6]
- Updated dependencies [d9d5023]
- Updated dependencies [2080339]
- Updated dependencies [9f815db]
- Updated dependencies [e79431a]
- Updated dependencies [9b7cedc]
- Updated dependencies [82404a7]
- Updated dependencies [6a0b696]
- Updated dependencies [bf96088]
- Updated dependencies [35b28d6]
- Updated dependencies [812132f]
- Updated dependencies [942e6de]
- Updated dependencies [942e6de]
- Updated dependencies [942e6de]
- Updated dependencies [adff987]
- Updated dependencies [f4df3a1]
- Updated dependencies [564d8c1]
- Updated dependencies [adff987]
- Updated dependencies [d4ff527]
- Updated dependencies [4bdc4d4]
- Updated dependencies [83b3d03]
- Updated dependencies [ba75be8]
- Updated dependencies [41a591b]
- Updated dependencies [54774e8]
- Updated dependencies [465d011]
- Updated dependencies [6122d95]
- Updated dependencies [3018e1d]
- Updated dependencies [da28b1c]
- Updated dependencies [63c1d06]
- Updated dependencies [07f2676]
- Updated dependencies [ae81901]
- Updated dependencies [0fff1bb]
- Updated dependencies [49a5c8c]
- Updated dependencies [c1e522c]
- Updated dependencies [142f598]
- Updated dependencies [0c76034]
- Updated dependencies [efee40a]
- Updated dependencies [f6d2af5]
- Updated dependencies [a9f5739]
- Updated dependencies [c579b87]
- Updated dependencies [8d116fc]
- Updated dependencies [0cb0179]
- Updated dependencies [877dec7]
- Updated dependencies [cd1ebf5]
- Updated dependencies [db1cb3f]
- Updated dependencies [473dc1c]
- Updated dependencies [b39923a]
- Updated dependencies [307f74f]
- Updated dependencies [2a744ef]
- Updated dependencies [ba3541a]
- Updated dependencies [e637572]
- Updated dependencies [7ce8156]
- Updated dependencies [7e95101]
- Updated dependencies [bd0b854]
- Updated dependencies [d4ffd37]
- Updated dependencies [baf4e8c]
- Updated dependencies [6cb499d]
- Updated dependencies [c678858]
- Updated dependencies [d6ea164]
- Updated dependencies [7a16dad]
- Updated dependencies [c3fb445]
- Updated dependencies [e01dbc4]
- Updated dependencies [0a52984]
- Updated dependencies [23085e9]
- Updated dependencies [2b031ff]
- Updated dependencies [8799680]
- Updated dependencies [5edf1d2]
- Updated dependencies [c026b92]
- Updated dependencies [16d12a6]
- Updated dependencies [b33faa7]
- Updated dependencies [b86b000]
- Updated dependencies [c266f88]
- Updated dependencies [a509018]
- Updated dependencies [c8cc0ae]
- Updated dependencies [b547023]
- Updated dependencies [b9e6c45]
- Updated dependencies [e9c44f7]
- Updated dependencies [673116b]
- Updated dependencies [dc0caa1]
- Updated dependencies [05a5cfc]
- Updated dependencies [8c1b17e]
- Updated dependencies [13b3c0b]
- Updated dependencies [a8e3037]
- Updated dependencies [cb7760f]
- Updated dependencies [f53f5a6]
- Updated dependencies [f5fbdc9]
- Updated dependencies [049557b]
- Updated dependencies [038dc88]
- Updated dependencies [c979ba5]
- Updated dependencies [0aaa3a4]
- Updated dependencies [0d1ff1d]
- Updated dependencies [88ea89f]
- Updated dependencies [171530a]
- Updated dependencies [bcf1c62]
- Updated dependencies [476ab74]
- Updated dependencies [7ad933a]
- Updated dependencies [da5a795]
- Updated dependencies [94650e7]
- Updated dependencies [94650e7]
- Updated dependencies [a9ed809]
- Updated dependencies [577b3b0]
- Updated dependencies [84cf907]
- Updated dependencies [74f3d3a]
- Updated dependencies [0403382]
- Updated dependencies [5092b5b]
- Updated dependencies [c027080]
- Updated dependencies [6abe06b]
- Updated dependencies [3b87790]
- Updated dependencies [a8521bb]
- Updated dependencies [d9fd5a4]
- Updated dependencies [7949539]
- Updated dependencies [470e10d]
- Updated dependencies [0bcb6f3]
- Updated dependencies [9ecb5f4]
- Updated dependencies [1360a4b]
- Updated dependencies [7a981f7]
- Updated dependencies [f63dcab]
- Updated dependencies [509c0a0]
- Updated dependencies [60780c1]
- Updated dependencies [9b4e347]
- Updated dependencies [f825ae5]
- Updated dependencies [f1b75cc]
- Updated dependencies [ee18ed0]
- Updated dependencies [110694e]
- Updated dependencies [b35a9d6]
- Updated dependencies [fab77af]
- Updated dependencies [07e90f6]
- Updated dependencies [476f386]
- Updated dependencies [161d77f]
- Updated dependencies [a60e32d]
- Updated dependencies [048f5b5]
- Updated dependencies [7b32597]
- Updated dependencies [bcef343]
- Updated dependencies [71b10e5]
- Updated dependencies [bd997fc]
- Updated dependencies [585275d]
- Updated dependencies [ed6e7b7]
- Updated dependencies [007b1a9]
- Updated dependencies [4b1f58d]
- Updated dependencies [e7b5f35]
- Updated dependencies [78f9776]
- Updated dependencies [78608f8]
- Updated dependencies [5cfa297]
- Updated dependencies [9619945]
- Updated dependencies [b69b98c]
- Updated dependencies [7501e72]
- Updated dependencies [8750ca1]
- Updated dependencies [6b7df39]
- Updated dependencies [bca373b]
- Updated dependencies [7b4cafc]
- Updated dependencies [dba4d70]
- Updated dependencies [103b16a]
- Updated dependencies [d6e63a6]
- Updated dependencies [ceb4163]
- Updated dependencies [f86f67b]
- Updated dependencies [cc8a0d8]
- Updated dependencies [d05e5fb]
- Updated dependencies [0c5bab1]
- Updated dependencies [287ecd6]
- Updated dependencies [da69403]
- Updated dependencies [89effc9]
- Updated dependencies [c4219db]
- Updated dependencies [71a6fcc]
- Updated dependencies [b19ac40]
- Updated dependencies [f93119d]
- Updated dependencies [c3fb445]
- Updated dependencies [458ccfb]
- Updated dependencies [58b9d31]
- Updated dependencies [afdcdac]
- Updated dependencies [014117c]
- Updated dependencies [542cad5]
- Updated dependencies [3bdcd8d]
- Updated dependencies [ea4f68f]
- Updated dependencies [86e3be6]
- Updated dependencies [f301adc]
- Updated dependencies [96bca2c]
- Updated dependencies [25393fa]
- Updated dependencies [c230c02]
- Updated dependencies [4e088bf]
- Updated dependencies [55f0059]
- Updated dependencies [c4b4e28]
- Updated dependencies [8627dfd]
- Updated dependencies [ed8bd91]
- Updated dependencies [582782b]
- Updated dependencies [00459f8]
- Updated dependencies [e32ed74]
- Updated dependencies [8eeee52]
- Updated dependencies [d4f6018]
- Updated dependencies [c2033b3]
- Updated dependencies [05ebd63]
- Updated dependencies [a8aaf76]
- Updated dependencies [1ea3c26]
- Updated dependencies [b62c970]
- Updated dependencies [afd853c]
- Updated dependencies [19b4de6]
- Updated dependencies [74ee189]
- Updated dependencies [fb94413]
- Updated dependencies [f4c32f6]
- Updated dependencies [82b78c3]
- Updated dependencies [3c31cb5]
- Updated dependencies [17ba366]
- Updated dependencies [88d7dbc]
- Updated dependencies [9979d54]
- Updated dependencies [b2322c1]
- Updated dependencies [dc42ca6]
- Updated dependencies [9ee11f3]
- Updated dependencies [ae0cffa]
- Updated dependencies [c07cc44]
- Updated dependencies [2371607]
- Updated dependencies [9ee3eeb]
- Updated dependencies [810b0a1]
- Updated dependencies [1fe112f]
- Updated dependencies [2694b60]
- Updated dependencies [b3682da]
- Updated dependencies [9065a76]
- Updated dependencies [a5b1b38]
- Updated dependencies [4f69ba1]
- Updated dependencies [78a47ce]
- Updated dependencies [9fbe29b]
- Updated dependencies [00f9c42]
- Updated dependencies [efe1d9f]
- Updated dependencies [66889f8]
- Updated dependencies [6d8238a]
- Updated dependencies [ce6206c]
- Updated dependencies [aef95d2]
- Updated dependencies [0358dd3]
- Updated dependencies [87a283c]
- Updated dependencies [05862f4]
- Updated dependencies [bf2df78]
- Updated dependencies [95d9711]
- Updated dependencies [677b3be]
- Updated dependencies [4bf052c]
- Updated dependencies [062f668]
- Updated dependencies [367769f]
- Updated dependencies [92e2394]
- Updated dependencies [44a1375]
- Updated dependencies [c876b20]
- Updated dependencies [5f34098]
- Updated dependencies [6ece3c6]
- Updated dependencies [614322a]
- Updated dependencies [1e6c3e8]
- Updated dependencies [a2c00fb]
- Updated dependencies [10f8e9b]
- Updated dependencies [ec24f6b]
- Updated dependencies [4f6c233]
- Updated dependencies [29916c0]
- Updated dependencies [758efbb]
- Updated dependencies [a64c7de]
- Updated dependencies [128e24c]
- Updated dependencies [8890abb]
- Updated dependencies [4dd48ec]
- Updated dependencies [6ef57c3]
- Updated dependencies [7c19ac3]
- Updated dependencies [487fc60]
- Updated dependencies [4cb9b3f]
- Updated dependencies [8337d07]
- Updated dependencies [0caacc9]
- Updated dependencies [81803f3]
- Updated dependencies [c813b5f]
- Updated dependencies [97684d7]
- Updated dependencies [342db2c]
- Updated dependencies [f0812d9]
- Updated dependencies [a76e012]
- Updated dependencies [a6861cc]
- Updated dependencies [64b5f1f]
- Updated dependencies [708e3d5]
- Updated dependencies [80c88bc]
- Updated dependencies [5113048]
- Updated dependencies [0bd7f02]
- Updated dependencies [88c26d7]
- Updated dependencies [40c91db]
- Updated dependencies [cfa291a]
- Updated dependencies [a935603]
- Updated dependencies [a3285a8]
- Updated dependencies [996b87e]
- Updated dependencies [693f29e]
- Updated dependencies [ef2bcaa]
- Updated dependencies [e31f0d0]
- Updated dependencies [03cd218]
- Updated dependencies [69e3681]
- Updated dependencies [bd2873e]
- Updated dependencies [5df8614]
- Updated dependencies [4caf21e]
- Updated dependencies [b7655d7]
- Updated dependencies [c6c2519]
- Updated dependencies [60f46a9]
- Updated dependencies [86fe3b8]
- Updated dependencies [5574993]
- Updated dependencies [4f8503d]
- Updated dependencies [84e8da9]
- Updated dependencies [7e8d62c]
- Updated dependencies [15bd69c]
- Updated dependencies [87ff483]
- Updated dependencies [f29e1e2]
- Updated dependencies [17281cc]
- Updated dependencies [502e36c]
- Updated dependencies [c09d011]
- Updated dependencies [3f09aa6]
- Updated dependencies [e3c9022]
- Updated dependencies [b32b214]
- Updated dependencies [a4dd9a2]
- Updated dependencies [772a91c]
- Updated dependencies [d25f662]
- Updated dependencies [dc9c3ef]
- Updated dependencies [4d55b0a]
- Updated dependencies [5204657]
- Updated dependencies [7cc2127]
- Updated dependencies [d5185e9]
- Updated dependencies [aaebe54]
- Updated dependencies [baa7130]
- Updated dependencies [d59b415]
- Updated dependencies [177d11c]
- Updated dependencies [73d3aac]
- Updated dependencies [246e1eb]
- Updated dependencies [fbbf451]
- Updated dependencies [63063ea]
- Updated dependencies [f6b59e6]
- Updated dependencies [a7cd740]
- Updated dependencies [eac60f3]
- Updated dependencies [07dc478]
- Updated dependencies [ad418b6]
- Updated dependencies [c4d1431]
- Updated dependencies [90bd287]
- Updated dependencies [2642b60]
- Updated dependencies [75061c3]
- Updated dependencies [dcc057b]
- Updated dependencies [fd8297e]
- Updated dependencies [b8b8f6b]
- Updated dependencies [06e1f91]
- Updated dependencies [f9ee636]
- Updated dependencies [aa7ea23]
- Updated dependencies [167191e]
- Updated dependencies [06b61b0]
- Updated dependencies [2a41584]
- Updated dependencies [9034380]
- Updated dependencies [ef36863]
- Updated dependencies [17cede1]
- Updated dependencies [75748cd]
- Updated dependencies [43ae7ad]
- Updated dependencies [70ad9bd]
- Updated dependencies [59c24ef]
- Updated dependencies [cbc872e]
- Updated dependencies [6d8c585]
- Updated dependencies [791d80c]
- Updated dependencies [5448a40]
- Updated dependencies [e394e45]
- Updated dependencies [6b330f7]
- Updated dependencies [1afb2f9]
- Updated dependencies [74e9da4]
- Updated dependencies [c4fed06]
- Updated dependencies [785186a]
- Updated dependencies [411ea66]
- Updated dependencies [f355c0b]
- Updated dependencies [d2a348a]
- Updated dependencies [96e9a0e]
- Updated dependencies [29396c0]
- Updated dependencies [3dcc5fc]
- Updated dependencies [1b28f12]
- Updated dependencies [9e7787f]
- Updated dependencies [eb9a15b]
- Updated dependencies [3c29e75]
- Updated dependencies [1f8ae50]
- Updated dependencies [93b6c79]
- Updated dependencies [84f7bb5]
- Updated dependencies [016dc43]
- Updated dependencies [c558a51]
- Updated dependencies [30c2eb5]
- Updated dependencies [636929d]
- Updated dependencies [4769c7a]
- Updated dependencies [14a5c9d]
- Updated dependencies [c23098c]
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
- Updated dependencies [3eb45cc]
- Updated dependencies [8504339]
- Updated dependencies [f8eef33]
- Updated dependencies [b835b1f]
- Updated dependencies [f64bbce]
- Updated dependencies [0b554e2]
- Updated dependencies [efe525e]
- Updated dependencies [f7490c0]
- Updated dependencies [5998194]
- Updated dependencies [ff5d97f]
- Updated dependencies [944c69e]
- Updated dependencies [e3edde2]
- Updated dependencies [e93e5da]
- Updated dependencies [5ac5d59]
- Updated dependencies [c6a8b5e]
- Updated dependencies [656b4c1]
- Updated dependencies [f13a7c2]
- Updated dependencies [1bd9587]
- Updated dependencies [7a55063]
- Updated dependencies [977fdce]
- Updated dependencies [f2fc0d5]
- Updated dependencies [fdcb011]
- Updated dependencies [0248820]
- Updated dependencies [f773048]
- Updated dependencies [388f73c]
- Updated dependencies [fc8da51]
- Updated dependencies [eb99a3f]
- Updated dependencies [ef788eb]
- Updated dependencies [2e991bc]
- Updated dependencies [d5b8664]
- Updated dependencies [851cd74]
- Updated dependencies [de7094d]
- Updated dependencies [5810116]
- Updated dependencies [6bed16d]
- Updated dependencies [fcdeae8]
- Updated dependencies [70d523f]
- Updated dependencies [558f355]
- Updated dependencies [96eda54]
- Updated dependencies [bbec728]
- Updated dependencies [63e1601]
- Updated dependencies [0ecf406]
- Updated dependencies [65198d8]
- Updated dependencies [9aee2ff]
- Updated dependencies [bde4f09]
- Updated dependencies [2449f54]
- Updated dependencies [52b2a5f]
- Updated dependencies [a04f8f0]
- Updated dependencies [3024efe]
- Updated dependencies [3963479]
- Updated dependencies [a19eb90]
- Updated dependencies [0bbceef]
- Updated dependencies [f59fee4]
- Updated dependencies [aac8660]
- Updated dependencies [dbf85d6]
- Updated dependencies [3c314a6]
- Updated dependencies [e8fa0c2]
- Updated dependencies [0ae426c]
- Updated dependencies [5e8adf4]
- Updated dependencies [63a5c35]
- Updated dependencies [7dce723]
- Updated dependencies [12ae40f]
- Updated dependencies [288686b]
- Updated dependencies [edcbfba]
- Updated dependencies [a6b7367]
- Updated dependencies [cc200cc]
- Updated dependencies [441e6ff]
- Updated dependencies [4b5b07c]
- Updated dependencies [3c266d4]
- Updated dependencies [60d46f3]
- Updated dependencies [4d6a521]
- Updated dependencies [a01dbb3]
- Updated dependencies [3c959f5]
- Updated dependencies [dba742f]
- Updated dependencies [3666405]
- Updated dependencies [94405d0]
- Updated dependencies [257d2b9]
- Updated dependencies [f8a9cc7]
- Updated dependencies [2f40238]
- Updated dependencies [7e4bd05]
- Updated dependencies [28417c3]
- Updated dependencies [1076dc3]
- Updated dependencies [8464273]
- Updated dependencies [c8815bc]
- Updated dependencies [eff7a8b]
- Updated dependencies [cce5f1d]
- Updated dependencies [47c7996]
- Updated dependencies [0a446dd]
- Updated dependencies [11ecb86]
- Updated dependencies [7ee0352]
- Updated dependencies [017c5ab]
- Updated dependencies [7b45a49]
- Updated dependencies [d8c67a5]
- Updated dependencies [b3d02b5]
- Updated dependencies [ad93d41]
- Updated dependencies [6d44f72]
- Updated dependencies [6f64f7d]
- Updated dependencies [8132f83]
- Updated dependencies [219f9b5]
- Updated dependencies [219f9b5]
- Updated dependencies [db556c6]
- Updated dependencies [29b95a0]
- Updated dependencies [0089770]
- Updated dependencies [0538da3]
- Updated dependencies [277ca22]
- Updated dependencies [8b483f5]
- Updated dependencies [074aeee]
- Updated dependencies [8b513a1]
- Updated dependencies [3715283]
- Updated dependencies [655b00b]
- Updated dependencies [4c00cd9]
- Updated dependencies [9a8401c]
- Updated dependencies [3920095]
- Updated dependencies [40f2a2a]
- Updated dependencies [e8dfa72]
- Updated dependencies [6a5061d]
- Updated dependencies [93c2c77]
- Updated dependencies [23b7133]
- Updated dependencies [a1bb004]
- Updated dependencies [6f54769]
- Updated dependencies [4815983]
- Updated dependencies [0390cb7]
- Updated dependencies [733d1f2]
- Updated dependencies [acb1fef]
- Updated dependencies [0f52bbb]
- Updated dependencies [4f2aa21]
- Updated dependencies [edfcc6e]
- Updated dependencies [e50ebd3]
- Updated dependencies [60bb6ad]
- Updated dependencies [b8492d1]
- Updated dependencies [5c80f21]
- Updated dependencies [5df990f]
- Updated dependencies [1fabf5b]
- Updated dependencies [fb55c5d]
- Updated dependencies [9e6265d]
- Updated dependencies [dc29d7b]
- Updated dependencies [811d58f]
- Updated dependencies [6d5d729]
- Updated dependencies [d99adf4]
- Updated dependencies [b30208b]
- Updated dependencies [84030e7]
- Updated dependencies [0dd1b6e]
- Updated dependencies [2b4bd25]
- Updated dependencies [80716d6]
- Updated dependencies [c9f75cc]
- Updated dependencies [34593f5]
- Updated dependencies [1c5f574]
- Updated dependencies [5aae6e3]
- Updated dependencies [262c31a]
- Updated dependencies [b156524]
- Updated dependencies [c1ee52a]
- Updated dependencies [2fe897f]
- Updated dependencies [6a3ecb0]
- Updated dependencies [a00c82c]
- Updated dependencies [8a31f1f]
- Updated dependencies [3765d68]
- Updated dependencies [b213602]
- Updated dependencies [9097882]
- Updated dependencies [10ab3e0]
- Updated dependencies [dca9a4d]
- Updated dependencies [7232995]
- Updated dependencies [8888967]
- Updated dependencies [1562f63]
- Updated dependencies [1562f63]
- Updated dependencies [b286932]
- Updated dependencies [905e47a]
- Updated dependencies [f5cda4f]
- Updated dependencies [e435502]
- Updated dependencies [ecc9b4f]
- Updated dependencies [c487260]
- Updated dependencies [f58aea3]
- Updated dependencies [6f2765b]
- Updated dependencies [a8bb7a3]
- Updated dependencies [1dfc827]
- Updated dependencies [404bc6c]
- Updated dependencies [df884c1]
- Updated dependencies [b056efa]
- Updated dependencies [5afbfef]
- Updated dependencies [f9c8d22]
- Updated dependencies [49a9053]
- Updated dependencies [9c3a54e]
- Updated dependencies [374bb8d]
- Updated dependencies [fb93ddd]
- Updated dependencies [8ba2675]
- Updated dependencies [374bb8d]
- Updated dependencies [e1c4534]
- Updated dependencies [b301bf8]
- Updated dependencies [a4a4e24]
- Updated dependencies [795f86e]
- Updated dependencies [6e13de7]
- Updated dependencies [f02985c]
- Updated dependencies [c34b261]
- Updated dependencies [7f91696]
- Updated dependencies [8f0c90c]
- Updated dependencies [5c23d9a]
- Updated dependencies [ffabac8]
- Updated dependencies [0429a0e]
- Updated dependencies [28fd4bc]
- Updated dependencies [1b8a074]
- Updated dependencies [12f5b63]
- Updated dependencies [1a3f553]
- Updated dependencies [b7eda01]
- Updated dependencies [8e79fa6]
- Updated dependencies [ce6b7d2]
- Updated dependencies [51a5194]
- Updated dependencies [ec45eea]
- Updated dependencies [71a3880]
- Updated dependencies [efb89e7]
- Updated dependencies [fc4dffa]
- Updated dependencies [1381b97]
- Updated dependencies [ab763bc]
- Updated dependencies [37d1e22]
- Updated dependencies [04a9123]
- Updated dependencies [fef7709]
- Updated dependencies [db9f817]
- Updated dependencies [26ffcb1]
- Updated dependencies [d30abea]
- Updated dependencies [b0c0f7a]
- Updated dependencies [b1c9ff5]
- Updated dependencies [be512ee]
- Updated dependencies [45648b8]
- Updated dependencies [a07b84c]
- Updated dependencies [a775911]
- Updated dependencies [0b23774]
- Updated dependencies [75a4ac5]
- Updated dependencies [9bf5f38]
- Updated dependencies [c2d62e4]
- Updated dependencies [e448052]
- Updated dependencies [bf389a8]
- Updated dependencies [c21e757]
- Updated dependencies [b40fe0f]
- Updated dependencies [b67adf0]
- Updated dependencies [13d304a]
- Updated dependencies [3af3191]
- Updated dependencies [fdb397f]
- Updated dependencies [b3ed5a8]
- Updated dependencies [5df8614]
- Updated dependencies [e15f44a]
- Updated dependencies [cb3f246]
- Updated dependencies [1162f53]
- Updated dependencies [16bd86f]
- Updated dependencies [609fba0]
- Updated dependencies [a48a98a]
- Updated dependencies [3979923]
- Updated dependencies [98f5dbd]
- Updated dependencies [ed51ad9]
- Updated dependencies [9ee5116]
- Updated dependencies [f50bca4]
- Updated dependencies [ba45c3c]
- Updated dependencies [0021454]
- Updated dependencies [844f2b3]
- Updated dependencies [d5a63a5]
- Updated dependencies [06b8015]
- Updated dependencies [66889f8]
- Updated dependencies [78a35e7]
- Updated dependencies [d6fa595]
- Updated dependencies [5097ce0]
- Updated dependencies [a11c438]
- Updated dependencies [1a9e484]
- Updated dependencies [ffd01e2]
- Updated dependencies [cd578a2]
- Updated dependencies [ba58c95]
- Updated dependencies [32be872]
- Updated dependencies [85ff3dc]
- Updated dependencies [9fa80d8]
- Updated dependencies [e3f5050]
- Updated dependencies [6698810]
  - @object-ui/core@19.1.0
  - @object-ui/i18n@19.1.0
  - @object-ui/react@19.1.0
  - @object-ui/components@19.1.0
  - @object-ui/types@19.1.0
  - @object-ui/fields@19.1.0
  - @object-ui/plugin-detail@19.1.0
  - @object-ui/permissions@19.1.0

## 19.0.0

### Minor Changes

- 73f2cf4: feat(kanban): the board's own 视图设置, a lane header 「+」 and 「⋯」, and a lane statistic and card toggles on `KanbanConfig`
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  `KanbanConfigSchema` gains three optional keys, none with a default; a view that declares none of them renders as before:
  
  - `summary` — a lane statistic drawn at the foot of each lane (`KanbanLaneSummary`): `{ type: 'count' }`, or `{ type: 'sum', field }` of a number field over the cards the lane has loaded, not every record of the lane; `{ type: 'none' }` shows nothing. It takes precedence over `summarizeField`. A sum over a lane holding more cards than were loaded says so (「仅已加载的卡片」). The whole-lane sum, and average, minimum and maximum, wait for a server lane read (#36520).
  - `showFieldLabels` — absent means `true`: a card names each field beside its value; `false` draws the values alone.
  - `hideEmptyFields` — absent means `true`: a card leaves out an empty field; `false` keeps its line.
  
  On a board, the view settings show the lane field, which lanes show and in what order, the card fields (order, hide, add), the two card toggles and the lane-foot statistic, in place of the table's columns, group, row height and row colour. Each change applies at once and is held as the list's draft until Save. Each lane header gets 「+」 (a new record with the lane prefilled; an empty lane also gets a 「+ New」 row) and 「⋯」 (collapse, kept in this browser; hide). Hiding a lane moves its cards into 「未分类」, as `kanban.lanes` (#28211) always has, and the menu and the lanes list say so. The lane field picker offers select and radio fields; collapse is kept per reader, object and view. The Console now relays the view's `kanban.lanes`, which it used to drop, and both producers of the board node (`ListView` and `ObjectView#generateViewSchema`) relay the three new keys. `ObjectKanban` takes the host's `laneMenu` request (`KanbanLaneMenuRequest`). `@objectstack/lint` walks `kanban.summary.field` and refuses a `sum` over a field that is no number, a yes / no field included (`list-view-summary-field-type-refused`). Saving a board whose view declares no `kanban` block stores the lane field the board draws with the changed keys.
- f722411: feat(kanban): a card footer with each record's open comment threads and attachments (`kanban.cardFooter`)
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  `KanbanConfigSchema` gains one optional key with no default; a view that does not declare it renders as before, and reads nothing more:
  
  - `cardFooter: { comments?: boolean, attachments?: boolean }` — the counts each card shows at its foot. `comments: true` shows how many of the record's comment threads are open (top-level and not resolved), the number the record page's comments icon shows with two exceptions: a reply whose parent was deleted is not counted (the record page shows it as a thread of its own), and a comment written before the record pair (`object_name` + `record_id`) existed is not counted until `os migrate comment-parent-pair --apply` has stamped it (the record page reads by `thread_id`). `attachments: true` shows how many files are attached to the record. A count of zero draws nothing. An unknown member is refused by name, so a later foot item is one more member.
  
  Each count is read once for the whole board, in one grouped read per counted object over the cards the board has loaded, never one read per card, and under the reader's permissions: `sys_comment` grouped by `record_id`, asked only on an object whose discussion is on (`enable.feeds`), and `sys_attachment` grouped by `parent_id`, asked only on an object that takes files (`enable.files`). A refused read draws no count. A cut answer (the door's default page size, `OS_DATA_DEFAULT_PAGE_SIZE`) is never read as the whole set: the reader asks again, still grouped, over the cards the answer did not name, up to `MAX_COUNT_ROUNDS` (20) reads in all; a card still unnamed after that draws no count. The counts are asked again when the board reloads and when a comment or an attachment is written (the data-invalidation bus), and a card already counted keeps its count while a new set of cards is asked. The record Attachments panel now announces an upload and the uploader's own delete on that bus, since both go through the storage route rather than the data source; the record page announces a thread resolved or reopened (the resolution door) and a member's delete of their own comment (the own-comment door) the same way. The reader is shared in `@object-ui/plugin-detail` (`useRecordCounts`, with `askRecordCounts` and its bound `MAX_COUNT_ROUNDS`, `compileCommentCountQuery`, `compileAttachmentCountQuery` and `readRecordCounts`), so a list row can use it next.
  
  On a board, 视图设置 offers 「显示评论数」 and 「显示附件数」 beside the two card toggles, each only where the object has that count; both start off. Both producers of the board node (`ListView` and `ObjectView#generateViewSchema`) and the Console relay the key.
- 8f141a2: feat(kanban): a lane's sum, average, minimum and maximum cover every record of the lane, computed in the query
  
  Clause-②: yes
  Metadata-protocol: semantic
  Skills-docs: follow-up #36422 (skills/objectstack-ui/rules/list-views.md teaches the board lane summary, now including avg / min / max)
  
  A stored `kanban.summary` of type `sum` now totals every record in the lane (computed in the query) instead of the loaded cards; where the board cannot ask the server, no figure is drawn.
  
  A board's lane foot statistic, `kanban.summary`, now takes `{ type: 'avg' | 'min' | 'max', field }` beside `none`, `count` and `sum`, and every one of `sum`, `avg`, `min` and `max` covers all of the lane's records:
  
  - **One grouped aggregate, no fetch-then-add.** The board asks ONE aggregate over its own query — its filter and its host's search, grouped by the lane field — through the data door a grouped list view's headers already ride (`DataSource.queryGroupHeaders`, `POST /data/:object/query`). A lane longer than its page (50 records) shows the whole lane's figure; the "loaded cards" label is gone. Records with no lane value, and records in a value that is no lane, are folded into the trailing "Uncategorized" lane. A lane with no record shows `0` for a sum and no figure for the other three; a lane that holds records but that the answer has no group for (the door can cut the group rows under a deployment's default page size) shows no figure rather than `0`. A whole answer needs the door to hand back that the rows were cut: follow-up #36870.
  - **Under the reader's permissions.** The platform runs the aggregate with the reader's row filter, and refuses an aggregate over a field the reader may not read; the board asks nothing for such a field, and a refused read draws no figure.
  - **No figure rather than a partial one.** A data source without `queryGroupHeaders`, or a filter the read cannot repeat, draws no `sum` / `avg` / `min` / `max` figure. Over cards a host hands to the board, a `sum` is still added up on the board and the other three draw nothing. Known gap, follow-up #36871: the list view hands a board whose lanes it cannot know before the query (lanes over a lookup field, a view with grouping) its fetched page, so there `sum` totals that page, unmarked.
  - **`@objectstack/lint`** judges `avg`, `min` and `max` the way it judges `sum` (`list-view-summary-field-type-refused`): the aggregate × field-type table's row for that function over the field's declaration, less the boolean class, which it now reads from the spec (`BOOLEAN_VALUE_TYPES`) instead of listing `boolean` and `toggle` itself. The list view's lane-statistic picker reads the same class, and now offers and names `avg` (Average), `min` (Minimum) and `max` (Maximum) over the number fields it offers for `sum`; the locale packs carry the three names and drop the retired loaded-cards label.
  
  A stored `sum` keeps its key and its field; what it draws is now the whole lane's total where it drew a total over the loaded cards before, and no figure over a data source that cannot answer the lane read.

### Patch Changes

- 9a98a46: feat(list,detail): a change that makes other fields required asks for them in place — the kanban drop's fill-in, now shared by the list cell and the record page
  
  Clause-②: yes (widening) — `@object-ui/fields` exports `collectRequiredWhenPromptFields`, `RequiredFieldsDialog` and their types (moved from `@object-ui/plugin-kanban`, which never exported them) and the new `requiredWhenPromptReads`; nothing removed or renamed
  Metadata-protocol: none
  
  When a value about to be written makes another field's `requiredWhen` true while that field is still empty, the write is held and one dialog asks for the missing values:
  
  - **Where:** a list cell in the select-first grid every `ListView` draws, the record page's inline Save, and the kanban drop (as before).
  - **What it shows:** the record's name, the change that set it off (read-only), and one row per field to fill, with the editors the record form uses. A value typed there that makes one more field required adds that field; Save waits for it.
  - **Save** writes the change and the typed values as ONE update. **Cancel** writes nothing: the list cell keeps its value; on the record page the edit session and its draft stay.
  - **A refusal of that update stays in the dialog:** under the field it names, as a new row for another field the reader can fill, or at the dialog's foot.
  - **Not asked for**, and written and refused as before: a field that already has a value, is hidden or read-only, that the reader may not write, or that has no in-place editor (a file, rich text, a formula). The record drawer's per-field save does not ask either.
  
  The pre-evaluation is the one the kanban drop already used (`resolveFieldRuleState`, the evaluator the form and the server share, judged as the engine's transition gate), generalised from one key to any set of changed keys.
- be91bfc: fix(ui): the kanban, calendar, timeline and map views draw the no-access state for a refused read, not the raw error
  
  Clause-②: no
  Metadata-protocol: none
  
  A reader who may open a page but is not granted the records its kanban board, calendar, timeline or map reads saw the transport's own string where the view would be, untranslated (for example `Error loading kanban data: ApiDataSource: HTTP 403 Forbidden — {…}`). Each of the four views now classifies a failed load with the shared load-error verdict the list page, the related list and the Gantt chart use, and for a permission refusal (a 403, or a `PERMISSION_DENIED` / `FORBIDDEN` code) draws the calm no-access state those surfaces draw: a neutral status panel with the shared `list.loadErrorForbiddenTitle` / `list.loadErrorForbiddenMessage` sentence in the reader's language, and none of the server's text. Every other failure (a 500, a dropped connection) keeps each view's existing error screen. The map's tile-style failure is not a data load and is unchanged.
- 6c7c6db: feat(ui): the console's pages set text in two sizes, 14 and 12, and two weights, 400 and 500
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Two sizes.** Body text, list cells, field values, inputs, menu items, toolbar controls and buttons are 14px (`text-sm`); field labels, column headers, counts, timestamps, hints and chip text are 12px (`text-xs`). The hard-coded 13px is gone from the console's runtime pages, and the 10px, 11px and other odd sizes there are 12px. The in-cell editor is 14px, like the cell it edits.
  - **Two weights.** Record names, tabs, buttons, section titles and column headers are 500 (`font-medium`); body text is 400. Weight 600 and 700 stay only on page and dialog titles 18px and larger. `DropdownMenuLabel` is weight 500 through a declared local patch on the Shadcn primitive (`dropdown-menu-label-medium-weight` in `ui/scripts/shadcn-local-patches.mjs`), so it survives a registry sync.
  - **Not changed:** Studio and metadata administration internals, the settings pages, developer tools, phone-only layouts, avatar initials, authored markdown and SDUI heading typography, the docs reader's prose size, and the shape of coloured option badges (still pills).
  - A list column with no declared width measures its content, so it grows with the 14px text; a column whose width a view or a user set keeps that width and shows about 8% fewer characters before it truncates.
- f2ef7d8: fix(ui): the kanban card owner, history timeline, user menu and presence stack draw letters-only initials
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A person whose display name carries punctuation, such as `Alice (Sales)`, now shows `AS` on the kanban card owner's avatar, the history timeline, the user menu and the presence stack, where those four faces drew `A(`. They now use the same rule as the people cell and the avatar widget: initials are made of letters only, a single-word name gives its first two letters (`Admin` → `AD`), a name of three or more words gives its first and last words' first letters (`John Michael Doe` → `JD`), a single CJK word gives its last one or two characters, and a name with no letter gives `?`. The user menu still falls back to the email's first character when there is no name.
  
  The rule, `getPersonInitials`, is now exported by `@object-ui/types`, the lowest package all of these faces can reach; `@object-ui/fields` re-exports the same function, so its `getPersonInitials` export is unchanged. `@object-ui/auth` now depends on `@object-ui/types`.
- e9fa6b5: fix(kanban): a board grouped by a lookup, user, master-detail or tree field draws one lane per referenced record
  
  Clause-②: no
  Metadata-protocol: none
  
  The board reads the lane field off records fetched with `$expand`, so a reference field's value is the referenced record, not its key. The lanes were built from the stringified value: one lane per card, every one titled "[object Object]", each holding every card. A lane on a reference field is now keyed by the foreign key and titled by the referenced record's name (the field's `displayField`, then the target object's `nameField`, then the shared record-title ladder); cards bucket by the foreign key, also into declared `columns` keyed by it; a drag to another lane writes the foreign key, and the moved card keeps naming its new value until the board refetches. A card with no value is drawn in "Uncategorized", as before; a data-derived board no longer draws a lane titled "null" for it.
- 021524c: feat(spec,ui): a field can be read-only by hand at the console while actions, imports, the API and flows keep writing it (`uiReadonly` / `uiReadonlyWhen`)
  
  Clause-②: yes (widening: two new optional authorable keys `Field.uiReadonly` and `Field.uiReadonlyWhen`)
  Metadata-protocol: added
  Skills-docs: follow-up #37405
  
  A status column that only moves through actions, or a field an integration fills, used to have no honest declaration: `readonly: true` also strips every client write, so the action, the import and the API lost the field too. Fields now carry two lock tiers:
  
  | | server lock: no client writes | hand lock: no person edits at the console |
  |:--|:--|:--|
  | always | `readonly` | `uiReadonly` |
  | conditional | `readonlyWhen` | `uiReadonlyWhen` (CEL, the same scope as `readonlyWhen`) |
  
  - **`uiReadonly: true` / `uiReadonlyWhen`.** These console surfaces lock the field: the create and edit dialogs (the field is left off them and out of the payload they submit, so a create from the console lands on the field's `defaultValue`, and a `required` field therefore needs one), the record page's inline edit and stage path, the highlight-strip chip, grid inline edit and its multi-row save, kanban drag between columns grouped by the field, calendar drag, and the line-item grid (a `uiReadonly` child field is not a derived column, and an authored column over it is locked; a `uiReadonlyWhen` one locks its cell per row). The Gantt, the timesheet cell, the kanban swimlane drag and the in-app assistant do not read the keys yet. The engine never reads either key, so REST, import, declarative and script actions, and flows write the field, and the object's validations (a `state_machine`, for one) judge each write.
  - **`uiReadonlyWhen` is judged on an existing record only** (the create dialog does not read it, nor does a new line-item row), over the host's predicate scope on every surface. Grids and list views fetch the operands of a shown or dragged field's lock predicates. A predicate that cannot be evaluated LOCKS the field (no server judges the hand lock), the edit dialog refuses to submit until it is fixed, and `os validate` checks it as it checks `readonlyWhen`.
  - **Refused: `uiReadonly: true` beside `readonly: true`** (at `['uiReadonly']`, at every door that parses a field: `defineStack`, `os validate`, metadata save). Keep one: `readonly` when no client may write the field, `uiReadonly` when people at the console may not. `uiReadonlyWhen` beside `readonlyWhen` is accepted.
  - **Kanban: a `readonly` lane field no longer drags.** The board read no field lock before, so a card grouped by a `readonly` field could be dragged and its PATCH was silently stripped. The board now reads both locks.
  - **`@object-ui/core` exports the one verdict:** `fieldReadOnlyByHand(def, record?, context?)`, `fieldStaticallyReadOnlyByHand(def)`, `fieldHasConditionalHandLock(def)`. `resolveFieldRuleState` takes `uiReadonlyWhen` in its rules and `uiReadonly` in its statics. The import wizard's target mapping and the Studio/designer reads stay on the raw `readonly`.
  - **MCP `describe_object`** reports `uiReadonly` and `uiReadonlyWhen` as their own keys where set (never folded into `readonly`, which tells an agent to leave the field out of a write), on the HTTP and the stdio transport, and the tool description names them.
  - **Censuses and Studio.** The FLS reference scrub classifies both keys (`@objectstack/metadata-core`: `uiReadonly` kept, `uiReadonlyWhen` an expression position). A caller denied a field the `uiReadonlyWhen` reads is served the field with `uiReadonly: true` in place of the predicate, so the lock never opens for them. The Studio field form offers both rows beside Read-only and Read-only when, with their labels and help translated in every metadata-forms locale pack (`@objectstack/platform-objects`).
- 9be1741: fix(plugin-kanban): a board swimlaned by a lookup or user field keys each swimlane by the referenced record's id and titles it by the record's name
  
  Clause-②: no
  Metadata-protocol: none
  
  A kanban board whose `swimlaneField` is a reference field (lookup, user, master-detail) reads the field's value off records fetched with `$expand`, so the value is the referenced record. The swimlanes were built from that value stringified: every heading read `[object Object]`, and cards pointing at different records were drawn in one swimlane.
  
  Each swimlane is now keyed the way a column lane on a reference field is keyed: by the referenced record's id. Its heading is the record's name, read through the field's `displayField` and then the shared record-title ladder, and falls back to the id when neither names the record. The swimlane order and the collapsed-swimlane memory kept in the browser use the id. A card with no value still sits in the "Uncategorized" swimlane, and a swimlane field that holds plain values is unchanged.
- 4ed453d: fix(ui): a grouped read the server cut says so, and a kanban board draws no lane figure over it
  
  Clause-②: yes (widening) — `@object-ui/types` exports the new type `ListViewGroupHeaderAnswer` (the header rows array plus an optional `hasMore`), and `DataSource.queryGroupHeaders` answers it in place of `ListViewGroupHeaderRow[]`; a source that returns a plain array still satisfies the member, and a caller that reads the answer as an array reads it unchanged; nothing removed or renamed
  Metadata-protocol: none
  
  On a deployment that sets a default page size (`OS_DATA_DEFAULT_PAGE_SIZE` or `OS_DATA_MAX_PAGE_SIZE`), `POST /data/:object/query` cuts a grouped read with no `limit` to that page size and answers `hasMore: true`. `ObjectStackAdapter.queryGroupHeaders` used to return the header rows alone, so a caller could not tell a cut answer from a whole one. It now sets `hasMore: true` on the answer it returns when the server says groups were dropped; a whole answer carries no `hasMore`.
  
  The kanban lane statistic (`kanban.summary` of type `sum`, `avg`, `min` or `max`) reads that flag: over a cut answer it draws no figure for any lane. Before, the trailing "Uncategorized" lane could total only the groups the answer carried, and on a board of one query a lane whose group was dropped could draw "Sum 0". A whole answer draws every lane's figure as before.
  
  The grouped grid and the currency-code read keep reading the answer as the same array.
- 6210a08: fix(kanban): a list view board whose lanes come from a lookup field shows each lane's whole sum, average, minimum and maximum, not one page's
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A list view board whose lanes it cannot know before the query (lanes over a lookup field) is handed one page of records. Its lane statistic (`kanban.summary`) used to add up that page under the name of the lane's total, and drew no average, minimum or maximum at all although the view settings offer them.
  
  - **`@object-ui/plugin-list`**: the list view now hands that board the query of its page too: the node's `filter` is the effective filter its own fetch sent, and a new host prop, `laneStatisticQuery`, carries its search term and fields and its refetch signal (Refresh, `refreshTrigger`, a declared write).
  - **`@object-ui/plugin-kanban`**: a board handed its cards with `laneStatisticQuery` asks the lane read a board that queries its own cards asks: one grouped aggregate (`DataSource.queryGroupHeaders`) over every record of each lane. `sum`, `avg`, `min` and `max` are the whole lane's figures; a source without that door, a refused read or a cut answer draws no figure, never the page's. A board handed its cards without their query (records handed in whole) still adds up a `sum` over them and draws none of the other three.
  - **`@objectstack/spec`**: the `KanbanConfig.summary` description drops the "known gap" sentence and says what such a board draws.
  - **What widens:** `ObjectKanbanComponentProps` (exported by `@object-ui/plugin-kanban`) gains the optional `laneStatisticQuery?: KanbanLaneStatisticRequest`. Every existing caller is unchanged.
  
  This supersedes the "known gap" line of #36857's note (follow-up #36871) for the list view board whose lanes come from a lookup field: that board's `sum`, `avg`, `min` and `max` now cover every record of each lane.
- 7b56b3a: fix(plugin-kanban): a reference swimlane heading names its record through the target object's declared `nameField`
  
  Clause-②: no
  Metadata-protocol: none
  
  A board whose swimlanes group by a lookup now titles each swimlane the way a column lane over the same reference is titled: the field's `displayField`, then the referenced object's `nameField` (ADR-0079), then the shared title ladder. Before, the swimlane skipped the referenced object's `nameField`, so one record could be named differently in a swimlane heading and in a column heading. `ObjectKanban` reads the referenced object once per board; no exported type changes.
- 829a45e: fix(plugin-kanban): a collapsed lane's Chinese, Japanese or Korean title reads upright, top to bottom
  
  Clause-②: no
  Metadata-protocol: none
  
  A collapsed kanban lane draws its title down a narrow spine. The title was set vertical and then turned 180°, which reads well for a Latin title (bottom to top, like a book spine) but stood every Chinese, Japanese or Korean character on its head, so a lane such as 「已取消」 could not be read. A title that contains Han, kana or Hangul now drops the turn and sets every character upright, reading top to bottom; a title in Latin script renders as before.
- 0f8e13b: fix(plugin-kanban): a kanban drawn in swimlanes shows the lane statistic the view settings offer
  
  Clause-②: no
  Metadata-protocol: none
  
  A board drawn in swimlanes (a view with grouping, or `swimlaneField`) drew no lane statistic, although the view settings offer count, sum, avg, min and max on every kanban. A picked "Sum of amount" showed nothing. The board now draws the statistic once per column, in a foot row under every swimlane. The figure is the column's across every swimlane, the same one the flat board draws, read by the same grouped lane read (grouped by the column field alone). No cell (column × swimlane) draws a figure of its own, because no read groups by the swimlane field.
  
  On a board whose host hands it one page of rows with their query (lanes over a lookup field in a list view), the swimlane layout's column counts and header totals are now the whole lane's from that same read. While the read is pending, refused or cut, they are the page's figures marked `+`. A swimlane row's own count is the cards drawn, and it carries `+` unless the page holds every record of the query. A swimlane board does not add the lanes that exist only past the page, unlike the flat board, which adds them.
- 68b2430: fix(kanban): a list view board whose lanes come from the data counts and totals each whole lane, and a board laned by a lookup draws a lane whose records all sit past the first page
  
  Clause-②: yes (widening) — @object-ui/i18n kanban.notLoaded
  Metadata-protocol: none
  
  A list view hands its board one page of records when it cannot know the lanes before the query: the lane field has no options (a lookup, or a text, number, boolean or date field). That board's lane header count and a foot `count` counted the page with no `+`, its `summarizeField` header total summed the page, and a lane whose records all sat past the first page was not drawn.
  
  - The board's one grouped lane read (`DataSource.queryGroupHeaders`, the read that already answers its `sum`, `avg`, `min` and `max`) now also asks each lane's record count and the `SUM` of the view's `summarizeField`, and is asked whether or not the view draws a lane statistic. It is still one read per board, never one per lane.
  - Each lane header and a foot `count` read the whole lane's count, and the header total reads the whole lane's sum, printed without binary residue (`0.3`, never `0.30000000000000004`), as the page's total is. The foot `sum` gets the same rounding. The trailing "Uncategorized" lane, when it is drawn, reads its whole count and total too.
  - On a board laned by a lookup (a field that names the object it references), the read's groups name every lane, so a lane whose records all sit past the page is drawn after the page's lanes, titled by its referenced record, and says how many cards it did not load (new string `kanban.notLoaded`, in every locale). A board laned by any other field draws the page's lanes only.
  - Over a source without that door, a refused read or a cut answer, the counts and the header total are the page's, marked `+`, and no lane past the page is drawn.
  - Unchanged: the swimlane layout, and an "Uncategorized" lane whose records all sit past the page, which is still not drawn.
- c279520: feat(plugin-kanban): the object's whole-record hand lock (`uiReadonlyWhen`) holds here
  
  Clause-②: yes (widening: one new optional authorable key, `ObjectSchema.uiReadonlyWhen`)
  Metadata-protocol: added
  
  An object's `uiReadonlyWhen` is the hand lock of every field that declares none of its own: a card drag judges the lane field against the object's whole-record lock at the drop, through the one verdict of `@object-ui/core`. Writes outside the console are unchanged.
- 6ce1975: fix(kanban): a list view board laned by a lookup draws its "Uncategorized" lane when every record with an empty lookup sits past the first page
  
  Clause-②: yes (widening) — `@object-ui/plugin-kanban` `bucketCardsIntoColumns` (exported from the package entry) gains the optional sixth parameter `keepUncolumned`, default `false`
  Metadata-protocol: none
  
  A list view hands its kanban one page of the view's query. On a board laned by a lookup field, the grouped lane read already counts every lane, the records with an empty lookup included, and the lanes whose records all sit past the page are drawn from it. The trailing "Uncategorized" lane was not: it was drawn only by the cards it held, so when every record with an empty lookup sat past the first page those records had no lane on the board at all. The board now draws that lane from the read's count, last, with its whole count and the "Cards not loaded" line. A source with no grouped door, or a read that is refused or cut, draws it from the page's cards as before. Boards laned by a text field or by declared options are unchanged. Nothing to migrate.
- f294277: fix(kanban): a list view board laned by a lookup loads the rest of a lane's cards with "Load more"
  
  Clause-②: no
  Metadata-protocol: none
  
  A list view hands its kanban one page of the view's query. On a board laned by a lookup field, the grouped lane read counts every lane, so a lane could read 30 while drawing the 13 cards of it on the page, and a lane whose records all sat past the page (the trailing "Uncategorized" lane included) read 10 with no card and no way to see them. Each lane that draws fewer cards than the read counts now has "Load more" at its foot. It reads the lane's next records under the view's filter, sort and search, starting right after the lane's cards on the page, and adds them to the lane. The list's page and the cards a lane loaded are read again together when the list refetches. A source with no grouped door, or a read that is refused or cut, offers no "Load more", as before. Boards laned by a text field or by declared options are unchanged. Nothing to migrate.
- f19350b: fix(kanban): a windowed swimlane board counts each whole swimlane, and each whole column when it queries itself
  
  Clause-②: no
  Metadata-protocol: none
  
  A kanban drawn in swimlanes that holds only a window of its query (a page a list view hands it, or its own fetch that filled its `limit`) wrote each swimlane row's count from the cards it held, marked `+`, and a board that queried itself wrote its column counts the same way. Such a board now asks one grouped read on the lane field and the swimlane field together, each group's record count under the board's filter and search, and writes every swimlane row's whole count from it; a board that queries itself also writes every column's whole count from the same read. A board that holds every record of its query asks nothing more. A source with no grouped door, or a read that is refused or cut, keeps the counts marked `+`, as before. Nothing to migrate.
- ec087c2: fix(kanban): a list view board laned by a text field draws its "Uncategorized" lane when every record with no value sits past the first page, and loads the rest of a lane's cards with "Load more"
  
  Clause-②: no
  Metadata-protocol: none
  
  A list view hands its kanban one page of the view's query, and on a board laned by a text field the grouped lane read already counts each whole lane. The trailing "Uncategorized" lane was drawn only by the cards it held, so when every record with no value, or an empty one, sat past the first page those records had no lane on the board; and a lane that counted 30 records while drawing the page's 13 offered no way to load the rest. Both now behave as on a board laned by a lookup: "Uncategorized" is drawn last from the read's count with the "Cards not loaded" line, and a lane that draws fewer cards than it counts offers "Load more", reading its next records under the view's filter, order and search ("Uncategorized" reads the records whose value is empty or blank). A source with no grouped door, or a read that is refused or cut, draws the page's cards as before. A text value whose records all sit past the page still draws no lane of its own. Boards laned by a field's options already page each lane under a list view and are unchanged. Nothing to migrate.
- cd19179: fix(kanban): a list view board laned by a text field draws a lane for a value whose records all sit past the first page
  
  Clause-②: no
  Metadata-protocol: none
  
  A list view hands its kanban one page of the view's query. On a board laned by a text field, the grouped lane read already counted every value, but a value whose records all sat past the page got no lane: its records were counted and could not be found on the board. The board now draws that lane after the page's lanes, as it does for a lookup field, titled by the stored value itself, with its whole count, the "Cards not loaded" line and "Load more". A source with no grouped door, or a read that is refused or cut, draws the page's lanes only, as before. Boards laned by a number, boolean or date field still draw the page's lanes only. Nothing to migrate.
- 7017e4e: fix(data): weekly data sweep, run 2
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Working-calendar exception dates (`@objectstack/objectql`).** An exception create the write hooks cannot read for (a write that runs in no organization outside `single`, or a record naming an organization other than the one the write runs in, the shape of a seed load that pins no organization in an install with several) is now refused on `calendar` with its own reason: the date's organization could not be determined, so name it on the record and write it under that organization. It used to get the calendar-of-its-own-organization sentence, which sent authors to check the calendar. The foreign-calendar and missing-calendar refusals keep their one shared reason, word for word. Still `400 VALIDATION_FAILED`, field code `invalid_value`.
  - **Datasource and connector saves (`@objectstack/metadata-protocol`).** The `withheld-key-dropped` advisory's message no longer says nothing at runtime read the dropped value or that the row holds nothing there: after a datasource changes driver the old driver's credential was read at runtime, and the row may hold what the author sent at that position (a new URL). The rule id, path and severity are unchanged.
  - **Standard unit names (`@objectstack/platform-objects`).** Each translated `messages.standardUnit<CODE>` name records the digest of the English base it was translated from. When `STANDARD_UNIT_NAMES` in `@objectstack/spec` changes a name, the translated bundles serve the new English name for it until that locale is re-translated, instead of the old translation with no flag, the same rule the other hand-authored bundle sections follow.
  - **Datasource save registration (`@objectstack/service-datasource`).** A code comment now says what the registered datasource holds at each position a save dropped. No behaviour change.
  - **Kanban swimlanes (`@object-ui/plugin-kanban`).** A swimlane field value stored as an empty text now sits in the `Uncategorized` row with the records that have no value, as the column lanes already put them in one lane. Before, those records got a row of their own and were also counted, unmarked, in `Uncategorized`'s whole count, so on a board holding a window of its query that count read too high (objectstack#38261).
  - **Unit catalog read (`@object-ui/fields`).** The quantity display's read of the organization's units and decimal places keeps a refusal (`401` / `403`) for the session, but reads again after any other failure, which used to leave every code without its label or decimal places until a reload. A table past one page (2000 rows) is read page after page, where it used to stop at the first page in silence (objectstack#37472).
- Updated dependencies [18cba2c]
- Updated dependencies [1332e2c]
- Updated dependencies [bcb7e7f]
- Updated dependencies [2b57044]
- Updated dependencies [a0b4ecf]
- Updated dependencies [ee5fdc8]
- Updated dependencies [5b32625]
- Updated dependencies [d6d9645]
- Updated dependencies [23cefa0]
- Updated dependencies [5f48cb0]
- Updated dependencies [6123f2b]
- Updated dependencies [1c05546]
- Updated dependencies [4ffe9d3]
- Updated dependencies [c3fb37a]
- Updated dependencies [34f7078]
- Updated dependencies [c9b3f7a]
- Updated dependencies [8896822]
- Updated dependencies [74cd5b6]
- Updated dependencies [dc53d4a]
- Updated dependencies [0739dee]
- Updated dependencies [ad15579]
- Updated dependencies [0b539b6]
- Updated dependencies [89364b4]
- Updated dependencies [eed422e]
- Updated dependencies [2df9691]
- Updated dependencies [bfd6b6b]
- Updated dependencies [55020c3]
- Updated dependencies [50f85e9]
- Updated dependencies [6f2bd4f]
- Updated dependencies [99a0e4f]
- Updated dependencies [a9b36ef]
- Updated dependencies [9f352e8]
- Updated dependencies [a8fddca]
- Updated dependencies [fd471d3]
- Updated dependencies [1b2cd80]
- Updated dependencies [6ffa816]
- Updated dependencies [f2078e3]
- Updated dependencies [7702f09]
- Updated dependencies [05e0eb8]
- Updated dependencies [c890070]
- Updated dependencies [5bd7257]
- Updated dependencies [5dd856f]
- Updated dependencies [34308dc]
- Updated dependencies [eb1f85d]
- Updated dependencies [58d00db]
- Updated dependencies [3819afe]
- Updated dependencies [a5ddeb6]
- Updated dependencies [61722e9]
- Updated dependencies [3d6dea2]
- Updated dependencies [e6fa510]
- Updated dependencies [285ad8d]
- Updated dependencies [bfd1049]
- Updated dependencies [6a35635]
- Updated dependencies [9212119]
- Updated dependencies [cda16d4]
- Updated dependencies [9b3227f]
- Updated dependencies [fe75349]
- Updated dependencies [dab4712]
- Updated dependencies [141a826]
- Updated dependencies [8145424]
- Updated dependencies [b65488a]
- Updated dependencies [83a79e6]
- Updated dependencies [dda665f]
- Updated dependencies [98b3f87]
- Updated dependencies [46ad134]
- Updated dependencies [f71d488]
- Updated dependencies [ccded86]
- Updated dependencies [ec24363]
- Updated dependencies [ab04434]
- Updated dependencies [e01b8be]
- Updated dependencies [238661f]
- Updated dependencies [d96c878]
- Updated dependencies [72d19c4]
- Updated dependencies [b0c624a]
- Updated dependencies [9b6db73]
- Updated dependencies [1e018d6]
- Updated dependencies [6d86b43]
- Updated dependencies [bae933b]
- Updated dependencies [a3a74f2]
- Updated dependencies [f98f18c]
- Updated dependencies [74d3d83]
- Updated dependencies [227a16a]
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
- Updated dependencies [af566c2]
- Updated dependencies [f909734]
- Updated dependencies [a03c3d4]
- Updated dependencies [c9b0a23]
- Updated dependencies [a8126d2]
- Updated dependencies [f51578e]
- Updated dependencies [65fddc8]
- Updated dependencies [6b360ab]
- Updated dependencies [d19d875]
- Updated dependencies [c7174c3]
- Updated dependencies [78f7160]
- Updated dependencies [1d7015a]
- Updated dependencies [9972432]
- Updated dependencies [40e22f1]
- Updated dependencies [5a68b57]
- Updated dependencies [fddb9cb]
- Updated dependencies [5dbcc02]
- Updated dependencies [647eb92]
- Updated dependencies [7de1bad]
- Updated dependencies [bc9ace2]
- Updated dependencies [d6be99d]
- Updated dependencies [0a1b69c]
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
- Updated dependencies [c261a7c]
- Updated dependencies [76cb366]
- Updated dependencies [32409a9]
- Updated dependencies [cf45e4f]
- Updated dependencies [f548bdc]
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
- Updated dependencies [0d0ed81]
- Updated dependencies [8aed508]
- Updated dependencies [a60740a]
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
- Updated dependencies [3f7fdd0]
- Updated dependencies [6db1dc2]
- Updated dependencies [9ae874a]
- Updated dependencies [3ae62ac]
- Updated dependencies [6c7c6db]
- Updated dependencies [eebb893]
- Updated dependencies [493ad09]
- Updated dependencies [3543b51]
- Updated dependencies [4ab2c82]
- Updated dependencies [04f9861]
- Updated dependencies [c30ce97]
- Updated dependencies [28749e3]
- Updated dependencies [e605773]
- Updated dependencies [0628e08]
- Updated dependencies [713545f]
- Updated dependencies [cbd582f]
- Updated dependencies [031325d]
- Updated dependencies [1705ec9]
- Updated dependencies [a2dc858]
- Updated dependencies [a6756a2]
- Updated dependencies [b3bcfef]
- Updated dependencies [aad35e6]
- Updated dependencies [0b2118f]
- Updated dependencies [71e02ff]
- Updated dependencies [d12ac84]
- Updated dependencies [28ba01f]
- Updated dependencies [5e8e243]
- Updated dependencies [4099ef2]
- Updated dependencies [8466fca]
- Updated dependencies [e3054b4]
- Updated dependencies [6a73185]
- Updated dependencies [0d2bb8d]
- Updated dependencies [bb89b2d]
- Updated dependencies [8da2b7e]
- Updated dependencies [740720c]
- Updated dependencies [6e643cc]
- Updated dependencies [9742142]
- Updated dependencies [f3a8a13]
- Updated dependencies [96b7975]
- Updated dependencies [e8b494a]
- Updated dependencies [bbc7e03]
- Updated dependencies [27895d7]
- Updated dependencies [543585d]
- Updated dependencies [7e89bc6]
- Updated dependencies [42e4096]
- Updated dependencies [a10422d]
- Updated dependencies [dcc9b07]
- Updated dependencies [1a2a8a9]
- Updated dependencies [24366ff]
- Updated dependencies [f2ef7d8]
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
- Updated dependencies [5fecc22]
- Updated dependencies [53733c1]
- Updated dependencies [6cfa758]
- Updated dependencies [4f19091]
- Updated dependencies [e377918]
- Updated dependencies [f722411]
- Updated dependencies [3b58921]
- Updated dependencies [9c283a1]
- Updated dependencies [c45dd80]
- Updated dependencies [52971ff]
- Updated dependencies [06c3e5a]
- Updated dependencies [2da2979]
- Updated dependencies [e4e3bcf]
- Updated dependencies [ad50d61]
- Updated dependencies [87c7bba]
- Updated dependencies [50bfbb8]
- Updated dependencies [f26469a]
- Updated dependencies [7501d0c]
- Updated dependencies [4ef1ea9]
- Updated dependencies [cb909d7]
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
- Updated dependencies [43916f3]
- Updated dependencies [f590f3e]
- Updated dependencies [9fa05c6]
- Updated dependencies [ed0edb1]
- Updated dependencies [a10987a]
- Updated dependencies [8f141a2]
- Updated dependencies [d24e4ab]
- Updated dependencies [fed637c]
- Updated dependencies [f77d078]
- Updated dependencies [3110de5]
- Updated dependencies [1948c5f]
- Updated dependencies [0e83fe0]
- Updated dependencies [7a7ab47]
- Updated dependencies [70f454a]
- Updated dependencies [9f84e5f]
- Updated dependencies [368deee]
- Updated dependencies [6156fdd]
- Updated dependencies [0d6589d]
- Updated dependencies [c54aa57]
- Updated dependencies [53257a5]
- Updated dependencies [03cb550]
- Updated dependencies [5f741ed]
- Updated dependencies [115d387]
- Updated dependencies [e0050ba]
- Updated dependencies [2f8e8ba]
- Updated dependencies [14f4d8f]
- Updated dependencies [fa23941]
- Updated dependencies [183ed23]
- Updated dependencies [08bf7d2]
- Updated dependencies [a56e1da]
- Updated dependencies [27ee984]
- Updated dependencies [4d4ec16]
- Updated dependencies [d763ee7]
- Updated dependencies [8018e00]
- Updated dependencies [844218f]
- Updated dependencies [8cce05b]
- Updated dependencies [0d727b7]
- Updated dependencies [ff0d1f1]
- Updated dependencies [ea1b70a]
- Updated dependencies [021524c]
- Updated dependencies [4f7d6f7]
- Updated dependencies [b848b47]
- Updated dependencies [129e637]
- Updated dependencies [dfdebfa]
- Updated dependencies [47ed85d]
- Updated dependencies [0819cab]
- Updated dependencies [97e0f93]
- Updated dependencies [c8d4b90]
- Updated dependencies [69c3dc4]
- Updated dependencies [76eea0f]
- Updated dependencies [b3d953e]
- Updated dependencies [62692b7]
- Updated dependencies [8695703]
- Updated dependencies [49c6bf3]
- Updated dependencies [4ed453d]
- Updated dependencies [81c1ae9]
- Updated dependencies [66452df]
- Updated dependencies [00dd362]
- Updated dependencies [bac4864]
- Updated dependencies [8c29b81]
- Updated dependencies [a68b475]
- Updated dependencies [c75453e]
- Updated dependencies [1e96009]
- Updated dependencies [4fb03eb]
- Updated dependencies [ff04943]
- Updated dependencies [ab91323]
- Updated dependencies [fbb62e1]
- Updated dependencies [57445a6]
- Updated dependencies [0212714]
- Updated dependencies [15d2766]
- Updated dependencies [1f3e9f6]
- Updated dependencies [305fe60]
- Updated dependencies [e91149e]
- Updated dependencies [06c1f54]
- Updated dependencies [706c8c6]
- Updated dependencies [c0dd417]
- Updated dependencies [517e415]
- Updated dependencies [0f2778c]
- Updated dependencies [6ddb97b]
- Updated dependencies [2af9729]
- Updated dependencies [adb65d1]
- Updated dependencies [e68d23b]
- Updated dependencies [fce6f78]
- Updated dependencies [f42afe7]
- Updated dependencies [f339060]
- Updated dependencies [40914bd]
- Updated dependencies [2a6f26a]
- Updated dependencies [b7dee0e]
- Updated dependencies [68250f6]
- Updated dependencies [6161010]
- Updated dependencies [875ae40]
- Updated dependencies [1de73c0]
- Updated dependencies [8316d3d]
- Updated dependencies [6cc6177]
- Updated dependencies [057cedf]
- Updated dependencies [fe0473d]
- Updated dependencies [5cf9941]
- Updated dependencies [5f34d65]
- Updated dependencies [8fe4eaf]
- Updated dependencies [84a27e7]
- Updated dependencies [7939732]
- Updated dependencies [9e6533b]
- Updated dependencies [0ad44a3]
- Updated dependencies [dbc1765]
- Updated dependencies [82a8510]
- Updated dependencies [2d18ba8]
- Updated dependencies [6361b99]
- Updated dependencies [c2f8bff]
- Updated dependencies [d58bf7a]
- Updated dependencies [68b2430]
- Updated dependencies [ffa9559]
- Updated dependencies [bbb4ad3]
- Updated dependencies [276174a]
- Updated dependencies [c279520]
- Updated dependencies [c279520]
- Updated dependencies [c385d3b]
- Updated dependencies [c3da753]
- Updated dependencies [4e10d4b]
- Updated dependencies [4111380]
- Updated dependencies [061e342]
- Updated dependencies [079edad]
- Updated dependencies [712df42]
- Updated dependencies [c2bfa3e]
- Updated dependencies [68aa1be]
- Updated dependencies [d92684a]
- Updated dependencies [3eb778d]
- Updated dependencies [c573d28]
- Updated dependencies [6e8f663]
- Updated dependencies [6e8f663]
- Updated dependencies [eb03564]
- Updated dependencies [2980483]
- Updated dependencies [1028438]
- Updated dependencies [5064289]
- Updated dependencies [67d87f3]
- Updated dependencies [8fbae19]
- Updated dependencies [e50ab8f]
- Updated dependencies [21ad7c5]
- Updated dependencies [d2caaec]
- Updated dependencies [0a3ea67]
- Updated dependencies [319b06f]
- Updated dependencies [1f97fce]
- Updated dependencies [8361dfc]
- Updated dependencies [9609c13]
- Updated dependencies [4af32b9]
- Updated dependencies [cd10d6a]
- Updated dependencies [3df181b]
- Updated dependencies [bb13a30]
- Updated dependencies [32dc5d8]
- Updated dependencies [d1139f9]
- Updated dependencies [9957484]
- Updated dependencies [ce51400]
- Updated dependencies [d528ebc]
- Updated dependencies [ccdfe62]
- Updated dependencies [7e4df28]
- Updated dependencies [eec2bc3]
- Updated dependencies [3d1de0b]
- Updated dependencies [7b90456]
- Updated dependencies [34daac1]
- Updated dependencies [03f39cc]
- Updated dependencies [887f4de]
- Updated dependencies [9603893]
- Updated dependencies [bc31d45]
- Updated dependencies [d9c5f45]
- Updated dependencies [c665d05]
- Updated dependencies [ea82c96]
- Updated dependencies [0124851]
- Updated dependencies [3fbcce2]
- Updated dependencies [28c2fe8]
- Updated dependencies [714124a]
- Updated dependencies [dee7531]
- Updated dependencies [0d68ce2]
- Updated dependencies [643519b]
- Updated dependencies [e130fd4]
- Updated dependencies [0b30bb6]
- Updated dependencies [d38006b]
- Updated dependencies [dbf6d27]
- Updated dependencies [878aebd]
- Updated dependencies [d79520c]
- Updated dependencies [84d209d]
- Updated dependencies [444dce6]
- Updated dependencies [1a3eb7f]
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
- Updated dependencies [b98173c]
- Updated dependencies [1f95c61]
- Updated dependencies [599a005]
- Updated dependencies [6a3e3ac]
- Updated dependencies [1a66d75]
- Updated dependencies [4b1be66]
- Updated dependencies [724b369]
- Updated dependencies [9743edf]
- Updated dependencies [c9ea363]
- Updated dependencies [cf90b4b]
- Updated dependencies [1b8349f]
- Updated dependencies [291563f]
- Updated dependencies [6b2e596]
- Updated dependencies [37a2151]
- Updated dependencies [f00ab66]
- Updated dependencies [05e97de]
- Updated dependencies [531d132]
- Updated dependencies [91954d3]
- Updated dependencies [31a291a]
- Updated dependencies [dee265e]
- Updated dependencies [6aa7b9f]
- Updated dependencies [bc67b32]
- Updated dependencies [d7ac4ab]
- Updated dependencies [4868231]
- Updated dependencies [801dda1]
- Updated dependencies [9e6a192]
- Updated dependencies [bbc6411]
- Updated dependencies [c335a23]
- Updated dependencies [64188fb]
- Updated dependencies [3787cb6]
- Updated dependencies [526d87e]
- Updated dependencies [8f241d4]
- Updated dependencies [91d5e9b]
- Updated dependencies [09a1d7b]
- Updated dependencies [4494911]
- Updated dependencies [6477f39]
- Updated dependencies [0b9a11b]
- Updated dependencies [e57fb78]
- Updated dependencies [d582996]
- Updated dependencies [44cf0fc]
- Updated dependencies [e15e96e]
- Updated dependencies [4b7826d]
- Updated dependencies [9cd8e52]
- Updated dependencies [c8bfac1]
- Updated dependencies [f61773f]
- Updated dependencies [d11b7fd]
- Updated dependencies [1177710]
- Updated dependencies [789893a]
- Updated dependencies [8d081ed]
- Updated dependencies [259cc46]
- Updated dependencies [fcfe54b]
- Updated dependencies [b92c9b8]
- Updated dependencies [c0724ea]
- Updated dependencies [347998b]
- Updated dependencies [5796b9b]
- Updated dependencies [fb26c1c]
- Updated dependencies [9979315]
- Updated dependencies [6e9dd28]
- Updated dependencies [73bb48c]
- Updated dependencies [22d5eee]
- Updated dependencies [538565c]
- Updated dependencies [7642f26]
- Updated dependencies [1224c54]
- Updated dependencies [b88d069]
- Updated dependencies [2affdcd]
- Updated dependencies [cadf919]
- Updated dependencies [715cb7f]
- Updated dependencies [0632f7e]
- Updated dependencies [7017e4e]
- Updated dependencies [8e8b136]
- Updated dependencies [38dc0b5]
- Updated dependencies [40bc109]
- Updated dependencies [c5e4900]
- Updated dependencies [aa37e2d]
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
- Updated dependencies [5b66451]
- Updated dependencies [6eb313c]
- Updated dependencies [04bd17a]
- Updated dependencies [e4ac351]
- Updated dependencies [4e8b349]
- Updated dependencies [39f28e8]
- Updated dependencies [a7886d3]
- Updated dependencies [7b7b4c0]
- Updated dependencies [cfcbd0b]
- Updated dependencies [81c37c2]
- Updated dependencies [9804d81]
- Updated dependencies [af545ea]
- Updated dependencies [d4e6020]
- Updated dependencies [296c0e9]
- Updated dependencies [cf4d9b2]
- Updated dependencies [784e769]
- Updated dependencies [3dbe4fe]
- Updated dependencies [a660413]
- Updated dependencies [57bffa6]
- Updated dependencies [cf323ff]
- Updated dependencies [dcf643a]
- Updated dependencies [59afb6c]
- Updated dependencies [af29db1]
- Updated dependencies [48f8bd4]
- Updated dependencies [c39a23b]
- Updated dependencies [3fd287b]
- Updated dependencies [c0f7d0e]
- Updated dependencies [b4077a5]
- Updated dependencies [6642e7a]
- Updated dependencies [58c5982]
- Updated dependencies [92fef93]
- Updated dependencies [809c0d5]
- Updated dependencies [0ef4264]
- Updated dependencies [727ac98]
- Updated dependencies [5e48ee7]
- Updated dependencies [01e2725]
- Updated dependencies [b89f1b5]
- Updated dependencies [da7c559]
- Updated dependencies [e8740c5]
- Updated dependencies [5baf187]
- Updated dependencies [3aa008d]
- Updated dependencies [57357ab]
- Updated dependencies [04eba3d]
- Updated dependencies [7d3b8d6]
- Updated dependencies [15f8357]
- Updated dependencies [378c955]
- Updated dependencies [56fa31b]
- Updated dependencies [0defe10]
- Updated dependencies [5fbb899]
- Updated dependencies [425b0ab]
- Updated dependencies [5315599]
- Updated dependencies [39e9a82]
- Updated dependencies [9c5fb3e]
- Updated dependencies [abb5449]
- Updated dependencies [d280de9]
  - @object-ui/i18n@19.0.0
  - @object-ui/plugin-detail@19.0.0
  - @object-ui/fields@19.0.0
  - @object-ui/types@19.0.0
  - @object-ui/core@19.0.0
  - @object-ui/components@19.0.0
  - @object-ui/react@19.0.0
  - @object-ui/permissions@19.0.0

## 18.6.0

### Patch Changes

- Updated dependencies [e53e02e]
- Updated dependencies [0e2ead3]
- Updated dependencies [ffa6db1]
- Updated dependencies [c493adb]
- Updated dependencies [84e6bbb]
- Updated dependencies [3372da0]
- Updated dependencies [b019048]
- Updated dependencies [b005638]
- Updated dependencies [a78781a]
- Updated dependencies [1078c73]
- Updated dependencies [39fa82b]
- Updated dependencies [b4eea88]
- Updated dependencies [adccc24]
- Updated dependencies [8436f67]
- Updated dependencies [4c0cf65]
- Updated dependencies [31eb2ae]
- Updated dependencies [2c296cf]
- Updated dependencies [5a75579]
- Updated dependencies [6a7403b]
- Updated dependencies [04e7b90]
- Updated dependencies [3b1307e]
- Updated dependencies [842637a]
- Updated dependencies [227ae36]
- Updated dependencies [dc54c60]
- Updated dependencies [a8e794f]
- Updated dependencies [d57d6ee]
- Updated dependencies [bdd5176]
- Updated dependencies [2b267b7]
- Updated dependencies [046c224]
- Updated dependencies [4240719]
- Updated dependencies [518baca]
- Updated dependencies [066177b]
- Updated dependencies [6c7d730]
- Updated dependencies [646b13e]
- Updated dependencies [b86331d]
- Updated dependencies [e2d3514]
- Updated dependencies [e95210d]
- Updated dependencies [26cab15]
- Updated dependencies [0d0a088]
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
- Updated dependencies [d83a275]
- Updated dependencies [e47c1cb]
- Updated dependencies [758bbe7]
- Updated dependencies [aa5a7d0]
- Updated dependencies [9c70c16]
- Updated dependencies [81ea504]
- Updated dependencies [c81f498]
- Updated dependencies [4bdbdac]
- Updated dependencies [3bbda33]
- Updated dependencies [d656d62]
- Updated dependencies [6c1f9b3]
- Updated dependencies [e05445e]
- Updated dependencies [90f2b1c]
- Updated dependencies [0584eb5]
- Updated dependencies [ab44198]
- Updated dependencies [94c9491]
- Updated dependencies [fff0ad0]
- Updated dependencies [65ec3c5]
- Updated dependencies [4aeeca5]
- Updated dependencies [aa0fde3]
- Updated dependencies [421f180]
- Updated dependencies [2fcc9cf]
- Updated dependencies [7b7272f]
- Updated dependencies [cb7d514]
- Updated dependencies [97cd541]
- Updated dependencies [2487242]
- Updated dependencies [4443014]
- Updated dependencies [343c49c]
- Updated dependencies [6d2db1d]
- Updated dependencies [db1a05c]
- Updated dependencies [d4b2a75]
- Updated dependencies [3c535ee]
- Updated dependencies [59defa0]
  - @object-ui/i18n@18.6.0
  - @object-ui/core@18.6.0
  - @object-ui/types@18.6.0
  - @object-ui/components@18.6.0
  - @object-ui/plugin-detail@18.6.0
  - @object-ui/fields@18.6.0
  - @object-ui/permissions@18.6.0
  - @object-ui/react@18.6.0

## 18.5.0

### Patch Changes

- bea3328: fix(plugin-grid, plugin-list, plugin-kanban, app-shell): cards whose click opens nothing no longer look clickable, and a view authored `navigation: { mode: 'none' }` opens no record on a Cmd/Ctrl or middle click
  
  Clause-②: yes (widening) — `ObjectGalleryProps` (published by `@object-ui/plugin-list`) and `ObjectKanbanComponentProps` (published by `@object-ui/plugin-kanban`) each gain one optional prop, `rowOpensRecord?: boolean`, the name `ObjectGridComponentProps` and `ListViewProps` already carry. Absent, every card renders as before. Nothing is removed or narrowed.
  Metadata-protocol: none
  
  **Cards that open nothing.** A list's rows open nothing when its view is authored `navigation: { mode: 'none' }`, or when its object's data API serves no single-record read (a list-only object). The grid already drew such rows plain on a desktop; its phone cards, the gallery's cards and the board's cards still drew a pointer and a hover lift, so a tap that did nothing looked like a broken page. `ListView` now hands its `rowOpensRecord` to the gallery and the board as well as the grid, and none of these faces draws a pointer or a hover lift for a card that opens nothing. A board card the reader may not drag is no control at all: no `button` role, no tab stop, no Enter/Space activation and no title hover. A board card the reader may drag keeps its grab cursor and its drag semantics. Card actions (the phone card's "⋮") stay, and the click still reaches the host.
  
  **No new tab on an authored `none`.** On the Console's object list a Cmd/Ctrl-click or a middle click on a row of a view authored `navigation: { mode: 'none' }` opened the record in a new tab, though the view declares no navigation. It now opens nothing, like a plain click. This supersedes the sentence in the `33317-row-opens-nothing-plain` note that says such a click "still opens the record in a new tab, as before". Rows that open a drawer or a page still open a new tab on a Cmd/Ctrl or middle click.
- Updated dependencies [f530d25]
- Updated dependencies [f5121e8]
- Updated dependencies [82838e8]
- Updated dependencies [ba32e79]
- Updated dependencies [8ed2b89]
- Updated dependencies [a9da547]
- Updated dependencies [4c32b96]
- Updated dependencies [12d090d]
- Updated dependencies [4dbcbdd]
- Updated dependencies [d574341]
- Updated dependencies [de476f1]
- Updated dependencies [159dbe3]
- Updated dependencies [020ce3d]
- Updated dependencies [6446935]
- Updated dependencies [f06f064]
- Updated dependencies [5604aeb]
- Updated dependencies [f64c0f9]
  - @object-ui/i18n@18.5.0
  - @object-ui/fields@18.5.0
  - @object-ui/components@18.5.0
  - @object-ui/plugin-detail@18.5.0
  - @object-ui/react@18.5.0
  - @object-ui/core@18.5.0
  - @object-ui/permissions@18.5.0
  - @object-ui/types@18.5.0

## 18.4.0

### Patch Changes

- c580081: fix(ui): the console form page Edit, the kanban drop prompt and the Edit wizard judge a field's `requiredWhen` as the engine does, a transition gate against the stored record
  
  Clause-②: no
  Metadata-protocol: none
  
  - **`@object-ui/console` form page (`/forms/:name?recordId=`):** an Edit no longer refuses a record that already sits inside a `requiredWhen` gate without the value (for example a contract activated before its signed-copy rule existed). The field shows no required marker there, and an unrelated edit saves, as REST `PATCH` already accepts. Still refused: the edit that moves a record into the gate without the value, and clearing the value of a record that held it. A create form enforces as before.
  - **`@object-ui/plugin-kanban` drop prompt:** dropping a card no longer asks for a field the engine lets rest. A record already inside the gate without the value moves between columns with no dialog; a drop that moves a compliant record into the gate still asks for the value first.
  - **`@object-ui/plugin-form` Edit wizard:** the final submit's cross-step check no longer refuses a record that already sits inside a `requiredWhen` gate without the value; it asks `requiredWhenRestsOnStoredRecord` about the record as first read. The record reaches only that stored-record check, so a `visibleWhen` reading `previous` is still unevaluable at that check, as before. Moving a compliant record into the gate is still refused, and a Create wizard enforces as before.
  
  All three read the stored-record verdict `resolveFieldRuleState` already returns (`requiredWhenAtRest`, or its exported check `requiredWhenRestsOnStoredRecord`); no second rule.
- 4ccd790: Clause-②: no
  Metadata-protocol: none
  
  A kanban card move refused because the object's external datasource does not admit writes (`403 EXTERNAL_WRITE_FORBIDDEN`, ADR-0015) now says the table is read-only (`form.readOnlyExternalSource`) instead of "You are not authorized to perform this action.", which sent administrators looking through permission sets that can never unlock the table. The read-only check runs after an author-marked `userMessage` and before the permission check, the order the other write doors use; every other 403 keeps today's text.
- 708922f: Clause-②: no
  Metadata-protocol: none
  
  A kanban lane no longer reads `0` before its records have arrived. Every lane header that writes a count (the flat board's badge, the swimlane layout's column titles and lane rows) shows a small pending marker instead until the board's records settle, and the lane carries `aria-busy` meanwhile; the lane total waits the same way. Before this, a board opened right after publish under a list view showed the list's footer 「12 条记录」 over lanes reading 0 / 0 / 0 / 0 for as long as its lane queries were in flight. A lane that really holds nothing still reads `0` once its query answers. The signal is the one the board's "No cards" state already waits on (objectui#8827); no new string.
- Updated dependencies [96b5dab]
- Updated dependencies [7da99b7]
- Updated dependencies [85d9264]
- Updated dependencies [3214615]
- Updated dependencies [d0512c2]
- Updated dependencies [4261169]
- Updated dependencies [8b90442]
- Updated dependencies [8fefefd]
- Updated dependencies [ffeda13]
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
- Updated dependencies [1e6f542]
- Updated dependencies [b379262]
- Updated dependencies [7945a3b]
- Updated dependencies [c2be734]
- Updated dependencies [6e68d8f]
- Updated dependencies [3461420]
- Updated dependencies [9049be2]
- Updated dependencies [a52761f]
- Updated dependencies [6db9198]
- Updated dependencies [df4c06e]
- Updated dependencies [f68b47c]
- Updated dependencies [f0ad1f7]
- Updated dependencies [03be565]
- Updated dependencies [7e9fa4b]
- Updated dependencies [bc8945f]
- Updated dependencies [42afac7]
- Updated dependencies [a9fb14b]
- Updated dependencies [6f095b9]
- Updated dependencies [5f80129]
- Updated dependencies [0c7e95a]
- Updated dependencies [c1240a3]
- Updated dependencies [5fa9375]
- Updated dependencies [aa57c76]
- Updated dependencies [c8e6d38]
- Updated dependencies [d99cd3b]
- Updated dependencies [b6caa14]
- Updated dependencies [a77c2e9]
- Updated dependencies [ff3f83b]
- Updated dependencies [ea5807e]
- Updated dependencies [4128213]
- Updated dependencies [d3f23d2]
- Updated dependencies [ff12aed]
- Updated dependencies [6c48d48]
- Updated dependencies [bff5ba2]
- Updated dependencies [31260ca]
- Updated dependencies [ef2ad31]
- Updated dependencies [18870c9]
- Updated dependencies [fa9c0aa]
- Updated dependencies [5174603]
- Updated dependencies [f6faf75]
- Updated dependencies [fd749a4]
- Updated dependencies [6a8f415]
- Updated dependencies [56cac5e]
- Updated dependencies [f5aaa0b]
- Updated dependencies [77c203a]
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
- Updated dependencies [cd7f785]
- Updated dependencies [7b10a30]
- Updated dependencies [8b0fbb8]
- Updated dependencies [ad2393f]
- Updated dependencies [5bca14f]
- Updated dependencies [a058413]
- Updated dependencies [062236c]
- Updated dependencies [d996c38]
- Updated dependencies [47c457b]
- Updated dependencies [5268f50]
- Updated dependencies [5268f50]
- Updated dependencies [7b2e557]
- Updated dependencies [115a43a]
- Updated dependencies [c1da957]
- Updated dependencies [b631573]
- Updated dependencies [78d4fe9]
- Updated dependencies [78eb352]
- Updated dependencies [a0b40f2]
- Updated dependencies [6ddf827]
- Updated dependencies [d9d3eb7]
- Updated dependencies [2ce2646]
- Updated dependencies [bd1b768]
- Updated dependencies [0f920b9]
- Updated dependencies [1c66988]
- Updated dependencies [584f7b8]
- Updated dependencies [065bba7]
- Updated dependencies [d8d0791]
- Updated dependencies [66b17a3]
- Updated dependencies [f5e23e2]
- Updated dependencies [3f61e4f]
- Updated dependencies [51992df]
- Updated dependencies [1f37085]
- Updated dependencies [534a287]
- Updated dependencies [9a63ecb]
- Updated dependencies [eff90af]
- Updated dependencies [ce965cf]
- Updated dependencies [f88ca70]
- Updated dependencies [f67f3b3]
- Updated dependencies [1ff1d45]
- Updated dependencies [2c6b936]
- Updated dependencies [46ec2ec]
- Updated dependencies [e728d7a]
- Updated dependencies [6be71ab]
- Updated dependencies [3224545]
- Updated dependencies [3684d18]
- Updated dependencies [ac8fede]
- Updated dependencies [60996d4]
- Updated dependencies [2715a09]
- Updated dependencies [6180c87]
- Updated dependencies [52ffd5a]
- Updated dependencies [f6b8985]
- Updated dependencies [94019a6]
- Updated dependencies [60f8149]
- Updated dependencies [f75466c]
- Updated dependencies [a127a45]
- Updated dependencies [49bc3be]
- Updated dependencies [36b216b]
- Updated dependencies [0a81d2a]
- Updated dependencies [cc8c4b0]
- Updated dependencies [33c3b5e]
- Updated dependencies [4820ea2]
- Updated dependencies [4d9ac62]
- Updated dependencies [c04aa29]
- Updated dependencies [c4b6160]
- Updated dependencies [8a3eeef]
- Updated dependencies [ee230a2]
- Updated dependencies [967822a]
- Updated dependencies [fa1134c]
- Updated dependencies [386891e]
- Updated dependencies [d094752]
- Updated dependencies [6aa95dc]
- Updated dependencies [6cde924]
- Updated dependencies [5fb79bc]
- Updated dependencies [5b1fe45]
- Updated dependencies [28af544]
- Updated dependencies [1a6c330]
- Updated dependencies [8ce5827]
- Updated dependencies [5c0f113]
- Updated dependencies [b232220]
- Updated dependencies [f84205b]
- Updated dependencies [d0fbe11]
- Updated dependencies [eca7cd2]
- Updated dependencies [cf4b9bf]
- Updated dependencies [614e831]
- Updated dependencies [767f110]
- Updated dependencies [341448e]
- Updated dependencies [6303e74]
- Updated dependencies [136eba4]
- Updated dependencies [8a0516c]
- Updated dependencies [b463ec6]
  - @object-ui/components@18.4.0
  - @object-ui/core@18.4.0
  - @object-ui/fields@18.4.0
  - @object-ui/plugin-detail@18.4.0
  - @object-ui/react@18.4.0
  - @object-ui/types@18.4.0
  - @object-ui/i18n@18.4.0
  - @object-ui/permissions@18.4.0

## 18.3.0

### Minor Changes

- 17b5152: feat(spec,ui)!: a record opens one way per object — `navigation.mode` keeps `drawer` (now the default), `page`, `new_window` and `none`; `modal`, `split` and `popover` are retired, and a list page's `recordAction` drops `modal`
  
  Clause-②: no (narrowing)
  
  Metadata-protocol: narrowed (`navigation.mode` refuses `modal`, `split` and `popover`; `interfaceConfig.recordAction` refuses `modal`; an omitted `navigation.mode` defaults to `drawer` instead of `page`)
  
  <!-- adr-0087: registered navigation-mode-overlay-values-removed, ui-record-open-overlay-modes-retired -->
  
  **BREAKING** accept-set narrowing and default change on the record-open surface (`@objectstack/spec`), with the console following it in the same release.
  
  The model, ruled by the maintainer: an object has one default way to open a record — the drawer, which expands to the full page (the same record page at two widths) — and `page` only for an object that declares it. A centred dialog and a popover were extra surfaces for the same record, and the side-by-side pane is each reader's own choice, not something an author fixes for every reader.
  
  - **FROM → TO.** `navigation.mode: 'modal'`, `'split'` or `'popover'` (on a list view, an object's `listViews` entry, or a page list block: `list-view`, `object-grid`, `object-kanban`, `object-calendar`, `object-map`, `object-gantt`, `object-tree`, `object-timeline`) → delete the value; the block takes the `drawer` default. `interfaceConfig.recordAction: 'modal'` → delete the value; the default is `drawer`. Declare `page` only for an object whose record should open as a full page.
  - **The one-line fix.** Delete the retired value. `os migrate meta --from 17` lists the edit for existing sources, and `--write` applies it. A stored `sys_metadata` row is converted when it is read (the `navigation-mode-overlay-values-removed` conversion), so a view saved from Studio with one of the three values keeps loading and opens the drawer.
  - **What the parse says.** Each retired value is refused by name with its prescription, for example "`navigation.mode: 'modal'` was removed in @objectstack/spec 18.3.0 (ADR-0087 D2) — …", at `defineStack` as `STACK_SCHEMA_INVALID` / 422. TypeScript rejects each at a `NavigationMode` position. A misspelt mode keeps zod's own message.
  - **The default.** A navigation block written without `mode` parses to `drawer` (it parsed to `page`). The console never honoured that `page` for a list with no navigation block, because it guessed the surface from the object's field count; that guess is retired too. A list of an object with no authored navigation opens a clicked record in the drawer, whatever its field count, and a mobile viewport still pages. An artifact or stored row that a released toolchain parsed carries the old `page` written out and keeps opening as a full page; delete it to take the drawer.
  - **The split pane.** It is now a reader's preference, read by the console's object page from the browser (`os:record-open-mode`, `drawer` or `split`, default `drawer`). It applies only to a record that opens in the drawer; an object or view that declares `page` keeps its declaration.
  
  The console (`@object-ui/*`): `useNavigationOverlay` defaults a block without `mode` to `drawer` and treats `drawer` as the one overlay mode. `NavigationOverlay` keeps the drawer face and the split face the console's object page draws from the preference; its `modal` and `popover` faces, the `popoverTrigger` / `popoverAnchorRef` props and the `useOverlayAnchor` export are removed, because no caller can reach them. The grid, kanban, calendar, gantt and tree renderers drop their `split` and `popover` plumbing. The registered `object-view` renderer opens records in the drawer (a page on a mobile viewport) instead of paging a field-heavy object. The Studio list-view inspector offers the four live modes, and the list page's `recordAction` the three live values.
  
  Migration for code that imported the removed component API: drop `popoverAnchorRef` / `popoverTrigger` from a `NavigationOverlay` call and any `useOverlayAnchor()` call; pass `mode="split"` with `mainContent` for a side-by-side pane.

### Patch Changes

- 4daad78: docs: the README's Contributing Guide and Roadmap links point at the ObjectStack repository (objectstack#26080)
  
  Every package README linked its "Contributing Guide" and "Roadmap" to `CONTRIBUTING.md` and `ROADMAP.md` in the archived `objectstack-ai/objectui` repository. Those documents now live at the root of `objectstack-ai/objectstack`, which is where the links point; the `@object-ui/console` README's roadmap links move there too. No code, export or behaviour changes.
  
  Clause-②: no
  Metadata-protocol: none
- 94bab5a: fix(ui): the stage path and the kanban lay a select's options out by their declared lifecycle `kind` (#26612)
  
  Clause-②: no
  Metadata-protocol: none
  
  A select option may declare `kind: 'open' | 'won' | 'lost'` (`SelectOption.kind` in `@objectstack/spec`). Two readers now follow it instead of the option order or the value's spelling.
  
  - **`record:path`.** Once the status field declares a kind on any option, an option without one reads as `open`, the spec's rule for an absent kind, and is never classified from a `closed_won` / `closed_lost` spelling. The stages are laid out by kind: the open options as the steps in their authored order, then every won option as the forward terminus, then the lost options apart from the rail. A lost option authored mid-list no longer pulls the options after it into the lost group. A field that declares no kind keeps the spelling fallback and its positional layout as before, and a dev build now warns once, naming the object, the field and the stages it guessed.
  - **Kanban.** Lanes the board derives from the lane field's options run open → won → lost when the field declares a kind, each class in its authored order, and every lost lane starts collapsed: a spine with its card count that the viewer can open. Authored `columns` and fields that declare no kind keep their order; the board guesses nothing from spelling.
- ec66ac0: fix(plugin-kanban): a lane that refuses the dragged card now says why
  
  Clause-②: no
  Metadata-protocol: none
  
  While a card is dragged, a lane the board's drop gate closes was dimmed and `aria-disabled` with nothing saying why. It now carries the reason as its `title` (a pointer user's tooltip) and as the text its `aria-describedby` names (assistive tech). An open lane carries neither, and the reason leaves with the drag. The swimlane layout's cells carry it the same way.
  
  - **`object-kanban`.** The reason is the `message` of each blocking `state_machine` rule on the grouped field that refuses the move, the sentence the server's refusal of the same move carries. A rule the gate ignores (warning-only, inactive, insert-only, or silent on the card's value) is never named; several closing rules join their messages.
  - **Hosts of the board.** `KanbanBoardProps` gains an optional `dropBlockedReason(fromColumnId, toColumnId)` beside `canDropCard`. A host that answers nothing, or passes no function, gets the new `kanban.dropBlocked` sentence ("A card in To Do cannot be moved to Done.") with the two column titles, in all ten language packs.
- ae16687: fix(spec): `translateObject` serves `validations[].message` in the reader's language
  
  Clause-②: no
  Metadata-protocol: none
  
  Under a translated locale, the server's refusal of a write that breaks a validation rule carried the translated message, while `GET /api/v1/meta/object` served the same rule's authored message. A client explaining a rule from the served object, such as the board's tooltip on a lane a rule closes, showed one sentence in the authoring language and the refusal of the same move another, in the reader's.
  
  `translateObject` now overlays each rule's `message` from `objects.OBJECT._validations.RULE.message`, the key the rule evaluator refuses a write with (`objectValidationMessageKey`). It walks the same locale chain as the other overlays, and a `conditional` rule's branches are translated by their own names. A rule the bundle has no message for, or one with no name, keeps its authored message, as the refusal does. Field, action and list-view translations are unchanged.
  
  `@object-ui/plugin-kanban`: a source comment on the closed-lane tooltip now says the served message is translated. No behaviour change.
- 7587fd4: docs(ui): package homepages and README links point at objectstack.ai/docs; objectui.org is retired
  
  Clause-②: no
  Metadata-protocol: none
  
  The ObjectUI documentation site at objectui.org is retired. Its pages now live in the ObjectStack docs, mostly under [User Interface](https://objectstack.ai/docs/frontend). Every `@object-ui/*` package's `homepage` and README links now go to the matching page there, and the old objectui.org addresses answer with a permanent redirect to the same page. The `description` fields spell the product name "ObjectUI". The `@objectstack/skills` bundle's ObjectUI skill links to the same pages. Nothing else changes in what these packages ship.
- 7af2145: fix(plugin-kanban, plugin-gantt): a phone kanban opens on its first column that holds a card, and a narrow gantt bar shows its title beside the bar
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Kanban.** At phone width the board shows one column at a time, so a pipeline whose first stages were empty opened on an empty column. On its first settled load the board now brings the first column that holds a card into view. The column order does not change, a board whose first column holds a card opens as before, and a column already in view is never scrolled to. The board never moves after the viewer touches, swipes, scrolls or types on it. Swimlane boards are unchanged.
  - **Gantt.** A bar too narrow to show its title (a week or month bar on a phone, 18 to 63px wide) drew an ellipsis or nothing. It now draws the whole title beside its end. A bar with room keeps its title inside, cut with an ellipsis as before. This applies to task bars and summary bars; milestones and the PNG/PDF export are unchanged.
- 755794f: feat(console): on a grouped list or a kanban board, the record pane's counter and ↓ ↑ step within the opened record's group or lane, and the counter's tooltip names it
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A record opened from a grouped list (a contact list grouped by account) or from a board drew no 「3 / 21」 counter and no ↓ ↑ in its pane, so stepping to the next record meant closing the pane and clicking the next row. Now:
  
  - **The pane steps within the group.** The counter counts the rows of the opened record's group (a board: its lane), ↓ ↑ step through them in the order the list draws them, and the last row of a group has no ↓. The counter's tooltip names the group — 「Acme Corporation 中第 1 条，共 3 条」 — where an ungrouped list's names the view. A nested group is named by its path of headings. The record page opened from the row's ↗ steps the same way.
  - **Shown rows only.** A collapsed group or lane draws no rows and is not stepped through; a server-grouped group steps through the page of it on screen.
  - **An ungrouped list is unchanged**: its counter and tooltip are as before.
  
  Host channels, never authoring keys: `ObjectGrid` and `ObjectKanban` gain an optional `onRowGroupsChange` prop that reports the open groups (lanes) with their headings and rows (`ObjectGridRowGroup`, `KanbanLaneRows`), and `ListView`'s `onRowsChange` gains an optional second argument, `groups` (`ListViewRowGroup`), on a grouped grid and a board.
- Updated dependencies [2302b92]
- Updated dependencies [3e195be]
- Updated dependencies [7990fb0]
- Updated dependencies [3bfb357]
- Updated dependencies [f486e9c]
- Updated dependencies [3eeb81d]
- Updated dependencies [8a12a17]
- Updated dependencies [4d8095b]
- Updated dependencies [8a12a17]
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
- Updated dependencies [b3f7344]
- Updated dependencies [b53322d]
- Updated dependencies [28804e8]
- Updated dependencies [c8ed4c9]
- Updated dependencies [9f181af]
- Updated dependencies [2dd332d]
- Updated dependencies [a89074a]
- Updated dependencies [319d6fa]
- Updated dependencies [47b6392]
- Updated dependencies [d31329f]
- Updated dependencies [8222fa8]
- Updated dependencies [785a7c3]
- Updated dependencies [6866e2e]
- Updated dependencies [6866e2e]
- Updated dependencies [a90163d]
- Updated dependencies [94bab5a]
- Updated dependencies [dc9d1ff]
- Updated dependencies [74db43e]
- Updated dependencies [a20824f]
- Updated dependencies [eab4bba]
- Updated dependencies [bd504f5]
- Updated dependencies [38490db]
- Updated dependencies [a122269]
- Updated dependencies [74801d1]
- Updated dependencies [17b5152]
- Updated dependencies [0d07de2]
- Updated dependencies [34c2407]
- Updated dependencies [7414fc8]
- Updated dependencies [031d97a]
- Updated dependencies [da46b2a]
- Updated dependencies [aeb9cf0]
- Updated dependencies [e1bfde3]
- Updated dependencies [fc92c62]
- Updated dependencies [e9e344a]
- Updated dependencies [5ec398d]
- Updated dependencies [a8ee8a2]
- Updated dependencies [ee2aaf0]
- Updated dependencies [7eb613c]
- Updated dependencies [1986d25]
- Updated dependencies [fbe344b]
- Updated dependencies [8074feb]
- Updated dependencies [39fd5fb]
- Updated dependencies [4049efa]
- Updated dependencies [2d05cd4]
- Updated dependencies [5866877]
- Updated dependencies [ff648d7]
- Updated dependencies [27e4d65]
- Updated dependencies [2fe4a74]
- Updated dependencies [6aba7cb]
- Updated dependencies [0892156]
- Updated dependencies [d7df639]
- Updated dependencies [79ed6f7]
- Updated dependencies [0fb0dda]
- Updated dependencies [69df290]
- Updated dependencies [9dacccf]
- Updated dependencies [6dbff8e]
- Updated dependencies [829fcf2]
- Updated dependencies [fd73f2b]
- Updated dependencies [eef8373]
- Updated dependencies [8243694]
- Updated dependencies [2140821]
- Updated dependencies [ee29ac3]
- Updated dependencies [ec66ac0]
- Updated dependencies [b5e4ce6]
- Updated dependencies [7587fd4]
- Updated dependencies [2594f5b]
- Updated dependencies [2655ebd]
- Updated dependencies [48bffe3]
- Updated dependencies [a33fce2]
- Updated dependencies [8d79bbd]
- Updated dependencies [1e8e529]
- Updated dependencies [4145210]
- Updated dependencies [1ed3360]
- Updated dependencies [0c8c27e]
- Updated dependencies [273137d]
- Updated dependencies [9c51314]
- Updated dependencies [16d151b]
- Updated dependencies [10755db]
- Updated dependencies [ad3a640]
- Updated dependencies [f0857d2]
- Updated dependencies [6b125a7]
- Updated dependencies [49a078e]
- Updated dependencies [062a232]
- Updated dependencies [7f80732]
- Updated dependencies [d770b15]
- Updated dependencies [ad2c286]
- Updated dependencies [9462d8a]
- Updated dependencies [b223072]
- Updated dependencies [e199adf]
- Updated dependencies [ddbd08e]
- Updated dependencies [7614f8f]
- Updated dependencies [359e935]
- Updated dependencies [5b17215]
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
- Updated dependencies [69991ff]
- Updated dependencies [9ab75ee]
- Updated dependencies [144702c]
- Updated dependencies [9324232]
- Updated dependencies [0561a98]
- Updated dependencies [4278c3b]
- Updated dependencies [e35db83]
- Updated dependencies [50d05cb]
- Updated dependencies [af6ca00]
- Updated dependencies [0ac6dab]
- Updated dependencies [9e4f1cf]
- Updated dependencies [5da3a8c]
- Updated dependencies [ea74ebf]
- Updated dependencies [75ecaf4]
- Updated dependencies [f40b777]
- Updated dependencies [d07e8d1]
- Updated dependencies [637cfc6]
- Updated dependencies [72b08ee]
- Updated dependencies [3d2da4f]
- Updated dependencies [ad030d8]
- Updated dependencies [bf74607]
- Updated dependencies [bf74607]
- Updated dependencies [3d2da4f]
- Updated dependencies [55a1feb]
- Updated dependencies [bf658d1]
- Updated dependencies [bf658d1]
- Updated dependencies [a7af1c1]
- Updated dependencies [022e2d0]
- Updated dependencies [c1b52de]
- Updated dependencies [277275a]
- Updated dependencies [8a1f467]
- Updated dependencies [2f2c6b9]
- Updated dependencies [5c083e8]
- Updated dependencies [a5d7098]
- Updated dependencies [0027c4a]
- Updated dependencies [c5d51f0]
- Updated dependencies [946395d]
- Updated dependencies [d3b0a40]
- Updated dependencies [5e1342a]
- Updated dependencies [fec60e0]
- Updated dependencies [c4cb5ec]
- Updated dependencies [c0f9fdb]
- Updated dependencies [2e20454]
- Updated dependencies [88d6020]
- Updated dependencies [b339465]
- Updated dependencies [e15a87c]
- Updated dependencies [25b8ef3]
- Updated dependencies [4799600]
- Updated dependencies [13d85bb]
- Updated dependencies [a7bdac4]
- Updated dependencies [916531a]
- Updated dependencies [7e3822c]
- Updated dependencies [f91ab5a]
- Updated dependencies [3ba5206]
- Updated dependencies [9f13ee8]
- Updated dependencies [fc5d509]
- Updated dependencies [71de060]
- Updated dependencies [0afb1b2]
- Updated dependencies [86dc686]
- Updated dependencies [aaa5c1d]
- Updated dependencies [bed8306]
- Updated dependencies [91e4652]
- Updated dependencies [ef777b8]
- Updated dependencies [be25e2d]
- Updated dependencies [85a1b9d]
- Updated dependencies [ba5c754]
- Updated dependencies [be646ed]
- Updated dependencies [0fd2d08]
- Updated dependencies [69c39b1]
- Updated dependencies [488b3ed]
- Updated dependencies [501c864]
- Updated dependencies [7eda096]
- Updated dependencies [ea1751b]
- Updated dependencies [b1e1dcf]
- Updated dependencies [700ec85]
- Updated dependencies [9da2f4b]
- Updated dependencies [9eaa209]
- Updated dependencies [ac09e7b]
- Updated dependencies [768ec4b]
- Updated dependencies [4bc963c]
- Updated dependencies [a8d2fd7]
- Updated dependencies [61de599]
- Updated dependencies [bede9de]
- Updated dependencies [044d201]
- Updated dependencies [82b29fe]
- Updated dependencies [310cb96]
- Updated dependencies [e7a6cc7]
- Updated dependencies [8c3f9d9]
- Updated dependencies [69dfac0]
- Updated dependencies [4d278c9]
- Updated dependencies [76bf6c5]
- Updated dependencies [d5da45b]
- Updated dependencies [3694d3b]
- Updated dependencies [d62d973]
- Updated dependencies [5e879ea]
- Updated dependencies [1404938]
- Updated dependencies [9182ff6]
- Updated dependencies [272fec0]
- Updated dependencies [693e100]
- Updated dependencies [7253344]
- Updated dependencies [da6f0ce]
- Updated dependencies [7fa9873]
- Updated dependencies [0aaad18]
- Updated dependencies [67103cc]
- Updated dependencies [d3175d5]
- Updated dependencies [70aa4c7]
- Updated dependencies [794e71c]
- Updated dependencies [3e05ed1]
- Updated dependencies [839aae5]
- Updated dependencies [a364093]
- Updated dependencies [8bb2417]
- Updated dependencies [946a173]
- Updated dependencies [c88467d]
- Updated dependencies [2ac698b]
- Updated dependencies [462b4f9]
- Updated dependencies [474b40e]
- Updated dependencies [b889c40]
- Updated dependencies [0be247c]
- Updated dependencies [6ada509]
- Updated dependencies [ea150b7]
- Updated dependencies [636432c]
- Updated dependencies [8c93af7]
- Updated dependencies [bbfccbd]
- Updated dependencies [1e4841a]
- Updated dependencies [85ea12f]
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
- Updated dependencies [f2bf293]
- Updated dependencies [32b9c6b]
- Updated dependencies [18a7f60]
- Updated dependencies [5780fa4]
- Updated dependencies [4e0ff3e]
- Updated dependencies [e5a24dd]
- Updated dependencies [c268b72]
- Updated dependencies [2f380dd]
- Updated dependencies [28d0dbb]
- Updated dependencies [5651647]
- Updated dependencies [ec2f5d5]
- Updated dependencies [86d36e9]
- Updated dependencies [6903c93]
- Updated dependencies [3ab9136]
- Updated dependencies [cd65eb7]
- Updated dependencies [3482f3d]
- Updated dependencies [9dd93d0]
- Updated dependencies [0b2b309]
- Updated dependencies [b824a66]
- Updated dependencies [10e4a77]
- Updated dependencies [7f328cd]
- Updated dependencies [69dbb3c]
- Updated dependencies [e9e31e9]
- Updated dependencies [aeeb13f]
- Updated dependencies [4985dde]
- Updated dependencies [a7e6e07]
- Updated dependencies [b62463f]
- Updated dependencies [72877bc]
- Updated dependencies [99c0696]
- Updated dependencies [2a0f0b7]
- Updated dependencies [118bee4]
- Updated dependencies [14208f2]
- Updated dependencies [99a6a78]
- Updated dependencies [6bc7643]
- Updated dependencies [847e424]
- Updated dependencies [64bc7fa]
- Updated dependencies [64e5efd]
- Updated dependencies [86aaff3]
- Updated dependencies [ddab8b9]
- Updated dependencies [e41642d]
- Updated dependencies [ff784ef]
- Updated dependencies [3d2e8fd]
- Updated dependencies [165bc50]
- Updated dependencies [cd49bd5]
  - @object-ui/fields@18.3.0
  - @object-ui/plugin-detail@18.3.0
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
- c14e910: feat(plugin-kanban): the board dims the lanes a dragged card's `state_machine` closes and refuses a drop into one
  
  Clause-②: yes
  Metadata-protocol: none
  
  A board grouped by a field that an error-severity `state_machine` validation governs (the showcase Task Board's `status`, for one) used to accept a card dragged onto any column. The server refused the invalid move and the board rolled it back with a toast, and nothing during the drag marked the columns the card could not enter.
  
  - **While a card is dragged**, every lane its column's value may not move to is dimmed and draws no drop highlight (`aria-disabled`, `data-kanban-drop-blocked`), on the flat layout and in every swimlane row.
  - **A drop into such a lane is refused on the client**, before the optimistic move and before any write: the card stays in its column. A cancelled drag puts the lanes back.
  - **Which lanes close** is read through `stateMachineNextValues` from `@object-ui/core`, the same read the record form and the grid's inline editor use. Only a rule on the board's own `groupBy` field that the server enforces on update closes a lane (`severity` `error`, `active`, `events` covering `update`). An undeclared from-state and the Uncategorized lane stay open.
  - `KanbanBoard` (the lazily loaded board both entry points render) takes a new optional prop, `canDropCard(fromColumnId, toColumnId)`. `ObjectKanban` derives it; `KanbanRenderer` passes none, so a host-mounted board is unchanged. The server still refuses an invalid move, and the mover's rollback stays. No new visible text.
- 6ea429d: chore(ui): every ui package whose `test` script calls `vitest` now declares `vitest` as a devDependency, so `pnpm --filter @object-ui/PKG test` runs from the repository root
  
  Clause-②: no
  Metadata-protocol: none
  
  The package `test` scripts run `vitest run --root ../.. packages/PKG/`. A pnpm script resolves its binaries from the package's own `node_modules/.bin` and the workspace root's, and vitest was installed only under `ui/node_modules/.bin`, so 24 of the 41 ui packages with a `test` script failed with `vitest: not found` from both the repository root and `ui/`. Each of them now declares `vitest: ^4.1.10`, the range `ui/package.json` and the other 17 packages already declare; the lockfile resolves every new entry to the snapshot those packages already use, so no package gains a copy. Nothing a consumer installs changes: only the `devDependencies` field of the published `package.json` moves.
- Updated dependencies [80f267d]
- Updated dependencies [dd5e355]
- Updated dependencies [934810c]
- Updated dependencies [dc71845]
- Updated dependencies [9a0af4e]
- Updated dependencies [dfaad4d]
- Updated dependencies [c7aa9cd]
- Updated dependencies [326a559]
- Updated dependencies [054652b]
- Updated dependencies [411fc00]
- Updated dependencies [9c3097e]
- Updated dependencies [326a559]
- Updated dependencies [4f7e041]
- Updated dependencies [326a559]
- Updated dependencies [7bbc0b9]
- Updated dependencies [775a000]
- Updated dependencies [d98d3e2]
- Updated dependencies [cc378e9]
- Updated dependencies [c86c823]
- Updated dependencies [ef025fe]
- Updated dependencies [326a559]
- Updated dependencies [1bbb7bf]
- Updated dependencies [e843b5b]
- Updated dependencies [4f48d2b]
- Updated dependencies [9598405]
- Updated dependencies [0b76a1f]
- Updated dependencies [f00cbe3]
- Updated dependencies [9f16f16]
- Updated dependencies [b3ed6c8]
- Updated dependencies [f02e644]
- Updated dependencies [0e7be7e]
- Updated dependencies [b727956]
- Updated dependencies [14b5597]
- Updated dependencies [6ea429d]
- Updated dependencies [0489214]
- Updated dependencies [48a9d9d]
- Updated dependencies [57ab06b]
  - @object-ui/components@18.2.0
  - @object-ui/plugin-detail@18.2.0
  - @object-ui/react@18.2.0
  - @object-ui/i18n@18.2.0
  - @object-ui/types@18.2.0
  - @object-ui/core@18.2.0
  - @object-ui/fields@18.2.0
  - @object-ui/permissions@18.2.0

## 18.1.0

### Patch Changes

- Updated dependencies [8556295]
- Updated dependencies [cd14d8e]
- Updated dependencies [8701f1e]
- Updated dependencies [5235d6d]
- Updated dependencies [8e649da]
- Updated dependencies [7c405b7]
- Updated dependencies [0093b2c]
- Updated dependencies [f669732]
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
- Updated dependencies [b93c9f6]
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
  - @object-ui/plugin-detail@18.1.0
  - @object-ui/react@18.1.0
  - @object-ui/permissions@18.1.0
  - @object-ui/core@18.1.0

## 18.0.0

### Major Changes

- 6f3299f: objectui moves to major 18, following `@objectstack/*` from 17 to 18 (objectui#12334). objectui's major is not a count of its own breaking changes: it tracks the major of the `@objectstack/spec` its packages depend on, so that the same major means compatible across the two projects. These packages already declare `@objectstack/*` on the 18 line (objectui#12030), so every package in the fixed release group crosses to 18 together. It is the one `major` that rule admits: objectui's own breaking changes ship as `minor`, described in their entries.
  
  The 18 line is released from Changesets pre mode on the `next` tag (`.changeset/pre.json`), as `@objectstack/*` 18 is: these releases are `18.0.0-next.N` on the npm `next` dist-tag, and they do not move `latest`. The first `18.0.0` on `latest` comes when `@objectstack` 18 is generally available and this repository leaves pre mode.
  
  What a consumer must do to take it is in the `@objectstack/*` 18 entry of this release (objectui#12030): move its own `@objectstack/*` packages to the 18 line at the same time.

### Minor Changes

- fd060f0: The `object-kanban` registration no longer declares `objectName` required, so
  the page compile accepts a board whose `dataSource` binding names the object, and
  a board that names its object in neither place shows a hint instead of an empty
  board (objectui#11605).
  
  `@objectstack/spec`'s `object-kanban` row leaves `objectName` optional, because
  the node's `dataSource` binding can supply it, and the renderer agrees:
  `dataSource.object` lands on `objectName` before the board reads the node. The
  registration still declared `required: true`, and the page compile reads the
  registration, so a bound board with no `objectName` of its own was refused with
  `missing-required-prop` and the save failed.
  
  **Clause-②: yes (widening)** — an `object-kanban` node that names its object
  through `dataSource.object` and sets no `objectName` now compiles and saves. A
  node that names its object in neither place also compiles now, and the board
  shows "No object named: set objectName or dataSource.object." where it used to
  draw an empty board reading "No cards". A board with rows from inline `data`
  (an empty array included), a `bind` path or a parent view shows no hint and
  renders as before. The published `objectName` input now carries a description
  that says the binding can supply it.
- f34e877: A kanban card's declared deadline reads neutral once the card's record settles it through the field's `settledWhen`, and "Overdue Nd" in red otherwise (objectui#11815).
- 8614705: A kanban under a list view puts every record of the view in its column, not the list's first page, and its cards carry the view's first columns (objectui#12619).
  
  Measured on HotCRM's 45 opportunities at Display › Layout › Kanban: the board drew 25 cards (the grid's Rows per page), the closed columns read 0, the footer read "Showing first 25 records. More data may be available.", and each card showed only the record's name.
  
  - **Each lane is its own query.** `ListView` no longer hands its board the rows it fetched for the grid. It hands it the view's query, and the board asks each lane for its first 50 records: the view's filter (toolbar filters and chips included) AND the lane value, in the view's sort, with the toolbar search. The lane's count in its header is the server's count from the same answer. A lane holding more shows **Load more** at its foot. One more query finds the records in no lane (a lane value that is none of the lanes, or empty) for the trailing Uncategorized lane. A refresh asks each lane again at the depth it was loaded to. Dragging a card between columns writes the lane value and asks for the required fields as before, and both lane counts follow the card.
  - **The list footer counts the view.** It shows the view's record count from the list's own query, with no "Showing first N records" line and no Rows per page picker on such a board.
  - **Which boards page their lanes.** A board whose lanes are known before the query (the lane field's options) and that draws no swimlanes. Any other board under a list view is handed the list's rows, as before. A standalone `object-kanban` keeps its one query, capped by `limit`.
  - **Cards carry the view's first columns.** With no `kanban.columns` of its own, a list view hands the board the view's next two columns past the card title, the lane field and the owner field, by field name. Before, a card drew no field lines from the view's columns. Below its name it showed at most a subtitle the board derives from the record where the record yields one (an amount and an account, say). On HotCRM's measured board it showed the name alone: that view's columns are `{ field }` entries, handed over whole, which the card read as field names and matched none. The kanban block's `columns` is the author's card list and is used whole.
  - **A card field is a line with its label.** Each card field now shows its label, muted, before its value. The label used to be a tooltip only. The card's reduced padding between its title and its first field line now holds at every breakpoint; from the `sm` breakpoint up it had widened back to the full padding.
  - **The owner's avatar.** When the object gives its records an owner (the spec's `ownership` model and `SystemFieldName.OWNER_ID`, read through `resolveInjectedSystemColumns`), each card shows the owner's avatar from the expanded owner record, as the viewer may read it.
  
  Public surface: `ObjectKanbanComponentProps` gains two optional host props, `lanePaging` (`{ search?, searchFields?, reloadKey? }`) and `ownerField`. Neither is an authoring key on the `object-kanban` node. `@object-ui/i18n` gains `kanban.loadMore` in every language pack.
- f62b6ff: Resolve `@objectstack/*` `18.0.0-next.2` (objectui#12626).
  
  The console and the runner bundle `18.0.0-next.2`. `@object-ui/types` and `@object-ui/app-shell` now declare `@objectstack/spec` `^18.0.0-next.2`; the other packages keep `^18.0.0-next.1`, which already admits it.
  
  **The record dialog opens bounded on desktop for every object.** A create, edit or child record dialog on an object with many fields used to open as a 95vw task canvas. `@objectstack/spec` `18.0.0-next.2` derives a bounded modal for it on desktop and keeps the full-screen sheet on a phone, and the console now takes that answer directly.
  
  **Accept sets that narrow with it.** `@object-ui/types` validates a page through the spec's own page checks, so its faces (`safeValidateSchema` and `StrictAnyComponentSchema`) now refuse what `18.0.0-next.2` refuses. Each was accepted before:
  
  - On a `kind: 'full'` page, a region whose `name` the page's `template` does not place (with the default template: anything but `header`, `sidebar`, `main`, `aside` and `footer`), and a second region for a slot another region already fills. The renderer stacked such a region under `main` at full width. Rename it to a slot the template places, or choose the `dashboard` template, which lays every other region out as a grid cell.
  - `isDefault: true` on a page whose `type` is its page kind (`record`, `home` or `utility`) unless it is a `record` page bound to an `object`. Delete the key; an app's landing page is its first navigation item.
- 26323c4: Resolve `@objectstack/*` `18.0.0-next.3` (objectui#12873).
  
  The console and the runner bundle `18.0.0-next.3`. Every package keeps its `@objectstack/*` range (`^18.0.0-next.1`, or `^18.0.0-next.2` for `@object-ui/types` and `@object-ui/components`), which already admits it, except `@object-ui/app-shell` (objectui#12943) and `@object-ui/plugin-detail` (objectui#12946), which declare `^18.0.0-next.3`.
  
  **An accept set that narrows with it.** `@object-ui/types` validates a `page:header` node's `properties` through the spec's own `page:header` row, so its faces (`safeValidateSchema` and `StrictAnyComponentSchema`) now refuse `showStar`, which `18.0.0-next.3` retires: the follow star it switched on is not drawn by any renderer. It was accepted before. Delete the key.
  
  **A type that widens with it.** `SelectOptionBase`, and the field and form option types built on it, take the spec's select option by reference, so they now carry its optional `kind` (`'open' | 'won' | 'lost'`), the lifecycle category `18.0.0-next.3` adds. The spec takes it on a single-value `select` or `radio` field's options and requires it on every option of the field an object's `stageField` names.

### Patch Changes

- f4370f4: The `object-kanban` board totals the view's `summarizeField` in each column header (objectui#11629).
  
  `@objectstack/spec` declares `summarizeField` on the view-level `KanbanConfig` ("Field to sum at top of column"), and `ListView`'s kanban branch passes it onto the `object-kanban` node it generates. The board never read it, so a view that set it showed the card count and no total. Each column header now shows the sum of that field over the column's cards, beside the count, on both the flat layout and the swimlane layout's column-title row.
  
  - The total is written by the field's own cell renderer, the one the cards use for that field. A currency field totals as currency, and a number field keeps its declared `scale`. A sum over a number field with no declared `scale` is rounded to the widest input, so `0.1 + 0.2` reads `0.3`.
  - An absent, `null` or empty value counts as `0`, and an empty column totals `0`. A numeric string counts as the number the card shows for it. A column holding any other value shows no total, never `NaN`.
  - The total covers the cards the board loaded. When the board's own fetch filled its window, the total carries the same `+` the count carries (`6+`).
  - No total is shown for a field the viewer may not read, or a field the object does not declare. The rows never carry such a field, so the column would read `0`.
  - A `Σ` glyph sets the total apart from the count badge beside it. The field's label is the total's tooltip and its screen-reader name, and the glyph is hidden from assistive technology. No translation key is added.
  
  A board whose node carries no `summarizeField` renders exactly as before. The console's object page now passes a view's `summarizeField` on to the list view with the lane, title and card fields it already relayed, so a board opened there shows the totals (until now the key was dropped on that page). Nothing is added to the package entry: the total reaches the header through a package-private context, the same channel the records-settled signal uses.
- 2063f7a: Four plugin controls pick with the shared `Select`, the control the rest of the console picks with (objectui#11865, the plugins' single selects): `SharedViewLink`'s "Expires after", `ViewSettingsPopover`'s "Color by field", a `select` field of the kanban `InlineQuickAdd` form, and the grouped grid's "Rows per page".
  
  The four were browser-native selects, so they looked and behaved differently from the console's other dropdowns. They now use the shared Radix `Select`: the same trigger, dropdown and keyboard behaviour. The grouped grid's size picker is now drawn as the flat grid's pager draws its own.
  
  What they write is unchanged. Each option gives the same value as before: "Never" still generates a link with no expiry, "None" still clears the row-colour config, the quick-add placeholder still submits an empty string, and each page size still repaginates from page 1. Re-picking the current option writes nothing. The quick-add picker keeps the accessible name its label gave the native select and still takes the form's first focus. Its keys keep the form's contract: Enter on the closed picker still submits the form and Escape still cancels it; Space and the arrow keys open the list, and Enter or Escape inside the open list selects or closes it without submitting or cancelling the form.
  
  One display change: a value none of a picker's options carries now shows as itself. The native select showed its first option instead ("None" for a row-colour field, the placeholder for a quick-add value), which is not what the view or the form holds.
  
  **Clause-②: no.** No published face moves: the package entries export the same names, the four components take the same props, and no i18n key is added. What moves is the four controls' own markup, described above.
- 5af42db: Five write affordances that read no grant at all now read the affordance-to-grant
  map, so a caller without the grant is no longer offered a write the server then
  refuses (objectui#12082, the card's remainder).
  
  - **`object-view`'s New** (the toolbar button of the SDUI `object-view` node)
    reads the `listNew` row, as the console's list pages already did: the
    object's policy, the effective API operation set and the caller's create
    grant, on top of the node's `showCreate` / `operations.create` toggles.
  - **The calendar's quick-create** (an empty-day click, or a time-range drag in
    the week / day grid) reads the new `calendarQuickCreate` row, and
    **drag-to-reschedule** reads the new `calendarReschedule` row. A closed row
    withholds the handler the calendar grid draws the affordance from: no dialog
    on a day click, no range drag, no draggable event. A host-supplied
    `onDateClick` / `onEventDrop` is handed through unchanged.
  - **The kanban card move** reads the new `kanbanCardMove` row. A closed row
    draws the cards as not movable and hands the board no mover, so no drop
    reaches the write.
  - **A line-items panel's add and remove** (`record:line_items`) read the
    `relatedNew` and `relatedRowDelete` rows on the CHILD object, the same rows a
    related list reads for the same two writes. Add covers the Add button, the
    entry row and Duplicate; remove covers the per-row Remove.
  
  With no permission provider mounted every one of them reads open, as before.
  
  **Clause-②: yes (widening).** `AFFORDANCE_GRANTS`, exported from
  `@object-ui/core`, gains three rows: `calendarQuickCreate` (create),
  `calendarReschedule` (update) and `kanbanCardMove` (update), and with them the
  `ConsoleAffordance` union that `resolveAffordance` accepts. Nothing is removed or
  renamed. The other four packages change behaviour only.
- 36e2f7b: The kanban board's drag-and-drop tells a screen reader the card's title and the column's label, in the console's language, instead of the record id and the option value (objectui#12716).
  
  The board's `DndContext` passed no `accessibility` announcements, so dnd-kit read its default English sentences, which name the dragged card and its target by their ids: "Draggable item gZguOoFVfxm_pSPG was moved over droppable area 4iDmJaZr0O0St1fb". The board now hands it announcements built from what is on screen, after the form designer's (objectui#11802):
  
  - **Pick-up:** "Picked up Content backlog in To Do."
  - **Over a card:** "Moving Content backlog over SEO migration plan in In Progress." **Over a column's empty area:** "Moving Content backlog over Done." **Over nothing:** "Moving Content backlog. It is not over a column."
  - **Drop:** "Moved Content backlog to In Progress." when the board moves the card to another column, and "Dropped Content backlog. It stays in To Do." when the drop moves nothing (its own column, itself, or nothing).
  - **Cancel:** "Cancelled moving Content backlog. It stays in To Do."
  
  Each id is resolved the way the board's drop resolves it, so the column a sentence names is the column a drop there lands in. A card or column with a blank title, or one the board no longer holds, is named "an untitled card" or "an unnamed column", never by its id.
  
  `@object-ui/i18n` gains nine keys under `kanban.dnd` in all ten language packs (`start`, `overCard`, `overColumn`, `overNone`, `moved`, `dropped`, `cancelled`, `untitledCard`, `unnamedColumn`). Each sentence is one key with the names interpolated, so a language orders them as it needs. A board with no translation provider reads the same English sentences.
  
  Nothing else on the board changes: drag behaviour, sensors, collision detection, the screen-reader instructions and the existing strings are as they were. Nothing is added to `@object-ui/plugin-kanban`'s entry: no export, prop or type.
- f5009db: In Studio's Interfaces pillar, a click on a card of a kanban view's board selects the board's card, and a 看板卡片 (Kanban card) section in the view's properties edits it (objectui#12725, target 2: clicking a canvas element switches the right slot to 属性 for that element).
  
  - **Select, not open.** On an `object` leaf whose list view renders as a kanban board, a click on a card inside the Studio canvas switches the slot to 属性 with the 看板卡片 section, outlines the clicked card, and the status line reads 「已选中：看板卡片 · Esc 取消选中」. There the click does not open the record, and a press on a card does not start a drag. Enter, or Space, on a focused card selects it in the same way (a card opens on those keys elsewhere). A button or link drawn inside a card keeps its click. Esc, or a click on empty canvas, clears the selection; the slot keeps the view's properties.
  - **The 看板卡片 section** shows only on a kanban view and writes keys the spec declares, each control its own key: the card fields (`kanban.columns`, ordered), the title (`kanban.titleField`; 记录名称 removes the key and the card shows the record's display name), click to open (`navigation.mode`, over the spec's navigation modes; 默认 removes the key) and the group-by field (`kanban.groupByField`). The spec requires the group-by field and the card fields on a kanban block, so on a view with no block the title and the card fields wait until a group-by field is picked. There is no colour control.
  - **The board outside Studio is unchanged:** a click opens the record and a drag moves the card. Each card now carries `data-kanban-card` with its record id, which the Studio canvas reads to tell which card was clicked; markup only, no prop or export changes. A canvas registered over the default (`registerStudioCanvasPreview`) gets no card selection.
- 4ff5b6b: The kanban board's card lists and drag overlay are now named in the viewer's language. A lane's card list, a swimlane cell's card list and the drag overlay used English templates around the label ("To do cards", "To do - ann cards", "Dragging Content backlog"), so under zh a screen reader heard "待规划 cards". Each name is now one pack sentence with the label interpolated (`kanban.columnCards`, `kanban.laneCards`, `kanban.dnd.dragging`), in all ten language packs. English reads as before.
- 1d872f2: A focused kanban card opens on Enter and on Space (objectui#12883). Every card was already a keyboard tab stop, but its only activation was the pointer click, so a keyboard user could reach a card and could not open its record from the board.
  
  - Enter, and Space on its release, call the same `onCardClick` a pointer click calls, handing it the key event. Its readers take `target` (the popover anchor) and `metaKey` / `ctrlKey` (open in a new tab) from it, which a key event carries; a key event has no `button`, so it never reads as a middle click.
  - The card is now a `button` inside a `listitem`, the shape for an activatable item in a list. The list item keeps its name, and the card's description (objectui#12837) stays on the focusable button.
  - A key pressed on an element inside a card, such as a link a field renders, does not open the card.
  - Keyboard drag is unchanged: the board still builds no keyboard sensor.
- e1548b7: The kanban swimlane that holds cards with no value in the swimlane field is headed by the pack's `kanban.uncategorized` instead of the English constant (objectui#12899). Under a non-English locale the lane heading, and the lane cell's accessible name, now read the translated word. Only the display changed: the lane is still bucketed, counted and collapsed under the same key, so a card whose value is literally "Uncategorized" keeps sharing that lane.
- 1e6d83b: Data-bound blocks title their "data source could not be resolved" panel in the page's language (objectui#12920, the family of objectui#12910). The panel shows when a block's `dataSource.view` names a view its object does not have. Each block's title now reads `@object-ui/i18n` through `useObjectTranslation`, with the `en` pack's value as the inline default, so a page with no `I18nProvider` draws the same English it drew before.
  
  - **Plugin blocks.** `object-calendar`, `object-chart`, `object-metric`, `object-pivot`, `detail-view`, `record:related_list`, `object-form`, `embeddable-form`, `object-master-detail-form`, `record:line_items`, `object-gantt`, `object-grid`, `object-kanban`, `list-view`, `object-map` and `object-timeline` read one `element.KIND.sourceUnresolved` key per block kind. `object-metric` reads `element.number.sourceUnresolved`, the key `element:number` already reads for the same sentence. The three forms share `element.form.sourceUnresolved`. `record:related_list`'s panel for a failed `parentDataSource` read reads `element.relatedList.parentUnreadable` ("This related list’s parent record could not be read").
  - **`@object-ui/react` panel defaults.** `ElementDataSourceErrorPanel` with no `title` reads `element.component.sourceUnresolved`, and `NoDataSourcePanel` with no `title` reads `element.component.noDataSource`. A passed `title` still wins, an empty string included. Props and markup do not change.
  
  Clause-②: yes
  
  The new keys in `@object-ui/i18n` widen its exported `TranslationKeys`. No prop, input or export of these packages changes.
- 083e807: A kanban card move is announced to screen readers when its write answers, not when the card is dropped (objectui#13054).
  
  Before this change, dropping a card on another column made the drag live region say "Moved CARD to COLUMN." at once, before the server had answered. A move the server refused, such as a task status transition its state machine rejects, was announced as done. A sighted user saw the refusal toast and the card snapping back.
  
  Now a drop on another column says nothing at the drop. The board has its own visually hidden, assertive status region, and it announces the outcome once the write settles:
  
  - **Accepted:** "Moved CARD to COLUMN."
  - **Refused:** the same sentence the error toast shows.
  - **Waiting for required fields:** nothing. The dialog speaks for that move.
  
  A board with no write of its own (local data) still announces the move immediately. A drop in the card's own column and a cancelled drag say what they said before.
- d7e9e9a: feat(types)!: `object-grid` `operations` and the `object-grid` / `object-kanban` / `object-calendar` `filter` follow the `@objectstack/spec` 17.7.0 rows (objectui#6152, round 8)
  
  Clause-②: no
  
  **Narrowed (breaking).** `@objectstack/spec` 17.7.0 types `object-grid`'s `operations` as the
  strict `{ create?, update?, delete?, export? }` block, refusing `read` and `import` by name, and
  the `filter` of `object-grid`, `object-kanban` and `object-calendar` as the `ViewFilterRule` array
  `[{ field, operator, value }, ...]`, refusing the MongoDB-style record and the AST tuple array.
  `@object-ui/types` now says the same, with no alias window:
  
  - `ObjectGridSchema.operations` takes the row's block by reference. `read` and `import` are
    `?: never` on the interface and refused by name at their own path on the flat zod
    `ObjectGridSchema`: no `object-grid` code reads either. The flat mirror is the source of an
    `object-view`'s `table` slot, so `table.operations.read` / `.import` are refused there too, and
    the `read` refusal names the view-level spelling, `navigation: { mode: 'none' }` or the view's
    own `operations: { read: false }`.
  - `ObjectGridSchema.filter`, `ObjectKanbanSchema.filter` and `ObjectCalendarSchema.filter` take
    their row's own member by reference, on the interface and on the zod mirror. They were `any[]`
    and `z.array(z.any())`, so `filter: [['status', '=', 'open']]` type-checked and parsed. It is now
    refused, on an authored `object-kanban` / `object-calendar` node and in an `object-view`'s
    `table` slot; respell it `filter: [{ field: 'status', operator: 'equals', value: 'open' }]`.
  
  What did not move: an `object-view`'s own `operations.read` (the protocol has no `object-view`
  row, and `ObjectView` reads it as its row-click gate), and the renderers' reads. `ObjectGrid`
  still lowers an AST array, and the board and the calendar still hand whatever `filter` reaches
  the node to `$filter`, because hosts compose that form at runtime.
  
  - `@object-ui/plugin-view`: the grid node `ObjectView` composes no longer carries the view's
    `read` toggle in its `operations` block; the view keeps reading it.
  - `@object-ui/plugin-grid`, `@object-ui/plugin-kanban`, `@object-ui/plugin-calendar`: the
    registrations' `filter` inputs describe the `ViewFilterRule` array, and the grid's `operations`
    input names the four toggles.
  - `@object-ui/console`: the registry parity pins' prose stops calling these rows `z.unknown()`.
- c0c0a0d: The board implementation types its `conditionalFormatting` rules as `@object-ui/types`' `KanbanConditionalFormattingRule` by that name, instead of through a module-local alias named `ConditionalFormattingRule` (objectui#6349, batch 7). `@object-ui/types` publishes `ConditionalFormattingRule` for the grid's and list view's rule, so the alias put a second meaning behind that name. The alias was internal: this package's entry never exported it, so no import changes, and the rule type is the same.
  
  No runtime behaviour changes.
- b403bb3: **`BaseSchema` no longer declares `[key: string]: any`** (objectui#8347, executing the objectui#7927 ruling: the TypeScript face is a contract). Every node type extends `BaseSchema`, so a node literal annotated with its node type now refuses a key that no declaration names, a misspelled key included, where it used to type it `any`. The correct spelling compiles as before.
  
  **Clause-②: yes (narrowing)**, shipped as `minor` per this repository's version policy. The removal narrows the TypeScript authoring face of every node type; the `visibleWhen` change below widens both faces to the envelope the spec's own parse writes.
  
  - **What does not move.** The zod faces keep their accept sets for every key but `visibleWhen`: the tolerant mirror is still `.passthrough()`, so `safeValidateSchema` keeps an undeclared key, and the derived strict face refuses it as before. `ComponentRendererProps`, the renderer props type, keeps its own index signature. Nothing a renderer draws changes.
  - **The bound.** TypeScript runs its excess-property check only on a fresh object literal. A value that reached its annotation through a variable of a wider type is not re-checked.
  - **`PartialSchema<T>` works as written.** With the signature gone, `keyof T` is the literal member union again, so the alias keeps `T`'s declared members, optional, with `type` required. While the signature stood it declared `type` alone (objectui#6397).
  - **`BaseSchema.visibleWhen` is the spec's `EvaluatedExpressionInput`**, by reference: a predicate string, or the `{ dialect, source }` envelope. The zod twin takes `EvaluatedExpressionInputSchema`'s verdict without its transform, so a string parses to itself. A dialect-less envelope, an unknown dialect and a blank predicate are refused, as the spec refuses them. Both faces read `string` before, which refused the envelope a spec parse writes into this key.
  - **`@object-ui/plugin-kanban`.** `ObjectKanban` reads the `sort` the element data-source gate writes through a read type private to the package. `ObjectKanbanSchema` still declares no `sort` (objectui#8174). Nothing drawn changes.
  - **`@object-ui/plugin-timeline`.** `TimelineRenderSchema`, the `schema` prop type of the exported `TimelineRenderer`, gains one optional member: the `onItemClick` slot `ObjectTimeline` composes. That is a one-member optional widening of an exported prop type. `TimelineSchema`, the authoring face, still declares no `onItemClick`. Nothing drawn changes.
  
  **Migration.** Where a literal stops compiling, the key is misspelled (fix it) or not declared on that node type (declare it on the type that reads it, by reference to the `@objectstack/spec` row, or remove it). Do not cast past the error. `props`, the legacy alias of `properties`, is not declared on the TypeScript face; the renderer still reads it, so write `properties`.
- 8a25fee: Kanban cards no longer tell screen-reader users to press the space bar. Each card's accessible description is now a sentence from the `kanban.dnd.instructions` bundle key, in the viewer's language, saying that a card moves to another column by dragging it with a pointer or by touch. The board has no keyboard drag, so the description names no key. The package README's "Accessible" line now says the same.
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
- Updated dependencies [b61c116]
- Updated dependencies [e8c0b96]
- Updated dependencies [b92329c]
- Updated dependencies [2e818d0]
- Updated dependencies [fd060f0]
- Updated dependencies [fd060f0]
- Updated dependencies [8b14aec]
- Updated dependencies [2abec3a]
- Updated dependencies [4c127cd]
- Updated dependencies [9dfaca6]
- Updated dependencies [76993f8]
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
- Updated dependencies [7300fca]
- Updated dependencies [834c559]
- Updated dependencies [22b503c]
- Updated dependencies [9fc68aa]
- Updated dependencies [d50f724]
- Updated dependencies [17acfbb]
- Updated dependencies [6be0f7a]
- Updated dependencies [db4cb6b]
- Updated dependencies [4590363]
- Updated dependencies [89cc738]
- Updated dependencies [c0862c1]
- Updated dependencies [c0862c1]
- Updated dependencies [c0862c1]
- Updated dependencies [c0862c1]
- Updated dependencies [c0862c1]
- Updated dependencies [c0862c1]
- Updated dependencies [ded4494]
- Updated dependencies [d172f63]
- Updated dependencies [885a96f]
- Updated dependencies [4c0de52]
- Updated dependencies [a80fef7]
- Updated dependencies [3bf8894]
- Updated dependencies [72167a9]
- Updated dependencies [e06365c]
- Updated dependencies [3035948]
- Updated dependencies [1e1f09e]
- Updated dependencies [455c646]
- Updated dependencies [f34e877]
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
- Updated dependencies [e391f87]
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
- Updated dependencies [1d1cfe0]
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
- Updated dependencies [a7d4920]
- Updated dependencies [e723f58]
- Updated dependencies [82bb1d5]
- Updated dependencies [f3d5408]
- Updated dependencies [b231607]
- Updated dependencies [b231607]
- Updated dependencies [466a219]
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
- Updated dependencies [803f678]
- Updated dependencies [923504f]
- Updated dependencies [5b45c0d]
- Updated dependencies [923504f]
- Updated dependencies [5c2982a]
- Updated dependencies [0cd322d]
- Updated dependencies [97e7d4e]
- Updated dependencies [5d3f437]
- Updated dependencies [10aba37]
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
- Updated dependencies [28ebfb5]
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
- Updated dependencies [9782cb2]
- Updated dependencies [3e2394d]
- Updated dependencies [d9d9d98]
- Updated dependencies [c950345]
- Updated dependencies [21f9577]
- Updated dependencies [044f231]
- Updated dependencies [f8267df]
- Updated dependencies [023087f]
- Updated dependencies [023087f]
- Updated dependencies [9b82ced]
- Updated dependencies [3821a3a]
- Updated dependencies [3eb3ec1]
- Updated dependencies [92c2a69]
- Updated dependencies [518a8e3]
- Updated dependencies [165f8ff]
- Updated dependencies [646caea]
- Updated dependencies [1ffd6a2]
- Updated dependencies [5f8ecf6]
- Updated dependencies [6f5dc6b]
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
- Updated dependencies [4be76e0]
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
- Updated dependencies [e219a3d]
- Updated dependencies [a8add5c]
- Updated dependencies [33ee9de]
- Updated dependencies [4839f5c]
- Updated dependencies [a23e804]
- Updated dependencies [c7462e7]
- Updated dependencies [36e2f7b]
- Updated dependencies [263e9dd]
- Updated dependencies [360e27a]
- Updated dependencies [ac59073]
- Updated dependencies [44cb469]
- Updated dependencies [e058d76]
- Updated dependencies [464ae62]
- Updated dependencies [c999d4c]
- Updated dependencies [8df2608]
- Updated dependencies [8df2608]
- Updated dependencies [5483297]
- Updated dependencies [ed43c79]
- Updated dependencies [6367bfe]
- Updated dependencies [260ef71]
- Updated dependencies [655e897]
- Updated dependencies [655e897]
- Updated dependencies [020d178]
- Updated dependencies [8d80845]
- Updated dependencies [69a408f]
- Updated dependencies [1aa622a]
- Updated dependencies [d2b21a1]
- Updated dependencies [6e4f144]
- Updated dependencies [5ff64ef]
- Updated dependencies [64acb7e]
- Updated dependencies [4ff5b6b]
- Updated dependencies [473e5a0]
- Updated dependencies [b279016]
- Updated dependencies [bb6c38c]
- Updated dependencies [15b1065]
- Updated dependencies [26323c4]
- Updated dependencies [9753811]
- Updated dependencies [2727527]
- Updated dependencies [3da39ae]
- Updated dependencies [bc281f4]
- Updated dependencies [d637be3]
- Updated dependencies [8392f74]
- Updated dependencies [2cfdc99]
- Updated dependencies [2cfdc99]
- Updated dependencies [8523e81]
- Updated dependencies [1e6d83b]
- Updated dependencies [1e6d83b]
- Updated dependencies [32b492b]
- Updated dependencies [6058bf8]
- Updated dependencies [c219165]
- Updated dependencies [79cb8c0]
- Updated dependencies [a7ae252]
- Updated dependencies [fb501bc]
- Updated dependencies [03f1d65]
- Updated dependencies [30083da]
- Updated dependencies [7f9cc37]
- Updated dependencies [b7fe09e]
- Updated dependencies [025130c]
- Updated dependencies [76f91f8]
- Updated dependencies [ea34d9b]
- Updated dependencies [8aa8e3e]
- Updated dependencies [024b7b6]
- Updated dependencies [cb80001]
- Updated dependencies [bcd9717]
- Updated dependencies [909c64e]
- Updated dependencies [9e7e1a5]
- Updated dependencies [1d3da6c]
- Updated dependencies [0d97642]
- Updated dependencies [2493e85]
- Updated dependencies [d0b9648]
- Updated dependencies [46dbf32]
- Updated dependencies [a928aaa]
- Updated dependencies [47508f3]
- Updated dependencies [61ed5ad]
- Updated dependencies [1b94d50]
- Updated dependencies [6f877f1]
- Updated dependencies [988aa9f]
- Updated dependencies [50ba1bb]
- Updated dependencies [1ce0711]
- Updated dependencies [fb85637]
- Updated dependencies [9f1dd79]
- Updated dependencies [df71568]
- Updated dependencies [d11174a]
- Updated dependencies [4c68855]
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
  - @object-ui/plugin-detail@18.0.0
  - @object-ui/fields@18.0.0
  - @object-ui/permissions@18.0.0

## 17.7.0

### Minor Changes

- 7a564e0: fix(plugin-kanban): a kanban lane matches records by its `id` only, never by its `title`
  
  ⚠️ Behaviour change (narrowing), declared `minor` under this repo's fixed-group
  versioning. Executes maintainer ruling A on objectui#10069.
  
  A kanban board decides which lane a record belongs to by comparing the record's
  stored `groupBy` value with each lane's `id` — the picklist option value. Until
  now `bucketCardsIntoColumns` also lowercased every lane `title` into that lookup,
  so the title was a second, undeclared bucketing key. That had three
  user-visible effects, and all three are gone:
  
  - renaming a lane in authored `columns` moved records between lanes;
  - relabelling a picklist option moved records too, because lanes derived from
    the `groupBy` field's options take `title: opt.label`;
  - membership depended on the viewer's locale, because lane titles are
    translated: a record storing the English label bucketed into its lane in one
    locale and into "Uncategorized" in another.
  
  The lane `title` is now presentation only. The id comparison keeps its existing
  case folding (`IN_PROGRESS` still matches a lane `in_progress`).
  
  A record whose value matches no lane id still surfaces in the trailing
  "Uncategorized" lane (#2792), and the board now also names it on the console:
  one `console.warn` per distinct raw value per bucketing pass, giving the
  `groupBy` field, the raw value, the number of records carrying it and the
  available lane ids. An empty group value is not warned about.
  
  **Migration.** Records whose group field stores an option's LABEL (for example
  `'In Progress'`) instead of its VALUE (`'in_progress'`) used to reach their lane
  through the retired title match; they now appear under "Uncategorized", and the
  console warning names each such value. Fix the data, not the board: update each
  record to store the option value. A drag from "Uncategorized" into the right lane
  writes the lane id and so repairs one record at a time; for a bulk repair, find
  the affected records with a filter that selects values outside the field's
  option values, e.g. `['and', ['status', 'nin', ['in_progress', 'done']],
  ['status', '!=', null], ['status', '!=', '']]`, and update each to the value
  whose option label it stores. ⛔ Do not add the label as a lane `id` to make the
  records reappear: that re-teaches the label as a second value for the same state.
- c3a26cc: **BREAKING (scored `minor` per this repo's version-alignment convention)** —
  `ColumnWidthConfig` and its Zod mirror `ColumnWidthConfigSchema` are deleted
  (objectui#10582, ADR-0049 enforce-or-remove). No schema key references the
  type and nothing reads it, so a `ColumnWidthConfig` an author built was never
  read by anything.
  
  **Why nothing was behind it.** The one key that carried the type, the
  `'kanban'` arm's `columnWidths`, retired with that arm in this release
  (objectui#8802). The one reader, the `useColumnWidths` hook in
  `@object-ui/plugin-kanban`, was removed in this release too (objectui#8522).
  
  **What each package's published entry loses**, read off the 17.6.0 tarballs on
  npm:
  
  - `@object-ui/plugin-kanban`: 17.6.0 exports `ColumnWidthConfig` from its
    entry. There it is the package's own declaration, and `KanbanSchema` types
    its `columnWidths` member with it. This release exports it no more.
  - `@object-ui/types`: 17.6.0 exports neither `ColumnWidthConfig` nor
    `ColumnWidthConfigSchema`. Both entered this package in this release, when
    objectui#7664 moved the kanban dialect's declarations here, and both leave
    before any version publishes them. For these two names, the objectui#7664
    entries in this release are superseded by this one.
  
  ## Migration
  
  - `import type { ColumnWidthConfig } from '@object-ui/plugin-kanban'` no
    longer resolves: TypeScript reports that the module has no exported member of
    that name. Delete the import and the annotation that used it. Nothing
    replaces the type, and removing it changes nothing at runtime, because a type
    import is erased at compile time.
  - The objectui#8522 entry in this same release says `ColumnWidthConfig` stays
    exported from `@object-ui/types` and from `@object-ui/plugin-kanban`. That
    was true of that change. This entry removes it from both.
- 2124d04: A standalone `object-kanban` honours `navigation: { mode: 'page' }`, and a `navigation` block written without `mode`, by opening the record page (objectui#11293).
  
  A card click under either spelling used to open nothing on a board no parent view navigates for, and the `navigation` input description warned about it. The shared `useNavigationOverlay` now hands that click to the record navigator the host publishes, and the console publishes one on its custom pages, record pages and list views. The registration's `navigation` description drops the warning and says where `page` goes: through the host's record navigator, and nowhere under a host that publishes none. A parent view's click handler still outranks the whole key.
- c73cdb5: **BREAKING for authors of `object-kanban` card rules, released as `minor`.** `object-kanban`'s `conditionalFormatting` takes ONE rule dialect, the spec list view's `{ condition, style }`: a CEL `condition` over the card's `record.*` and a CSS `style` map. The two other dialects it used to take are retired with no alias window and refused by name (objectui#11522).
  
  | Rule on `object-kanban` | Before | Now |
  |---|---|---|
  | `{ condition, style }` | accepted | accepted, unchanged |
  | native `{ field, operator, value, backgroundColor?, borderColor? }` | accepted on every face | refused at `field`, `operator`, `value` and the colour key |
  | flat CEL `{ condition, backgroundColor }` (a colour beside `condition`, no `style`) | refused as a bare union failure | refused at the colour key, naming the retirement |
  | `{ condition, style, backgroundColor }` | accepted by `safeValidateSchema` (the colour key was stripped from the parse, then painted by the board anyway) | refused at the colour key |
  | `{ condition, style, label }` (any other undeclared key) | accepted by `safeValidateSchema` | refused as an unrecognized key, with the spec rule's own message |
  
  Each refusal message names the key, objectui#11522 and the `{ condition, style }` respelling, on `ObjectKanbanSchema`, `safeValidateSchema` and `StrictAnyComponentSchema` alike.
  
  **Respelling.** `{ field: 'priority', operator: 'equals', value: 'high', backgroundColor: '#fee2e2' }` is `{ condition: "record.priority == 'high'", style: { backgroundColor: '#fee2e2' } }`. `not_equals` is `!=`, `contains` is `record.f.contains(…)` and `in` is `record.f in [ … ]`. A top-level colour moves into `style`; `textColor` is `style.color`.
  
  **`@object-ui/types`.**
  
  - `KanbanConditionalFormattingRule` is now an interface that extends `SpecConditionalFormattingRule`, with `field`, `operator`, `value`, `backgroundColor`, `borderColor` and `textColor` declared `?: never`. It used to be the union of `SpecConditionalFormattingRule` and `KanbanNativeConditionalFormattingRule`.
  - `KanbanNativeConditionalFormattingRule` is removed. Importing it is a compile error (TS2305).
  - `KanbanConditionalFormattingRuleSchema`, the rule schema `ObjectKanbanSchema` applies, is a module export of this package's `src/zod/objectql.zod.ts`. It is not on the `@object-ui/types/zod` barrel or on any other entry of the package's `exports` map, so it is not an import a consumer can name. It is the spec `ListViewSchema.conditionalFormatting` rule taken by reference and extended, not a union. It keeps the spec rule's strictness and its `style` map. Its `condition` is the same schema the list view's and the grid's `{ condition, style }` arm reads, so a string condition is still not canonicalized into an envelope and `''` is still accepted. The six retired keys are retirement tombstones.
  
  **`@object-ui/plugin-kanban`.** The `object-kanban` registration's `conditionalFormatting` input description now describes the one rule. `KanbanRendererProps.schema.conditionalFormatting` and the board's `ConditionalFormattingRule` follow the narrowed type.
  
  **Not changed: what the board paints.** The shared evaluator, `resolveConditionalFormatting` in `@object-ui/core`, keeps every arm, because the grid's and the list view's rule union still declares them. A `{ condition, style }` rule styles a card exactly as before. A rule that a relay hands the board, for example a list view's, is painted as before too. Only the authored `object-kanban` member narrowed.
  
  Pins: `packages/types/src/__tests__/kanban-conditional-formatting.test.ts` (turned around) pins both refusals on all three zod faces, the spec rule's identity and strictness, and the TS face. `ObjectKanban.structuredMembersReachTheirSinks-8313.test.tsx` and `objectFieldsIsAPropNotASchemaKey-7742.test.tsx` in `@object-ui/plugin-kanban` draw the respelled rules through the real board and assert the same cards are painted.
  
  ⚠️ **Dated note, 2026-10-03 — the grid and the list view retired the same dialect — objectui#11533.**
  At this change the grid's and the list view's rule was still a union that
  declared the native `{ field, operator, value }` comparison and the top-level
  colour keys, and the "Not changed" paragraph above gives that as the reason the
  shared evaluator keeps every arm. Now that rule retires them too: `object-grid`
  and `list-view` take the spec list view's `{ condition, style }` rule only, and
  the native rule, its `expression` and a top-level colour are refused by name.
  `resolveConditionalFormatting` still keeps every arm, for a different reason: it
  is a compatibility read for rules already STORED in the native dialect, so a
  board, grid or list view a relay or a stored view hands such a rule still paints
  it. The `condition` the kanban rule shares with the grid's and the list view's
  rule (called their "`{ condition, style }` arm" above) is still the same schema;
  it is now their whole rule rather than one arm of it. The rest of this entry is
  kept as the reading of this change.
- b3d562c: One authority for `MarkdownSchema`, and for `KanbanCard` / `KanbanColumn`
  inside `@object-ui/plugin-kanban` (objectui#6172, folding in objectui#6155).
  
  The 2026-08-25 family ruling: every exported schema name has exactly one
  authority. Two of this card's names are discharged here.
  
  **`MarkdownSchema` — converged onto `@object-ui/types`.**
  `@object-ui/plugin-markdown` declared a second copy of the name. The two
  differed on exactly one member — `content`, required in `@object-ui/types` and
  optional in the plugin — and that was measured to be drift rather than a real
  semantic difference: the plugin's own registration declares the `content` input
  `required: true` (pinned by its own test), `MarkdownImplProps.content` is a
  non-optional `string`, the Zod mirror spells `z.string()`, and every authored
  `type: 'markdown'` node in the repository supplies `content`. The plugin now
  re-exports the one authority.
  
  ⚠️ **Breaking, in the narrowing direction, for `@object-ui/plugin-markdown`
  consumers**: `MarkdownSchema['content']` goes from optional to **required**. A
  value annotated `MarkdownSchema` that omitted `content` no longer type-checks.
  Measured against this repository: zero authored markdown nodes omit it, so
  nothing in-tree changed. (`type: 'markdown'` literals that carry no `content`
  are rich-text FIELD metadata — `MarkdownFieldMetadata` — a different type.)
  The plugin's face also gains the optional `sanitize` and `components` members
  the canonical declaration carries; both are additive, and neither is read by
  this renderer, which sanitizes unconditionally.
  
  `className` is unaffected — it comes from `BaseSchema`, which both copies
  extended, so it was always inherited rather than added by the plugin.
  
  **`KanbanCard` / `KanbanColumn` — the three in-package copies converged to
  one.** `KanbanImpl.tsx` and `KanbanEnhanced.tsx` each redeclared both names. A
  TypeScript-AST comparison found them strict-SUBSET copies of `./types` with
  nothing typed differently, so their extra members moved onto the one
  declaration and, at this change, both files re-pointed at it.
  
  ⚠️ **Dated note, 2026-09-25 — `KanbanEnhanced.tsx` has since been deleted —
  objectui#8932.** Later in this same release that module left the package, so
  `KanbanImpl.tsx` is the one file of the two that remains. The convergence above
  is unaffected; the objectui#8932 entry states what ships.
  
  Additive for consumers: `KanbanCard` gains `cardSubtitle`, `cardFieldCells` and
  `coverImage`; `KanbanColumn` gains `collapsed`. All four are optional, so every
  value that type-checked before still does. Both modules keep their previous
  export surface via re-export, so no import path changes.
  
  The cross-package `KanbanCard` / `KanbanColumn` / `KanbanSchema` collision
  between `@object-ui/types` and `@object-ui/plugin-kanban` is NOT resolved here
  and is escalated on objectui#6172 — those are two different dialects (`items`
  vs `cards`, `labels` vs `badges`), and collapsing them renames a published
  name, which needs an authority ruling.
- 6ca6e12: ⏱ **Dated reading — every measurement below was taken on 2026-09-06 (`6ca6e12a7`),
  and five later cards have since falsified parts of it. It is kept as a dated reading
  rather than silently overwritten: it was TRUE when written, and overwriting that is
  a false record of its own (objectui#9713).**
  
  | reading below | falsified by | landed |
  | --- | --- | --- |
  | the component is registered under TWO node type keys, and `KanbanSchema` is one of the two declared node types | objectui#8802 — the bare `kanban` key and its `KanbanSchema` arm retired, and the prop narrowed back to the single `ObjectKanbanSchema` arm, which is exactly the narrowing the note below made conditional on a registration being removed first | 2026-09-10 |
  | `ObjectKanbanSchema` declares `objectName` REQUIRED | objectui#7780 (PR objectui#8412) — a record-source presence rule; `objectName` is optional | 2026-09-07 |
  | `ObjectKanbanSchema` declares `groupBy` REQUIRED | objectui#8990 (PR objectui#9021) — optional, as the protocol declares it | 2026-09-10 |
  | `filter` is declared by NEITHER face | objectui#8174 (PR objectui#8788) — declared on `ObjectKanbanSchema` | 2026-09-09 |
  | `columns` and `cardTitle` are `KanbanSchema`-only | objectui#8913 (PR objectui#8989) and objectui#9606 (PR objectui#9709) — both are now declared on `ObjectKanbanSchema` | 2026-09-10, 2026-09-17 |
  
  ⇒ All five **ROTTED**; none was born false. Each was measured true on 2026-09-06 and
  falsified afterwards by a card that had no reason to read this file. ⛔ Every reading
  below therefore carries the date it was taken, and none is restated in the undated
  present tense — that tense is the construction that rotted, and a re-measurement
  written in it would only rot again before this entry publishes.
  
  `ObjectKanbanComponentProps.schema` names both node types the component is registered for
  (objectui#7322 item ②, following the objectui#5903 / #5018 land shape).
  
  `ObjectKanbanRenderer` is registered under two keys — `'object-kanban'` and `'kanban'` —
  and the two keys have different declared node types: `ObjectKanbanSchema` (`type:
  'object-kanban'`, `objectName` and `groupBy` required) and `KanbanSchema` (`type:
  'kanban'`, both optional). The prop named `KanbanSchema` alone, so **no `object-kanban`
  node was assignable to the component that renders it**, and the discriminants are disjoint
  string literals, so no cast-free annotation existed for half the boards this component
  serves. It is now the union of the two — **as of 2026-09-06**; objectui#8802 then
  retired the second arm and the prop narrowed back to one, which is the dated-reading
  block above.
  
  ## What settled it: the read set
  
  `ObjectKanban` reads more keys off `schema` than either declaration covered on its own —
  that read set is the bullet list below, and each arm is load-bearing:
  
  - `objectName`, `groupBy`, `limit`, `cardFields` — declared on both;
  - `columns`, `cardTitle`, `swimlaneField`, `grouping` — `KanbanSchema` only **as of
    2026-09-06**. `columns` (objectui#8913) and `cardTitle` (objectui#9606) have since been
    declared on `ObjectKanbanSchema`, and `KanbanSchema` itself retired (objectui#8802), so
    of these four only `swimlaneField` and `grouping` were still declared by no face when
    that was re-read on 2026-09-17;
  - `titleField` — `ObjectKanbanSchema` only (which is why that read was spelled
    `(schema as any).titleField`);
  - `data`, `bind`, `className` — `BaseSchema`;
  - `filter` — declared by **neither** face **as of 2026-09-06**, still riding
    `BaseSchema`'s index signature then; objectui#8174 (PR objectui#8788) declared it on
    `ObjectKanbanSchema` on 2026-09-09. Measured and reported, **not** changed here: this
    card moves the prop, not the two published schema faces.
  
  ⏱ **Two cardinals removed on 2026-09-17 (objectui#9726), ⛔ not replaced with newer
  ones.** This paragraph read 「reads thirteen keys off `schema`」 and 「the two TOGETHER cover
  twelve」. Re-measured BY BINDING — property reads off the component's own `schema` prop, with
  `resolveKanbanTitleField`'s same-named parameter excluded by region — the read set is **14**
  today and was **14** at this entry's own measurement commit `6ca6e12a7`, because the bullets
  above omit `navigation`, which this entry's own 「Casts this removes」 section names as a read
  (`(schema as any).navigation` then, `schema.navigation` now). ⇒ 「thirteen」 was one short when
  it was written — **born false**, ⛔ not rotted afterwards, which is why it gets no row in
  the dated table above: that table records readings something LATER falsified, and nothing
  falsified this one, it arrived wrong. ⛔ The table's 「none was born false」 is a statement
  about those five rows, not about this cardinal. It is not restated as 14: a cardinal in an
  entry that publishes verbatim is derived once and then never again, and the bullets above
  already ARE the set. Which face declares each of them is `ObjectKanbanSchema`'s answer, and
  `tsc` already reads it.
  
  So naming `ObjectKanbanSchema` alone — the remedy the original card implied — would have
  been wrong in the other direction: it drops four declared reads and the `'kanban'`
  registration.
  
  ## Not affected
  
  Widening a member of an exported prop type is additive: every caller that passed a
  `KanbanSchema` still compiles, and the union claims exactly the accept set the registry
  dispatches to this component — a third node type is still turned away. The runtime is
  untouched; `ObjectKanbanRenderer` still takes `schema: any`, so no shape is turned away
  there either (the objectui#5903 disposition, restated). The view-level `kanban.groupField`
  alias, `BaseSchema`'s index signature, and `@object-ui/types` are all untouched.
  
  ## Casts this removes
  
  Inside `ObjectKanban.tsx`, three schema-key reads drop their `as any`: `titleField` (two
  sites, now honest because the `object-kanban` arm declares it) and `cardFields` /
  `cardTitle` (already declared; the casts were redundant). `(schema as any).navigation`
  **stays** — `navigation` is declared on neither face, so removing the cast would change
  nothing but the spelling of an index-signature read.
  
  Four of the six in-package fixtures that mount an `object-kanban` board drop their
  `as never` escape for a real `satisfies ObjectKanbanSchema`. The other two are static
  boards (`columns` + inline `data`, no fetch) that author no `objectName`, which
  `ObjectKanbanSchema` declared required **as of 2026-09-06** — objectui#7780's subject,
  and that card made it a record-source presence rule on 2026-09-07; their casts stay,
  now carrying the reason and the card number.
  
  ⏱ **Dated note, 2026-09-30 (objectui#8652).** 「`navigation` is declared on neither face」 in 「Casts this removes」 above was true when written and is falsified by objectui#8652, which declares `navigation` on `ObjectKanbanSchema` on both faces of `@object-ui/types`, by reference to the spec's `NavigationConfig`. The paragraph is kept as written, and is not restated in the present tense.
- 0ead1f6: Declare the `filter` input on every `object-kanban` / `object-calendar`
  registration (objectui#7712) — the html tier stops reporting `unknown-prop` on a
  key the spec declares and both renderers read.
  
  `ObjectKanban.tsx` sends the authored key to the query as `$filter: schema.filter`
  and `ObjectCalendar.tsx` does the same, and `@objectstack/spec`'s
  `ComponentPropsMap` declares `filter` on both blocks (measured: `safeParse`
  accepts it, and refuses an undeclared key by name on the same call). But none of
  the four registrations that publish those two renderers listed `filter` in
  `inputs`, and `sdui-parser`'s `validateTree` reports `unknown-prop` for every key
  no `inputs` entry claims. So an author writing the one spelling that WORKS was
  told it was unknown — objectui#6678's shape, where a correct write draws the same
  diagnostic as a write that does nothing. That is worse than an inert key: it
  actively punishes the correct behaviour, and the honest response to it is to
  delete working metadata.
  
  ADR-0049 enforce-or-remove resolves toward **declare**, not remove: the key has
  live readers on both ends, so the registrations were the side that was wrong. The
  declaration is `type: 'array'` on all four, matching the `filter` that
  `object-grid`'s `GRID_QUERY_INPUTS` and `object-metric` already publish, and it is
  writable as one shape only because objectui#7711 landed first and retired the
  object-shaped `filter.calendar` spelling — `filter` is the query filter and
  nothing else.
  
  Declared per key against the spec rather than derived from the
  `ElementDataSourceMapping` sitting beside these registrations, even though that
  mapping already asserts `filter` is a live query key. Measured, that derivation
  would be wrong: the kanban mapping also carries `limit`, and the spec's strict
  `ComponentPropsMap['object-kanban']` **rejects** `limit` by name, so emitting it
  would publish a key the save gate refuses.
  
  ⚠️ Note for whoever meets this class next: `check:react-blocks-declaration-parity`
  runs manifest → spec, one direction. A key the SPEC declares and the manifest
  omits is structurally outside what that ratchet measures, so fixing these four
  registrations does **not** make the next omission loud. Making that ratchet
  bidirectional is its own card.
- dcbf0b2: **BREAKING (scored `minor` per this repo's version-alignment convention)** — the
  `'kanban'` arm retires four accepted spellings and declares one read it never
  named (objectui#7742, ADR-0049, maintainer decision batch #70, 2026-09-07:
  「同意」).
  
  The accept set moves in **both** directions in one change, which is why the PR
  carries `needs:contract-review`.
  
  ## Narrowing — four keys the `'kanban'` arm no longer accepts
  
  Each is a `?: never` tombstone on the TypeScript face and a named refusal arm on
  the `@object-ui/types/zod` mirror, so a document that names one is **refused by
  name** with the remedy in the message. ⛔ None is dropped instead of refused:
  `BaseSchema` is `.passthrough()`, so a dropped key is *kept*, not refused — the
  failure objectui#7664's own first cut shipped at `onCardClick`.
  
  - **`allowCollapse`, `cardTemplates`, `columnWidths`** — declared on both faces
    since the dialect was carried over, and read by **no registered board**.
    Re-measured for this change over `packages/plugin-kanban/src`, every file
    including tests: 0 hits / 0 files each, with `groupBy` (85 hits / 27 files),
    `cardTitle` (18/9) and `coverImageField` (17/3) firing as controls on the same
    instrument. An author who wrote `allowCollapse: true` validated green and got
    a board that never collapsed off that key. At this change, each capability
    existed on a *different* channel, and the refusal message named it: a lane's
    own `columns[].collapsed` for collapsing, a `templates` component prop for
    card templates, a `useColumnWidths` hook option for widths. Wiring a
    board-level switch to any of them would be new behaviour and is not ordered
    here. `CardTemplate` and `ColumnWidthConfig` stay exported — at this change,
    the prop and the hook consumed the types.
  
    ⚠️ **Dated note, 2026-09-25 — the `useColumnWidths` hook has since been
    retired (objectui#8522), so the widths channel named above no longer exists
    and `ColumnWidthConfig` has no `plugin-kanban` reader. `CardTemplate` is still
    consumed, by the `CardTemplates` component's `templates` prop.**
  - **`titleField`** — ⚠️ **not** an inertness retirement, and reading it as one
    gets the mechanism backwards. `ObjectKanban` still reads the key and the read
    stays, because the **sibling `object-kanban` arm declares it and keeps it**
    (objectui#7322 item ②). What retires is *this* arm's acceptance of the legacy
    spelling: one arm, one spelling, and the refusal points at `cardTitle`. A
    `type: "object-kanban"` document naming `titleField` still validates and still
    renders; a `type: "kanban"` one is now refused. The key was never declared on
    this face before — it rode `BaseSchema`'s index signature — so this is the
    first time this face judges it at all.
  
  ## Widening — one key the board reads and no face named
  
  - **`navigation`** is now declared on `KanbanSchema` (both faces), on the gantt
    precedent objectui#5903. `ObjectKanban` reads it to choose the record-detail
    overlay mode and defaults it to a drawer; until now an authored overlay mode
    rode `BaseSchema`'s `[key: string]: any` — admitted, never examined — and the
    read site had to spell itself `(schema as any).navigation`. That cast is gone.
    The member list is `@objectstack/spec`'s `NavigationConfig` by reference, not
    restated, so the vocabulary cannot fork.
  
  ## `@object-ui/plugin-kanban` — `objectFields` moves from the schema bag to a React prop
  
  `objectFields` (the fetched object's field definitions, which card conditional
  formatting needs so a rule comparing a relation sees the stored foreign key) is
  now a **React prop on `KanbanRendererProps`**, a sibling of `schema`, rather than
  a member of the `schema` bag. `ObjectKanban` — the one caller that fetches the
  object definition — injects it there. Callers that render `KanbanRenderer`
  directly and passed `objectFields` inside `schema` must move it to the prop.
  
  ⚠️ **What this closes, stated at the arm level** — measured through the real
  `SchemaRenderer`, not assumed. It closes the *schema read path*, and on the
  `'kanban'` arm that closes the key outright: `ObjectKanbanRenderer` serves that
  type key and discards its rest-spread (`void _props;`), so an authored
  `objectFields` on a `type: "kanban"` node reaches nothing. It does **not** make
  `objectFields` unreachable to an author in general. On the schema-only
  `'kanban-ui'` entry, which `KanbanRenderer` serves directly, the key is absent
  from `SchemaRenderer`'s stripped-metadata list, so it survives that renderer's
  generic prop spread and arrives on the very prop this change adds — an authored
  `objectFields` still reaches `resolveConditionalFormatting` there, as it did
  before, and no schema face declares or judges it. Closing that entry is a
  separate change and is not made here.
  
  Superseded in this release by objectui#8818: `objectFields` is now on
  `SchemaRenderer`'s stripped-metadata list, and the legacy `props` alias bag
  drops it too, so an authored `objectFields` reaches no component prop on any
  type key. The `'kanban-ui'` entry itself was also retired in this release
  (objectui#8257). The paragraph above describes the tree this entry was written
  against.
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
- 6f864cf: **BREAKING** — `quickAdd` is retired on `object-kanban` (objectui#8285, ruling B of
  the director seat's decision batch #91: the board does not grow an inline
  record-creation write path). This is objectui's half; `@objectstack/spec` 17.5.0
  already tombstones the same key in `ComponentPropsMap['object-kanban']`.
  
  **Why it never did anything.** The Quick Add control is gated on BOTH `quickAdd`
  and an `onQuickAdd` handler. `onQuickAdd` is a host-supplied function that no JSON
  document can carry, and `ObjectKanban` supplies none of its own, so an authored
  `quickAdd: true` parsed green and drew nothing.
  
  - **`@object-ui/types`** — `ObjectKanbanSchema.quickAdd` is `?: never` on the
    TypeScript face and a `retirementTombstone()` on the zod mirror: an authored
    value is refused BY NAME (`invalid_type` at `quickAdd`, carrying the remedy), not
    stripped. A tombstone rather than a deletion, because `BaseSchema` ends
    `.passthrough()` and a deleted member would be kept silently.
  - **`@object-ui/plugin-kanban`** — `ObjectKanban` no longer forwards `quickAdd` to
    the board, on every `object-kanban` entry point (the registered tag, the
    `kanbanComponents` map, a host mounting `ObjectKanban`). So even a document that
    carries both halves of the pair draws no control. `KanbanRenderer` is unchanged:
    a React host that mounts it directly still passes `quickAdd` and `onQuickAdd` on
    its `schema` and gets the control.
  - **`@object-ui/sdui-parser`** — the interim `inert-quick-add` warning is removed,
    with its four exports `checkKanbanQuickAdd`, `INERT_QUICK_ADD`,
    `QUICK_ADD_HOST_TYPES` and `QUICK_ADD_KEY`. It was declared interim until the
    spec refused the key by name; that has landed, and with the key retired on every
    face the tier's own `unknown-prop` warning ("has no prop quickAdd") is true and
    is the whole remedy on a constrained-JSX page, which cannot write the handler
    anyway. Severity is unchanged (warning), so no page that saves today stops saving.
  
  **Migration.** Delete `quickAdd` from `object-kanban` nodes; it never drew a
  control there. To offer Quick Add, mount `KanbanRenderer` from
  `@object-ui/plugin-kanban` in a React host and pass both `quickAdd` and
  `onQuickAdd` on its `schema`. Code that switched on the `inert-quick-add`
  diagnostic code, or imported one of the four removed names, drops that branch:
  the key now draws `unknown-prop` like any other prop the block does not have.
  
  `ObjectKanbanSchema.onQuickAdd` is retired on `object-kanban` too, by objectui#11234
  in the same release: on that element it was never called, because its partner is
  gone. The Quick Add pair on `KanbanRenderer` is unchanged.
- 1434bb4: **BREAKING (scored `minor` per this repo's version-alignment convention)** —
  `useColumnWidths` is removed from `@object-ui/plugin-kanban`, together with its
  `UseColumnWidthsOptions` and `UseColumnWidthsReturn` types (objectui#8522,
  maintainer ruling: remove).
  
  The hook kept per-column widths in `localStorage`, and no kanban board read
  them: a board sizes its lanes from its own width (`columnInlineStyle` in
  `KanbanImpl`, derived on every render), and no kanban component accepts a
  per-lane width. The published 17.6.0 entry exports the hook and both types, so
  an import of it compiled and ran while changing nothing on screen.
  
  ## Migration
  
  - `import { useColumnWidths } from '@object-ui/plugin-kanban'`, and the type
    imports `UseColumnWidthsOptions` / `UseColumnWidthsReturn`, no longer resolve.
    Delete the import and the call. Nothing replaces the hook, and removing the
    call changes no rendered width, because no board ever consumed what it
    returned.
  - The `localStorage` key `objectui:kanban-column-widths` (and its per-board form,
    that key followed by `:` and the `storageKey` you passed) is no longer written
    or read by any package. Values already stored in a browser are inert; remove
    them if you want the storage back.
  - `ColumnWidthConfig` stays exported from `@object-ui/types` and from this
    package. This change does not retire it.
  - The objectui#7742 entry in this same release (batch #70, the `kanban` arm)
    names a `useColumnWidths` hook option as the channel for column widths. That
    channel is gone with this change, and no other channel replaces it. This
    change adds a dated note to that entry saying so, leaving its declaration
    untouched.
- d79f525: `navigation` is declared on the `object-kanban` and `object-calendar` blocks, by reference to `@objectstack/spec` (objectui#8652). This is the objectui half of the maintainer ruling on that card: the spec declares the key on both element entries from 17.5.0, and objectui now mirrors it.
  
  - `@object-ui/types`: `ObjectKanbanSchema.navigation` and `ObjectCalendarSchema.navigation` are declared on both published faces with the spec's `NavigationConfig` type — the same type the grid, view, gantt and map schemas use. Until now the key was admitted and never examined: `navigation: { mode: 'not-a-mode' }` passed both faces while the spec refused it. It is now refused at `navigation.mode`, and a member the spec does not declare inside the block is refused too. A parse adds no default to the block, so a board or calendar without the key still opens a record in a drawer.
  - `@object-ui/plugin-kanban`: the `object-kanban` registration publishes `navigation` in its `inputs`, so the designer offers it.
  - `@object-ui/plugin-calendar`: the `object-calendar` and `calendar` registrations publish `navigation` in their `inputs`, and `ObjectCalendar` reads the key without a cast.
  
  What a click does with each member is unchanged. `page`, and a block written without `mode` (which resolves to `page`), open the record page through the record navigator the host publishes (objectui#11293); under a host that publishes none, such as an embedded renderer, they still open nothing. The published input descriptions say so.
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
- adf5812: Four node type keys retire, and the kanban and gantt families converge on their
  `object-*` spellings: `kanban` (objectui#8802), `kanban-ui` and `kanban-enhanced`
  (objectui#8257), and `gantt` (objectui#8008). All four were ruled by the
  maintainer in one batch on 2026-09-09.
  
  **⛔ No stored document moves.** The strings `kanban` and `gantt` name two
  different things at two different layers, and only one of them is retiring:
  
  | layer | value | who writes it | retired? |
  | --- | --- | --- | --- |
  | stored `NamedListView.type` | `"kanban"`, `"gantt"` | `CreateViewDialog`, persisted per tenant | **no — untouched** |
  | node type key | `kanban`, `gantt` | hand-authored JSON | **yes** |
  
  `ObjectView`'s `switch (viewType)` maps a stored view type onto the node type it
  renders, and it already emitted `object-kanban` and `object-gantt` — as it does
  for all twelve stored view types. So every kanban and gantt view any user ever
  created through the console already renders through the surviving spelling.
  Nothing in a tenant database changes, and ⛔ nothing should be migrated there.
  
  **What each retirement was, measured.** Three of the four were
  registration-only: no schema face in `@object-ui/types` ever declared
  `kanban-ui`, `kanban-enhanced` or `gantt` as a component node type, so
  unregistering is the whole retirement. The bare `kanban` key was the exception —
  it had a declared arm on both faces (`KanbanSchema` in `complex.ts` and its Zod
  mirror), and a plain deletion there would have been the objectui#7664 failure:
  `BaseSchema` is `.passthrough()`, so a document naming a dropped key validates
  green and renders nothing. It therefore retires as a **named refusal**: the Zod
  union keeps an arm claiming the literal and answers a `{ "type": "kanban" }`
  document with a message naming `object-kanban` as the remedy, while the
  TypeScript half is the absence of the arm from `ComplexSchema` and of the key
  from `SchemaRegistry`, so `tsc` refuses it at the authoring site.
  
  **⭐ This closes objectui#8818's `objectFields` hole — for that ENTRY, not for
  the class.** `SchemaRenderer` strips a fixed enumerated metadata list and
  spreads the rest as React props; `objectFields` is not on that list, and
  `KanbanRenderer` — the component the `kanban-ui` key resolved to — declares
  `objectFields` as a real prop, so an authored value reached the predicate layer
  with no schema face judging it. With the registration gone, no authored node
  reaches that component through the registry. ⚠️ The **class** is still open: the
  hole returns the moment another registered renderer declares an `objectFields`
  prop. objectui#8818's option (a) — stripping at the `SchemaRenderer` boundary —
  is what would close the class.
  
  Superseded in this release by objectui#8818: option (a) landed, so the class
  is closed as well. `objectFields` is now on `SchemaRenderer`'s stripped-metadata
  list, and the legacy `props` alias bag drops it too, so an authored
  `objectFields` reaches no component prop on any type key. The paragraph above
  describes the tree this entry was written against.
  
  **⚠️ What the `kanban` arm took with it, stated because it is the cost of this
  change.** That arm was the only schema face that ever declared `columns`,
  `cardTitle`, `swimlaneField`, `grouping` and `navigation`, the only one that
  refused `allowCollapse` / `cardTemplates` / `columnWidths` / `titleField` /
  `draggable` / `onColumnAdd` / `onCardAdd` by name, and — through
  `columns: KanbanColumn[]` — the only one that judged a lane's `cards`
  (`240b80f31`).
  
  ⭐ **The sentence that stood here — «The surviving `ObjectKanbanSchema` face
  declares none of them» — is retired, and the two reasons it failed are DIFFERENT
  defects (objectui#9713).** It is replaced by a dated reading rather than silently
  overwritten, because half of it was true when written and erasing that would be a
  false record of its own:
  
  | key named just above | on `ObjectKanbanSchema` when this entry was written (`adf581278`, 2026-09-10) | on `main`, 2026-09-17 | what moved |
  | --- | --- | --- | --- |
  | `columns` | not declared | **declared** | objectui#8913 (PR objectui#8989), six hours after this entry was written |
  | `cardTitle` | not declared | **declared** | objectui#9606 (PR objectui#9709) |
  | `titleField` | **declared** | **declared** | nothing — the sentence was never true of this key |
  | `allowCollapse` | **declared**, a live `z.boolean().optional()` | **declared**, as a `retirementTombstone()` | objectui#8801 retired it; it was declared on this face throughout |
  | `swimlaneField`, `grouping`, `navigation`, `cardTemplates`, `columnWidths`, `draggable`, `onColumnAdd`, `onCardAdd`, and a lane's `cards` | not declared | not declared | nothing |
  
  ⇒ For `columns` and `cardTitle` the claim **ROTTED**: it was true on 2026-09-10 and
  was falsified afterwards by cards that had no reason to read this file. For
  `titleField` and `allowCollapse` it was **BORN FALSE**: those two are named above as
  keys the `kanban` arm refused BY NAME — which the surviving face indeed does not do
  — but the surviving face declared both of them the whole time, and «declares none of
  them» said otherwise. ⛔ Do not restate any of this in the present tense: a pending
  entry publishes verbatim into the CHANGELOG, and an undated present-tense claim
  about another file is the construction that failed here.
  
  ⛔ Nothing about an `object-kanban` document changes: it was never judged by the
  `kanban` arm, so all of those keys have always ridden `BaseSchema`'s index
  signature there. What is gone is the `kanban` document that had them. Declaring
  them on `ObjectKanbanSchema` would WIDEN a published accept set, which is a
  maintainer ruling and not part of this one; every one of these readings is
  pinned where it can be seen rather than left to be rediscovered.
  
  **Migrating.** Replace `"type": "kanban"` with `"type": "object-kanban"` and
  `"type": "gantt"` with `"type": "object-gantt"` in hand-authored documents. The
  `object-kanban` face requires `groupBy` and one of `bind` / `data` /
  `objectName`; a purely static board (lanes carrying their own cards, no record
  source) adds `"groupBy"` and `"data": []`. `kanban-ui` and `kanban-enhanced`
  have no authored documents anywhere in this repository to migrate.
  
  **⚠️ The namespaced spellings retire with the registrations — `view:kanban` and
  `view:gantt` are the same two keys.** `ComponentRegistry.register(type, C,
  { namespace })` stores BOTH `namespace:type` and a bare-`type` fallback, so
  every one of these keys had a namespaced twin that goes with it:
  
  | retired spelling | namespaced twin | author instead |
  | --- | --- | --- |
  | `kanban` | `view:kanban` | `object-kanban` |
  | `gantt` | `view:gantt` | `object-gantt` |
  | `kanban-ui` | `plugin-kanban:kanban-ui` | `object-kanban` |
  | `kanban-enhanced` | `plugin-kanban:kanban-enhanced` | `object-kanban` |
  
  Both spellings are pinned as gone, each against a firing control on the
  surviving key, in `plugin-kanban/src/__tests__/kanban-family-registry-keys-retired-8257.test.ts`
  and `plugin-gantt/src/__tests__/bare-gantt-node-key-retired-8008.test.ts`.
  
  **What an unmigrated `view:kanban` / `view:gantt` node now renders depends on
  the host.** In `apps/console` it renders the protocol **placeholder** panel, not
  the OBJUI-001 "Unknown component type" error: the console calls the opt-in
  `registerPlaceholders()` (`@object-ui/components`, `renderers/placeholders.tsx`)
  *after* its plugin registrations, `view:kanban` and `view:gantt` are both in
  that file's `PROTOCOL_COMPONENTS` list, and the placeholder only claims a key
  nothing else has taken — which, until this change, `@object-ui/plugin-kanban`
  and `@object-ui/plugin-gantt` had. In every other host, which does not call that
  bootstrap, the same node renders OBJUI-001.
  
  **⚠️ `objectui check` will NOT flag either namespaced spelling.** The CLI's
  `known-schema-types.ts` is generated from the repository's real registration
  calls, and the placeholder registration is a real one — so `view:kanban` and
  `view:gantt` are still on that list and still validate green, while the node
  renders a placeholder rather than a board. The bare `kanban` / `gantt` entries
  DID leave the generated list; only the namespaced pair survives, and only
  because of the placeholder. Grep your documents for the namespaced spellings
  directly; do not rely on `objectui check` to find them.
  
  `KanbanRenderer` is still exported from this package's entry point
  (`@object-ui/plugin-kanban`); only its registry key is gone. ⚠️ `KanbanEnhanced`
  is a different case, and the earlier draft of this note stated it wrongly: this
  package's `exports` map has exactly two entries — `.` and `./style.css` — and
  the barrel never re-exported the component, so
  `@object-ui/plugin-kanban/KanbanEnhanced` has never been a resolvable specifier
  for a consumer. At this change, with `kanban-enhanced` unregistered,
  `KanbanEnhanced.tsx` had zero non-test importers, and the file was deliberately
  left in place: deleting published-but-unreachable source is a further narrowing
  and needed its own maintainer ruling, which this change did not have.
  
  ⚠️ **Dated note, 2026-09-25 — that ruling came, and the file has since been
  deleted — objectui#8932.** Later in this same release
  `packages/plugin-kanban/src/KanbanEnhanced.tsx` was deleted, and with it the
  `dist/KanbanEnhanced.d.ts` typings this package shipped for it. The rest of this
  entry is kept as the reading of this change; the objectui#8932 entry states what
  ships.
  
  **⚠️ `@object-ui/sdui-parser`: `QUICK_ADD_HOST_TYPES` loses `kanban` with the
  registration.** The `inert-quick-add` diagnostic (objectui#8285) named the two
  tags `ObjectKanbanRenderer` answered to; one of them retires here, so the set is
  now `{ 'object-kanban' }`. ⛔ Nothing is silently dropped by that narrowing, and
  this is measured rather than argued: `checkKanbanQuickAdd` has exactly one call
  site — `validate.ts`'s per-prop walk — and that walk runs only in the branch
  where the manifest RESOLVED the tag. A tag no registration produces is answered
  one level up by `unknown-component`, an **error**, and its props are never
  walked, so on a manifest built from the live registry a `<kanban quickAdd>` node
  draws `error/unknown-component` and nothing else, against a firing control on
  `<object-kanban quickAdd>` that still draws `warning/inert-quick-add`. Keeping
  `kanban` in the set would have been reachable only through a hand-built manifest
  declaring a component of that name — which, after this retirement, is somebody
  else's component, and the message asserts things about `ObjectKanban` that would
  be false of it. This supersedes the `kanban` half of the objectui#8285 entry.
  
  **The diagnostic's remedy text moves from a tag to a component.** It used to end
  "render `<kanban-ui>` from a React host that passes `onQuickAdd`". That sentence
  is falsified by this change: `kanban-ui` is no longer a node type key, so a page
  written to the old advice draws `unknown-component`. It now names
  `KanbanRenderer` from `@object-ui/plugin-kanban` — still exported, still
  forwarding both halves by identity — which is the surviving way to get the pair.
  `content/docs/plugins/plugin-kanban.mdx` says the same thing the same way.
- 7098eed: One record-overlay shell: all five list-type renderers honour all four overlay
  `navigation.mode` values (objectui#9299, director seat decision batch #128 item
  1, 2026-09-13).
  
  `ObjectGantt`, `ObjectKanban` and `ObjectCalendar` rendered one drawer for every
  authored mode — `modal`, `split` and `popover` silently WERE the drawer, with no
  diagnostic. `RecordDetailDrawer`'s payload is extracted into the new
  `RecordDetailPanel` (shell-free by construction) and mounted through the shared
  `NavigationOverlay`, which is what `ObjectGrid` and `ObjectTree` already used.
  
  User-visible on published surfaces:
  
  - **`modal` / `split` / `popover` now do what they say** on the gantt, the
    kanban and the calendar.
  - **`split` renders.** Each renderer passes its own view as `mainContent`, so
    the board / calendar / chart / tree / grid sits beside the record panel.
    Authored `split` used to render NOTHING on `ObjectTree` — and, measured while
    fixing this, on `ObjectGrid` too.
  - **`popover` is anchored to the element the user clicked** — row, node, bar,
    card, event — instead of degrading to a centred dialog. It was honoured on no
    surface before.
  - **Drawer chrome converges** on the shared shell's header (breadcrumb title,
    close, optional expand) for the three renderers that brought their own.
  - **Drawer widths carry over, they are not reset.** The two drag-resize
    implementations become one: a width persisted under the retired
    `objectui.drawerWidth.OBJECT` is read once, written forward to
    `ov:drawer-width:OBJECT` and removed. One key per object across every view
    type. The default width is unchanged at every viewport (objectui#6584); an
    authored width below `min(60vw, 880px)` now widens to it, which is the shell's
    long-standing policy on grid and tree.
  - **Richer record body on grid and tree** — typed widgets, declared labels,
    honoured `hidden` — wherever the object declares its fields. With nothing
    declared those two renderers keep their own value-inference reading, which is
    what preserves the locale-aware date fallback (objectui#4541), the localized
    empty placeholder (objectui#8491) and the `format` hint (objectui#8920); the
    overlay shell is the shared one on that path too.
  
  New published API: `RecordDetailPanel`, `buildRecordDetailFields`,
  `RECORD_OVERLAY_DEFAULT_WIDTH` (`@object-ui/plugin-detail`);
  `useOverlayAnchor`, `recordOverlayWidthStorageKey`,
  `legacyRecordDrawerWidthKey` and the `popoverAnchorRef` / `legacyStorageKey`
  props on `NavigationOverlay` (`@object-ui/components`). `RecordDetailDrawer`
  keeps its props and is now a thin wrapper over the shared shell. ⛔ No spec
  change.
- a272a4f: An `onCardClick` supplied to an `object-kanban` board runs **once** per card
  click instead of twice, and the published declaration of the key grows the
  second parameter the surviving call actually delivers (objectui#9341, maintainer
  ruling on the card, 2026-09-13).
  
  **This carries a breaking behaviour change** — the `ObjectView` case below. It
  ships `minor` because the repo has a single `fixed` group of 40 packages, so a
  `major` on either package majors all forty; the scope is stated here rather than
  encoded in the bump.
  
  ## `@object-ui/plugin-kanban` — one click, one call
  
  `ObjectKanban` handed the host's function to `useNavigationOverlay` as its
  `onRowClick` **and** called it again itself on the next line. `handleClick`
  gives `onRowClick` full priority — it calls it and returns — so for a host that
  supplied `onCardClick` and no `onRowClick`, one card click ran that one function
  twice: a duplicate navigation, a duplicate analytics event or a double-open,
  depending on what the handler did. The wrapper's second call is gone.
  
  Of the two calls the deleted one was the poorer. `handleClick` forwards
  `onRowClick(record, event)`, so a host can implement Cmd/Ctrl/middle-click; the
  wrapper's call passed the record only. `onRowClick ?? onCardClick` is untouched,
  so which handler wins is exactly what it was.
  
  ⚠️ **The breaking case, to check before upgrading.** A board embedded in an
  `ObjectView` gets `onRowClick` from that parent, so the parent's handler already
  won. What also happened was that the document's own `onCardClick` ran anyway —
  once, through the wrapper. It now runs **zero** times there: the winner of
  `onRowClick ?? onCardClick` answers the click outright. A host that relied on an
  authored `onCardClick` firing alongside a parent `onRowClick` must move that
  work into the parent's handler. Pinned as a reading, not left to be discovered,
  in `packages/plugin-kanban/src/__tests__/cardClickFiresOnce-9341.test.tsx`.
  
  ## `@object-ui/types` — `ObjectKanbanSchema.onCardClick` declares two parameters
  
  ```ts
  onCardClick?: (card: any, event?: any) => void;   // was: (card: any) => void
  ```
  
  The surviving channel delivers `(record, event)`, so the one-parameter
  declaration described only the call that was deleted. Growing an optional second
  parameter is source-compatible in both directions — an existing one-argument
  handler still type-checks, and code that stores the member in a one-argument
  slot still compiles — and that claim is handed to `tsc` rather than asserted, in
  the same pin file.
  
  `event` is `any`, not `HandleClickModifiers`: that interface lives in
  `@object-ui/react`, which depends on `@object-ui/types` and is named in no
  dependency field of it. `BaseSchema`'s own `onClick` / `onChange` / `onSubmit`
  already spell this exact situation the same way. What arrives at runtime is the
  DOM click event `KanbanImpl` forwards, typed `React.MouseEvent` there.
- 55f39ee: **BREAKING (scored `minor` per this repo's version-alignment convention)** —
  `KanbanRenderer` takes `onCardMove` as an explicit React prop, and the
  `object-kanban` document face tombstones the key (objectui#9342, executing the
  `domain:ui` seat's option-B ruling on PR objectui#9338; the objectui#7742 remedy
  `objectFields` took one member over, maintainer decision batch #70).
  
  A `major` is unavailable by convention, not by preference: every package in
  `.changeset/config.json`'s `fixed` group ships as one family whose major tracks
  `@objectstack`, so `scripts/check-changeset-no-major.mjs` rejects a `major`
  declaration outright. Breaking semantics are stated here instead.
  
  ## `@object-ui/plugin-kanban` — the move, and what it breaks
  
  `onCardMove` is now a **React prop on `KanbanRendererProps`**, a sibling of
  `schema`, and is **no longer a member of the `schema` bag**. `ObjectKanban`
  passes its own `handleCardMove` through that prop.
  
  ⚠️ **This narrows a published props surface.** A host that renders
  `KanbanRenderer` directly and wrote the handler inside `schema` must move it to
  the prop: `schema={board} onCardMove={handler}`. A typed host gets a TS error; an
  untyped one gets a silent drop, which is why the change carries
  `needs:contract-review`.
  
  ## `@object-ui/types` — the key is refused by name, as a TOMBSTONE
  
  `ObjectKanbanSchema.onCardMove` is `?: never` on the TypeScript face and
  `handlerKeyRefusal('onCardMove', 'retired', …)` on the `@object-ui/types/zod`
  mirror. An authored `onCardMove` was **accepted and silently dropped** before
  this: `BaseSchema` is `.passthrough()`, so an undeclared key is not refused — it
  stops being judged and the value is KEPT — and `ObjectKanban` then substituted
  its own mover over it.
  
  ⛔ **RETIRED, not a RUNTIME SLOT**, and the two are not interchangeable here. A
  slot keeps the TypeScript twin callable, which would publish a key the
  object-bound board DROPS — the resolution this package's `quickAdd` carve-out
  forbids in as many words. The sibling `onCardClick` is a slot because its
  function reaches the board through a React prop `ObjectKanban` declares;
  `onCardMove` has no such prop, and `5a41ce733` measured that by driving the
  handler the board was actually handed, with `onCardClick` as the lit control on
  the same document and the same render.
  
  ⭐ **Why it took a second card.** The disposition did not move — `5a41ce733`
  already measured `'retired'`. What blocked it was `check:handler-key-reads`,
  which refuses a tombstone while a renderer still reads the key off the document
  ("a tombstone exists precisely because nothing reads the key — it has no read
  site BY CONSTRUCTION"). What that gate cannot see is that the value at the read
  was substituted one hop earlier. Moving the READ is what makes both sides true
  at once, and it drains the key's `KNOWN_UNDECLARED_READS` row.
  
  ## `@object-ui/components` — the doc this makes wrong
  
  `src/renderers/complex/README-KANBAN.md` taught an `object-kanban` document
  carrying `"onCardMove": "(event) => …"` — a function spelled as a string,
  accepted and silently dropped on the day it was written and refused by name from
  now on. It teaches the React prop instead, and its prop table spells the key
  `never`.
- 502eb58: The row/card click props on the view components now declare the modifier
  payload they have always been invoked with (objectui#9357).
  
  `useNavigationOverlay`'s `handleClick` invokes the handler it is given with two
  arguments — the record, and an optional modifier payload (`metaKey` / `ctrlKey`
  / `button`) a host needs to implement Cmd/Ctrl/middle-click. objectui#9360 made
  the hook's own option say so. These components pass a host-supplied prop
  straight into that option, so the value a host writes against them is invoked
  with two arguments too — and every one of these props declared only the record.
  The payload was therefore invisible on the one line a host reads, exactly as it
  had been on the hook.
  
  Thirteen declarations across nine packages now name both parameters:
  
  - `ObjectGridComponentProps.onRowClick`
  - `ObjectKanbanComponentProps.onRowClick` (its sibling `onCardClick`, the other
    arm of the same fallback, already declared both)
  - `KanbanRendererProps.schema.onCardClick`
  - `ObjectCalendar`, `ObjectGantt`, `ObjectMap`, `ObjectTree`: `onRowClick`
  - `ObjectTimeline`: `onRowClick` and `onItemClick`, the two arms of one fallback
  - `ListView.onRowClick`
  - `ObjectGallery`: `onRowClick` and `onCardClick`, likewise two arms of one
  - `RelatedList.onRowClick`
  
  **Source-compatible, and with no refused class.** A one-parameter handler is
  still assignable to the widened signature, and a handler written against the
  widened signature was already assignable to the narrow one — its minimum
  argument count is still one. The second parameter is spelled `any` rather than
  `HandleClickModifiers`, which is the difference that matters for callers: the
  hook's own option names that interface and therefore refuses a handler whose
  second parameter is annotated narrower (objectui#9360 documents that class and
  the one-line remedy). These faces refuse nothing. A host that discovered the
  payload from the implementation and annotated it `React.MouseEvent` — which is
  what actually arrives — keeps compiling. `any` is also the spelling
  `ObjectKanbanSchema.onCardClick` already carries for this same payload
  (objectui#9341) and the one `BaseSchema`'s own `onClick` / `onChange` /
  `onSubmit` use, and it is forced on the published twins in `@object-ui/types`,
  which may not name a type that lives in a package depending on them.
  
  **Runtime behaviour is unchanged.** Nothing is newly called and nothing newly
  passes an argument; only the declarations move.
  
  Three declarations that share the name and the shape are deliberately NOT
  widened, because the value flowing through them is not invoked with the
  payload: `VirtualGrid.onRowClick`, whose second parameter is a row index;
  `ManageViewsDialog.onRowClick`, which receives a view id; and the `data-table`
  family (`DataTableSchema.onRowClick`, `ObjectDataTableSchema.onRowClick`),
  whose renderer invokes with one argument. Widening those would have declared a
  payload that never arrives.
- f7fcc2c: fix(components): Tailwind no longer compiles this package's prose into the published stylesheet
  
  `@object-ui/components`' Tailwind entry opened with a bare `@import 'tailwindcss'`
  — the only one of this repository's four stylesheet entries without a
  `source(none)` pin. Tailwind v4's automatic source detection was therefore ON,
  and it roots at the PROCESS working directory, so it scanned every non-ignored
  file in the package: `CHANGELOG.md`, `README.md`, the markdown beside the
  renderers, `shadcn-components.json`, even an English sentence in a comment inside
  `tsconfig.test.json`. Every class-shaped token in that prose compiled into a real
  rule in the published `dist/index.css`.
  
  The entry now reads `@import 'tailwindcss' source(none);`. It keeps the FULL
  Tailwind import, because this is the root sheet: preflight, the `@theme` block
  and the base layer are emitted exactly as before. Only automatic detection is
  off, so the entry's own `@source` lines are the whole input set — and the
  compiled sheet is now byte-identical whatever directory the build is launched
  from, which it previously was not.
  
  ## Breaking: 23 prose-derived utilities leave `@object-ui/components/style.css`
  
  None of these is emitted by any component under this package's `src`; each one
  existed solely because some prose in the package mentioned it. Grouped by the
  file that was creating it:
  
  - from `CHANGELOG.md` — `cursor-not-allowed`, `flex-shrink-0`, `lg:p-8`,
    `md:text-2xl`, `origin-[--radix-...]`, `pb-20`, `scale-0`, `sm:px-6`,
    `sm:py-4`, `space-y-8`, `w-[--sidebar-width]`, `xl:flex`
  - from `README.md` — `bg-blue-500`, `hover:bg-blue-700`, `text-white`
  - from `README_SHADCN_SYNC.md` — `dark:backdrop-blur-sm`, `dark:bg-background/95`
  - from the JSON examples in the renderer docs — `bg-blue-50`, `bg-gray-50`,
    `h-[600px]`, `h-[800px]`
  - from `shadcn-components.json` — a variant of `origin-[--radix-` ending in a
    typographic ellipsis
  - from a prose comment in `tsconfig.test.json` — `invert`, which is an ordinary
    English word there
  
  Two of them are worth calling out. `flex-shrink-0` is a deprecated Tailwind v3
  alias this repository deliberately migrated away from, and it was shipping only
  because the changelog entry announcing that migration names it.
  `w-[--sidebar-width]` and the `origin-[--radix-` pair are the v3 bracket syntax,
  shipping only because the changelog entry recording the move to v4 syntax quotes
  the old spelling. A consumer who had come to rely on any of the 23 should add it
  to their own Tailwind sources; they were never this package's to publish.
  
  ## Fixed: three sibling packages get back classes their own components emit
  
  The plugin stylesheets subtract every rule `@object-ui/components` already
  ships, so any class the prose invented was subtracted out of THEIR sheets while
  their components still emitted it — under-styled published packages with a green
  build. Restored by this change:
  
  - `@object-ui/plugin-kanban` — `h-[600px]`, `sm:px-6`, `sm:py-4`
  - `@object-ui/plugin-grid` — `bg-blue-50`, `cursor-not-allowed`
  - `@object-ui/fields` — `bg-blue-50`, `bg-blue-500`, `bg-gray-50`, `text-white`
  
  The same mechanism was also a loaded gun for the release lane: `changeset:version`
  writes changeset bodies into `packages/components/CHANGELOG.md`, so a changeset
  that merely QUOTED a class name promoted it to a real utility in this sheet and
  stripped it out of the plugin sheets at the next release. That is no longer
  possible for these four packages — which is why this body can safely quote 23
  class names.
  
  ## Why `minor` rather than `patch`
  
  Removing utilities from a published stylesheet is a contraction of a published
  artifact, so it carries a breaking semantic. This repository does not ship
  `major` outside the `@objectstack` major-sync release, and marks its own breaking
  changes `minor` with the break spelled out — which is what the section above is.
- dea17b4: Honour `columns[].collapsed` on the registered kanban board (objectui#9628).
  
  The key was declared on **both** published faces of the `object-kanban` arm — the lane
  element of `ObjectKanbanSchema` (`objectql.ts` and its Zod mirror) and the runtime lane
  `KanbanColumn` (`complex.ts` and its mirror) — and read by `KanbanEnhanced` alone, a
  module no production source imports. An authored `{ "id": "todo", "title": "To Do",
  "collapsed": true }` therefore parsed green on both faces and reached a board that did
  nothing with it: `KanbanImpl`'s only collapse is the SWIMLANE row's, held in viewer
  state under `objectui:kanban-collapsed:<swimlaneField>` and never keyed to a lane's
  declared value. That is the ADR-0049 declared-but-unhonoured shape.
  
  **The repair is at the reader, not at the declaration.** Retiring the key would narrow a
  published accept set, and it would also strand objectui#8801's retirement tombstone,
  which names `KanbanColumn.collapsed` as where lane collapse lives. Honouring it moves no
  accept set in either direction: both faces already declare the member, and
  `@objectstack/spec` declares the lane element as `z.unknown()`, so the protocol neither
  names the key nor refuses it. Nothing that parsed before parses differently now.
  
  **What an authored `collapsed: true` does.** The lane renders narrowed to a title spine
  with its cards withheld, on **both** of the board's layouts — the flat lane and the
  column cells of each swimlane row — and its heading becomes a disclosure the viewer can
  open. That is the meaning `KanbanEnhanced` already gave the key, so the platform states
  one behaviour for it rather than two.
  
  The authored value is the lane's **initial** state. A viewer's own toggle wins after
  that and survives the data refreshes that rebuild the lane objects: the board holds the
  viewer's overrides and resolves them against the current prop, rather than copying the
  authored flags into state where every refetch would re-collapse a lane the viewer had
  opened. A lane whose cards could never be reached again — and whose drop target was
  blind — would have been a worse board than the one that ignored the key.
  
  **No change to a board that does not author the key.** The disclosure appears only on a
  lane that declared `collapsed: true`, so an omitted key and an authored `collapsed:
  false` are indistinguishable, and a board authoring neither renders the DOM it rendered
  before. The published `describe` text and docblocks on both faces, the plugin README and
  the plugin docs page stop pointing authors at the unregistered board.
- de5d400: A page size with nothing declared is now the one `@objectstack/spec` declares for
  `pagination.pageSize`, on every surface that has a pager; a fetch that has no
  pager keeps its own fetch batch, which does not follow it (objectui#9853).
  
  "Page size" now means one page, and only where there is a pager. The grid,
  the list and the board read the display default from the spec (`PaginationConfigSchema`)
  instead of keeping numbers of their own, so it is declared once, in the protocol.
  `@objectstack/spec` 17.5.0 declares **50**. The views that fetch one window and
  page nothing keep a fetch batch of their own, with the value they had, so no
  view loses records it could reach before.
  
  ⚠️ **Visible change where no page size is declared.** Measured on the renderer
  with `@objectstack/spec` 17.5.0. Declare `pagination: { pageSize: N }` (or, on a
  board, `limit`) to keep an old count:
  
  | surface (nothing declared) | before | after |
  |:--|--:|--:|
  | `object-grid` that fetches its own rows: rows per page, and the `$top` of each page fetch | 50 | 50 (unchanged) |
  | `object-grid` over inline `data`: rows per page | 10 | **50** |
  | grouped `object-grid`: groups per page | 10 | **50** |
  | grouped `object-grid` over a data source that groups on the server: rows per group page (`$top`) | 50 | 50 (unchanged) |
  | `list-view`, grid view (paged on the server): rows per page, and `$top` | 100 | **50** |
  | `list-view`, every view it does not page (kanban, calendar, gallery, timeline and the rest, and a grouped grid): the one fetch's `$top` | 100 | 100 (unchanged) |
  | `object-kanban` with no `limit`: the board's `$top` | 100 | 100 (unchanged) |
  
  What changed underneath:
  
  - **`@object-ui/plugin-grid`.** `ObjectGrid` falls back to the spec's display
    default on every page it shows, with no local number behind it: if a future
    spec stops declaring the default, the module throws at load instead of
    inventing one. The old "server window" constant is renamed
    `DEFAULT_FETCH_BATCH_SIZE` and keeps its value. Since grouping moved to the
    server, it is read only when the grid groups a window of rows in the browser
    because the server does not group it (a grouping key the principal may not
    read), and never as a page size. The grouped view's rows-per-page selector
    also lists the size in force when it is not one of its fixed steps.
  - **`@object-ui/plugin-list`.** `ListView` splits its undeclared fallback by
    whether the view pages. The grid view, which it pages on the server, falls
    back to the spec's display default. Every other view falls back to a fetch
    batch of 100, the value it had. A declared `pagination.pageSize` sizes the
    window on every view, as before. With no declared size, switching between the
    grid view and an unpaged view now changes the window, so the list fetches
    again: one request, whose `$top` is the fetch batch. That qualifies the
    objectui#10512 note in this same release, which says a switch into a dataset
    chart with no user filter set issues no new request: it still holds when a
    page size is declared. A refused page size still warns, and the warning names
    the fallback that view actually used.
  - **`@object-ui/plugin-kanban`.** The board's default `limit` is renamed from
    `DEFAULT_KANBAN_LIMIT` to `DEFAULT_KANBAN_FETCH_BATCH_SIZE` and stays 100. Its
    diagnostic for a refused `limit` now calls it the board's fetch batch.
  
  The display default follows the `@objectstack/spec` a host installs. A host
  that resolves an older spec gets that spec's default, on every surface alike.
  
  Released as `minor`, not `major`: this repository keeps its major aligned with
  `@objectstack/spec`, so the behaviour change is spelled out here instead.

### Patch Changes

- c9e073a: fix(plugin-kanban): `object-kanban` honours the binding's `dataSource.sort`
  
  The per-element binding declares `{ object, view, filter, sort, limit }` for every
  block, and `object-kanban` accepted `dataSource.sort` (or a named view's `sort`)
  and then dropped it: the board's fetch carried no `$orderby`, with no error and no
  warning. `OBJECT_KANBAN_DATA_SOURCE` now maps `sort`, and the fetch lowers it onto
  `$orderby` through `convertSortToQueryParams`, the same way the calendar, map,
  gantt and timeline blocks do. Lanes bucket records in fetch order, so the declared
  order is also the order of the cards inside each lane. With no declared `sort` the
  query is unchanged.
  
  `@object-ui/types`: doc comments only. The `ObjectKanbanSchema` notes that said the
  board has no `schema.sort` read site now say that the board reads it only as the
  gate's carrier for `dataSource.sort`. No top-level `sort` key is declared on
  `object-kanban`, because the spec declares none.
- 4a3d500: `object-kanban` re-reads its cards when the data-invalidation bus (`notifyDataChanged` from `@object-ui/react`) reports a change to the object it queries (objectui#10572). A write that bypasses the data source — a page action over raw HTTP, a flow, a server action — fires no `onMutation`, so a board on a page used to show it only when the whole page was remounted. External, bound and inline cards are still the host's to refresh.
- d435e96: fix(plugin-kanban): a failed load no longer keeps `ObjectKanban` on its error screen after a later load succeeds (objectui#10663)
  
  `ObjectKanban` set `error` when its fetch failed, and the render returns the
  error screen early whenever `error` is set. Nothing ever cleared it. Every later
  load that succeeded still wrote its cards, but the board stayed on the error
  screen until it remounted. Since objectui#10572 the board re-reads on every
  data-invalidation event, so one failed background re-read was enough.
  
  The current run of the fetch now clears the error when it commits cards: those
  cards answer the current query, so the earlier failure no longer describes the
  screen. This is the rule objectui#10578 set for `ObjectGantt`. The clear sits
  inside the run's existing `isMounted` guard, so a superseded run cannot clear
  the current run's error. The error is not cleared when a run starts; it stays
  until cards land.
  
  A failed background re-read is still reported: the board has no silent mode, so
  it shows the error screen rather than keeping the last good cards, and the next
  re-read that succeeds takes the screen back.
- f9c06ef: Every data node that sends its own authored `filter` into a query now resolves the spec's context tokens first (objectui#10666). With `filter: [['owner', '=', '{current_user_id}']]` these nodes used to send the literal token; they now send the signed-in user's id, and `{current_org_id}` resolves to the active organization:
  
  - `object-calendar`, `object-map` and `object-tree`, on both the object query and the inline (`provider: 'value'`) query;
  - `object-gantt`, `object-kanban` and `object-timeline`;
  - `record:related_list` and `record:line_items`, where the node's own filter is combined with the parent-record condition;
  - the `element:repeater`, `element:number` (both the `aggregate` filter and the `find` fallback) and `element:record_picker` page elements.
  
  `list-view`, `object-grid` and `object-gallery` already did this, and are unchanged.
  
  **New in `@object-ui/react`: `useResolvedFilter(filter, scope)`.** Pass it a node's authored filter and `useFilterScope()`. It resolves the filter through `@object-ui/core`'s shared `resolveFilterPlaceholders` and holds the result: re-rendering with an equal filter (even one rebuilt inline on every render) hands back the same value, so a fetch effect keyed on it does not run again, while a structurally different filter or a change of signed-in user or organization resolves again. A filter with no token to resolve is handed back as the value you passed in. The hold is the one `list-view` and `object-gallery` used privately; `plugin-list` now imports it from here, and no second copy remains in that package.
  
  What changes for an app:
  
  - A filter with no placeholders reaches the query as before, unchanged.
  - Nodes that re-queried whenever the host rebuilt an equal filter inline (`object-calendar`, `object-gantt`, `object-kanban`, `object-map`, `object-tree`) no longer issue those redundant queries.
  - Date macros such as `{today}` in these nodes' own filters are now resolved in the browser's local time, as they already are for `list-view`, `object-grid` and `object-view`. Before, they reached the server as literals, and the server resolved them in the tenant's time zone.
  
  `@object-ui/types`: the `filter` docblocks on `ObjectMapSchema`, `ObjectTreeSchema`, `ObjectGanttSchema`, `ObjectCalendarSchema`, `ObjectKanbanSchema`, `ObjectChartSchema` and `ObjectGallerySchema` (and the matching zod descriptions) no longer say the filter is forwarded verbatim; they say its context tokens are resolved first. No type changes.
- 6cd5ae3: The `object-kanban` `navigation` input description said `openNewTab: true` "outranks the mode". That does not hold for `none`: `useNavigationOverlay` checks `mode === 'none'` before `openNewTab`, so `{ mode: 'none', openNewTab: true }` opens nothing. The description in `src/index.tsx` now says `openNewTab` outranks every mode except `none` (objectui#11168 slice 5, from objectui#8652).
  
  `src/__tests__/kanbanNavigationMembers-8652.test.tsx` pins both halves: `openNewTab` beside each overlay mode opens a new tab and no overlay, and beside `none` it opens nothing. Behaviour is unchanged.
- 52aad5c: **BREAKING (scored `minor` per this repo's version-alignment convention)** —
  `ObjectKanbanSchema.onQuickAdd` is retired on `object-kanban` (objectui#11234).
  This completes ruling B of the director seat's decision batch #91
  (objectui#8285): the object-bound board does not grow an inline record-creation
  write path, and the Quick Add pair stays with a React host.
  
  **Why it did nothing.** After objectui#8285 retired `quickAdd`, `onQuickAdd`
  stayed a runtime slot. A host-supplied function reached the board by identity,
  and on `object-kanban` it was never called, because the Quick Add control is
  gated on both halves of the pair. A TypeScript host or an AI that wrote the key
  compiled and got nothing.
  
  - **`@object-ui/types`** — `ObjectKanbanSchema.onQuickAdd` is `?: never` on the
    TypeScript face, and `handlerKeyRefusal('onQuickAdd', 'retired', …)` on the
    zod mirror. An authored value is refused BY NAME (`custom` at `onQuickAdd`,
    the same code as before), and the message now says RETIRED instead of RUNTIME
    SLOT. This narrows a published TypeScript face: a typed host that wrote the
    key on an `object-kanban` node now gets a type error.
  - **`@object-ui/plugin-kanban`** — `ObjectKanban` renders an internal board
    that takes the Quick Add pair only as explicit props, and it supplies neither
    half. The internal board is not exported. `check:handler-key-reads` refuses a
    tombstone while a renderer on the registration still reads the key off the
    document, and this change removes that read from the `object-kanban` path.
    `KanbanRenderer` is unchanged for a host: it reads `schema.quickAdd` and
    `schema.onQuickAdd` exactly as before, and the control draws and calls the
    host's function.
  
  **Migration.** Delete `onQuickAdd` from `object-kanban` nodes and from any
  `ObjectKanbanSchema` object a host builds. It was never called there. To offer
  Quick Add, mount `KanbanRenderer` from `@object-ui/plugin-kanban` in a React
  host and pass both `quickAdd` and `onQuickAdd` on its `schema`.
  
  The objectui#8285 entry's closing note, which said `onQuickAdd` stayed a runtime
  slot on `object-kanban`, is amended in this change to match.
- 062943f: `@object-ui/plugin-grid` and `@object-ui/plugin-kanban` now publish a stylesheet —
  `"./style.css"`, mapped to `dist/index.css` and compiled at build time from the package's
  own sources (objectui#4929, maintainer ruling 2026-08-17, Direction 1).
  
  **What was broken.** Only `@object-ui/components` and `@object-ui/fields` shipped CSS, and
  each scans its own `src` only, so a class used exclusively by a plugin could not appear in
  either sheet BY CONSTRUCTION. A published-state Vite app that installed one of these two
  plugins and followed the quick-start rendered the grid or the board with **25 themed
  utilities that had no source anywhere in the world** — `bg-muted/10`, `bg-card/60`,
  `text-muted-foreground/60`, `ring-primary/40` and friends, ordinary appearance classes —
  plus ~103 plain ones. Re-measured on the merged tree: the 21 the card listed all still hold,
  and four more (`[&>h3]:text-foreground/80`, `border-l-primary/40`, `border-primary/30`,
  `hover:text-primary`) that its literal-grep method could not see.
  
  The plain utilities a consumer could in principle regenerate by pointing `@source` at the
  package's `dist`. The themed ones they cannot, at all: they resolve `@theme` tokens declared
  in `packages/components/src/index.css`, which that package does not publish. A build inside
  this monorepo is their only possible producer — which is why the fix is a stylesheet we
  ship, not documentation teaching consumers to hand-declare the theme and scan
  `node_modules` (the advice objectui#4858 had just retired from the guides).
  
  **The shape**, inherited from `@object-ui/fields` (objectui#4059): each package gains
  `src/index.css` that `@reference`s the components entry — theme tokens, the class-based
  `dark` variant and the animate plugin become available for resolution while emitting
  nothing — plus `scripts/build-css.mjs`, which subtracts every rule components' published
  sheet already ships. So these are **supplements, imported after** the components sheet, and
  they are 16.30 kB and 11.41 kB rather than another ~170 kB each:
  
  ```css
  @import 'tailwindcss';
  @import '@object-ui/components/style.css';
  @import '@object-ui/fields/style.css';
  @import '@object-ui/plugin-grid/style.css';
  @import '@object-ui/plugin-kanban/style.css';
  ```
  
  Add a line only for the plugins you install; no other `@object-ui/plugin-*` package
  publishes a stylesheet yet. The build step is shared
  (`scripts/build-plugin-stylesheet.mjs`) so it is the pattern the next one inherits rather
  than a file to copy, and it refuses to write a sheet that fails any of four assertions — no
  rule may vanish, the subtraction must have removed something, the class count may not pass
  a leak ceiling, and named themed utilities only this build can produce must still be
  present.
  
  Nothing is removed and no existing import changes: a consumer who does not import the new
  sheets is exactly where they were, and the guides' "do not scan `node_modules`" advice
  stays correct — it is now correct for plugins too.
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
- 7c96c94: Four more private copies of the reference-bearing field family converge onto
  `@object-ui/core`'s `EXPANDABLE_FIELD_TYPES`, and the "fourth and last private copy" claim
  that `paramToField` still stated is corrected (objectui#5874, objectui#5875).
  
  Each copy diverged from the published family in BOTH directions, so this is a behaviour
  change on every face and not a refactor:
  
  - **`user` and `tree` are now treated as relations.** Both carry the same foreign-key
    storage as `lookup` and resolve through the same expand path (objectui#2032), and each
    face's own stated reason for special-casing `lookup` applied to them verbatim — so
    gaining them restores the rule each face already meant. A `user` / `tree` field is now
    read-only in the quick-look drawer (`RecordDetailDrawer`), where the drawer wires no
    relation picker and a plain text input let a user overwrite the relation with a
    free-form string; it gets the wide layout basis in the record header's highlights strip
    (`HeaderHighlight`), whose inline editor is a record picker; and a field-backed action
    param over one now inherits the picker config it needs (`resolveActionParams`).
  - **`master_detail` is now treated as a relation by `resolveActionParams` too** — it was
    the only face missing that member as well, so a field-backed `master_detail` action param
    inherited no `referenceTo` at all and degraded to the unexplained "paste a record id"
    text input that objectui#3405 exists to prevent.
  - **The undeclarable `reference` spelling is gone from the three field-type faces.**
    Measured against `@objectstack/spec`'s closed `FieldType` vocabulary with live controls
    (`lookup` / `master_detail` / `user` / `tree`) and dead ones (the retired `owner`, plus a
    nonsense spelling): `reference` is absent, so no spec-compliant object schema could
    declare a field that reached those branches. It sat exactly where `owner` sat before
    objectui#4814 retired it — dead weight that read as live capability.
  
  `resolveActionParams` keeps answering for `reference`, deliberately and by a different
  route: it is refused by the spec's `ActionParamSchema` too, but the dialog still accepts it
  from params already authored with it, and that acceptance belongs to the one alias table in
  `paramToField` rather than to a hand-copied membership test. This face now asks the shared
  family over the widget key that table produces — the same expression `paramToField`
  evaluates one step later, so the half that populates a param's picker config and the half
  that forwards it can no longer disagree.
  
  No face copies the set: each calls `.has()` on the object `@object-ui/core` exports, and
  each carries an identity pin (a spy on that `has`) so a member-identical private copy fails
  instead of quietly re-forking the table.
- 3e853c9: Let a producer-marked refusal reach the drag-write surfaces (objectui#5902).
  
  The kanban card-move toast, the calendar drag-to-reschedule toast and the OCC
  conflict dialog each substituted a generic string for a refusal the producer had
  marked as user-facing (`userMessage`), so a user was told "Save failed" where the
  application author had written a sentence addressed to them. All three now read
  the marking through the shared `declaredUserMessage` reader, which covers both
  places the adapter boundary parks it — the typed member on
  `ConcurrentUpdateError` and the details bag on `DataApiValidationError`.
  
  Nothing unmarked changes: the reader answers `null` for it, so every existing
  generic substitution — including the localized "not authorized" message that
  keeps raw server diagnostics away from end users — still governs unmarked
  refusals exactly as before.
  
  The two toasts substitute; the conflict dialog augments. Its description also
  explains what the destructive "Overwrite" button does, which is affordance copy
  that surface owns rather than a refusal message, so the marking leads and that
  paragraph stays.
- a76b18c: `ObjectKanban`'s `resolveDisplay` drops an unreachable relation-type guard, and the rule
  that survives it is pinned (objectui#6063).
  
  The helper that builds card descriptions ended:
  
  ```ts
  const isLookup = isExpandableFieldType(def);
  if (isLookup && isOpaqueId(raw)) return undefined;
  if (isOpaqueId(raw)) return undefined;
  return raw;
  ```
  
  The second line subsumes the first for every input — same `raw` (a `const`, unmodified
  between the two lines), same predicate, and `OPAQUE_ID_RE` carries no `g`/`y` flag, so
  repeated `.test()` on it is stateless. `isLookup` was computed, branched on and discarded.
  
  **No behaviour changes on any board.** The card named a second reading — that the
  unconditional line was the mistake and only relation columns were meant to suppress
  id-shaped values — and it was rejected on evidence rather than by tidying first: the
  helper's own docblock declares both clauses, the same predicate is already applied with no
  type gate to the incoming `description` a few lines down, and `objectDef` is optional at
  that read, so a type gate would suppress nothing on exactly the boards whose object schema
  is thin or absent. That reading is now a red test, not a comment.
  
  Deleting the branch also deleted this path's read of `@object-ui/core`'s
  `EXPANDABLE_FIELD_TYPES`, so objectui#5874's identity pin for this face is re-anchored onto
  the read that is live — `buildExpandFields`, on every fetch — where the membership delta is
  observable on the wire (`$expand`) as well. That pairs the identity pin with the
  behavioural counter-probe #5874 had to record as missing.
- 7d2a689: `ObjectKanban` no longer queries twice on mount (objectui#6271). A standalone board issued
  its first `find` before the object definition resolved — so `buildExpandFields` saw no
  fields and that query carried no `$expand` at all — then issued a second, expanded one once
  the definition landed:
  
  ```
  ['deal', { $top: 100 }]
  ['deal', { $top: 100, $expand: ['owner'] }]
  ```
  
  The definition now GATES the query instead of refining it afterwards: one query per mount,
  carrying the expansion the first time.
  
  Decided on measurement rather than on the two shapes' relative appeal. The first response
  never reached the screen in the regimes that matter: with the schema resolving no slower
  than the row query (profiles schema/find = 30/30, 30/60, 5/30 ms), the definition lands
  first, the effect re-runs, its cleanup flips `isMounted` false, and the unexpanded rows are
  discarded on arrival — a DOM probe polling every 2ms for a title only that response carried
  never fired once. What the gate costs is one schema resolution ahead of the query, and that
  read is cheap and shared: one small GET behind the same discovery call `find` already
  awaits, served thereafter from `MetadataCache` (5-minute TTL, concurrent readers coalesced
  onto one request). Measured against the real `ObjectStackAdapter` over loopback HTTP, 22
  reads of one object produced exactly one metadata request and every read after the first
  returned in 0.01ms. End to end the board is not slower for it — same harness, before →
  after, time to the fully populated board: 156.9 → 145.2ms (30/30), 119.8 → 110.6ms (30/60),
  54.7 → 52.4ms (5/30).
  
  The gate is on the definition read having **settled**, not on the definition being truthy:
  an adapter that exposes no `getObjectSchema`, and a read that throws, both settle with
  nothing to report and the board falls through to an unexpanded query rather than waiting
  forever. Boards fed rows by a parent (`data`, `bind`, inline `schema.data`) are untouched —
  they never ran this effect, and they still read the definition for lane titles and labels.
  
  The `isOpaqueId` suppression in the card-description path is unchanged and keeps its
  comment beside it: part of what it hid was this fetch ordering, but unexpanded rows still
  reach it from parents that pass rows they fetched without `$expand`, from author-supplied
  data, and from backends that decline an expansion.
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
- f08bcd9: `FieldEditWidget` now delivers the NON-DOM half of the contract it declares.
  
  objectui#7009 made the factory forward its declared DOM pass-through block. The rest of
  `FieldWidgetComponentProps` was still dropped: `error`, `onUploadingChange`, and the whole
  "Host plumbing" block (`dataSource`, `dependentValues`, `dependsOn`, `dependsOnLabels`,
  `emptyHint`, `onSelectRecord`, `onCreateNew`). A host could pass any of them with no type
  error and the widget never received it — the "declared but not delivered" class this
  package treats as first-class.
  
  `error` was the live one. `InlineFieldInput` has passed `error` into this factory since
  PR #7109 and the factory dropped it, so an inline-edit control that had failed validation
  never reported `aria-invalid`: a sighted user saw the red hint, a screen-reader user was
  told nothing. The kanban `RequiredFieldsDialog` had the same hole from the other side — it
  computes the validation state and could not hand it over — and now passes `error`, so its
  controls are marked. Delivering `error` buys the a11y MARKING only; the message text stays
  with the host, per the objectui#3222 contract.
  
  The keys travel through a new sibling executor, `toHostProps` (exported alongside
  `toDomProps`), never through the DOM whitelist — none of them is DOM-legal, and routing a
  `dataSource` adapter there is the `[object Object]` leak that whitelist exists to stop.
  Three compile-time assertions make the two executors partition the contract, so a future
  declared key cannot go undelivered silently.
  
  `dataSource` precedence is stated rather than left to emerge: a host's explicit
  `dataSource` prop WINS over `SchemaRendererContext`. That is the order `LookupField`
  already implements; the factory is a conduit and resolves nothing. A host that passes no
  `dataSource` keeps reading the context exactly as before, so no in-repo host changes
  behaviour.
- 7c3df8f: The settled-schema convergence, and the gantt's duplicate query gated
  (objectui#7225, maintainer ruling B, 2026-09-02).
  
  `useSettledSchema` was extracted and published in PR #6690 with exactly **one**
  non-test adopter (`ObjectTree`, the component that had an actual defect —
  objectui#6481's unkeyed latch). `ObjectKanban`, `plugin-view/ObjectView` and
  `ObjectCalendar` kept their own hand copies of the same shape, so a published
  export was owed compatibility forever **and** the duplication it was named for
  stayed. All three now call the hook.
  
  The migration is a pure deduplication with no behaviour delta — the hook was
  extracted *from* these three shapes, so each becomes a one-line call.
  `ObjectCalendar`, which objectui#6482 named as the obstacle, fits via the
  recipe the hook's own doc comment prescribes for it by name: pass the data
  source as `undefined` for a render that must not read metadata
  (`hasInlineData ? undefined : dataSource`), so "inline value data set" is
  expressed as "there is no source to read from" rather than as a second enable
  flag. GATE PLACEMENT stays local in all three, which is what #6482 ruled and
  what made the calendar's obstacle a non-obstacle: it was about the gate half.
  
  **One observable change:** `ObjectKanban`'s rejected definition read now logs
  on `console.error` with a `[useSettledSchema]` prefix instead of
  `console.warn`. Its test spy moves with it, and now asserts on the channel
  rather than merely silencing it.
  
  **The gantt's duplicate query is gated** (ask 2 of the card; #6482's
  undischarged half). `ObjectGantt` listed `objectSchema` in `reload`'s
  dependency list, so every load issued two unbounded queries — the first with no
  `$expand` at all. Measured on this component across three latency profiles, the
  cost is not the mild "round trip bought and thrown away": when the metadata
  read is the slower of the two, which is the common case on a cold
  `MetadataCache`, the user sees the full three-step paint — raw foreign-key ids,
  back to the loading placeholder, then the expanded rows. It now issues one
  query, already expanded.
  
  Gating the gantt required its schema resolution to settle on EVERY exit
  (objectui#7232): the hand-rolled effect returned without settling on
  `!effectiveDataSource`, on `!resource` and in its `catch` — harmless while
  nothing waited on it, and a chart that never loads once something does.
  `useSettledSchema` settles on all three by construction, which is what makes
  the gate safe; both exits are pinned.
  
  ⛔ Gating is not capping. The row ceiling on these fetches is objectui#7210's
  separate ruling, in its own commit on the same branch.
- c4f775a: Keep the kanban column-header row visible when swimlanes are on (objectui#7303).
  
  Turning swimlanes on for a board — `grouping.fields[0].field`, which is the only
  authorable route, since `KanbanConfigSchema` is strict and rejects
  `kanban.swimlaneField` — removed the status column titles from the screen. They
  stayed in the DOM, at the right coordinates, painting nothing, so the board read
  as an unordered card wall: the lane told you the caliber of the work and nothing
  told you its state.
  
  The cause is a flexbox rule rather than a paint bug. The header row is a flex
  item of the swimlane region (a `flex-col` inside a height-bounded board), and its
  `overflow-x-auto` makes it a scroll container — which zeroes a flex item's
  automatic minimum size, so it may legally be shrunk to height 0. The lanes below
  keep `overflow: visible`, so their own automatic minimum size clamps them at
  content height and they refuse to shrink; the moment the lanes overflowed the
  board, the entire deficit landed on the one shrinkable item. The row now carries
  `shrink-0`, which takes it out of that pool.
  
  Note the trigger, because it decides who saw this: the collapse needed the lanes
  to OVERFLOW the board's bounded height. A board short enough to fit rendered its
  titles normally, which is why this presented in the field as "sometimes the
  column labels are missing" rather than as a flat breakage of swimlanes.
  
  Measured in Chromium 1194 at 1600×1000 on the component's own rendered markup:
  header row height 0 → 24, header cell 0 → 24, and `elementFromPoint` at a title's
  own centre returning the lane-collapse button before the fix and the title itself
  after it. Nothing else about the layout moves — the row keeps its `pl-36 sm:pl-44`
  alignment with the lane content rows, and the non-swimlane board is untouched.
- d327b9c: FLS-gate the `$expand` projection at the seven remaining `buildExpandFields`
  call sites (objectui#7429).
  
  objectui#7215 / PR #7229 gated the two projection sites in its scope
  (`ObjectGrid`, `ListView`). objectui#7230 / PR #7428 gated four more
  (`ObjectCalendar`, `ObjectGantt`, `RecordDetailView`, `DetailView`). This
  closes the seven that were left: `ObjectKanban`, `ObjectTree`, `ObjectView`
  (the non-grid record-fetch effect), `ObjectMap`, `ObjectGallery`,
  `ObjectTimeline`, and the metadata-admin `PagePreview`'s record-binding fetch.
  
  **All seven pass no column list at all**, which makes every one of them the
  sharp shape: `buildExpandFields` reads an absent column list as "no column
  restriction" and falls back to **every declared relation on the object**,
  denied ones included. So each of these components asked the server to resolve
  the object's full relation set by default, not by configuration — the
  ordinary shape of each surface, not a corner of it.
  
  **`PagePreview` is the one site where the judged principal is not the page's
  eventual audience.** It calls the browser's own `fetch` with
  `credentials: 'include'` rather than `DataSource.find`, so it runs under
  whichever session is loading the Studio preview. Gating on that same session's
  `usePermissions()` is still the correct principal: it is exactly the request
  the browser is about to make, on its own credentials, regardless of who later
  opens the published page.
  
  **Reproduced before it was fixed**, as a failing test per site (and, for the
  two sites — `ObjectView`, `PagePreview` — where the gate was implemented
  before its test was run red, a reverse-verification: the gate was reverted,
  all four denial-and-set pins on each went red, and the two deferral/positive
  control pins stayed green, before the gate was restored).
  
  **Grading, measured rather than assumed** — the same reading objectui#6898,
  #7215 and #7230 recorded: against ObjectStack's own server this is
  defence-in-depth, not a live disclosure. `plugin-security`'s
  `FieldMasker.maskRecord` deletes every unreadable key from each returned row
  and objectql's expand path writes the resolved record back under that same
  key, so one statement removes the expanded object and the bare id alike; the
  expansion sub-read is itself gated (the referenced object's full CRUD + RLS +
  FLS treatment, objectstack#7626). It is load-bearing for any backend that does
  not strip, and the client-request side is real regardless.
  
  **Nothing a permitted view did stops working.** The gate judges each site's
  `buildExpandFields` OUTPUT, which contains only the object's declared
  reference-bearing fields, so the "`checkField` answers false for an
  undeclared key" trap cannot be reached. An unanswered permission policy
  filters nothing. `buildExpandFields` itself is unchanged.
  
  `@object-ui/permissions` is added to `dependencies` for `plugin-kanban`,
  `plugin-tree`, `plugin-map`, `plugin-timeline`, and `plugin-view` — the fifth
  one objectui#7429's own dependency count missed (it named four); `plugin-list`
  and `app-shell` already had it.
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
- 2af1fa7: `KanbanSchema` / `KanbanColumn` / `KanbanCard` / `CardTemplate` /
  `ColumnWidthConfig` are now the `@object-ui/types` declarations, re-exported
  from this package rather than declared in it (objectui#7664, maintainer ruling
  (a)). Nothing this package renders changed and every existing import keeps
  resolving; what changed is that `safeValidateSchema` in `@object-ui/types` now
  validates an authored `type: 'kanban'` document against this very shape, so a
  board that validates is a board these renderers draw.
  
  **The shape is not member-for-member what this package declared — it is that
  shape plus four members**, counted off `origin/main`'s
  `plugin-kanban/src/types.ts` (19 members on `KanbanSchema`, 6 on
  `KanbanColumn`, 7 on `KanbanCard`) against the `@object-ui/types`
  declarations:
  
  - **`onCardClick` is DECLARED for the first time.** This package's dialect
    never had the member, while `KanbanRenderer` has always forwarded
    `onCardClick={schema.onCardClick}` — an undeclared read (objectui#7742). It
    is declared here as a `#6124` RUNTIME SLOT: callable on the TypeScript face,
    refused by name on the mirror, like the `onCardMove` and `onQuickAdd` beside
    it in the same forward block.
  - **Four `?: never` tombstones** carry the retired declarative face's keys
    under the same `'kanban'` key so those spellings keep being refused by name:
    `draggable`, `onColumnAdd` and `onCardAdd` on `KanbanSchema`, and `color` on
    `KanbanColumn`. None of the four was ever a member of this package's dialect;
    each is refused, not silently accepted, because the retired face taught it.
    The full accept-set statement is on the sibling `@object-ui/types` entry.
- 2d80456: `object-kanban` / `view:kanban` and `object-calendar` / `view:calendar` now DECLARE seven
  spec-carried keys their renderers already honoured, so the html tier stops reporting working
  metadata as `unknown-prop` (objectui#8201, the backlog objectui#8176 exposed).
  
  Board: `groupBy`, `cardTitle`, `titleField`, `swimlaneField`, `coverImageField`.
  Calendar: `defaultView` (the spec's three-member enum) and `locale`.
  
  No renderer behaviour changes — every one of these keys was already read and already acted on;
  what changes is that authoring tools can now discover them and the save gate agrees with the
  validator. Both tags of each block now spread ONE shared `inputs` list, so the two published
  surfaces cannot drift apart by hand-copy.
- 5591f03: A Kanban lane header over a windowed fetch now says `77+` instead of `77`.
  
  **The defect.** `object-kanban` fetches with a real `$top` (objectui#4025) and then
  groups **what came back** into lanes client-side, so `col.cards.length` counts fetched
  rows that fell into this lane — not the size of the group. Over any object holding more
  rows than the window every lane number is wrong and they sum to the window. Measured in
  a consuming app on 200 records: the board displayed **77 · 19 · 2** against a true
  **88 · 46 · 28 · 14 · 9 · 15**.
  
  The expensive part is that those numbers look right. 77 · 19 · 2 is a plausible funnel;
  there was no ellipsis, no "100 of 200", no styling difference — nothing prompting the
  reader to distrust a number that then travels into a status report.
  
  **The fix is not a better number, it is an honest one.** This component does not have a
  group total and cannot compute one: that needs a server-side group-count aggregate over
  the whole filtered set, which is a separate change. What it can stop doing is claiming a
  total it never fetched. When the fetch comes back **saturated** — at least as many rows
  as the window allowed — every lane header on the board renders `77+`, which is precisely
  what a count over a window establishes: *at least* 77. A fetch that came back short of
  its window is the one case where the client knows the result set was exhausted, and
  there the bare number is the truth and is kept. Rows handed to the board whole (inline,
  bound or external `data`) never passed through this window and keep the bare number too.
  
  `DEFAULT_KANBAN_LIMIT` is unchanged, deliberately: raising it moves the threshold
  without touching the property, and every board above the new number would fail exactly
  as silently.
  
  **The boundary case is resolved towards the true statement.** A board holding exactly
  the window is indistinguishable from a truncated one from the client side — both answer
  a `$top: N` query with N rows — so such a board renders `77+` for a lane that really
  holds 77. "At least 77" is TRUE there, whereas the bare "77" is FALSE on every truncated
  board. The marker is conservative; it is never wrong.
  
  All three lane headers move together — the flat column header and the swimlane layout's
  column-title row and lane rows — through one `laneCountLabel` helper, so a board cannot
  be honest in one layout and silently wrong in the other. Pinned by
  `laneCountHonesty-8307.test.tsx`, which reads the rendered header text (a threaded flag
  dropped one render short of the DOM would ship the identical silent board) and carries
  the exactly-at-the-window row and both negative controls.
- 4fa0eb9: A kanban board now answers its `cardTitle` / `titleField` choice ONE way on every surface
  (objectui#8308).
  
  `ObjectKanban` resolved the same authoring choice — which record field titles a card, spelled
  `cardTitle` with `titleField` as its legacy alias — in two places with two different operators:
  `||` in the card list and `??` in the record-detail drawer's heading. Those differ on exactly
  the falsy-but-present values, and on a string key that value is the empty string, so a board
  authored `{ cardTitle: '', titleField: 'name' }` titled its CARDS from `name` while its DRAWER
  heading fell through to the `Record #<id>` floor — one authored document, two answers.
  
  The pair is now read once, through the exported `resolveKanbanTitleField`, and both sites call
  it. `''` is UNSET on either key — `cardTitle` names a record field and `''` can name none, so
  it falls through exactly as an absent key does and `cardTitle` wins when NON-EMPTY. That is the
  precedence the registry already published in prose ("`cardTitle` wins when both are authored"),
  extended to the one case that prose never covered; nothing in the tree had said what `''` meant
  here, which is what let the two operators drift apart. A board that authors a non-empty
  `cardTitle`, or only `titleField`, resolves exactly as before on both surfaces.
- 8a4a106: `object-kanban` / `view:kanban` now DECLARE the four array/object-armed spec keys the board
  already honoured — `data`, `cardFields`, `grouping` and `conditionalFormatting` — so the html
  tier stops reporting working metadata as `unknown-prop` (objectui#8313, slice 2a of
  objectui#8201).
  
  No renderer behaviour changes: every one of the four was already read and already acted on.
  What changes is that authoring tools can discover them, and that each declared description now
  states exactly HOW MUCH of the key this board honours — `grouping` only at
  `grouping.fields[0].field` and only as the fallback for `swimlaneField`, `cardFields` as bare
  field names rather than entry objects, `data` as a fetch suppressor as well as a value — so a
  declaration cannot recommend a write the renderer would drop.
- 18b6a75: Kanban cards: key the title-dedupe skip set off the shared name-field resolver
  
  A kanban card printed its record title twice — once as the card heading, once as
  the first row of the card body. `ObjectKanban` resolves each heading through
  ADR-0079's `getRecordDisplayName`, then builds a skip set so the title field's
  raw value is not rendered again as a card field. That skip set read
  `objectDef.NAME_FIELD_KEY`, a key nothing produces: `@objectstack/spec@17`'s
  object schema declares `nameField` (canonical) and `displayNameField` (its
  deprecated alias), and `NAME_FIELD_KEY` occurs nowhere in the framework tree —
  this repo reads it only as the last rung of the compatibility ladder inside
  `record-title.ts`, and never emits it.
  
  So the read was always `undefined` and the skip set collapsed to its five
  hard-coded literals (`name` / `full_name` / `title` / `subject` /
  `display_name`). Any object whose name field is spelled otherwise duplicated its
  title, which made the defect universal on AI-built apps — their objects name
  fields `visit_title`, `owner_name`, `<entity>_name` — and invisible on
  hand-built objects whose name field is literally `name`.
  
  The skip set now reads `@object-ui/core`'s `resolveNameField`, the name-space
  twin of the resolver that produced the heading, so the two agree on which field
  titles the object: declared `nameField` / `displayNameField` / `NAME_FIELD_KEY`,
  otherwise the type-aware derivation.
  
  Deliberately one rung, unlike the same dedupe in `record-details.tsx`, which
  also carries `deriveTitleField`: that ladder filters a synthesized field list,
  whereas this one filters an author-declared `cardFields`, where dropping a field
  the author asked for is a worse failure than a repeated title. A regression test
  pins both directions, including an object whose declared and derived pointers
  disagree.
- b6d07df: A horizontally scrolled swimlane Kanban board now keeps every column title over its own
  column (objectui#8448).
  
  **The defect.** The swimlane layout paints its column titles once, in a row above every
  lane, and then paints each lane's cells in a row of its own. Both rows were
  `overflow-x-auto`, so they were **independent scroll containers**: scrolling a lane
  sideways moved that lane and nothing else. Measured in Chromium at 1600x1000 with five
  columns, driving one lane to `scrollLeft: 298` left the header row at `0` — the `Open`
  title at x=200 above an Open lane cell at x=-97. The row overflows at ordinary widths
  there (`scrollWidth` 1840 against `clientWidth` 1552), so this was not an edge case at
  narrow viewports.
  
  Nothing errored. The board simply reported the wrong status for every card on screen,
  which is worse than the height-0 header row objectui#7303 fixed: that one failed loudly,
  this one reads as a working board.
  
  **The fix is one horizontal axis for the whole board.** The header row and every lane row
  now share a single scroll position: scrolling any of them scrolls all of them, in either
  direction, and a lane expanded after the board was already scrolled joins the axis where
  the board is rather than at 0. The two rows already carry the same left indent and the
  same column widths (objectui#7303, objectui#8508), so an equal scroll position *is* the
  alignment.
  
  Per-lane independent horizontal scrolling is gone. Nothing asked for it: no prop, no
  authorable schema key, no stored view setting and no test in this package held two lanes
  at different positions — the package's only other `scrollLeft` reader is the flat
  layout's mobile column indicator, which is untouched and stays off this axis.
  
  Nothing about the board's vertical arrangement changed — no `overflow-y`, no height
  bound, no sticky positioning — and the header row remains a scroll container that is not
  shrinkable, the invariant objectui#7303 pinned.
- f3ee584: fix(plugin-kanban): make swimlanes below the fold reachable
  
  A swimlane board's lane region was `overflow-hidden` while being shrunk to the
  board's bounded height, so any lane past the first screenful could not be
  reached by any gesture — the region had no scroll affordance and the document
  did not scroll either (measured in Chromium at 1600x1000: region `scrollHeight`
  2104 against `clientHeight` 1000, two of three lanes lost).
  
  The region now owns a vertical scroll (`overflow-y: auto`) and the column-header
  row sticks to the top of it, so the column titles stay visible over their own
  columns while you scroll through the lanes. The board stays height-bounded and
  self-contained; nothing about its horizontal axis changes.
- abc1b18: Add `isEmptyValue` to `@object-ui/core` — the weakest common claim about "is
  this value empty": `null`, `undefined`, the empty string, the empty array, and
  never a fifth member (objectui#8496, director seat, decision batch #86).
  
  Five surfaces had each grown their own copy of those four members, and
  objectui#8481 was the third rediscovery of the same hole. They now call the
  shared floor and state their own answer against it: `record:details`'
  `hasCellValue` and `RelatedList` extend it with a trim, `BooleanCellRenderer`
  with every non-boolean, the date cells with every falsy scalar; `JsonCellRenderer`
  declines its `[]` member out loud (the array literal is drawn on purpose) and
  `FileCellRenderer` states "0 files" instead.
  
  Two visible fixes come with it: a gallery card and a kanban card holding an
  empty array in a card field now OMIT that field, as they already did for `null`,
  instead of drawing a labelled "No value" em-dash for it.
- 154fe2a: Container-aware Kanban column sizing now reaches the swimlane layout, not just the
  flat one (objectui#8508).
  
  `KanbanBoardInner` derives a column width from the board's own slot
  (`useResizeObserver` on the wrapper that encloses both layouts) so an embedded board —
  in a panel, a drawer, a pop-out window — sizes to its slot instead of the viewport. The
  docblock over that computation said it "replaces hard-coded `w-[85vw] sm:w-80`", and it
  had exactly one consumer: `KanbanColumnView`, on the flat path. The swimlane layout
  paints plain column cells itself and has no column components to inherit from, so both
  its header cells and its lane cells kept the viewport-relative classes. The sentence was
  true of one of the two layouts, and a swimlane board embedded in a narrow slot — exactly
  the case the feature exists for — was still sized to the viewport.
  
  Both layouts now take their width from one shared `columnWidthClasses(columnStyle)`
  helper plus the same `columnInlineStyle` object, so a container width steps the viewport
  classes aside on either path and its absence (SSR, or before the first observation)
  falls back to them on either path. Nothing about the flat layout's rendered width
  changes; the swimlane header row and its lane rows move together, which is what keeps
  the titles over their columns.
  
  Pinned by `swimlaneContainerAwareColumnWidth-8508.test.tsx`, which reads the inline
  style rather than a rendered dimension — happy-dom performs no layout — and asserts a
  real positive width at each width tier on both layouts, so deleting the viewport classes
  without wiring a width cannot pass.
- 8600557: Kanban: a `columns` prop update now reaches the DOM in the same commit
  (objectui#8534).
  
  `KanbanImpl` mirrors its `columns` prop into `boardColumns` state. That mirror
  was re-synced by a passive `useEffect`, and passive effects run *after* the
  commit — so every prop-driven column change was painted one commit late. A board
  whose data resolved after mount rendered a frame of column headers with empty
  card lists before a second commit filled them in, and any card cell derived from
  data that arrived with the newer prop generation (a field's declared label, for
  one) rendered from the older generation for that frame.
  
  The mirror **stays**. Deriving `boardColumns` from the prop is not available:
  the drag path writes it optimistically and the prop never carries card *order*
  back — a same-column reorder calls no callback at all, and `ObjectKanban`'s
  `handleCardMove` early-returns on `fromColumnId === toColumnId` and discards
  `newIndex`. Order truth is local, so a derived board would roll a committed
  reorder back on the next prop change. What changed is only *when* the mirror is
  aligned: during render (React's documented "adjusting state when a prop changes"
  pattern) instead of in an effect. The reset trigger is byte-identical to the
  effect's — `safeColumns` identity — so the rejected-move rollback of
  objectui#4138 still fires exactly as before, and optimistic reordering is
  unaffected.
  
  ⚠️ This closes **one** of the two first-frame races on this board. The other —
  `KanbanRenderer`'s `React.lazy` chunk load racing the data commit — is untouched
  and still open.
- 326a6e5: Fix swimlane column titles sliding 9px off their columns at the right end of the board
  
  A swimlane board scrolls on one horizontal axis: a scroll handler copies
  `scrollLeft` from whichever row the user drove onto every other row. Equal
  `scrollLeft` is equal alignment only while the rows have the same scrollable
  range, and they did not — the lane content rows carried `px-2` that the
  column-header row did not, making their maximum `scrollLeft` larger. Scrolled
  fully right, the header row clamped at its own smaller maximum and every column
  title sat 9px off its column until the user scrolled back.
  
  The column-header row and the lane content rows now take their horizontal
  padding from one shared constant, so the two ranges cannot drift apart. Measured
  in Chromium at 1600x1000: the worst title/cell offset across the whole range,
  including the extreme right, drops from 9px to the 1px lane-border baseline.
  Card layout inside the lanes is unchanged.
- de1a126: The kanban board no longer announces "No cards" before it has the records
  (objectui#8827).
  
  `KanbanImpl` paints `DataEmptyState` — a `role="status" aria-live="polite"`
  live region titled **No cards** — whenever the board holds zero cards across
  more than one lane. That predicate is an assertion *about the data*, and the
  component was making it before it had the data.
  
  `KanbanRenderer` loads `KanbanImpl` behind `React.lazy`, so the chunk's arrival
  and the records' arrival are two unordered events (this is objectui#8534's
  second half; the mirror half was closed by PR #8825 and is not this). On the
  production shape — lanes derived synchronously from `schema.columns`, rows
  arriving from `ObjectKanban`'s query — the two orderings were measured on
  post-#8825 `main` and they diverge. When the data wins, the Suspense skeleton
  covers the whole window and nothing is announced. **When the chunk wins,
  `KanbanImpl`'s first committed frame carries the authored lanes with zero cards
  and announces a false "No cards" to assistive technology while the rows are
  still in flight.** The only thing hiding it was the lazy skeleton happening to
  be slower than the fetch, and nothing makes it slower.
  
  ## What changed
  
  The empty-state predicate now hangs on **settled**, not on "zero rows".
  `ObjectKanban` derives whether the records it is drawing have settled and hands
  that to `KanbanImpl` through a **package-private context** — not a member of
  the published `KanbanRendererProps`, and emphatically not a member of its
  `schema` bag, which `BaseSchema`'s passthrough would make reachable by an
  author (the shape objectui#7742 / decision batch #70 moved `objectFields` off).
  Nothing here reaches the published surface.
  
  The signal is a **keyed resolution**, not a boolean, following
  `useSettledSchema`'s shape for the same reason it has that shape (objectui#6271
  / #7225): a bare boolean takes the same value for "not started" and
  "finished". `ObjectKanban`'s existing `loading` state is exactly that boolean —
  in standalone mode it initialises `false` and is only set `true` inside the
  fetch effect, so the first frame still reads `loading === false` and wiring it
  into the predicate would have fixed nothing.
  
  The per-lane `kanban.noCards` placeholder takes the same gate. It renders the
  same string, and on a single-lane board the board-level predicate never
  runs — so gating only the live region would have left the false claim alive on
  exactly the boards the live region never covered.
  
  ## What did NOT change
  
  **A genuinely empty board still paints `DataEmptyState`.** The reverse
  regression — "gating on a truthy definition would leave those boards empty
  forever", named in `ObjectKanban.tsx` itself — is what the settle contract
  exists to prevent, and every exit settles: the query succeeding, the query
  throwing, no readable source, the non-fetch record sources (external, bound and
  inline data are settled from the first frame), and the schema-only `kanban-ui`
  entry, which has no `ObjectKanban` and therefore no provider and so takes the
  context's **settled** default. Lanes, headers, counts and drop targets keep
  rendering while the rows are in flight; only the claim is withheld.
  
  No chunk boundary moved, no bundle changed, and no first paint was delayed —
  ordering the chunk against the data (which would trade first-paint time for
  first-frame correctness) remains open on objectui#8827 and is not done here.
- 58b7b3d: Delete `packages/plugin-kanban/src/KanbanEnhanced.tsx` (objectui#8932, ruling of
  2026-09-11, ratified by the maintainer 2026-09-24).
  
  **How the component left the bundle.** Through 17.6.0 the `KanbanEnhanced`
  component shipped inlined in `dist/index.js` and `dist/index.umd.cjs`, reachable
  through the `kanban-enhanced` registry key and the `kanbanComponents` map. It
  leaves the bundle in this release together with that key (objectui#8257 /
  objectui#8802, the kanban and gantt family retirement entry). After that
  retirement, only two test files still referred to the source file.
  
  **What this change removes:**
  
  - the source file;
  - `dist/KanbanEnhanced.d.ts` and `dist/KanbanEnhanced.d.ts.map`, the typings the
    build still emitted for it;
  - the `@tanstack/react-virtual` dependency, whose only consumer in this package
    was that file.
  
  **No supported import changes.** Neither the 17.6.0 `exports` map (`.` only) nor
  this release's (`.` and `./style.css`) has a `./KanbanEnhanced` entry. Neither
  entry point exports the component by name. `@object-ui/plugin-kanban/KanbanEnhanced`
  is not a resolvable specifier.
  
  **If you deep-imported it** through a path into
  `node_modules/@object-ui/plugin-kanban/dist/` that the `exports` map does not
  allow, that path reached `dist/KanbanEnhanced.d.ts` in 17.6.0. Those typings had
  no `dist/KanbanEnhanced.js` beside them, and now the path reaches nothing. Render
  the one registered board, `object-kanban`, instead. `KanbanCard` and
  `KanbanColumn`, which the module re-exported, are still exported from
  `@object-ui/plugin-kanban`. The card-formatting rule type it aliased is
  `KanbanConditionalFormattingRule` in `@object-ui/types`. `KanbanEnhancedProps` is
  gone along with the component.
  
  **If you import `@tanstack/react-virtual` yourself** and got it only through
  `@object-ui/plugin-kanban`, declare it in your own `package.json`.
  
  **`style.css`.** This package's stylesheet, `@object-ui/plugin-kanban/style.css`,
  first ships in this release (objectui#4929). It is built after this deletion, so
  it does not carry the three utility rules only that module used:
  `border-border/50`, `text-yellow-500` and `shadow-xl`.
- 7db4a81: Fix `bucketCardsIntoColumns` double-bucketing every record on a board whose lane
  ids are not strings (objectui#8993).
  
  The function decided lane membership **twice**, with two key types:
  
  - **injection** reads `groups[col.id]`, and a property read coerces its key — a
    lane `{ id: 1 }` correctly picks up the group stored under `'1'`;
  - **the leftover sweep** (objectui#2792) built its known-id `Set` from the RAW
    `col.id` and filtered `Object.keys(groups)`, which are always strings. Since
    `new Set([1]).has('1')` is `false`, every record the injection had just placed
    was swept a second time into the trailing "Uncategorized" lane.
  
  ⇒ A numeric-id board rendered **every card twice**. Silent by nature: the board
  draws, only the totals fail to reconcile.
  
  The repair is on the sweep side — the set now holds the same key spelling the
  property read uses, so both decisions agree. ⛔ Not on the injection side:
  making that read strict would break the coercion lanes depend on, and the string
  control could not catch it. A symbol id is the one key a property read does not
  stringify, so it is kept as-is rather than pushed through `String()`, which
  throws on symbols; `Object.keys` never yields a symbol, so such a lane keeps the
  reading it has today.
  
  **Visible change.** A board whose metadata already hits this — a picklist whose
  option `value` is a number, which reaches the renderer as a lane id through a
  path no schema guards — showed each card twice, once in its lane and once in
  "Uncategorized". It now shows each card once. The trailing lane still collects
  records whose group value matches no lane, which is objectui#2792's job and is
  pinned alongside the repair.
  
  `@object-ui/types` carries prose only: the lane-id `describe()` and TSDoc that
  stated the double-render as current behaviour now state it as repaired. The
  authored `id` stays `string` — one declared lane-id type beats two.
- 1e0e46a: Fix the Kanban bucketer throwing (and mis-bucketing) when a record's `groupBy` value
  is a member name of `Object.prototype` (objectui#9043).
  
  `bucketCardsIntoColumns` built its label-to-lane map and its grouping accumulator as
  prototype-bearing object literals and then keyed both from **record data**, which no
  schema guards — `@objectstack/spec` narrows the lane `id` (objectui#8913), not the
  values stored in the grouped field. A stored value of `'toString'`, `'valueOf'` or
  `'hasOwnProperty'` therefore hit the inherited METHOD in the accumulator: it is truthy,
  so the array was never created and `.push` was called on a function, thrown during
  render — the user saw a blank board or an error boundary with nothing naming the
  offending record. `'constructor'` and `'__proto__'` took the other branch (they survive
  the `.toLowerCase()` on the label-map read) and were grouped under the stringified
  inherited member instead of their own value. A lane legitimately declared with one of
  these option values was worse still: writing `labelToColumnId['__proto__']` invoked the
  `__proto__` setter and was silently ignored, and the injection read `groups[col.id]`
  answered `Object.prototype`, which spreads as "not iterable".
  
  Both maps are now created with `Object.create(null)`, so every key is answered by what
  the function stored. A `hasOwnProperty` guard was not used: it closes the reads only,
  and the `'__proto__'` hazard is on the writes.
  
  Records that match no lane keep today's behaviour — they surface in the trailing
  "Uncategorized" lane (objectui#2792), never discarded. Bucketing for ordinary values is
  unchanged.
- 3dd533f: The kanban board's "No cards" announcement no longer depends on how many lanes
  it has (objectui#9045).
  
  `KanbanImpl` derived its board-level empty state from
  `totalCardCount === 0 && boardColumns.length > 1`. The second conjunct is a
  **lane count**, and it made the announcement unreachable on two shapes:
  
  - a **zero-lane** board — no lanes at all, so nothing on screen said anything;
  - a **one-lane** board — the board-level live region never painted, and the only
    "No cards" string was the lane's own dashed placeholder: a plain `span` with
    no `role` and no `aria-live`.
  
  `DataEmptyState` is the board's only `role="status" aria-live="polite"` region,
  so on both shapes a screen-reader user was told nothing at all.
  
  ## Why now
  
  A lane-less `object-kanban` document could not pass validation until
  objectui#9021 made `ObjectKanbanSchema.groupBy` optional, as the protocol
  declares it. A schema-valid `{ type: 'object-kanban', objectName }` now reaches
  a board with no lane key — zero cards, and a silent blank. The predicate is
  older than that card and **this is not a defect #9021 introduced**; the widening
  is what made it reachable.
  
  ## What changed
  
  The predicate asks whether there are any **cards**:
  `totalCardCount === 0`. Nothing else moved — no exported symbol, no schema, no
  published payload.
  
  ⚠️ One consequence did land in the same pull request, and it has its own
  changeset beside this one: making the region paint at one lane made the
  description's `"1 columns"` reachable, so objectui#9170 removes the lane count
  from that description. That change edits no locale pack either, so the sentence
  above still holds for both halves.
  
  ## ⚠️ The lane count was not guarding the loading state
  
  The plausible reading — that `> 1` separated "still loading" from "genuinely
  empty", since a board mid-flight can look lane-less — was measured, not assumed.
  It is wrong: that distinction is carried by a **separate** conjunct,
  `recordsSettled` (objectui#8827), which this change does not touch. A zero-lane
  and a one-lane board are each driven with their query held in flight and
  announce nothing, then announce once it settles with no rows.
  
  ## What a one-lane board now renders
  
  Exactly what a multi-lane empty board has always rendered: the board-level live
  region, and no per-lane placeholder. `suppressEmptyPlaceholder` is unchanged —
  its stated reason is that the board-level state is already saying it, so a
  per-lane copy would be a duplicate, and on a one-lane empty board that reason is
  now **true** where it used to be vacuous. The board-level region is a live
  region and the placeholder never was, so the visible affordance moves up one
  level while the announcement is gained.
  
  ## What did not change
  
  A multi-lane board **with** cards still announces nothing, and a multi-lane
  board with **no** cards still announces — both were already correct and both are
  pinned as non-regressions, not as evidence of this fix. Nothing may announce
  while the records are in flight, on any lane count.
- 3dd533f: The kanban board's "No cards" announcement drops the lane count from its
  description (objectui#9170).
  
  The board-level empty state composed its description by **concatenation**: the
  lane count, a space, then the pack's `kanban.columns` unit word, a bare plural
  with no singular form. Read from the live region's own `textContent`, a one-lane
  board announced `"No cards1 columns"` — and `DataEmptyState` there is
  `role="status" aria-live="polite"`, so this is read aloud.
  
  ## Why the old string was correct until it wasn't
  
  The bare plural was not a latent bug. The empty state used to require
  `boardColumns.length > 1`, so the count in front of `columns` could never be 1
  and the plural always agreed with it. objectui#9045 made the region paint at zero
  and one lane — that widening **is** the accessibility fix — and the one-lane form
  became reachable with it.
  
  ## What changed
  
  The description is gone. The live region announces the title only, at every lane
  count: zero, one and two lanes all read exactly `"No cards"`. The lane count is
  already visible on the board, and read aloud it is noise; the region's job is to
  say that the board holds no cards.
  
  ⭐ That also makes the bare plural safe **by construction** rather than by a
  predicate: there is no number in this region for a plural to have to agree with,
  in any language. The alternative considered — a plural family for
  `kanban.columns` across ten locale packs — was ruled against.
  
  ## What did **not** change
  
  - objectui#9045's predicate is untouched: a zero-lane and a one-lane board still
    announce. Route 3 removes the number, never the announcement, and that is
    pinned as its own case rather than assumed.
  - **No published payload moved.** No locale pack was edited, no key was added,
    renamed or retired. `kanban.columns` stays in all ten packs exactly as it was;
    it now has no call site, and `scripts/check-i18n-dead-keys.mjs` — report-only
    by design — is what judges its fate, in its own time and not here.
  - The provider-less path needs no separate repair for once: a region with no
    number needs no plural logic, and `createSafeTranslation`'s fallback has none.
- dc49246: Refuse a row cap the contract already refuses before it reaches `$top`, at the
  three read points that still forwarded one — `object-kanban`, `object-timeline`
  and each `record:reference_rail` entry (objectui#9925).
  
  Each of these blocks spelled its row cap as a bare `?? DEFAULT`. `??` rejects
  only `null` and `undefined`, so a value the contract refuses was not nullish and
  survived as a real fetch window: it reached the adapter as `$top: 0`, the block
  asked the server for nothing, and the empty board / empty rail / empty card
  named no cause. A negative went out the same way, and a non-integer became a
  fractional window.
  
  All three now go through one resolver per site, mirroring the shape objectui#9853
  landed on `ObjectGrid` and objectui#9897 repeated on `ListView` — one resolver at
  every entry is what keeps the answer single. A refused value is dropped, the
  site's own default is used, and one `console.warn` names the block, the object
  and the value. The warning is conditional and deduped: an absent `limit` and a
  usable one both stay silent, and one declaration warns once rather than once per
  render.
  
  This closes BOTH entrances into these blocks, which is why the repair is at the
  read point. Each block reads one key, and two authoring shapes fill it: a
  `dataSource` binding lowers a named view's `pagination.pageSize` into it, and a
  block with no binding at all carries the authored `limit` straight through. A
  repair at the lowering layer would close only the first.
  
  Refusing these is not a renderer choosing a meaning. `@objectstack/spec` declares
  every one of these members a positive integer — `object-kanban`'s `limit`, the
  element data source `limit` a binding lowers into `object-timeline`'s, and the
  rail entry's own `limit` on `ReferenceRailEntrySchema`.
  
  ⛔ No fallback literal changed. Each site keeps the default it already
  documented; the rail's was spelled inline twice and is now one named constant so
  its two read points cannot drift.
- f20a111: fix(plugin-kanban): the board stops showing a card order it persists nowhere
  
  Dragging a card **within its own column** used to reorder the board on the spot.
  Nothing recorded that order — the same-column branch notified no one, the mover
  returns early when the source and target columns are equal, and the write body
  carries the grouped field and no positional key — so the next data round-trip
  (a refetch, a poll, any reflow from the host) silently put the card back. The
  user performed an action, watched it succeed, and then watched it disappear with
  no error, no toast and no rollback animation.
  
  A card dropped inside its own column now returns to its position. On a
  cross-column move the column change still happens and is still persisted; the
  landing **position** is no longer claimed — the card lands where the data order
  puts it rather than in the slot it was released over, on both data ownerships.
  
  Order persistence is not a capability of this board: there is no declared
  ordering slot in `@objectstack/spec` for one to be written to. Ruled on
  objectui#8826.
- c6ae7b2: Kanban cards no longer draw an empty coloured badge for a card field that resolves to no label.
  
  The explicit-card-field loop's guard (`raw == null || raw === ''`) let an empty array
  through, and the branch it then took for any field carrying declared `options` never
  reached the shared `@object-ui/fields` cell renderers — it resolved a label and colour
  itself. With nothing to resolve, a fully styled, fully coloured pill was drawn with
  nothing inside it, on the most commonly authored shape of all: a picklist that declares
  its options.
  
  Both badge-push sites now decline a badge whose resolved label is empty. This also closes
  the half that has nothing to do with arrays — any value resolving to an empty label drew
  the same pill. A legitimately authored `'0'` label still renders: the test is against the
  empty string, not falsiness.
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
- Updated dependencies [cd2cb41]
- Updated dependencies [7b10bef]
- Updated dependencies [97abedc]
- Updated dependencies [b46c58f]
- Updated dependencies [a507334]
- Updated dependencies [ad694ac]
- Updated dependencies [6f96fca]
- Updated dependencies [afb2284]
- Updated dependencies [3ac2de8]
- Updated dependencies [0aacecc]
- Updated dependencies [28b0658]
- Updated dependencies [63f4f92]
- Updated dependencies [777fca2]
- Updated dependencies [c131d9e]
- Updated dependencies [5f00ff4]
- Updated dependencies [c9e073a]
- Updated dependencies [0361d6b]
- Updated dependencies [7b395d8]
- Updated dependencies [0879812]
- Updated dependencies [588380d]
- Updated dependencies [8cedb0d]
- Updated dependencies [162621b]
- Updated dependencies [b06c3de]
- Updated dependencies [0d379f5]
- Updated dependencies [4c6f549]
- Updated dependencies [80c5412]
- Updated dependencies [6cc910b]
- Updated dependencies [061f5e8]
- Updated dependencies [879ecac]
- Updated dependencies [c2dabf0]
- Updated dependencies [2dd4d3f]
- Updated dependencies [e686f4d]
- Updated dependencies [212c451]
- Updated dependencies [a04b06d]
- Updated dependencies [4ab4f1b]
- Updated dependencies [fa5fbd9]
- Updated dependencies [5f44cc6]
- Updated dependencies [b57107d]
- Updated dependencies [e3ea4f9]
- Updated dependencies [65f1e8d]
- Updated dependencies [fd6f5da]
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
- Updated dependencies [cc4366d]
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
- Updated dependencies [d999617]
- Updated dependencies [93a689d]
- Updated dependencies [4357a27]
- Updated dependencies [e5f4343]
- Updated dependencies [3261e64]
- Updated dependencies [f5178a2]
- Updated dependencies [2ad3671]
- Updated dependencies [39bf246]
- Updated dependencies [8740e86]
- Updated dependencies [d22b37b]
- Updated dependencies [9cbe4db]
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
- Updated dependencies [8848ce4]
- Updated dependencies [f905090]
- Updated dependencies [3cd6c5e]
- Updated dependencies [5bb855d]
- Updated dependencies [9c78ebe]
- Updated dependencies [12809a5]
- Updated dependencies [9c78ebe]
- Updated dependencies [12809a5]
- Updated dependencies [9c78ebe]
- Updated dependencies [12809a5]
- Updated dependencies [7afc81d]
- Updated dependencies [f9c06ef]
- Updated dependencies [93a5585]
- Updated dependencies [5ad3b88]
- Updated dependencies [21eb61a]
- Updated dependencies [f9d772b]
- Updated dependencies [bf14b64]
- Updated dependencies [4345558]
- Updated dependencies [97b6c21]
- Updated dependencies [26ca2ad]
- Updated dependencies [41ae65b]
- Updated dependencies [184cfe1]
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
- Updated dependencies [285e36b]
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
- Updated dependencies [37140f4]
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
- Updated dependencies [27ae632]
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
- Updated dependencies [62d6f56]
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
- Updated dependencies [3f61eef]
- Updated dependencies [c27b575]
- Updated dependencies [84b275c]
- Updated dependencies [0e6e76b]
- Updated dependencies [bf43afa]
- Updated dependencies [385ebc5]
- Updated dependencies [3a0e7ab]
- Updated dependencies [858eafb]
- Updated dependencies [a8c5509]
- Updated dependencies [c2a8d23]
- Updated dependencies [f4ed238]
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
- Updated dependencies [e420df3]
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
- Updated dependencies [4a1adb7]
- Updated dependencies [185b7a0]
- Updated dependencies [50c73fe]
- Updated dependencies [ca3de72]
- Updated dependencies [83e3f83]
- Updated dependencies [401611b]
- Updated dependencies [2c0ddf2]
- Updated dependencies [4abc0aa]
- Updated dependencies [f560ded]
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
- Updated dependencies [fc7db05]
- Updated dependencies [9ed8d0f]
- Updated dependencies [c73cdb5]
- Updated dependencies [6f5719e]
- Updated dependencies [b34cc14]
- Updated dependencies [ab18797]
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
- Updated dependencies [f66072d]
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
- Updated dependencies [1117414]
- Updated dependencies [6d63cd0]
- Updated dependencies [fc62bb4]
- Updated dependencies [41df893]
- Updated dependencies [0cba1b7]
- Updated dependencies [7c96c94]
- Updated dependencies [4da5109]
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
- Updated dependencies [63d54dd]
- Updated dependencies [7e19d03]
- Updated dependencies [b08b7eb]
- Updated dependencies [1e946c9]
- Updated dependencies [546ddf7]
- Updated dependencies [864154e]
- Updated dependencies [b023625]
- Updated dependencies [75bd83d]
- Updated dependencies [44d075b]
- Updated dependencies [40c479a]
- Updated dependencies [b4393e5]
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
- Updated dependencies [d3005f7]
- Updated dependencies [1e7fe0a]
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
- Updated dependencies [3777538]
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
- Updated dependencies [a439e16]
- Updated dependencies [67fc3b0]
- Updated dependencies [8579e34]
- Updated dependencies [d57db5d]
- Updated dependencies [33a3b3c]
- Updated dependencies [b87f15b]
- Updated dependencies [9409eb9]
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
- Updated dependencies [c4326fe]
- Updated dependencies [4dfdcc3]
- Updated dependencies [6a449fc]
- Updated dependencies [446d93d]
- Updated dependencies [ecd9cb2]
- Updated dependencies [f08bcd9]
- Updated dependencies [98d4108]
- Updated dependencies [0e3b3be]
- Updated dependencies [a29ae2d]
- Updated dependencies [220c18d]
- Updated dependencies [eeb6c2f]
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
- Updated dependencies [854cba3]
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
- Updated dependencies [a338037]
- Updated dependencies [0348bc9]
- Updated dependencies [e8c553b]
- Updated dependencies [2e32ed4]
- Updated dependencies [554e647]
- Updated dependencies [3ed3eec]
- Updated dependencies [7c3df8f]
- Updated dependencies [a4514e8]
- Updated dependencies [6411def]
- Updated dependencies [db3896c]
- Updated dependencies [b9f5ff1]
- Updated dependencies [e75f4c9]
- Updated dependencies [19f1639]
- Updated dependencies [4704aa4]
- Updated dependencies [47547d0]
- Updated dependencies [1bee5d0]
- Updated dependencies [63a8828]
- Updated dependencies [b61d7d8]
- Updated dependencies [858cd72]
- Updated dependencies [cfc9b6d]
- Updated dependencies [dc0a60b]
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
- Updated dependencies [02fe257]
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
- Updated dependencies [fe8f451]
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
- Updated dependencies [592402e]
- Updated dependencies [ad852b6]
- Updated dependencies [6778809]
- Updated dependencies [3a3dd28]
- Updated dependencies [7fb22a1]
- Updated dependencies [ad66d79]
- Updated dependencies [0758bd8]
- Updated dependencies [ee4d19f]
- Updated dependencies [37149ec]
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
- Updated dependencies [e2feb13]
- Updated dependencies [474797d]
- Updated dependencies [704e695]
- Updated dependencies [9dcc545]
- Updated dependencies [d7fecfb]
- Updated dependencies [c13d39e]
- Updated dependencies [a407bd6]
- Updated dependencies [317dbce]
- Updated dependencies [309728c]
- Updated dependencies [c03d03b]
- Updated dependencies [e6ec217]
- Updated dependencies [aa08d7e]
- Updated dependencies [3a43a15]
- Updated dependencies [868e825]
- Updated dependencies [f76f436]
- Updated dependencies [ce45a03]
- Updated dependencies [7cf6f38]
- Updated dependencies [fd9c50a]
- Updated dependencies [421544b]
- Updated dependencies [5cc8c28]
- Updated dependencies [fb01022]
- Updated dependencies [e9d9212]
- Updated dependencies [ecfb693]
- Updated dependencies [639ca9d]
- Updated dependencies [2152962]
- Updated dependencies [40a7c53]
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
- Updated dependencies [cc00c59]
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
- Updated dependencies [0b138da]
- Updated dependencies [3ecc369]
- Updated dependencies [f1190b0]
- Updated dependencies [561abef]
- Updated dependencies [ef52001]
- Updated dependencies [6a4680b]
- Updated dependencies [c3a4273]
- Updated dependencies [abf710d]
- Updated dependencies [093af32]
- Updated dependencies [6df26f0]
- Updated dependencies [1bd1be7]
- Updated dependencies [d234fa9]
- Updated dependencies [adf5812]
- Updated dependencies [0eaed83]
- Updated dependencies [e36acd4]
- Updated dependencies [5058336]
- Updated dependencies [2f6b2bf]
- Updated dependencies [2028b31]
- Updated dependencies [16a1a51]
- Updated dependencies [63601ab]
- Updated dependencies [c372b29]
- Updated dependencies [152f0a7]
- Updated dependencies [8693b85]
- Updated dependencies [e82dad1]
- Updated dependencies [58b7b3d]
- Updated dependencies [e77a003]
- Updated dependencies [84defab]
- Updated dependencies [681d3f1]
- Updated dependencies [969d4f2]
- Updated dependencies [88561fd]
- Updated dependencies [f3bc481]
- Updated dependencies [b79aac2]
- Updated dependencies [93fc0e7]
- Updated dependencies [0601af1]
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
- Updated dependencies [9f5c017]
- Updated dependencies [c271413]
- Updated dependencies [279e48e]
- Updated dependencies [4784bb3]
- Updated dependencies [8700d6d]
- Updated dependencies [8db2a0f]
- Updated dependencies [689953a]
- Updated dependencies [30443fb]
- Updated dependencies [8d3dbb2]
- Updated dependencies [efc1c9c]
- Updated dependencies [7d6439c]
- Updated dependencies [da45e6b]
- Updated dependencies [7533465]
- Updated dependencies [835f0f3]
- Updated dependencies [6d5db7b]
- Updated dependencies [a9d97be]
- Updated dependencies [ed35b44]
- Updated dependencies [e6040ef]
- Updated dependencies [9ba7e9c]
- Updated dependencies [729e851]
- Updated dependencies [96919a4]
- Updated dependencies [345e24a]
- Updated dependencies [3bc1bb4]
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
- Updated dependencies [502eb58]
- Updated dependencies [0ce32d5]
- Updated dependencies [0970a0e]
- Updated dependencies [e427e9c]
- Updated dependencies [bbc9dc3]
- Updated dependencies [02f1813]
- Updated dependencies [1ef89c0]
- Updated dependencies [ba0b61a]
- Updated dependencies [ba0b61a]
- Updated dependencies [ba0b61a]
- Updated dependencies [ac716ff]
- Updated dependencies [e05553c]
- Updated dependencies [697aabc]
- Updated dependencies [f0f3cd5]
- Updated dependencies [ab856ed]
- Updated dependencies [f0f2046]
- Updated dependencies [20f3e65]
- Updated dependencies [bbba098]
- Updated dependencies [87af769]
- Updated dependencies [3be720e]
- Updated dependencies [80a0ecd]
- Updated dependencies [43c0d17]
- Updated dependencies [c3df43a]
- Updated dependencies [d16d0e9]
- Updated dependencies [bbe57fd]
- Updated dependencies [272a530]
- Updated dependencies [462bafb]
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
- Updated dependencies [d0f52e4]
- Updated dependencies [e708426]
- Updated dependencies [33e1697]
- Updated dependencies [3b6d53b]
- Updated dependencies [e22fa12]
- Updated dependencies [1560d46]
- Updated dependencies [a017617]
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
- Updated dependencies [dc49246]
- Updated dependencies [5eabe86]
- Updated dependencies [ca5d671]
- Updated dependencies [32bf2d6]
- Updated dependencies [ff0c384]
- Updated dependencies [af4fb29]
- Updated dependencies [c698a81]
- Updated dependencies [ff5ef1c]
- Updated dependencies [befd40c]
- Updated dependencies [905913c]
- Updated dependencies [9a97800]
- Updated dependencies [6358a2d]
- Updated dependencies [6bca0e4]
- Updated dependencies [81c0bc4]
- Updated dependencies [3c76801]
- Updated dependencies [d06fba8]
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
- Updated dependencies [0b12a33]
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
- Updated dependencies [6c1b105]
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
- Updated dependencies [7e50e84]
- Updated dependencies [ab92940]
- Updated dependencies [a691c0b]
- Updated dependencies [0b1326d]
- Updated dependencies [1e66879]
- Updated dependencies [c5200f0]
- Updated dependencies [af3861f]
- Updated dependencies [2a79e84]
- Updated dependencies [2609812]
- Updated dependencies [515f171]
- Updated dependencies [1f4e029]
- Updated dependencies [4f14ad7]
- Updated dependencies [258d264]
- Updated dependencies [cac64b3]
- Updated dependencies [4bb940b]
- Updated dependencies [17fbbaf]
- Updated dependencies [d8cf1cb]
- Updated dependencies [0d1e702]
- Updated dependencies [b03ba3a]
- Updated dependencies [0068348]
- Updated dependencies [641543f]
- Updated dependencies [8a44390]
- Updated dependencies [8033ad1]
- Updated dependencies [fa140b8]
- Updated dependencies [71cba28]
- Updated dependencies [190fbd0]
- Updated dependencies [c00bf28]
- Updated dependencies [23705b7]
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
  - @object-ui/plugin-detail@17.7.0
  - @object-ui/react@17.7.0
  - @object-ui/core@17.7.0
  - @object-ui/types@17.7.0
  - @object-ui/i18n@17.7.0
  - @object-ui/components@17.7.0
  - @object-ui/fields@17.7.0
  - @object-ui/permissions@17.7.0

## 17.6.0

### Patch Changes

- feb6b16: Grid group headers, compact cards and kanban card badges honour an author-declared option hex, matching the grid cell.
  
  objectui#5141 taught the grid's cell renderer (`SelectCellRenderer`) to render an
  explicitly declared `options[].color` hex as declared instead of quantizing it
  onto one of nine palette families. Four badge call sites in `plugin-grid` and
  `plugin-kanban` still resolved through `getBadgeColorClasses`, which returns a
  class string and therefore cannot carry a runtime colour — Tailwind can only
  emit classes it saw in the source at build time.
  
  The result was worse than the bug it replaced: the same option in the same
  object rendered one colour in a desktop grid cell and a different one in the
  group header above it or on the kanban card beside it. The pre-#5141 state was
  at least uniformly wrong.
  
  All four sites now resolve exactly as the cell does — prefer
  `getBadgeHexAppearance(color)` and use its `className` **and** its `style`,
  falling back to `getBadgeColorClasses` for palette-family names, no colour, and
  every other declaration. The compact card keeps its pipeline-stage heuristic
  when the author declared no colour at all.
  
  Two carriers were widened so the style can reach the element, because these
  badges are not all plain JSX: `GroupRow` takes a `labelColorStyle` alongside
  `labelColorClass`, and a kanban card badge takes `colorStyle` alongside
  `colorClass` (`KanbanCard.badges[]`). Both additions are optional and additive;
  a badge that carries only a class renders exactly as before. The colours ride
  CSS custom properties that the class reads, so a class passed without its style
  paints against undefined variables — the two halves have to travel together.
  
  Behaviour is unchanged for every declaration that is not an explicit hex.
- 3241559: `object-kanban` now caps its fetch with a real top-level `$top`, and honours `limit`.
  
  The board's row cap was written `dataSource.find(objectName, { options: { $top: 100 }, $filter: … })`
  — `$filter` at the top level, where the adapters read it, and the cap one level
  down under `options`, which is not a `QueryParams` key. Nothing in this repo
  reads `params.options` (`convertQueryParams` in `@object-ui/data-objectstack` and
  `ApiDataSource` both read `params.$top`), so the intended cap never reached the
  wire: a board over a large object fetched every row the server would return and
  grouped all of it into lanes client-side. The author's 100 was never live.
  
  The cap is now `$top: schema.limit ?? 100`, the shape `object-timeline` took for
  the identical defect. Two consequences worth reading before upgrading:
  
  - **A board that used to fetch unbounded now fetches 100 rows by default.** That
    is the previously-declared intent taking effect, not a new limit — but a board
    over an object with more than 100 matching records will show fewer cards than
    it did. Authors who want the old behaviour should declare the window they
    actually want (`limit: 500`), not rely on the absence of one.
  - **`limit` is now mapped from the `dataSource` binding** (`object-kanban`'s
    `ElementDataSourceMapping` gains `limit: 'limit'`). A board bound to a saved
    view is capped by that view's `pagination.pageSize`, and the binding's own
    `limit` overrides it. The flag comes with the read site: it stayed unmapped
    until now on the rationale that the board had a "fixed window", which is the
    claim this change falsifies. `sort` remains unmapped — the board still has no
    `$orderby` read site — and `columns` remains unmapped because a board's columns
    are its swimlanes, not a field projection.
  
  `KanbanSchema` gains `limit?: number` (the board's row cap; distinct from a
  column's `limit`, which is that lane's WIP limit and never reaches the query),
  and the guide's per-block table in `content/docs/guide/data-source.md` no longer
  claims a fixed window for `object-kanban`.
  
  `@object-ui/fields` carried the same nesting in the lookup-name fallback
  (`find(referenceTo, { $filter: { id }, options: { $top: 1 } })`) where it was
  harmless — a primary-key equality returns at most one row with or without a cap.
  It is spelled `$top: 1` now, so no live instance of the dead nesting is left in
  the repo to read as precedent. No behaviour change there.
- 2165d88: Rename four component-props types off the names `@objectstack/spec` starts owning in
  17.0.0, keeping the old spellings as deprecated aliases. No behaviour changes and no
  importer breaks.
  
  `@objectstack/spec/ui` exports `ObjectCalendarProps`, `ObjectFormProps`, `ObjectGridProps`
  and `ObjectKanbanProps` from 17.0.0, where each is the AUTHORED props document of the
  matching element — a serialisable authoring surface (`z.input< typeof
  ObjectGridPropsSchema >`). The same-named interfaces here are the RENDERERS' props: a live
  `dataSource`, records pre-fetched by a parent, and the host callbacks. Two different things
  under one word, so the local ones are renamed rather than derived, following the split this
  repo already made for `PageHeaderProps` -> `PageHeaderComponentProps` and the
  `Record*ComponentProps` family in `@object-ui/types`:
  
  | package | new name | old name |
  |---|---|---|
  | `@object-ui/plugin-calendar` | `ObjectCalendarComponentProps` | `ObjectCalendarProps` |
  | `@object-ui/plugin-form` | `ObjectFormComponentProps` | `ObjectFormProps` |
  | `@object-ui/plugin-grid` | `ObjectGridComponentProps` | `ObjectGridProps` |
  | `@object-ui/plugin-kanban` | `ObjectKanbanComponentProps` | `ObjectKanbanProps` |
  
  Every old name is still exported from its package barrel as a `@deprecated` alias denoting
  the SAME type, pinned per package by `spec-symbol-4650.test.ts`, so existing imports keep
  compiling. New code should use the `ComponentProps` spelling.
  
  `@object-ui/app-shell` carries no API change: its `SECRET_MASK` — the ADR-0100 credential
  read mask, which 17.0.0 moves into `@objectstack/spec/data` — is renamed to
  `OBJECTUI_SECRET_MASK` at its declaration in `views/metadata-admin/widgets.tsx`. That
  constant is package-internal and is not re-exported from the barrel, so nothing published
  changes; the rename exists so the local copy cannot be read as the spec's own definition
  while this repo is still pinned below the release that exports it.
- Updated dependencies [88085e3]
- Updated dependencies [69251bf]
- Updated dependencies [57e668f]
- Updated dependencies [516663d]
- Updated dependencies [41ac1b7]
- Updated dependencies [1eaf0a1]
- Updated dependencies [7c297e3]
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
- Updated dependencies [7dd93c0]
- Updated dependencies [229b17e]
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
  - @object-ui/plugin-detail@17.6.0
  - @object-ui/components@17.6.0
  - @object-ui/core@17.6.0

## 17.5.0

### Minor Changes

- fa21254: Kanban: a drop that makes fields required now collects them instead of dead-ending

  Dragging a card into a column whose value flips a field's `requiredWhen` predicate to TRUE used to PATCH the column value alone. The engine refused the whole update — correctly, that is what the predicate declares — and the board had no way to finish the move: the only path to closing a won deal was to abandon the board and open the record form. HotCRM's opportunity pipeline is the reported case (`win_reason` is required when `stage == "closed_won"`), but the dead end belonged to every board whose target column carries a conditional requirement.

  The board now evaluates the target column's predicates BEFORE writing anything. If the move would make fields required while they are still empty, it opens a small dialog collecting exactly those fields, then submits the column value and everything collected as ONE PATCH — never two writes, which would leave the record in the refused state if the second one failed. A drop that triggers no predicate is untouched, down to the PATCH body.

  The verdict comes from `@object-ui/core`'s `resolveFieldRuleState` — the same evaluator the record form, the wizard and the line-item grid already resolve `visibleWhen`/`readonlyWhen`/`requiredWhen` with, delegating to `@objectstack/formula`'s CEL engine. The board's prompt and the server's enforcement therefore reach the identical verdict rather than drifting through a second hand-rolled predicate evaluator. Emptiness is core's `isMissingForRequired`, the presence contract the form and the server share, so a `false` boolean and a `0` count as answers and are not re-asked.

  Every control in the dialog is `@object-ui/fields`' `FieldEditWidget`, the same widget the record form renders for that field type — a select edits as a select, a date as a date picker — so this adds no second set of field-rendering decisions.

  Four kinds of field are deliberately NOT collected, and each falls through to the unchanged PATCH where the server's refusal (legible since objectstack#7525) speaks for itself: one that already has a value, one `visibleWhen` hides, one that is readonly, and one whose type has no edit widget at all. A dialog row with no control would be a worse dead end than the one being fixed.

  Cancelling writes nothing and leaves the card in its original column; a combined PATCH that is still refused for some other reason surfaces the refusal and rolls back exactly as a plain rejected move does, rather than looping the dialog on an arbitrary server error.

  `@object-ui/i18n` carries two new `kanban.*` strings for the dialog, translated across all ten packs. Its public type surface is unchanged — the `.d.ts` was measured identical before and after — hence the patch bump.

### Patch Changes

- d0c3b26: Every plain `<button>` now declares its `type`. HTML defaults an untyped button to
  `type="submit"`, so any of these buttons would submit the form it was composed into
  instead of running its own handler — a real risk for renderers (`drawer`, `tree-view`,
  `navigation-overlay`) whose placement inside a form is a JSON metadata decision. 114
  sites were converted to `type="button"`; no site was a genuine submit button, and the
  DOM is otherwise unchanged.

  The defect class is now closed mechanically by a new `object-ui/button-has-type` ESLint
  rule (error), so the next untyped button fails CI at write time rather than being found
  by a fourth audit round (objectui#4045, closing the objectui#3344 family).

- 3e19fe7: i18n copy: one ellipsis glyph across the ten packs, `usted` in the es draft-preview empty state, and a pt sentence that stops contracting `de` onto its own hole

  Three locale-copy defects that no gate could see, because all three are _value_ defects on keys whose names, placeholders and key sets were already correct.

  **One ellipsis (objectui#3878).** `en` ended 33 values with three ASCII full stops (`Loading...`, `Ask anything...`) and 110 with the typographic ellipsis `…`, and the nine translation packs had copied `en` value by value — so a user could read both glyphs on one screen: `common.loading` beside `dashboard.loading`, `console.ai.askAnything` beside its own panel's siblings. All ten packs now spell it `…` (U+2026), per the maintainer-authorized consistency pass registered on objectstack#6015. 312 pack values changed: 34 in `en` (the 33 trailing plus the one mid-sentence `collaboration.commentPlaceholder`) and 278 across the nine. Eleven inline `defaultValue` call sites were re-synchronised with the new `en` text, which `scripts/check-i18n-call-site-keys.mjs` requires byte-for-byte.

  The convention is now pinned so the split cannot regrow: `packages/i18n/src/__tests__/ellipsis-glyph-3878.test.ts` fails, by key name, on any value in any of the ten packs that holds three ASCII full stops. It is deliberately wider than "a trailing `...` in `en`", because the census showed the narrow rule would have shipped with two holes in it — `collaboration.commentPlaceholder` puts the ellipsis mid-sentence, and `list.loading` had the packs wrong while `en` was already right, which no `en`-only rule can see.

  Fifteen module-local **no-provider fallback** entries were moved with the packs, across `useCollaborationTranslation`, `useFieldTranslation`, `useDetailTranslation`, `ObjectGrid`, `KanbanImpl`, `data-table` and `ConnectionStatus`. Those maps exist to render when no `LocalizationProvider` is mounted, and each one's own docblock requires it to stay byte-identical to the `en` pack — a requirement objectui#3440 already enforces mechanically for the collaboration map. Leaving them behind would have made the provider-less path disagree with the provider path on ten keys.

  **es `usted` (objectui#3875).** `preview.empty.notReadyDescription` said `Revisa la conversación` — the tú imperative — in a namespace that is otherwise 23:1 usted, and it renders _underneath the usted draft-preview banner at the same moment_, not before or after it. `Revisa` → `Revise`; nothing else in the sentence carries a register. The neighbouring `approvalsInbox` namespace is legitimately tú and was left alone.

  **pt contraction (objectui#3877).** `ConcurrentUpdateDialog` splits `detail.concurrentUpdateDescription` on `{{field}}` and renders a bolded label in the gap, and pt left a bare `de` in front of that gap. When the multi-field conflict branch passes the record label (`este registro`), Portuguese users read `de este registro` — a contraction error every native speaker sees, and one that no spelling of the leaf value could fix (`deste registro` renders `de deste registro`). The pt sentence is rewritten so the hole is preceded by the verb `afeta` instead of any preposition, which closes the whole class rather than trading `de` for an `em` or `a` that contract just as hard. pt only; `en` is unchanged.

  No behavior, no keys added or removed, no placeholder changed.

- 2c8ad7c: A rejected Kanban drag rolls the card back on both data ownerships, not just when the board owns its own records

  Dragging a card into a column the server refuses (`PATCH` 400 `invalid_transition`) left the card sitting in the target column until a manual reload, whenever the board was hosted by a parent that supplies records through the `data` prop — the ListView/console path, which is the one real users meet. The toast fired and the server value was untouched, so the board was showing a move that had not happened.

  `handleCardMove` performed its failure revert only inside `if (!hasExternalData)`. The reasoning recorded next to it was that the parent handles the refresh, and for an accepted move it does — the parent's mutation subscription refetches and the new value propagates. A _rejected_ move changes nothing server-side, so no refetch is ever triggered and nothing un-said the optimistic move.

  The revert is now unconditional, which is also what makes it a single code path rather than two. The card's on-screen position does not live in `ObjectKanban` at all: the board component moves the card inside its own column state before reporting the move upward, and re-syncs that state from its `columns` prop whenever the prop's identity changes — which any re-render of `ObjectKanban` produces, since the renderer re-buckets the records into fresh column arrays. On the internal path the revert corrects the record and re-renders; on the external path it re-renders against the parent's records, which the server never changed, and the re-bucket puts the card back where it started.

  The optimistic write on the way _in_ stays gated on internal data deliberately, and the asymmetry is now pinned by tests: writing it on the external path would re-render against the unchanged parent records and snap an accepted move back before the server had answered. Accepted moves on both paths, and the existing rejection toast, are covered by controls alongside the regression test.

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
- Updated dependencies [6d01319]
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
- Updated dependencies [63fe8fd]
- Updated dependencies [3e19fe7]
- Updated dependencies [bb58d1d]
- Updated dependencies [433ff9f]
- Updated dependencies [5cc847c]
- Updated dependencies [6314e87]
- Updated dependencies [5e2e9fa]
- Updated dependencies [297534b]
- Updated dependencies [e7663f2]
- Updated dependencies [fa21254]
- Updated dependencies [33c32bf]
- Updated dependencies [66fb4fa]
- Updated dependencies [b953a97]
- Updated dependencies [e076fd5]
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
- Updated dependencies [456aac8]
- Updated dependencies [405e808]
- Updated dependencies [49ae9f4]
- Updated dependencies [a3ae404]
- Updated dependencies [7d04b0e]
- Updated dependencies [bfdf3d4]
- Updated dependencies [bb68488]
- Updated dependencies [c0f9a4b]
- Updated dependencies [b1e42d0]
- Updated dependencies [2459a3e]
- Updated dependencies [ac853ce]
- Updated dependencies [fa51109]
- Updated dependencies [d6aa172]
- Updated dependencies [c32a8a1]
- Updated dependencies [fe52a04]
- Updated dependencies [d46f9b8]
- Updated dependencies [3f5f87c]
- Updated dependencies [2fea4d2]
- Updated dependencies [f5e1143]
- Updated dependencies [dad805d]
- Updated dependencies [7f1cb33]
- Updated dependencies [f148a64]
- Updated dependencies [bb68488]
- Updated dependencies [2e3b0c0]
- Updated dependencies [35997ce]
- Updated dependencies [9461dd3]
- Updated dependencies [78fa331]
- Updated dependencies [47f551b]
- Updated dependencies [31ab1ac]
- Updated dependencies [0082db8]
- Updated dependencies [ab04728]
- Updated dependencies [b388950]
- Updated dependencies [5bf09fd]
- Updated dependencies [06915b0]
- Updated dependencies [ff84b05]
  - @object-ui/i18n@17.5.0
  - @object-ui/react@17.5.0
  - @object-ui/components@17.5.0
  - @object-ui/plugin-detail@17.5.0
  - @object-ui/core@17.5.0
  - @object-ui/fields@17.5.0
  - @object-ui/types@17.5.0

## 17.4.0

### Patch Changes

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
- Updated dependencies [7b3e048]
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
- Updated dependencies [4178d5a]
- Updated dependencies [54233b1]
- Updated dependencies [c2ecbae]
- Updated dependencies [acc34c5]
- Updated dependencies [c4768a7]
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
  - @object-ui/plugin-detail@17.4.0
  - @object-ui/react@17.4.0
  - @object-ui/core@17.4.0
  - @object-ui/fields@17.4.0
  - @object-ui/i18n@17.4.0
  - @object-ui/types@17.4.0

## 17.3.0

### Patch Changes

- d915c47: Relation fields (`lookup` / `master_detail` / `user` / `tree`) are now usable in action and conditional-formatting predicates: they bind as the stored foreign key on every surface, and the fields a predicate reads are included in the query projection (#3501).

  Before this, one predicate over one relation field had four different fates, decided by things its author does not control. `$expand` **replaces** the id in place with the whole related record, and a view expands exactly the relations it shows as COLUMNS — so `record.owner == "U1"` was **true** where the column was absent, **false** where it was displayed, and a **fault** where the field was neither displayed nor projected (a list's `$select` was built from its columns alone, and CEL treats an absent key as a fault, not as null). A fault is fail-CLOSED on the row kebab and the selection bar and fail-OPEN on the lenient paths, so the same authoring mistake hid the button from everyone on one surface and showed it to everyone on the next, with nothing on screen to point at either. The server, meanwhile, only ever sees the id — so client and server could not agree, which is the one thing ADR-0036 / ADR-0058 exist to guarantee.

  Two changes close it. `toPredicateRecord` (new, `@object-ui/core`) collapses expanded relation values back to their ids when a record is bound for evaluation — driven by the object's own field types, not by sniffing for an `id` key, so a `json` field that happens to carry one is untouched. It is threaded through `evalRowPredicate` / `resolveConditionalFormatting` (via a new `fields` option), `useRowPredicate`, `partitionBulkRows`, and both `page:header` evaluators, with the object schema supplied by `ObjectGrid` / `ListView` / `ObjectKanban` / the record context. Kanban card formatting is threaded the same way, so a rule cannot match on the grid view of a list and silently never match on its board. Display is unaffected — a detail-page title still renders the related record's name, and the schema-only `kanban-ui` entry point (which has no object schema to offer) keeps using the payload verbatim. `collectPredicateFieldRefs` / `listViewPredicates` (new) harvest the `record.x` / `data.x` references out of a view's conditional formatting, row-action defs, bulk-action defs, promoted object actions and `userActions` overrides, and add them to `$select` — intersected with the object's declared fields plus the platform columns every object carries (`isProjectableField`), because an unknown key is not ignored by every backend. No `$expand` is added: a predicate wants the foreign key, which is what an unexpanded relation already is.

- aa36e60: Localize the record-detail headings that `ObjectKanban`, `ObjectTree` and
  `ObjectView` build themselves (objectui#3459)

  #3426 / PR #3457 keyed `ListView` and `ObjectGrid`; a repo-wide grep found the
  same pattern in three more hosts, each string-building an English heading in
  TypeScript so the surrounding drawer/panel was fully localized with one English
  phrase on top of it.

  - `packages/plugin-kanban/src/ObjectKanban.tsx` — the object-derived heading of
    the card-detail drawer
  - `packages/plugin-tree/src/ObjectTree.tsx` — the bare literal
    `"Record Details"` handed to `NavigationOverlay`
  - `packages/plugin-view/src/ObjectView.tsx` — `` `${objectLabel} Detail` `` on
    the `mode: 'split'` panel

  All three are user-reachable, each verified by a test that drives the real
  interaction (render the block, click a card/row, read the heading), not by
  inspection:

  - `object-kanban` is a public page block whose `navigation` config DEFAULTS to
    `{ mode: 'drawer' }`, so a board needs no authoring at all to open this
    drawer on card click;
  - `object-tree` needs `navigation: { mode: 'drawer' }` authored explicitly, and
    every row's click is wired to `navigation.handleClick`;
  - `object-view` declares `navigation` as an authorable input and maps
    `mode: 'split'` onto the branch that renders this heading.

  ## What changed

  Each call site now keys its heading through the existing `detail.*` pair —
  `detail.recordDetailWithLabel` (`'{{label}} Detail'`) where an object label is
  available, `detail.recordDetail` where none is. No new locale keys: both
  already ship in all ten packs from #3457, and reusing them keeps one heading on
  one control instead of minting per-plugin twins that drift.

  Each plugin gains its own English defaults map, which is what
  `createSafeTranslation` falls back to with no `I18nProvider` mounted;
  `@object-ui/plugin-tree` gains a dependency on `@object-ui/i18n` for it.

  ## Visible English change

  One, deliberate: the tree overlay's heading goes from the plural
  `Record Details` to the singular `Record Detail` — the spelling the whole
  `detail.*` family, including `NavigationOverlay`'s own default, already uses.
  The maintainer ruled on normalizing the stray plurals rather than minting a
  plural key; a repo-wide grep confirmed no `e2e/` spec and no unit test
  addressed the old string.

  Every other branch is byte-identical in English (`Contacts Detail`,
  `Support cases Detail`, `Contacts Detail`), with and without a provider —
  pinned by a provider-less test file per plugin, kept separate because
  `initReactI18next` registers its instance as a module global that outlives
  `cleanup()`.

  The kanban's other former plural (`'Card Details'`) is NOT a visible change: it
  sat on a branch that fires only when the board has no `objectName`, while the
  drawer consuming it returns `null` on that very condition. It is keyed anyway
  so the literal cannot leak if that guard ever relaxes, and it deliberately has
  no test — an assertion there would pass because nothing renders.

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
- Updated dependencies [bbbde12]
- Updated dependencies [5a24ad9]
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
- Updated dependencies [58a00f0]
- Updated dependencies [53811d1]
- Updated dependencies [b17ce4c]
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
- Updated dependencies [c7fba27]
- Updated dependencies [a415684]
- Updated dependencies [a4cff5b]
- Updated dependencies [175bd79]
- Updated dependencies [5af2852]
- Updated dependencies [12bf669]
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
  - @object-ui/plugin-detail@17.3.0
  - @object-ui/types@17.3.0
  - @object-ui/i18n@17.3.0
  - @object-ui/react@17.3.0

## 17.2.0

### Patch Changes

- Updated dependencies [4ae0ac4]
- Updated dependencies [696e3c1]
- Updated dependencies [bca45cc]
- Updated dependencies [6be575c]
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
- Updated dependencies [dd06bcd]
- Updated dependencies [a8ad6c0]
- Updated dependencies [444457c]
- Updated dependencies [850033c]
- Updated dependencies [022e4c3]
- Updated dependencies [009e25d]
- Updated dependencies [726b89c]
  - @object-ui/types@17.2.0
  - @object-ui/components@17.2.0
  - @object-ui/core@17.2.0
  - @object-ui/plugin-detail@17.2.0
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
- Updated dependencies [2baa13f]
- Updated dependencies [bac266c]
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
  - @object-ui/plugin-detail@17.1.0
  - @object-ui/react@17.1.0
  - @object-ui/types@17.1.0
  - @object-ui/i18n@17.1.0
  - @object-ui/fields@17.1.0

## 17.0.0

### Patch Changes

- ba73a02: fix(kanban): surface off-column records in an "Uncategorized" lane instead of dropping them (#2792)

  Records whose `groupBy` value matched no declared column were bucketed and then silently discarded — the board rendered empty while the list footer still counted the rows, so it read as data loss (a status the board doesn't render, an edited/removed picklist option, imported legacy data, or an empty value all triggered it). They now land in a trailing "Uncategorized" lane so no record is invisible and the visible card total reconciles with the record count. Dragging a card out of that lane into a real column repairs its status; the drag handler refuses to persist a move _into_ the lane (its sentinel id is not a real option). Adds `kanban.uncategorized` to the en/zh bundles.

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
  - @object-ui/plugin-detail@17.0.0
  - @object-ui/i18n@17.0.0
  - @object-ui/fields@17.0.0
  - @object-ui/react@17.0.0
  - @object-ui/types@17.0.0
  - @object-ui/core@17.0.0

## 16.1.0

### Patch Changes

- ebe6494: chore(lint): clear the baseline lint errors in nine more packages (objectui#2713 Wave 2)

  Second wave of the #2713 lint-gate restoration (after #2730). These nine package
  lints were red at baseline on `main`, so their per-package `lint` gate could not
  catch new violations. Cleared every **error** (no behavior change; warnings out
  of scope):

  - **`react-hooks/rules-of-hooks`** (`i18n`, `plugin-grid`, `plugin-view`,
    `plugin-list`) — translation helpers (`useSafeFieldLabel`,
    `useRowActionTranslation`, `useViewLabel`, `useViewTabLabel`, `useMoreLabel`)
    wrapped a provider-safe hook (`useObjectTranslation`/`useObjectLabel`, which
    never throw) in try/catch; removed the wrapper (the same fix #2709 applied in
    fields). `plugin-kanban` `ObjectKanban` moved its `if (error)` early return
    below the `useCallback` so hooks run unconditionally. `collaboration`
    `__unsafe_usePresenceContext` keeps its deliberate danger-prefix name via a
    justified scoped disable.
  - **`react-hooks/static-components`** (`layout`, `plugin-list`, `plugin-report`)
    — dynamic-icon / registry lookups (`resolveIcon`, `useRegistryComponent`) are
    stable component references, not components created during render → scoped
    disable with justification. `plugin-charts` `TreemapCell` was a _genuine_
    inline component and is hoisted to module scope (it is purely props-driven).
  - **`no-irregular-whitespace`** (`plugin-grid` `ImportWizard`) — the literal
    U+FEFF BOM prepended to exported CSV/text blobs (so Excel detects UTF-8) is
    now written as the `﻿` escape: byte-identical at runtime, no literal
    irregular-whitespace character in source.
  - **`no-useless-assignment`** (`plugin-grid` `BulkActionDialog`) — dropped a
    dead `= null` initializer that the exhaustive `switch` (incl. `default`)
    overwrites before it is read.
  - **`no-unsafe-function-type`** (`plugin-view` `ViewTabBar`) — the dnd-kit
    render-prop `listeners` map is typed `Record<string, (...args: any[]) => void>`
    instead of bare `Function`.
  - **`no-require-imports`** (`plugin-kanban`, `plugin-view` tests) — hoisted
    `vi.mock` factories use an `async` factory with `await import('react')`.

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
- Updated dependencies [53513a4]
- Updated dependencies [1100a8b]
- Updated dependencies [7abe4cd]
- Updated dependencies [69fa5d1]
- Updated dependencies [f329ec5]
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
  - @object-ui/plugin-detail@16.1.0
  - @object-ui/components@16.1.0

## 16.0.0

### Patch Changes

- Updated dependencies [d3e19ed]
- Updated dependencies [59d4fa9]
- Updated dependencies [4c7c47f]
- Updated dependencies [210806a]
- Updated dependencies [9d4a429]
- Updated dependencies [b4ef588]
- Updated dependencies [ca0f5f0]
- Updated dependencies [5534535]
- Updated dependencies [9b8f978]
- Updated dependencies [195a651]
- Updated dependencies [33b4995]
  - @object-ui/react@16.0.0
  - @object-ui/plugin-detail@16.0.0
  - @object-ui/components@16.0.0
  - @object-ui/types@16.0.0
  - @object-ui/i18n@16.0.0
  - @object-ui/fields@16.0.0
  - @object-ui/core@16.0.0

## 15.0.0

### Patch Changes

- Updated dependencies [bb22788]
  - @object-ui/plugin-detail@15.0.0
  - @object-ui/types@15.0.0
  - @object-ui/core@15.0.0
  - @object-ui/i18n@15.0.0
  - @object-ui/react@15.0.0
  - @object-ui/components@15.0.0
  - @object-ui/fields@15.0.0

## 14.1.0

### Minor Changes

- d741937: feat(kanban): default card fields to the object's `highlightFields` when a view configures none (ADR-0085 follow-up, #2162)

  `ObjectKanban` used to render explicit view-level `cardFields` and, when a board
  declared none, drop straight to a legacy semantic-field heuristic (guessing at
  amount / owner / priority). That guesswork ignored the object's own declared
  intent and diverged from every other surface.

  Card fields now resolve through a shared `resolveKanbanCardFields` helper in
  priority order:

  1. **View-level `cardFields`** — the author's explicit choice always wins.
  2. **The object's `highlightFields`** — the ADR-0085 semantic role (its curated
     "most important fields"), the same list Grid, List and Detail already default
     to. Entries referencing a field the object no longer declares are dropped.
  3. **The legacy semantic-field heuristic** — used only when neither is available.

  A board over an object with no per-view card config now shows the same curated
  fields as the object's other views, instead of best-effort guesses.

- dea65f7: Unify the list-view conditional tier onto the canonical CEL engine (#1584).

  Conditional formatting (list / grid / kanban) and row-action `visible` /
  `disabled` predicates are now evaluated by `@objectstack/formula`'s
  `ExpressionEngine` — the same engine the server uses — instead of the legacy
  JS-dialect `ExpressionEvaluator`, matching how `@objectstack/spec` already types
  these surfaces (`ExpressionInputSchema` / CEL). The whole platform now speaks one
  expression dialect (framework ADR-0058).

  - `@object-ui/core`: new `evalRowPredicate` + `resolveConditionalFormatting`
    helpers (next to `evalFieldPredicate`). One implementation of all three
    formatting rule shapes; dialect routing (a `{ dialect: 'cel' }` envelope is
    always CEL; a bare string is CEL unless it carries legacy-only syntax
    (`${…}` / `===` / `?.` / `.includes()`), which routes to the old engine with a
    one-time deprecation warning); the native `{ field, operator, value }` form is
    translated to CEL.
  - `@object-ui/react`: new `useRowPredicate` hook (canonical CEL, ambient
    predicate scope merged).
  - Consumers converged: `ListView.evaluateConditionalFormatting` (thin wrapper,
    export kept), `ObjectGrid` row styling (inline copy removed), kanban card
    styles, and the grid / data-table row-action menus. `plugin-view`'s kanban
    branch now forwards top-level `conditionalFormatting` (previously dropped).
  - Row-action `visible` fails **closed** (broken predicate → hidden + warn);
    `disabled` fails soft. The CEL `in` operator (and list membership) now work in
    row predicates — the legacy engine could not parse them.
  - The legacy `FormField.condition: { field, equals/notEquals/in }` is retired to
    a CEL translation (back-compat preserved); `FieldDesigner` migrated to
    `visibleWhen`.

  Fully back-compat: existing conditional-formatting rules, row-action predicates,
  and form `condition` metadata keep working (translated / routed as needed).

### Patch Changes

- 9e2d58f: Kanban `conditionalFormatting` now accepts CEL rules in its type + schema (#1584 follow-up).

  Since #1584 moved kanban card styling onto the shared CEL evaluator, the runtime
  already accepts the spec `{ condition, style }` rule shape — but the type and zod
  schema still only allowed the native `{ field, operator, value }` shape, so a
  CEL kanban rule failed validation for something that worked at runtime. The
  `KanbanConditionalFormattingRule` type and `ObjectKanbanSchema` zod schema are
  widened to a union of both shapes, matching list/grid `conditionalFormatting` and
  the runtime. Back-compat: the native shape keeps validating unchanged.

- Updated dependencies [82441e4]
- Updated dependencies [2efa9fd]
- Updated dependencies [0890fa7]
- Updated dependencies [2ded18c]
- Updated dependencies [e628d1f]
- Updated dependencies [5523fc4]
- Updated dependencies [887062c]
- Updated dependencies [471c5d3]
- Updated dependencies [579b24d]
- Updated dependencies [2b30583]
- Updated dependencies [23d65c3]
- Updated dependencies [055e1d2]
- Updated dependencies [f9a7907]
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
  - @object-ui/plugin-detail@14.1.0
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
- Updated dependencies [eef832b]
- Updated dependencies [5971cc4]
- Updated dependencies [6a74160]
  - @object-ui/core@14.0.0
  - @object-ui/i18n@14.0.0
  - @object-ui/react@14.0.0
  - @object-ui/types@14.0.0
  - @object-ui/components@14.0.0
  - @object-ui/plugin-detail@14.0.0
  - @object-ui/fields@14.0.0

## 13.2.0

### Patch Changes

- Updated dependencies [80901aa]
- Updated dependencies [53c40c2]
- Updated dependencies [e492b9d]
  - @object-ui/components@13.2.0
  - @object-ui/plugin-detail@13.2.0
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
- @object-ui/plugin-detail@13.1.0

## 13.0.0

### Patch Changes

- Updated dependencies [9e38270]
- Updated dependencies [ac04b76]
- Updated dependencies [619097e]
  - @object-ui/i18n@13.0.0
  - @object-ui/components@13.0.0
  - @object-ui/types@13.0.0
  - @object-ui/fields@13.0.0
  - @object-ui/plugin-detail@13.0.0
  - @object-ui/react@13.0.0
  - @object-ui/core@13.0.0

## 12.1.0

### Patch Changes

- Updated dependencies [47e72b8]
- Updated dependencies [6cbccf3]
- Updated dependencies [e1840bf]
- Updated dependencies [c31874d]
  - @object-ui/plugin-detail@12.1.0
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
  - @object-ui/plugin-detail@12.0.0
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
  - @object-ui/plugin-detail@11.5.0
  - @object-ui/components@11.5.0
  - @object-ui/types@11.5.0
  - @object-ui/fields@11.5.0
  - @object-ui/core@11.5.0

## 11.4.0

### Patch Changes

- Updated dependencies [8bf6295]
- Updated dependencies [144ab55]
- Updated dependencies [1948c5b]
- Updated dependencies [bce581a]
- Updated dependencies [2edcaff]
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
  - @object-ui/plugin-detail@11.4.0
  - @object-ui/components@11.4.0
  - @object-ui/fields@11.4.0
  - @object-ui/i18n@11.4.0
  - @object-ui/core@11.4.0
  - @object-ui/react@11.4.0

## 11.3.0

### Patch Changes

- Updated dependencies [d88c8ec]
- Updated dependencies [b7237bb]
- Updated dependencies [db5ebe4]
- Updated dependencies [d23d6eb]
  - @object-ui/components@11.3.0
  - @object-ui/i18n@11.3.0
  - @object-ui/plugin-detail@11.3.0
  - @object-ui/core@11.3.0
  - @object-ui/fields@11.3.0
  - @object-ui/react@11.3.0
  - @object-ui/types@11.3.0

## 11.2.0

### Patch Changes

- Updated dependencies [32dbd6a]
- Updated dependencies [9e7a986]
- Updated dependencies [1311749]
  - @object-ui/plugin-detail@11.2.0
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
  - @object-ui/plugin-detail@11.1.0
  - @object-ui/react@11.1.0
  - @object-ui/types@11.1.0
  - @object-ui/core@11.1.0

## 7.3.0

### Patch Changes

- Updated dependencies [788dbf9]
  - @object-ui/fields@7.3.0
  - @object-ui/plugin-detail@7.3.0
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
  - @object-ui/plugin-detail@7.2.0
  - @object-ui/components@7.2.0
  - @object-ui/fields@7.2.0
  - @object-ui/react@7.2.0
  - @object-ui/core@7.2.0

## 7.1.0

### Patch Changes

- Updated dependencies [677f7ed]
- Updated dependencies [08c47da]
- Updated dependencies [a71be60]
- Updated dependencies [cb03bc3]
  - @object-ui/types@7.1.0
  - @object-ui/core@7.1.0
  - @object-ui/react@7.1.0
  - @object-ui/components@7.1.0
  - @object-ui/fields@7.1.0
  - @object-ui/plugin-detail@7.1.0
  - @object-ui/i18n@7.1.0

## 7.0.0

### Patch Changes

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
- Updated dependencies [3cc38fe]
- Updated dependencies [bd8b054]
- Updated dependencies [4eb9cb6]
- Updated dependencies [7c239fd]
- Updated dependencies [858ad94]
- Updated dependencies [2270239]
- Updated dependencies [db8cd00]
- Updated dependencies [650bd1f]
- Updated dependencies [2f31406]
- Updated dependencies [18728c1]
- Updated dependencies [8d1195d]
  - @object-ui/core@7.0.0
  - @object-ui/components@7.0.0
  - @object-ui/plugin-detail@7.0.0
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
- @object-ui/plugin-detail@6.2.3

## 6.2.2

### Patch Changes

- Updated dependencies [a66f788]
  - @object-ui/react@6.2.2
  - @object-ui/components@6.2.2
  - @object-ui/fields@6.2.2
  - @object-ui/plugin-detail@6.2.2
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
- @object-ui/plugin-detail@6.2.1

## 6.2.0

### Patch Changes

- @object-ui/react@6.2.0
- @object-ui/components@6.2.0
- @object-ui/fields@6.2.0
- @object-ui/plugin-detail@6.2.0
- @object-ui/types@6.2.0
- @object-ui/core@6.2.0
- @object-ui/i18n@6.2.0

## 6.1.0

### Patch Changes

- Updated dependencies [991b62d]
  - @object-ui/core@6.1.0
  - @object-ui/types@6.1.0
  - @object-ui/components@6.1.0
  - @object-ui/fields@6.1.0
  - @object-ui/plugin-detail@6.1.0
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
- @object-ui/plugin-detail@6.0.4

## 6.0.3

### Patch Changes

- @object-ui/types@6.0.3
- @object-ui/core@6.0.3
- @object-ui/i18n@6.0.3
- @object-ui/react@6.0.3
- @object-ui/components@6.0.3
- @object-ui/fields@6.0.3
- @object-ui/plugin-detail@6.0.3

## 6.0.2

### Patch Changes

- @object-ui/types@6.0.2
- @object-ui/core@6.0.2
- @object-ui/i18n@6.0.2
- @object-ui/react@6.0.2
- @object-ui/components@6.0.2
- @object-ui/fields@6.0.2
- @object-ui/plugin-detail@6.0.2

## 6.0.1

### Patch Changes

- @object-ui/types@6.0.1
- @object-ui/core@6.0.1
- @object-ui/i18n@6.0.1
- @object-ui/react@6.0.1
- @object-ui/components@6.0.1
- @object-ui/fields@6.0.1
- @object-ui/plugin-detail@6.0.1

## 6.0.0

### Patch Changes

- @object-ui/types@6.0.0
- @object-ui/core@6.0.0
- @object-ui/i18n@6.0.0
- @object-ui/react@6.0.0
- @object-ui/components@6.0.0
- @object-ui/fields@6.0.0
- @object-ui/plugin-detail@6.0.0

## 5.4.2

### Patch Changes

- @object-ui/types@5.4.2
- @object-ui/core@5.4.2
- @object-ui/i18n@5.4.2
- @object-ui/react@5.4.2
- @object-ui/components@5.4.2
- @object-ui/fields@5.4.2
- @object-ui/plugin-detail@5.4.2

## 5.4.1

### Patch Changes

- @object-ui/types@5.4.1
- @object-ui/core@5.4.1
- @object-ui/i18n@5.4.1
- @object-ui/react@5.4.1
- @object-ui/components@5.4.1
- @object-ui/fields@5.4.1
- @object-ui/plugin-detail@5.4.1

## 5.4.0

### Patch Changes

- Updated dependencies [3a8c754]
  - @object-ui/types@5.4.0
  - @object-ui/components@5.4.0
  - @object-ui/core@5.4.0
  - @object-ui/fields@5.4.0
  - @object-ui/plugin-detail@5.4.0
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
- @object-ui/plugin-detail@5.3.2

## 5.3.1

### Patch Changes

- @object-ui/types@5.3.1
- @object-ui/core@5.3.1
- @object-ui/i18n@5.3.1
- @object-ui/react@5.3.1
- @object-ui/components@5.3.1
- @object-ui/fields@5.3.1
- @object-ui/plugin-detail@5.3.1

## 5.3.0

### Patch Changes

- @object-ui/types@5.3.0
- @object-ui/core@5.3.0
- @object-ui/i18n@5.3.0
- @object-ui/react@5.3.0
- @object-ui/components@5.3.0
- @object-ui/fields@5.3.0
- @object-ui/plugin-detail@5.3.0

## 5.2.1

### Patch Changes

- @object-ui/types@5.2.1
- @object-ui/core@5.2.1
- @object-ui/i18n@5.2.1
- @object-ui/react@5.2.1
- @object-ui/components@5.2.1
- @object-ui/fields@5.2.1
- @object-ui/plugin-detail@5.2.1

## 5.2.0

### Minor Changes

- 77a6118: `KanbanBoard` collapses redundant per-column "No cards" placeholders into
  a single board-level empty banner when **every** column is empty and the
  board has more than one column. Individual columns keep their dashed
  placeholder when they're the only empty column (so the asymmetry between
  "this lane has zero cards" and "the whole board is empty" stays
  readable). New internal prop `suppressEmptyPlaceholder` on the column
  view; not part of the public API.

### Patch Changes

- a3cb88f: CRM UX polish batch:
  - Kanban columns: drop the per-column rainbow top stripe. Lane border + header divider are sufficient; cards are now the loudest thing on screen (Linear / HubSpot pattern).
  - Stage chevron (`record:path`): bump completed-stage contrast (emerald-800 text on emerald-500/15, was 700 on /10) and future-stage text from `foreground/70` to `foreground/85` for legibility.
  - i18n: add `notifications.emptyUnread`, `notifications.filterUnread`, `notifications.filterAll` (en + zh) so the InboxPopover Unread/All sub-filter renders in the active locale.
- 5425608: CRM UX polish pass — calmer enterprise look across detail + kanban.

  - **plugin-kanban**: column headers now use a 2px muted accent stripe with
    neutral foreground titles + a quiet grey count pill instead of full
    rainbow gradient + colored title + colored count. Pipeline boards
    (Opportunity, Case, Task, Lead) look like Salesforce/Linear instead of
    a toy. WIP-limit overflow remains destructive-red so urgency stays loud.
  - **plugin-detail (`record:reference_rail`)**: new `hideEmpty` prop
    (default true) collapses entries whose total === 0 into a single
    `+ N empty (Quotes · Products …)` chip at the bottom of the rail.
    Removes the 4–7 "No records" stack that dominated the aside.
  - **plugin-detail (`record:path`)**: completed stages now render with an
    emerald-tinted background + bold green check instead of low-contrast
    `bg-muted text-muted-foreground` (which read as "light grey on white"
    and was borderline unreadable).
  - **app-shell (`RecordDetailView`)**: record-not-found short-circuit.
    Previously a stale/missing recordId still rendered the page chrome
    (rail, discussion, breadcrumb with the raw id), making invalid links
    look like a partially broken page. Now renders a clean centered
    `Empty` state with database icon + i18n'd "Record not found" copy.
  - **i18n**: added `detail.showEmptyRelated_{one,other}` and
    `empty.recordNotFound{,Description}` keys (en + zh).

- d912a60: CRM polish — denser kanban cards, smarter currency, calmer dates.

  - **plugin-kanban card body**: drop the verbose `Label: value` two-column
    grid in favor of a single-column dense list (values only, with the
    field label preserved as a hover `title` for accessibility). Pipeline
    cards across Salesforce / HubSpot / Linear all do this because the
    value's own type carries its meaning, and the saved space lets the
    title breathe.
  - **fields/formatCurrency**: drop trailing `.00` when the value is a
    whole number (Salesforce convention: `$1,234.50` keeps cents,
    `$1,234` doesn't). Pipeline amounts like `500,000.00` now read as
    `500,000`.
  - **fields/formatDate** default branch: drop the year when it matches
    the current year — `7月21日` instead of `2026年7月21日`. Past- and
    future-year dates keep the year for disambiguation
    (`2025年11月23日`).
  - **fields/CurrencyCellRenderer**: removed the now-redundant
    `.replace(/[.,]00$/, '')` workaround that hid cents for `precision:0`
    fields; the formatter now handles whole-unit trimming natively.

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

- Updated dependencies [de0c5e6]
- Updated dependencies [9997cae]
- Updated dependencies [321294c]
- Updated dependencies [b2d1704]
- Updated dependencies [0a644f0]
- Updated dependencies [a3cb88f]
- Updated dependencies [5425608]
- Updated dependencies [6c3f018]
- Updated dependencies [d912a60]
- Updated dependencies [5633edd]
- Updated dependencies [87bc8ff]
- Updated dependencies [3ebba63]
- Updated dependencies [7c441f5]
- Updated dependencies [e919433]
- Updated dependencies [a8d12ec]
- Updated dependencies [70b5570]
- Updated dependencies [aa063db]
- Updated dependencies [d9c3bae]
- Updated dependencies [3216f8a]
- Updated dependencies [d1442e3]
- Updated dependencies [7c7400a]
  - @object-ui/types@5.2.0
  - @object-ui/core@5.2.0
  - @object-ui/i18n@5.2.0
  - @object-ui/react@5.2.0
  - @object-ui/plugin-detail@5.2.0
  - @object-ui/fields@5.2.0
  - @object-ui/components@5.2.0

## 5.1.1

### Patch Changes

- Updated dependencies [8955b9c]
  - @object-ui/components@5.1.1
  - @object-ui/fields@5.1.1
  - @object-ui/plugin-detail@5.1.1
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
- Updated dependencies [32306e8]
- Updated dependencies [5b80cfd]
- Updated dependencies [49b1760]
- Updated dependencies [a49f300]
- Updated dependencies [c0b236f]
- Updated dependencies [8fd863e]
- Updated dependencies [1cb6e21]
- Updated dependencies [d548d6b]
  - @object-ui/components@5.1.0
  - @object-ui/plugin-detail@5.1.0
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
  - @object-ui/plugin-detail@5.0.2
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
- @object-ui/plugin-detail@5.0.1

## 5.0.0

### Patch Changes

- Updated dependencies [542cca9]
- Updated dependencies [8930b15]
- Updated dependencies [95b6b21]
- Updated dependencies [ddb08a7]
- Updated dependencies [f16a762]
- Updated dependencies [765d50f]
- Updated dependencies [927187a]
- Updated dependencies [bae8ba8]
- Updated dependencies [8435860]
- Updated dependencies [bece8ca]
- Updated dependencies [bb2ea48]
- Updated dependencies [77c1877]
- Updated dependencies [b14fe09]
- Updated dependencies [1911d34]
- Updated dependencies [ba98039]
- Updated dependencies [a7bef6e]
- Updated dependencies [86c04f1]
- Updated dependencies [74962b0]
- Updated dependencies [8b850b5]
- Updated dependencies [3154334]
- Updated dependencies [fa4c2cb]
- Updated dependencies [7213027]
- Updated dependencies [34b66bf]
  - @object-ui/plugin-detail@5.0.0
  - @object-ui/components@5.0.0
  - @object-ui/i18n@5.0.0
  - @object-ui/react@5.0.0
  - @object-ui/types@5.0.0
  - @object-ui/fields@5.0.0
  - @object-ui/core@5.0.0

## 4.8.0

### Minor Changes

- 3a17c8d: Mobile UI: aggressive chrome reduction to match real mobile-app conventions.

  Real mobile CRMs (Salesforce, HubSpot, Notion, Linear) keep one row of
  chrome on phones: title + 1 primary action, plus content. We were
  shipping ~5 rows of toolbars + chips + tabs above the data. This commit
  hides the desktop-only chrome at the `<sm` breakpoint:

  - **ListView**: TabBar (view switcher), UserFilters chip row, quick-filters
    chip row, Sort button, list-scoped Search popover, and the
    (newly-added) mobile-only ViewSettingsPopover gear are all hidden on
    phones. Only the **Filter** icon survives on mobile — paired with the
    global ⌘K top-bar search, that is the entire mobile control surface.
  - **Kanban**: previous commit replaced verbose swipe text with a dot
    indicator; that stands.
  - **ObjectView page header**: the Import (CSV upload) button is hidden
    on mobile — CSV import is a desktop workflow.

  Net effect on a 390px viewport: ListView toolbar collapses from
  ~10 controls (5 chips + 5 icons) to a single Filter icon next to the
  title; the body of the page is reachable without scrolling past 3 rows
  of chrome.

  Desktop and tablet behavior is unchanged.

### Patch Changes

- Updated dependencies [06a4066]
  - @object-ui/plugin-detail@4.8.0
  - @object-ui/types@4.8.0
  - @object-ui/core@4.8.0
  - @object-ui/i18n@4.8.0
  - @object-ui/react@4.8.0
  - @object-ui/components@4.8.0
  - @object-ui/fields@4.8.0

## 4.7.0

### Minor Changes

- 186fb2b: Mobile UI optimization: declutter list & kanban on small screens.
  - **ListView toolbar** now auto-collapses HideFields / Group / Color / Density into a single settings gear at `<sm` breakpoints, even when `compactToolbar` is not enabled. Desktop behavior unchanged.
  - **Kanban board** replaces the verbose "← Swipe to navigate →" caption with a compact dot indicator that tracks which column is currently snapped into view. Hidden when there is only one column.

### Patch Changes

- @object-ui/types@4.7.0
- @object-ui/core@4.7.0
- @object-ui/i18n@4.7.0
- @object-ui/react@4.7.0
- @object-ui/components@4.7.0
- @object-ui/fields@4.7.0
- @object-ui/plugin-detail@4.7.0

## 4.6.0

### Patch Changes

- Updated dependencies [8f490ad]
- Updated dependencies [3ee436d]
  - @object-ui/plugin-detail@4.6.0
  - @object-ui/components@4.6.0
  - @object-ui/fields@4.6.0
  - @object-ui/types@4.6.0
  - @object-ui/core@4.6.0
  - @object-ui/i18n@4.6.0
  - @object-ui/react@4.6.0

## 4.5.0

### Patch Changes

- Updated dependencies [ab5e281]
- Updated dependencies [d714e85]
- Updated dependencies [6b6afd1]
- Updated dependencies [22fa558]
- Updated dependencies [aa7855f]
- Updated dependencies [170d89f]
  - @object-ui/types@4.5.0
  - @object-ui/plugin-detail@4.5.0
  - @object-ui/fields@4.5.0
  - @object-ui/components@4.5.0
  - @object-ui/i18n@4.5.0
  - @object-ui/core@4.5.0
  - @object-ui/react@4.5.0

## 4.4.0

### Patch Changes

- Updated dependencies [63eb66d]
- Updated dependencies [67dabe1]
- Updated dependencies [2bd45af]
- Updated dependencies [e33d575]
  - @object-ui/fields@4.4.0
  - @object-ui/plugin-detail@4.4.0
  - @object-ui/components@4.4.0
  - @object-ui/types@4.4.0
  - @object-ui/core@4.4.0
  - @object-ui/i18n@4.4.0
  - @object-ui/react@4.4.0

## 4.3.1

### Patch Changes

- Updated dependencies [5f4ac6e]
- Updated dependencies [6b683c8]
- Updated dependencies [0d8eb98]
- Updated dependencies [b0bc410]
  - @object-ui/i18n@4.3.1
  - @object-ui/components@4.3.1
  - @object-ui/plugin-detail@4.3.1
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
  - @object-ui/plugin-detail@4.3.0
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
- @object-ui/plugin-detail@4.2.1

## 4.2.0

### Patch Changes

- Updated dependencies [eb738bd]
- Updated dependencies [650392e]
- Updated dependencies [84b4bf1]
  - @object-ui/i18n@4.2.0
  - @object-ui/components@4.2.0
  - @object-ui/fields@4.2.0
  - @object-ui/react@4.2.0
  - @object-ui/plugin-detail@4.2.0
  - @object-ui/types@4.2.0
  - @object-ui/core@4.2.0

## 4.1.0

### Patch Changes

- @object-ui/types@4.1.0
- @object-ui/core@4.1.0
- @object-ui/i18n@4.1.0
- @object-ui/react@4.1.0
- @object-ui/components@4.1.0
- @object-ui/fields@4.1.0
- @object-ui/plugin-detail@4.1.0

## 4.0.12

### Patch Changes

- @object-ui/types@4.0.12
- @object-ui/core@4.0.12
- @object-ui/i18n@4.0.12
- @object-ui/react@4.0.12
- @object-ui/components@4.0.12
- @object-ui/fields@4.0.12
- @object-ui/plugin-detail@4.0.12

## 4.0.11

### Patch Changes

- Updated dependencies [1909bc3]
  - @object-ui/i18n@4.0.11
  - @object-ui/components@4.0.11
  - @object-ui/fields@4.0.11
  - @object-ui/react@4.0.11
  - @object-ui/plugin-detail@4.0.11
  - @object-ui/types@4.0.11
  - @object-ui/core@4.0.11

## 4.0.10

### Patch Changes

- @object-ui/types@4.0.10
- @object-ui/core@4.0.10
- @object-ui/react@4.0.10
- @object-ui/components@4.0.10
- @object-ui/fields@4.0.10
- @object-ui/plugin-detail@4.0.10

## 4.0.9

### Patch Changes

- @object-ui/types@4.0.9
- @object-ui/core@4.0.9
- @object-ui/react@4.0.9
- @object-ui/components@4.0.9
- @object-ui/fields@4.0.9
- @object-ui/plugin-detail@4.0.9

## 4.0.8

### Patch Changes

- @object-ui/components@4.0.8
- @object-ui/react@4.0.8
- @object-ui/plugin-detail@4.0.8
- @object-ui/types@4.0.8
- @object-ui/core@4.0.8

## 4.0.7

### Patch Changes

- 7c9b85c: Fix compatibility with the framework's normalized Expression envelope format.

  `@objectstack/spec` now emits predicate (`visible` / `enabled`) and template
  (`titleFormat`) fields as `{ dialect, source }` envelopes instead of bare
  strings. The previous implementation assumed strings and crashed the record
  detail view (`TypeError: titleFormat.replace is not a function`) and printed
  `Failed to evaluate expression: ${[object Object]}` for every action visibility
  predicate.

  - `@object-ui/core`: `ExpressionEvaluator.evaluate` / `evaluateCondition` now
    unwrap Expression envelopes transparently.
  - `@object-ui/react`: new `toPredicateInput()` helper to safely normalize
    `boolean | string | Expression` predicate inputs into the `${expr}` form
    expected by `useCondition`.
  - `@object-ui/components`: `action-bar`, `action-button`, `action-group`,
    `action-icon`, `action-menu` renderers use `toPredicateInput()` instead of
    template-literal interpolation that produced `${[object Object]}`.
  - `@object-ui/plugin-detail`, `@object-ui/plugin-kanban`,
    `@object-ui/plugin-calendar`, `@object-ui/app-shell`,
    `@object-ui/console`: title-format helpers accept both legacy strings and
    the new `{ source }` envelope.

  All changes are backward-compatible — legacy bare strings continue to work.

- Updated dependencies [7c9b85c]
  - @object-ui/core@4.0.7
  - @object-ui/react@4.0.7
  - @object-ui/components@4.0.7
  - @object-ui/types@4.0.7

## 4.0.6

### Patch Changes

- 1b6dc64: fix: complete Tailwind v3→v4 migration cleanup

  - Rename deprecated `flex-shrink-0` → `shrink-0` and `flex-grow-N` →
    `grow-N` (Tailwind v4 dropped the long-form aliases). Affects
    data-table, fields/index, FileField, ChatbotEnhanced,
    FloatingChatbotPanel, ProcessDesigner, HistoryPanel, KanbanEnhanced,
    KanbanImpl, plugin-timeline index, FlowDesigner, LayoutRenderer.
  - Replace `theme(spacing.4)` inside arbitrary-value `[calc(...)]` with
    literal `1rem` in sidebar.tsx — `theme()` is deprecated in v4.
  - Remove obsolete v3-escape CSS overrides from index.css and
    sidebar-fixes.css. The component source now uses native v4 stacked
    data variants (`group-data-[state=collapsed]:group-data-[collapsible=icon]:w-(--sidebar-width-icon)`)
    which Tailwind v4 emits correctly without the manual overrides.
    Only the bespoke `.sidebar-menu-button-icon-mode*` rules are kept.

- Updated dependencies [925051d]
- Updated dependencies [1b6dc64]
  - @object-ui/components@4.0.6
  - @object-ui/types@4.0.6
  - @object-ui/core@4.0.6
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
  - @object-ui/react@4.0.3
  - @object-ui/components@4.0.3

## 4.0.1

### Patch Changes

- @object-ui/types@4.0.1
- @object-ui/core@4.0.1
- @object-ui/react@4.0.1
- @object-ui/components@4.0.1

## 4.0.0

### Patch Changes

- Updated dependencies
  - @object-ui/types@4.0.0
  - @object-ui/components@4.0.0
  - @object-ui/core@4.0.0
  - @object-ui/react@4.0.0

## 3.4.0

### Patch Changes

- a2d7023: End-user feature batch — forms, designer history, import/export, and PWA offline sync.

  **Forms (`@object-ui/fields`, `@object-ui/providers`)**

  - `FileField`: native `<input capture="environment">` camera capture for mobile devices, plus a uploading-progress indicator driven by `UploadProvider`.
  - `ImageField`: per-image inline crop/rotate via the lazy-loaded `ImageCropperDialog` (canvas-based, zero new deps).
  - New `UploadProvider` in `@object-ui/providers` with pluggable adapters for S3 and Azure Blob (plus the default object-URL adapter for local previews). XHR-based with progress, abort, and retry.
  - `LookupField`: `lookup.dependsOn: string | string[]` to chain dependent lookups (e.g. State depends on Country); the trigger is gated until parent values are present and the OData `$filter` is built automatically.

  **Container-aware widget widths (`@object-ui/components`)**

  - New `useResizeObserver(ref)` hook exposing `{ width, height }` of any element. SSR-safe; reads the initial size via `getBoundingClientRect`.
  - `plugin-gantt` and `plugin-kanban` now react to their container size instead of `window.innerWidth`, so they behave correctly inside split panels and dashboards.

  **Designer history (`@object-ui/plugin-designer`)**

  - `useUndoRedo` (and therefore `useDesignerHistory`) gains `persistKey` + `storage` options to round-trip the undo/redo stack through `sessionStorage`, plus a `clearPersisted()` cleanup helper. Drafts now survive accidental tab refreshes.
  - New `<HistoryPanel>` component renders the timeline visually with one-click jump-to-checkpoint via the new `jumpTo(index)` API.

  **Import wizard (`@object-ui/plugin-grid`)**

  - Saved column-mapping templates: name, save, re-apply, and delete via a new template bar in the mapping step. Persisted under `objectui:import-templates:${objectName}` (override via `templateStorageKey` / `templateStorage`).
  - Inline validation correction: cells with errors in the preview step are now editable; corrections feed straight into the import without requiring a re-upload, with green-bar status indicators for fixed rows.

  **PWA offline sync (`@object-ui/mobile`)**

  - New `MemoryOfflineQueue` / `IndexedDbOfflineQueue` (`createOfflineQueue()` picks the best backend) backed by IndexedDB.
  - `createOfflineDataSource(inner, { queue })` wraps any DataSource so mutations issued while offline (or that fail with a network-style error) are queued and replayed in order on reconnect. Includes `replay()`, `drop()`, `clear()`, `pending()`, an `onChange` notifier, and an opt-in `resolveConflict` hook for stale-write conflicts.
  - New `useOfflineSync(source)` hook exposes `{ isOnline, pending, isReplaying, replay, drop, clear }` and auto-replays on the browser's `online` event.
  - `getServiceWorkerSource(opts)` emits a customisable Service Worker that pre-caches the app shell, applies network-first to API requests, and broadcasts `REPLAY_QUEUE` to clients on Background Sync. `requestBackgroundSync(tag)` registers a one-shot sync from the page.

- b2be122: fix(mobile): round 2 — kanban readability, calendar default view, timeline dot clipping

  **Kanban**

  - Remove `font-mono` from card titles, descriptions, column headers, and empty-state labels — CRM cards no longer render in a monospace font.
  - Constrain column body height (`max-h-full min-h-0` + `h-full` on the layout root) so `ScrollArea` activates and cards don't bleed past the viewport bottom.
  - Opportunistically derive `description` (e.g. `$60K · Acme Corp · @owner`) and up to two `badges` (priority/severity/industry/rating) in `ObjectKanban` when the schema/source omits them, giving mobile cards more context at a glance.

  **Calendar**

  - `ObjectCalendar` previously hardcoded `view={schema.defaultView ?? 'month'}`, making the view-selector dropdown a no-op. Wire the `view` state through to the `<Calendar>` prop so user selection is respected.
  - On mobile (viewport < 768 px) coerce `day` defaults to `month` via a synchronous lazy initialiser and a resize/orientation effect — avoids the useless 24-hour empty-hour grid for date-only events.

  **Timeline**

  - Add `ml-3` to the `<Timeline>` `<ol>` so the `absolute -left-3` marker dots are no longer clipped at the scroll-container edge.

- Updated dependencies [a2d7023]
- Updated dependencies [f1ca238]
- Updated dependencies [de881ef]
  - @object-ui/components@3.4.0
  - @object-ui/types@3.4.0
  - @object-ui/core@3.4.0
  - @object-ui/react@3.4.0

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

## 0.3.1

### Patch Changes

- Maintenance release - Documentation and build improvements
- Updated dependencies
  - @object-ui/types@0.3.1
  - @object-ui/core@0.3.1
  - @object-ui/react@0.3.1
  - @object-ui/components@0.3.1

## 0.3.0

### Minor Changes

- Unified version across all packages to 0.3.0 for consistent versioning

## 0.2.2

### Patch Changes

- New plugin-object and ObjectQL SDK updates

  **Added:**

  - New Plugin: @object-ui/plugin-object - ObjectQL plugin for automatic table and form generation
    - ObjectTable: Auto-generates tables from ObjectQL object schemas
    - ObjectForm: Auto-generates forms from ObjectQL object schemas with create/edit/view modes
    - Full TypeScript support with comprehensive type definitions
  - Type Definitions: Added ObjectTableSchema and ObjectFormSchema to @object-ui/types
  - ObjectQL Integration: Enhanced ObjectQLDataSource with getObjectSchema() method using MetadataApiClient

  **Changed:**

  - Updated @objectql/sdk from ^1.8.3 to ^1.9.1
  - Updated @objectql/types from ^1.8.3 to ^1.9.1

- Updated dependencies
  - @object-ui/types@0.3.0
  - @object-ui/core@0.2.2
  - @object-ui/react@0.2.2
  - @object-ui/components@0.2.2

## 0.2.1

### Patch Changes

- Patch release: Add automated changeset workflow and CI/CD improvements

  This release includes infrastructure improvements:

  - Added changeset-based version management
  - Enhanced CI/CD workflows with GitHub Actions
  - Improved documentation for contributing and releasing

- Updated dependencies
  - @object-ui/types@0.2.1
  - @object-ui/core@0.2.1
  - @object-ui/react@0.2.1
  - @object-ui/components@0.2.1
