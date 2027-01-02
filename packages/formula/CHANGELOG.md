# @objectstack/formula

## 19.2.0

### Minor Changes

- b860a6a: fix(formula)!: a whole number times a decimal, joined to a text, is refused at the save again
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered cel-decimal-beside-text-refused -->
  
  `'N-' + 3 * 1.5` fails on every record: a text and a number do not join. 19.0 refused it at the save. 19.1.0 began to read the result of a whole number written first with a decimal by its value, so that `(1 + 1.5) * 2 == 5` answers, and accepted this one with it.
  
  | Expression | 19.0 | 19.1.0 | Now |
  |---|---|---|---|
  | `'N-' + 1.5 * 3` | refused | refused | refused |
  | `'N-' + 3 * 1.5` | refused | **accepted, always fails** | refused |
  | `1 + 2.5 ? 2 : 1` | refused | **accepted, always fails** | refused |
  | `(1 + 1.5) * 2 == 5` | refused | true | true |
  
  **BREAKING** for an expression that computes a whole number first with a decimal and uses the result where no number fits: joined to a text, in arithmetic with or compared by order with a text, a yes/no, a date, a length of time or a list, as the condition of `? :`, or under `!`. `os validate`, `os build` and the metadata publish door refuse it, as 19.0 did. Every refused expression failed on every record. A formula field read empty, a validation rule refused every save, and a flow condition stopped the run.
  
  The fix: write the number as text, or compare it.
  
  - FROM `'N-' + 3 * 1.5` TO `'N-' + string(3 * 1.5)`
  - FROM `1 + 2.5 ? 2 : 1` TO `1 + 2.5 > 0 ? 2 : 1`
  
  An expression with no whole number first with a decimal, `'N-' + record.n * 1.5`, is judged as before. A list of such numbers joined to another list, `[3 * 1.5] + [2]`, answers and is accepted. So is the same shape in a branch of `? :`, in a side of `&&` or `||`, or in a macro: some record may not read it there. Nor is such a number looked up in a list, `(2 * 0.5) in [abs(6), 0.5 * record.n]`, refused by this change.
  
  **A stored flow with such an expression stops running.** At the next start the flow is not registered, where the expression is a condition or a value that a step sets. Until now only a run that reached that step failed. A run that took another way ended well, and now it does not start either. Before the upgrade, or right after it, run `os migrate meta --stored`: it names each such flow and the place in it, as a `registerFlow` TODO. It exits 0 also when it lists one, so read the list. The server log of the start names the flow too: `[Automation] failed to register flow`.
  
  Other stored metadata:
  
  - A hook whose `condition` is such an expression refused every operation it guards, and still does. The answer is now a 500 in place of a 400, and the start logs the hook by name: `condition formula failed to compile`.
  - A formula field, a stored computed field, a default value, a validation rule, a `requiredWhen` and an action load and answer as before.
  - A sharing rule and a row rule could not hold such an expression: a query filter has no arithmetic.
  
  The next save of any of these is refused until the expression changes.
- 6aad288: fix(formula): a date the formula computes, and a date of a list row, is ordered beside a date
  
  Clause-②: no
  Metadata-protocol: semantic
  
  A record holds a date as text. `<`, `<=`, `>` and `>=` between such a text and a date read it as a date only where it was a field read by its name. A date that is known only while the formula runs made the formula fail, though the save had accepted it. `==` read it already. All of these now read it the same way.
  
  Today is 2026-06-20 and `record.start` is `2026-06-19`, `record.due` is empty:
  
  | Formula | Before | Now |
  |---|---|---|
  | `record.start < today()` | true | true |
  | `coalesce(record.due, record.start) < today()` | **fails** | true |
  | `(record.open ? record.start : record.due) < today()`, `open` true | **fails** | true |
  | `record.visits.exists(v, v.on < today())`, a visit on the day before | **fails** | true |
  | `record.visits[record.n].on >= today()`, that visit | **fails** | false |
  | `record.stamp < "2026-06-20"`, `stamp` handed to the formula as a `Date` of the day before | **fails** | true |
  
  A formula that fails reads null in a formula field, refuses the save in a validation rule, and stops the run in a flow condition.
  
  No formula is refused that was accepted, or the other way round. Text beside text is still ordered as text, and a number beside a number as a number. `null`, blank text, text that is no date and a number beside a date still fail, so write the guard as before: `record.due != null && record.due < today()`. A date-time is compared by its time: 08:00 of today is later than `today()`.
  
  **A condition that failed can decide now, in either direction.** Read each condition that orders a computed date or a date of a list row. A validation rule that refused every save refuses only what it describes. A flow may run, a hook with a `condition` may run, an assignment rule may match by its `criteria`, a field may be shown, hidden, required (`requiredWhen`) or left open (`readonlyWhen`), and an option may appear (`visibleWhen`). `publicSharing.eligibility` says which records may be shared by a public link. A condition that failed there let no record be shared, and now it lets the records be shared that it describes: read that one first. Sharing rules and row rules do not change, for they run as database filters: these shapes are not accepted there, and `record.stamp < "2026-06-20"` is, with the answer it always had as a filter.
  
  **No answer is lost.** Where a formula fails behind an ordering that is right, the message now names the part that fails, and no longer the ordering before it.
  
  An ordering of a date field beside `today()` takes a tenth of the time it took. A formula that fails on a record behind such a comparison takes about half as long again.
  
  **What to do after the upgrade**
  
  - A `formula` field is computed on each read: it is right at once.
  - A stored computed field (a field of another type with an `expression`) keeps its empty value until its record is saved. Run `os migrate stored-expressions --changed` to list the values that differ; it writes nothing. Add `--apply` to correct them.
- 7ed780f: fix(formula): a date the formula computes, and a date of a list row, is subtracted from a date
  
  Clause-②: no
  Metadata-protocol: semantic
  
  A record holds a date as text. `-` between such a text and a date read it as a date only where it was a field read by its name. With a date that is known only while the formula runs the formula failed, though the save had accepted it in a condition. `==` and the orderings read it already. Now `-` reads it the same way, in either order, and gives what the field itself gives: a duration.
  
  Today is 2026-06-20 and `record.start` is `2026-06-10`, `record.due` is empty:
  
  | Formula | Before | Now |
  |---|---|---|
  | `today() - record.start > duration("72h")` | true | true |
  | `today() - coalesce(record.due, record.start) > duration("72h")` | **fails** | true |
  | `(coalesce(record.due, record.start) - today()).getHours()` | **fails** | -240 |
  | `record.visits.exists(v, today() - v.on > duration("72h"))`, a visit on that day | **fails** | true |
  
  A formula that fails reads null in a formula field, refuses the save in a validation rule, and stops the run in a flow condition.
  
  No formula is refused that was accepted, or the other way round. `null`, blank text, text that is no date and a number beside a date still fail, so ask first: `record.due != null && today() - record.due > duration("72h")`. A computed date minus another one fails where both are text, as two fields do: use `daysBetween(a, b)`. So does a computed date with `+` or `-` and a duration: use `addDays(d, n)`. Text plus text is still joined.
  
  **A condition that failed can decide now, in either direction.** Read each condition that subtracts a computed date or a date of a list row. A validation rule that refused every save refuses only what it describes. A flow may run, a hook with a `condition` may run, an assignment rule may match by its `criteria`, a field may be shown, hidden, required (`requiredWhen`) or left open (`readonlyWhen`), and an option may appear (`visibleWhen`). `publicSharing.eligibility` says which records may be shared by a public link. A condition that failed there let no record be shared, and now it lets the records be shared that it describes: read that one first. Sharing rules and row rules do not change, for they run as database filters, and these shapes are not accepted there.
  
  **No answer is lost.** Where a formula fails behind a subtraction that is right, the message now names the part that fails, and no longer the subtraction before it. Where a row fell back to an older, wrong `==` after such a failure, its answer changes to the right one.
  
  **What to do after the upgrade**
  
  - No field holds a duration. The save refuses `coalesce(record.due, record.start) - today()` as the whole formula of a field, but it does not see the other order, `today() - coalesce(record.due, record.start)`. Such a field stays empty, as before, and so does one that lists such durations; the line in the server log now says why. Write `daysBetween(coalesce(record.due, record.start), today())`.
  - A `formula` field is computed on each read: it is right at once.
  - A stored computed field (a field of another type with an `expression`) keeps its empty value until its record is saved. Run `os migrate stored-expressions --changed` to list the values that differ; it writes nothing. Add `--apply` to correct them.
- 567fdbb: Clause-②: yes
  Metadata-protocol: added
  
  The open work of an assignment rule may be a yes/no field alone, and a condition that cannot become a query filter now says what to write.
  
  An assignment rule that picks the least loaded member counts each member's open records by an expression. `!record.is_converted` was refused when the rule was saved, with `unsupported operator "."`, although the form writes it. It is now accepted, and so is `record.is_converted`. `!record.is_converted` counts the records answered "no"; a record nobody has answered yet is not counted. To count that one too, write `record.is_converted != true`. A field that is not a yes/no field still needs a comparison, and the refusal says which.
  
  Sharing rules and row-level rules still refuse a field that stands alone. Their refusal now names the part in the author's own words and gives the comparisons: `record.is_converted != true` ("not yes, or not answered") or `record.is_converted == false` ("answered no"). The other rows the condition builder writes are refused the same way: `size(record.tags) == 0` (write `record.tags == null`), `'a' in record.tags` (write `record.tags != null && record.tags.contains('a')`) and `date('2026-01-01')` (write `'2026-01-01'`).
  
  For code that calls the compiler: `compileCelToFilter`, `isPushdownableCel` and `lowerCelAst` accept a new option, `fields`, the declared columns of the object, as a record or a map of `{ type }` by field name (exported type `CelFilterFieldTypes`). With it, a field declared `boolean` or `toggle` may stand alone: `record.f` becomes `{ f: true }` and `!record.f` becomes `{ f: false }`, also under `&&`, `||` and `!( … )`. Without it a bare field is refused as before. `assignmentExpressionRefusals` takes the rule's object as an optional second argument, for the same purpose.
- b860a6a: fix(formula)!: a formula field that subtracts a date the formula computes is refused at the save
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered formula-computed-date-subtraction-refused -->
  
  One date minus another gives a length of time, and no field holds one. The save refuses `today() - record.start` as a formula for that reason. Where the formula computes one of the dates it accepted the same subtraction, and the field had no value on any record.
  
  | Formula of a field | Before | Now |
  |---|---|---|
  | `today() - record.start` | refused | refused |
  | `today() - coalesce(record.due, record.start)` | **accepted, never a value** | refused, `date-duration-value` |
  | `coalesce(record.due, record.start) - coalesce(record.end, record.start)` | **accepted, never a value** | refused, `date-text-arithmetic` |
  
  **BREAKING** for a formula field, or a stored computed field, whose whole value is such a subtraction. `os validate`, `os build` and the metadata publish door now refuse it. No refused formula had a value on any record: it read `null` or `{}`.
  
  - The date can be computed by `coalesce`, by a `? :` with a `null` in it, by a list and an index, or by `map`, `filter` and `cel.bind`.
  - A `? :` is refused too where each branch is such a subtraction or `null`, also with a plain field: `record.due == null ? null : today() - record.due`. With a branch that has a value, a number or a text, it is accepted as before.
  
  The fix: count the days.
  
  - FROM `today() - coalesce(record.due, record.start)` TO `daysBetween(coalesce(record.due, record.start), today())`
  - FROM `record.due == null ? null : today() - record.due` TO `record.due == null ? null : daysBetween(record.due, today())`
  - For hours: `(now() - datetime(coalesce(record.due, record.start))).getHours()`
  
  A condition that compares the difference, `today() - coalesce(record.due, record.start) > duration("72h")`, is accepted as before.
  
  An object already stored with such a formula still loads, and its next save is refused until the formula changes. To find these formulas, read the records:
  
  - A formula field that reads `null` has a line in the server log, `formula field '…' on '…' could not be evaluated`, which names the subtraction.
  - A formula field that reads `{}` has no line in the log. `record.due == null ? null : today() - record.due` is one: look for the `{}`.
  - A stored computed field (a field of another type with an `expression`) that makes a length of time refuses the save of the record, as before: `expected a string, received an object`.
  
  The note on computed dates in this release says that the save does not see `today() - coalesce(record.due, record.start)`. This change replaces that sentence: the save sees it in both orders.
- a78107c: Clause-②: yes
  Metadata-protocol: added
  
  The condition of a sharing rule and of a row-level rule may be a yes/no field alone.
  
  `record.active` and `!record.active` were refused by `os validate` and enforced nothing at run time, although the same condition works in a validation rule and in an assignment rule. They are now accepted in a declared sharing rule's `condition`, in `using` and `check` of a row-level rule, in an object's `defaultRowScope`, in the `when` of a field permission and in the `filter` of a membership key, also under `&&`, `||` and `!( … )`. This replaces the sentence "Sharing rules and row-level rules still refuse a field that stands alone" in this release's entry on the open work of an assignment rule.
  
  | Condition | Means | A record with no answer |
  |---|---|---|
  | `record.active` | `record.active == true` | does not match |
  | `!record.active` | `record.active == false` | does not match |
  | `record.active != true` | as before | matches |
  
  Inside a negated group the field keeps that meaning: `!(record.active || record.score > 1)` never matches a record where either one is empty, while `!(record.active == true || record.score > 1)` can, as before.
  
  A rule that is already written with a comparison answers as before.
  
  Only a field declared `boolean` or `toggle` may stand alone. A text, number or lookup field, a field the object does not declare and a path through a lookup (`record.account.active`) are refused as before. The type is read from the object as the server serves it now. When the field is removed or changed to another type, the rule gives no access: a sharing rule is skipped and logged, and the access it gave is withdrawn soon after the change, without a restart; a row-level rule matches no row and admits no write.
  
  `os validate` refuses a field alone where it cannot see the type: on an object that is not in the project, and in a policy on `object: '*'`. Compare the field with `true` or `false` there.
  
  For code that calls these functions: `isSupportedRlsExpression` takes `{ fields }` as an optional second argument, and `translateDeclaredSharingRule` takes the object's declared columns as one. Without them a field alone is refused as before.
- 9e695fb: feat(actions): an action's dialog asks for a param, and requires it, by what is entered in another
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  - An action param takes `visibleWhen` and `requiredWhen`, the keys a form field has. `record` is what is entered in the dialog, by param name, and `current_user` is the person running the action: `visibleWhen: "record.reason == 'duplicate'"` with `required: true` asks for the other ticket only when a ticket is closed as a duplicate, and then requires it.
  - The dialog of one record, the dialog of several selected records and the server judge the two alike. While a param is not asked for, it is not required and its value is not sent; choosing back shows what was typed. A call that sends a value for such a param is refused with `400 VALIDATION_ERROR`, and the message names the condition.
  - `visible` still says who is offered a param, and reads the page, not the dialog. A `visible` that reads `record` keeps its param always shown, as before, and the metadata check now warns about it and names `visibleWhen`.
  - The metadata check refuses a condition that reads anything but the action's own params and the person, that fails while a param is empty, or that reads another in a circle.
  
  An action that uses neither key behaves as before. Nothing to do.
- 0fb167f: fix(formula)!: a formula function called on an optional read is refused, in place of storing `[OBJECT OPTIONAL]`
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered optional-value-as-function-argument-refused -->
  
  `record.?city` gives the city or nothing, in a box. `upper(record.?city)` read the box and not the city, and stored the text `[OBJECT OPTIONAL]` in every record. Nothing said so. Operators and some functions (`string`, `size`, `isoDate`) refused an optional read already. Now every function does.
  
  | Expression, `a` filled | Before | Now |
  |---|---|---|
  | `upper(record.?a)`, `lower`, `trim`, `joinNonEmpty([record.?a], ' ')` | **the text `[object optional]`** | refused |
  | `isBlank(record.?a)` | **always false** | refused |
  | `isEmpty(record.?a)` | **always true** | refused |
  | `len(record.?a)`, `contains`, `startsWith`, `endsWith`, `matches`, `min`, `max`, `coalesce` | **a wrong answer** | refused |
  | `round(record.?a)`, `floor`, `ceil`, `abs`, `daysBetween`, `addDays`, `addMonths`, `date`, `datetime`, `rmbUpper`, `addWorkingDays`, `addWorkingHours`, `workingDaysBetween` | no value, or a failure | refused |
  | `upper(record.?a.orValue(''))` | the value | the value |
  
  **BREAKING** for an expression that hands an optional read to a function with no default. `os validate`, `os build` and the metadata publish door refuse it, in the places that they judge (see below). Most refusals are `cel-optional-read` and name the read and a spelling that works. A call that gets the optional another way (`optional.of(x)`, a name bound by `cel.bind`), or that stands in a `? :` with a `null` branch, is `invalid-cel` with the words "an optional value needs a default".
  
  The fix: give the read a default, or write the plain read.
  
  - FROM `upper(record.addr.?city)` TO `upper(record.?addr.?city.orValue(''))`
  - FROM `isBlank(record.?a)` TO `isBlank(record.?a.orValue(null))`, or `isBlank(record.a)` where the record always carries the key
  - FROM `coalesce(record.?a, 0)` TO `coalesce(record.?a.orValue(null), 0)`
  
  **Stored metadata with such a call changes what it does, until you rewrite it.** After the upgrade:
  
  | Where the call stands | What happens |
  |---|---|
  | A validation rule of severity `error`, `requiredWhen` | each save that evaluates it is refused, also of a record with the field filled |
  | `readonlyWhen`, the `visibleWhen` of an option | the write that it judges is refused |
  | The `condition` of a hook | every operation it guards is refused |
  | A condition of a flow, or a value a step sets | the flow is not registered at the next start, and none of its runs start |
  | An approver expression | the step fails |
  | `publicSharing.eligibility` | no link is issued, and a link issued before does not open |
  | A seed value | the seed is refused |
  | An advisory validation rule | it is not applied, and the save goes on |
  | An entry of an assignment rule | it does not match, with one warning in the server log; the record goes to a later entry or has no owner |
  | The `visibleWhen` of a field or a section in a form | it is shown; a field that is also `required` must be filled, and the server refuses a create that leaves it empty and an update that clears it |
  | The `visibleWhen` of a field group, a page block or a tab, the `visible` of a navigation entry | it is hidden for everybody |
  | The `trigger.condition` of an agent | the agent does not run, with an error in the server log |
  | The `visible` of a button | the button is hidden for everybody |
  | The `disabled` of a button | the button is disabled for everybody |
  | A formula field, a stored computed field, a default value | it is empty, with a warning in the server log |
  
  Apart from that `required` field, the last eight give no refusal, so look for them. Other display conditions fail as their key fails on any fault.
  
  **How to find them.** An older `os validate` does not see them.
  
  - In a project: take this release's packages, and run `os validate` before you deploy.
  - A clean `os validate` is not the whole answer: it does not judge this everywhere. Search the whole project too, for each of `.?`, `[?` and `optional.` as plain text (`grep -rnF -e '.?' -e '[?' -e 'optional.'`), and give each read that goes to a function its default. Not judged, among others: the criteria of an assignment rule, an expression as a default value or a seed value, `publicSharing.eligibility`, the conditions of the built-in Edit and Delete and of a bulk action of a view.
  - Flows saved in the interface: `os migrate meta --stored` of this release names each one as a `registerFlow` TODO. It exits 0 also when it lists one, so read the list.
  - Objects, rules, hooks, buttons, assignment rules, pages, navigation, views and agents saved in the interface: no command names them. For a syncable package, `os pull` brings what it carries into files, and you check those as in a project. Look through the others for the same three texts before the upgrade.
  - After the upgrade, the server log of an expression that the server evaluates says `an optional value needs a default`. What only the browser evaluates is not in that log: among others page blocks, tabs, navigation, buttons, form sections, field groups, and the `visibleWhen` of a field that is not `required`.
  
  Records that already hold `[OBJECT OPTIONAL]` keep it until they are computed again: after the rewrite, run `os migrate stored-expressions --changed --apply`.
  
  A refusal of a function that refused an optional read before (`size(record.?a)`) names the same spellings now, under `cel-optional-read` in place of `invalid-cel`.
- 73af3e4: feat(formula): the working-day functions take the calendar from a text field of the record
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  - `addWorkingDays()`, `workingDaysBetween()` and `addWorkingHours()` took the code of a working calendar as a quoted literal only. They now also take it from a text field stored on the same record: `workingDaysBetween(record.from, record.until, record.calendar_code)`. Two records with the same dates and different calendars count differently, so an app that does not know the calendar codes of its customers can count by country, by site or for a part-time week.
  - A record whose field is empty counts with the default calendar of its organization, and so does a call with the empty literal `''`, which was an error until now. A code no calendar of that organization has reads blank, and the server log names each such code once per field, up to 50. It never counts with the default instead.
  - A stored field counts again when only the code changes. A list loads each distinct calendar once, one call looks up all its codes with one query, and a record counts with the calendars of its own organization only.
  - `os validate`, `os build` and a save still refuse a code that is computed in the call or read from a related record. They also refuse a code field that is not plain text, or is itself a formula or computed field.
  - `@objectstack/formula`: `workingDayCalendarNeeds()` also answers `codeFields`, and `computedCalendarCodeMessage()` takes an optional second argument that resolves a field's declaration. An evaluation error carries `unknownCalendar` when no calendar has the code.

### Patch Changes

- e17e924: fix(studio): a condition on an optional read says how to repair it, in the author's language
  
  Clause-②: yes
  Metadata-protocol: none
  
  - In Studio, a condition such as `record.?a > 1` was refused with the engine's own fault, and the two spellings that work were left out. The condition field and the flow panels now name them, in English and in Chinese. Every other engine fault keeps its plain sentence. Where the engine prints the line with a `^` under the fault, the field now sets it in a fixed-width font, so the mark stands under its spot.
  - The condition field of the Setup assignment-rule form gives the same advice, in each of its eleven languages.
  - `validateExpression` reports this refusal under a code of its own, `cel-optional-read`, with the operator and, for each optional read, its spellings as `params`. It was `invalid-cel` before. The sentence, what is refused and the `role`, `detail`, `celCode` and `pos` params are unchanged. A consumer that keys on `invalid-cel` and means this fault too adds the new code.
- d55cdd7: fix(lint)!: a condition that compares or calculates with a field read in brackets, `record['amount'] > 1`, is refused where the field can be empty, and the advice for an optional read names a default that also covers null
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: none
  
  <!-- adr-0087: registered bracket-read-of-a-nullable-field-operand-refused -->
  
  **BREAKING** accept-set narrowing in `os validate` / `os build` / `os lint`, at the publish of an object, a hook or a flow, and in the MCP `validate_expression` tool.
  
  - **Before.** `record.amount > 1` was refused where `amount` can be empty and nothing tests it. `record['amount'] > 1` is the same read and passed. Then a save of a record with `amount` empty was refused as one the rule could not judge (an advisory rule was skipped, a flow run failed).
  - **Refused now**, as the dot spelling is: `<`, `<=`, `>`, `>=`, `+`, `-`, `*`, `/`, `%` and a unary minus on `record['amount']`, `previous['amount']` and `record[?'amount'].orValue(0)`. The sites are a validation rule's `condition` and `when`, a field's `requiredWhen`, a hook's `condition`, and the start, edge and decision conditions of a record-triggered flow.
  - **Accepted now.** A null test in brackets counts for the dot read: `record['amount'] != null && record.amount > 1` was refused by mistake.
  - **Not judged.** A computed name (`record[vars.field]`), `==`, `!=` and `in`, a field that can never be empty, and formula fields.
  - **Not changed.** Stored metadata keeps loading; only its next save or publish is judged.
  
  **What an author does.** FROM `record['amount'] > 1` TO `has(record.amount) && record.amount != null && record.amount > 1`, which is false while the field is empty. Or TO `coalesce(record.amount, 0) > 1`, which judges an empty field as 0.
  
  **The advice.** For `record.?amount > 1`, and for a read of `previous` on an insert, the message offered `record.?amount.orValue(<default>)`. That default does not cover a stored null, so the next check refused it. The message now offers `coalesce(record.?amount.orValue(null), <default>)`, which covers a missing value and a null. The advice in Studio (English and Chinese) and in the assignment-rule form of Setup (eleven languages) says the same. In the params of the `cel-optional-read` refusal, `defaulted` carries the new spelling.
- Updated dependencies [9970ce6]
- Updated dependencies [91be287]
- Updated dependencies [c72659f]
- Updated dependencies [7063689]
- Updated dependencies [521c92f]
- Updated dependencies [713bbf4]
- Updated dependencies [437cdfb]
- Updated dependencies [3aeb26d]
- Updated dependencies [0c0078b]
- Updated dependencies [c3d6cf3]
- Updated dependencies [4faf763]
- Updated dependencies [5e90653]
- Updated dependencies [a207024]
- Updated dependencies [fd5087b]
- Updated dependencies [ff646b0]
- Updated dependencies [3e1cec3]
- Updated dependencies [8296b7c]
- Updated dependencies [2a8516c]
- Updated dependencies [1e512c5]
- Updated dependencies [05f40d8]
- Updated dependencies [8296b7c]
- Updated dependencies [3422820]
- Updated dependencies [5c636b4]
- Updated dependencies [749572f]
- Updated dependencies [7ec34dd]
- Updated dependencies [15ebac5]
- Updated dependencies [24b68c3]
- Updated dependencies [63a5c22]
- Updated dependencies [1bfadf1]
- Updated dependencies [b860a6a]
- Updated dependencies [4955acc]
- Updated dependencies [d960e5f]
- Updated dependencies [556bb39]
- Updated dependencies [bad4860]
- Updated dependencies [fef6f8c]
- Updated dependencies [4f30195]
- Updated dependencies [9c6edae]
- Updated dependencies [92555c9]
- Updated dependencies [cf4d623]
- Updated dependencies [ff843bd]
- Updated dependencies [aeebc97]
- Updated dependencies [dac45cc]
- Updated dependencies [479b934]
- Updated dependencies [14cb1d3]
- Updated dependencies [5b2dc44]
- Updated dependencies [1998006]
- Updated dependencies [27aab87]
- Updated dependencies [cfbcd7e]
- Updated dependencies [b81fad2]
- Updated dependencies [69e679e]
- Updated dependencies [b860a6a]
- Updated dependencies [1241145]
- Updated dependencies [c661630]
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
- Updated dependencies [8033542]
- Updated dependencies [c1ec880]
- Updated dependencies [9e695fb]
- Updated dependencies [941f36d]
- Updated dependencies [65d1718]
- Updated dependencies [4d92e6c]
- Updated dependencies [9b6167a]
- Updated dependencies [c221ed3]
- Updated dependencies [86249f2]
- Updated dependencies [8a3c733]
- Updated dependencies [fc92fa5]
- Updated dependencies [dd4fc98]
- Updated dependencies [0fca788]
- Updated dependencies [67b6eda]
- Updated dependencies [5c4bd90]
- Updated dependencies [f20ca08]
- Updated dependencies [6636b26]
- Updated dependencies [290a8ea]
- Updated dependencies [d55cdd7]
- Updated dependencies [62958b6]
- Updated dependencies [9e0e9a0]
- Updated dependencies [7548772]
- Updated dependencies [61fe86a]
- Updated dependencies [0fb167f]
- Updated dependencies [efafe9f]
- Updated dependencies [43bc4f3]
- Updated dependencies [ce435a5]
- Updated dependencies [df901f7]
- Updated dependencies [60618ea]
- Updated dependencies [5b4ba4c]
- Updated dependencies [fcb5470]
- Updated dependencies [b3a08cb]
- Updated dependencies [b105abe]
- Updated dependencies [79bb73a]
- Updated dependencies [2ef3cdd]
- Updated dependencies [d612182]
- Updated dependencies [4c276df]
- Updated dependencies [fdbb6d1]
- Updated dependencies [5d9cac5]
- Updated dependencies [1d26d97]
- Updated dependencies [a3f0ded]
- Updated dependencies [a4a7071]
- Updated dependencies [62daa73]
- Updated dependencies [14ccb4f]
- Updated dependencies [9aff31d]
- Updated dependencies [524c8da]
- Updated dependencies [81a66a5]
- Updated dependencies [dd23f16]
- Updated dependencies [84ec9ce]
- Updated dependencies [ef16051]
  - @objectstack/spec@19.2.0

## 19.1.0

### Minor Changes

- c668f87: fix(formula)!: flow and record-site formula verdicts name the read that faults, and say what each site does with the fault
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: follow-up #40932
  
  <!-- adr-0087: not-required (already-registered flow-condition-mismatch-warning-and-index-mismatch-refused) that entry registers a text or boolean field read by index, record['FIELD'] or previous['FIELD'], ordered or added against a number in a flow condition as taking the type-mismatch verdict its member spelling takes; the optional spellings record[?'FIELD'] and record.?FIELD read the same field through the same index and now take that same verdict, so the entry's surface, replacement and acceptance criteria are this change's -->
  
  **BREAKING** accept-set narrowing, in flow conditions only. No switch restores the old behaviour.
  
  **Now refused (was a warning):** a text field read through an optional record read and ordered against a number, `record[?'title'].orValue('') > 5` or `record.?title.orValue('') > 5`, in a flow whose bare names a node can rebind. It faults every run, as `record.title > 5` does there, and now takes the same `type-mismatch-run-fails` error naming `record.title`. On a record-triggered flow it was an error already; it now names `record.title` too.
  
  **Now accepted (was refused):** a date ordered against a list of date texts, `['2026-01-01'].exists(x, due_date > x)`. The run answers it (the date is compared as its `YYYY-MM-DD` text), so it no longer takes `date-text-ordering`. A list holding a text field (`[title]`) or a number (`[5]`) keeps its finding.
  
  **Now a warning (was an error), in `os validate` / `build` and at the runtime publish gate for a flow:** a date verdict (`date-arithmetic*`, `date-number-ordering*`, `date-text-arithmetic*`, `date-text-call*`) on a non-start node's `config.condition` in a flow typed against an object (a flow whose start node names an `objectName`, or a time-relative sweep). No executor reads that key, so nothing fails there; it takes the warning a type mismatch takes on the same key. The start node keeps the error.
  
  **Same grade, different finding:**
  
  - `title > 5 && due_date + copies > 5` where bare names are unproven or no outcome is declared got `date-number-ordering-run-may-fail` naming `>`; it now gets `date-arithmetic-run-may-fail` naming `due_date`, as `due_date + copies > 5` alone does.
  - `previous.notes > 5 && record['title'] == 'x'` named `record.title`; it now names `previous.notes`, the read the run faults on. `notes > 5 && title == 'x'` names `notes`.
  - At a record site, an index read now names its field: `record['title'] > 5` carries `record.title` as its reference, as `record.title > 5` does.
  - At a record site, `record.title > record.amount && record.due_date + record.copies > 5` takes the `date-arithmetic` finding (its `-fail-closed` arm where the site declares that outcome) naming `record.due_date`, as the arithmetic alone does.
  
  **Wording:** at a record site with no declared fault outcome, the `date-arithmetic`, `date-number-ordering`, `date-text-arithmetic` and `date-text-call` messages said only that the field silently evaluates to null. They now say what each kind of site does, and that the server refuses no write over it: a formula field evaluates to null, and a display condition (a visibility, read-only or formatting condition, an action's visible, disabled or pressed) answers the fixed direction its kind takes on a fault, whatever the record holds. A field's `visibleWhen` shows the field, a field group's `visibleWhen` hides the group, a `uiReadonlyWhen` locks the field, an action's `visible` hides the action and its `disabled` disables it, and a console form can refuse to submit over a faulting field `visibleWhen` or `uiReadonlyWhen`. At a sharing rule condition, `date-arithmetic`, `date-text-arithmetic` and `date-text-call` now say the condition compiles to a query filter that cannot lower it, and prescribes a date written as text, instead of the null sentence.
  
  Fix: compare text with text (`record.title > '5'`), or convert (`size(record.title) > 5`); for a date, `daysBetween(a, b)` for a span in days and `addDays(d, n)` to shift it.
- 95b6441: fix(formula)!: a date ordered against a number, or in arithmetic with a number field, is refused at every record site
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered record-site-date-number-ordering-refused -->
  
  **BREAKING** accept-set narrowing. No switch restores the old behaviour.
  
  At every record-scoped site, these validated clean and then faulted on every row. The record-scoped sites are a formula field, a validation rule (any severity), a field's `requiredWhen` / `readonlyWhen` / `visibleWhen` / `uiReadonlyWhen` / `settledWhen`, an option `visibleWhen`, a field `conditionalFormatting` condition, a field group `visibleWhen`, the object `uiReadonlyWhen`, an action `visible` / `disabled` / `pressed` and its notice `visible`, and a hook condition. A sharing rule condition never runs as CEL; it went wrong in a different way, described below. The evaluator holds a `date` field as its `YYYY-MM-DD` text and a `datetime` field as its ISO-8601 instant, and no overload orders that text against a number or adds a number to it:
  
  - a date ordered against a number literal or a number field: `record.due_date > 5`, `record.due_date > record.amount`, `record.amount < record.due_date`, `record.due_date > record.amount * 2`, `record['due_date'] > 5`, and `today() > record.amount`
  - the same next to a shape the run answers: `record.due_date < '2026-01-01' && record.due_date > 5` used to get `date-text-ordering`, whose message said the comparison "does not fault"
  - date arithmetic with a number field: `record.due_date + record.amount > 0`, `record.due_date - record.amount`. This is now refused in flow conditions too.
  
  **Now:**
  
  | Site | Ordering | Arithmetic with a number field |
  |:---|:---|:---|
  | formula field; field `visibleWhen` / `uiReadonlyWhen` / `settledWhen`, `conditionalFormatting`, field group `visibleWhen`, object `uiReadonlyWhen`, action `visible` / `disabled` / `pressed`, action notice `visible` (the fault reads null) | error `date-number-ordering` | error `date-arithmetic` |
  | sharing rule condition (compiles to a query filter) | error `date-number-ordering`, whose message names what the filter does instead and prescribes a date written as text (`record.due_date > '2026-01-01'`) | (refused already: a filter does not compile `+` / `-`) |
  | error validation, `requiredWhen` / `readonlyWhen`, option `visibleWhen`, hook condition (the write is refused) | error `date-number-ordering-fail-closed` | error `date-arithmetic-fail-closed` |
  | warning / info validation (the rule is skipped) | error `date-number-ordering-fail-open` | error `date-arithmetic-fail-open` |
  | flow condition | unchanged (`date-number-ordering-run-fails` / `-run-may-fail`) | error `date-arithmetic-run-fails` / `-run-may-fail` |
  
  In a flow condition, `record.due_date + record.amount > 0` and `due_date + record.amount > 0` used to get `date-number-ordering-*` naming `>`. They now get `date-arithmetic-*` naming the `+` that the run faults on, at the same grade. `due_date > record.amount` now names `due_date` as its `reference`. Where no date field is written (`today() > record.amount`), the message says "orders a date", not "a date field".
  
  A sharing rule condition never runs as CEL: `record.due_date > 5` compiles to the filter `{ due_date: { $gt: 5 } }`, and the driver reads a number compared with a date column as epoch milliseconds. A small number such as `5` is read as 1 January 1970, so `>` matched every row dated after it and `<` every row dated before it. A number field there (`record.due_date < record.amount`) compiles to a comparison of two columns stored as different classes, which the SQL driver refuses when the rule runs, and `os validate` already refused it as a cross-class comparison.
  
  **Unchanged:** a date ordered against a date or a date text, equality between a date and a number, `daysBetween(…)` ordered against a number field, `addDays(today(), int(record.amount))`, a number ordered against a number, and `dyn(…)` on either side all keep their answers. A text field ordered against a date keeps `date-text-ordering`.
  
  Fix: write the span in days, or compare a date with a date: `daysBetween(record.due_date, today()) > record.amount`, or `record.due_date < addDays(today(), int(record.amount))`.
- e6cb116: fix(formula)!: a flow condition that orders a date against a number field takes the date-number finding
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: not-required (already-registered flow-condition-date-number-ordering-refused) that entry registers a flow condition ordering a date or datetime field against a number as refused under date-number-ordering-run-fails or -run-may-fail in every spelling; this change serves that same finding where the number is a number field, or an expression over one, rather than a literal, so the entry's surface, replacement and acceptance criteria are this change's -->
  
  **BREAKING** accept-set narrowing, in flow conditions only. No switch restores the old behaviour.
  
  A flow condition that orders a `date` or `datetime` field against a number faults on every run: the run holds the date as its text and a number field as a number, and no overload orders the one against the other. With a number literal (`record.due_date > 5`) the condition was already refused. With a number FIELD as the counterpart (a `number`, `currency`, `percent`, `rating`, `slider`, `progress` or `summary` field) it validated clean at every site:
  
  - `record.due_date > record.amount`, `record.amount < record.due_date`, `record['due_date'] > record['amount']`, the bare `due_date > amount`, and a datetime field (`record.picked_up_at > record.score`)
  - an expression over a number field: `record.due_date > record.amount * 2`, `record.due_date > record.amount + record.qty`, and a ternary pairing the field with an int literal (`record.due_date > (record.done ? record.amount : 0)`)
  - a duration ordered against a number field: `duration('1h') > record.amount`
  - the same behind a shape the run answers (`record.due_date < '2026-01-01' && record.due_date > record.amount`), behind a null guard (`record.amount != null && …`), and in a macro over the date field (`[record.due_date].exists(d, d > record.amount)`)
  
  **Now:** each takes the finding the number literal takes in its place, with its code, grade, operator and field:
  
  | Site | Before | Now |
  |:---|:---|:---|
  | record-triggered flow, time-relative sweep | clean | error `date-number-ordering-run-fails` |
  | flow with no declared outcome | clean | error `date-number-ordering-run-may-fail` |
  | flow whose bare names are unproven | clean | error `date-number-ordering-run-fails` for a `record.FIELD` read, `-run-may-fail` for a bare name |
  
  A source already refused for date arithmetic written after the ordering (`record.due_date > record.amount && record.due_date + 1 > 0`, `… && record.due_date - record.borrow_date > duration('1h')`) now takes the date-number finding instead, as `record.due_date > 5 && …` does; the grade does not change.
  
  **Unchanged:** a date ordered against a select field (its option value may be text), an equality of a date and a number field (the run answers it), a number field ordered against a number, `daysBetween(a, b)` ordered against a number field, and a text field ordered against a number field all keep their answers. A bare name that a flow variable holds is not the field and is not judged. A stored flow with such a condition still registers: conditions are judged as advisories there.
  
  **Record scope** is covered by the change for #40542, which ships in the same release. At a formula field, a validation rule and every other record-scoped site, `record.due_date > record.amount` and `record.due_date > 5` are refused there too, under `date-number-ordering`, `-fail-closed` and `-fail-open`.
  
  Fix: write the date side as a span in days or compare a date with a date: `daysBetween(record.due_date, today()) > record.amount`, `record.due_date < addDays(today(), record.amount)`.
- 9cec8fd: fix(formula)!: `timestamp(record.x) > record.amount` is refused at every site, as the date-number ordering is
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered timestamp-call-number-field-ordering-refused -->
  
  **BREAKING** accept-set narrowing. No switch restores the old behaviour.
  
  A `datetime` field read through `timestamp()` and ordered against a number field validated clean at every site, and faulted on every row. Examples: `timestamp(record.picked_up_at) > record.amount`, `record.amount < timestamp(record.picked_up_at)`, `timestamp(string(record.picked_up_at)) > record.amount`. The type check declares a datetime field a Timestamp, and `timestamp()` has no Timestamp overload, so the check stopped at that call and never reached the ordering. The run hands `timestamp()` the field's text, gets a Timestamp, and no overload orders a Timestamp against a number. The literal spelling `timestamp(record.picked_up_at) > 5` was already refused as invalid CEL.
  
  **Now:** the field spelling takes the same code that `record.picked_up_at > record.amount` takes at each site:
  
  | Site | Now |
  |:---|:---|
  | formula field and the other sites where the fault reads null | error `date-number-ordering` |
  | error validation, `requiredWhen` / `readonlyWhen`, option `visibleWhen`, hook condition | error `date-number-ordering-fail-closed` |
  | warning / info validation | error `date-number-ordering-fail-open` |
  | sharing rule condition | error `date-number-ordering`. The message says that a query filter cannot lower the call, so the rule cannot be enforced as written. |
  | flow condition | error `date-number-ordering-run-fails` / `-run-may-fail` |
  
  No date field is typed where this ordering is found, so the finding carries no `reference` and its message says "orders a date".
  
  **Unchanged:** `timestamp()` against a timestamp, a date text or `now()` (`timestamp(record.picked_up_at) > timestamp(record.start_at)`), equality with a number field, and `timestamp()` over a date-only field, which keeps its `date-text-call` refusal.
  
  Fix: compare the instant with an instant, `timestamp(record.picked_up_at) > timestamp(record.start_at)`, or use `daysBetween(record.picked_up_at, today()) > record.amount` for a span in whole days. At a sharing rule, compare the field itself with a date written as text: `record.picked_up_at > '2026-01-01T00:00:00Z'`.
- b9c24da: fix(formula)!: `timestamp(record.x) > record.amount` is refused beside a conjunct that draws a `type-mismatch` or `date-text-ordering` finding, as the field spelling is
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: not-required (already-registered timestamp-call-number-field-ordering-refused) the entry names the timestamp() call ordered against a number field at every site, and this PR widens its surface and reason to the spelling beside a conjunct that draws a type-mismatch or date-text-ordering finding -->
  
  **BREAKING** accept-set narrowing. No switch restores the old behaviour.
  
  A `timestamp()` call over a `datetime` field, ordered against a number field, is refused at every site. Beside another conjunct that draws a `type-mismatch` warning, or a `date-text-ordering` finding (a date ordered against a text field), the type check answered that finding alone and never reached the call's ordering, which faults whenever the run reaches it. The same source written with the field read instead of the call was already refused under `date-number-ordering`.
  
  **FROM** (validated with only a warning):
  
  ```
  record.title > 5 && timestamp(record.picked_up_at) > record.amount
  record.due_date > record.title && timestamp(record.picked_up_at) > record.amount
  ```
  
  **TO** (refused, as the field spellings `record.title > 5 && record.due_date > record.amount` and `record.due_date > record.title && record.picked_up_at > record.amount` already were):
  
  | Site | Was | Now |
  |:---|:---|:---|
  | formula field and the other sites where a fault reads null | warning `type-mismatch` / `date-text-ordering` | error `date-number-ordering` |
  | sharing rule condition | warning `type-mismatch` / `date-text-ordering` | error `date-number-ordering` |
  | flow condition that declares no fault outcome, in any spelling (`title > 5 && timestamp(picked_up_at) > amount` too) | warning `type-mismatch-run-may-fail` / `date-text-ordering` | error `date-number-ordering-run-may-fail` |
  | flow condition whose bare names are unproven: `title > 5 && timestamp(picked_up_at) > amount` | warning `type-mismatch-run-may-fail` | error `date-number-ordering-run-may-fail` |
  | flow condition whose bare names are unproven: `title > 5 && timestamp(record.picked_up_at) > record.amount` | warning `type-mismatch-run-may-fail` | error `date-number-ordering-run-fails` |
  
  Beside a `date-text-ordering` conjunct, the sites that declare a fault outcome already refused the source under `date-text-ordering`. They now refuse it under `date-number-ordering-fail-closed`, `-fail-open` or `-run-fails`, as the field spelling. Beside a `type-mismatch` conjunct, those sites keep their `type-mismatch-fail-closed`, `-fail-open` or `-run-fails` error. The reversed spelling (`record.amount < timestamp(record.picked_up_at)`) is refused the same way.
  
  **Unchanged:**
  - A `type-mismatch` warning beside a sound `timestamp()` ordering (`record.title > 5 && timestamp(record.picked_up_at) > now()`) stays a warning.
  - A date ordered against a number ahead of the call (`record.due_date > 5 && timestamp(record.picked_up_at) > record.amount`) answers that first ordering, as before.
  
  Fix: compare the instant with an instant, `timestamp(record.picked_up_at) > timestamp(record.start_at)`, or use `daysBetween(record.picked_up_at, today()) > record.amount` for a span in whole days. Then fix the other conjunct its finding names.
- 17268d4: fix(formula)!: `daysFromNow(record.amount)` / `daysAgo(record.amount)` over a field is refused at build
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered day-offset-field-refused -->
  
  **BREAKING** accept-set narrowing. No switch restores the old behaviour.
  
  `daysFromNow` and `daysAgo` take a whole number of days (they are declared `(int)`). Handed a field of the object, the call validated clean at every site and faulted on every row: the run hands no field over as an int. A number-valued field (`number`, `currency`, `percent`, `rating`, `slider`, `progress`, `summary`) arrives as a double, a whole value included, and any other field as its text, a boolean, a list, or (a `formula` field) whatever it computes, a number as a double; no overload takes any of them. A formula field read null, a fail-closed rule refused every write, an advisory rule was skipped, and a flow condition failed the run. The literal spelling `daysFromNow(1.5)` was already refused as invalid CEL.
  
  **Now:** the field spelling is refused. A number-valued field takes the error `day-offset-number-field`, which names both rewrites; any other field type takes `day-offset-field`, a `formula` field included (its declared type does not say what it returns, so no rewrite is offered). Judged at the record-scoped sites (formula field, validation rule, field and option conditions, action conditions, hook condition) on `record.FIELD` / `previous.FIELD`, and in the conditions of a flow that runs on a row of the object (a record trigger or a time-relative sweep of it), bare `FIELD` included.
  
  **Unchanged:** an int literal (`daysFromNow(30)`), an expression over the field (`daysFromNow(record.amount + 1)`), a flow with no record trigger, and a sharing rule condition (compiled to a query filter, never evaluated as CEL).
  
  Fix, for a number-valued field, one of:
  
  | From | To |
  |:---|:---|
  | `daysFromNow(record.amount)` | `daysFromNow(int(record.amount))` or `addDays(today(), record.amount)` |
  | `daysAgo(record.amount)` | `daysAgo(int(record.amount))` or `addDays(today(), -record.amount)` |
  
  Both drop any fraction of a day (`int()` and `addDays` truncate toward zero). For any other field, hand the function a whole number of days instead: an int literal, or a number read through `int()`.
- cfa291a: feat(lint)!: a flow variable name no text can read is refused where it is written, and Studio's name boxes take only readable characters
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: updated here — content/docs/automation/flows.mdx; the pages under skills/ name every flow variable with letters, digits and `_`
  
  <!-- adr-0087: registered flow-variable-name-unreadable-refused -->
  
  **BREAKING** accept-set narrowing at the metadata write doors and on the CLI.
  
  A flow variable named `金额` or `a b` saved and published, and no `{{ }}` hole could read it. `@objectstack/spec` 19.0.0 and earlier accepted any name that did not start with `$`. Such a name is now refused with `flow-variable-name-unreadable` by `os validate`, `os build` and `os lint`, and by the save and the publish, wherever a flow names a variable: a declared variable, an `assignment` target, `outputVariable`, `errorVariable`, `iteratorVariable`, `indexVariable`, a `screen` node's `idVariable` and a `screen` field's `name`. The refusal names the variable and gives an example. A name a hole does read is accepted as before, `1a`, `a.b` and `a$b` included.
  
  **What to change:** FROM `variables: [{ name: '金额' }]` TO `variables: [{ name: 'total_amount' }]`, together with everything that reads or sets the old name: `{{ }}` holes, conditions and CEL values (`vars["金额"]`), script functions, the inputs callers pass and the outputs they read.
  
  A flow already published with such a name still loads, runs and resumes. Saving or publishing an edit of it reports the names the live flow already has as warnings and refuses only a new one. Once a rename is published the old name counts as new: a rollback to a version that holds it is refused, and so is writing it back. Change everything that reads the name in the same release, and try the rename as a draft first.
  
  In Studio, the boxes that name a flow variable take letters, digits and `_`, and a step's boxes the dots of a name like `cfg.mode`. A space becomes `_`, other characters and leading digits do not enter, and text from an input method is filtered when its composition ends. A line under the box says what a name may hold. An unreadable name already stored is shown as it is, with the reason.
  
  `@objectstack/formula` exports `isTemplateReadableName`, `toTemplateReadableName` and `exampleTemplateReadableName`, the one reading the rule and Studio share. `@objectstack/lint` exports `validateFlowVariableNames`, `flowVariableNameSites`, `unreadableFlowVariableNameSites` and `FLOW_VARIABLE_NAME_UNREADABLE`.
- 166fd66: feat(objectql,spec): a quantity can also be stored in its base unit when it is written
  
  Clause-②: yes
  Metadata-protocol: added — `unitConfig.baseQuantity` on a `number` field with `unitMode: 'record'` is a new key an app author can write.
  Skills-docs: follow-up #44628
  
  A business buys by the box and issues by the piece. A quantity whose unit is chosen per record can now declare `baseQuantity`, and the engine stores it a second time in the base unit, with the factor it used:
  
  ```ts
  quantity: { type: 'number', scale: 5, unitConfig: {
    unitMode: 'record', unitField: 'unit_code',
    baseQuantity: { field: 'base_quantity', factorField: 'units_per_pack', factorUsedField: 'base_factor' },
  } }
  ```
  
  - The factor is the app's own when `factorField` holds one (a box holds 200 pieces), 1 when the unit is the base unit, and otherwise the ratio of the two units when both are of one dimension.
  - With none of them the write is refused with `ERR_UNIT_FACTOR_MISSING` / 400, a new code. A missing factor is never replaced by 1 or by an empty base quantity.
  - The arithmetic is exact and rounds once, to the `scale` of the base field.
  - Changing the unit of a record that holds an app factor needs the factor in the same write, so "1 box" changed to "1 piece" does not become 200 pieces.
  - The base field and the factor field are `readonly: true` and written by the engine only. An object extension that declares the key adds both fields itself.
  
  Records stored before the key was added keep a blank base quantity until a write touches them. An app that does not declare the key sees no change.
  
  `increment` on an update refuses a field the engine calculates: a home amount, a base quantity, and the rate or factor beside them. Until now a system write could add to a home amount, and the stored number no longer matched its amount.
  
  `@objectstack/formula` exports the arithmetic: `baseQuantityByFactor`, `baseQuantityByRatio`, `unitRatioFactor` and `UNIT_FACTOR_PLACES`.
- 6c463cc: feat(service-automation): `today()` in a screen field's `visibleWhen` is the organization's day, in the browser and at the submit
  
  Clause-②: yes (widening)
  Metadata-protocol: semantic
  
  <!-- adr-0087: not-required (already-registered flow-cel-days-in-the-organization-zone) this change extends that unreleased entry to a screen field's visibleWhen -->
  
  **Behaviour change for an organization whose effective time zone is not UTC.** The effective zone is the organization's own `localization.timezone`, else the deployment's default. In a flow screen field's `visibleWhen`, `today()`, `daysFromNow(n)` and `daysAgo(n)` still named the UTC day. They now name the day in that zone, as the rest of the flow does. In Asia/Shanghai, a field shown "from today" no longer appears eight hours late.
  
  The paused screen carries the zone as `screen.timezone`, the console shows and hides the fields in it, and the submit is judged in it. So the two read one calendar, a change of the setting while the run is parked included.
  
  Unchanged: an effective zone of `UTC`, a zone that cannot be read (UTC, and the log says so), and a run already parked when the server is upgraded: its screen carries no zone, so both sides keep the UTC day for it.
  
  **A client that draws flow screens itself** (not the console of the same release) should evaluate `visibleWhen` in `screen.timezone`: pass it as the last argument of `evalFieldPredicate`. One that does not keeps showing the fields of the UTC day. In the hours where the organization's day is another one, its submit can be refused with `INVALID_SCREEN_INPUT` naming a required field it did not show; nothing is applied and the run stays parked. The same holds for a console tab left open across the upgrade, until it is reloaded. A new client on an older server gets no zone and reads the UTC day, as that server does.
  
  ## Migration
  
  An expression that means the organization's own day needs no change. To keep the UTC day, compare `date(isoDate(now()))` in place of `today()`.
  
  New and optional: `ScreenSpec.timezone`, and a seventh argument, `timezone`, on `evalFieldPredicate`; without it the function names the UTC day, as before.
- f413c43: A declared refusal can name a unit of measure: `{{ units | unit }}`
  
  Clause-②: yes
  Metadata-protocol: added
  Skills-docs: follow-up owed — content/docs/automation/hooks.mdx, content/docs/automation/hook-bodies.mdx, content/docs/ui/actions.mdx, skills/objectstack-ui/rules/actions.md
  
  A hook or an action that refuses a unit could only print its code, so the user read "Choose one of
  these: H87, KGM" while every screen shows "piece" and "kilogram". The sentence of a `refusals` entry,
  and its translations, may now write the `unit` formatter over a param that holds one code or a list
  of codes:
  
  ```ts
  refusals: {
    UNIT_NOT_ON_ITEM: {
      message: '{{ unit | unit }} is not a unit of this item. Choose one of these: {{ units | unit }}.',
      params: ['unit', 'units'],
    },
  },
  ```
  
  - A standard unit takes the platform's name in the caller's language. The organization's own unit
    takes its label from `sys_unit`. A list is joined with commas.
  - The label is read with the caller's own access. A caller who may not read the unit reads its code.
    So does a write or an action that no user made, and a unit that is retired or not registered.
  - A refusal waits for the labels one second at most, and never past the `timeoutMs` of its hook. Then
    it prints the codes. Its code and its status stay the same.
  - `unit` takes no argument, and it is only for `refusals`. `os validate`, `compile` and the publish
    gate refuse it in `texts`, in email templates and in every other template.
  
  A sentence that does not use the formatter reads as before, and no unit is read for it.
- 01d6eef: fix(formula)!: a date, a moment or a length of time beside an operand CEL has no operation for is refused at build and at publish
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered datetime-arithmetic-without-overload-refused -->
  
  **BREAKING** accept-set narrowing. No switch restores the old behaviour.
  
  These validated clean at every site and then faulted on every row that reached them, whether the row held the date as text, as an instant or as null:
  
  - a length of time ordered against a moment: `now() - record.start_at < now()`
  - a sum of two date fields ordered against a number, a moment or a length of time: `record.start_at + record.end_at > 5`. The evaluator holds a date field as its text, so `+` joins the two texts
  - a date field ordered against a length of time: `record.start_at > duration('1h')`
  - a label that reads a date field, joined to a number: `'Due ' + record.due + ' ' + record.amount`
  - arithmetic over any of these (`(record.start_at + record.end_at) - now()`)
  
  They are now an error at every site the type check reads: a formula field, a validation rule, a field's or option's condition, an action's `visible` / `disabled` / `pressed`, a hook condition, a sharing rule condition and a flow condition (a warning on a flow node condition that nothing reads). The refusal's message names the operand types (`google.protobuf.Duration < google.protobuf.Timestamp`), and its code says what the fault does at that site: `date-operand-mismatch`, `-fail-closed`, `-fail-open`, `-run-fails` or `-run-may-fail`. These five codes join `EXPRESSION_REFUSAL_CODES`.
  
  The shape is refused behind a guard and in a branch too (`record.done && now() - record.start_at < now()`): no row that reaches the operator gets an answer. A condition where `&&`, `||` or `? :` decided without that operator answered on those rows until now, and is refused.
  
  An operand that holds a `? :` is judged branch by branch: the operator is refused where it faults with either branch. Where it has an answer with one of them, as in `(record.done ? record.start_at + record.end_at : record.start_at) + duration('1h')`, it stays accepted, and a row that takes the other branch still faults.
  
  **Unchanged:** a length of time against a length of time, a date against a date, equality and `in` between any two types, and an operand whose type is not known (`dyn(...)`, a lookup, a flow variable). A shape another date check already refused keeps its code and message. A flow already stored still registers at boot, with the finding logged.
  
  Fix: compare a length of time with a length of time, count whole days, or compare a date with a date.
  
  | Refused | Write |
  |:---|:---|
  | `now() - record.start_at < now()` | `now() - record.start_at > duration('24h')`, or `record.start_at < addDays(now(), -1)` |
  | `record.start_at + record.end_at > 5` | `daysBetween(record.start_at, record.end_at) > 5` |
  | `'Due ' + record.due + ' ' + record.amount` | `'Due ' + record.due + ' ' + string(record.amount)` |
- 4b7853b: fix(formula)!: a formula under a condition is computed with the brackets, digits and characters its author wrote
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: not-required (already-registered record-site-date-number-ordering-refused formula-date-subtraction-refused flow-condition-date-number-ordering-refused flow-condition-record-date-arithmetic-refused validation-type-mismatch-refused flow-record-read-and-decision-type-mismatch-refused) those entries register these refusals and their rewrites: a date ordered against a number, arithmetic on a date, a text or yes/no field against a number; this change adds no rule and no code, it makes the same check read such an expression with its brackets when the expression is rewritten, where it read another formula before -->
  
  **BREAKING** accept-set narrowing of `os validate`, `os build` and the save and publish doors, for an expression the engine rewrites. No switch restores the old behaviour.
  
  The engine rewrites some formulas before it checks and runs them: `condition ? value : null`, `has()` over an indexed value and, when it runs them, a date field compared with `today()` or another date, and an operand stored as text. The rewritten text lost brackets, so the formula answered another value with no error. With total 100, paid 50 and refund 20, `record.total > 0 ? record.total - (record.paid - record.refund) : null` answered 30; it answers 70 now, as the formula always did without the condition.
  
  **Answers that change**, in a rewritten formula only:
  
  - **Brackets** to the right of a minus (`a - (b - c)`, `a - (b + c)`) or of a `%`, around a comparison to the right of a comparison (`a == (b == c)`), and around a condition after a leading minus sign (`-(a ? b : c)`).
  - **Decimals of more than 9 digits**: `0.12345678901234` was rounded to 9 digits, and `0.0000000001` became `0`.
  - **Very large and very small numbers** such as `1e30`: the formula failed and gave no value.
  - **An emoji** in a text: the formula failed and gave no value.
  
  A condition that is rewritten changes in the same way, so it can decide otherwise than before: a validation rule, a flow condition, a visibility rule, and two conditions that govern access, the `readonlyWhen` of a field and the `publicSharing.eligibility` that says which records may be shared by a public link. `printCelAst` prints a tree with these brackets, digits and characters, and answers `null` for a stored bytes value outside 0 to 255.
  
  **Some formulas are refused that passed before.** The check that knows the field types read the text without its brackets too. It reads the formula as written now, and refuses under a condition what it refuses without one. The author sees the same finding in both places:
  
  | Finding | Refused now | Write instead |
  |:---|:---|:---|
  | `date-number-ordering`: a date ordered against a number | `record.p > 1 ? record.t < (record.t < record.d) : null` | the days between two dates: `record.p > 1 ? record.t < daysBetween(record.d, today()) : null` |
  | `date-arithmetic`: a number added to or taken from a date | `record.p > 1 ? record.d + (record.d - record.t) : null` | a shifted date: `record.p > 1 ? addDays(record.d, -record.t) : null` |
  | `date-text-arithmetic`: a date in a sum or difference with a yes/no, a text or another date | `record.p > 1 ? record.flag + (record.flag - record.d) : null` | the yes/no as a condition: `record.p > 1 && record.flag ? daysBetween(record.d, today()) : null` |
  | `type-mismatch`, in a validation rule, a hook condition or a flow condition: a text or yes/no field against a number | `record.p > 1 ? record.s > (record.s > record.t) : null` | the text as a number: `record.p > 1 ? double(record.s) > record.t : null` |
  
  (`p` and `t` are number fields, `flag` a yes/no field, `d` a date field, `s` a text field.) In a rule or a flow condition the codes carry their usual endings, such as `-fail-closed`.
  
  How often, measured with generated formulas: this typed check refuses 272 of 18,029 formula fields it accepted before, each one also refused without its condition, before this change too. The check without field types (`celEngine.compile`) refuses none. None of the 272 had an answer on a record in its stored form. In a wider set, 26 runs had an answer before, on records that hold a Date object, or a number stored as text. In a validation rule 76 of 12,113 are refused, and 3 of those had an answer on a stored record: a date or date-time compared with its own comparison with a yes/no, such as `record.p > 1 ? record.at > (record.at > record.flag) : null`. Write the yes/no as a condition and compare the date with a date instead: `record.p > 1 && record.flag && record.at > now()`.
  
  **A fault instead of an answer.** A formula that has no answer for a record as it is written, and got one only because brackets were lost, now fails on that record and gives no value, as it does without its condition. A record saved while its stored formula fails stores no value there. Five conditions refuse when they fail, until they are rewritten: a validation rule of severity `error` and the `requiredWhen` of a field each refuse every save of that record, a `readonlyWhen` refuses each save that writes its field, the `visibleWhen` of an option refuses each save that writes that option, and a `publicSharing.eligibility` refuses a new link for that record and no longer opens an existing one. One such save still passes: a system write with no user, for an option whose condition reads the user.
  
  **Kept for now, with a warning.** Two kinds of formula keep the text they ran as, and so the answer they gave: one the check without field types refuses as written (`record.ok ? -(record.a > record.b) : null`), and one with brackets nested about 30 deep. Such a formula writes one warning to the log, with the formula and the text it runs as.
  
  **What to do after the upgrade**
  
  - Run `os validate`, and rewrite each formula it names as in the table above.
  - A `formula` field is computed on each read: it is right at once.
  - A stored computed field (a field of another type with an `expression`) keeps its old value until its record is saved. Run `os migrate stored-expressions --changed` to list the values that differ; it writes nothing. Run `os migrate stored-expressions --changed --apply` to correct them; it asks first, so add `--yes` where there is no terminal. Without `--changed` the command only names how many differ. An expression that reads the clock (`now()`, `today()`) always differs, and is computed at the time of the run; leave it out by naming the others, in one run for each field: `--field` names one field of one `--object`.
  - A roll-up over such a field is corrected by the same run, which writes each record.
  - The run lists, and does not write, a record on which one of its stored formulas fails. Correct that formula, then run it again.
  - A default value was stored when its record was created, and no command computes it again. Correct those records by hand.
- 83377f3: fix(formula): a whole number beside a number field can be computed with and compared again, as in `(100 - record.discount) * 2`
  
  Clause-②: yes (widening)
  Metadata-protocol: semantic
  
  A formula in which a whole number stands before a number field, and the result then meets another whole number, passed `os validate` and failed on every record. A `formula` field read empty, and a save wrote empty into a stored computed field. The engine took `100 - record.discount` for a whole number although its value is a decimal. It reads the value now.
  
  With discount 7:
  
  | Formula | Before | Now |
  |:---|:---|:---|
  | `(100 - record.discount) * 2` | no value | 186 |
  | `2 * record.discount * 3` | no value | 42 |
  | `1 + record.discount + 2` | no value | 10 |
  | `(100 - record.discount) / 100 * record.price` | no value | the discounted price |
  | `100 - record.discount == 93` | false | true |
  | `100 - record.discount != 93` | true | false |
  
  **A comparison that was wrongly false can be true now.** `==` and `!=` answer rightly wherever one side is a whole number combined with a number field. So a validation rule may start to refuse a save, a flow may start, and a field may be shown, hidden or required where it was not. Two such conditions govern access: the `readonlyWhen` of a field, which may lock or unlock it, and the `publicSharing.eligibility` that says which records may be shared by a public link. Read each of these conditions that compares such a result with `==` or `!=`.
  
  **Other answers that change**: `int(1 + record.rate)` drops the decimals (it answered 3.5 for a rate of 2.5, now 3), `type(1 + record.rate)` says `double`, and the text of a division by zero is `+Inf` where it was `Infinity`.
  
  **More formulas pass.** `os validate` and the save and publish doors accept `1 + record.rate == 3.5` and `record.a > 1 ? 1 + record.rate : 0.5`, which they refused. A formula that begins with a decimal step and then needs a whole number is refused at publish, as before: `daysFromNow(1.5 - 1)`, `(1.5 + 1) * 2 == 5`.
  
  **No formula loses its answer.** A few shapes answer only because the result counts as a whole number: `daysFromNow(1 + record.x)`, `[1 + record.x, 2]`, `'text'.substring(1 + record.x)`. The engine reads such a formula a second time, the old way, on the records where the first reading fails. That takes about 11 microseconds for each record, where it took less than 1. Two whole numbers are divided as before (`7 / 2` is 3), and `daysFromNow(record.x)` still needs `int(…)`. When both readings fail, the error is that of the first one, so its words can differ from before.
  
  One limit: where a comparison is true now and the part behind it fails on a record, that record keeps the answer it had. `100 - record.discount == 93 ? record.bonus + 1 : 0` answers 0 while `bonus` is empty.
  
  **What to do after the upgrade**
  
  - A `formula` field is computed on each read: it is right at once.
  - A stored computed field (a field of another type with an `expression`) keeps its empty or wrong value until its record is saved. Run `os migrate stored-expressions --changed` to list the values that differ; it writes nothing. Run `os migrate stored-expressions --changed --apply` to correct them; it asks first, so add `--yes` where there is no terminal. The roll-ups over them are corrected by the same run.
  - A default value was stored when its record was created. One that was stored empty stays empty, and no command computes it again: set those records by hand.
- 8b165ab: fix(formula): a date or a number stored as text is compared rightly under `!`, inside a call, under a condition and behind a relation
  
  Clause-②: yes (widening)
  Metadata-protocol: semantic
  
  A record holds a date as text, and often a number too. The engine turned that text into a date or a number for `record.due == today()` and `record.score + 1`, but not where the same comparison stood under `!`, under a minus sign, inside a call such as `string(…)` or `max(…)`, in a map, in the body of `exists` or `all`, or in a branch beside `null`. There a date was never equal to today, without any error, and a number stored as text had no answer. A date behind a relation or in a list row, such as `record.account.due` or `record.tasks[0].due`, was never equal to today at any place. At all of these places they are now read as in `record.due == today()`.
  
  With `due` today, on the record, its account and its first task, `start` in the future and `score` stored as `'5.0'`:
  
  | Formula | Before | Now |
  |:---|:---|:---|
  | `!(record.due == today())` | **true** | false |
  | `string(record.due == today())` | **`"false"`** | `"true"` |
  | `record.account.due == today()` | **false** | true |
  | `record.tasks[0].due != today()` | **true** | false |
  | `!(record.due == previous.due)`, the date unchanged | **true** | false |
  | `record.count > 1 ? record.start > now() : null` | no value | true |
  | `record.count > 1 ? record.score + 1 : null` | no value | 6 |
  | `!(record.score > 4)` | no value | false |
  
  **A condition inside a condition is accepted.** `os validate` and the save and publish doors refused `record.a > 1 ? (record.a > 2 ? 5 : null) : null` with "Ternary branches must have the same type", and `!has(record.rows[0].name)` with "has() invalid argument". Both pass now, and they answer.
  
  **A condition can decide otherwise than before.** Read each condition that compares a date with `==` or `!=` at one of these places, most often under `!`, and each one that compares a date of a related record or of a list row that way. A validation rule may start or stop refusing a save, a flow may start or stay away, a field may be shown, hidden, required (`requiredWhen`) or locked (`readonlyWhen`), and an option may appear or vanish (`visibleWhen`). `publicSharing.eligibility` says which records may be shared by a public link, so read that one first. A condition that failed on such a record, and so took the outcome its place gives to an error, answers now.
  
  **No formula loses its answer.** An empty date or number behaves as before, and so does a guard such as `record.due != null && …`. Where the comparison is right now and the part behind it fails on a record, that record keeps the answer it had: `!(record.due == today()) ? 2 : record.bonus + 1` answers 2 while `due` is today and `bonus` is empty. A formula that fails on a record can be asked up to three times, because the notes on a date in a list row and on a date in a list of dates add a reading each: it takes up to about 250 microseconds, where it took about 20.
  
  **A right answer can turn wrong where the same formula holds a second comparison that is still read wrongly.** Before, both were wrong and could cancel each other; now one is right and the other is not. This comparison is still read wrongly:
  
  | Still read wrongly | Write |
  |:---|:---|
  | a number stored as text beside `==`, `!=` or `in`: `record.score == 5` is false while `score` is `'5.0'` | `record.score != null && double(record.score) == 5.0` |
  
  So `!(record.due == today()) || record.score == 5.0` answered true on the day itself, and answers false until the second half is written with `double(…)`. A formula that had no answer can get a wrong one for the same reason. A date in a row of a list, a date that the formula computes, and a date beside `in` or inside two compared lists are read rightly too: see the notes on a date in a list row and on a date in a list of dates in this release.
  
  **What to do after the upgrade**
  
  - A `formula` field is computed on each read: it is right at once.
  - A stored computed field (a field of another type with an `expression`) keeps its empty or wrong value until its record is saved. Run `os migrate stored-expressions --changed` to list the values that differ; it writes nothing. Run `os migrate stored-expressions --changed --apply` to correct them; it asks first, so add `--yes` where there is no terminal. The roll-ups over them are corrected by the same run.
  - A default value was stored when its record was created. One that was stored empty or wrong stays so, and no command computes it again: set those records by hand.
- 2cdd524: fix(formula)!: a conditional formula that has no answer as written is refused at build, at publish and at run time, and a deeply nested one answers its own value
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered conditional-formula-without-answer-refused -->
  
  **BREAKING** accept-set narrowing. No switch restores the old behaviour.
  
  The engine rewrites some formulas before it reads them: `condition ? value : null`, `has()` over an indexed value and, when it runs them, a date field compared with `today()` or another date. Two kinds of rewritten formula lost some of their brackets on the way. Each answered the value of another formula, with one warning in the log. The brackets stay now, and the warning is gone.
  
  **Refused now: a formula with no answer as written**
  
  | Formula | What the author sees | Write instead |
  |:---|:---|:---|
  | `record.ok ? -(record.a > record.b) : null` | `invalid-cel` with the words the formula gets without its condition: `no such overload: -bool` | what was meant: `record.ok ? !(record.a > record.b) : null`, or a number for each answer, `record.ok ? (record.a > record.b ? -1 : 0) : null` |
  | `record.ok ? now() - (duration("1h") - now()) : null` | the same finding, about the length of time and the moment | `record.ok ? now() - duration("1h") : null` |
  
  After the upgrade, a stored formula of this kind does this:
  
  - A `formula` field reads `null` in a list, on the record page and in the answer to a save. The log names the object, the field and the reason. The other fields of the record are not touched.
  - A stored computed field (a field of another type with an `expression`) keeps its old value until its record is saved. That save stores `null`.
  - A validation rule refuses every insert and update of its object, with the reason, until it is corrected.
  - **A flow with such a condition is not registered at start, so it does not run.** The log names the flow and the condition.
  
  What to do before the upgrade: run `os validate` with this release, and rewrite each formula it names as in the table above. Saving or publishing the item refuses it with the same finding.
  
  **Put right: a formula nested to the last level of the depth limit**
  
  The limit of 32 levels is for the text an author writes. The engine's own wrappers no longer count against it, so these formulas answer as written:
  
  - About 29 levels of `record.t - (record.t - (…))` under a condition with `null` on one side. It answered another formula's value (-2751 for a formula that is 51), or was refused although its author passed no limit.
  - A comparison of a date field with `today()` or another date, and a number stored as text, at that depth. They passed the publish check and failed on every record.
  
  A formula that its author nests past 32 levels is refused as before, with the same message. The other limits are unchanged.
  
  A stored computed field that was filled with such a wrong value keeps it until its record is saved: `os migrate stored-expressions --changed` lists the values that differ, and `--apply` corrects them.
- c4c7880: fix(formula): the remainder of two number fields answers, as in `record.quantity % record.pack_size`
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  A formula that takes the remainder of two number fields, or of a number field and a decimal such as `3.0`, passed `os validate` and failed on every record. A `formula` field read empty, and a save wrote empty into a stored computed field. With quantity 7 and pack size 3:
  
  | Formula | Before | Now |
  |:---|:---|:---|
  | `record.quantity % record.pack_size` | no value | 1 |
  | `record.quantity % 3.0` | no value | 1 |
  | `record.quantity % record.pack_size == 1` | no value | true |
  | `record.quantity % 3` | 1 | 1 |
  
  The sign follows the left side: -7 and 3 give -1.
  
  **A remainder by zero is not a number, as in `record.quantity % 0` before.** A `formula` field shows no number. A stored computed field **refuses the save** with "must be a number", as `record.quantity / record.pack_size` does; before, the save passed and stored empty. Where the right side can be 0, write `record.pack_size == 0 ? null : record.quantity % record.pack_size`.
  
  `os validate` and the save and publish doors also accept a remainder of two decimals written out, such as `7.5 % 2.0` or `double(record.quantity) % double(record.pack_size)`, which they refused.
  
  **A condition can answer rightly on a record where it fell back to its old answer.** `100 - record.discount == 93 ? record.quantity % record.pack_size : 0` answered 0 for a discount of 7, and answers the remainder now. So does a comparison of such a remainder where a number arrives as text: with discount `'4.00'` and pack size 3, `(10 - record.discount) % record.pack_size == 0` answered false, and answers true now.
  
  **A condition with such a remainder decides now.** `record.quantity % record.pack_size != 0` failed on every record. So a validation rule, a flow, the `visibleWhen`, `requiredWhen` or `readonlyWhen` of a field, or `publicSharing.eligibility` can decide otherwise than before. Read each of these conditions that uses a remainder.
  
  **What to do after the upgrade**
  
  - A `formula` field is computed on each read: it is right at once.
  - A stored computed field that was saved empty stays empty until its record is saved. Run `os migrate stored-expressions --changed` to list the values that differ; it writes nothing. Run `os migrate stored-expressions --changed --apply` to fill them; add `--yes` outside a terminal.
  - A default value that was stored empty stays empty, and no command computes it again: set those records by hand.
- c3dda36: fix(formula): a date in a list row, and a date the formula computes, is equal to today on the day itself
  
  Clause-②: no
  Metadata-protocol: semantic
  
  A record holds a date as text. `==` and `!=` read that text as a date where the formula names a field of the record, but not where the value is known only while the formula runs: under the name that `exists`, `all`, `filter` or `cel.bind` gives a value, and behind `coalesce(…)`, a condition or an index that is itself a field. There a date was never equal to today or to any other date, without an error. The comparison now looks at the two values: the text of a date or a date-time beside a date is read as a date, and everything else answers as before.
  
  With `due` today, on the record and on one of its tasks, and `position` naming that task:
  
  | Formula | FROM | TO |
  |:---|:---|:---|
  | `record.tasks.exists(t, t.due == today())` | **false** | true |
  | `record.tasks.all(t, t.due != today())` | **true** | false |
  | `record.tasks.filter(t, t.due == today()).size()` | **0** | 1 |
  | `coalesce(record.due, record.start) == today()` | **false** | true |
  | `record.tasks[record.position].due == today()` | **false** | true |
  | `record.stamp == "2026-06-20"`, `stamp` handed to the formula as a `Date` of that day | **false** | true |
  
  No formula is refused that was accepted, or the other way round. `date(t.due) == today()` answers as before, so a formula that has it needs no change. Text beside text stays a comparison of text. `null`, blank text, text that is no date and a number are still unequal to every date. A date-time is equal to a date only at midnight UTC of that day, as in `record.due == today()`.
  
  **A condition can decide otherwise than before.** Read each condition that compares with `==` or `!=` a date of a list row, a computed date, or a field that holds a `Date` with a date you wrote as text. A validation rule may start or stop refusing a save, a flow may start, stay away or take another branch, a hook with a `condition` may run or not, an assignment rule may pass a record to another entry by its `criteria`, an approval may go to another person where an expression names the approver, a field may be shown, hidden, required (`requiredWhen`) or locked (`readonlyWhen`), and an option may appear or vanish (`visibleWhen`). `publicSharing.eligibility` says which records may be shared by a public link, so more or fewer records may be open that way: read that one first. Sharing rules and row rules do not change, for they run as database filters: a date of a list row and a computed date are not accepted there, and `record.stamp == "2026-06-20"` is, with the answer it always had as a filter.
  
  **No formula loses its answer.** Where the comparison is right now and the part behind it fails on a record, that record keeps the answer it had: `record.tasks.exists(t, t.due == today()) ? record.bonus + 1 : 2` answers 2 while a task is due today and `bonus` is empty.
  
  **A right answer can turn wrong where the same formula holds a second comparison that is still read wrongly**, because the two no longer cancel each other. One is a number stored as text beside `==`, `!=` or `in`: write `double(record.score) == 5.0`. A date stored as text beside `in`, such as `today() in record.dates`, is read rightly too: see the note on a date in a list of dates in this release.
  
  **What to do after the upgrade**
  
  - A `formula` field is computed on each read: it is right at once.
  - A stored computed field (a field of another type with an `expression`) keeps its wrong value until its record is saved. Run `os migrate stored-expressions --changed` to list the values that differ; it writes nothing. Add `--apply` to correct them.
  - A default value was stored when its record was created, and no command computes it again: set a wrong one by hand.
- b6549e7: fix(formula): a date stored as text is found in a list of dates
  
  Clause-②: no
  Metadata-protocol: semantic
  
  A record holds a date as text. `==` and `!=` read that text as a date beside a date, but `in`, and `==` and `!=` between two lists or two maps, did not: there a date was never equal to today or to any other date, without an error. Now they read their members the same way: the text of a date or a date-time beside a date is read as a date, and everything else answers as before.
  
  With `due` today, and `dates` a list that holds today as text:
  
  | Formula | FROM | TO |
  |:---|:---|:---|
  | `today() in record.dates` | **false** | true |
  | `record.due in [today(), addDays(today(), 1)]` | **false** | true |
  | `[record.due] == [today()]` | **false** | true |
  | `[record.due] != [today()]` | **true** | false |
  | `{"due": record.due} == {"due": today()}` | **false** | true |
  | `record.stamp in ["2026-06-20"]`, `stamp` handed to the formula as a `Date` of that day | **false** | true |
  
  No formula is refused that was accepted, or the other way round. `record.dates.exists(d, d == today())` answers as before, so a formula that has it needs no change. Text beside text stays a comparison of text. `null`, blank text, text that is no date and a number are still unequal to every date. A date-time is equal to a date only at midnight UTC of that day. `in` a map asks its keys, and a key is not read as a date.
  
  **A condition can decide otherwise than before.** Read each condition that looks for a date with `in`, or compares two lists or maps that hold dates. A validation rule may start or stop refusing a save, a flow may start, stay away or take another branch, a hook with a `condition` may run or not, an assignment rule may pass a record to another entry by its `criteria`, an approval may go to another person where an expression names the approver, a field may be shown, hidden, required (`requiredWhen`) or locked (`readonlyWhen`), and an option may appear or vanish (`visibleWhen`). `publicSharing.eligibility` says which records may be shared by a public link, so more or fewer records may be open that way: read that one first. Sharing rules and row rules do not change, for they run as database filters: `in` with a date the formula computes, and the equality of two lists or maps, are not accepted there, and `record.stamp in ["2026-06-20"]` is, with the answer it always had as a filter.
  
  **No formula loses its answer.** Where the comparison is right now and the part behind it fails on a record, that record keeps the answer it had: `today() in record.dates ? record.bonus + 1 : 2` answers 2 while today is in the list and `bonus` is empty.
  
  **A right answer can turn wrong where the same formula holds a second comparison that is still read wrongly**, because the two no longer cancel each other: a number stored as text beside `==`, `!=` or `in` (write `double(record.score) == 5.0`), or two texts that write one date in two ways (`2026-06-20` and `2026-06-20T00:00:00Z`; write `date(…)` around both).
  
  The package now takes `@marcbachmann/cel-js` `~8.0.0` instead of `^8.0.0`, because this reading rests on parts of it that a later 8.x may change.
  
  A lookup in a list of 1,000 dates takes about a tenth of a millisecond more. One in a list of names, keys or numbers takes as long as before.
  
  **What to do after the upgrade**
  
  - A `formula` field is computed on each read: it is right at once.
  - A stored computed field (a field of another type with an `expression`) keeps its wrong value until its record is saved. Run `os migrate stored-expressions --changed` to list the values that differ; it writes nothing. Add `--apply` to correct them.
  - A default value was stored when its record was created, and no command computes it again: set a wrong one by hand.

### Patch Changes

- 76ea6ac: perf(formula)!: `toEvalPermissions` and `inferFormulaReturn` move to their own entries, `@objectstack/formula/eval-permissions` and `@objectstack/formula/formula-return`, so the main entry no longer reaches `@objectstack/spec/data` or `@objectstack/spec/security`
  
  Clause-②: yes (narrowing) — adds two published subpath entries, `@objectstack/formula/eval-permissions` and `@objectstack/formula/formula-return`, and removes the two functions they serve from the main entry, with no re-export; no metadata key is added or narrowed
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (runtime-export-retired @objectstack/formula#toEvalPermissions @objectstack/formula#inferFormulaReturn) Two engine helpers move to subpath entries of the same package, unchanged: toEvalPermissions adapts the /auth/me/permissions objects map for evaluation and inferFormulaReturn computes the declaration authoring stamps on a formula field. Neither is an authored key, a stored shape or a metadata type, and no stored row names either, so there is nothing for objectstack migrate meta to rewrite; the compiler names the one-line import fix. -->
  
  The main entry imported `EffectiveObjectPermissionSchema` from `@objectstack/spec/security` (for `toEvalPermissions`) and `CurrencyConfigSchema` from `@objectstack/spec/data` (for `inferFormulaReturn`). A console that loads the formula engine on its first page load kept both schema graphs and zod with them, even where neither function ran: the import edge alone held them (objectstack#40029, ruling 7790886204). Each function now has its own entry, and the main entry's only spec reads are `@objectstack/spec/browser-safe` and the root `ExpressionSchema`. The three entries share one built engine chunk, so `ExpressionEngine`, `validateExpression` and the rest behave the same whichever entry loaded them. Both functions behave exactly as before. The types `EvalPermissions`, `EvalSystemPermissions`, `FormulaReturnDeclaration` and `FormulaSourceField` stay on the main entry.
  
  **BREAKING** for code that imported `toEvalPermissions` or `inferFormulaReturn` from `@objectstack/formula`. No metadata changes.
  
  - FROM `toEvalPermissions` TO the same function imported from `@objectstack/formula/eval-permissions`: `import { toEvalPermissions } from '@objectstack/formula/eval-permissions'`
  - FROM `inferFormulaReturn` TO the same function imported from `@objectstack/formula/formula-return`: `import { inferFormulaReturn } from '@objectstack/formula/formula-return'`
- f4df3a1: feat(spec): more first-load names on `@objectstack/spec/browser-safe`; the formula engine and the console read them there, and the api answer schemas load when an answer arrives
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **New on `@objectstack/spec/browser-safe`.** `PACKAGE_SLOTTED_METADATA_TYPES`, `isPackageSlottedMetaType`, `RECORD_LOCKS_MAX_RECORD_IDS`, `RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES`, `RECORD_TIMELINE_UPDATE_ACTIVITY_TYPE`, `FILTER_OPERATORS`, `RETIRED_FILTER_OPERATORS`, `asciiCaseInsensitiveContains`, `matchesLikePattern`, `crossFieldComparisonVerdict`, `nextUtcCalendarDay`, `wallClockToUtcMs`, `zonedWallClockToUtcMs`, the four work-calendar refusal codes and weekday fields, `OBJECT_PERMISSION_VERB_NAMES` and `resolveObjectPermissionVerb`, with their result types. Each is the same object its home subpath serves, and the entry's built graph still links no `zod`.
  - **One declaration, moved.** The LIKE and case-folding text matchers and the filter operator vocabulary left `filter.zod.ts`, the object permission verbs left `permission.zod.ts`, and three api constants left `record-lock.zod.ts`, `record-page.zod.ts` and `protocol.zod.ts`. Each moved unchanged into a zod-free module beside it, and the old module re-exports it, so every existing import keeps working and gets the same object. The six new modules ship beside the `*.zod.ts` files that import them.
  - **`@objectstack/formula`** reads its zod-free spec values from `@objectstack/spec/browser-safe`. `matchesFilter` names its `INVALID_FILTER` code as a typed constant instead of reading it off the error-code schema. Four parses still read a spec schema synchronously (`normalizeExpression`, the `Expression` checks, `toEvalPermissions`, and the currency read of `inferFormulaReturn`), so the engine still reaches zod.
  - **The console.** Where an api answer is already awaited (the impersonation banner, stopping an AI turn, the metadata client's list, layered and references reads, the public form's thank-you fields and native push registration), the answer schema is loaded with `import()` at the parse, and the same schema still judges the answer. A small module per package holds those schemas, and only `import()` reaches it. The console build gives the `data-objectstack` one a chunk of its own, because the `data-adapter` group would otherwise place it in that eager chunk. Constants these modules read (feed vocabularies, sortability reasons, record lock and timeline constants, dashboard date-range presets, field key guidance) come from `@objectstack/spec/browser-safe`.
  - A metadata list loads its schemas only when the answer carries flow registrations or change times to judge. If they cannot load, the list still answers with its items and leaves those two maps out, the same as an entry it cannot judge.
  - No schema, parse, accepted value, default or refusal text changes. At every other site, a load that fails is handled the same way as a failed request.
- 1645420: fix(formula): a flow condition that orders a date against a number by its bare name, or against a bare number field, and then adds to the record-root date's text names the ordering, as its all-root and all-bare spellings do
  
  Clause-②: no
  Metadata-protocol: none
  
  A flow condition such as `due_date > 5 && record.due_date + 1 > 0`, or `record.due_date > amount && record.due_date + 1 > 0` with `amount` a number field read by its bare name, was refused under `date-text-arithmetic-run-fails` / `-run-may-fail`. The run faults on the ordering first, and the same condition written in one spelling (`record.due_date > 5 && record.due_date + 1 > 0`, `due_date > 5 && due_date + 1 > 0`) is refused under `date-number-ordering-run-fails` / `-run-may-fail`. The two mixed spellings above now name the ordering. The reverse mix, a record-root ordering followed by arithmetic on the bare name (`record.due_date > 5 && due_date + 1 > 0`), names the ordering too. The condition is refused either way, as before; only the code and its sentence change, and nothing that validated before is refused now.
- e616fe4: fix(formula): a `timestamp()` call ordered against a number field read through record roots takes the record-root outcome, and the reverse mixed spelling names the ordering
  
  Clause-②: no
  Metadata-protocol: none
  
  Three spellings of a flow condition that faults on every row now get the verdict their sibling spellings already get. All three were refused before and are refused now; only the code and its sentence change:
  
  - In a flow whose bare names are unproven, `timestamp(record.picked_up_at) > record.amount` took `date-number-ordering-run-may-fail`; it now takes `-run-fails`, as `record.picked_up_at > record.amount` does. A bare number name in the ordering (`timestamp(record.picked_up_at) > amount`) keeps `-run-may-fail`.
  - A flow condition that orders a date against a number with a record read on either side and then adds to the bare date (`record.due_date > 5 && due_date + 1 > 0`, `due_date > record.amount && due_date + 1 > 0`) was refused under `date-arithmetic-*`; it now names the ordering the run meets first, `date-number-ordering-*`, as its all-root and all-bare spellings do. The arm: `-run-fails` where the flow declares that outcome (also where its bare names are unproven, as `record.due_date > 5` alone takes there, while the all-bare spelling takes `-run-may-fail`), `-run-may-fail` where it declares none.
  
  Rewrite such a condition as the refusal says: compare a date with a date (`daysFromNow(n)`, `addDays(d, n)`) or count whole days with `daysBetween(a, b)`.
- a186d68: docs(workflow): comments in spec, formula and plugin-approvals name the module that now owns each engine member they cite
  
  Clause-②: no
  Metadata-protocol: none
  
  Comments still named `AutomationEngine` members that the engine state split moved off the class. Each now names the module that holds the member: `RunModule` (`traverseNext`), `ExtensionsModule` (`resolveTriggerBinding`), `FlowEvaluation` (`celScope`, `seedDeclaredVariables`, `seedRunVariables`), `FlowCatalogModule` (`validateFlowExpressions`) and `SuspensionModule` (`bubbleToParent`, `refuseUndeclaredSuspension`). Documentation only; no behaviour changes.
- 8bd5d5f: Clause-②: no
  Metadata-protocol: none
  
  fix(spec, core, formula): a clock change resolves by the same rule east and west of UTC, and a day starts at its first instant
  
  `zonedWallClockToUtcMs` states one daylight-saving rule: a time the clock repeats is its first occurrence, and a time the clock skips is the instant before the gap. In time zones east of UTC it answered the second occurrence and the instant after the gap. It now keeps the rule in every zone. A time in that one hour, typed in a form or imported without an offset, is stored an hour earlier than before in those zones: 02:30 on 2026-10-25 in Europe/Berlin is now 00:30Z, not 01:30Z. Stored values are not changed.
  
  `zonedDateStartToUtcMs` answers the first instant of a day whose midnight the clock skips. It used to answer 23:00 of the day before in zones west of UTC, such as America/Santiago, America/Havana and Atlantic/Azores, so a period that opened on that day counted an hour of the previous one.
  
  Working calendars read a midnight the same way: a period that ends at `24:00` or starts at `00:00` on such a night now ends or starts at the day's first instant.
- 0fc635b: fix(formula,lint): the error for an operator on an optional read (`record.?field > 1`) names the spellings that work
  
  Clause-②: no
  Metadata-protocol: none
  
  A condition or formula that applies an operator to an optional read, such as `record.?amount > 1`, was refused with the engine's text alone: `no such overload: optional<dyn> > int`. The error now names your field and the ways out:
  
  - in a condition, the plain read behind its guard: `has(record.amount) && record.amount != null && (record.amount > 1)`
  - in a formula, which may return any value, the same guard as a ternary: `has(record.amount) && record.amount != null ? (record.amount * 2) : 0`
  - in both, a default for the optional read: `record.?amount.orValue(0) > 1`. The default is used only where the value is missing. A stored null still reaches the operator.
  
  A nested read is guarded from its first step (`has(record.a) && has(record.a.b) && record.a.b != null && (…)`), so it also works on a row without the parent. A read through an index, `record.?tags[0]`, is told the default alone, because `has()` takes no index. A condition that compiles to a query filter (a sharing rule) is told the plain read alone, and only where the condition then compiles. A read through a reference (`record.?account.name`) is told a null test alone in a validation rule and in a formula, and elsewhere that the site does not resolve the reference.
  
  The null-guard finding for the same read no longer says to guard it with `!= null`, which led to a second error. It names the same two spellings. The finding for a plain read is unchanged.
  
  One code changes. When the same condition also holds a brace in quoted text, such as `record.?status == '{x}'`, the refusal was `cel-template-brace`, with advice to remove the braces. The braces were not the fault. It is now `invalid-cel`, with the text above and with the engine's `celCode` and `pos` in place of `ref`.
  
  Everything that was refused is still refused, and everything that was accepted is still accepted.
- 2f93895: Clause-②: no
  Metadata-protocol: none
  
  perf(formula): the typed check environments share one prepared standard library per typing (#45950)
  
  Each field map an expression is checked against made its own environment and registered the whole standard library into it. That part is now prepared once and copied, so a boot or a metadata publish that checks many expressions spends less processor time. No verdict changes.
- e7c29eb: Clause-②: no
  Metadata-protocol: none
  
  The template `date` formatter now prints a date-only value (`2026-12-31`) as that calendar day whatever time zone the server runs in. Before, it formatted the value's UTC midnight in the host zone, so on any server west of UTC a validation-rule message or other template such as `{{ record.start_date | date:medium }}` printed the day before. An instant handed to `date` (a value with a time part) renders as before.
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
- Updated dependencies [2cf6526]
- Updated dependencies [c668f87]
- Updated dependencies [be76641]
- Updated dependencies [4907260]
- Updated dependencies [e4a88c2]
- Updated dependencies [65a3ada]
- Updated dependencies [ccce3f1]
- Updated dependencies [2a74566]
- Updated dependencies [0a47c5a]
- Updated dependencies [8863221]
- Updated dependencies [4f02fdf]
- Updated dependencies [62c7d13]
- Updated dependencies [1a53139]
- Updated dependencies [95aea0d]
- Updated dependencies [1645420]
- Updated dependencies [e616fe4]
- Updated dependencies [9fd2f02]
- Updated dependencies [db8ee02]
- Updated dependencies [a844a80]
- Updated dependencies [7b46174]
- Updated dependencies [0a131f8]
- Updated dependencies [7e91033]
- Updated dependencies [c8142d6]
- Updated dependencies [35b28d6]
- Updated dependencies [942e6de]
- Updated dependencies [adff987]
- Updated dependencies [f4df3a1]
- Updated dependencies [adff987]
- Updated dependencies [c8dbaa8]
- Updated dependencies [49eff8a]
- Updated dependencies [d4ff527]
- Updated dependencies [83b3d03]
- Updated dependencies [ba75be8]
- Updated dependencies [c828771]
- Updated dependencies [52311bb]
- Updated dependencies [a17f8bd]
- Updated dependencies [465d011]
- Updated dependencies [6ad334a]
- Updated dependencies [9dadb5b]
- Updated dependencies [5762ff4]
- Updated dependencies [63c1d06]
- Updated dependencies [4871475]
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
- Updated dependencies [b943379]
- Updated dependencies [3660fd5]
- Updated dependencies [e351710]
- Updated dependencies [95b6441]
- Updated dependencies [2aabcde]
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
- Updated dependencies [b6832cf]
- Updated dependencies [b3f4664]
- Updated dependencies [d656f97]
- Updated dependencies [b9c24da]
- Updated dependencies [17268d4]
- Updated dependencies [103c54b]
- Updated dependencies [83697e6]
- Updated dependencies [590963f]
- Updated dependencies [b2c2d2a]
- Updated dependencies [0302b6c]
- Updated dependencies [bd0b854]
- Updated dependencies [5c30fb5]
- Updated dependencies [2f0afd3]
- Updated dependencies [752363f]
- Updated dependencies [baf4e8c]
- Updated dependencies [2616903]
- Updated dependencies [65705a2]
- Updated dependencies [6cb499d]
- Updated dependencies [bdda6cc]
- Updated dependencies [e7d8393]
- Updated dependencies [3918944]
- Updated dependencies [0fb3ab7]
- Updated dependencies [e01dbc4]
- Updated dependencies [3e3199c]
- Updated dependencies [2b031ff]
- Updated dependencies [5edf1d2]
- Updated dependencies [7bce322]
- Updated dependencies [1be6a09]
- Updated dependencies [4d8be2c]
- Updated dependencies [1fd9f3a]
- Updated dependencies [ffe79a2]
- Updated dependencies [43d8b41]
- Updated dependencies [a509018]
- Updated dependencies [da58113]
- Updated dependencies [7a1efc8]
- Updated dependencies [b9e6c45]
- Updated dependencies [f24b710]
- Updated dependencies [1e528d0]
- Updated dependencies [a1a6ef7]
- Updated dependencies [29f54dd]
- Updated dependencies [05a5cfc]
- Updated dependencies [f28aecc]
- Updated dependencies [8c1b17e]
- Updated dependencies [ea8651b]
- Updated dependencies [a8e3037]
- Updated dependencies [6ec77ca]
- Updated dependencies [f6406c8]
- Updated dependencies [5cebb41]
- Updated dependencies [c979ba5]
- Updated dependencies [da53019]
- Updated dependencies [0aaa3a4]
- Updated dependencies [0d1ff1d]
- Updated dependencies [9c40ffc]
- Updated dependencies [88ea89f]
- Updated dependencies [171530a]
- Updated dependencies [5ea6c4c]
- Updated dependencies [94650e7]
- Updated dependencies [d6991bd]
- Updated dependencies [b03a7df]
- Updated dependencies [e4697e9]
- Updated dependencies [4d00ac5]
- Updated dependencies [577b3b0]
- Updated dependencies [5092b5b]
- Updated dependencies [2b81ead]
- Updated dependencies [63c5587]
- Updated dependencies [d9fd5a4]
- Updated dependencies [2db81e2]
- Updated dependencies [7949539]
- Updated dependencies [3b060da]
- Updated dependencies [7a981f7]
- Updated dependencies [3e477bd]
- Updated dependencies [509c0a0]
- Updated dependencies [c37597b]
- Updated dependencies [fe1c39d]
- Updated dependencies [099fb6a]
- Updated dependencies [6231c90]
- Updated dependencies [67aaba9]
- Updated dependencies [161d77f]
- Updated dependencies [98b8f4f]
- Updated dependencies [6231c90]
- Updated dependencies [842cb5c]
- Updated dependencies [7b32597]
- Updated dependencies [f157d8d]
- Updated dependencies [71b10e5]
- Updated dependencies [70e3c41]
- Updated dependencies [bd997fc]
- Updated dependencies [585275d]
- Updated dependencies [e7b5f35]
- Updated dependencies [7df350d]
- Updated dependencies [8ad74a9]
- Updated dependencies [78608f8]
- Updated dependencies [5cfa297]
- Updated dependencies [c4ade50]
- Updated dependencies [1e587b6]
- Updated dependencies [2441a7a]
- Updated dependencies [9e0685d]
- Updated dependencies [7501e72]
- Updated dependencies [808b276]
- Updated dependencies [b376cc8]
- Updated dependencies [11cb717]
- Updated dependencies [f5a9bd6]
- Updated dependencies [f2883d1]
- Updated dependencies [dd3c79a]
- Updated dependencies [d5665c3]
- Updated dependencies [103b16a]
- Updated dependencies [f0f255d]
- Updated dependencies [6b56f3e]
- Updated dependencies [de3050b]
- Updated dependencies [c245405]
- Updated dependencies [5042ee7]
- Updated dependencies [e684348]
- Updated dependencies [595f07b]
- Updated dependencies [76a5e67]
- Updated dependencies [c592db6]
- Updated dependencies [092fcd5]
- Updated dependencies [f15fe5b]
- Updated dependencies [945a6b7]
- Updated dependencies [746a64b]
- Updated dependencies [d7f7290]
- Updated dependencies [7658dc8]
- Updated dependencies [cc8a0d8]
- Updated dependencies [660744d]
- Updated dependencies [4bfc1f4]
- Updated dependencies [a77f7aa]
- Updated dependencies [2849019]
- Updated dependencies [cb8da87]
- Updated dependencies [d802299]
- Updated dependencies [c1e90ad]
- Updated dependencies [287ecd6]
- Updated dependencies [da69403]
- Updated dependencies [37fee99]
- Updated dependencies [4c89bcd]
- Updated dependencies [4502342]
- Updated dependencies [91337af]
- Updated dependencies [5db01f4]
- Updated dependencies [a186d68]
- Updated dependencies [9b3088c]
- Updated dependencies [d343cb9]
- Updated dependencies [496d06a]
- Updated dependencies [52555a2]
- Updated dependencies [cf5c08e]
- Updated dependencies [d6c2382]
- Updated dependencies [f9cc2a8]
- Updated dependencies [e5aabf5]
- Updated dependencies [641bbc0]
- Updated dependencies [7206756]
- Updated dependencies [8f5b22f]
- Updated dependencies [86e3be6]
- Updated dependencies [a24493b]
- Updated dependencies [7f47c10]
- Updated dependencies [e2c2a52]
- Updated dependencies [fea154e]
- Updated dependencies [ae2251f]
- Updated dependencies [55f0059]
- Updated dependencies [8674aba]
- Updated dependencies [c4b4e28]
- Updated dependencies [8627dfd]
- Updated dependencies [e32ed74]
- Updated dependencies [d4f6018]
- Updated dependencies [05fd5b7]
- Updated dependencies [eee52ca]
- Updated dependencies [0bddcb5]
- Updated dependencies [66abe4e]
- Updated dependencies [dc975f3]
- Updated dependencies [e0cb389]
- Updated dependencies [afd853c]
- Updated dependencies [deffbf0]
- Updated dependencies [863ee04]
- Updated dependencies [b7c549c]
- Updated dependencies [0d137ee]
- Updated dependencies [3970890]
- Updated dependencies [ca6ec40]
- Updated dependencies [a783a25]
- Updated dependencies [1f1b2db]
- Updated dependencies [72f96be]
- Updated dependencies [f4c32f6]
- Updated dependencies [bc20a7d]
- Updated dependencies [87ca4a4]
- Updated dependencies [bb80438]
- Updated dependencies [84f3cac]
- Updated dependencies [9ee3eeb]
- Updated dependencies [7e1a1d0]
- Updated dependencies [395e6f6]
- Updated dependencies [208f4e7]
- Updated dependencies [feee648]
- Updated dependencies [6d8238a]
- Updated dependencies [ac4e11f]
- Updated dependencies [3c63b09]
- Updated dependencies [b689d34]
- Updated dependencies [8bd5d5f]
- Updated dependencies [aef95d2]
- Updated dependencies [87a283c]
- Updated dependencies [03e7db2]
- Updated dependencies [32e225c]
- Updated dependencies [4b8ffc9]
- Updated dependencies [b1824e5]
- Updated dependencies [4bf052c]
- Updated dependencies [44a1375]
- Updated dependencies [5ee600a]
- Updated dependencies [e5cc244]
- Updated dependencies [29916c0]
- Updated dependencies [8c5666a]
- Updated dependencies [cc0f275]
- Updated dependencies [31f5b10]
- Updated dependencies [4b342a9]
- Updated dependencies [1488b8e]
- Updated dependencies [e09b596]
- Updated dependencies [648304f]
- Updated dependencies [f0f18a8]
- Updated dependencies [3894020]
- Updated dependencies [4972935]
- Updated dependencies [e4f4935]
- Updated dependencies [9d3f04e]
- Updated dependencies [885d761]
- Updated dependencies [5216d15]
- Updated dependencies [7c19ac3]
- Updated dependencies [b85dbe4]
- Updated dependencies [11090b8]
- Updated dependencies [80c88bc]
- Updated dependencies [5113048]
- Updated dependencies [c043a79]
- Updated dependencies [e7946ec]
- Updated dependencies [0bd7f02]
- Updated dependencies [cfa291a]
- Updated dependencies [693f29e]
- Updated dependencies [f5eb61f]
- Updated dependencies [7ecd1bd]
- Updated dependencies [21b4e54]
- Updated dependencies [5d83780]
- Updated dependencies [7e8d62c]
- Updated dependencies [af74c0e]
- Updated dependencies [87ff483]
- Updated dependencies [502e36c]
- Updated dependencies [40cd543]
- Updated dependencies [d5e607e]
- Updated dependencies [e079194]
- Updated dependencies [d59b415]
- Updated dependencies [0855a71]
- Updated dependencies [92147f5]
- Updated dependencies [a22879d]
- Updated dependencies [f6b59e6]
- Updated dependencies [a7cd740]
- Updated dependencies [9427c0e]
- Updated dependencies [d7d4a4d]
- Updated dependencies [54e88d4]
- Updated dependencies [e3af294]
- Updated dependencies [110d6b7]
- Updated dependencies [8a6c80b]
- Updated dependencies [73c5566]
- Updated dependencies [c5256a7]
- Updated dependencies [75061c3]
- Updated dependencies [dcc057b]
- Updated dependencies [06e1f91]
- Updated dependencies [f9ee636]
- Updated dependencies [7d2e3cd]
- Updated dependencies [12031a3]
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
- Updated dependencies [94840c9]
- Updated dependencies [c040c39]
- Updated dependencies [ffb6be5]
- Updated dependencies [cb0254f]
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
- Updated dependencies [e21a7a8]
- Updated dependencies [56e3840]
- Updated dependencies [d13c413]
- Updated dependencies [3a7166e]
- Updated dependencies [6b79e2c]
- Updated dependencies [f0b1db5]
- Updated dependencies [c8334ee]
- Updated dependencies [3dcc5fc]
- Updated dependencies [b00e06f]
- Updated dependencies [dcd610b]
- Updated dependencies [78bdff6]
- Updated dependencies [960b871]
- Updated dependencies [77b9c1c]
- Updated dependencies [51016a3]
- Updated dependencies [3c29e75]
- Updated dependencies [1f8ae50]
- Updated dependencies [de56ea8]
- Updated dependencies [94b3081]
- Updated dependencies [fbdf1f0]
- Updated dependencies [ad231d5]
- Updated dependencies [84f7bb5]
- Updated dependencies [aa74450]
- Updated dependencies [6c463cc]
- Updated dependencies [74b8d2c]
- Updated dependencies [636929d]
- Updated dependencies [f530f22]
- Updated dependencies [14a5c9d]
- Updated dependencies [ce992d8]
- Updated dependencies [c23098c]
- Updated dependencies [4c6936e]
- Updated dependencies [7fa69ef]
- Updated dependencies [fc2ef30]
- Updated dependencies [1b80e58]
- Updated dependencies [e6e5da5]
- Updated dependencies [1325e14]
- Updated dependencies [8f83b2e]
- Updated dependencies [9aac550]
- Updated dependencies [3da872c]
- Updated dependencies [f7490c0]
- Updated dependencies [c4df167]
- Updated dependencies [295d24c]
- Updated dependencies [aea20fe]
- Updated dependencies [aea20fe]
- Updated dependencies [e3edde2]
- Updated dependencies [8e75fe2]
- Updated dependencies [6f8921c]
- Updated dependencies [ee008ba]
- Updated dependencies [08eb3a3]
- Updated dependencies [2481f9e]
- Updated dependencies [5379f01]
- Updated dependencies [493297b]
- Updated dependencies [7a55063]
- Updated dependencies [f2bc30a]
- Updated dependencies [33c3a35]
- Updated dependencies [fc8da51]
- Updated dependencies [17c7dd1]
- Updated dependencies [b4b3fb8]
- Updated dependencies [adc8bc4]
- Updated dependencies [82b545b]
- Updated dependencies [6434c8a]
- Updated dependencies [2ccfb14]
- Updated dependencies [f82b0ec]
- Updated dependencies [5810116]
- Updated dependencies [4b5af49]
- Updated dependencies [727fbf1]
- Updated dependencies [d0f2958]
- Updated dependencies [f34e5d5]
- Updated dependencies [993031a]
- Updated dependencies [84366d7]
- Updated dependencies [93afcf2]
- Updated dependencies [9d3cc77]
- Updated dependencies [ef43bf2]
- Updated dependencies [81f6e74]
- Updated dependencies [6d64f5b]
- Updated dependencies [5e8adf4]
- Updated dependencies [0b65c35]
- Updated dependencies [89140d4]
- Updated dependencies [63a5c35]
- Updated dependencies [9822696]
- Updated dependencies [b689ef7]
- Updated dependencies [4ed816a]
- Updated dependencies [1ad747f]
- Updated dependencies [82fc3ba]
- Updated dependencies [17b8548]
- Updated dependencies [11a7f80]
- Updated dependencies [8d9aaa0]
- Updated dependencies [dba742f]
- Updated dependencies [30fc2db]
- Updated dependencies [3416b8f]
- Updated dependencies [6022bc6]
- Updated dependencies [7e4bd05]
- Updated dependencies [c02db7d]
- Updated dependencies [9a9b120]
- Updated dependencies [5f2f43f]
- Updated dependencies [eff7a8b]
- Updated dependencies [0286028]
- Updated dependencies [017c5ab]
- Updated dependencies [5155646]
- Updated dependencies [e2e1167]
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
- Updated dependencies [a55f8a1]
- Updated dependencies [db556c6]
- Updated dependencies [09b7bec]
- Updated dependencies [783bb9d]
- Updated dependencies [a64ee51]
- Updated dependencies [0089770]
- Updated dependencies [0538da3]
- Updated dependencies [8b483f5]
- Updated dependencies [be3fde5]
- Updated dependencies [8b513a1]
- Updated dependencies [f8bd78b]
- Updated dependencies [4c00cd9]
- Updated dependencies [6ba064b]
- Updated dependencies [bca8268]
- Updated dependencies [9a8401c]
- Updated dependencies [40f2a2a]
- Updated dependencies [103cf20]
- Updated dependencies [e8dfa72]
- Updated dependencies [80916f0]
- Updated dependencies [23b7133]
- Updated dependencies [50e46f7]
- Updated dependencies [a1bb004]
- Updated dependencies [ba2c714]
- Updated dependencies [6968906]
- Updated dependencies [397ffff]
- Updated dependencies [d291abc]
- Updated dependencies [e50ebd3]
- Updated dependencies [60bb6ad]
- Updated dependencies [69fcd26]
- Updated dependencies [2b9d152]
- Updated dependencies [1567efd]
- Updated dependencies [6cd6786]
- Updated dependencies [9929aad]
- Updated dependencies [62fad27]
- Updated dependencies [68385c9]
- Updated dependencies [96bdc0c]
- Updated dependencies [358e113]
- Updated dependencies [84030e7]
- Updated dependencies [150a8f1]
- Updated dependencies [0dd1b6e]
- Updated dependencies [8b80a1f]
- Updated dependencies [01d6eef]
- Updated dependencies [fdec6a7]
- Updated dependencies [c9f75cc]
- Updated dependencies [1c5f574]
- Updated dependencies [3213bdd]
- Updated dependencies [5aae6e3]
- Updated dependencies [17c9d0d]
- Updated dependencies [c85cbd1]
- Updated dependencies [70ac84f]
- Updated dependencies [70ac84f]
- Updated dependencies [ac1c9a3]
- Updated dependencies [3c63447]
- Updated dependencies [8a31f1f]
- Updated dependencies [afc34f6]
- Updated dependencies [dca9a4d]
- Updated dependencies [ab7c0ab]
- Updated dependencies [905e47a]
- Updated dependencies [3191edd]
- Updated dependencies [e435502]
- Updated dependencies [ecc9b4f]
- Updated dependencies [3d2061e]
- Updated dependencies [f8dbcfd]
- Updated dependencies [c487260]
- Updated dependencies [1b16b05]
- Updated dependencies [c941e11]
- Updated dependencies [663dbca]
- Updated dependencies [1dfc827]
- Updated dependencies [82e1377]
- Updated dependencies [874b620]
- Updated dependencies [fc5b48b]
- Updated dependencies [49a9053]
- Updated dependencies [a0ee361]
- Updated dependencies [1a34dfc]
- Updated dependencies [19ceb3b]
- Updated dependencies [12e6b15]
- Updated dependencies [7f32622]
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
- Updated dependencies [ffabac8]
- Updated dependencies [0429a0e]
- Updated dependencies [1b8a074]
- Updated dependencies [3be042f]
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
- Updated dependencies [dab0d32]
- Updated dependencies [137d960]
- Updated dependencies [51a5194]
- Updated dependencies [96a4e1c]
- Updated dependencies [1ea2643]
- Updated dependencies [5b98d88]
- Updated dependencies [71a3880]
- Updated dependencies [8b34a70]
- Updated dependencies [e1418c1]
- Updated dependencies [f90de7a]
- Updated dependencies [04a9123]
- Updated dependencies [d312da9]
- Updated dependencies [fef7709]
- Updated dependencies [df72c1b]
- Updated dependencies [7ba7692]
- Updated dependencies [26ffcb1]
- Updated dependencies [d0ecc3b]
- Updated dependencies [1061c61]
- Updated dependencies [dcbc9a6]
- Updated dependencies [89dffad]
- Updated dependencies [7591791]
- Updated dependencies [11a2fd0]
- Updated dependencies [3775622]
- Updated dependencies [c0a96ed]
- Updated dependencies [a775911]
- Updated dependencies [0b23774]
- Updated dependencies [0b23774]
- Updated dependencies [3357a24]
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
- Updated dependencies [4b50c2e]
- Updated dependencies [daf50bb]
- Updated dependencies [67f673c]
- Updated dependencies [640d5f9]
- Updated dependencies [c21e757]
- Updated dependencies [73cc7be]
- Updated dependencies [27342ed]
- Updated dependencies [f981e0e]
- Updated dependencies [13d304a]
- Updated dependencies [b3ed5a8]
- Updated dependencies [e15f44a]
- Updated dependencies [58cd18d]
- Updated dependencies [e7eedf7]
- Updated dependencies [33e8b13]
- Updated dependencies [ebb175a]
- Updated dependencies [f740ce0]
- Updated dependencies [f71b2f0]
- Updated dependencies [cdaafd2]
- Updated dependencies [a8c5383]
- Updated dependencies [acf6297]
- Updated dependencies [3924fdf]
- Updated dependencies [90a72b3]
- Updated dependencies [43e8d62]
- Updated dependencies [ca6b61b]
- Updated dependencies [46015a9]
- Updated dependencies [3965282]
- Updated dependencies [8774649]
- Updated dependencies [53a5e3e]
- Updated dependencies [27a0c43]
- Updated dependencies [08128a2]
- Updated dependencies [9f96835]
- Updated dependencies [93c070a]
- Updated dependencies [d338539]
- Updated dependencies [df50f34]
- Updated dependencies [89315ce]
- Updated dependencies [f6708fb]
- Updated dependencies [1ce16e4]
- Updated dependencies [0021454]
- Updated dependencies [9247715]
- Updated dependencies [274f3a2]
- Updated dependencies [3ab18c8]
- Updated dependencies [15428bd]
- Updated dependencies [f19fe6d]
- Updated dependencies [d5a63a5]
- Updated dependencies [09cf707]
- Updated dependencies [c2eeb93]
- Updated dependencies [06b8015]
- Updated dependencies [a0b32aa]
- Updated dependencies [101f479]
- Updated dependencies [e28c864]
- Updated dependencies [0186f13]
- Updated dependencies [fc32f68]
- Updated dependencies [8f0048d]
- Updated dependencies [fe2471e]
- Updated dependencies [5b83b84]
- Updated dependencies [9fa80d8]
- Updated dependencies [e7945d2]
- Updated dependencies [742f100]
- Updated dependencies [7ba9931]
- Updated dependencies [15428bd]
- Updated dependencies [5ba727d]
- Updated dependencies [63e4a8c]
- Updated dependencies [e21975f]
- Updated dependencies [ee0802f]
  - @objectstack/spec@19.1.0

## 19.0.0

### Minor Changes

- 919e7a0: fix(formula)!: a flow condition that orders a date against a number beside a shape the run answers takes the date-number finding, not `date-text-ordering`
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: not-required (already-registered flow-condition-date-number-ordering-refused) that entry registers a flow condition ordering a date or datetime field against a number as refused under date-number-ordering-run-fails or -run-may-fail in every spelling (bare name, record.FIELD, index, macro variable); this change serves that same finding where a shape the run answers sat ahead of the ordering and hid it, so the entry's surface, replacement and acceptance criteria are this change's -->
  
  **BREAKING** accept-set narrowing, in flow conditions only. No switch restores the old behaviour.
  
  A flow condition that orders a `date` or `datetime` field against a number faults on every run: the run holds the field as its text, and no overload orders that text against a number. Alone, `record.due_date > 5` is refused as `date-number-ordering-run-fails` (or `-run-may-fail` at a flow with no declared outcome). Beside a shape the type check flags and the run answers, such as a date ordered against a text literal or a concatenation with a date, the check took the ordering for a date ordered against text. It served it as `date-text-ordering`, whose sentence says the comparison "does not fault", and only as a warning at a flow condition with no declared outcome:
  
  - `due_date < '2026-01-01' && record.due_date > 5`, `record.due_date < '2026-01-01' && record.due_date > 5`, and the same with a leading equality, `due_date == title && due_date < '2026-01-01' && record.due_date > 5`
  - `>=` against `5.5`, a datetime field (`record.picked_up_at > 5`), the number first (`5 < record.due_date`), the bare name (`due_date < '2026-01-01' && due_date > 5`) and a macro variable (`[record.due_date].exists(d, d > 5)`)
  - a concatenation ahead of it, `'Due: ' + record.due_date == 'x' && record.due_date > 5`
  
  **Now:** these conditions take the finding the ordering takes alone, with its code, operator and field, at a record-triggered flow, a time-relative sweep, a flow with no declared outcome and a flow whose bare names are unproven:
  
  | Expression shape | Site | Before | Now |
  |:---|:---|:---|:---|
  | `record.FIELD` date ordered against a number, behind a run-answered shape | record-triggered flow, sweep | error `date-text-ordering` | error `date-number-ordering-run-fails` |
  | the same | no declared outcome | **warning** `date-text-ordering` | error `date-number-ordering-run-may-fail` |
  | the same | bare names unproven | error `date-number-ordering-run-fails` with a bare prefix; with an all-`record.FIELD` prefix, **warning** `date-text-ordering`, or error `date-text-ordering` with a leading `record.FIELD` equality | error `date-number-ordering-run-fails` |
  | bare date name ordered against a number, behind a bare run-answered shape | record-triggered flow, sweep / no declared outcome / bare names unproven | error / **warning** / **warning** `date-text-ordering` | error `date-number-ordering-run-fails` / `-run-may-fail` / `-run-may-fail` |
  | `due_date == title && due_date < '2026-01-01' && record['due_date'] > 5` (index read) | all four flow sites | **clean** | error `date-number-ordering-*` |
  | `record.due_date < record.notes && record.due_date > 5` (a text ordering ahead of the number ordering) | record-triggered flow, sweep, bare names unproven | error `date-text-ordering` naming `<` | error `date-number-ordering-run-fails` naming `>`, as a flow with no declared outcome already served |
  | `record.due_date < '2026-01-01' && record.title > 5 && record.due_date > 5` | no declared outcome | **warning** `type-mismatch-run-may-fail` | error `date-number-ordering-run-may-fail` |
  
  **Unchanged:** in a flow condition, a date ordered against a text counterpart keeps `date-text-ordering`, alone or beside a run-answered shape (`record.due_date < '2026-01-01' && record.due_date < record.notes`). The exception: when the same expression also orders a date against a number, that finding is served instead, whichever ordering comes first, after a literal ordering too and under `||` (`record.due_date < record.notes && record.due_date > 5`, `record.due_date < record.notes || record.due_date > 5`), as the table row above shows. A flow value envelope keeps its answer. A stored flow with such a condition still registers: conditions are judged as advisories there.
  
  **Record scope is not fixed here.** At a formula field, a fail-closed validation rule and an advisory (fail-open) validation rule, nothing in this change moves. Alone, `record.due_date > 5` validates clean at those three sites, although the run faults on it. Beside a run-answered shape, `record.due_date < '2026-01-01' && record.due_date > 5` is still served `date-text-ordering` naming `>`: a warning at a formula field, and an error at a fail-closed rule and an advisory rule. Its message still says the ordering is against a text value, which is wrong: the counterpart is a number, and the run faults. Record scope is tracked by #40542.
  
  Fix: write the date side as a span in days or compare a date with a date: `daysBetween(record.due_date, today()) > 5`, `record.due_date < daysFromNow(5)`.
  
  **The released `@objectstack/formula` 19.0.0-next.7 note** for #40483 ("a date equated with text validates beside any other shape") stays as shipped. This change makes the following parts of it out of date. Two errors in that entry as written are amended in the entry itself by #40605.
  
  - Its "Not its own finding" item, `due_date == title && due_date < '2026-01-01' && record.due_date > 5`, now takes `date-number-ordering-run-fails`, an error, at a record-triggered flow condition, a time-relative sweep and an unproven bare name, and `date-number-ordering-run-may-fail`, an error, at a flow condition with no declared outcome. It is no longer served `date-text-ordering`.
  - At a record-scoped site (a formula field or a validation rule), a date ordered against a number is not judged as one; that is tracked by #40542.
- c809deb: fix(formula)!: a flow condition that hands `timestamp()` a date field through `record.FIELD` or `previous.FIELD` is now refused, as the bare field name already was
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: none — `skills/objectstack-formula/SKILL.md` already states the `date-text-call` rule (a `date` / `datetime` field handed to a timestamp-only call, and `timestamp()` over a `date` field) with `record.FIELD` spellings and names no site it is limited to, so it now holds for a flow condition's root reads as written
  
  <!-- adr-0087: not-required (already-registered formula-timestamp-date-only-refused, formula-date-text-call-refused, formula-date-subtraction-refused) The three semantic entries already carry these verdicts, their codes and their rewrites to the upgrade guide, and each entry's surface already names flow conditions among the CEL predicates judged with the object's field types, with record.FIELD spellings as its examples. This change makes that text true for a flow condition that reads the field through record or previous, where only the bare field name was judged before; the verdicts, codes, rewrites and acceptance criteria are the entries' own. No id is added, no key is added, removed or re-shaped, and nothing an author wrote is rewritten. -->
  
  **BREAKING** accept-set narrowing, shipped as `minor`. In a flow condition (a start, edge or `decision` branch condition) the run binds the record's fields under their bare names and also as `record`, with the row before the write as `previous`. The date-text checks judged only the bare name. `timestamp(borrow_date) < now()` over a `date` field was refused, but `timestamp(record.borrow_date) < now()` passed `os validate` and the publish door. The flow then failed on every run, because a date field reaches the run as its `YYYY-MM-DD` text, which `timestamp()` does not parse.
  
  - **The verdicts.** A `record.FIELD` / `previous.FIELD` read in a flow condition now gets the date-text checks its bare name gets, with the same code and outcome arm (`date-text-call-run-fails` / `date-text-arithmetic-run-fails` on a record-triggered flow or a sweep of the typed object, `-run-may-fail` elsewhere). The message names the read as written and prescribes `date(record.FIELD)`, or `isoDate(addDays(record.FIELD, N))` to shift by whole days. This covers the calls the text cannot take (`timestamp(record.FIELD)` over a `date` field, `isoDate(record.FIELD)` over a `date` or `datetime` field) and arithmetic on the text (`record.end_date - record.start_date`).
  - **Where.** `os validate` / `os build` (`validateStackExpressions`) report an `error`, and the flow publish door refuses the publish with `INVALID_METADATA` (422). `registerFlow` logs it as an advisory, as it does for the bare name, and still registers the flow, so a stored flow keeps running until it is next published.
  - **Not refused.** `timestamp()` over a `datetime` field. A shape the Timestamp typing already faults on (`record.due_date + 1`), which is another verdict's. An `input.FIELD` read. The run-time evaluator is unchanged.
  
  ## FROM → TO
  
  | FROM | TO |
  |:---|:---|
  | `timestamp(record.borrow_date) < now()` | `date(record.borrow_date) < now()` |
  | `timestamp(previous.borrow_date) < now()` | `date(previous.borrow_date) < now()` |
  | `isoDate(record.picked_up_at) == '2026-11-16'` | `isoDate(date(record.picked_up_at)) == '2026-11-16'` |
  
  One-line fix: in a flow condition, parse a date field with `date(record.FIELD)` before comparing it with a timestamp, never `timestamp(record.FIELD)`.
- 97b9d1e: fix(formula)!: a flow condition that does date arithmetic on `record.FIELD` or `previous.FIELD` is now refused, as the bare field name already was
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered flow-condition-record-date-arithmetic-refused -->
  
  **BREAKING** accept-set narrowing. In a flow condition (a start, edge or `decision` branch condition) the run binds the record's fields under their bare names and also as `record`, with the row before the write as `previous`. The date-arithmetic check judged only the bare name: `due_date + 1 > 5` over a `date` field was refused, but `record.due_date + 1 > 5` passed `os validate` and the publish door. The flow then failed on every run, because a date field reaches the run as its `YYYY-MM-DD` text and the evaluator cannot add a number to it.
  
  - **The verdict.** A `record.FIELD` / `previous.FIELD` read of a `date` or `datetime` field in arithmetic against a number now gets the verdict its bare name gets, with the same code and outcome arm (`date-arithmetic-run-fails` on a record-triggered flow or a sweep of the typed object, `date-arithmetic-run-may-fail` elsewhere). A root read keeps the row's arm where bare names are unproven or a flow variable shadows the bare name. The message names the read as written and prescribes `daysBetween(a, b)` or `addDays(d, n)`.
  - **Where.** `os validate` / `os build` (`validateStackExpressions`) report an `error`, and the flow publish door refuses the publish with `INVALID_METADATA` (422). `registerFlow` logs it as an advisory, as it does for the bare name, and still registers the flow, so a stored flow keeps its run-time behaviour until it is next published.
  - **Not refused.** An ordering of the field (`record.due_date < today()`), `daysBetween` / `addDays` over it, and the date-text shapes, which keep their own verdicts. Formula fields and validation rules read `record.FIELD` already and were refused before. The run-time evaluator is unchanged.
  
  ## FROM → TO
  
  | FROM | TO |
  |:---|:---|
  | `record.due_date + 1 > 5` | `daysBetween(record.due_date, today()) > 5` (days past due) or `addDays(record.due_date, 1) < today()` (a shifted date) |
  | `previous.due_date - 7 < today()` | `addDays(previous.due_date, -7) < today()` |
  
  One-line fix: in a flow condition, never add or subtract a number on a date field read through `record` or `previous`; use `daysBetween(a, b)` for a span and `addDays(d, n)` to shift a date.
- be2df75: fix(formula)!: a flow condition's date arithmetic that mixes a bare date field with `record.FIELD` / `previous.FIELD`, and a field read by index (`record['FIELD']`), now take the verdicts their consistent spellings already took
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: none — `skills/objectstack-formula/SKILL.md` already states "The build refuses date arithmetic (`end - start`, `date + n`)" and that a `date` / `datetime` field is refused in a timestamp-only call, naming no spelling those rules are limited to, so they now hold for the mixed and index spellings as written; no skill teaches the index spelling
  
  <!-- adr-0087: registered flow-condition-mixed-or-index-spelling-date-text-refused -->
  
  **BREAKING** accept-set narrowing. In a flow condition (a start, edge or `decision` branch condition) the run binds the record's fields under their bare names and also as `record`, with the row before the write as `previous`. A `date` or `datetime` field reaches the run as its text, so subtracting one from another faults on every run and fails the flow. Two spellings of that mistake passed `os validate` and the publish door with no finding:
  
  - **Mixed operands.** `due_date - record.borrow_date > duration('24h')`, `previous.due_date - due_date > duration('24h')`. The all-bare (`due_date - borrow_date …`) and all-root (`record.due_date - record.borrow_date …`) spellings were refused already. The check typed the bare names and the root reads in two separate passes, each leaving the other spelling untyped; they are now typed against the object's field table in one pass.
  - **Index reads.** `timestamp(record['borrow_date']) < now()`, `record['due_date'] - record['borrow_date'] > duration('24h')`, `isoDate(record['picked_up_at']) == '2026-11-16'`, `record['due_date'] + 1 > 5`. The record-root date-text pass only looked at the member spelling; it now has a gate of its own that admits an index read of `record` or `previous`, so the index read takes the date-text verdicts the member read takes, named by its member spelling, and those only (`record['due_date'] + 1 > 5` takes `date-text-arithmetic`, where its member spelling takes `date-arithmetic`; both prescribe `daysBetween` / `addDays`). The text and boolean mismatch keeps its member-only gate: through an index read, `record['title'] > 5` and an ordering against a text field (`record['due_date'] > record['title']`) are judged exactly as before, and no refusal an expression had before is stood down to a warning.
  
  - **The verdict.** The code, outcome arm and words of the consistent spelling: `date-text-arithmetic-run-fails` on a record-triggered flow or a sweep of the typed object, `-run-may-fail` elsewhere. A mixed verdict that rests on a bare name takes the bare name's `-run-may-fail` arm where a node can rebind it.
  - **Where.** `os validate` / `os build` (`validateStackExpressions`) report an `error`, and the flow publish door refuses the publish with `INVALID_METADATA` (422). `registerFlow` logs it as an advisory and still registers the flow, so a stored flow keeps its run-time behaviour until it is next published.
  - **Not refused.** An operand the field table does not type keeps passing: a flow variable or node output holding an instant (`cutoff - record.due_date > duration('24h')`, `get_policy.effective_at - record.due_date > duration('24h')`), a bare name a flow variable shadows, a concatenation of the date text (`prefix + record.due_date`); through an index read, the text or boolean mismatch, an ordering against a text field and equality. The run-time evaluator is unchanged.
  
  ## FROM → TO
  
  | FROM | TO |
  |:---|:---|
  | `due_date - record.borrow_date > duration('24h')` | `daysBetween(record.borrow_date, due_date) > 1` |
  | `timestamp(record['borrow_date']) < now()` | `date(record['borrow_date']) < now()` |
  | `record['due_date'] - record['borrow_date'] > duration('24h')` | `daysBetween(record['borrow_date'], record['due_date']) > 1` |
  
  One-line fix: in a flow condition, never subtract one date field from another or hand one to a timestamp-only call, whichever way it is spelled; use `daysBetween(a, b)` for a span, `addDays(d, n)` to shift a date and `date(…)` to parse it.
- 3d6dea2: feat(formula): `addWorkingDays()`, `workingDaysBetween()` and `addWorkingHours()` count with the organization's working calendar (ADR-0157 D4)
  
  Clause-②: yes (widening)
  Metadata-protocol: added — a formula field's or a stored field's `expression` may now call `addWorkingDays(...)`, `workingDaysBetween(...)` and `addWorkingHours(...)`
  Skills-docs: updated here — skills/objectstack-formula/SKILL.md teaches the three functions and eval 8 of skills/objectstack-project/evals/project-process.json exercises them (the card's order names both)
  
  Not released alone: it ships in the same release as the working calendar service and objects (#35355) and the approval escalation's working-time clock (#35357), ADR-0157 D4.
  
  - **Three formula functions** (`@objectstack/formula`). `addWorkingDays(day, n[, code])` answers the calendar day `n` working days after `day` (before it, for a negative `n`); `day` itself never counts and `0` answers `day`. `workingDaysBetween(start, end[, code])` counts the working days after `start` up to and including `end`, negative when `end` is earlier, and is the inverse of `addWorkingDays`. `addWorkingHours(start, hours[, code])` answers the instant `hours` of working time after `start`, counted as elapsed time in the calendar's time zone (D11); a start outside working time begins at the next working period. All three step over the calendar's weekends and holidays and onto its make-up working days. Without `code` a call counts with the organization's default calendar; `code` names a calendar and is written as a quoted literal. They join the advertised standard library (`CEL_STDLIB_FUNCTIONS`).
  - **Where they count** (`@objectstack/objectql`). A `formula` field and a stored field's `expression` count with the record's own organization's calendars, which the engine loads through the calendar service before it evaluates them: only the calendars the expressions name, once per organization per read, from the service's cache. A formula field counts again on its next read after a calendar edit; a stored due time keeps the value of its last write.
  - **When the calendar cannot answer** (D8). With no default calendar in the organization, a code the organization has no calendar for, or a count that reaches past the span the calendar is maintained for, the formula reads `null` and the server logs one line naming the object, the field and the reason. A stored field's `expression` stores blank and the write goes through; the blank stays until that record's next write, and a write made while the calendar refuses blanks a value that was valid before. Nothing counts on the weekly pattern or the wall clock instead.
  - **No calendar arithmetic as a filter.** A query filter, a sharing rule's condition and every filter compiled from CEL refuse the three functions with a message that prescribes the stored due-time field (D6).
  - **Build refusals** (`@objectstack/lint`). `os build` / `os validate` refuse the three functions at every expression site but a formula field's and a stored field's `expression` (validation rules, visibility, action conditions, flow conditions and values, sharing rules, a field's expression `defaultValue` and a seed value), and refuse a calendar code that is not a quoted literal, with a branch between literal calls as the way to pick a calendar per record.
  - **Forms** (`@object-ui/core`). A form does not compute a formula that calls one of the three: its calendar is loaded for the server's read, never handed to the form, so the field is unservable there as on the server's write-path check.
  - **Teaching** (`@objectstack/skills`). objectstack-formula documents the three functions; the platform catalog moves working-day formulas from Planned into what the platform ships; the project-process eval for business-hours SLAs now expects the functions.
- ad65d82: fix(formula)!: `validateExpression` refuses `==` / `!=` between a list-valued field and a scalar, which answers a constant on every row
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: follow-up #36217
  
  <!-- adr-0087: registered cel-list-equality-refused -->
  
  **BREAKING** accept-set narrowing, shipped as `minor`. CEL compares the whole list with the scalar, so `record.labels == 'frontend'` is `false` for `['frontend', 'qa']` and for `null` alike, and `record.labels != 'frontend'` is always `true`: a condition written that way never fires (or always does), with no fault and no log line. The shared validator accepted it.
  
  - **The refusal.** `validateExpression` refuses a `==` / `!=` between a read of a list-valued field on `record` / `previous` (`record.f`, `record['f']`, either operand order) — or, at a flattened (flow) condition, its bare name `f`, which the run binds to the trigger record's field, unless a flow variable holds the name or a node can bind names no reader sees — and a non-null string, number or boolean literal, as the new `list-equality` code (params `reference`, `operator`, `operand`, `answer`, `rewrite`), prescribing the null-guarded membership test.
  - **Which fields are lists.** A `fieldTypes` entry of an inherently multi-value type (`multiselect`, `checkboxes`, `tags`), or a field named in the new optional `ExprSchemaHint.multiValueFields` — the fields a caller reads as multi-valued through `isMultiValueField` (`@objectstack/spec/data`), which is how a `select` / `radio` / `lookup` / `user` / `file` / `image` field declared `multiple: true` becomes a list here. Absent, such a field is not judged, as before.
  - **Who fills it.** The publish lint (`os validate` / `os build`, every CEL site that types the object's fields), the MCP `validate_expression` tool (read off the served definition, `McpDataBridge.servedObjectDefinitionOf`, at the validation / formula / flow-condition sites; a bridge without it answers as before), `registerFlow`'s schema pass (`parseObjectFieldSchema` returns `multiValueFields`; logged, never thrown, like every finding of that pass), the scenario scorer, and Studio's object draft check (field rules, formulas, validation rules; `CelSchemaHint.multiValueFields`).
  - **Still accepted.** `S == null` / `S != null` (either side), `'a' in S`, a list compared with a list literal or with another list field, and a comparison whose other operand is not a literal.
  
  FROM → TO:
  
  - `record.labels == 'frontend'` → `record.labels != null && 'frontend' in record.labels`
  - `record.labels != 'frontend'` → `record.labels == null || !('frontend' in record.labels)`
  - at a flow condition, `labels == 'frontend'` → `labels != null && 'frontend' in labels`
  
  One-line fix: test membership with `in`, null-guarded (`'a' in null` faults); compare the list with `null` to test whether it is set.
- cb5a975: fix(formula): the `list-equality` refusal prescribes a rewrite that works where it is read, and a flow condition is judged only where the run binds a row of the typed object
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  Skills-docs: follow-up #36217
  
  The two widenings. A flow condition in a flow that no record write or sweep starts (an API, scheduled or trigger-less flow) is no longer refused as `list-equality`, bare or `record.`: that run holds what its entrance handed it, so `labels == 'frontend'` can be correct code there. And `ExprSchemaHint` gains the optional key `filterCompiled`, which tells the validator that the site's source compiles to a query filter.
  
  The rewrite the refusal prescribes now depends on the site, and is parenthesised whole so it can stand where the comparison stood (`A && (…)`):
  
  - **A `record.` / `previous.` read evaluated as CEL** (a validation rule, a field rule, a formula, an action's `visible` / `disabled` / `pressed`, a hook condition):
    - FROM `record.labels != null && "frontend" in record.labels`
    - TO `(has(record.labels) && record.labels != null && "frontend" in record.labels)`
    - `has()` answers on a sparse row or a null `previous`, where the old form faulted.
    - For `!=` the TO form is `(!has(record.labels) || record.labels == null || !("frontend" in record.labels))`. The old `!=` form, with no parentheses, split under a leading `&&`.
  - **A bare name at a flow condition:**
    - FROM `labels == null || !("frontend" in labels)`
    - TO `(labels == null || !("frontend" in labels))`
    - For `==` the TO form is `(labels != null && "frontend" in labels)`.
  - **A sharing rule `condition`**, which compiles to a query filter:
    - FROM `record.labels != null && "frontend" in record.labels`, which does not lower (`in` needs a field on its left), so the rule was dropped as `sharing-rule-unlowerable-condition`.
    - TO `(record.labels != null && record.labels.contains("frontend"))`, which lowers to a membership filter (`$contains`).
    - For `!=` the TO form is `(record.labels == null || !record.labels.contains("frontend"))`.
    - A number or boolean operand is passed as its text (`contains("3")`).
  
  One-line fix: write the rewrite the refusal names.
  
  `registerFlow`'s advisory pass now hands the validator `faultOutcome: 'run-fails'` on a record-triggered flow and on a time-relative sweep of the typed object, the same flows `os validate` declares it on. On those flows its logged type-mismatch lines now use the wording `os validate` prints. It still only logs and never throws.
- ad92dfd: fix(lint)!: `==` / `!=` between a list-valued field reached through a lookup hop and a scalar is refused, as the root-field case is
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: none — the `objectstack-formula` skill already teaches that a list field compared with a scalar literal is refused and the `has()`-guarded `in` rewrite; a hop read of a list field takes the same rewrite
  
  <!-- adr-0087: not-required (already-registered cel-list-equality-refused) the same list-equality refusal and membership rewrite, one hop away; this change extends that entry's surface to the one-hop read at a validation rule predicate and a field expression, and states its doors (os validate, os build, the object save door) -->
  
  **BREAKING** accept-set narrowing, shipped as `minor`; the new `@objectstack/formula` export `findHopListEquality` widens the package's public surface.
  
  `record.labels == 'vip'` on a list-valued field has been refused as `list-equality` since the shared validator learned it, but the same comparison one hop away, `record.account.labels == 'vip'` where `account` is a lookup and `labels` a list-valued field of its target, was refused nowhere. A validation rule's `condition` / `when` and a formula's `expression` are the two sites that serve a hop: the engine hydrates the related row, so `record.account.labels` is the stored list, and comparing it with a scalar answers `false` (for `!=`, `true`) on every row. A rule written that way never fires and saves clean.
  
  - **The refusal.** At those two sites, the publish lint (`os validate` / `os build`) and the object save door refuse a `==` / `!=` between a read of a hop target's list-valued field (an inherently multi-value type, or a multi-capable type declared `multiple: true`) and a non-null scalar literal, either operand order, in the root case's words, prescribing the root case's membership test on the hop read.
  - **What carries it.** `@objectstack/formula` exports `findHopListEquality(source, listLeaves)`, which returns the `list-equality` refusals (same code and params as `validateExpression`'s) for the reference → list-valued-leaves map its caller hands in. `ExprSchemaHint` is unchanged. The ADR-0087 entry `cel-list-equality-refused` now names the one-hop read and its doors; the Studio draft check and the shared-validator half of the MCP `validate_expression` tool do not see a hop.
  - **Still accepted.** A hop to a scalar field (`record.account.tier == 'vip'`), `record.account.labels == null`, `'vip' in record.account.labels`, a hop through a reference that is itself multi-valued, and every site that serves no hop (an action's `visible`, a flow condition), where `record.account` is the stored id.
  
  FROM → TO:
  
  - `record.account.labels == 'vip'` → `(has(record.account.labels) && record.account.labels != null && "vip" in record.account.labels)`
  - `record.account.labels != 'vip'` → `(!has(record.account.labels) || record.account.labels == null || !("vip" in record.account.labels))`
  
  One-line fix: test membership with `in` on the hop read, guarded as the refusal prescribes.
- 561fe12: fix(formula)!: a flow condition that orders a bare date field against text before date arithmetic on `record.FIELD` or `previous.FIELD` is now refused, as its all-bare and all-root spellings already were
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: none — `skills/objectstack-formula/SKILL.md` already states "The build refuses `end - start`, `date + n`, `today() + 30`" and names no site or spelling it is limited to, so it now holds for this flow-condition spelling as written
  
  <!-- adr-0087: registered flow-condition-bare-ordering-before-record-date-arithmetic-refused -->
  
  **BREAKING** accept-set narrowing. In a flow condition (a start, edge or `decision` branch condition) the run binds the record's fields under their bare names and also as `record`, with the row before the write as `previous`. A condition that first orders a `date` or `datetime` field's bare name against a text literal and then does arithmetic against a number on a `record.FIELD` / `previous.FIELD` read, such as `due_date > "2026-01-01" && record.due_date + 1 > 5`, passed `os validate` and the publish door with no finding. The flow then failed on every run, because the field reaches the run as its text and the evaluator cannot add a number to it. The all-bare spelling (`due_date > "2026-01-01" && due_date + 1 > 5`) and the all-root spelling (`record.due_date > "2026-01-01" && record.due_date + 1 > 5`) were refused already.
  
  - **The verdict.** The mixed spelling now gets the all-root spelling's verdict: `date-text-arithmetic-run-fails` on a record-triggered flow or a sweep of the typed object, `date-text-arithmetic-run-may-fail` elsewhere, naming the read as written. A root read keeps the row's arm where bare names are unproven. Where a flow variable holds the bare name, the ordering is not the field's, and the root read's arithmetic takes `date-arithmetic-run-fails`, as `record.due_date + 1 > 5` alone does.
  - **Where.** `os validate` / `os build` (`validateStackExpressions`) report an `error`, and the flow publish door refuses the publish with `INVALID_METADATA` (422). `registerFlow` logs it as an advisory and still registers the flow, so a stored flow keeps its run-time behaviour until it is next published.
  - **Not refused.** The same bare ordering beside an ordering of the root read (`due_date > "2026-01-01" && record.due_date < today()`), and `daysBetween` / `addDays` over it. The run-time evaluator is unchanged.
  
  ## FROM → TO
  
  | FROM | TO |
  |:---|:---|
  | `due_date > "2026-01-01" && record.due_date + 1 > 5` | `due_date > "2026-01-01" && daysBetween(record.due_date, today()) > 5` (days past due) or `due_date > "2026-01-01" && addDays(record.due_date, 1) < today()` (a shifted date) |
  | `due_date > "2026-01-01" && previous.due_date - 7 < today()` | `due_date > "2026-01-01" && addDays(previous.due_date, -7) < today()` |
  
  One-line fix: in a flow condition, never add or subtract a number on a date field read through `record` or `previous`, whatever precedes it; use `daysBetween(a, b)` for a span and `addDays(d, n)` to shift a date.
- 7d6692e: fix(formula): a date field compared with `addDays(today(), N)`, `addMonths(…)`, `date(…)`, `timestamp(…)` or the working-day functions evaluates the way the `today()` comparison does
  
  Clause-②: no
  Metadata-protocol: semantic
  
  A `date` field reaches a flow condition, a validation rule or a formula as its `YYYY-MM-DD` text. The runtime already converts that text when it meets `today()`, `now()`, `daysFromNow()` or `daysAgo()`. It missed every other call that returns a timestamp, though every save door (`os validate`, publish, flow registration) accepted the condition:
  
  - An ordering such as `record.due_date < addDays(today(), 30)` failed on every run with `no such overload: dyn<string> < google.protobuf.Timestamp`. A flow with it as its start condition never ran its steps.
  - An equality such as `record.due_date == addDays(today(), 1)` answered `false` on the very day it names (and `!=` answered `true`), with no error, so the flow was skipped as "condition not met". `== date("2026-06-21")` and `== timestamp("2026-06-21T00:00:00Z")` did the same.
  
  Both now answer what the `daysFromNow(N)` spelling of the same comparison answers. The set of functions converted is read from the functions the engine declares as returning a timestamp, so a function added later is covered too.
  
  **What changes for a deployed app.** Nothing to rewrite. A flow, validation rule or formula that already uses one of these comparisons starts behaving as written: a flow whose start or decision condition failed or was skipped on every run now fires on the records the condition names. Review such flows before upgrading if they send email, create records or call out, since they will start doing so. An author who worked around the defect with `date(record.due_date) < addDays(today(), 30)` keeps the same answer.
- eec55aa: fix(formula)!: a date equated with text validates beside any other shape, and `date-text-ordering` always names an ordering (#38959)
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: not-required (already-registered cel-equality-ahead-of-a-mismatch-refused) the shapes this change refuses are bare-name flow conditions where an equality between a date field and a text field comes first, ahead of a shape the run answers and a record.FIELD comparison the check judges; each now takes the finding that comparison takes alone (a type-mismatch code, or date-text-ordering for a date ordered against text), the codes that entry names; a date ordered against a number in that spelling is served date-text-ordering, a pre-existing defect tracked by #40520; the replacement (compare text with text and numbers with numbers) is the fix -->
  
  **BREAKING** accept-set narrowing, for one flow-condition spelling only, beside a wider accept-set widening. No switch restores the old behaviour.
  
  **Widened.** A date or datetime field equated (`==` / `!=`) with a text field, computed text or a number validated clean on its own. It was refused as `date-text-ordering` when the same expression also held another shape the check looks at and the run answers. Examples are a date ordered against a text literal and a concatenation with a date:
  
  - `record.due_date < '2026-01-01' && record.due_date == record.title`, and the `!=` form under `||`
  - `record.due_date < '2026-01-01' && [record.title].exists(x, record.due_date == x)`
  - `'Due: ' + record.due_date == 'x' && record.due_date == record.title`
  - `record.picked_up_at < '2026-01-01' && record.picked_up_at == upper(record.title)`
  - `record.due_date < '2026-01-01' && record.due_date == 5`
  
  The refusal's sentence said the equality "orders" the date and "answers which text sorts first", which is untrue of an equality. The run answers an equality: it compares the date's text with the text. This was an error at a validation rule, a record-triggered flow condition, a time-relative sweep and an unproven bare name (except the equality with a number, which was a warning at an unproven bare name), and a warning at a formula field and a flow condition with no declared outcome. `os validate`, `os build` and the metadata publish door now pass these expressions wherever they are written.
  
  - An equality of a date with text is never judged. `date-text-ordering` is served only for an ordering (`<`, `<=`, `>`, `>=`) of a date against a text counterpart. That #32595 verdict is unchanged, and it is still served when an equality sits in the same expression: `record.due_date < record.notes && record.due_date == record.title` names `<` and `record.notes`. Where an expression orders a date against text more than once, the first ordering is the one named.
  
  **Narrowed.** One flow-condition spelling was masked by the equality and is now judged. It mixes bare names with `record.FIELD` reads: a bare equality of a date with text comes first, then a shape the run answers (a date ordered against a text literal, or a concatenation with a date), then a `record.FIELD` comparison the check judges. The equality no longer ends the check, so the rest of the expression takes the finding it takes alone, at the grade the site gives it. Each of these validated clean before:
  
  - a date field ordered against a text field, for example `due_date == title && due_date < '2026-01-01' && record.due_date < record.notes`: now `date-text-ordering` naming `<` and `record.notes`, an error at a record-triggered flow condition, a time-relative sweep and an unproven bare name, and a warning at a flow condition with no declared outcome. The run answers this one: it compares the text. The counterpart `upper(record.notes)`, the `record['due_date']` spelling and a datetime field (`record.picked_up_at >= record.title`) take their alone-finding the same way.
  - a text field ordered against a number (`record.title > 5`), text arithmetic (`record.title - 5 > 0`), a boolean ordered against a number (`record.done > 5`) and boolean arithmetic (`record.done + 1 > 0`): now the `type-mismatch*` finding the part takes alone. That part fails the run wherever it is reached.
  
  With the equality last, the same expressions were served `date-text-ordering` naming `==` at a record-triggered flow condition, a sweep and a flow condition with no declared outcome. They now take the finding listed above, so for a consumer that matches codes, the code or its operator moves there. One further move, at a flow whose bare names are unproven: `due_date < '2026-01-01' && record.due_date + 1 > 0 && due_date == title` moves from `date-arithmetic-run-fails` to `date-text-arithmetic-run-fails`, an error both times. A stored flow with any of these in a condition still registers: conditions are judged as advisories there.
  
  - **Not its own finding:** a date ordered against a number in that spelling, for example `due_date == title && due_date < '2026-01-01' && record.due_date > 5`. Alone, `record.due_date > 5` is `date-number-ordering-run-fails`, or `date-number-ordering-run-may-fail` at a flow with no declared outcome. In the mixed spelling it validated clean before, and it is now served `date-text-ordering` naming `>`: an error at a record-triggered flow condition and a sweep, and only a warning at a flow condition with no declared outcome, although the run fails. At an unproven bare name it takes its own `date-number-ordering-run-fails`. This is a pre-existing defect, not one this change adds: with no equality at all, `due_date < '2026-01-01' && record.due_date > 5` is already served `date-text-ordering` naming `>` at a record-triggered flow condition, a sweep and a flow condition with no declared outcome before this change. With the equality last it is served `date-text-ordering` naming `>` at those three flow sites too. It is tracked by #40520.
  - **Unchanged:** every flow value envelope (an `assignment` value, a `create_record` / `update_record` `fields.*` value) keeps the answer it had.
  
  Fix for the narrowed spelling: compare text with text and numbers with numbers, for example `size(record.title) > 5`.
- d78a817: fix(formula): an equality between two types no longer hides the type verdict of what follows it
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered cel-equality-ahead-of-a-mismatch-refused -->
  
  **BREAKING** accept-set narrowing: an expression that validated clean is now refused (or warned, where the site grades the finding a warning) when the part after an equality between two types is refused on its own. No switch restores the old behaviour.
  
  The type check of a CEL expression reported the first fault it met, and an equality between two different types (`record.due_date == record.title`, `record.title == 5`) was such a fault, one it does not report because the run answers the equality. So the rest of the expression went unjudged:
  
  - `record.due_date == record.title && record.due_date < record.notes` validated clean, while `record.due_date < record.notes` alone is refused (`date-text-ordering`). The macro spelling `[record.title].exists(x, record.due_date == x) && …` and a bare flow condition `due_date == title && due_date < notes` did the same.
  - `record.title == 5 && record.title > 5` and `record.due_date == record.title && record.due_date + 1 > 3` validated clean too, while the second part alone is a `type-mismatch*` or `date-arithmetic*` finding; in a flow condition `due_date == 5 && due_date > 5` hid `date-number-ordering*`.
  - `record.title != 5 && record.due_date - record.borrow_date > duration('1h')` validated clean and fails on every run, while the subtraction alone is `date-text-arithmetic*`. `record.title == 5 && record.due_date - duration('24h') > now()` validated clean too; its run answers false without reaching the subtraction, and it is refused now because the subtraction is refused alone.
  - A formula field `record.title == 5 ? today() - record.due_date : today() - record.borrow_date` validated clean and read `{}` on every row, while either branch alone is `date-duration-value`: a field cannot hold a duration.
  
  - **Now:** `os validate`, `os build` and the metadata publish door reach past such an equality, and the expression takes the finding the rest of it takes alone, with the same code and operator, at the grade the site gives it (a flow condition, a validation rule, a hook condition, a formula field, a visibility or action predicate, a sharing rule condition). The field the finding names is read off the expression as a whole, so it can be the equality's: `record.title == 5 && record.notes > 5` names `record.title`. The equality itself is still never judged.
  - **Unchanged:** the equality alone; an equality beside a shape the run answers (`record.due_date == record.title && record.due_date < '2026-01-01'`), which keeps its answer; every flow value envelope (an `assignment` value, a `create_record` / `update_record` `fields.*` value).
  - **Stored flows:** a flow stored with the shape in a condition still registers, as conditions are judged as advisories there.
  
  Fix: write the rest of the expression as it would pass alone, for a date against text `record.due_date < date(record.notes)`.
- 4374517: fix(formula)!: a date-text fault is no longer hidden behind a type-mismatch warning, a text or boolean field read by index (`record['FIELD']`) takes the type-mismatch verdict, and a macro variable ordered against a text literal is no longer refused
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: none — `skills/objectstack-formula/SKILL.md` rule 5 already states "The build refuses date arithmetic (`end - start`, `date + n`)" and refuses a `date` / `datetime` field in a timestamp-only call, with no exception for a source that also carries a type mismatch; no skill teaches the index spelling, the type-mismatch warning, or ordering a macro variable over date fields
  
  <!-- adr-0087: registered flow-condition-mismatch-warning-and-index-mismatch-refused -->
  
  **BREAKING** accept-set narrowing. A flow condition that faults fails the run. Two shapes that published and then failed every run are refused:
  
  - **A date-text fault behind a type-mismatch warning.** The authoring check reported one finding per source and asked the text / boolean type mismatch first; the date-text check was asked only when that answered nothing. Where the mismatch is a warning, `due_date - borrow_date > duration('1h') && record.title > 5` and `record.active > 5 && isoDate(picked_up_at) == 'x'` published with the warning alone. The more severe verdict now wins: the date-text error is reported instead of the warning, also when the mismatch comes first in the source. The mismatch is a warning, so the change reaches: a flow condition on a flow that is not record-triggered (`date-text-arithmetic-run-may-fail`, `date-text-call-run-may-fail`); a flow condition whose bare name a node can rebind (`bareNamesUnproven`: `date-text-arithmetic-run-fails` / `date-text-call-run-fails` over a `record.FIELD` read, the `-run-may-fail` codes over a bare one); and every record-scoped site that declares no fault outcome (`date-text-arithmetic`, `date-text-call`): a formula field `expression`, a field `visibleWhen` / `settledWhen` / `uiReadonlyWhen`, a field `conditionalFormatting[].condition`, a field group `visibleWhen`, an action `visible` / `disabled` / `pressed`, a sharing rule `condition`, and the object `uiReadonlyWhen`. Where the mismatch is an error already (a record-triggered flow, a sweep of the typed object, a site with a declared fault outcome) it keeps its code.
  - **A type mismatch through an index read.** `record['title'] > 5`, `record['active'] + 1 > 3`, `previous['title'] > 5`, `record['title'] > record['active']` passed while their member spellings were judged: a text or boolean field read by index under an arithmetic or ordering operator the run has no overload for (against a number or a boolean), which faults on every row. An index read of `record` / `previous` now takes the text / boolean type-mismatch verdict its member spelling takes (`type-mismatch-run-fails`, `-sweep-run-fails`, or the `-run-may-fail` warning), named as its member spelling is named: by the member spelling, also where a member read sits beside it (`record['title'] > 5 && record.status == 'open'` names `record.title` and takes `type-mismatch-run-fails` under `bareNamesUnproven`, as `record.title > 5 && record.status == 'open'` does; before, it took the warning, and `record['title'] > 5 && record.notes == 'n'` named `record.notes`). Stated limit, carried by #39105: the name is the first field of the faulting type in the field table that the source reads, in either spelling, which need not be the operand (`previous.notes > 5 && record['title'] == 'x'` names `record.title`; it named `previous.notes`). The date-text verdicts an index read took before keep their codes. An ordering of a date read against a text field, which the run answers, with either side read by index keeps the verdict it had: unjudged where no member read is in the source (`record['due_date'] > record['title']`), otherwise the mismatch kept as before, named only by a member read, so under `bareNamesUnproven` it stays the `type-mismatch-run-may-fail` warning (`record.due_date > record['title']`, `record['due_date'] > record['title'] && record.status == 'open'`, `record.due_date > title && record['notes'] == 'n'`).
  
  Widened in the same change, for flow conditions and record-scoped sites only: a variable a macro binds (`exists`, `all`, `exists_one`, `map`, `filter`) is typed as an element of the list it ranges over, so `[due_date, record.borrow_date].exists(d, d > '2026-01-01')`, which the runtime answers, is no longer refused as a type mismatch; `[title].exists(t, t > 5)` stays refused. A flow value envelope (an `assignment` value, a `create_record` / `update_record` `fields.*` value) keeps the verdict it had: its date-text check stands down where the mismatch check finds a mismatch and asks that check with the macro typing it had before, so `[record.due_date].exists(d, d > '2026-01-01') ? isoDate(record.picked_up_at) : 'x'` as a value registers and validates as it did. That envelope shape is carried by #39107.
  
  - **Where.** `os validate` / `os build` report an `error`, and a door that runs the same expression pass refuses the write (the flow publish door with `INVALID_METADATA`, 422). For flow conditions `registerFlow` logs it as an advisory and still registers the flow, so a stored flow keeps its run-time behaviour until it is next published; no flow value envelope verdict changes, so no stored flow that registered before is refused at registration. The run-time evaluator is unchanged.
  
  ## FROM → TO
  
  | FROM | TO |
  |:---|:---|
  | `due_date - borrow_date > duration('1h') && record.title > 5` | `daysBetween(borrow_date, due_date) >= 1 && size(record.title) > 5` |
  | `record['title'] > 5` | `size(record['title']) > 5` |
  | `record['active'] + 1 > 3` | `record['active'] == true` |
  
  One-line fix: compare like with like in a flow condition, whichever way a field is spelled; use `size(…)` / `double(…)` to make text a number, `true` / `false` for a boolean, and `daysBetween(a, b)` / `addDays(d, n)` / `date(…)` for a date.
- c19307a: fix(formula)!: a flow condition that orders a `date` or `datetime` field against a number is now refused, in every spelling
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: none — `skills/objectstack-formula/SKILL.md` already teaches a date field as its ISO text and prescribes `daysBetween(today(), record.due)` for days remaining and `daysFromNow(n)` for a date ahead, and no skill teaches ordering a date against a number
  
  <!-- adr-0087: registered flow-condition-date-number-ordering-refused -->
  
  **BREAKING** accept-set narrowing. In a flow condition (a start, edge or `decision` branch condition) a `date` or `datetime` field reaches the run as its text (`YYYY-MM-DD`, or an ISO-8601 instant), and no overload orders that text against a number. So `due_date > 5` faults on every run, and the flow stops at the condition after the write that fired it has landed. The type check saw the fault and dropped it, so the condition passed `os validate` and the publish door with no finding, in all four spellings: the bare name (`due_date > 5`), `record.FIELD` / `previous.FIELD` (`record.due_date > 5`), an index read (`record['due_date'] > 5`) and a macro variable ranging over the field (`[due_date].exists(d, d > 5)`).
  
  - **The verdict.** Two new codes, graded as date arithmetic is (an error at every flow condition): `date-number-ordering-run-fails` on a record-triggered flow or a sweep of the typed object, `date-number-ordering-run-may-fail` elsewhere. A `record.FIELD` / `previous.FIELD` read keeps the row's arm where bare names are unproven; a bare name a flow variable holds is not judged. Params: `operands`, `operator`, and `reference` (the field as written; an index read is named by its member spelling). The message prescribes `daysBetween(a, b)` or a date-to-date comparison with `daysFromNow(n)` / `addDays(d, n)`.
  - **Masking.** A text or boolean mismatch graded a warning no longer hides the ordering behind it: `title > 5 && due_date > 5` gets the error. A mismatch graded an error keeps its code and words.
  - **Where.** `os validate` / `os build` (`validateStackExpressions`) report an `error`, and the flow publish door refuses the publish with `INVALID_METADATA` (422). `registerFlow` logs it as an advisory and still registers the flow, so a stored flow keeps its run-time behaviour until it is next published.
  - **Not refused.** An ordering against a date or a date text (`due_date > today()`, `due_date > '2026-01-01'`), equality, `daysBetween` / `addDays` / `daysFromNow` over the field. Record-scoped sites (formula fields, validation rules, `visibleWhen` / `requiredWhen`) are not judged by this change. The run-time evaluator is unchanged.
  
  ## FROM → TO
  
  | FROM | TO |
  |:---|:---|
  | `due_date > 5` (more than five days past due) | `daysBetween(due_date, today()) > 5` |
  | `record.due_date < 7` (due within the week) | `record.due_date < daysFromNow(7)` |
  | `[due_date].exists(d, d > 5)` | `[due_date].exists(d, daysBetween(d, today()) > 5)` |
  
  One-line fix: in a flow condition, never compare a date field with a number; compare a span from `daysBetween(a, b)` with the number, or compare the date with a date from `daysFromNow(n)` / `addDays(d, n)`.
- 1e0063f: fix(formula): a macro over a date read no longer hides a date-text fault in a flow value envelope at validate and publish
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered flow-value-envelope-macro-date-read-date-text-fault-refused -->
  
  A flow value envelope (an `assignment` value, a `create_record` / `update_record` `fields.*` value) on a record-triggered flow is checked for the date-text faults: a date field handed to a call that does not take its text, or arithmetic on that text. The check stood down where the type check found a mismatch, and a macro over a date read (`[record.due_date].exists(d, d > '2026-01-01')`) showed a mismatch the run never meets. So these values validated clean and failed the run on every row where the macro answered true:
  
  - `[record.due_date].exists(d, d > '2026-01-01') ? isoDate(record.picked_up_at) : 'x'`
  - `[record.due_date].exists(d, d > '2026-01-01') && record.due_date - record.borrow_date > duration('1h')`
  
  - **Now:** `os validate`, `os build` and the metadata publish door type the macro variable as an element of its list, and refuse each value as `date-text-call-value-run-may-fail` or `date-text-arithmetic-value-run-may-fail`, naming the field and the `date(...)` rewrite. New in `@objectstack/formula`: the `ExprSchemaHint.flowValueEnvelopeWriteDoor` key, which the write doors set.
  - **Stored flows:** a flow stored with such a value still loads. `registerFlow` registers it as before and logs the verdict as a warning, naming the flow, the node and the value. The value keeps failing at that step until the flow is rewritten and published.
  - **Not refused:** the macro alone, the same value with the date field parsed first, and every value the check already refused or passed.
  
  Fix: parse the date field before the call or the arithmetic: `isoDate(record.picked_up_at)` → `isoDate(date(record.picked_up_at))`; for a span in whole days, `record.due_date - record.borrow_date` → `daysBetween(record.borrow_date, record.due_date)`.

### Patch Changes

- 8b550f8: fix(formula): a flow value envelope's date-text refusal says the run fails when the value is computed, not when a condition runs
  
  Clause-②: no
  Metadata-protocol: none
  
  A flow value envelope (an `assignment` value, or a `create_record` / `update_record` `fields.*` value) that hands a `date` field's text to a call it cannot take (`timestamp(record.borrow_date)`) or does arithmetic on it (`record.due_date - record.borrow_date`) is refused by `os validate` and by `registerFlow`. The refusal reused the flow-condition sentence: "this faults wherever `record.borrow_date` holds that text when the condition runs, and a flow condition that cannot be evaluated fails the run: the flow stops at this condition …". A value slot has no condition. It now reads "… when the value is computed, and a flow value that cannot be computed fails the run: the flow stops at this step and the work the flow exists to do is not done (it does not read null)."
  
  - **Two codes join `ExpressionRefusalCode`** (`EXPRESSION_REFUSAL_CODES`), with the params of the code each splits from: `date-text-call-value-run-may-fail` (params of `date-text-call`) and `date-text-arithmetic-value-run-may-fail` (params of `date-text-arithmetic`). `validateExpression` serves them where `ExprSchemaHint.flowValueEnvelope` is set, in place of `date-text-call-run-may-fail` / `date-text-arithmetic-run-may-fail`. A consumer keyed to the old codes on a value envelope re-keys to the new ones.
  - **Unchanged:** the same sources are refused, at the same grade (an error), at the same location, with the same leading value-envelope sentence and the same fix hint. A flow condition keeps `date-text-call-run-may-fail` / `date-text-arithmetic-run-may-fail` and `-run-fails`, byte for byte.
- ed906d5: feat: the working-calendar service, its arithmetic and its refusal codes (ADR-0157, part one of two)
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Not released alone; pair #35641/#35642. This ships in the same release as #35642 (the calendar objects and Setup pages, the second half of this change), the working-day formula functions (#35356) and the approval escalation's working-time clock (#35357), ADR-0157 D4.
  
  - **The arithmetic** (`@objectstack/formula`). `isWorkingTime`, `addWorkingDays`, `workingDaysBetween` and `addWorkingHours` compute over a resolved calendar and its dated exceptions, as pure functions a formula can call synchronously, beside `parseWorkPeriods` (`HH:mm-HH:mm` periods; a period that crosses midnight is refused, `24:00` is a legal end), `buildWorkCalendar` (a frozen calendar) and the three error classes. A computation that needs a date outside the calendar's maintained span is refused rather than read from the weekly pattern.
  - **The types, constants and time-zone rule** (`@objectstack/spec`). `WorkCalendar` and the column and code constants are in `@objectstack/spec/data`; the service contract is `IWorkCalendarService` in `@objectstack/spec/contracts`. `zonedWallClockToUtcMs`, `wallClockToUtcMs` and `WallClockParts` move to `@objectstack/spec/data` from `@objectstack/core`, unchanged; `@objectstack/core` re-exports all three, so no import changes.
  - **Three error codes** in the ADR-0112 ledger: `ERR_WORK_CALENDAR_UNRESOLVED` (no calendar by that code, no organization default, two defaults, or no organization named outside the `single` posture), `ERR_WORK_CALENDAR_NOT_MAINTAINED` and `ERR_WORK_CALENDAR_INVALID`, each a 400.
  - **The calendar service** (`@objectstack/objectql`, registered as `work-calendar`). `resolve({ organizationId, calendar })` takes the named code, else the organization default, else refuses; it never falls back to wall-clock time. It reads in the organization the caller names, elevated, and caches until a calendar or exception row is written. Outside the `single` tenancy posture, a computation that names no organization is refused before any read. Until the calendar objects are registered it refuses every resolution.
  - **The write door** (`@objectstack/objectql`). Once the calendar objects exist, a calendar or exception write is refused `400 VALIDATION_FAILED` when a period crosses midnight, is malformed or overlaps another, an `off` row carries periods or an `on` row carries none, `maintained_through` is before `maintained_from`, a second calendar is marked the default, or a calendar created in an organization other than the one being worked in is marked the default (create it there, or set the default by an update); a calendar created without `timezone` takes the organization's Localization time zone. The hooks take the organization from the session.
- 401eb44: fix(app-shell): Studio's formula inspector asks whether the formula still computes money before it keeps a `currency` result type
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  When an author edited a formula field in Studio, the inspector re-stamped `returnType` from the expression's inferred CEL type, and kept a declared `currency` under every `number` or unproven verdict, because that type never says "money". So a formula edited from an amount (`record.amount * 0.1`) into a count (`record.est_hours * 2`) kept `returnType: 'currency'` and its `currencyConfig`, and its value was still shown as an amount.
  
  The stamp now also asks `@objectstack/formula`'s `inferFormulaReturn`, over the object's declared fields, whether the edited expression computes money:
  
  - Provably money: `returnType` is stamped `currency`, with the currency the source amounts are in as the formula's `currencyConfig` (absent for the tenant default currency). This holds for a formula that was `number` too.
  - An edit it answers `number` for withdraws a declared `currency`: `returnType` becomes `number` and the `currencyConfig` is removed.
  - An unproven verdict (a field-over-field quotient, two currencies meeting) keeps a declared `currency`, as before, and so does an engine that does not offer `inferFormulaReturn`.
  - A declared `percent` is unchanged: it survives a `number`, unproven or money verdict, and is never re-stamped `currency`. A verdict that proves `text`, `boolean` or `date` still stamps, and now also removes a stale `currencyConfig`.
  
  `@objectstack/formula`'s `inferFormulaReturn` now answers `{}` (unproven) where it used to answer `{ returnType: 'number' }` on the numeric path, unless the unit proof succeeds or every read of the record (`record.x`, `record['x']`, `record.?x`, `record[?'x']`, or a bare `x`) is one segment naming a declared field whose unit can be read and is not money. FROM `inferFormulaReturn('record.rollup * 0.9', fields)` → `{ returnType: 'number' }` TO → `{}`. The same holds for `100 / record.amount`, `record.amount % 3`, `record.amount * 1.0 + record.fee_eur * 1.0` (two currencies), `double(record.amount) * double(record.tax)`, an amount whose `currencyConfig` does not parse, a hop through a reference (`record.account.balance * 0.9`), a formula operand that declares no `returnType` (`record.subtotal * 0.2`), a name the field map does not declare (`record.unknown_field * 2`), the indexed spelling of an amount (`record['amount'] * 0.1`) and the optional spellings read through `orValue` (`record.?amount.orValue(0) * 0.1`); a bare optional (`record.?amount * 0.1`) never typed as a number and answered `{}` before and after. A call with no field map therefore answers `{}` for any numeric expression that reads the record (`inferFormulaReturn('record.amount * 0.1')` was `number`). So a `number` answer means "proved not money", and only that answer withdraws a declared `currency`.
  
  What still answers `number` is an expression over declared fields of readable non-money units: number, percent and other plain fields, a formula declaring a non-`currency` `returnType`, and a `count` roll-up whose `summaryOperations` is passed. A bare ratio of two amounts in one currency (`record.amount / record.tax`) types `dyn` and answers `{}`, as before. A caller that read the old `number` for these shapes should read the expression's CEL type (`inferExpressionType`) instead. In Studio, a new formula over such an amount is still stamped `number` from that CEL type.
  
  Widened: the published `FormulaSourceField` type gains one optional member, `summaryOperations` (a `summary` field's roll-up, as declared). A `count` roll-up is read as a plain number only when it is passed. A roll-up passed without `summaryOperations`, a `count` included, is read as possibly money, so an expression over it answers `{}`.
  
  The stamp still runs only after the author edits the expression; selecting a field writes nothing. The `returnType` description in `@objectstack/spec` now says the same: `currency` is stamped when the expression provably computes money and withdrawn for `number` when an edit leaves it a plain number, and a declared `percent` is kept under a money verdict.
- 6ee2a63: fix(formula): `inferFormulaReturn` answers `number` for a proven plain number whose CEL type is `dyn`, so Studio withdraws a stale `currency` on a field-over-field quantity edit
  
  Clause-②: no
  Metadata-protocol: none
  
  A field read is `dyn` to cel-js, so an operator over two field reads types `dyn`. `inferFormulaReturn` answered such an expression `{}` (unproven) even when its unit proof had read every operand as a declared number. Studio's formula inspector withdraws a declared `currency` only on a `number` answer, so an author who edited `record.amount * 0.1` into `record.quantity * record.hours` kept `returnType: 'currency'` and its `currencyConfig`, and the value was still drawn as money.
  
  FROM `inferFormulaReturn('record.quantity * record.hours', fields)` → `{}` TO → `{ returnType: 'number' }`, over a field map that declares both as plain numeric fields. The same holds for every expression the unit proof proves a plain number whose CEL type is `dyn`: `record.quantity / record.hours`, `record.quantity + record.hours`, `quantity * hours`, a ternary or `max` over two quantities, and a ratio of two amounts in one currency (`record.amount / record.tax`). Money over two field reads (`record.amount * record.quantity`) still answers `currency`. What the proof cannot follow still answers `{}`: a ratio across two currencies, anything divided by an amount, an amount times an amount, an operand whose unit cannot be read.
  
  A quantity read through a relationship (`record.account.employee_count * 2`) still answers `{}`: the related object's fields are not an input to `inferFormulaReturn`, so the leaf's unit cannot be read, and a declared `currency` is kept on that edit. The function's header now records this as an accepted limit.
  
  Nothing to migrate. A caller that read `{}` for these shapes as "keep the declaration" now gets `number`, which means proved not money.
- 0196476: fix(studio): a list condition built in Studio is the membership the validator prescribes for its site, so it no longer faults on a sparse action row or on a `previous` that is null on a create
  
  Clause-②: yes
  Metadata-protocol: none
  
  `@objectstack/formula` exports `listMembershipSource(read, member, contains, filterCompiled?)` and its `ListSubjectRead` type: the list-membership test for one site, unparenthesised. The `list-equality` refusal's rewrite is this text in parentheses. The Studio builders now take their spelling from the same place, for the two sites they write: `has(S) && S != null && V in S` (complement `!has(S) || S == null || !(V in S)`) for a `record.` or `previous.` read, and `S != null && V in S` for a bare name in a flow. The third arm, `S.contains(…)` where the condition compiles to a query filter (a sharing rule's `condition`), is the validator's alone: no Studio host tells the builder that a mount is filter-compiled, so the builders never write it (follow-up: objectstack-ai/objectstack#37847).
  
  The Studio condition builder and the flow edge's condition rows (`@object-ui/app-shell`) write membership through it. Before, both wrote `S != null && V in S` for every subject, and on an action's `visible` / `disabled` / `pressed`, whose row carries only the fields the list fetched, `record.labels != null` faults with "No such key" when `labels` is absent; on a create `previous` is null and `previous.labels != null` faults the same way. A bare name in a flow's start condition is written as before.
  
  A `record.` or `previous.` condition the builder stored in the old unguarded spelling opens in the raw CEL editor unchanged instead of as a row. Nothing else to migrate: rebuilding the row in the builder writes the guarded form.
- 0c6f679: fix(formula): a date ordered against a text field gets its own refusal code, `date-text-ordering`, with a sentence that says what the run does (#38959 item 4)
  
  Clause-②: yes
  Metadata-protocol: none
  
  **What changed.** `validateExpression` keeps refusing a date or datetime field ordered (`<`, `<=`, `>`, `>=`) against a text counterpart that is not a literal — a text field read directly or through a ternary, or text computed by `+`, `upper(…)`, `string(…)` or `isoDate(…)` (the #32595 verdict, unchanged) — at the same grade at every site: an error where the site declares its fault outcome (a fail-closed rule, an advisory rule, a record-triggered flow, a time-relative sweep of the typed object), a warning elsewhere (a formula field, a flow condition with no declared outcome, an unproven bare name). Until now it was served under the `type-mismatch*` code of the site, whose sentence says the field is "used against a number" and that "the expression faults". Neither is true: the runtime holds a date field as its text, so the comparison evaluates as a text comparison and does not fault. It is now served under one new code in the closed `EXPRESSION_REFUSAL_CODES` set, `date-text-ordering`, with params `operands`, `operator` and, when the counterpart is a field read, `reference`. Its sentence says that the comparison is answered by spelling, not by date, and prescribes `date(…)` to compare dates or `string(…)` on the date side to compare text on purpose.
  
  **The code move, for a consumer that matches the old code on this shape.** Where you matched `type-mismatch`, `type-mismatch-fail-closed`, `type-mismatch-fail-open`, `type-mismatch-run-fails`, `type-mismatch-sweep-run-fails` or `type-mismatch-run-may-fail` and the source orders a date field against text, the refusal now carries `date-text-ordering`; it arrives in `errors[]` or `warnings[]` exactly as the old one did. Add a catalogue row for `date-text-ordering`: its params carry no `held`. A real type mismatch (text or a boolean against a number, text against `today()`) keeps its `type-mismatch*` code. Where the same source also holds a date-text fault (`record.due_date > record.title && record.due_date - record.borrow_date > duration('1h')`), that fault's `date-text-arithmetic*` / `date-text-call*` error is the finding at every site, as it already was where the ordering was a warning; where the ordering was an error this moves the code from `type-mismatch*` to the date-text one, at the same grade.
  
  **`@objectstack/lint`.** A time-relative flow that sweeps another object than the one its conditions are typed against still gets its note saying why a condition's verdict is a warning there, when that warning is `date-text-ordering`, as it did when the same verdict was served as `type-mismatch-run-may-fail`.
- 170be52: Clause-②: no
  Metadata-protocol: none
  
  fix(formula): a date field's text now meets any Timestamp in an expression, not only one written as a direct call
  
  A date or date-time field's value is its text, and the evaluator coerces that text to its date when the other operand of `-`, `+` or an ordering is a Timestamp. It recognised a Timestamp only when it was written as a direct call such as `now()`. So these flow conditions validated clean and failed on every run, while `now() - record.picked_up_at > duration('1h')` evaluated:
  
  - `(record.status == 'open' ? now() : today()) - record.picked_up_at > duration('1h')`
  - `(now() + duration('1h')) - record.picked_up_at > duration('1h')`
  - `[now()][0] - record.picked_up_at > duration('1h')`
  
  The evaluator now reads the other operand's value when the expression does not name it a Timestamp, so all of these evaluate, on either side of the operator, under an ordering as under a subtraction. A ternary whose other branch is `null` evaluates on the rows its branch is a Timestamp and still fails where it is `null`. Text that is no date, and an operand that is no Timestamp, still fail as before. Validation already accepted every one of these spellings and is unchanged.
- cf90b4b: feat(formula): the field hand-lock verdict `fieldReadOnlyByHand` is exported from `@objectstack/formula`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  "May a person edit this field by hand, now?" was answered only in `@object-ui/core`, so a server that links `@objectstack/formula` and no UI package could not judge `uiReadonlyWhen` the way the console does. The verdict and the predicate evaluator it runs through now live in `@objectstack/formula`. `@object-ui/core` re-exports every name, so no console import changes and every answer stays the same.
  
  New exports of `@objectstack/formula`:
  
  - The verdict: `fieldReadOnlyByHand(def, record, { object, previous?, scope?, fieldContext? })`, `fieldStaticallyReadOnlyByHand`, `fieldHasConditionalHandLock`, `effectiveUiReadonlyWhen`, `fieldLockPredicates`, and the types `FieldHandLockDef`, `ObjectHandLockDef`, `FieldHandLockContext`. It covers the static locks (`readonly`, `uiReadonly`), the field's `readonlyWhen`, and the field's `uiReadonlyWhen` or else the object's `uiReadonlyWhen`. The predicates are judged over the record, with the stored row bound as `previous`. A `uiReadonlyWhen` that cannot be evaluated locks the field. A `readonlyWhen` that cannot be evaluated leaves it open, because the server drops that write.
  - `resolveFieldLockState(rules, record, statics, previous?, scope?, fieldContext?)` with the type `FieldLockFaults`. This is the lock half of `@object-ui/core`'s `resolveFieldRuleState`, which now calls it. It returns `{ readonly, faults }`.
  - The field-rule predicate evaluator: `evalFieldPredicate`, `isBlankPredicateText`, `isUnevaluablePredicate`, `UNEVALUABLE_PREDICATE_REASON`, and the types `FieldRulePredicate` and `FieldPredicateDiagnostic`.
  - The acting-subject binding that `current_user.can(...)` and `current_user.hasCapability(...)` read: `bindSubjectPermissions`, `subjectPermissionsOf`, `bindSubjectCapabilities`, `subjectCapabilitiesOf`, `SUBJECT_PERMISSIONS` and `SUBJECT_CAPABILITIES`. The symbol keys keep their `@object-ui/core:` registry names, so a subject bound by an older console copy is still read.
  
  A predicate that cannot be evaluated still logs one `console.warn` per predicate text, with the same `[object-ui]` wording, now from `@objectstack/formula`.
- ad4984f: fix: runtime messages and help text name the Setup path Setup shows
  
  Clause-②: no
  Metadata-protocol: none
  
  Who sees it: an author reading a refusal or a lint finding, and an administrator reading a boot banner, a sign-in error or a field's help text. Setup was regrouped, and these messages still sent the reader to paths that no longer exist. Each now names the group and entry Setup shows:
  
  - **File storage** (`@objectstack/spec` stack-key guidance for a top-level `storage` key, the `os serve` local-driver warning): Setup → Audit & Data → File Storage, was Setup → Settings → Storage.
  - **SMS provider** (`@objectstack/spec` `sms` description, the phone-code refusal in `@objectstack/plugin-auth`): Setup → Notifications → SMS Channel, was Setup → Settings → SMS Delivery.
  - **Default currency** (`@objectstack/formula` template refusal, `@objectstack/objectql` validation-message warning): Setup → Company Settings → Language & Region, was Setup → Localization.
  - **API key lifetime** (help text on the API key and user expiry fields in `@objectstack/platform-objects`): Setup → Login & Security → Sign-in Methods → API keys, was Setup → Authentication → API keys.
  - **Membership policy** (the `@objectstack/organizations` boot refusal): Setup → Login & Security → Sign-in Methods → Membership, was Setup → Authentication → Membership.
  - **Connector credentials** (the `@objectstack/lint` stdio-credential finding, the `@objectstack/driver-odata` README): Setup → Integrations & Developer → Connector Credentials, was Setup → Connector credentials.
  
  Only message text changes; no accepted value, code or status moves.
- 1d3472c: fix(plugin-auth): a sign-up audience domain list or permission set saved alone under a declared posture that does not read it logs that it is ignored again
  
  Clause-②: no
  Metadata-protocol: none
  
  Who sees it: an operator of a deployment that declares its sign-up audience in stack config (`open` or `invite_only`) and then stores only the allowed email domain list (or, under `invite_only`, only the self-registration permission set), through Setup or an `OS_AUTH_*` override, without a posture.
  
  - **Before:** the stored value was left out of the running audience with no log line, so nothing said that no domain wall stands.
  - **Now:** the server logs one `error` line, `[auth] audience settings IGNORED`, naming the stored key and the declared posture that does not read it. The running audience is unchanged. A posture saved beside it logs nothing, as before (closing the wall leaves the hidden field's text behind on purpose).
  
  Also in this release, prose only, no behaviour change: the `auth` settings page comments and plugin-auth's declared-defaults notes state the current rule (a sibling runs under the stored posture, else the declared one). `@objectstack/formula`'s hand-lock TSDoc and the `describe_object` notes in `@objectstack/mcp` and `@objectstack/runtime` no longer say that the in-app AI assistant ignores the hand lock: it binds a person at the console and through the in-app assistant acting for one, while REST, import, action, flow and MCP agent writes still set the field, judged by the object's validations.
- Updated dependencies [2fa5aec]
- Updated dependencies [18cba2c]
- Updated dependencies [1a55571]
- Updated dependencies [c7478b3]
- Updated dependencies [0296d97]
- Updated dependencies [8236d9b]
- Updated dependencies [1d28405]
- Updated dependencies [b02484e]
- Updated dependencies [7a3f86c]
- Updated dependencies [80ff391]
- Updated dependencies [52a2398]
- Updated dependencies [b503291]
- Updated dependencies [f38a3ca]
- Updated dependencies [1cbcf46]
- Updated dependencies [1c05546]
- Updated dependencies [38f702c]
- Updated dependencies [42b4d09]
- Updated dependencies [22e1089]
- Updated dependencies [4ffe9d3]
- Updated dependencies [e606bab]
- Updated dependencies [9670e99]
- Updated dependencies [8455490]
- Updated dependencies [c2a3e61]
- Updated dependencies [b38e133]
- Updated dependencies [34f7078]
- Updated dependencies [f796089]
- Updated dependencies [8f49499]
- Updated dependencies [b68f9ae]
- Updated dependencies [2e9e1ac]
- Updated dependencies [8e46424]
- Updated dependencies [f4dbcc2]
- Updated dependencies [9c29d73]
- Updated dependencies [4d5cfa9]
- Updated dependencies [0739dee]
- Updated dependencies [0b539b6]
- Updated dependencies [bb76b8c]
- Updated dependencies [89364b4]
- Updated dependencies [dfc6bbf]
- Updated dependencies [97b9d1e]
- Updated dependencies [0f29688]
- Updated dependencies [5ecf937]
- Updated dependencies [2df9691]
- Updated dependencies [f19e6c6]
- Updated dependencies [feb9b79]
- Updated dependencies [b7d2474]
- Updated dependencies [50f85e9]
- Updated dependencies [c0716ed]
- Updated dependencies [7bd5d28]
- Updated dependencies [cf4d9b2]
- Updated dependencies [d9bc148]
- Updated dependencies [9062756]
- Updated dependencies [c42a045]
- Updated dependencies [d33183a]
- Updated dependencies [d578952]
- Updated dependencies [cdb327f]
- Updated dependencies [6ffa816]
- Updated dependencies [09ba0c7]
- Updated dependencies [b863d2b]
- Updated dependencies [e75a528]
- Updated dependencies [5dd856f]
- Updated dependencies [5dd856f]
- Updated dependencies [be2df75]
- Updated dependencies [61722e9]
- Updated dependencies [f6902e9]
- Updated dependencies [df81f4c]
- Updated dependencies [ed906d5]
- Updated dependencies [e6fa510]
- Updated dependencies [99ece3c]
- Updated dependencies [2495486]
- Updated dependencies [16a96ac]
- Updated dependencies [f4de1de]
- Updated dependencies [53c9575]
- Updated dependencies [7411f9b]
- Updated dependencies [e114324]
- Updated dependencies [f71d488]
- Updated dependencies [f44758b]
- Updated dependencies [f7b172f]
- Updated dependencies [a0b01fa]
- Updated dependencies [5d2ce34]
- Updated dependencies [ab04434]
- Updated dependencies [59392ed]
- Updated dependencies [74a15cb]
- Updated dependencies [c99156e]
- Updated dependencies [c8e9bec]
- Updated dependencies [7ee7a61]
- Updated dependencies [9b6db73]
- Updated dependencies [f98f18c]
- Updated dependencies [401eb44]
- Updated dependencies [29f1280]
- Updated dependencies [eb7ad70]
- Updated dependencies [de25d58]
- Updated dependencies [fe19096]
- Updated dependencies [4fb7169]
- Updated dependencies [d953558]
- Updated dependencies [af566c2]
- Updated dependencies [81f2ff8]
- Updated dependencies [cedc094]
- Updated dependencies [bb1c55d]
- Updated dependencies [d7c257e]
- Updated dependencies [40e22f1]
- Updated dependencies [5dbcc02]
- Updated dependencies [bc9ace2]
- Updated dependencies [d6be99d]
- Updated dependencies [0a1b69c]
- Updated dependencies [2e07e61]
- Updated dependencies [643fe3b]
- Updated dependencies [0a3dd40]
- Updated dependencies [6b51822]
- Updated dependencies [f3c9d42]
- Updated dependencies [8df7bf2]
- Updated dependencies [170ca48]
- Updated dependencies [d33bf5a]
- Updated dependencies [ad3d04f]
- Updated dependencies [236c804]
- Updated dependencies [c261a7c]
- Updated dependencies [58570d8]
- Updated dependencies [f548bdc]
- Updated dependencies [e72f2aa]
- Updated dependencies [f2a990b]
- Updated dependencies [a23164e]
- Updated dependencies [8c5a81e]
- Updated dependencies [81c68b3]
- Updated dependencies [6db1dc2]
- Updated dependencies [78437e2]
- Updated dependencies [751e839]
- Updated dependencies [ed4d322]
- Updated dependencies [eb683b8]
- Updated dependencies [c06dac7]
- Updated dependencies [0628e08]
- Updated dependencies [b7fe94a]
- Updated dependencies [0b2118f]
- Updated dependencies [ad65d82]
- Updated dependencies [cb5a975]
- Updated dependencies [92e0475]
- Updated dependencies [ad92dfd]
- Updated dependencies [bb89b2d]
- Updated dependencies [8da2b7e]
- Updated dependencies [7c9b22b]
- Updated dependencies [9742142]
- Updated dependencies [f3a8a13]
- Updated dependencies [543585d]
- Updated dependencies [70194ff]
- Updated dependencies [0002eaf]
- Updated dependencies [7a5ae65]
- Updated dependencies [70d07fd]
- Updated dependencies [73f2cf4]
- Updated dependencies [60e79ed]
- Updated dependencies [561fe12]
- Updated dependencies [595844b]
- Updated dependencies [f722411]
- Updated dependencies [28588d0]
- Updated dependencies [3b58921]
- Updated dependencies [c45dd80]
- Updated dependencies [48c5484]
- Updated dependencies [cb2d6aa]
- Updated dependencies [d463c46]
- Updated dependencies [7501d0c]
- Updated dependencies [58b513a]
- Updated dependencies [acf3b33]
- Updated dependencies [45ef94e]
- Updated dependencies [573a376]
- Updated dependencies [cbc06ff]
- Updated dependencies [8f141a2]
- Updated dependencies [d24e4ab]
- Updated dependencies [f66340a]
- Updated dependencies [fed637c]
- Updated dependencies [4997cae]
- Updated dependencies [7e1b2b9]
- Updated dependencies [37c9ccb]
- Updated dependencies [7a7ab47]
- Updated dependencies [c23e556]
- Updated dependencies [08f4bad]
- Updated dependencies [c3a4a30]
- Updated dependencies [70f454a]
- Updated dependencies [8644ce7]
- Updated dependencies [8aecf6d]
- Updated dependencies [b4c99b8]
- Updated dependencies [8ddadc1]
- Updated dependencies [a03bc4e]
- Updated dependencies [a56e1da]
- Updated dependencies [27ee984]
- Updated dependencies [1f1cd21]
- Updated dependencies [b1c41e5]
- Updated dependencies [ea1b70a]
- Updated dependencies [10321fa]
- Updated dependencies [021524c]
- Updated dependencies [129e637]
- Updated dependencies [13f5466]
- Updated dependencies [ff6f976]
- Updated dependencies [00aa574]
- Updated dependencies [d95d34f]
- Updated dependencies [76eea0f]
- Updated dependencies [84b1e0c]
- Updated dependencies [151e812]
- Updated dependencies [6210a08]
- Updated dependencies [81c1ae9]
- Updated dependencies [51b67f1]
- Updated dependencies [66452df]
- Updated dependencies [4f9a3f8]
- Updated dependencies [1cda7ea]
- Updated dependencies [43ae80e]
- Updated dependencies [5078f2f]
- Updated dependencies [01967c3]
- Updated dependencies [5078f2f]
- Updated dependencies [8b1841f]
- Updated dependencies [012f0a1]
- Updated dependencies [dedc16c]
- Updated dependencies [227e952]
- Updated dependencies [422df61]
- Updated dependencies [06c1f54]
- Updated dependencies [489d9fe]
- Updated dependencies [c349576]
- Updated dependencies [c063734]
- Updated dependencies [0439a04]
- Updated dependencies [5bf7242]
- Updated dependencies [f92d271]
- Updated dependencies [adb65d1]
- Updated dependencies [adb65d1]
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
- Updated dependencies [2a6f26a]
- Updated dependencies [ddd5941]
- Updated dependencies [b7dee0e]
- Updated dependencies [68250f6]
- Updated dependencies [fd462c5]
- Updated dependencies [d15e439]
- Updated dependencies [6831e04]
- Updated dependencies [efaafe3]
- Updated dependencies [875ae40]
- Updated dependencies [1de73c0]
- Updated dependencies [da50177]
- Updated dependencies [fe0473d]
- Updated dependencies [7e9c50c]
- Updated dependencies [6f82fd0]
- Updated dependencies [5cf9941]
- Updated dependencies [204356a]
- Updated dependencies [59571b2]
- Updated dependencies [c94191d]
- Updated dependencies [ebac615]
- Updated dependencies [d58bf7a]
- Updated dependencies [dbe0716]
- Updated dependencies [3550665]
- Updated dependencies [98b17fe]
- Updated dependencies [148c6eb]
- Updated dependencies [bebc2cf]
- Updated dependencies [8d60333]
- Updated dependencies [db46566]
- Updated dependencies [0a71cde]
- Updated dependencies [c279520]
- Updated dependencies [038ccf5]
- Updated dependencies [2776e88]
- Updated dependencies [c3da753]
- Updated dependencies [9a65a48]
- Updated dependencies [9b99640]
- Updated dependencies [712df42]
- Updated dependencies [33a0d4f]
- Updated dependencies [083e040]
- Updated dependencies [579b857]
- Updated dependencies [50b4bf8]
- Updated dependencies [91875c7]
- Updated dependencies [1bc265f]
- Updated dependencies [39fafc0]
- Updated dependencies [ee2ffca]
- Updated dependencies [b1490f2]
- Updated dependencies [44ccf94]
- Updated dependencies [1dbf19a]
- Updated dependencies [7d6742a]
- Updated dependencies [14badad]
- Updated dependencies [f4d6bc5]
- Updated dependencies [3e87d7b]
- Updated dependencies [f07d63a]
- Updated dependencies [709a087]
- Updated dependencies [fd9ac00]
- Updated dependencies [54dc93a]
- Updated dependencies [3c53b85]
- Updated dependencies [56c9cae]
- Updated dependencies [5df10ec]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [7b68db9]
- Updated dependencies [c826e8a]
- Updated dependencies [8fbae19]
- Updated dependencies [d2caaec]
- Updated dependencies [319b06f]
- Updated dependencies [b620c4b]
- Updated dependencies [7870900]
- Updated dependencies [3ffa92d]
- Updated dependencies [0b87f12]
- Updated dependencies [2db5c6c]
- Updated dependencies [9609c13]
- Updated dependencies [cd10d6a]
- Updated dependencies [da08375]
- Updated dependencies [b316afa]
- Updated dependencies [8b47659]
- Updated dependencies [86ce7a3]
- Updated dependencies [d769237]
- Updated dependencies [49c09ed]
- Updated dependencies [fea0712]
- Updated dependencies [9cbb41b]
- Updated dependencies [08a1a89]
- Updated dependencies [8db60b1]
- Updated dependencies [f9c6f92]
- Updated dependencies [a145e24]
- Updated dependencies [d59478f]
- Updated dependencies [6e2a8f2]
- Updated dependencies [a7f7f3f]
- Updated dependencies [34daac1]
- Updated dependencies [03f39cc]
- Updated dependencies [898b056]
- Updated dependencies [9da8804]
- Updated dependencies [cf4d9b2]
- Updated dependencies [216524a]
- Updated dependencies [c665d05]
- Updated dependencies [d95948d]
- Updated dependencies [d994002]
- Updated dependencies [7971d24]
- Updated dependencies [a549983]
- Updated dependencies [ba2d960]
- Updated dependencies [945334e]
- Updated dependencies [4fd11b9]
- Updated dependencies [b29b77a]
- Updated dependencies [f4d02e6]
- Updated dependencies [f19ee34]
- Updated dependencies [91fc398]
- Updated dependencies [c1fb1fe]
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
- Updated dependencies [9e0ca91]
- Updated dependencies [3872243]
- Updated dependencies [147f389]
- Updated dependencies [d7d4605]
- Updated dependencies [c8b1dbb]
- Updated dependencies [f950e92]
- Updated dependencies [fc198b2]
- Updated dependencies [44d0f88]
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
- Updated dependencies [d78a817]
- Updated dependencies [4374517]
- Updated dependencies [fb32a1c]
- Updated dependencies [84d209d]
- Updated dependencies [77d1564]
- Updated dependencies [1a3eb7f]
- Updated dependencies [1fe9c62]
- Updated dependencies [93e0354]
- Updated dependencies [3dfffef]
- Updated dependencies [cef9a80]
- Updated dependencies [f7c791f]
- Updated dependencies [0c45d66]
- Updated dependencies [c19307a]
- Updated dependencies [b706ec6]
- Updated dependencies [1f95c61]
- Updated dependencies [1e0063f]
- Updated dependencies [1536c07]
- Updated dependencies [08255e0]
- Updated dependencies [93a189f]
- Updated dependencies [69061e8]
- Updated dependencies [1a66d75]
- Updated dependencies [2b06762]
- Updated dependencies [f32b7d6]
- Updated dependencies [724b369]
- Updated dependencies [c9ea363]
- Updated dependencies [8c023b2]
- Updated dependencies [d07ece7]
- Updated dependencies [c99c8a5]
- Updated dependencies [ad4984f]
- Updated dependencies [5c00c57]
- Updated dependencies [f00ab66]
- Updated dependencies [eb947b6]
- Updated dependencies [bb2c500]
- Updated dependencies [5c2a41a]
- Updated dependencies [79d7153]
- Updated dependencies [726956e]
- Updated dependencies [526d87e]
- Updated dependencies [8f241d4]
- Updated dependencies [d6508b1]
- Updated dependencies [3c0e8b4]
- Updated dependencies [5f55f96]
- Updated dependencies [54e71e9]
- Updated dependencies [3e83ef2]
- Updated dependencies [42bf4c9]
- Updated dependencies [c8bfac1]
- Updated dependencies [259cc46]
- Updated dependencies [ec3df88]
- Updated dependencies [14de0ff]
- Updated dependencies [6e07cd8]
- Updated dependencies [458575c]
- Updated dependencies [fcdb79d]
- Updated dependencies [8fdb82a]
- Updated dependencies [2475dac]
- Updated dependencies [b88d069]
- Updated dependencies [ef4e8c5]
- Updated dependencies [c9a2c40]
- Updated dependencies [2affdcd]
- Updated dependencies [8b98deb]
- Updated dependencies [40bc109]
- Updated dependencies [aa37e2d]
- Updated dependencies [2f640d9]
- Updated dependencies [b9be251]
- Updated dependencies [ec852d7]
- Updated dependencies [ac67006]
- Updated dependencies [478d982]
- Updated dependencies [c385d91]
- Updated dependencies [e5d395d]
- Updated dependencies [860fa47]
- Updated dependencies [01503f8]
- Updated dependencies [95469b0]
- Updated dependencies [eb7cce2]
- Updated dependencies [5d570e0]
- Updated dependencies [784e769]
- Updated dependencies [1602a49]
- Updated dependencies [cf323ff]
- Updated dependencies [af29db1]
- Updated dependencies [40b59f0]
- Updated dependencies [03e32b3]
- Updated dependencies [33a4274]
- Updated dependencies [b82e007]
- Updated dependencies [04a5aaf]
- Updated dependencies [5c80f89]
- Updated dependencies [00347b5]
- Updated dependencies [2c9ddde]
- Updated dependencies [b5b76c3]
- Updated dependencies [92fef93]
- Updated dependencies [7692477]
- Updated dependencies [1fa1195]
- Updated dependencies [bc3a0ac]
- Updated dependencies [a071255]
- Updated dependencies [01e2725]
- Updated dependencies [a5e49ac]
- Updated dependencies [5d8d69d]
- Updated dependencies [66c854d]
- Updated dependencies [4a1e898]
- Updated dependencies [793e077]
- Updated dependencies [98a4b0c]
- Updated dependencies [372ce7c]
- Updated dependencies [398a798]
- Updated dependencies [57357ab]
- Updated dependencies [69dd4b0]
- Updated dependencies [fd06b7a]
- Updated dependencies [69dd4b0]
- Updated dependencies [babd660]
- Updated dependencies [7d50dc8]
- Updated dependencies [595e9cb]
- Updated dependencies [20d025f]
- Updated dependencies [64b278e]
- Updated dependencies [695b9db]
- Updated dependencies [dabe860]
- Updated dependencies [5a0bb8d]
- Updated dependencies [d5be690]
- Updated dependencies [d280de9]
- Updated dependencies [f9dd033]
- Updated dependencies [6296909]
- Updated dependencies [660e7cd]
  - @objectstack/spec@19.0.0

## 18.6.0

### Minor Changes

- 12b69e1: feat(formula): `rmbUpper(amount)` writes an amount in Chinese capital numerals (人民币大写) for printed quotes, contracts and invoices
  
  Clause-②: yes (widening) — a new CEL stdlib function, `rmbUpper(dyn): string`, registered by `registerStdLib` and advertised in `CEL_STDLIB_FUNCTIONS`; an expression that calls it was refused as an unknown function before, and nothing that worked before is refused or changes value.
  Metadata-protocol: added — a formula, predicate or flow value may now call `rmbUpper(...)`.
  Skills-docs: updated here — `skills/objectstack-formula/SKILL.md` lists it in the stdlib Numbers table, and `content/docs/data-modeling/formulas.mdx` adds the catalog row and an "Amount in Chinese capitals" cookbook entry.
  
  `rmbUpper(245000)` is `贰拾肆万伍仟元整` and `rmbUpper(10500.5)` is `壹万零伍佰元伍角`. A formula field reads it as text:
  
  ```ts
  Field.formula({ label: '大写金额', returnType: 'text', expression: 'rmbUpper(record.total_amount)' })
  ```
  
  - The amount is rounded once to 分, half away from zero, on the exact decimal it spells, so `1.005` is `壹元零壹分` and binary floating point never decides a cent.
  - One `零` stands for each run of zeros (`壹仟零伍元整`, `壹万零伍佰元整`, `壹亿零壹元整`), a ten is `壹拾`, the 万 and 亿 groups follow the usual rules, and the count of 亿 above 亿 is written with 万 (`壹拾万零壹亿元整`).
  - A whole amount ends in `整`; a 分 with no 角 writes `零` for the 角 (`壹元零伍分`); an amount under one yuan is its 角 and 分 alone (`伍角`).
  - `0` is `零元整`, a negative amount is prefixed `负`, and `null` reads `''`, so an empty total prints an empty line.
  - A number, a currency field and decimal text (`'245000.00'`) are read. Text that spells no number, a boolean or a list, and an amount of 10^16 yuan or more, is a runtime error rather than some text.
- d4e4dfb: fix(formula): `label()` over a multi-select reads each selected option's label, joined with `, `
  
  Clause-②: no
  Metadata-protocol: semantic
  
  A formula `label(record.<field>)` over a `multiple: true` select used to fault on every non-empty selection, so the formula field read null in every view (the engine logged "renders ONE option value … holds a list of values"), while `os validate` and `os lint --strict` passed it.
  
  It now reads the label of each selected value in the reader's language, in the order the record stores the values, joined with `, `: a record holding `['no_sales_price', 'no_customer']` reads `无销售价, 无客户` to a `zh-CN` reader and `No sales price, No customer` to an `en-US` one. A one-value selection reads that one label. An empty selection or an empty field reads `''`, as before. A listed value no option declares reads as stored, as a single value does.
  
  This is the rule a mail template's `option` hole already prints a multi-select by; both now go through one shared helper, so the two cannot drift. A single select reads exactly as before. Nothing to migrate: a formula that read null now reads text.
- 22bf910: fix(formula)!: the authoring gate refuses `timestamp()` over a date-only field, which faults on every row, and names the `isoDate(addDays(…))` shift
  
  Clause-②: yes (narrowing) — narrowed: the author-time gate (`os validate`, `os build`, `os lint`, the object save door and the flow publish door, wherever an expression is judged with the object's field types) refuses `timestamp(<date field>)`, alone or inside `+ duration(…)` arithmetic, which it accepted before. Widened: the published `ExpressionRefusalParams` type gains one optional param, `shift`, on the `date-text-call*` codes, present exactly when the message carries the new shift clause. No new refusal code.
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered formula-timestamp-date-only-refused -->
  
  **BREAKING** accept-set narrowing at the authoring type-soundness gate (`@objectstack/formula` `validateExpression`), shipped as `minor`. `timestamp(s)` is CEL's string overload, so the gate's date-text check, which declares a date field as the text the runtime holds, passed `timestamp(record.borrow_date)`. The runtime holds a `date` field as its `YYYY-MM-DD` text, and `timestamp()` parses only a full ISO-8601 instant: the evaluator answers `timestamp() requires a string in ISO 8601 format` on every record with a value (and finds no overload for `timestamp(null)` on every record without one). A formula read `null`; a flow condition failed the run; a fail-closed rule refused the write.
  
  - **The verdict.** The existing `date-text-call` code (and its `-run-fails`, `-run-may-fail`, `-fail-closed` and `-fail-open` arms) now names `timestamp(<date field>)`, with `date(<field>)` as the parse in place of the call and a new sentence naming the whole-day shift that keeps the result a date: `isoDate(addDays(<field>, N))`.
  - **Not refused.** `timestamp()` over a `datetime` field, whose text is an ISO-8601 instant that `timestamp()` parses, and `timestamp()` over a literal.
  - **Where it is judged.** Every site the gate types with the object's field types: formula fields, validation rules, field rule predicates, and flow start, edge and `decision` conditions. A flow's value envelope (`assignment` values, `create_record` / `update_record` field values) is judged without field types, as before, so this verdict does not reach it.
  - **`@objectstack/spec`.** The upgrade guide entry `formula-timestamp-date-only-refused` (a semantic migration: the shift in days is the author's, and the refused expression never produced a value to preserve).
  
  ## FROM → TO
  
  | FROM | TO |
  |:---|:---|
  | `isoDate(timestamp(record.borrow_date) + duration('168h'))` | `isoDate(addDays(record.borrow_date, 7))` |
  | `timestamp(record.borrow_date)` | `date(record.borrow_date)` |
  
  One-line fix: shift a date field by whole days with `isoDate(addDays(record.<date field>, N))`, never `timestamp(record.<date field>) + duration(…)`.
- 1538596: fix(lint,service-automation): a flow value envelope is typed for the date-text verdicts, so `timestamp(record.<date field>)` in an `update_record` / `create_record` field or an `assignment` value is refused at `os validate` and at `registerFlow`
  
  Clause-②: yes (narrowing) — narrowed: a flow value envelope that registered and published now refuses at `os validate` and at `registerFlow`; owes the contract-review-tier review before the queue, and Tier H via the seat. Widened: the published `ExprSchemaHint` type gains one optional key, `flowValueEnvelope`.
  Metadata-protocol: narrowed
  Skills-docs: none — no published skill teaches a flow value envelope over a date field; `skills/objectstack-formula/SKILL.md` already states the `timestamp()` / `date-text-call` rule without naming a site, so it now holds for value envelopes as written
  
  <!-- adr-0087: not-required (already-registered formula-timestamp-date-only-refused, formula-date-text-call-refused, formula-date-subtraction-refused) The three semantic entries already carry these verdicts, their codes and their rewrites to the upgrade guide; this change lets the same verdicts reach one more site, a flow value envelope, with the same rewrite, and rewrites each entry's surface in this PR to name that site, its scope (a record-triggered flow or a time-relative sweep of the typed object that rebinds neither record nor previous itself) and its consequence (a stored flow carrying one fails to register at boot on an engine with the object-schema resolver wired until rewritten), and adds to each entry's acceptance criteria how an upgrading operator confirms a stored flow is clear (no failed to register flow warning at boot, and no registerFlow TODO from POST /api/v1/meta/_migrate-stored on the running server; the CLI's os migrate meta --stored boots automation inert, with no object-schema resolver, so it types no value envelope and cannot show it). No id is added, no key is added, removed or re-shaped, and nothing an author wrote is rewritten. -->
  
  The upgrade-guide half of the narrowing (#34661) is completed by this PR: the three ADR-0087 entries above now name the flow value envelope in their `surface`.
  
  **BREAKING** accept-set narrowing, shipped as `minor`. A flow's value envelope (`assignment` `assignments.*`, `create_record` / `update_record` `fields.*`) was validated without field types, so the date-text verdicts never reached it. `isoDate(timestamp(record.borrow_date) + duration('168h'))` written into an `update_record` field passed `os validate`, registered, and failed every run: the runtime holds a `date` field as its `YYYY-MM-DD` text, and `timestamp()` parses only a full ISO-8601 instant.
  
  - **The verdicts.** The envelope is now typed with the object the flow's run binds as `record` (the start node's `objectName`; a time-relative flow's swept object) — on a record-triggered flow, or a time-relative sweep of the typed object, that rebinds neither root the typing reads (no declared variable, node id, output / iterator / index / error variable or `assignment` target named `record`; no node id, output / iterator / index / error variable or `assignment` target named `previous` — the run's seed sets `previous` over a declared variable of that name) — for the date-text family alone: `date-text-call-run-may-fail` and `date-text-arithmetic-run-may-fail`, over `record.<field>` / `previous.<field>` reads. `timestamp(record.<date field>)`, alone or inside `+ duration(…)`, is refused with the shift `isoDate(addDays(record.<date field>, N))`; so are a `date` / `datetime` field handed straight to a timestamp-only call (`isoDate(record.picked_up_at)`) and arithmetic on its text (`record.borrow_date - duration('24h')`).
  - **Where.** `@objectstack/lint` `validateStackExpressions` (`os validate`, `os build`, the flow publish door) reports an `error` at the slot. `@objectstack/service-automation` `registerFlow` throws it when an object-schema resolver is wired, and the stored pass (`canonicalizeStoredFlow`) lists it at the slot. The two doors judge the same set of flows. A flow stored with such an envelope stops registering at boot until it is rewritten.
  - **Not refused.** Any envelope of a flow whose `record` is not proven to be the typed object's row: an inbound hook (`api`), a schedule, a flow with no trigger (started by hand or by a parent's `subflow` / `map`), a sweep of another object, and a record-triggered flow that declares or assigns its own `record` variable, or assigns or outputs its own `previous` — judged untyped, as before. `timestamp()` over a `datetime` field. A bare field name in an envelope, and an expression reading `input`: neither door can prove what the run binds there. Every other type verdict (`type-mismatch*`, `date-arithmetic*`, `date-duration-value`) and field existence stay out of value envelopes, as before. The run-time evaluator is unchanged.
  - **`@objectstack/formula`.** `ExprSchemaHint` gains the optional `flowValueEnvelope` key that both doors pass.
  - **`@objectstack/spec`.** The ADR-0087 entries `formula-timestamp-date-only-refused`, `formula-date-text-call-refused` and `formula-date-subtraction-refused` name the flow value envelope in their `surface` (for the subtraction entry, its first two shapes; the formula-only duration value stays out of envelopes). Text only: no id, key or shape changes.
  
  ## FROM → TO
  
  | FROM | TO |
  |:---|:---|
  | `isoDate(timestamp(record.borrow_date) + duration('168h'))` | `isoDate(addDays(record.borrow_date, 7))` |
  | `timestamp(record.borrow_date)` | `date(record.borrow_date)` |
  | `isoDate(record.picked_up_at)` | `isoDate(date(record.picked_up_at))` |
  
  One-line fix: in a flow value envelope, shift a date field by whole days with `isoDate(addDays(record.<date field>, N))`, never `timestamp(record.<date field>) + duration(…)`.

### Patch Changes

- b846710: perf(formula): the expression type checks build each typed check environment once per input, not once per call
  
  Clause-②: no
  Metadata-protocol: none
  
  The type checks behind the authoring rules (`firstTypeMismatch`, `firstDateTextVerdict` and `firstDateTextCall`) built a new typed CEL environment on every call. Each build clones cel-js's registry and registers the whole stdlib again. The runtime authoring gate runs these checks over every expression in the stack each time a metadata item is published, so the cost grows with the size of the stack, not with the size of the item.
  
  Measured on the showcase: one object publish built 903 environments for 97 distinct inputs. That was about 0.5 s of the publish request on an idle machine. The publish request now takes about 1.0 to 1.3 s on an idle machine, down from 1.6 to 1.8 s.
  
  The environments are now kept per input (scope, date typing and field types), up to 512, least recently used first. The checks only parse and type-check against these environments, so a shared one gives the same verdicts as a fresh one. Nothing changes in what the checks report.
- ad7331a: fix(formula): decimal text is judged against the number range before it is scaled
  
  Clause-②: no
  Metadata-protocol: none
  
  `toScaledDecimal` now judges decimal text against the number range before it scales it, the way the same value is judged as a number:
  
  - Text whose number is not finite (`'1e400'`, `'1.8e308'`) spells no decimal and reads `undefined`, as a non-finite number already did.
  - Text whose number is zero because it is below the smallest number (`'1e-400'`) reads as zero, as that number already did.
  - A zero is never scaled by its exponent; one written with an exponent below the smallest number's (`'0e-325'`) reads as plain zero.
  
  Inside the range every digit is still kept exactly, numbers and bigints are read as before, and `divideToPlaces` and `formatScaledDecimal` are unchanged. The home-amount projection treats an amount that spells no decimal as before: it leaves the value to the record validator, which refuses a non-finite number as `invalid_number`.
- Updated dependencies [e53e02e]
- Updated dependencies [1f923d7]
- Updated dependencies [64c4285]
- Updated dependencies [b1efa37]
- Updated dependencies [84e6bbb]
- Updated dependencies [69783b7]
- Updated dependencies [bb17350]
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
- Updated dependencies [63e47fe]
- Updated dependencies [b005638]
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
- Updated dependencies [6091b64]
- Updated dependencies [61ded62]
- Updated dependencies [75ab117]
- Updated dependencies [071323e]
- Updated dependencies [41ff7c3]
- Updated dependencies [aab8b31]
- Updated dependencies [e0670b9]
- Updated dependencies [50d655f]
- Updated dependencies [3a08833]
- Updated dependencies [0e2e4f5]
- Updated dependencies [bef80d3]
- Updated dependencies [e0670b9]
- Updated dependencies [9e6fee1]
- Updated dependencies [52ec26f]
- Updated dependencies [c2cabce]
- Updated dependencies [6fb3d0c]
- Updated dependencies [2c296cf]
- Updated dependencies [fa9d695]
- Updated dependencies [d9c4b62]
- Updated dependencies [8c6ddc5]
- Updated dependencies [1bf90a0]
- Updated dependencies [27c0b20]
- Updated dependencies [842637a]
- Updated dependencies [227ae36]
- Updated dependencies [1177058]
- Updated dependencies [22bf910]
- Updated dependencies [371e5f1]
- Updated dependencies [11e0441]
- Updated dependencies [f23c71e]
- Updated dependencies [4240719]
- Updated dependencies [6302c2c]
- Updated dependencies [7b3e955]
- Updated dependencies [066177b]
- Updated dependencies [ddab49d]
- Updated dependencies [1538596]
- Updated dependencies [21d84a8]
- Updated dependencies [4fb8790]
- Updated dependencies [a1082f3]
- Updated dependencies [f02f4f6]
- Updated dependencies [e61af97]
- Updated dependencies [758bbe7]
- Updated dependencies [99bd220]
- Updated dependencies [13057ce]
- Updated dependencies [a8aa6ab]
- Updated dependencies [9cf74ae]
- Updated dependencies [6c1f9b3]
- Updated dependencies [b633afe]
- Updated dependencies [aa0fde3]
- Updated dependencies [743308b]
- Updated dependencies [2487242]
- Updated dependencies [92a5cac]
- Updated dependencies [d4b2a75]
- Updated dependencies [ad9b74b]
- Updated dependencies [e2a4c66]
- Updated dependencies [c37e47a]
- Updated dependencies [a6c2b83]
- Updated dependencies [1354d2a]
- Updated dependencies [a2bb7d5]
  - @objectstack/spec@18.6.0

## 18.5.0

### Minor Changes

- 6482c08: fix(objectql): a formula that reads another formula field reads its computed value; a cycle of formulas is refused where it is authored (#33100)
  
  Clause-②: no (narrowing) — `os build`, `os validate` and the object save and publish door refuse a `formula` field that reads its own value, itself or through the formulas it reads, where they accepted it. First-party: a source scan of `examples/**`, `packages/**` and HotCRM finds no formula reading another formula, so no first-party stack moves.
  Metadata-protocol: narrowed
  Skills-docs: none — `skills/objectstack-formula` teaches no rule about one formula reading another; `content/docs/data-modeling/formulas.mdx` already said not to create circular references and now says they are refused.
  
  <!-- adr-0087: registered formula-cycle-refused -->
  
  **BREAKING** accept-set narrowing of `os build` / `os validate` / the object door (`validateStackExpressions`), and one read answer: a formula on a cycle whose read of the cycle is guarded (`has(record.f_self) ? record.f_self : 1`, or an optional spelling such as `record.?f_self.orValue(1)`) could evaluate before, to a value that depended on the order its formulas were computed in; it now reads null with the cycle fault, like every other member.
  
  The engine computed an object's formula fields in the order they were declared, or the order a projection named them, over the same row. A formula reading another formula (`f_total = record.f_sibling * 2`) therefore read null with "No such key: f_sibling" whenever it came first: when it was declared before the formula it reads, and on every projection naming it without that formula. The authoring doors accepted the expression.
  
  - The read plan now carries every formula a planned formula reads, transitively, and computes each formula after the formulas it reads (`formulaReadOrder` in `@objectstack/formula`). It holds on `find`, `findOne`, a projection (a formula computed only because another reads it is cut back off the answer), the write response, `evaluateFormulaField` and `serveFormulaField`. A field that is not a formula reads exactly as before.
  - A formula on a cycle (`f_total = record.f_total * 2`, or `f_x` and `f_y` reading each other) has no order to be computed in. The engine never evaluates it: it reads null, and its fault names the cycle instead of "No such key". An unguarded member read null before too; a guarded one is the read answer named above. Every formula of a strongly connected component of more than one formula, or reading itself, is a member, whatever order the formulas are declared or requested in. A formula that reads a cycle member without being read back is computed over that null.
  - A read that admits a formula by what the formula reads judges the whole plan the read will run, the formulas it reads included, and answers what it answered before.
  - The build and the object door refuse each declared formula on a cycle with the same sentence, located on its `expression` (`object 'x_job' · field 'f_total' expression`).
  
  Migration: break the cycle. Have one of the formulas read the stored fields the other formula reads, instead of the other formula.

### Patch Changes

- 1bbeb94: fix(formula): the date-subtraction refusals name the sub-day form next to `daysBetween`
  
  Clause-②: no
  Metadata-protocol: none
  
  The `date-text-arithmetic` refusal (and its flow and fail-closed / fail-open arms) and the `date-duration-value` refusal sent an author who wanted an hour span, such as overtime hours from two date-time fields, to `daysBetween(a, b)`, which counts whole days only. Both refusals now add: for a span in hours or minutes, wrap each side in `datetime(…)` and read the Duration, `(datetime(b) - datetime(a)).getMinutes()` / `.getHours()`. That form already validated and evaluated; only the refusal wording changes, and the refusal codes and params are unchanged.
  
  FROM `record.end_at - record.start_at` (refused, `date-text-arithmetic`) TO `double((datetime(record.end_at) - datetime(record.start_at)).getMinutes()) / 60.0` for the hours between them.
- Updated dependencies [f229dfd]
- Updated dependencies [322ded7]
- Updated dependencies [f4cafd5]
- Updated dependencies [c747cf0]
- Updated dependencies [30e364e]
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
- Updated dependencies [b462444]
- Updated dependencies [61ed314]
- Updated dependencies [40c73a8]
- Updated dependencies [2c98485]
- Updated dependencies [9317833]
- Updated dependencies [1f8ce6e]
- Updated dependencies [c312b26]
- Updated dependencies [5b2ec82]
- Updated dependencies [3e19223]
- Updated dependencies [1b878e7]
- Updated dependencies [6482c08]
- Updated dependencies [6222ecb]
- Updated dependencies [728be58]
- Updated dependencies [1fd5d8a]
- Updated dependencies [26b5994]
- Updated dependencies [0ba30eb]
- Updated dependencies [27d042f]
- Updated dependencies [4dbcbdd]
- Updated dependencies [09da8c7]
- Updated dependencies [53f5a4c]
- Updated dependencies [bc50d11]
- Updated dependencies [0be91f0]
- Updated dependencies [df9fe94]
- Updated dependencies [8f9eb3d]
- Updated dependencies [1da43fe]
- Updated dependencies [6ff3eee]
- Updated dependencies [8b53cc8]
- Updated dependencies [b392ff7]
- Updated dependencies [489ef5f]
- Updated dependencies [ee627c6]
- Updated dependencies [53b3544]
- Updated dependencies [3cbf1f2]
- Updated dependencies [89defde]
- Updated dependencies [06e53a7]
- Updated dependencies [f64c0f9]
- Updated dependencies [dd291b8]
- Updated dependencies [e997113]
- Updated dependencies [615c67f]
- Updated dependencies [67274ac]
  - @objectstack/spec@18.5.0

## 18.4.0

### Minor Changes

- 4c2cd29: **Shipped in 18.3.0**, whose CHANGELOG missed this entry; listed here one release late.
  
  fix(lint)!: publish refuses a validation rule (or another fail-closed predicate) that orders a text or boolean field against a number, instead of warning that it "evaluates to null" and then refusing every write (#29904)
  
  Clause-②: no (narrowing) — the author-time gate (`os build`, `os validate`, the object save door and the package publish) refuses a `type-mismatch` it used to pass with a warning, at the predicate sites that fail closed. Nothing is widened.
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered validation-type-mismatch-refused -->
  
  **BREAKING** accept-set narrowing at the author-time expression gate, served by `os build`, `os validate`, the object save door and `POST /api/v1/packages/:id/publish-drafts`.
  
  - **Before.** `record.name > 5` on a text field, written as a validation rule's `condition`, published with one `expression-invalid` advisory at `severity: warning` saying the expression "silently evaluates to null". A validation rule fails closed, so from then on every create and update whose `name` was not numeric text was refused: `400 VALIDATION_FAILED` "Validation rule 'name_gt' could not be evaluated (runtime: no such overload: dyn<string> > int) — write rejected".
  - **Now.** The same rule is refused at publish as `expression-invalid` at `severity: error`, at the rule's `condition` path, with a message that says the write would be refused and how to compare like with like. This is the severity the nullable-comparison verdict (`record.qty > 1000` on a nullable number) already had at the same slot.
  - **Which sites.** Those whose runtime refuses the write (or aborts the operation) when the expression faults: a validation rule's `condition` and `when`, nested `then` / `otherwise` rules included; a field's `requiredWhen` and `readonlyWhen`; an option's `visibleWhen` (a write that picks the option); a hook's `condition`. The `validate_expression` MCP tool answers the same for `site: 'validation'`.
  - **Unchanged.** A formula field's `expression` keeps the warning: there the fault reads null, which is what the warning says. So do flow conditions (the run fails, the write that fired it lands), a field's display `visibleWhen` / `settledWhen`, field group and action predicates, and `conditionalFormatting`. Sharing-rule conditions compile to a query filter and are not judged by this verdict.
  - **`@objectstack/spec`.** The upgrade guide entry `validation-type-mismatch-refused` (a semantic migration: no automatic rewrite, because whether the author meant the length, a number stored as text or another field is a judgement about the rule).
  - **`@objectstack/formula`.** `ExprSchemaHint` gains `faultOutcome?: 'fail-closed'`, which the caller sets for a fail-closed site; the `type-mismatch` refusal's `params` carry `outcome: 'fail-closed'` when it is graded an error there.
  
  **FROM → TO.** `condition: 'record.name > 5'` on a text field → `size(record.name) > 5` for its length, `record.score > 5` on a number field for a value, or `double(record.name) > 5` only when every value is numeric text (it faults, and refuses the write, on any other). A boolean: `record.active > 0` → `record.active == true`.
- 9037b13: fix(lint)!: a text-vs-number comparison in a record-triggered flow condition is refused with what really happens (the run fails, the write lands), and in an advisory validation rule the refusal no longer says the write is refused (#29926)
  
  Clause-②: no (narrowing) — the author-time gate (`os build`, `os validate`, the package publish and the flow publish door) refuses a `type-mismatch` in a record-triggered flow's start or edge condition that it used to pass with a warning; and the fail-closed arm of the verdict is served under its own code `type-mismatch-fail-closed` instead of `type-mismatch` with `params.outcome`. Added beside them: the codes `type-mismatch-run-fails` and `type-mismatch-fail-open`, and the exported type `ExprFaultOutcome`.
  Metadata-protocol: narrowed
  Skills-docs: updated here — `content/docs/data-modeling/formulas.mdx` (the type-soundness row names each outcome) and the MCP skill text in `packages/mcp/src/skill-md.ts` (`flow_condition` now errors too); `skills/**` teaches no text-vs-number comparison in a flow condition or an advisory rule, so no skill or eval moves.
  
  <!-- adr-0087: registered flow-condition-type-mismatch-refused -->
  
  **BREAKING** accept-set narrowing at the author-time expression gate, served by `os build`, `os validate` and `POST /api/v1/packages/:id/publish-drafts`.
  
  - **Record-triggered flow conditions — before.** `name > 5` on a text field, as the start node's `condition` or an edge `condition` of a flow whose start `triggerType` is `record-*`, published with an `expression-invalid` warning saying the expression "silently evaluates to null". It does not: the engine's `evaluateCondition` throws on the fault, so the run fails at that condition, and the record-change trigger isolates the write that fired it, so the write lands and the flow's work is not done.
  - **Now.** The same condition is refused as `expression-invalid` at `severity: error`, code `type-mismatch-run-fails`, with a message saying the run fails at the condition and the triggering write still lands. This is the severity and outcome the nullable-comparison verdict already has on those conditions (#29026). A flow that is not record-triggered, and a node `condition` other than the start node's (inert), keep the warning. The `validate_expression` MCP tool answers the same for `site: 'flow_condition'`.
  - **Advisory validation rules** (`severity: 'warning'` / `'info'`). Still refused at publish, as the nullable twin refuses them, but under `type-mismatch-fail-open` with a message that says what happens: the rule is skipped, the write proceeds, and the rule never gives its advisory. The nullable twin's message on the same rule now says the same instead of "the write is rejected fail-closed". A `severity: 'error'` rule keeps both refusals and their wording.
  - **Refusal codes (`@objectstack/formula`).** A code names one message template, so each outcome has its own: `type-mismatch` (warning, reads null), `type-mismatch-fail-closed`, `type-mismatch-run-fails`, `type-mismatch-fail-open` (all errors). `ExprSchemaHint.faultOutcome` takes `'fail-closed' | 'run-fails' | 'fail-open'` (exported as `ExprFaultOutcome`); the `outcome` param on `type-mismatch` is gone.
  - **`@objectstack/spec`.** Upgrade guide entry `flow-condition-type-mismatch-refused` (semantic: no mechanical rewrite). The `validation-type-mismatch-refused` entry's acceptance criteria now say a create answers 201, the data door's status.
  
  **FROM → TO.** Flow condition `name > 5` on a text field → `size(name) > 5` for its length, `score > 5` on a number field for a value, or `double(name) > 5` only when every value is numeric text. A boolean: `active > 0` → `active == true`. A consumer keyed to the code: `type-mismatch` with `params.outcome === 'fail-closed'` → `type-mismatch-fail-closed`.
  
  **The renamed code shipped in 18.3.0.** `@objectstack/formula@18.3.0` and `@objectstack/mcp@18.3.0` already serve #29904's fail-closed refusal as `type-mismatch` with `params.outcome: 'fail-closed'` (the `outcome` param is in the 18.3.0 `ExpressionRefusalParams` type), although 18.3.0's changelog has no line for it: its changeset (`29904-type-mismatch-fail-closed.md`) was not consumed by that release. This release renames that arm `type-mismatch-fail-closed` and removes the `outcome` param, so a consumer keyed to 18.3.0's `type-mismatch` + `outcome` moves to the new code (FROM → TO above). The same changeset also says flow conditions keep the warning; a record-triggered flow's start and edge conditions are now refused, as above.
- e8afd1e: fix(lint)!: every flow condition's text-vs-number comparison gets a verdict that says what the run does — a record-triggered flow's `record.<field>` read and `decision` branch are refused like its bare name, a time-relative sweep of the flow's object is refused like a record-triggered flow, a bare name a flow variable holds is no longer typed as the field, and any other flow's warning says the run fails instead of "evaluates to null" (#29959)
  
  Clause-②: yes (narrowing) — the author-time gate (`os build`, `os validate`, the package publish and the flow publish door) refuses, on a record-triggered flow, a `type-mismatch` in a `decision` branch and in a `record.<field>` / `previous.<field>` read of a start or edge condition, which it passed with no verdict before; refuses the same on a time-relative flow sweeping the object its conditions are typed against, where 18.3.0 served a warning; and a flow condition's `type-mismatch` warning is served under its own code `type-mismatch-run-may-fail` instead of `type-mismatch`. Added beside them (the widening half): the optional `severity` and `triggerKind` inputs of the `validate_expression` MCP tool, the code `type-mismatch-run-may-fail` in `@objectstack/formula`'s `ExpressionRefusalCode`, the optional `flowVariables` key of `@objectstack/formula`'s `ExprSchemaHint`, and a bare flow-condition name that a declared flow variable or node id holds is no longer typed as the field it shadows (no verdict where 18.3.0 served a `type-mismatch` warning).
  Metadata-protocol: narrowed
  Skills-docs: updated here — `content/docs/data-modeling/formulas.mdx` (the type-soundness row names the decision branch, the `record.<field>` read and the warning on other flows) and the MCP skill text in `packages/mcp/src/skill-md.ts` (the two new `validate_expression` inputs); `skills/**` teaches no text-vs-number comparison in a flow condition (grep for `type mismatch`, `evaluates to null`, `validate_expression` and the decision examples), so no skill or eval moves.
  
  <!-- adr-0087: registered flow-record-read-and-decision-type-mismatch-refused -->
  
  **BREAKING** accept-set narrowing at the author-time expression gate, served by `os build`, `os validate` and `POST /api/v1/packages/:id/publish-drafts`.
  
  - **Record-triggered flows — before.** The start and edge conditions refused `name > 5` on a text field (`type-mismatch-run-fails`), but `record.name > 5` in the same slot, and `name > 5` in a `decision` node's `config.conditions[].expression`, published with no verdict at all. Both fail the run the same way: the engine's `evaluateCondition` throws on the fault, the run binds the trigger record both as `record` and flattened to bare names, and a decision branch is evaluated over the same variables as an edge.
  - **Now.** Both are refused as `expression-invalid` at `severity: error`, code `type-mismatch-run-fails`, with the message the bare name already gets: the run fails at the condition and the triggering write still lands. `previous.<field>` is judged the same way. The date verdicts stay on the bare name only, as before.
  - **Time-relative flows.** A sweep launches each run with the swept row as its record, so on a flow whose `timeRelative.object` is the start node's `objectName` (or is omitted) the start, edge and `decision` conditions get the record-triggered verdict above, bare name included: `type-mismatch-run-fails`, where 18.3.0 served a `type-mismatch` warning. A sweep of another object keeps the warning below.
  - **Any other flow** (no `triggerType`, a `schedule` flow, an `api` flow) and an inert node `condition` keep a warning. Its text said the expression "silently evaluates to null", which is false on every flow: a condition that faults fails the run. It is now `type-mismatch-run-may-fail`, worded for the failed run, and a warning because such a flow is handed whatever its entrance carries (an API request body, an action's partial record, a parent flow's record, or nothing), so the field's type is not proven to be what the name holds. A `record.<field>` read and a `decision` branch there get the same warning. The flow registration log line reads the same text.
  - **A bare name a flow variable holds.** The run seeds a flow's declared variables (and each node's outputs, under its id) before it flattens the record, and the flattening skips a name already bound. So in a flow that declares `variables: [{ name: 'title', type: 'number' }]` over a text field `title`, a bare `title > 5` reads the number and runs; it was refused as `type-mismatch-run-fails` on the head that added that error, and warned on 18.3.0. It now gets no type verdict (the `flow-variable-shadows-field` warning still names the shadowing). `record.title > 5` reads the field and stays refused.
  - **`validate_expression` (MCP).** Two optional inputs, so the tool answers what the gate will: `severity` (`error` | `warning` | `info`, site `validation`; default `error`) gives an advisory rule the gate's `type-mismatch-fail-open` instead of the fail-closed verdict, and `triggerKind` (`record_change` | `time_relative` | `schedule` | `api` | `none`, site `flow_condition`; default `record_change`) gives a `schedule`, `api` or `none` flow the gate's warning instead of the run-fails error (`time_relative` answers run-fails, its record being a row of `objectName`). Either input on a site it does not describe is refused as a tool error. A call that passes neither answers as before.
  - **`@objectstack/spec`.** Upgrade guide entry `flow-record-read-and-decision-type-mismatch-refused` (semantic: no mechanical rewrite).
  
  **FROM → TO.** In a record-triggered flow, or a time-relative flow sweeping its own object: `record.name > 5` (or a decision branch `name > 5`) on a text field → `size(record.name) > 5` for its length, `record.score > 5` on a number field for a value, or `double(record.name) > 5` only when every value is numeric text. A boolean: `record.active > 0` → `record.active == true`. A consumer keyed to the code of a flow condition's warning: `type-mismatch` → `type-mismatch-run-may-fail` (`@objectstack/formula@18.3.0` and `@objectstack/mcp@18.3.0` serve `type-mismatch` there; the record-scoped `type-mismatch`, on a formula field or a display predicate, is unchanged).
- 3da9a4c: feat(formula): a mail template hole may name the `option` formatter, `{{ stage | option:opportunity.stage }}`, which prints a select value as its option's label from the table the mail renderer hands in
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  Skills-docs: follow-up #30731 — `skills/objectstack-automation/SKILL.md` (the `notify` section) gains one line: an option label in a notice is written with the mail formatter `{{ stage | option:opportunity.stage }}`, not with `label()` in `templateData`. The skills lane owns that file.
  
  - **`option` is a mail template's formatter.** `judgeHoleFormatter(…, 'mail')`, `parseMailHole` and `judgeMailHoleGrammar` accept `option:object.field`, and `parseMailHole` returns the reference as `optionField: { object, field }`. `MAIL_TEMPLATE_FORMATTERS` (new) is the mail list, `TEMPLATE_FORMATTERS` then `option`, and the mail refusals list it as the known formatters. `OPTION_ARGUMENT_RULE` (new) is the one sentence the spec, the renderer and the authoring rule quote; `optionFieldReference` (new) parses the argument.
  - **The argument is a bare `object.field`.** No argument, an empty one, a field with no object (`option:stage`), a quoted reference (`option:'opportunity.stage'`), a marked path (`option:@stage_ref`) and a second dot are refused (`option-field-shape`), naming the hole, the argument and the rule.
  - **The object and field are judged when the caller hands in the app's objects.** `judgeMailHoleGrammar(face, { objects })` takes each object's name to its fields, each `true` when the field declares options, each `null` for an object that resolves with its fields not in hand (whose field is then not judged), and refuses an object it does not name (`option-object-unknown`), a field that object does not have (`option-field-unknown`) and a field with no options (`option-field-no-options`). A name it does not carry that has a platform prefix (`sys_`, `cloud_`, `ai_`) is rung ④ of the object-reference ladder, neither refused nor judged, since a package outside the app may register it; `optionObjectUnregisteredPlatform` (new) answers which references those are, for a caller that advises on them. `judgeMailHoleGrammar(face, { objects, liveUniverse: true })` says the objects are the deployment's whole served universe (the publish door, the renderer at send): there rung ④ does not apply and such a name is refused (`option-object-unknown`). `packageScope: { packageId }` says those objects are narrowed to a written package's closure (implying `liveUniverse`): a name they do not carry is refused as outside that closure (`option-object-outside-closure`), naming the remedy, a dependency declared in the package's manifest.
  - **The formatter prints from the table it is handed.** `formatValue('option', value, 'opportunity.stage', { optionLabels })` takes `optionLabels` (`OptionLabelTable`, new): for each `object.field`, each option's label keyed by its stored value, in the locale the face renders in. A value the table does not hold prints as stored, and a multi-select value labels each element joined with `, `. With no table for that `object.field` the call throws a `RangeError` carrying `optionTableRefusal`'s sentence (new export, the `currencyDefaultRefusal` shape, so a renderer can ask it before it formats): the stored value is never printed where a label was promised. This package reads no metadata and no translations: the mail renderer builds the table per recipient.
  - **In-app template text refuses it.** `TEMPLATE_FORMATTERS` is unchanged, and the in-app dialect (flow notice `title` / `message`, action and bulk-action copy) refuses `option` as a formatter it does not know (`known-formatter`), saying it formats only in a mail template.
- 4f1de9f: fix(formula)!: the gate refuses a date or datetime field handed straight to a call that takes a timestamp, which faults wherever the field's text reaches it, and stops refusing its concatenation with text and its ordering against a literal (#32595)
  
  Clause-②: no (narrowing) — the author-time gate (`os validate`, `os build`, `os lint`, the object save door and the other doors of the active authoring gate) refuses a call on a date or datetime field it passed before. The two refusals it drops (concatenating a date field with text, ordering one against a text literal) are behaviour the published text already declares accepted: the `registerDateTextOverloads` docblock in `packages/formula/src/cel-engine.ts` ("ordering against another date field or a text literal → string-lex", "`+` with text … → string concatenation") and this package's 18.3.0 changelog entry for #28944 (51058ef: "Date comparisons (`<`, `==`, against a literal, against `today()`), concatenation, … all stay accepted"). Nothing is newly accepted.
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered formula-date-text-call-refused -->
  
  **BREAKING** accept-set narrowing at the authoring type-soundness gate (`@objectstack/formula` `validateExpression`), shipped as `minor`. The gate declared a `date` / `datetime` field a CEL Timestamp, so `isoDate(record.start_at)` and `record.start_date.getFullYear()` checked clean. The SQL driver's read doors (ADR-0053 D-F1) and a write that hands the value as text (every JSON body) give the evaluator a date field as its `YYYY-MM-DD` text and a datetime field as its ISO-8601 instant text, and there the evaluator finds no overload for the call, on every record whose value reaches it.
  
  - **Before.** A formula `isoDate(record.start_at)` built green and read `null` on every record whose value reached the call as text, with a server WARN as the only trace. A validation rule `!startsWith(isoDate(record.start_at), "2026")` published clean and then refused every such write as unevaluable, because a validation rule fails closed. A fail-open predicate of the same shape never fired. `isoDatetime(...)` and the Timestamp methods (`getFullYear()`, `getHours()`, …) on a date field behaved the same.
  - **Now.** The same expression is refused (`severity: error`) under the new code `date-text-call`, or `date-text-call-fail-closed` / `-fail-open` / `-run-fails` / `-run-may-fail` where the site's fault outcome is known. The message names the call and the field, says what the fault does at that site, and prescribes the rewrite with the field parsed by `date(…)` first. The gate checks the rewrite clean before it prescribes it. `params: { call, reference, rewrite }`.
  - **No longer refused.** `record.title + " " + record.start_at` and `"Due: " + record.end_date` (concatenation), and `record.start_date < "2026-12-01"` (ordering against a text literal), evaluate to a value at runtime. The gate refused them as `type-mismatch-fail-closed` at a fail-closed site and warned `type-mismatch` elsewhere. They are clean now, as the declared text above says.
  - **Unchanged.** Ordering a date field against text that is not a literal keeps its `type-mismatch` verdict, because no declared text covers it: a text field read directly (`record.title < record.start_at`) or through a ternary, and text computed by `+`, `upper(…)`, `string(…)` or `isoDate(…)` (`record.start_date < isoDate(today())`). Date arithmetic keeps its `date-arithmetic` / `date-text-arithmetic` / `date-duration-value` refusals word for word. `daysBetween`, `addDays`, `addMonths` and comparison against `today()` stay accepted.
  - **Also refused: a guarded call.** `record.start_at != null && isoDate(record.start_at) == "2026-11-16"` evaluates to `false` on a row without a value and faults on every row with one, so it is refused like the bare call; the rewrite keeps the guard.
  - **Where a date-time arrives as a JS `Date`.** A server-side writer that hands a `Date` (measured through the engine), or a MongoDB read, whose storage form for a datetime is a BSON `Date` (not measured end to end), gives the evaluator a Timestamp, and there the refused call evaluates. The refusal applies there too. The prescribed rewrite reads the same value on the text and on a `Date`, so rewriting changes no value that worked.
  - **Who sees it.** An author whose expression hands a date field straight to `isoDate`, `isoDatetime` or a Timestamp method. On an SQL-backed object written through the API, that expression already read `null` or refused the write wherever the field had a value. No expression shipped in this repository's `packages/`, `examples/`, `skills/` or `content/docs/` has this shape.
  - **`@objectstack/spec`.** The upgrade guide entry `formula-date-text-call-refused` (a semantic migration: the rewrite is shown per call in the refusal, and it reads the same value on both shapes the field arrives in).
  
  ## FROM → TO
  
  ```ts
  // before: built green, read null wherever the field's text reached the call (a validation rule refused the write)
  day: Field.formula({ expression: 'isoDate(record.start_at)' }),
  year: Field.formula({ expression: 'record.start_date.getFullYear()' }),
  
  // after: parse the field's text into a timestamp first
  day: Field.formula({ expression: 'isoDate(date(record.start_at))' }),
  year: Field.formula({ expression: 'date(record.start_date).getFullYear()' }),
  ```
  
  `date(…)` keeps a datetime's instant, so `isoDatetime(date(record.start_at))` and `date(record.start_at).getHours()` read the value they were written to read.

### Patch Changes

- 0f3ee58: fix(formula,lint): a date-arithmetic verdict in a flow condition says the run fails, not that the value reads null
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **`@objectstack/formula`: four codes join `ExpressionRefusalCode`**: `date-arithmetic-run-fails`, `date-arithmetic-run-may-fail`, `date-text-arithmetic-run-fails` and `date-text-arithmetic-run-may-fail`, with the same params as `date-arithmetic` / `date-text-arithmetic`. A flow condition (a `'flattened'` site) that does arithmetic on a date field used to be told the field "silently evaluates to null", but the engine's `evaluateCondition` throws on the fault on every flow, so the run fails at the condition. Where the caller declares the run proven to hold the field (`faultOutcome: 'run-fails'`, with `bareNamesUnproven` unset) the verdict is served under `-run-fails` and says the run fails; anywhere else in a flow it is served under `-run-may-fail` and says the run fails wherever the name holds the field's date when the condition runs (a flow started by an API call, an action or a parent flow binds what its entrance hands over, which can be a number). The grade is unchanged: an error at every site. A `record`-scoped site (a formula field, a validation rule, a display predicate) keeps `date-arithmetic` / `date-text-arithmetic` and their sentence. A consumer keyed to the old codes on a flow condition re-keys to the new ones.
  - **`@objectstack/lint`**: the fault-outcome ledger's docblock names the date verdicts' flow codes; the routing is the existing `faultOutcome` / `bareNamesUnproven` hint, unchanged.
- 29cbfcc: fix(lint): a flow condition's bare-name type verdict no longer refuses a name a `screen` field holds, and stands down to the warning after a node that can bind any name (#30025)
  
  Clause-②: yes (widening) — the author-time gate (`os build`, `os validate`, the package publish and the flow publish door) no longer refuses, on a record-triggered flow (or a time-relative sweep of its own object), a `type-mismatch-run-fails` on a BARE condition name that a `screen` node's declared field holds (no verdict now), nor on a bare name in a flow with a node that can bind a name no reader sees (`script`, `connector_action`, `wait`, `subflow`, `map`, a screen with no input contract), which is now the `type-mismatch-run-may-fail` warning. A `record.<field>` / `previous.<field>` read keeps its refusal, and nothing new is refused. The null-guard verdict's bare names also leave a screen's field names out. Added beside them: the optional `bareNamesUnproven` key of `@objectstack/formula`'s `ExprSchemaHint`, and `collectScreenFieldNames` in `@objectstack/lint`'s flow-variable-scope module.
  Metadata-protocol: none
  Skills-docs: updated here — `content/docs/data-modeling/formulas.mdx` (the type-soundness row names the screen field and the open binder); `skills/**` and the MCP skill text teach no bare flow-condition name a screen or an open binder holds, so no skill or eval moves.
  
  - **Before.** A record-triggered flow whose `screen` node collects `title` (a number) and whose edge after it reads `title > 5`, with `title` a text field on the trigger object, was refused `type-mismatch-run-fails`: the bare name was typed as the field. The run binds the collected number there (a resume lands a screen's values under their plain names), so the condition runs. The same refusal hit a bare name after a `script`, `connector_action`, `wait`, `subflow` or `map` node, or a screen with no input contract, any of which can bind the name to a value nothing can see at build.
  - **Now.** A screen's declared field names join the names a bare read holds instead of the field, so they are not typed as it (the null-guard verdict leaves them out too). In a flow with a node that can bind any name, a bare-name mismatch is the `type-mismatch-run-may-fail` warning, as the null-guard verdict already stands its bare names down there; `record.<field>` is still refused. The stand-down reads the flow's nodes only: an entrance (and the publish door's per-write snapshot, which sees none) changes which record both the bare name and `record.<field>` read, not whether a node rebinds the bare name, so a bare-name refusal on a record-triggered flow with no such node is unchanged at every door.
- 67d5d53: fix(formula,lint,mcp): a fail-closed date verdict says the write is refused, and a time-relative sweep's run-fails verdict names no firing write
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **`@objectstack/formula`: three codes join `ExpressionRefusalCode`** (`EXPRESSION_REFUSAL_CODES`), with the params of the code they split from:
    - `date-arithmetic-fail-closed` and `date-text-arithmetic-fail-closed`. On a site that fails closed (`faultOutcome: 'fail-closed'`: an `error` validation rule, a field `requiredWhen` / `readonlyWhen`, an option `visibleWhen`, a hook `condition`), date arithmetic used to be told "this faults at runtime, so the field silently evaluates to null". There the fault refuses the write instead, and the verdict now says so. A formula field and an advisory (`warning` / `info`) validation rule keep `date-arithmetic` / `date-text-arithmetic` and their sentence. A consumer keyed to the old codes on a fail-closed site re-keys to the new ones.
    - `type-mismatch-sweep-run-fails`. A time-relative sweep of the typed object is graded `run-fails` like a record-triggered flow, but no write fires its run: the sweep starts one run per row it finds. Its condition's text-vs-number verdict used to say "the write that fired it still lands". Served where the new optional `ExprSchemaHint.timeRelativeSweep` is set beside `faultOutcome: 'run-fails'`, it now says the run for that row fails and nothing else happens. A record-triggered flow keeps `type-mismatch-run-fails` and its sentence.
  - The grade is unchanged at every site. What is refused, warned or passed is unchanged.
  - **`@objectstack/lint`**: the flow walk passes `timeRelativeSweep` on a `time_relative` flow. The nullable-comparison verdict, which also says "still lands", runs on record-triggered flows only, so it is unchanged.
  - **`@objectstack/mcp`**: `validate_expression` with `site: 'flow_condition'` and `triggerKind: 'time_relative'` passes the same key, so its answer stays the gate's.
- 0e4747a: fix(formula): an advisory validation rule's date verdict says the rule is skipped and the write proceeds
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **`@objectstack/formula`: two codes join `ExpressionRefusalCode`** (`EXPRESSION_REFUSAL_CODES`), with the params of the code each splits from: `date-arithmetic-fail-open` and `date-text-arithmetic-fail-open`.
  - On an advisory (`severity: 'warning'` / `'info'`) validation rule (`faultOutcome: 'fail-open'`), date arithmetic used to be told "this faults at runtime, so the field silently evaluates to null". There is no field there, and nothing reads null: the rule is skipped and logged, and the write proceeds. The verdict now closes on the sentence `type-mismatch-fail-open` already uses for that outcome. This replaces the earlier note that an advisory rule keeps `date-arithmetic` / `date-text-arithmetic`.
  - A formula field keeps `date-arithmetic` / `date-text-arithmetic` and the null sentence. A consumer keyed to the old codes on an advisory rule re-keys to the new ones.
  - The grade is unchanged: the verdict is an error, as before. What is refused, warned or passed is unchanged.
  - `@objectstack/lint` and `@objectstack/mcp` `validate_expression` already pass `faultOutcome: 'fail-open'` for an advisory rule, so both serve the new sentence with no change of their own.
- 98583cd: fix(formula): the bare-reference and unbound-root refusals say the expression faults, not that it evaluates to null
  
  Clause-②: no
  Metadata-protocol: none
  
  - **`@objectstack/formula`.** In a `record`-scoped expression, a bare field name (`amount` where `record.amount` is meant) and a mistyped root (`pge.…` where the surface binds `page`) are unknown variables: the expression faults with `Unknown variable: NAME` and never reads the field. The `bare-reference` and `unbound-root` refusals used to say the name "resolves to nothing and the expression silently evaluates to null", which is true only of a formula field. They now say the expression faults, and `bare-reference` names three outcomes of that fault: a formula field reads null, an `error` validation rule refuses the write, an action's `visible` hides the action. `os validate`, `os build` and the `validate_expression` tool print the new sentences.
  - Codes and params are unchanged (`bare-reference` `{ name }`, `unbound-root` `{ name, roots, suggestion }`). What is refused, warned or passed is unchanged. Only the English `message` changed, so a consumer that matched the old text re-keys to the `code`.
  - **`create-objectstack`.** The scaffolded `AGENTS.md` no longer says a bare field reference "evaluates to `null`". It now says the predicate cannot be evaluated on any record, so an action whose `visible` reads it is hidden everywhere and an `error` validation rule that reads it refuses every write. Projects scaffolded earlier keep their copy until it is edited.
- fe88ecd: feat(formula): `@objectstack/formula` publishes the home-amount conversion arithmetic, `toScaledDecimal`, `divideToPlaces`, `formatScaledDecimal`, `documentDateOf` and the `ScaledDecimal` type
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  The four functions the write-time home projection (ADR-0144 D5) converts a record amount with: exact decimal reading, the one division by the rate rounded half away from zero to the decimals you pass (the home currency's `CURRENCY_FRACTION_DIGITS`, still in `@objectstack/spec`), the canonical decimal spelling, and the calendar day a document date names in the organization's timezone (UTC when unset). They move unchanged out of `@objectstack/objectql`, which now imports them back and still re-exports them from its projection module, so a form can preview "≈ home amount" with the engine's own arithmetic instead of a second copy. Stored home amounts, rates and refusals do not change.
- Updated dependencies [7d0b47c]
- Updated dependencies [8aa2e91]
- Updated dependencies [c17719d]
- Updated dependencies [b90a6f7]
- Updated dependencies [e8dc483]
- Updated dependencies [bcdb1db]
- Updated dependencies [9ebca94]
- Updated dependencies [140d8ce]
- Updated dependencies [699ebd8]
- Updated dependencies [4c2cd29]
- Updated dependencies [4be8a2e]
- Updated dependencies [471add3]
- Updated dependencies [b5eb61d]
- Updated dependencies [97e4249]
- Updated dependencies [9037b13]
- Updated dependencies [e3b56b2]
- Updated dependencies [a52761f]
- Updated dependencies [e8afd1e]
- Updated dependencies [bd65cb6]
- Updated dependencies [217ba78]
- Updated dependencies [cde492d]
- Updated dependencies [eee4149]
- Updated dependencies [f3a52d3]
- Updated dependencies [d59a1eb]
- Updated dependencies [af3451b]
- Updated dependencies [3a27208]
- Updated dependencies [0c666c3]
- Updated dependencies [38717d3]
- Updated dependencies [ac890f5]
- Updated dependencies [aa57c76]
- Updated dependencies [fc869c2]
- Updated dependencies [fef212b]
- Updated dependencies [dc51811]
- Updated dependencies [b77c160]
- Updated dependencies [09720e2]
- Updated dependencies [25fea77]
- Updated dependencies [3da9a4c]
- Updated dependencies [4be9734]
- Updated dependencies [bb86ff9]
- Updated dependencies [2046d21]
- Updated dependencies [243eba1]
- Updated dependencies [fd749a4]
- Updated dependencies [d9d42d4]
- Updated dependencies [6a70821]
- Updated dependencies [9d939c5]
- Updated dependencies [d4a8439]
- Updated dependencies [69c7cd6]
- Updated dependencies [25e1c1a]
- Updated dependencies [47226e6]
- Updated dependencies [c7d1367]
- Updated dependencies [f5aaa0b]
- Updated dependencies [0005fec]
- Updated dependencies [2d6402c]
- Updated dependencies [77c203a]
- Updated dependencies [8293c74]
- Updated dependencies [29702d5]
- Updated dependencies [a839020]
- Updated dependencies [a7b8876]
- Updated dependencies [4dde0ae]
- Updated dependencies [590724f]
- Updated dependencies [38d416f]
- Updated dependencies [d2e2f6f]
- Updated dependencies [b55d6ab]
- Updated dependencies [aad1603]
- Updated dependencies [7145bf3]
- Updated dependencies [55d9dd4]
- Updated dependencies [af8aab1]
- Updated dependencies [a59d00a]
- Updated dependencies [4bf9a2d]
- Updated dependencies [0c9aa82]
- Updated dependencies [49c8568]
- Updated dependencies [4564d6f]
- Updated dependencies [f2ea193]
- Updated dependencies [5268f50]
- Updated dependencies [a30c4f4]
- Updated dependencies [0cba0ce]
- Updated dependencies [c893b3d]
- Updated dependencies [677d542]
- Updated dependencies [9bdeed2]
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
- Updated dependencies [468e0c1]
- Updated dependencies [6106b73]
- Updated dependencies [0f920b9]
- Updated dependencies [33bc8ae]
- Updated dependencies [ed4b832]
- Updated dependencies [b70d9aa]
- Updated dependencies [a1afbb9]
- Updated dependencies [150f740]
- Updated dependencies [42eb126]
- Updated dependencies [8cf1fd0]
- Updated dependencies [a5cb4f1]
- Updated dependencies [3c1eb63]
- Updated dependencies [d57be87]
- Updated dependencies [2b752f1]
- Updated dependencies [c0068ed]
- Updated dependencies [7fe019f]
- Updated dependencies [71d094c]
- Updated dependencies [8b16445]
- Updated dependencies [8c75f83]
- Updated dependencies [3aa0b42]
- Updated dependencies [82e6da1]
- Updated dependencies [acfc86c]
- Updated dependencies [18ed2db]
- Updated dependencies [39aa3f6]
- Updated dependencies [76e4c2c]
- Updated dependencies [47bc621]
- Updated dependencies [efbe1a0]
- Updated dependencies [2d1a76b]
- Updated dependencies [3b7219e]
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
- Updated dependencies [c8223fb]
- Updated dependencies [3224545]
- Updated dependencies [26d30d7]
- Updated dependencies [3684d18]
- Updated dependencies [6180c87]
- Updated dependencies [bc41e01]
- Updated dependencies [93ff5dd]
- Updated dependencies [c7dd505]
- Updated dependencies [016ec88]
- Updated dependencies [01559b8]
- Updated dependencies [8075338]
- Updated dependencies [93f0d43]
- Updated dependencies [c7dc143]
- Updated dependencies [7d4fcb6]
- Updated dependencies [4c928f5]
- Updated dependencies [171cf6d]
- Updated dependencies [ff04ad8]
- Updated dependencies [36b216b]
- Updated dependencies [84aabea]
- Updated dependencies [b96d492]
- Updated dependencies [ed95466]
- Updated dependencies [91d88ec]
- Updated dependencies [f714b0a]
- Updated dependencies [ba8e993]
- Updated dependencies [1368536]
- Updated dependencies [88282a7]
- Updated dependencies [d074c28]
- Updated dependencies [de6d893]
- Updated dependencies [326453e]
- Updated dependencies [f1d1f6c]
- Updated dependencies [a03cf66]
- Updated dependencies [90106d6]
- Updated dependencies [26f4e6d]
- Updated dependencies [6ff08b0]
- Updated dependencies [f09517e]
- Updated dependencies [2ae811e]
- Updated dependencies [1216abf]
- Updated dependencies [e336a33]
- Updated dependencies [e47da23]
- Updated dependencies [f0f729e]
- Updated dependencies [1af8253]
- Updated dependencies [be0c0a2]
- Updated dependencies [c54d60c]
- Updated dependencies [101adaf]
- Updated dependencies [6219588]
- Updated dependencies [6cec006]
- Updated dependencies [245afc1]
- Updated dependencies [a888c5c]
- Updated dependencies [9ae8291]
- Updated dependencies [4f1de9f]
- Updated dependencies [8c77203]
- Updated dependencies [386891e]
- Updated dependencies [9891065]
- Updated dependencies [870ce55]
- Updated dependencies [c54a23d]
- Updated dependencies [9af0766]
- Updated dependencies [fd63747]
- Updated dependencies [1ff2c7f]
- Updated dependencies [0b23b2a]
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
- Updated dependencies [d0fbe11]
- Updated dependencies [eca7cd2]
- Updated dependencies [cf4b9bf]
- Updated dependencies [767f110]
- Updated dependencies [14754c7]
- Updated dependencies [766a5df]
- Updated dependencies [e1dac19]
- Updated dependencies [44a030b]
- Updated dependencies [21510bb]
- Updated dependencies [0fd363d]
- Updated dependencies [f127b04]
- Updated dependencies [d6b88f1]
- Updated dependencies [4123865]
- Updated dependencies [6ffe37e]
- Updated dependencies [63a470a]
  - @objectstack/spec@18.4.0

## 18.3.0

### Minor Changes

- 76a1275: feat(formula): `label(record.<field>)` reads a select field's option label in the reader's locale, so a record name composed in a formula renders `v2 · 清稿` to a zh-CN reader and `v2 · Clean` to an en-US one (#26608)
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  A select field stores its option's value, so a formula `nameField` such as `'v' + string(record.version_no) + ' · ' + record.kind` printed `v2 · clean` to every reader. Wrap the field in `label()` and the name prints the label the select control shows that reader.
  
  - **The function (`@objectstack/formula`).** `label(record.<field>)` is a new CEL stdlib function, advertised in `CEL_STDLIB_FUNCTIONS`. It takes exactly `record.<field>`; any other argument is refused when the expression compiles. It reads only data: the new `EvalContext.optionLabels` (field → stored value → label, type `EvalOptionLabels`), which the caller resolves in the reader's locale before evaluating. An empty value reads `''`; a value no option declares reads as itself; a field with no options, a multi-value select, and an evaluation whose context carries no `optionLabels` fail loudly.
  - **Where it answers (`@objectstack/objectql`).** The engine pins the map for every read and write it serves formula fields on: `find`, `findOne`, and the insert and update responses. The labels are the object's declared `options` with the i18n service's bundle laid over them by `translateObject`, the function `GET /meta/object/:name` serves the object with, in `ExecutionContext.locale` (the request's `Accept-Language`). The field-level key `objects.<object>.fields.<field>.options.<value>` wins over a shared picklist's `picklists.<picklist>.options.<value>`, and both over the declared label. No new keys and no new bundle. A read with no locale, an engine with no i18n service, and an i18n service that throws all read the declared labels.
  - **Stored values.** A stored computed field (a non-formula field with an `expression`) is computed once, on the write, so it stores the declared label whatever the writer's locale. Search never indexes formula fields, so what search indexes is unchanged.
  - **`setI18nService`** accepts the optional `getTranslations`, `getFallbackLocale` and `getDefaultLocale` the engine now reads. An `II18nService` already carries all three.
- 2205863: feat(formula): the mail hole grammar admits `currency:@path`, which reads the ISO 4217 code from the send's data; the in-app template dialect refuses that form by name
  
  Clause-②: yes
  Metadata-protocol: added
  
  A mail template can now format each record's amount in that record's own currency: `{{ planned_amount | currency:@currency_code }}`. The rule, exported as `CURRENCY_ARGUMENT_RULE`: a `currency` argument is either a literal ISO 4217 code in three capital letters (`currency:EUR`) or, in a mail template only, `@` followed by a path into the send's data whose value is such a code (`currency:@currency_code`).
  
  - **Widened:** `parseMailHole` and `judgeMailHoleGrammar` admit `currency:@path` when the path is a dotted path of word characters with no empty segment, written right after the `@` and not in quotes. The parsed hole carries the path as `codePath`.
  - **Unchanged refusals:** a bare argument is still never read as a path, so `currency:currency_code`, `currency:record.currency_code`, a lowercase or empty code and a double-quoted code stay refused (`currency-code-literal`); so do `currency:@`, `currency:@ x`, `currency:'@x'` and `currency:@a..b`. In the mail dialect that refusal now names the marked form as the way to read a code from the data.
  - **Declared variables:** `judgeMailHoleGrammar(face, { variables })` refuses a marked path that none of the template's declared variables names, itself or as a root it lies under (`currency-code-path-undeclared`), when the template declares any.
  - **In-app dialect:** `templateEngine` (flow text slots, action and bulk-action copy, `titleFormat`, `promptTemplate`) refuses `currency:@path` at compile and evaluate with its own rule, `currency-code-path-mail-only`: the doors that judge that text check a hole's path against the roots a slot binds and never read an argument. It was refused there before too, as `currency-code-literal`.
  - **The value:** `currencyCodeValueRefusal(hole, path, value)` names a resolved value that is not an ISO 4217 code in three capital letters exactly as stored (missing, `null`, `eur`, `' EUR'`, a number). `formatValue('currency', …)` still never reads a path and still throws for a non-code argument; no argument still formats in US dollars.
  
  New exports: `CURRENCY_ARGUMENT_RULE`, `currencyCodePath`, `currencyCodeValueRefusal`, and the types `TemplateHoleDialect` and `MailHoleGrammarOptions`. `judgeHoleFormatter` takes an optional fifth argument, the dialect (`'in-app'` by default, `'mail'`), and `TemplateHoleGrammarRule` gains `currency-code-path-mail-only` and `currency-code-path-undeclared`.
- dabe771: feat(formula)!: a template hole takes one formatter, and the `currency` formatter's argument is a literal ISO 4217 code — both refused at compile, never rendered as formatter syntax or in US dollars
  
  Clause-②: no (narrowing) — the in-app template dialect's compile (and so `os validate` and the publish gate for every template slot) refuses a hole with a second formatter (`{{ x | default:0 | number:2 }}`) and a `{{ x | currency:ARG }}` hole whose `ARG` is not three capital letters, both of which it accepted before; `formatValue('currency', value, ARG)` now throws a `RangeError` for such an `ARG`: a path or another argument `Intl` refuses, and an empty one, used to fall back to US dollars, and a lowercase code (`eur`), which `Intl` formatted in that currency, is now refused too. No accept set is widened; the additions are exports only: `judgeHoleFormatter`, `mailHolePattern`, `parseMailHole`, `judgeMailHoleGrammar`, and the types `TemplateHoleGrammarRefusal`, `TemplateHoleGrammarRule`, `ParsedMailHole` and `MailHoleGrammarFinding`.
  Metadata-protocol: narrowed
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped and no export is removed: a chained formatter and a currency argument that never rendered as written are now refused where the template is compiled. The refusal names the hole and the rule it breaks, so there is nothing for a migration to rewrite. -->
  
  **BREAKING** accept-set narrowing in the template dialect, and a new shared mail hole grammar.
  
  - **Before, a chained hole.** `{{ record.n | default:0 | number:2 }}` compiled as `default` with the argument `0 | number:2`, and rendered that text.
  - **Before, a currency path.** `{{ record.amount | currency:currency_code }}` compiled; `Intl` refused the argument and the formatter caught that and used US dollars, so the amount printed in a currency nobody wrote.
  - **Now.** `templateEngine.compile` / `evaluate` answer a `parse` error naming the hole and the rule. `formatValue('currency', …)` throws a `RangeError` for an argument that is not a code, before it reads the value. A lowercase code (`currency:eur`), which formatted in euros before, is refused the same way. No argument still formats in US dollars.
  - **Shared grammar.** `judgeHoleFormatter` is the judgement both template dialects use. The mail template grammar is exported once, `mailHolePattern`, `parseMailHole` and `judgeMailHoleGrammar`, and is what `@objectstack/plugin-email`'s renderer, `judgeMailHtmlHoles` and `@objectstack/lint` read; `judgeMailHtmlHoles` no longer keeps a copy of it.
  - **Who sees it.** A template slot that chained formatters, or wrote a path or a lowercase code as the currency argument. No template shipped in this repository does.
  
  **The remedy.** Keep one formatter per hole and decide anything more where the data is assembled. Write the currency code itself (`currency:EUR`), or format the amount where the data is assembled and pass the formatted text.
- 79ed6f7: feat(formula, plugin-email, messaging, automation, ui)!: a template `currency` hole with no argument formats in the organization's default currency, and with none the render refuses it; nothing formats in US dollars by default any more (#26939)
  
  Clause-②: no (narrowing) — a mail send or render (`sendTemplate`, `renderTemplate`, and the messaging email and inbox channels on them), a flow text slot (notify, http, screen, end) and a templated formula evaluation refuse a `{{ amount | currency }}` hole with no argument when no default currency reaches the render, which they formatted in US dollars before. Authoring is unchanged: the hole is still accepted at save and publish. Nothing is widened.
  Metadata-protocol: narrowed
  Skills-docs: updated here — `content/docs/automation/email-templates.mdx`, `content/docs/automation/flows.mdx` and `content/docs/data-modeling/formulas.mdx` state the tenant default and the refusal; no skill under `skills/**` taught the dollar default (the formula skill names the formatter grammar only), so no skill line changes.
  
  <!-- adr-0087: registered template-currency-no-argument-tenant-default -->
  
  **BREAKING** semantic change of the `currency` formatter's no-argument form (`@objectstack/formula`), served by every template dialect: mail templates, flow text slots, and action / bulk-action confirm and success copy.
  
  - **Before.** `{{ amount | currency }}` formatted the amount in US dollars (`$1,234.50`) whatever currency the amount was in and whatever the organization's default currency was.
  - **Now.** It formats in the organization's default currency, the `localization.currency` setting (Setup → Localization) that a currency field and a dashboard measure already display in: `CN¥1,234.50` for an `en-US` reader and `¥1,234.50` for a `zh-CN` reader when the default is CNY. Every server-side read goes through `resolveLocalizationContext` (`@objectstack/core`); the UI reads `useLocalization().currency`.
  - **With no default currency.** The render refuses the hole by name and names the remedy: set the default, or write `currency:CODE` (a mail template's refusal also names `currency:@path`). A mail send or render fails with `TEMPLATE_INVALID` and nothing is sent; a messaging delivery records it as a permanent failure. A flow node with such a hole in a text slot fails with the refusal, which no fault edge routes. An action's confirm or success sentence is shown as written, the existing fallback for a sentence the template engine refuses.
  - **How each host hands the default over.** `SendTemplateInput.currency` / `RenderTemplateInput.currency` (`@objectstack/spec/contracts`), filled by the messaging email and inbox channels from the delivery's organization, and by the auth mails (verification, password reset, invitations, magic link, notices) from the organization the mail names or, for identity mail, the deployment-wide setting (`@objectstack/plugin-auth`, once, on the email service it wires); `AutomationContext.currency`, seeded once at run setup from the run's tenant (`AutomationEngine.setTenantCurrencyResolver`, which the automation plugin wires), persisted with a suspended run and inherited by a subflow; `EvalContext.currency` in `@objectstack/formula`, a reserved channel like `locale`, never bound as a root; `ActionRunner.setTenantCurrency` in `@object-ui/core`, installed by the React action providers.
  - **Unchanged.** `{{ amount | currency:EUR }}` formats in the code it names, with or without a default. A variable, field or root named `currency` is a value, never the default. Compile, `validateExpression` and the publish gates accept the no-argument form as before. A template with no no-argument currency hole needs no default.
  - **Who sees it.** An organization with a default currency other than USD sees its own code where it saw dollars. An organization with no default currency that sends a mail, runs a flow or shows an action sentence with a no-argument `currency` hole now gets the refusal instead of dollars.
  
  **The remedy.** None where the amount is in the organization's default currency: set it in Setup → Localization. Where the amount is in one fixed currency, name it in the hole: `{{ amount | currency:USD }}`. Where a mail template shows each record's amount in that record's own currency, read the code from the send's data: `{{ amount | currency:@currency_code }}`.
  
  **Supersedes, in the same release.** The unreleased notes of the mail `currency:@path` and hole-grammar changes (`26660-currency-code-path-formula`, `26660-currency-code-path-plugin-email`, `26660-mail-hole-grammar-formula`, `26660-mail-hole-grammar`) describe a `currency` hole formatting in US dollars, and the first three say a hole with no argument still does. That was true when they were written; this entry moves it, and in this release a no-argument hole formats in the organization's default currency as described above.
- 40320f1: feat(formula)!: the mail hole grammar refuses a hole whose formatter the whitelist does not name, by name, listing the known formatters
  
  Clause-②: no (narrowing) — `judgeHoleFormatter` gains a third rule, `known-formatter`: a hole that names a formatter `TEMPLATE_FORMATTERS` does not hold (`{{ amount | curency:EUR }}`, `{{ due | dat:long }}`) is refused, so `parseMailHole` carries the refusal and `judgeMailHoleGrammar` reports the hole, where both accepted it before. The in-app dialect, which already refused an unknown formatter in its own parse, now also refuses an inherited object key it used to call as a formatter (`{{ x | toString }}`, which printed `[object Object]`). No accept set is widened and no export is added or removed; `TemplateHoleGrammarRule` gains the member `'known-formatter'`.
  Metadata-protocol: narrowed
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped and no export is removed: a hole whose formatter never formatted anything is now refused where the template is judged. A conversion cannot know which formatter the author meant, and the refusal names the hole and lists the known formatters, so there is nothing for a migration to rewrite. -->
  
  **BREAKING** accept-set narrowing in the shared hole grammar.
  
  - **Before.** `parseMailHole(' amount | curency:EUR ')` answered a hole with no refusal, and the mail renderer printed the raw value for it (`1234.5`, an ISO timestamp), because `formatValue` knows no such formatter.
  - **Now.** The hole carries a `known-formatter` refusal whose sentence names the hole and lists `TEMPLATE_FORMATTERS`. Text after the `|` that is not a single word (`{{ x | two words }}`) still names no formatter and is left as written. A chained hole is still refused by the one-formatter rule first.
  - **In-app.** `templateEngine.compile` keeps its own sentence for an unknown formatter. It now also refuses `toString`, `constructor` and the other inherited object keys, which it used to accept and run as formatters.
  - **Who sees it.** A template whose hole misspells a formatter or names one that does not exist. No template shipped in this repository does.
  
  **The remedy.** Correct the formatter's name to one the refusal lists, or format the value in the caller that supplies the data and pass the finished text as its own variable.
- 0cd578f: fix(spec)!: a `fixed` currency config needs its code — `currencyConfig.defaultCurrency` loses its `'CNY'` default, and a `dynamic` config parses with no code
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered currency-config-fixed-default-currency-required, currency-config-dynamic-default-currency-removed -->
  
  **BREAKING** for one shape: a `currencyConfig` with `currencyMode: 'fixed'` and no `defaultCurrency`, on a currency field or on a formula field whose `returnType` is `currency`. Ruling X on #27119: an amount whose currency is not known takes the tenant default, and nothing guesses.
  
  - **Before.** `defaultCurrency` was `.default('CNY')`. `{ currencyMode: 'fixed' }` parsed to `{ currencyMode: 'fixed', defaultCurrency: 'CNY' }`, so the field silently became a yuan field and showed `¥` in a dollar or euro app. Every `dynamic` config's parse output carried that `'CNY'` too, though nothing reads a `dynamic` config's code.
  - **Now.** A `fixed` config without a code is refused at every door that parses a field (`defineStack`, `os validate`, the object save door), with one `custom` issue at `currencyConfig.defaultCurrency`: "`currencyConfig.currencyMode: 'fixed'` needs `defaultCurrency`, the field's one currency: give its ISO 4217 code (e.g. `defaultCurrency: 'USD'`), or use `currencyMode: 'dynamic'` to display amounts in the tenant default currency (the `localization.currency` setting)." A `dynamic` config (and an empty one) parses to `{ currencyMode: 'dynamic' }`: no code is materialized. An authored code under `dynamic` is still accepted and still unread.
  - **FROM → TO.** `currencyConfig: { currencyMode: 'fixed' }` → `currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' }` (the code the field is in; until now it displayed CNY), or `currencyMode: 'dynamic'` / no `currencyConfig` for the tenant default currency.
  - **The one-line fix.** Write the code next to `currencyMode: 'fixed'`.
  - **Stored rows and built artifacts (ADR-0087).** A built artifact holds the parsed stack, so its `fixed` configs carry the code the old parse filled in and keep it. A `sys_metadata` object row is stored as authored, so a row saved as `{ currencyMode: 'fixed' }` (Studio's Fixed mode with the code left blank, or a `/meta` write) has no code, and nothing converts one in: guessing `'CNY'` is what the ruling forbids. Such a row still loads and is registered unchanged; boot counts it `invalid` and prints `[metadata_spec_invalid] stored object/NAME fails the current spec schema even after conversion (fields.FIELD.currencyConfig.defaultCurrency: …)`, and the next save of that object is refused (422 `INVALID_METADATA` at `fields.FIELD.currencyConfig.defaultCurrency`) until the code is written. Its display does not change: the registry already held the row as stored, and the console reads a `fixed` code only when there is one, so it showed the tenant default before and still does. `@objectstack/formula` now reads a formula over that field as an unproven currency instead of fixed CNY. The D2 conversion `currency-config-dynamic-default-currency-removed` strips the unread code from `dynamic` configs (and configs with no mode) on stored-row rehydration and inside a built artifact's declared-floor window, on objects and object extensions; no display changes. It is retired from the load path, so an authored source is never rewritten. The upgrade guide entry is `currency-config-fixed-default-currency-required`.
  - **Readers.** None changes what it displays. The console's `resolveFieldCurrency` and the analytics field-currency relay already read the code only under `fixed`. `@objectstack/formula`'s return-type inference reads a field's currency through `CurrencyConfigSchema`; a `fixed` config without a code no longer parses there, so it reads as an unproven currency instead of CNY.
  - **`@objectstack/platform-objects`.** The field form's `defaultCurrency` help text says the code is required in fixed mode instead of "Defaults to CNY", in en, zh-CN, ja-JP and es-ES.
  
  Survey at the change: 11 `fixed` currency configs across `examples/**`, `packages/platform-objects/**`, `packages/qa/**`, seeds and fixtures, none without a code.
- b445807: feat(formula)!: the mail hole grammar refuses text after a hole's `|` that is not a formatter name, and reads every formatter part exactly as the in-app dialect does
  
  Clause-②: no (narrowing) — `parseMailHole` answered `null` for a path followed by `|` whose formatter part failed its own pattern (`{{ due | date-long }}`, `{{ x | two words }}`, `{{ x | }}`), so `judgeMailHoleGrammar` never judged the hole. It now parses the hole and carries a refusal under the new rule `formatter-shape`, which `judgeHoleFormatter` judges for both dialects. One mail spelling is accepted that was refused before: a double-quoted `currency` argument (`currency:"EUR"`) kept its quotes, so `currency-code-literal` refused it, and it now reads `EUR`, publishes and renders, as in-app. The narrowing is the BREAKING arm and decides the level. The formatter parts the in-app dialect accepts and the mail pattern did not (`currency :EUR`, `default:it's`) were accepted unjudged before and are accepted now. `TemplateHoleGrammarRule` gains the member `'formatter-shape'`; the package index exports nothing new.
  Metadata-protocol: narrowed
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped and no export is removed: a hole whose formatter part never formatted anything (the renderer printed the hole as written) is now refused where the template is judged. A conversion cannot know which formatter the author meant, and the refusal names the hole and states the shape, so there is nothing for a migration to rewrite. -->
  
  **BREAKING** accept-set narrowing in the shared hole grammar.
  
  - **One tokenizer.** `splitHoleFormatter` (`template-engine.ts`) splits a formatter part at its first `:`, trims both sides and removes one enclosing quote mark at each end of the argument. The in-app `parseHole` and the mail `parseMailHole` both read it, so the two dialects accept exactly the same formatter parts. The mail grammar's own pattern is gone.
  - **Before.** `parseMailHole(' due | date-long ')` answered `null`: the text was not a hole to any reader, and the mail renderer printed `{{ due | date-long }}` to the recipient. `{{ amount | currency :EUR }}` and `{{ note | default:it's }}` were printed as written too, though the in-app dialect formats them. Every double-quoted argument kept its quotes: `default:"n/a"` supplied `"n/a"`, `date:"long"` and `number:"2"` reached their formatter as `"long"` and `"2"` (so `date` fell back to its short style and `number` to no fixed digits), `truncate:"80"` was not a number, `default:""` supplied `""`, and `currency:"EUR"` was refused by `currency-code-literal`.
  - **Now.** A name that is not one word is refused by `formatter-shape`, whose sentence names the hole, states the shape (`{{ path | formatter[:arg] }}`, one word optionally followed by `:` and its argument) and lists `TEMPLATE_FORMATTERS`. A chained hole is still refused by `one-formatter` first, and a one-word unknown name by `known-formatter`. `currency :EUR` is `currency` with `EUR`, `default:it's` supplies `it's`, and one enclosing quote mark is removed at each end of every argument, as in-app: `default:"n/a"` supplies `n/a`, `date:"long"` is `long`, `number:"2"` is `2`, `truncate:"80"` is `80`, `default:""` supplies nothing, and `currency:"EUR"` formats in EUR. Brace text whose part before any `|` is not a path (`{{ not a path }}`, `{{ | upper }}`) is still not a hole.
  - **In-app.** No accept set moves: its compile already refused these holes, and keeps its own sentence.
  - **Who sees it.** A mail template whose hole writes a formatter that is not one word. No template shipped in this repository does.
  - **Supersedes, in the same release.** The `known-formatter` entry of this release says text after the `|` that is not a single word "still names no formatter and is left as written". That is no longer so: it is refused, as above.
  
  **The remedy.** Write the formatter as one of the names the refusal lists, optionally followed by `:` and its argument (`{{ due | date:long }}`), or format the value in the caller that supplies the data and pass the finished text as its own variable.
- 86fb645: fix(formula,lint)!: a formula whose `label()` names a field that declares no options is refused at author time
  
  `label(record.FIELD)` answers on a field whose definition carries an `options` list; on any other field the evaluator faults on every row, so the formula read `null` forever with a WARN line as the only trace. The `expression-invalid` gate refused `label(record.nope)` (unknown field) and `sqrt(4)` (unregistered function) but admitted `label(record.first)` on a text field. It now refuses that too, at `os validate`, `os build`, `os lint` and every door that runs the active authoring gate (the object save door, per-item publish, history restore and a draft's `_diagnostics`; one evaluation, `runRuntimeAuthoringRules`), in the evaluator's own words (the same sentence its WARN line carries), naming the field and the remedy.
  
  Clause-②: no (narrowing) — the object save door and the CLI authoring commands refuse a formula whose `label()` argument names a declared field that declares no options, which they stored before. Nothing is widened.
  
  Metadata-protocol: narrowed (a formula field's `expression` may no longer call `label()` on a field that declares no `options`)
  
  <!-- adr-0087: not-required (no-migration-prescription) No key is added, removed or renamed. The refused value never worked: the evaluator faults on that call on every row, so a stored formula of this shape reads null for every reader today, and no conversion could give it a label to read. The refusal names the field and the remedy (read the field directly, or point label() at a field that declares options). -->
  
  **BREAKING** accept-set narrowing at the authoring gate (`@objectstack/formula`, `@objectstack/lint`), shipped as `minor`.
  
  - **Before.** `PUT /api/v1/meta/object/NAME` with a formula `label(record.first)` (`first` a text field), or `label(record.kind) + label(record.first)`, answered 200; every row then read the formula as `null`.
  - **Now.** The same write answers 422 `expression-invalid` naming `first`, located at the formula field's `expression`; `os validate` / `os build` / `os lint` report the same finding.
  - **Unchanged.** `label()` on a field that declares options is admitted and evaluates as before: inline `options` on any type (`select`, `multiselect`, `radio`, …), or a `picklist` naming a shared list, which the registry resolves onto the served field. The unknown-field and unregistered-function refusals are unchanged and an unknown field gets no second refusal.
  - **Who sees it.** An author whose formula calls `label()` on a field without options, a formula that already reads null on every row.
  
  **The remedy.** Read the field directly (`record.first`), or point `label()` at a field that declares `options` or names a `picklist`.
  
  `validateExpression` gains an opt-in `ExprSchemaHint.optionFields` (the object's option-bearing fields) and the closed refusal-code set gains `label-field-no-options` (`params: { field }`). `@objectstack/formula` exports the two readings of "declares options" side by side: `declaresOptions(def)` on the served form (`@objectstack/objectql` builds `label()`'s map through it) and `declaresOptionsOnceServed(def)` on the authored form (inline `options`, or a `picklist` the registry writes onto the served field), which `@objectstack/lint`'s formula pass hands the validator, so the gate refuses exactly the fields the evaluator faults on.
- 51058ef: fix(formula)!: the formula gate refuses bare date subtraction, which reads null or `{}` at runtime
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered formula-date-subtraction-refused -->
  
  **BREAKING** accept-set narrowing at the authoring type-soundness gate (`@objectstack/formula` `validateExpression`), shipped as `minor`. The gate declared a `date` / `datetime` field a CEL Timestamp, so `record.end_date - record.start_date` checked as a legal Duration. The runtime never holds a Timestamp there: every read door serves a date field as its `YYYY-MM-DD` text and a datetime field as its ISO-8601 instant text. So the subtraction faulted and the formula read `null` on every record, and `today() - record.start_date` evaluated to a Duration, which a field serialises as `{}`. Both shapes now get the same verdict at every door that runs the gate: `os validate`, `os build`, `os lint`, and the object save door with the other doors of the active authoring gate (`runRuntimeAuthoringRules`). Every door asks one judge.
  
  - **Before.** A formula `record.end_date - record.start_date` or `today() - record.start_date` built green (exit 0), and `PUT /api/v1/meta/object/NAME` answered 200. A read then returned `null` (with a server WARN) or `{}`. The same was true for two datetime fields, and for `now() - record.start_at`.
  - **Now.** The same formula is refused at build (exit 1) and at the save door (422 `INVALID_METADATA`, rule `expression-invalid`), located at the field's `expression`. There are two new refusal codes. `date-text-arithmetic` covers arithmetic on a date field's text that the evaluator faults on, in any role, so a predicate `record.end_date - record.start_date > duration("72h")` is refused too. `date-duration-value` covers a formula whose value is a `google.protobuf.Duration`, whether or not a date field is named (`today() - daysAgo(3)` too). Each message names the runtime outcome and prescribes `daysBetween(a, b)`.
  - **Unchanged.** `(record.end_date - record.start_date) + 1` and `record.d + 1` keep their `date-arithmetic` refusal word for word, because the existing check still answers first. Date comparisons (`<`, `==`, against a literal, against `today()`), concatenation, `daysBetween` / `addDays`, number arithmetic, and a predicate that compares a duration (`today() - record.start_date > duration("72h")`) all stay accepted.
  - **Who sees it.** An author whose formula subtracts dates. That formula already reads `null` or `{}` for every record. No shipped formula in this repository's `packages/` or `examples/` has this shape.
  
  ## FROM → TO
  
  ```ts
  // before: built green, read null (end minus start) or {} (since a date)
  span: Field.formula({ expression: 'record.end_date - record.start_date' }),
  age: Field.formula({ expression: 'today() - record.start_date' }),
  
  // after: the span in whole days
  span: Field.formula({ expression: 'daysBetween(record.start_date, record.end_date)' }),
  age: Field.formula({ expression: 'daysBetween(record.start_date, today())' }),
  ```
  
  The upgrade guide entry is `formula-date-subtraction-refused`. There is no automatic rewrite, because which span the author meant (days, inclusive or not, or hours) is a judgement about the field.
  
  The closed refusal-code set (`EXPRESSION_REFUSAL_CODES`) gains `date-text-arithmetic` (`params: { operands, reference? }`) and `date-duration-value` (`params: { reference? }`).

### Patch Changes

- c13ef04: docs(formula): the README and the package docblock cite ADR-0032 ("one CEL language") instead of `content/docs/concepts/north-star.mdx` "§8 No private expression DSL", a section that page never had (the page is now `concepts/architecture-overview`, which carries no such heading)
  
  Clause-②: no
  Metadata-protocol: none
- 57c51aa: feat(objectql): a record-currency amount is refused without its code, refused in an ungrouped raw aggregate, and refused under a summary roll-up
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **A `record`-mode amount is stored with its currency code (ADR-0144 D8 rule 4).** An insert or update that would store a value in a `currency` field declaring `currencyConfig: { currencyMode: 'record', currencyField }` while that code field is blank (absent, `null` or white space) is refused `ERR_CURRENCY_CODE_REQUIRED` / 400, with `field` naming the code field and `amountField` the amount. The server never fills a currency in. On an update, only a write that carries the amount or its code is judged, against the stored row with the payload laid over it, so an edit of another field never meets it. The `validate()` preview (`validateData`) answers the same refusal as the row's finding for an insert and for a by-id update, so a dry run does not pass a row the write refuses. The code is registered under `@objectstack/objectql` in the ADR-0112 error-code ledger.
  - **A raw aggregate over a `record`-mode amount groups by its code field (ADR-0144 D6).** `sum`, `avg`, `min` and `max` over such a field through `engine.aggregate` are refused `INVALID_FIELD` / 400 unless `groupBy` names the code field; grouped, each currency totals on its own. `count` and `count_distinct` are not judged. Before, USD 100 and EUR 100 summed to 200 under one label.
  - **A `summary` roll-up over a `record`-mode amount is refused at registration (ADR-0144 D6).** `sum` / `avg` / `min` / `max` of such a child field is refused `INVALID_METADATA` / 422 (`RecordCurrencySummaryRefusedError`) at whichever object's registration completes the pair. Before, child rows of USD 100 and JPY 15000 rolled up to 15100. Use `count`, or roll up a stored home-currency amount.
  - **`inferFormulaReturn` carries a record currency (`@objectstack/formula`).** A formula over a `record`-mode amount now declares `returnType: 'currency'` with `currencyConfig: { currencyMode: 'record', currencyField }`, the code field its sources name, instead of a tenant-default (`dynamic`) amount. Two record-mode amounts naming different code fields, or a record-mode amount meeting a `fixed` or `dynamic` one, are not one currency and are not stamped as money.
  - **Nothing to migrate.** `currencyMode: 'record'` is new; no field declared before it meets any of these refusals.
- c946cb9: feat(formula): a CEL syntax refusal keeps the engine's own fault code and the source range it points at, so an editor can say what is wrong and where in its own words (#27904)
  
  Clause-②: no
  Metadata-protocol: none
  
  `validateExpression`'s catch-all CEL refusal, `invalid-cel`, now carries two optional params beside `role` and `detail`:
  
  - `celCode` — cel-js's own code for the fault, read off its error object: the parser's for a syntax fault (`unexpected_token` when an operand or the end is missing, `expected_token` when a closing `)` / `]` / `}` is missing, `unexpected_character`, `unterminated_string`, …) or the checker's for a type fault (`no_such_overload`, …).
  - `pos` — `{ start, end }`, the UTF-16 offsets into `source` that the engine points at (`end` exclusive). A missing `)` reads `start === end === source.length`.
  
  Both are absent when the engine reported none, and `pos` is absent when the engine read a source the platform rewrote first (the null-guard ternary lowering), since a range into that text would point at characters the author never wrote. A guessed `0` is never written.
  
  `EvalError.pos`, declared before and never filled, is now filled by `celEngine.compile` and `celEngine.evaluate` for a cel-js parse, check or evaluation fault that carries a range, on the same terms.
  
  The refusal's `message` is unchanged, byte for byte, and so are the codes and the params of every other refusal.
- c16040d: fix(objectql,formula): a formula field whose `date()` / `datetime()` is handed text it cannot parse is a reported evaluation fault, not a silent null
  
  Clause-②: no
  Metadata-protocol: none
  
  A formula field such as `date(record.first)` on a row whose `first` holds text that is not a date (`"grace"`) read `null`, the same bytes an empty `first` gives, and nothing was logged. `date()` / `datetime()` answer an invalid Date for such text, the evaluator reports that as a success, and the invalid Date serializes to `null`, so the once-per-field formula fault line never fired.
  
  - **The field now reports it.** The read path (`find`, `findOne` and a write's response) treats that invalid Date as an evaluation fault: the field reads `null` exactly as before, and the engine's logger gets the one `warn` line per object and field per engine instance that every other formula fault gets. The line says that `date()` / `datetime()` take ISO text, a timestamp or epoch milliseconds. The record's text is not quoted in the log. A date function over the bad value (`addDays(date(record.first), 1)`) reports the same way.
  - **An empty source is not a fault.** `null`, empty or blank text still reads `null` with no line.
  - **Predicates are unchanged.** `date()` still answers the same invalid Date, so `date(record.d) == today()` over non-date text is still `false`, and `visibleWhen`, validation rules and filters answer as before. `isoDate()` and `daysBetween()` over it still refuse at evaluation.
  - **`@objectstack/formula` gains `isUnparseableDate(value)`**: `true` for the invalid Date `date()` / `datetime()` (or `addDays` / `addMonths` over it) answered for non-empty text they could not parse, `false` for everything else, including an invalid Date from an empty source. It reads a weakly held mark and never changes what any function returns.
  - **What a read returns over the wire does not move.** In process, `ObjectQL#find` now hands back `null` for such a field where it handed back an invalid `Date`; serialized, both are `null`.
- Updated dependencies [ea025d3]
- Updated dependencies [0ea90c7]
- Updated dependencies [dbf7e04]
- Updated dependencies [a9f654e]
- Updated dependencies [b49b752]
- Updated dependencies [d8a9cc5]
- Updated dependencies [b53d9f3]
- Updated dependencies [8eeb3b3]
- Updated dependencies [4f05de4]
- Updated dependencies [95f818d]
- Updated dependencies [b3f7344]
- Updated dependencies [d90657b]
- Updated dependencies [ff26bc4]
- Updated dependencies [21a13f1]
- Updated dependencies [c68869c]
- Updated dependencies [162f668]
- Updated dependencies [43714ca]
- Updated dependencies [63e3873]
- Updated dependencies [9bf6598]
- Updated dependencies [d9bf777]
- Updated dependencies [bb91ae8]
- Updated dependencies [d434481]
- Updated dependencies [f9f27a0]
- Updated dependencies [02b1392]
- Updated dependencies [c26d643]
- Updated dependencies [13e85be]
- Updated dependencies [13dc413]
- Updated dependencies [eab4bba]
- Updated dependencies [e438a55]
- Updated dependencies [2205863]
- Updated dependencies [9fab076]
- Updated dependencies [74801d1]
- Updated dependencies [17b5152]
- Updated dependencies [031d97a]
- Updated dependencies [0c47e87]
- Updated dependencies [e01edb2]
- Updated dependencies [f79fa74]
- Updated dependencies [b358e79]
- Updated dependencies [5374967]
- Updated dependencies [8a218fc]
- Updated dependencies [1539aad]
- Updated dependencies [cdd9f0a]
- Updated dependencies [3fe9d25]
- Updated dependencies [2ecf6a7]
- Updated dependencies [fbe344b]
- Updated dependencies [354dfcd]
- Updated dependencies [d887aa9]
- Updated dependencies [39fd5fb]
- Updated dependencies [81b4599]
- Updated dependencies [c13ef04]
- Updated dependencies [6eaf404]
- Updated dependencies [79ed6f7]
- Updated dependencies [40320f1]
- Updated dependencies [49d652e]
- Updated dependencies [0fb0dda]
- Updated dependencies [e3470ed]
- Updated dependencies [9ac5ae5]
- Updated dependencies [c082af6]
- Updated dependencies [6dbff8e]
- Updated dependencies [c63ce2a]
- Updated dependencies [12b5aec]
- Updated dependencies [8b1740a]
- Updated dependencies [b88519e]
- Updated dependencies [e5b5c5b]
- Updated dependencies [10f27b6]
- Updated dependencies [fe9e856]
- Updated dependencies [d4ff1a0]
- Updated dependencies [ae16687]
- Updated dependencies [efdf11a]
- Updated dependencies [2655ebd]
- Updated dependencies [14e9685]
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
- Updated dependencies [73b7270]
- Updated dependencies [6762dd9]
- Updated dependencies [556f323]
- Updated dependencies [b445807]
- Updated dependencies [6abcb72]
- Updated dependencies [7735d1d]
- Updated dependencies [86edcaf]
- Updated dependencies [ad3a640]
- Updated dependencies [fbaacfe]
- Updated dependencies [dbf576b]
- Updated dependencies [4fa4f2c]
- Updated dependencies [76b4ae4]
- Updated dependencies [0368504]
- Updated dependencies [6663a66]
- Updated dependencies [fbb8bec]
- Updated dependencies [aad9ad5]
- Updated dependencies [e0aed00]
- Updated dependencies [72b08ee]
- Updated dependencies [bf658d1]
- Updated dependencies [3702be4]
- Updated dependencies [4a5396b]
- Updated dependencies [9d29223]
- Updated dependencies [7538f27]
- Updated dependencies [21c4bdd]
- Updated dependencies [2c683cf]
- Updated dependencies [86c9d53]
- Updated dependencies [bfdaba4]
- Updated dependencies [8441a01]
- Updated dependencies [0027c4a]
- Updated dependencies [684f2f6]
- Updated dependencies [869fa76]
- Updated dependencies [74aae1e]
- Updated dependencies [2b4b970]
- Updated dependencies [e063a87]
- Updated dependencies [7811c3f]
- Updated dependencies [755e285]
- Updated dependencies [07585bf]
- Updated dependencies [2695de7]
- Updated dependencies [0a4b0fb]
- Updated dependencies [b373263]
- Updated dependencies [d3b0a40]
- Updated dependencies [a68430a]
- Updated dependencies [6da8c3c]
- Updated dependencies [1ea3fe9]
- Updated dependencies [3e0fd7a]
- Updated dependencies [f552fa8]
- Updated dependencies [dc4755c]
- Updated dependencies [4793aa4]
- Updated dependencies [3a054cb]
- Updated dependencies [f934a41]
- Updated dependencies [0c64014]
- Updated dependencies [a7bdac4]
- Updated dependencies [c3842ac]
- Updated dependencies [916531a]
- Updated dependencies [7e3822c]
- Updated dependencies [3cc45cc]
- Updated dependencies [3a2f4c0]
- Updated dependencies [5b7dbb8]
- Updated dependencies [8d36669]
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
- Updated dependencies [b357250]
- Updated dependencies [75c2658]
- Updated dependencies [35f2055]
- Updated dependencies [fb4e0bb]
- Updated dependencies [7d846b5]
- Updated dependencies [fc5d509]
- Updated dependencies [71de060]
- Updated dependencies [6fd87b7]
- Updated dependencies [d359857]
- Updated dependencies [3238750]
- Updated dependencies [f23e051]
- Updated dependencies [bed8306]
- Updated dependencies [04c8930]
- Updated dependencies [001c04b]
- Updated dependencies [8ce974c]
- Updated dependencies [2d3aa8c]
- Updated dependencies [85a1b9d]
- Updated dependencies [361ea24]
- Updated dependencies [ea1751b]
- Updated dependencies [3fd4d6b]
- Updated dependencies [a00f335]
- Updated dependencies [700ec85]
- Updated dependencies [8bceb6a]
- Updated dependencies [8771726]
- Updated dependencies [ef0f6a1]
- Updated dependencies [9eaa209]
- Updated dependencies [ba0084e]
- Updated dependencies [462935d]
- Updated dependencies [0ecc2c4]
- Updated dependencies [d6e0967]
- Updated dependencies [519089e]
- Updated dependencies [16e7a80]
- Updated dependencies [044d201]
- Updated dependencies [12333ba]
- Updated dependencies [e7a6cc7]
- Updated dependencies [4d278c9]
- Updated dependencies [76bf6c5]
- Updated dependencies [1a95c74]
- Updated dependencies [5114b0e]
- Updated dependencies [e62dcc5]
- Updated dependencies [0c1829a]
- Updated dependencies [bc02a77]
- Updated dependencies [36fa4ff]
- Updated dependencies [c594e1c]
- Updated dependencies [e170d42]
- Updated dependencies [f5a400a]
- Updated dependencies [7b293c4]
- Updated dependencies [3fb74b6]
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
- Updated dependencies [2081a5e]
- Updated dependencies [892eb66]
- Updated dependencies [2cba2eb]
- Updated dependencies [bf03ebb]
- Updated dependencies [2c3574c]
- Updated dependencies [1335c6b]
- Updated dependencies [bdb19ca]
- Updated dependencies [d8c611d]
- Updated dependencies [ec0316e]
- Updated dependencies [8bb2417]
- Updated dependencies [2ac698b]
- Updated dependencies [462b4f9]
- Updated dependencies [138dacf]
- Updated dependencies [7f4258f]
- Updated dependencies [1ac1c24]
- Updated dependencies [97ca257]
- Updated dependencies [104cd1a]
- Updated dependencies [f1d795b]
- Updated dependencies [b3d1415]
- Updated dependencies [078e581]
- Updated dependencies [18e4ac1]
- Updated dependencies [51058ef]
- Updated dependencies [f125ce4]
- Updated dependencies [b16ee8b]
- Updated dependencies [86d0a8c]
- Updated dependencies [d089dac]
- Updated dependencies [3557366]
- Updated dependencies [29c70ca]
- Updated dependencies [b5e7ba5]
- Updated dependencies [38a278b]
- Updated dependencies [bb82da1]
- Updated dependencies [85ea12f]
- Updated dependencies [e9fb529]
- Updated dependencies [7b55ea9]
- Updated dependencies [53dda03]
- Updated dependencies [ba1f164]
- Updated dependencies [20f052d]
- Updated dependencies [9467a1b]
- Updated dependencies [8b65633]
- Updated dependencies [c268b72]
- Updated dependencies [d68d129]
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
- Updated dependencies [2c881fb]
- Updated dependencies [1bdf674]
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
- Updated dependencies [a81b7cb]
- Updated dependencies [eeb3117]
- Updated dependencies [a5fcd06]
- Updated dependencies [56076fd]
- Updated dependencies [fdb9a07]
- Updated dependencies [57958aa]
- Updated dependencies [59775a0]
- Updated dependencies [744211f]
- Updated dependencies [87956dc]
- Updated dependencies [3482f3d]
- Updated dependencies [a6a369e]
- Updated dependencies [5c4e752]
- Updated dependencies [4ab2e7e]
- Updated dependencies [589049b]
- Updated dependencies [d0f308c]
- Updated dependencies [4dc41e6]
- Updated dependencies [eb05ea2]
- Updated dependencies [55a4898]
- Updated dependencies [f87239a]
- Updated dependencies [2ae8c89]
- Updated dependencies [a4daa85]
- Updated dependencies [b64980a]
- Updated dependencies [bbb98c4]
- Updated dependencies [1bb9536]
- Updated dependencies [2bf71ce]
- Updated dependencies [c1af99c]
- Updated dependencies [99a6a78]
- Updated dependencies [1a8ba3f]
- Updated dependencies [1a8ba3f]
- Updated dependencies [3ac22c9]
- Updated dependencies [ceef714]
- Updated dependencies [b388cfe]
- Updated dependencies [672bda0]
- Updated dependencies [3e54f99]
- Updated dependencies [710c2da]
- Updated dependencies [5d759b1]
- Updated dependencies [cfd237f]
  - @objectstack/spec@18.3.0

## 18.2.0

### Patch Changes

- be531f6: feat(spec,core,objectql,driver-sql,formula,driver-mongodb,service-analytics): a filter compares a datetime column against now shifted by whole days held on the record (`{ $now: true, addDays }`)
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  Ruling-ref: 6415710193
  
  An analytics dataset could not say "opened longer ago than this ticket's own SLA": the comparand grammar had a `{ $field, addDays }` pair for two columns of the record and `{N_days_ago}` placeholders for a fixed number of days, but nothing that anchored at the current instant and read the number of days off the row. Authors fell back to a literal day count, which drifts from every record whose SLA differs.
  
  `FilterCondition` gains a now-anchored comparand, legal exactly where a `{ $field }` reference is — as the whole comparand of `$eq` / `$ne` / `$gt` / `$gte` / `$lt` / `$lte`, on a `date` or `datetime` column:
  
  ```ts
  // opened more than review_sla_days_offset days ago — the column holds NEGATIVE days
  { opened_at: { $lt: { $now: true, addDays: { $field: 'review_sla_days_offset' } } } }
  // on or after thirty days ago
  { closed_on: { $gte: { $now: true, addDays: -30 } } }
  ```
  
  - **`@objectstack/spec`.** `NowAnchorSchema` (`data/filter.zod.ts`): `$now` is the literal `true`, `addDays` is REQUIRED — an integer of any sign or a `{ $field }` reference to a numeric column of the same record, the `addDays` grammar `FieldReferenceSchema` already carries; there is no `subDays`, and the unshifted instant stays the `{now}` placeholder. The `FilterCondition` door refuses a malformed anchor in the anchor's own words, and an anchor as an `$in` / `$nin` member or a `$between` endpoint by name, as it refuses a reference there. `filter.mdx` and the authorable surface document the shape.
  - **`@objectstack/core`.** `resolveFilterTokens` pins `$now` to the tree's one instant (the `now` every `{N_days_ago}` in the tree resolves from), as an ISO string, so every executor sees `{ $now: '<ISO>', addDays }`; an anchor without `addDays` is `INVALID_FILTER` / 400 there.
  - **`@objectstack/driver-sql`.** SQL push-down compiles the anchor on SQLite, PostgreSQL and MySQL through the `addDays` arithmetic (`crossFieldOffsetExpr`), with the instant bound in the target column's storage form: a `datetime` column keeps the time of day, a `date` column meets the instant's UTC calendar day. A NULL offset column is zero days (`coalesce`). The predicate is total: an ordering and `$eq` need the target to have a value, `$ne` holds when it has none or differs, so `$not` takes exactly the complement. The offset column is held to the same-table rules the `addDays` pair's is (declared, numeric, same table, never the tenant-isolation column); a non-temporal target, a malformed anchor and every other position are refused with the operands withheld from the message and the diagnostic in the server log.
  - **`@objectstack/formula`.** `matchesFilterCondition` resolves the anchor in the form of the stored value it meets (a calendar day stays a calendar day), so the memory path answers the SQL path's rows; `$now: true` reads the evaluator's clock for a caller with no resolver seam.
  - **`@objectstack/objectql`.** `aggregations[i].filter` and `having` judge the anchor by `where`'s rules (temporal target, declared numeric offset) before any row is read, and evaluate it per row through the formula evaluator.
  - **`@objectstack/service-analytics`.** `NativeSQLStrategy` declines a query carrying an anchor, as it declines a `{ $field }` comparand, so a dataset filter or measure filter routes to the engine path where the driver compiles it; a dataset's authored `$now: true` is pinned by the service's own token seam.
  - **`@objectstack/driver-mongodb`.** Refuses the anchor in every position (`INVALID_FILTER` / 400) rather than translating it as a literal sub-document.
  
  Pinned on the drivers' cross-field conformance corpus (`CROSS_FIELD_NOW_CASES` / `CROSS_FIELD_NOW_REFUSALS`, exported from `@objectstack/driver-sql`) on both execution paths, and on the analytics dataset shape the ruling was made for.
- 8061f33: chore(packages): publishing metadata — per-format types in `exports`, declared `sideEffects`, and a README for the 18 published packages without one
  
  Clause-②: no
  Metadata-protocol: none
  
  Measured on a fresh `origin/main` build of all 73 published packages outside `ui/`, each staged as `npm pack` would ship it, with publint 0.3.25 and @arethetypeswrong/cli 0.18.5. Before: 73 of 73 packages carried at least one publint message and 48 carried an attw problem. After: 3 packages carry a publint message and 16 carry an attw problem, each remaining class needing a change this one deliberately does not make — an export-map shape change, or a dual-build fix in `@objectstack/core`.
  
  - **Types per module format.** On 38 manifests one `types` entry served both formats, so a TypeScript consumer importing the ESM build was handed the CJS declarations — every one of attw's 38 `FalseCJS`. Each `{types, import, require}` entry becomes `{import: {types, default}, require: {types, default}}` pointing at the declaration file the same tsup run already emits for that format. No subpath is added or removed, and no JavaScript target moves. `@objectstack/core` keeps its single `types` entry: its `.d.ts` and `.d.cts` declare the same classes with private members, so serving them per format gives a consumer that reaches `core` through both resolution modes two incompatible `ObjectKernel` types, which is `@objectstack/plugin-dev`'s declaration build (it awaits `import('@objectstack/objectql')` inside a CommonJS build). Its `FalseESM` therefore stays, measured and unfixed here.
  - **`sideEffects` on the 72 manifests that declared none**, read per package rather than set in bulk: `@objectstack/service-cluster-redis` registers its `redis` cluster driver at module load and `create-objectstack`'s bin reaches its program through a bare import, so both declare their entry files side-effectful; everything else is `false`.
  - **`publishConfig: { access: 'public' }`** on the 17 that had none, the value the other 56 already declare.
  - **`type`** on the 39 that shipped `.js` without declaring a format — every `.js` under their `dist/` was read first and is CommonJS, which is what the absent field already meant — **`engines.node >= 22.0.0`** on the 22 that had no `engines`, and **`repository.url`** as the full `git+https://` git URL on 71.
  - **A README for 18 published packages that had none**: one paragraph, the first import a reader writes, and a link to the package's docs page. They are the pages npm renders, and for these 18 npm rendered nothing.
- 14b5597: fix(formula,core,react): a template's formatter locale comes from a reserved context channel, so a root named `locale` is just a value, and the console passes the viewer's display locale
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling, object definition, stored row or stored shape is added, removed, renamed or re-shaped. What changes is which input sets the template dialect's formatter locale: the evaluate context's own `locale` field instead of a root named `locale`. A template that names a root `locale` keeps compiling and rendering; its hole still prints that value, only the number and date formatting no longer follows it. There is nothing for `objectstack migrate meta` to rewrite. The other categories are closed on facts: every package publishes (not unpublished); no ADR-0087 id is named or touched (not registered or already-registered); and no runtime interface, type or export is removed or narrowed: `EvalContext` gains an optional member and `fillTemplateHoles` an optional trailing argument (not runtime-interface-only, type-surface-only or runtime-export-retired). -->
  
  The `template` dialect's formatters (`number`, `currency`, `percent`, `date`, `datetime`) used to take their locale from `extra.locale`, the same bag a caller passes the template's roots in. A template's roots are author-visible values, so a bulk action param or a flow variable named `locale` silently set the locale of every formatted value in the sentence, and no caller ever passed the viewer's locale.
  
  - **`@objectstack/formula`**: `EvalContext` gains `locale?: string`, a reserved channel like `timezone`. It is not bound as a variable, and the template engine reads its formatter locale from it alone, defaulting to `en-US` when unset or empty. `extra.locale` is no longer read.
  - **`@objectstack/service-automation`**: a flow text slot's formatters render in `en-US`, and a flow variable named `locale` is a value like any other. The renderer's doc said the variable was also the formatters' locale; that line is gone.
  - **`@object-ui/core`**: `fillTemplateHoles(source, roots, locale?)` passes `locale` on the engine's reserved channel, apart from the roots. `ActionRunner.setDisplayLocale(read)` installs where the runner reads the viewer's display locale; `confirmText` and `successMessage` templates format in it, and a `callContext` dispatch keeps it.
  - **`@object-ui/react`**: `<ActionProvider>` and `useActionRunner` install `useDisplayLocale()` on the runner they build, read when a template is filled, so a locale switch reaches a runner built before it.
  
  **BREAKING** (a narrowing) for a caller that set the formatter locale through a root: a template evaluated with `extra: { locale }` (or a flow variable named `locale`) now formats in `en-US` and prints the value only where a hole names it. None was found in this repository: the one test that did so now passes `locale` on the context. What to do: pass the locale as the evaluate context's `locale` (`templateEngine.evaluate(expr, { extra: roots, locale })`), or as `fillTemplateHoles`'s third argument.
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
- Updated dependencies [5e113b3]
- Updated dependencies [493a6c4]
- Updated dependencies [d65cbb6]
- Updated dependencies [f00e8d5]
- Updated dependencies [d1663ba]
- Updated dependencies [2163e80]
- Updated dependencies [b00fc55]
- Updated dependencies [dd5e355]
- Updated dependencies [e2a4b6a]
- Updated dependencies [3446d43]
- Updated dependencies [436d284]
- Updated dependencies [dc71845]
- Updated dependencies [6d9d3ef]
- Updated dependencies [be531f6]
- Updated dependencies [f0b33ee]
- Updated dependencies [9ca36b1]
- Updated dependencies [39a78b1]
- Updated dependencies [c8cb510]
- Updated dependencies [9494dd8]
- Updated dependencies [8061f33]
- Updated dependencies [617f27e]
- Updated dependencies [b029c90]
- Updated dependencies [495fa07]
- Updated dependencies [3b480e0]
- Updated dependencies [af13616]
- Updated dependencies [4548ba3]
- Updated dependencies [6a2866a]
- Updated dependencies [3a2d38c]
- Updated dependencies [17f8217]
- Updated dependencies [5e7cf63]
- Updated dependencies [6e47e16]
  - @objectstack/spec@18.2.0

## 18.1.0

### Minor Changes

- 9d96b2b: fix(formula): `has()` over a selection whose receiver is an index or a call result evaluates as a presence test, as the CEL spec defines it
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  The CEL spec defines `has(e.f)` for any expression `e`. The engine used to refuse every such argument whose selection chain was not rooted in a plain name — `has(data.environments[0].storage.usedMb)`, `has(record.items[0].name)`, `has(dyn(x).y)` — with `has() invalid argument`, at evaluation and at `compile` / `validateExpression` alike. A page or view `visibleWhen`, whose publish gate checks syntax but not types, published such a predicate and then failed open in the console.
  
  - **What now works.** The call is a presence test on the last field: `true` when the receiver has the key, `false` when it does not, and a fault (`No such key`) when a step before the last one is absent, exactly like `has(record.a.b)`. `evaluate`, `compile`, `validateExpression`, `firstUndeclaredReference` and `inferCelType` all give that one answer.
  - **What widens.** Object, flow, action, sharing-rule and hook predicates that `validateExpression` used to refuse for this argument now pass. They evaluate as written.
  - **What is still refused.** An argument the spec itself refuses: a bare name (`has(status)`) or an index as the last step (`has(record.items[0])`). Test a key with `'key' in m`, or a list position with `size(list) > n`.
  - **Nothing to migrate.** A predicate already written in the `'key' in e` form keeps working and answers the same.

### Patch Changes

- 9127f23: fix(lint)!: `os build`, `os validate`, `os lint` and the email template publish door refuse a hole in an HTML body that sits where the mail renderer's encoding does not suit it (#25189)
  
  Clause-②: no (narrowing: an email template whose `bodyHtml` places a hole outside the supported placements is refused at the three CLI commands and at the publish door, where it passed)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling, object definition or stored shape is added, removed, renamed or re-shaped, and no stored row is read, rewritten or converted, so there is nothing for `objectstack migrate meta` to rewrite. What changes is the verdict the authoring doors give an email template whose HTML body places a hole outside the supported placements. A stored template keeps rendering and is judged at its next publish, and the remedy is the author moving the hole, which no ledger entry can derive. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id covers this verdict (not already-registered); and the change is a lint verdict, not a declaration (not runtime-interface-only or type-surface-only). -->
  
  **BREAKING** (an authoring accept set narrows), shipped as `patch` because the change is not to the metadata protocol (maintainer ruling A on #25105).
  
  The mail renderer encodes a double-braced hole for HTML text and leaves a triple-braced hole unencoded. The template's author decides where each hole sits, and that one encoding is right for some placements and not for others. A new gating authoring rule, `email-template-hole-placement` (`validateEmailTemplateHolePlacements`), classifies every hole in a template's `bodyHtml` by where it sits in the markup and refuses each one outside the supported placements.
  
  - **Supported:** a double-braced hole in element text, or in a quoted attribute value that is read as plain text; and a triple-braced hole only when it reads a variable the template declares with `type: 'url'` and forms the whole value of a double-quoted `href`.
  - **Refused:** every other placement, by class. These are attributes read as a URL, event-handler attributes, `style` attributes, attributes read as markup, unquoted attribute values, holes inside a tag, script- and style-like elements, comments, and SVG or MathML content. A triple-braced hole outside the one supported shape is refused as well.
  - **FROM:** such a template passed `os build`, `os validate` and `os lint`, and an active `email_template` write answered 200.
  - **TO:** the CLI commands report an `error` finding at `emailTemplates[i].bodyHtml`, and the write answers the existing `422 INVALID_METADATA` with the same issue. The message names the hole, its offset and its placement, and the hint names the supported placements. No new error code is added.
  - **Unchanged:** `subject` and `bodyText` are not judged, because the renderer writes them as plain text. A draft save is not judged. A stored template is not migrated, not refused on read and not judged at send or at boot. It keeps rendering until its next publish, and that publish is judged.
  - **Measured before crossing:** none of the 76 HTML bodies in the HotCRM reference application, and none of the templates this repository ships, is refused. The five bodies the rule did refuse were documentation examples and test fixtures, and each now uses the supported link shape.
  - **`@objectstack/formula` (patch):** the classifier the rule reads, `judgeMailHtmlHoles`, is exported with its supported-placement list and labels. `@objectstack/plugin-email`'s built-in template pin reads the same classifier and holds its hole grammar to the renderer's.
  - **`@objectstack/spec` (patch):** one conversion's example templates now declare their link variable with `type: 'url'` and place it in an `href`. No schema, conversion behaviour or export changes.
  - **The fix for an author:** move the hole into element text or a quoted plain-text attribute. For a link, declare the variable with `type: 'url'` and write it triple-braced as the whole double-quoted `href` value.
- Updated dependencies [448374d]
- Updated dependencies [7cacad5]
- Updated dependencies [df8bb40]
- Updated dependencies [0091d84]
- Updated dependencies [5e9b100]
- Updated dependencies [7532ea3]
- Updated dependencies [fde7456]
- Updated dependencies [de9cd1f]
- Updated dependencies [925fd07]
- Updated dependencies [e7befa7]
- Updated dependencies [55d7aab]
- Updated dependencies [0715fac]
- Updated dependencies [60b42cd]
- Updated dependencies [b9a79ef]
- Updated dependencies [63085c3]
- Updated dependencies [0b8bce4]
- Updated dependencies [2069b81]
- Updated dependencies [1862d8d]
- Updated dependencies [30d21f6]
- Updated dependencies [eddffc3]
- Updated dependencies [69712d5]
- Updated dependencies [e939357]
- Updated dependencies [045858f]
- Updated dependencies [baedcec]
- Updated dependencies [03c12a5]
- Updated dependencies [386f60f]
- Updated dependencies [28c9a2c]
- Updated dependencies [2354058]
- Updated dependencies [edcc8ce]
- Updated dependencies [fccbd9d]
- Updated dependencies [c8f4c43]
- Updated dependencies [02ad31a]
- Updated dependencies [03966ce]
- Updated dependencies [e3aa111]
- Updated dependencies [863c580]
- Updated dependencies [7f5b19d]
- Updated dependencies [14e7239]
- Updated dependencies [fe0ec2b]
- Updated dependencies [dfab597]
- Updated dependencies [9127f23]
- Updated dependencies [24360dc]
- Updated dependencies [ecb4e69]
- Updated dependencies [bda53bb]
- Updated dependencies [b964ea1]
- Updated dependencies [9019af9]
- Updated dependencies [45f9962]
- Updated dependencies [e5eab06]
- Updated dependencies [dc532e8]
- Updated dependencies [5f30f00]
- Updated dependencies [7db1697]
- Updated dependencies [f5b6b3f]
- Updated dependencies [f4112a7]
- Updated dependencies [303aef0]
- Updated dependencies [d12e650]
- Updated dependencies [830a63a]
- Updated dependencies [1000cc7]
- Updated dependencies [bdf762c]
- Updated dependencies [27b3f1f]
- Updated dependencies [7c68b10]
- Updated dependencies [025f6de]
  - @objectstack/spec@18.1.0

## 18.0.0

### Minor Changes

- ca426cb: **Shipped in 18.0.0-next.5**, whose CHANGELOG missed this entry; listed here one prerelease late.
  
  feat(formula): `current_user.hasCapability(name)` — a page predicate can ask whether the viewer holds a system capability, from the same list the action gate reads
  
  Clause-②: yes (widening)
  
  - **The predicate.** The CEL standard library registers `hasCapability` beside `can`, receiver-only, so the one spelling is `current_user.hasCapability('<name>')` (the `user` / `ctx.user` / `os.user` aliases work too). It answers `true` when the name is in the acting subject's held system capabilities and `false` when it is not. A name no action declares is just a string: there is no registry lookup.
  - **The data.** `EvalContext` gains `systemPermissions` (type `EvalSystemPermissions`, a list of capability names): the `systemPermissions` array of the published `/auth/me/permissions` response, unchanged — the list an action's `requiredPermissions` is checked against (ADR-0066 D4). `PermissionBinding` gains the same field, optional. Pass it beside `permissions`:
  
    ```ts
    celEngine.evaluate(expr, { user, permissions: toEvalPermissions(me.objects), systemPermissions: me.systemPermissions });
    ```
  
  - **Loud, like `can`.** With no `systemPermissions` on the context the call fails (`ok: false`, `kind: 'runtime'`) rather than answering; an empty list is a real answer and evaluates to `false`. A non-list, a non-string or empty name, or a receiver that is not the acting subject fails the same way. A bare `hasCapability(name)` does not resolve.
  - **The authoring gate.** The visibility-predicate rule's function-existence check reads the evaluation environment, so a page `visibleWhen` calling `current_user.hasCapability(…)` now passes `os validate`, `os lint` and `os build`, where before it was refused as an unknown function (`visibility-predicate-unknown-function`). An invented sibling (`hasCapabilities`) is still refused.
  - **`can` points at it.** `current_user.can(object, verb)` with a verb outside the object-permission vocabulary still fails, and its message now names `current_user.hasCapability('<name>')` for a capability question.
  - **Docs.** The page component `visibleWhen` describe names `current_user.hasCapability('<name>')` as the way to gate a component on a capability: `visibleWhen` hides, `requiredPermissions` refuses.
  - **Hosts.** A host that evaluates page predicates supplies the list for the predicate to answer; one that does not makes it fail, and a failing page `visibleWhen` renders the component.
- 2b61f2d: A flow TEXT slot — a `notify` node's `title` and `message`, a `screen` node's `title` and `description`, a refusing `end` node's `message` — reads ADR-0032 §3's `{{ }}` template holes, rendered by the formula template engine over the flow's variables. A single-brace `{…}` token in one is refused at `objectstack validate`, at `registerFlow` and by the node's contract, with the `{{ }}` spelling of each token.
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: registered flow-text-slot-single-brace-refused -->
  
  **BREAKING**: an accept-set narrowing on a published authoring surface, shipped as `major` on the v18 line (`.changeset/pre.json` is open on `main` in `next` pre mode, so the release is `18.0.0-next.*`).
  
  **Why.** ADR-0032 Decision 3 fixes one template delimiter: "One delimiter, `{{ }}`; single `{ }` deleted." The notify pair was already typed as `template` slots, while the executor read the single brace, so a flow carried two template dialects and an author who met both mixed them.
  
  **What changes.**
  
  - **The renderer.** The text slots render through one renderer inside `@objectstack/service-automation` (package-internal; the package's public exports do not change): `{{ path }}` and `{{ path | formatter[:arg] }}` holes, every other character literal. A hole reads a flow variable by name (`{{ record.name }}`, a node output `{{ lookup.result }}`, an index `{{ rows.0.subject }}` or `{{ rows[0].subject }}`, and a `$`-named one: `{{ $error.message }}`). `null` and an absent path render nothing, an object or array renders as JSON, a `Date` as its ISO text; the ADR-0032 formatters make the rest explicit (`{{ amount | currency }}`, `{{ due | date:long }}`). A hole holds no logic.
  - **The refusal.** One judge in `@objectstack/spec/automation` (`textSlotTemplateRefusal`, `flowNodeTextSlotSources`, `FLOW_NODE_TEXT_SLOTS`, `TEXT_SLOT_TEMPLATE_REFUSAL`): `NotifyConfigSchema`, `ScreenConfigSchema` and `EndConfigSchema` refuse a single-brace token at the slot's key; `registerFlow` and `objectstack validate` (`expression-invalid`, `error`) refuse it with the same words and also compile every slot's holes, so `{{ a + b }}` or an unknown formatter is refused before a run. A stored flow carrying one is skipped at boot with a warn naming it. Past the doors, a hole that does not compile fails the node with a guard refusal, which a `fault` edge does not route.
  - **`@objectstack/formula`.** A template hole's path may contain `$` (`{{ $error.message }}`): a widening of the hole grammar, so a host scope's `$`-named variable has a template spelling. An unbound one renders nothing, like any unknown path.
  - **`flow-double-brace-interpolation`** no longer flags `{{ }}` on the text slots, and its hint names them as the only `{{ }}` positions; a bare `$ref.x` outside the holes of a text slot is flagged with the hole spelling.
  - **Unchanged:** the value slots are CEL's.
  
  **Not converted.** No ADR-0087 D2 conversion rewrites `{x}` to `{{ x }}`. The two renderers were run over the same variables: a path renders the same text for a string, a number, a boolean, `null`, an absent key or variable, an ISO date string, an object or an array, but a `Date` value rendered JSON-quoted under the 17.x interpolator (`"2026-10-08T09:30:00.000Z"`, quotes included) and as its ISO text now, and a screen or `end` text that was one token holding an object, an array or a `Date` rendered `String(value)` (`[object Object]`). So the rewrite is the author's to check; the D3 record is the semantic entry `flow-text-slot-single-brace-refused`.
  
  ## FROM → TO
  
  | you wrote | write instead |
  |:--|:--|
  | `title: 'Deal won: {record.name}'` | `title: 'Deal won: {{ record.name }}'` |
  | `message: 'Failed: {$error.message}'` | `message: 'Failed: {{ $error.message }}'` |
  | `message: 'Total {amount * 2}'`, `'{round(x)}'` | compute it first — `assignments: { v: { dialect: 'cel', source: 'amount * 2' } }` — then `'Total {{ v }}'` (a number format is a formatter: `{{ v \| number:2 }}`) |
  | `message: 'Due {TODAY() + 7}'`, `'By {$User.Id}'` | compute it first with an `assignment` node's CEL value envelope — `assignments: { due: { dialect: 'cel', source: 'isoDate(daysFromNow(7))' }, by: { dialect: 'cel', source: 'current_user.id' } }` — then `'Due {{ due }}'`, `'By {{ by }}'` |
  
  **The one-line fix: double the braces of every path token in a text slot (`{x}` → `{{ x }}`), and compute anything else into a variable first.**
  
  **Who is affected, measured.** This repository's in-tree text-slot sites — `examples/app-showcase` (24 strings, 30 tokens) and `examples/app-todo` (5 strings, 7 tokens), all of them paths — are rewritten in this change, with the docs pages that taught the single brace (`content/docs/automation/flows.mdx`, `content/docs/getting-started/common-patterns.mdx`). Other repositories and deployed metadata were not measured here.
- 345d3f3: feat(formula): `isoDate(t)` and `isoDatetime(t)`, the string form of a CEL timestamp
  
  Clause-②: yes (widening)
  
  - **What is new.** Two CEL stdlib functions that turn a timestamp into ISO text on the UTC calendar. `isoDate(t)` returns `YYYY-MM-DD` and `isoDatetime(t)` returns `YYYY-MM-DDTHH:mm:ss.sssZ`, always with three-digit milliseconds and a `Z`. Both are in `CEL_STDLIB_FUNCTIONS`, so `introspectScope` advertises them and the build check accepts them.
  - **The bytes the flow template dialect wrote.** `isoDate(today())` is the text `{TODAY()}` wrote, `isoDatetime(now())` is the text `{NOW()}` wrote, and `isoDate(daysFromNow(n))` / `isoDate(daysAgo(n))` are the text `{TODAY() + n}` / `{TODAY() - n}` wrote, in a flow value envelope. This holds at month, year, leap-day and DST-transition instants, whatever the host's zone.
  - **`isoDate(today())` is the reference-timezone day.** `today()` is that day at UTC midnight, and `isoDate` reads the UTC calendar. Under a non-UTC reference zone, `isoDate(now())` can be a different day: it is the UTC day of the instant.
  - **Only a timestamp is accepted.** Text, a number or `null` is refused, at build when the argument's type is known and at run otherwise. It is never coerced or rendered. For ISO text, parse it first: `isoDate(date(s))`. An invalid timestamp, or one outside 0001-01-01 to 9999-12-31, is refused at run.
  - **`string(timestamp)` is still refused.** CEL defines that conversion as RFC 3339 text that drops a zero fraction, which is not the template's `.000Z`, so each shape has one spelling.
  - **No write path changes.** An envelope that returns a timestamp (`today()`, `now()`, `daysFromNow(n)`, `addDays(…)`) still evaluates to a `Date` and writes what it wrote before.
- 9af0005: The shared build validator (`@objectstack/lint`'s expression rule over `@objectstack/formula`) judges `record.<block>.<leaf>` against an object's declared read attachments (`ObjectSchema.attachedOnRead`)
  
  - **`@objectstack/lint`.** The field index the expression rule builds now adds each block an object declares under `attachedOnRead` to the names `record.<x>` resolves to, and hands the shared validator the block's declared leaves. A predicate such as `record.viewer.can_act` on an object that declares the `viewer` block is accepted where it was refused as an unknown field.
  - **`@objectstack/formula`.** `ExprSchemaHint` gains an optional `attachedOnRead` (block name → declared leaf keys). When a `record.` or `previous.` reference names a declared block, its next segment must be a leaf the block declares. Anything else is refused with the existing `unknown-field` code: `field` is the dotted path as written (`viewer.can_actt`), `suggestion` the nearest declared leaf (`viewer.can_act`), and the new optional `block` and `leaves` params carry the leaves the block declares, which the message names. No new refusal code.
  - **`@objectstack/metadata-core`.** The ADR-0106 field-level-security masker classifies the new top-level key as passed through unchanged (`OBJECT_REFERENCE_POSITIONS.attachedOnRead`): a block name and its leaf keys never name a field, so no caller's served object definition loses or gains anything.
  - **Unchanged.** An object that declares no block keeps every verdict it had, and a second segment off any other field is not judged. Index access, a method call on a block and a third segment stay unjudged.
- 94379f4: fix(formula)!: the unknown-field check judges every spelling of a `record` / `previous` member, not only the dot, so `os build` and the object save door refuse `record['typo']`, `previous['typo']`, `record.?typo` and `record[?'typo']` (#22428)
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) A refusal at `os build` and at the object save door of an expression that names an undeclared field in a non-dot member spelling: no authorable key, spelling, export or stored shape moves, and no stored row is read, rewritten or converted. A stored object whose expression is refused keeps loading until it is next saved, and the repair is the author's own (declare the field or fix the typo), which no ledger entry can derive. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id covers this verdict and this diff adds none (not registered / already-registered); and no exported TypeScript declaration changes (not runtime-interface-only / type-surface-only). -->
  
  **BREAKING**: an accept-set change, in both directions, of the `os build`, `os validate` and `os lint` verdicts and of the object save door, shipped as `minor` under the launch-window convention for accept-set narrowings. It narrows: an expression that names an undeclared field of its object in a non-dot member spelling (`record['FIELD']`, `record["FIELD"]`, `record.?FIELD`, `record[?'FIELD']`, or any of those on `previous`), or an undeclared leaf of a declared read attachment in such a spelling, is now refused where it was accepted. It widens: three shapes the dot-only regex misread as a member of the root, and refused as unknown fields, are now accepted, because none of them names a member. They are text inside a string literal (`record.name == 'record.typo'`), a root name after another root (`vars.record.x`), and a method call on the root itself (`record.size()`). No refusal code is added.
  
  `validateExpression`'s field-existence pass judges each member an expression reads on `record` or `previous` against the object's fields, and refuses an undeclared one with the `unknown-field` code. It found those members with a regex over the dot spelling, so it judged `record.typo` and `has(record.typo)` and nothing else. `record['typo']`, `record["typo"]`, `previous['typo']`, `record.?typo` and `record[?'typo']` name the same column, and they reached the evaluator with no verdict at every slot the pass judges, among them a select option's `visibleWhen`, a field's `requiredWhen` and a validation rule's condition. There the expression faults on a key the record never carries, or reads a value that never exists.
  
  The pass now reads members through the same AST member reader the relationship-traversal analysis is built on, so every spelling gets the dot spelling's verdict, did-you-mean included:
  
  - `os build`, `os validate` and `os lint` refuse an expression that names an undeclared field of its object as `record['FIELD']`, `record["FIELD"]`, `record.?FIELD`, `record[?'FIELD']` or any of those on `previous`, at `error`, with the message they already give for `record.FIELD`.
  - The object save door runs the same pass, so an object write in publish mode that carries such an expression is now refused with an `expression-invalid` issue located at the slot, the build's own finding.
  - A declared read attachment's leaf (`ObjectSchema.attachedOnRead`) is judged in the same spellings: `record.viewer['can_actt']` and `record.viewer.?can_actt` are refused like `record.viewer.can_actt`. An earlier entry in this release says index access on a read attachment stays unjudged; that describes the check before this change.
  
  **Remedy.** Declare the field on the object, or fix the typo to the field the message suggests. The spelling itself is not the defect: `record['status']`, `record.?status` and `record[?'status']` on a declared `status` are accepted, as before.
  
  **Unchanged.**
  
  - A computed key (`record[record.kind]`, `record[someVar]`) names no member before evaluation, so it is not judged.
  - A method call on a member (`record.name.startsWith('A')`) still judges the member (`name`).
  - Stored rows are not migrated or refused on read; an object stored before this change keeps loading until it is next saved, and that save is judged. Drafts are not gated.
  - Measured before crossing: the stacks this repository ships give the same expression findings before and after the change. That covers `examples/app-todo`, `examples/app-crm`, both `examples/app-multi-package` sub-stacks, the objects, actions, flows, views and pages of `examples/app-showcase`, the 51 objects `@objectstack/platform-objects` exports, and `plugin-approvals`' `sys_approval_request`, whose eight action predicates read the leaves of its declared `viewer` read attachment and pass. No in-repo producer writes a non-dot spelling of an undeclared field.
  - No public export or signature moves; only the doc comments of `ExprSchemaHint.fields` and `ExprSchemaHint.attachedOnRead` change. `analyzeRelationshipTraversals` answers exactly what it answered before: measured identical, set order included, on 4,528 analyses of the 2,264 `record` / `previous` expressions in this repository's TypeScript sources.
- e865300: A formula field can declare a currency result: `returnType: 'currency'`, with its currency in its own `currencyConfig`
  
  Clause-②: yes (widening)
  
  - **What is new in `@objectstack/spec`.** `FieldSchema.returnType` accepts `'currency'` beside `'number'`, `'text'`, `'boolean'` and `'date'`. A `currency` result is an amount of money. Its value is a bare number, as a currency field's is. Its currency is the formula field's own `currencyConfig`, the same `CurrencyConfigSchema` a currency field carries, with the same defaults and the same refusals: no `currencyConfig` means dynamic mode (the tenant default currency), and `{ currencyMode: 'fixed', defaultCurrency: 'USD' }` fixes it. Nothing is read at display time from the fields the expression references: the currency is a declaration on the formula.
  - **Readers.** The filter doors judge a formula returning `currency` as the currency field it reads like: a text operator on it is refused (`INVALID_FILTER`), and the number door judges its comparands. A formula is still not title-eligible unless it returns `text`, and is still refused for `sum` / `avg` / `min` / `max` (it has no stored column).
  - **Designer forms.** The field designer and the object designer's field grid both offer Currency as a return type. The field designer shows its Currency Config row for a formula whose return type is Currency, as it does for a currency field.
  - **What is new in `@objectstack/formula`.** `inferFormulaReturn(expression, fields)` returns the declaration authoring stamps onto a formula field, judged over the host object's declared field map: `{ returnType: 'currency' }` when the expression is provably an amount of money, plus `currencyConfig: { currencyMode: 'fixed', defaultCurrency }` when its source amounts are in one fixed currency. "Provably money" is unit checking over the expression: amounts in one currency added, subtracted, scaled by a number or a percent, divided by a number, rounded, or picked by `min` / `max` / `coalesce` / a ternary. Two different currencies, an amount multiplied by an amount, or an amount plus a plain quantity are not money. For everything it cannot prove to be money it answers exactly what `inferExpressionType` answers, so a numeric formula stays `number`. Its types `FormulaReturnDeclaration` and `FormulaSourceField` are exported with it. `inferExpressionType` is unchanged.
  - **`@objectstack/platform-objects`.** The designer help text for the return type and the currency config rows names the currency result, in all four locales.
  - **Nothing to migrate.** Every value accepted before is accepted now. To declare a formula over money as money, declare `returnType: 'currency'` and copy the source currency field's `currencyConfig` onto the formula, or run `inferFormulaReturn` and write what it returns.
- d537a31: feat(formula)!: `validateExpression` judges relationship traversal in the `value` role when the caller opts in, with formula wording
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No spec key, stored shape or authorable spelling is added, removed or renamed. `validateExpression('value', …)` with `traversalHydration: true` now reports the two traversal conflicts it already reported for `predicate`; a caller that does not pass the flag sees no change. Nothing stored changes, so there is nothing for `objectstack migrate meta` to rewrite. -->
  
  - `validateExpression('value', source, { fieldTypes, traversalHydration: true, … })` now refuses a second hop through a reference (`traversal-multi-hop`) and a reference read both through and as a plain value (`traversal-bare-and-traversed`). The messages say the formula reads null, and the repair for an empty reference is the optional read `record.LOOKUP.?FIELD.orValue('…')`. Before, the `value` role ignored the flag.
  - `findTraversalConflicts` takes an optional fourth argument, `subject` (`'predicate'`, the default, or `'formula'`), which selects that wording. The `TraversalSubject` type is exported.
  
  Without the flag, every role behaves as before.

### Patch Changes

- 4840720: perf(formula): a CEL evaluation reuses one environment instead of building the stdlib on every call, and compiles reuse the canonical parse environment
  
  Clause-②: no (an internal cache: no accept set moves, no evaluation result moves, no exported signature changes; owes the seat's review of record before the queue)
  
  - **`celEngine.evaluate` reuses one environment.** It used to build a new cel-js `Environment` and register the whole stdlib into it on every call, which objectql's formula fields reach once per row per field. The stdlib now reads `now()`, the timezone and the permission binding of `current_user.can` / `current_user.hasCapability` from a per-evaluation slot. `evaluate` saves the slot, sets it and restores it in a `finally`, so a nested or a thrown evaluation leaves the outer binding as it was. Evaluations also run a bounded per-source cache of parsed programs, keyed on the source after its row-dependent rewrites.
  - **`celEngine.compile` reuses the canonical parse environment** that `parseCelToAst` already shares.
  - Results, error kinds and error messages are unchanged. `registerStdLib`, `registerPermissionPredicate` and `registerCapabilityPredicate` keep their signatures and their behaviour.
  - Measured on one source evaluated 20,000 times: about 142 µs per evaluation before, about 3 µs after. A 25-row read of an object with three formula fields built 78 environments before and builds none after.
- Updated dependencies [ffba02e]
- Updated dependencies [29d0ed3]
- Updated dependencies [1b40780]
- Updated dependencies [ca426cb]
- Updated dependencies [4ad3ce5]
- Updated dependencies [8016a9d]
- Updated dependencies [df9d07e]
- Updated dependencies [8eac321]
- Updated dependencies [a5a781b]
- Updated dependencies [191e043]
- Updated dependencies [b12e16a]
- Updated dependencies [fbafb85]
- Updated dependencies [35450f0]
- Updated dependencies [1e8b628]
- Updated dependencies [12d1476]
- Updated dependencies [14ccb1d]
- Updated dependencies [c0803b0]
- Updated dependencies [4bc3bec]
- Updated dependencies [1f949da]
- Updated dependencies [ecb7b44]
- Updated dependencies [41edf73]
- Updated dependencies [1c1144f]
- Updated dependencies [3983965]
- Updated dependencies [0c910d5]
- Updated dependencies [317cddd]
- Updated dependencies [fec87e7]
- Updated dependencies [dac99c2]
- Updated dependencies [0d3ea29]
- Updated dependencies [0253192]
- Updated dependencies [bfc15d2]
- Updated dependencies [7aa8d51]
- Updated dependencies [95a8435]
- Updated dependencies [60bcfe7]
- Updated dependencies [66949b7]
- Updated dependencies [d112087]
- Updated dependencies [4806b18]
- Updated dependencies [1802315]
- Updated dependencies [06cc45d]
- Updated dependencies [7de0265]
- Updated dependencies [7895671]
- Updated dependencies [b389e43]
- Updated dependencies [c8b062f]
- Updated dependencies [117d34d]
- Updated dependencies [6729e10]
- Updated dependencies [1920cf3]
- Updated dependencies [41d0d40]
- Updated dependencies [c52bfb4]
- Updated dependencies [f9b4217]
- Updated dependencies [eebaf3b]
- Updated dependencies [c7d6037]
- Updated dependencies [72b26ed]
- Updated dependencies [2d21b9c]
- Updated dependencies [f66fdc7]
- Updated dependencies [9fdb127]
- Updated dependencies [615c696]
- Updated dependencies [968acc8]
- Updated dependencies [111ffff]
- Updated dependencies [12b9daf]
- Updated dependencies [7958bdf]
- Updated dependencies [d85615d]
- Updated dependencies [6a06e3b]
- Updated dependencies [0e9e7b7]
- Updated dependencies [0af4f66]
- Updated dependencies [9a0401f]
- Updated dependencies [9c93ce6]
- Updated dependencies [ac9f8bd]
- Updated dependencies [04e776b]
- Updated dependencies [a7df552]
- Updated dependencies [2f70c22]
- Updated dependencies [78f841b]
- Updated dependencies [c565813]
- Updated dependencies [d5a14dd]
- Updated dependencies [93125ae]
- Updated dependencies [56c8844]
- Updated dependencies [d4680d2]
- Updated dependencies [cdeabec]
- Updated dependencies [d7c5c33]
- Updated dependencies [a87d8be]
- Updated dependencies [15ec50e]
- Updated dependencies [db4c45b]
- Updated dependencies [51290bc]
- Updated dependencies [ad381fd]
- Updated dependencies [2b61f2d]
- Updated dependencies [8f2e808]
- Updated dependencies [3b49318]
- Updated dependencies [4e9fe9f]
- Updated dependencies [9ad3d24]
- Updated dependencies [326a90a]
- Updated dependencies [9fe7448]
- Updated dependencies [2e11d90]
- Updated dependencies [4578c56]
- Updated dependencies [c512c25]
- Updated dependencies [215e662]
- Updated dependencies [3d886ee]
- Updated dependencies [d8d0711]
- Updated dependencies [b15f8a1]
- Updated dependencies [40a6ee5]
- Updated dependencies [5910b5e]
- Updated dependencies [081e6a0]
- Updated dependencies [1884948]
- Updated dependencies [e23eccb]
- Updated dependencies [ac8f2c5]
- Updated dependencies [db9cf80]
- Updated dependencies [e75dced]
- Updated dependencies [9af0005]
- Updated dependencies [440bed6]
- Updated dependencies [b2549a8]
- Updated dependencies [ee8751d]
- Updated dependencies [96e4be4]
- Updated dependencies [194a42d]
- Updated dependencies [35ef501]
- Updated dependencies [faf6348]
- Updated dependencies [557ae7c]
- Updated dependencies [6a3fe25]
- Updated dependencies [7731d70]
- Updated dependencies [3073b72]
- Updated dependencies [c76edeb]
- Updated dependencies [5b12503]
- Updated dependencies [514bf3c]
- Updated dependencies [20e7d52]
- Updated dependencies [b3a3634]
- Updated dependencies [3e72f93]
- Updated dependencies [f89b5f5]
- Updated dependencies [d25b187]
- Updated dependencies [0e00d36]
- Updated dependencies [d748ae8]
- Updated dependencies [dab6bf4]
- Updated dependencies [ed1de8c]
- Updated dependencies [a00cf99]
- Updated dependencies [5fb1746]
- Updated dependencies [29a163f]
- Updated dependencies [e223152]
- Updated dependencies [9f5eca5]
- Updated dependencies [9963322]
- Updated dependencies [b27b894]
- Updated dependencies [02d9f69]
- Updated dependencies [f53f14b]
- Updated dependencies [a800912]
- Updated dependencies [d973c34]
- Updated dependencies [156ddfa]
- Updated dependencies [5081090]
- Updated dependencies [b6eb25f]
- Updated dependencies [165587e]
- Updated dependencies [e04759d]
- Updated dependencies [ea9fd99]
- Updated dependencies [b32ee3e]
- Updated dependencies [e5899a6]
- Updated dependencies [490cb6d]
- Updated dependencies [e865300]
- Updated dependencies [ec7c7e0]
- Updated dependencies [85edd61]
- Updated dependencies [e84aeb3]
- Updated dependencies [322ff1e]
- Updated dependencies [5fc57b3]
- Updated dependencies [581ca7d]
- Updated dependencies [3f0b6f2]
- Updated dependencies [9814035]
- Updated dependencies [55382dc]
- Updated dependencies [b1d701b]
- Updated dependencies [efcbac7]
- Updated dependencies [20028df]
- Updated dependencies [69d4218]
- Updated dependencies [5ce6773]
- Updated dependencies [9432bac]
- Updated dependencies [3f69471]
- Updated dependencies [e5687cb]
- Updated dependencies [1e62f71]
- Updated dependencies [777eed2]
- Updated dependencies [ec7f7f8]
- Updated dependencies [038d4c9]
- Updated dependencies [147a0d1]
- Updated dependencies [1959aac]
- Updated dependencies [1badd31]
- Updated dependencies [55828c5]
- Updated dependencies [7856110]
- Updated dependencies [9b37edb]
- Updated dependencies [4216796]
- Updated dependencies [a22e67b]
- Updated dependencies [5f37d36]
- Updated dependencies [62ce45d]
- Updated dependencies [39e93ef]
- Updated dependencies [02bec6c]
- Updated dependencies [719183f]
- Updated dependencies [c40a0dd]
- Updated dependencies [bb7ccde]
- Updated dependencies [df000d4]
- Updated dependencies [646303e]
- Updated dependencies [8464380]
- Updated dependencies [252a582]
- Updated dependencies [f931e76]
- Updated dependencies [1912af4]
- Updated dependencies [e5f9f01]
- Updated dependencies [76815b9]
- Updated dependencies [4d1e4a8]
- Updated dependencies [4cc3ff9]
- Updated dependencies [c056979]
- Updated dependencies [4f68ba1]
- Updated dependencies [107853c]
- Updated dependencies [543b33d]
- Updated dependencies [b529a5c]
- Updated dependencies [1623faf]
- Updated dependencies [b4d573a]
- Updated dependencies [87d0619]
- Updated dependencies [4e0838d]
- Updated dependencies [60f9baf]
- Updated dependencies [584e737]
- Updated dependencies [c857a93]
- Updated dependencies [345d1be]
- Updated dependencies [430e5f5]
- Updated dependencies [14a13bc]
- Updated dependencies [ca0bdbc]
- Updated dependencies [301eec6]
- Updated dependencies [572ecfb]
- Updated dependencies [5547ad4]
- Updated dependencies [707b3cd]
- Updated dependencies [6673c80]
- Updated dependencies [0f05907]
- Updated dependencies [5e725b8]
- Updated dependencies [eeb95f7]
- Updated dependencies [d89f491]
- Updated dependencies [dc39326]
- Updated dependencies [775ed65]
- Updated dependencies [e4ec6ec]
- Updated dependencies [b1e9280]
- Updated dependencies [05ab9ef]
- Updated dependencies [1d79556]
- Updated dependencies [07b27b3]
- Updated dependencies [d0c09e4]
- Updated dependencies [3fed1eb]
- Updated dependencies [1692cd1]
- Updated dependencies [73c7dc4]
- Updated dependencies [8693110]
- Updated dependencies [ad5a7d7]
- Updated dependencies [dd29bbe]
- Updated dependencies [dd29bbe]
- Updated dependencies [6f21216]
- Updated dependencies [2372e0a]
- Updated dependencies [5afa1e0]
- Updated dependencies [56b2612]
- Updated dependencies [1418de4]
- Updated dependencies [7a96bf8]
- Updated dependencies [a35f7a6]
- Updated dependencies [5fd2c76]
- Updated dependencies [be48c5e]
- Updated dependencies [57994c3]
- Updated dependencies [23e689d]
- Updated dependencies [bc0538a]
- Updated dependencies [f606ba2]
- Updated dependencies [d176b0a]
- Updated dependencies [105902f]
- Updated dependencies [f901746]
- Updated dependencies [c5dd7fc]
- Updated dependencies [ee0e115]
- Updated dependencies [4feb2d0]
- Updated dependencies [8684079]
- Updated dependencies [a69a40a]
- Updated dependencies [1ac24f2]
- Updated dependencies [0a052e6]
- Updated dependencies [462dff3]
- Updated dependencies [ae0ca66]
- Updated dependencies [c03077e]
- Updated dependencies [23d0bc7]
- Updated dependencies [069fd40]
- Updated dependencies [941c78a]
- Updated dependencies [8776119]
- Updated dependencies [0a168a3]
- Updated dependencies [97b8e7a]
- Updated dependencies [af3873b]
- Updated dependencies [9cb9d95]
- Updated dependencies [f846cc2]
- Updated dependencies [1ecb08a]
- Updated dependencies [adad73f]
- Updated dependencies [6422da5]
- Updated dependencies [d0fe050]
- Updated dependencies [dd11563]
- Updated dependencies [2c702fd]
- Updated dependencies [92fd343]
- Updated dependencies [bbdfc05]
- Updated dependencies [d050a8f]
- Updated dependencies [d731b89]
- Updated dependencies [905f57b]
- Updated dependencies [66d2757]
- Updated dependencies [a65a59b]
- Updated dependencies [b0a1df0]
- Updated dependencies [8a83ceb]
- Updated dependencies [462d02f]
- Updated dependencies [eda6f14]
- Updated dependencies [2ee5861]
- Updated dependencies [45e6001]
- Updated dependencies [e46ce7b]
- Updated dependencies [9f024d8]
- Updated dependencies [1489952]
- Updated dependencies [030a7b8]
- Updated dependencies [b1845ed]
- Updated dependencies [70cfb12]
- Updated dependencies [8bfb17d]
- Updated dependencies [8215ff7]
- Updated dependencies [4f11af5]
- Updated dependencies [b036ac5]
- Updated dependencies [d537a31]
- Updated dependencies [6ec0e12]
- Updated dependencies [af284b0]
- Updated dependencies [14a8bd2]
- Updated dependencies [1e001c7]
- Updated dependencies [0b44840]
- Updated dependencies [ef65646]
- Updated dependencies [586705d]
- Updated dependencies [1173017]
- Updated dependencies [fa26308]
- Updated dependencies [2ce2e36]
- Updated dependencies [584b422]
- Updated dependencies [01fafde]
- Updated dependencies [370833a]
- Updated dependencies [3a734e0]
- Updated dependencies [ba5bfe9]
- Updated dependencies [26501ae]
- Updated dependencies [31e7d0b]
- Updated dependencies [94e60c0]
- Updated dependencies [741aa85]
- Updated dependencies [db1f1fd]
- Updated dependencies [adb7910]
- Updated dependencies [f573976]
- Updated dependencies [69f342b]
- Updated dependencies [2ec6827]
- Updated dependencies [fb0d85b]
- Updated dependencies [ff48407]
- Updated dependencies [ef1fcb2]
- Updated dependencies [ace0a53]
- Updated dependencies [de70e97]
- Updated dependencies [74c4b34]
- Updated dependencies [e040b8c]
- Updated dependencies [f451a59]
- Updated dependencies [ba95607]
- Updated dependencies [b53b949]
- Updated dependencies [ea9fd99]
- Updated dependencies [1e44436]
- Updated dependencies [2acff87]
- Updated dependencies [299a2c6]
- Updated dependencies [325a92e]
- Updated dependencies [e23eccb]
- Updated dependencies [bf492c8]
  - @objectstack/spec@18.0.0

## 18.0.0-next.5

### Patch Changes

- Updated dependencies [fa26308]
- Updated dependencies [01fafde]
- Updated dependencies [26501ae]
- Updated dependencies [94e60c0]
- Updated dependencies [adb7910]
- Updated dependencies [69f342b]
- Updated dependencies [2ec6827]
- Updated dependencies [fb0d85b]
- Updated dependencies [ff48407]
  - @objectstack/spec@18.0.0-next.5

## 18.0.0-next.4

### Minor Changes

- d537a31: feat(formula)!: `validateExpression` judges relationship traversal in the `value` role when the caller opts in, with formula wording
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No spec key, stored shape or authorable spelling is added, removed or renamed. `validateExpression('value', …)` with `traversalHydration: true` now reports the two traversal conflicts it already reported for `predicate`; a caller that does not pass the flag sees no change. Nothing stored changes, so there is nothing for `objectstack migrate meta` to rewrite. -->
  
  - `validateExpression('value', source, { fieldTypes, traversalHydration: true, … })` now refuses a second hop through a reference (`traversal-multi-hop`) and a reference read both through and as a plain value (`traversal-bare-and-traversed`). The messages say the formula reads null, and the repair for an empty reference is the optional read `record.LOOKUP.?FIELD.orValue('…')`. Before, the `value` role ignored the flag.
  - `findTraversalConflicts` takes an optional fourth argument, `subject` (`'predicate'`, the default, or `'formula'`), which selects that wording. The `TraversalSubject` type is exported.
  
  Without the flag, every role behaves as before.

### Patch Changes

- Updated dependencies [eebaf3b]
- Updated dependencies [194a42d]
- Updated dependencies [bb7ccde]
- Updated dependencies [df000d4]
- Updated dependencies [646303e]
- Updated dependencies [b0a1df0]
- Updated dependencies [eda6f14]
- Updated dependencies [2ee5861]
- Updated dependencies [e46ce7b]
- Updated dependencies [1489952]
- Updated dependencies [030a7b8]
- Updated dependencies [b1845ed]
- Updated dependencies [70cfb12]
- Updated dependencies [8bfb17d]
- Updated dependencies [8215ff7]
- Updated dependencies [4f11af5]
- Updated dependencies [b036ac5]
- Updated dependencies [d537a31]
- Updated dependencies [6ec0e12]
- Updated dependencies [af284b0]
- Updated dependencies [14a8bd2]
- Updated dependencies [1e001c7]
- Updated dependencies [0b44840]
- Updated dependencies [ef65646]
- Updated dependencies [586705d]
- Updated dependencies [1173017]
- Updated dependencies [2ce2e36]
- Updated dependencies [584b422]
- Updated dependencies [370833a]
- Updated dependencies [3a734e0]
- Updated dependencies [ba5bfe9]
- Updated dependencies [31e7d0b]
- Updated dependencies [741aa85]
- Updated dependencies [db1f1fd]
- Updated dependencies [f573976]
  - @objectstack/spec@18.0.0-next.4

## 18.0.0-next.3

### Patch Changes

- Updated dependencies [b15f8a1]
- Updated dependencies [4216796]
- Updated dependencies [c40a0dd]
- Updated dependencies [60f9baf]
- Updated dependencies [3fed1eb]
- Updated dependencies [a35f7a6]
- Updated dependencies [f606ba2]
- Updated dependencies [105902f]
- Updated dependencies [f901746]
- Updated dependencies [ee0e115]
- Updated dependencies [8684079]
- Updated dependencies [a69a40a]
- Updated dependencies [0a052e6]
- Updated dependencies [ae0ca66]
- Updated dependencies [23d0bc7]
- Updated dependencies [8776119]
- Updated dependencies [0a168a3]
- Updated dependencies [97b8e7a]
- Updated dependencies [af3873b]
- Updated dependencies [9cb9d95]
- Updated dependencies [f846cc2]
- Updated dependencies [1ecb08a]
- Updated dependencies [adad73f]
- Updated dependencies [6422da5]
- Updated dependencies [d0fe050]
- Updated dependencies [dd11563]
- Updated dependencies [2c702fd]
- Updated dependencies [92fd343]
- Updated dependencies [bbdfc05]
- Updated dependencies [d050a8f]
- Updated dependencies [d731b89]
- Updated dependencies [905f57b]
- Updated dependencies [66d2757]
- Updated dependencies [a65a59b]
- Updated dependencies [8a83ceb]
- Updated dependencies [462d02f]
- Updated dependencies [45e6001]
- Updated dependencies [9f024d8]
  - @objectstack/spec@18.0.0-next.3

## 18.0.0-next.2

### Patch Changes

- Updated dependencies [0d3ea29]
- Updated dependencies [f9b4217]
- Updated dependencies [87d0619]
- Updated dependencies [4e0838d]
- Updated dependencies [584e737]
- Updated dependencies [301eec6]
- Updated dependencies [5547ad4]
- Updated dependencies [0f05907]
- Updated dependencies [b1e9280]
- Updated dependencies [05ab9ef]
- Updated dependencies [1d79556]
- Updated dependencies [07b27b3]
- Updated dependencies [d0c09e4]
- Updated dependencies [1692cd1]
- Updated dependencies [73c7dc4]
- Updated dependencies [8693110]
- Updated dependencies [ad5a7d7]
- Updated dependencies [dd29bbe]
- Updated dependencies [dd29bbe]
- Updated dependencies [6f21216]
- Updated dependencies [2372e0a]
- Updated dependencies [5afa1e0]
- Updated dependencies [56b2612]
- Updated dependencies [1418de4]
- Updated dependencies [7a96bf8]
- Updated dependencies [5fd2c76]
- Updated dependencies [be48c5e]
- Updated dependencies [57994c3]
- Updated dependencies [23e689d]
- Updated dependencies [bc0538a]
- Updated dependencies [d176b0a]
- Updated dependencies [c5dd7fc]
- Updated dependencies [4feb2d0]
- Updated dependencies [1ac24f2]
- Updated dependencies [462dff3]
- Updated dependencies [c03077e]
- Updated dependencies [069fd40]
- Updated dependencies [941c78a]
  - @objectstack/spec@18.0.0-next.2

## 18.0.0-next.1

### Patch Changes

- Updated dependencies [dac99c2]
- Updated dependencies [66949b7]
- Updated dependencies [7958bdf]
- Updated dependencies [777eed2]
- Updated dependencies [5f37d36]
- Updated dependencies [1912af4]
- Updated dependencies [76815b9]
- Updated dependencies [4d1e4a8]
- Updated dependencies [4cc3ff9]
- Updated dependencies [c056979]
- Updated dependencies [4f68ba1]
- Updated dependencies [107853c]
- Updated dependencies [543b33d]
- Updated dependencies [b529a5c]
- Updated dependencies [1623faf]
- Updated dependencies [b4d573a]
- Updated dependencies [c857a93]
- Updated dependencies [345d1be]
- Updated dependencies [430e5f5]
- Updated dependencies [14a13bc]
- Updated dependencies [ca0bdbc]
- Updated dependencies [572ecfb]
- Updated dependencies [707b3cd]
- Updated dependencies [6673c80]
- Updated dependencies [5e725b8]
- Updated dependencies [eeb95f7]
- Updated dependencies [d89f491]
- Updated dependencies [dc39326]
- Updated dependencies [775ed65]
- Updated dependencies [e4ec6ec]
- Updated dependencies [325a92e]
  - @objectstack/spec@18.0.0-next.1

## 18.0.0-next.0

### Minor Changes

- 2b61f2d: A flow TEXT slot — a `notify` node's `title` and `message`, a `screen` node's `title` and `description`, a refusing `end` node's `message` — reads ADR-0032 §3's `{{ }}` template holes, rendered by the formula template engine over the flow's variables. A single-brace `{…}` token in one is refused at `objectstack validate`, at `registerFlow` and by the node's contract, with the `{{ }}` spelling of each token.
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: registered flow-text-slot-single-brace-refused -->
  
  **BREAKING**: an accept-set narrowing on a published authoring surface, shipped as `major` on the v18 line (`.changeset/pre.json` is open on `main` in `next` pre mode, so the release is `18.0.0-next.*`).
  
  **Why.** ADR-0032 Decision 3 fixes one template delimiter: "One delimiter, `{{ }}`; single `{ }` deleted." The notify pair was already typed as `template` slots, while the executor read the single brace, so a flow carried two template dialects and an author who met both mixed them.
  
  **What changes.**
  
  - **The renderer.** The text slots render through one renderer inside `@objectstack/service-automation` (package-internal; the package's public exports do not change): `{{ path }}` and `{{ path | formatter[:arg] }}` holes, every other character literal. A hole reads a flow variable by name (`{{ record.name }}`, a node output `{{ lookup.result }}`, an index `{{ rows.0.subject }}` or `{{ rows[0].subject }}`, and a `$`-named one: `{{ $error.message }}`). `null` and an absent path render nothing, an object or array renders as JSON, a `Date` as its ISO text; the ADR-0032 formatters make the rest explicit (`{{ amount | currency }}`, `{{ due | date:long }}`). A hole holds no logic.
  - **The refusal.** One judge in `@objectstack/spec/automation` (`textSlotTemplateRefusal`, `flowNodeTextSlotSources`, `FLOW_NODE_TEXT_SLOTS`, `TEXT_SLOT_TEMPLATE_REFUSAL`): `NotifyConfigSchema`, `ScreenConfigSchema` and `EndConfigSchema` refuse a single-brace token at the slot's key; `registerFlow` and `objectstack validate` (`expression-invalid`, `error`) refuse it with the same words and also compile every slot's holes, so `{{ a + b }}` or an unknown formatter is refused before a run. A stored flow carrying one is skipped at boot with a warn naming it. Past the doors, a hole that does not compile fails the node with a guard refusal, which a `fault` edge does not route.
  - **`@objectstack/formula`.** A template hole's path may contain `$` (`{{ $error.message }}`): a widening of the hole grammar, so a host scope's `$`-named variable has a template spelling. An unbound one renders nothing, like any unknown path.
  - **`flow-double-brace-interpolation`** no longer flags `{{ }}` on the text slots, and its hint names them as the only `{{ }}` positions; a bare `$ref.x` outside the holes of a text slot is flagged with the hole spelling.
  - **Unchanged:** the value slots are CEL's.
  
  **Not converted.** No ADR-0087 D2 conversion rewrites `{x}` to `{{ x }}`. The two renderers were run over the same variables: a path renders the same text for a string, a number, a boolean, `null`, an absent key or variable, an ISO date string, an object or an array, but a `Date` value rendered JSON-quoted under the 17.x interpolator (`"2026-10-08T09:30:00.000Z"`, quotes included) and as its ISO text now, and a screen or `end` text that was one token holding an object, an array or a `Date` rendered `String(value)` (`[object Object]`). So the rewrite is the author's to check; the D3 record is the semantic entry `flow-text-slot-single-brace-refused`.
  
  ## FROM → TO
  
  | you wrote | write instead |
  |:--|:--|
  | `title: 'Deal won: {record.name}'` | `title: 'Deal won: {{ record.name }}'` |
  | `message: 'Failed: {$error.message}'` | `message: 'Failed: {{ $error.message }}'` |
  | `message: 'Total {amount * 2}'`, `'{round(x)}'` | compute it first — `assignments: { v: { dialect: 'cel', source: 'amount * 2' } }` — then `'Total {{ v }}'` (a number format is a formatter: `{{ v \| number:2 }}`) |
  | `message: 'Due {TODAY() + 7}'`, `'By {$User.Id}'` | compute it first with an `assignment` node's CEL value envelope — `assignments: { due: { dialect: 'cel', source: 'isoDate(daysFromNow(7))' }, by: { dialect: 'cel', source: 'current_user.id' } }` — then `'Due {{ due }}'`, `'By {{ by }}'` |
  
  **The one-line fix: double the braces of every path token in a text slot (`{x}` → `{{ x }}`), and compute anything else into a variable first.**
  
  **Who is affected, measured.** This repository's in-tree text-slot sites — `examples/app-showcase` (24 strings, 30 tokens) and `examples/app-todo` (5 strings, 7 tokens), all of them paths — are rewritten in this change, with the docs pages that taught the single brace (`content/docs/automation/flows.mdx`, `content/docs/getting-started/common-patterns.mdx`). Other repositories and deployed metadata were not measured here.
- 345d3f3: feat(formula): `isoDate(t)` and `isoDatetime(t)`, the string form of a CEL timestamp
  
  Clause-②: yes (widening)
  
  - **What is new.** Two CEL stdlib functions that turn a timestamp into ISO text on the UTC calendar. `isoDate(t)` returns `YYYY-MM-DD` and `isoDatetime(t)` returns `YYYY-MM-DDTHH:mm:ss.sssZ`, always with three-digit milliseconds and a `Z`. Both are in `CEL_STDLIB_FUNCTIONS`, so `introspectScope` advertises them and the build check accepts them.
  - **The bytes the flow template dialect wrote.** `isoDate(today())` is the text `{TODAY()}` wrote, `isoDatetime(now())` is the text `{NOW()}` wrote, and `isoDate(daysFromNow(n))` / `isoDate(daysAgo(n))` are the text `{TODAY() + n}` / `{TODAY() - n}` wrote, in a flow value envelope. This holds at month, year, leap-day and DST-transition instants, whatever the host's zone.
  - **`isoDate(today())` is the reference-timezone day.** `today()` is that day at UTC midnight, and `isoDate` reads the UTC calendar. Under a non-UTC reference zone, `isoDate(now())` can be a different day: it is the UTC day of the instant.
  - **Only a timestamp is accepted.** Text, a number or `null` is refused, at build when the argument's type is known and at run otherwise. It is never coerced or rendered. For ISO text, parse it first: `isoDate(date(s))`. An invalid timestamp, or one outside 0001-01-01 to 9999-12-31, is refused at run.
  - **`string(timestamp)` is still refused.** CEL defines that conversion as RFC 3339 text that drops a zero fraction, which is not the template's `.000Z`, so each shape has one spelling.
  - **No write path changes.** An envelope that returns a timestamp (`today()`, `now()`, `daysFromNow(n)`, `addDays(…)`) still evaluates to a `Date` and writes what it wrote before.
- 9af0005: The shared build validator (`@objectstack/lint`'s expression rule over `@objectstack/formula`) judges `record.<block>.<leaf>` against an object's declared read attachments (`ObjectSchema.attachedOnRead`)
  
  - **`@objectstack/lint`.** The field index the expression rule builds now adds each block an object declares under `attachedOnRead` to the names `record.<x>` resolves to, and hands the shared validator the block's declared leaves. A predicate such as `record.viewer.can_act` on an object that declares the `viewer` block is accepted where it was refused as an unknown field.
  - **`@objectstack/formula`.** `ExprSchemaHint` gains an optional `attachedOnRead` (block name → declared leaf keys). When a `record.` or `previous.` reference names a declared block, its next segment must be a leaf the block declares. Anything else is refused with the existing `unknown-field` code: `field` is the dotted path as written (`viewer.can_actt`), `suggestion` the nearest declared leaf (`viewer.can_act`), and the new optional `block` and `leaves` params carry the leaves the block declares, which the message names. No new refusal code.
  - **`@objectstack/metadata-core`.** The ADR-0106 field-level-security masker classifies the new top-level key as passed through unchanged (`OBJECT_REFERENCE_POSITIONS.attachedOnRead`): a block name and its leaf keys never name a field, so no caller's served object definition loses or gains anything.
  - **Unchanged.** An object that declares no block keeps every verdict it had, and a second segment off any other field is not judged. Index access, a method call on a block and a third segment stay unjudged.
- 94379f4: fix(formula)!: the unknown-field check judges every spelling of a `record` / `previous` member, not only the dot, so `os build` and the object save door refuse `record['typo']`, `previous['typo']`, `record.?typo` and `record[?'typo']` (#22428)
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) A refusal at `os build` and at the object save door of an expression that names an undeclared field in a non-dot member spelling: no authorable key, spelling, export or stored shape moves, and no stored row is read, rewritten or converted. A stored object whose expression is refused keeps loading until it is next saved, and the repair is the author's own (declare the field or fix the typo), which no ledger entry can derive. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id covers this verdict and this diff adds none (not registered / already-registered); and no exported TypeScript declaration changes (not runtime-interface-only / type-surface-only). -->
  
  **BREAKING**: an accept-set change, in both directions, of the `os build`, `os validate` and `os lint` verdicts and of the object save door, shipped as `minor` under the launch-window convention for accept-set narrowings. It narrows: an expression that names an undeclared field of its object in a non-dot member spelling (`record['FIELD']`, `record["FIELD"]`, `record.?FIELD`, `record[?'FIELD']`, or any of those on `previous`), or an undeclared leaf of a declared read attachment in such a spelling, is now refused where it was accepted. It widens: three shapes the dot-only regex misread as a member of the root, and refused as unknown fields, are now accepted, because none of them names a member. They are text inside a string literal (`record.name == 'record.typo'`), a root name after another root (`vars.record.x`), and a method call on the root itself (`record.size()`). No refusal code is added.
  
  `validateExpression`'s field-existence pass judges each member an expression reads on `record` or `previous` against the object's fields, and refuses an undeclared one with the `unknown-field` code. It found those members with a regex over the dot spelling, so it judged `record.typo` and `has(record.typo)` and nothing else. `record['typo']`, `record["typo"]`, `previous['typo']`, `record.?typo` and `record[?'typo']` name the same column, and they reached the evaluator with no verdict at every slot the pass judges, among them a select option's `visibleWhen`, a field's `requiredWhen` and a validation rule's condition. There the expression faults on a key the record never carries, or reads a value that never exists.
  
  The pass now reads members through the same AST member reader the relationship-traversal analysis is built on, so every spelling gets the dot spelling's verdict, did-you-mean included:
  
  - `os build`, `os validate` and `os lint` refuse an expression that names an undeclared field of its object as `record['FIELD']`, `record["FIELD"]`, `record.?FIELD`, `record[?'FIELD']` or any of those on `previous`, at `error`, with the message they already give for `record.FIELD`.
  - The object save door runs the same pass, so an object write in publish mode that carries such an expression is now refused with an `expression-invalid` issue located at the slot, the build's own finding.
  - A declared read attachment's leaf (`ObjectSchema.attachedOnRead`) is judged in the same spellings: `record.viewer['can_actt']` and `record.viewer.?can_actt` are refused like `record.viewer.can_actt`. An earlier entry in this release says index access on a read attachment stays unjudged; that describes the check before this change.
  
  **Remedy.** Declare the field on the object, or fix the typo to the field the message suggests. The spelling itself is not the defect: `record['status']`, `record.?status` and `record[?'status']` on a declared `status` are accepted, as before.
  
  **Unchanged.**
  
  - A computed key (`record[record.kind]`, `record[someVar]`) names no member before evaluation, so it is not judged.
  - A method call on a member (`record.name.startsWith('A')`) still judges the member (`name`).
  - Stored rows are not migrated or refused on read; an object stored before this change keeps loading until it is next saved, and that save is judged. Drafts are not gated.
  - Measured before crossing: the stacks this repository ships give the same expression findings before and after the change. That covers `examples/app-todo`, `examples/app-crm`, both `examples/app-multi-package` sub-stacks, the objects, actions, flows, views and pages of `examples/app-showcase`, the 51 objects `@objectstack/platform-objects` exports, and `plugin-approvals`' `sys_approval_request`, whose eight action predicates read the leaves of its declared `viewer` read attachment and pass. No in-repo producer writes a non-dot spelling of an undeclared field.
  - No public export or signature moves; only the doc comments of `ExprSchemaHint.fields` and `ExprSchemaHint.attachedOnRead` change. `analyzeRelationshipTraversals` answers exactly what it answered before: measured identical, set order included, on 4,528 analyses of the 2,264 `record` / `previous` expressions in this repository's TypeScript sources.
- e865300: A formula field can declare a currency result: `returnType: 'currency'`, with its currency in its own `currencyConfig`
  
  Clause-②: yes (widening)
  
  - **What is new in `@objectstack/spec`.** `FieldSchema.returnType` accepts `'currency'` beside `'number'`, `'text'`, `'boolean'` and `'date'`. A `currency` result is an amount of money. Its value is a bare number, as a currency field's is. Its currency is the formula field's own `currencyConfig`, the same `CurrencyConfigSchema` a currency field carries, with the same defaults and the same refusals: no `currencyConfig` means dynamic mode (the tenant default currency), and `{ currencyMode: 'fixed', defaultCurrency: 'USD' }` fixes it. Nothing is read at display time from the fields the expression references: the currency is a declaration on the formula.
  - **Readers.** The filter doors judge a formula returning `currency` as the currency field it reads like: a text operator on it is refused (`INVALID_FILTER`), and the number door judges its comparands. A formula is still not title-eligible unless it returns `text`, and is still refused for `sum` / `avg` / `min` / `max` (it has no stored column).
  - **Designer forms.** The field designer and the object designer's field grid both offer Currency as a return type. The field designer shows its Currency Config row for a formula whose return type is Currency, as it does for a currency field.
  - **What is new in `@objectstack/formula`.** `inferFormulaReturn(expression, fields)` returns the declaration authoring stamps onto a formula field, judged over the host object's declared field map: `{ returnType: 'currency' }` when the expression is provably an amount of money, plus `currencyConfig: { currencyMode: 'fixed', defaultCurrency }` when its source amounts are in one fixed currency. "Provably money" is unit checking over the expression: amounts in one currency added, subtracted, scaled by a number or a percent, divided by a number, rounded, or picked by `min` / `max` / `coalesce` / a ternary. Two different currencies, an amount multiplied by an amount, or an amount plus a plain quantity are not money. For everything it cannot prove to be money it answers exactly what `inferExpressionType` answers, so a numeric formula stays `number`. Its types `FormulaReturnDeclaration` and `FormulaSourceField` are exported with it. `inferExpressionType` is unchanged.
  - **`@objectstack/platform-objects`.** The designer help text for the return type and the currency config rows names the currency result, in all four locales.
  - **Nothing to migrate.** Every value accepted before is accepted now. To declare a formula over money as money, declare `returnType: 'currency'` and copy the source currency field's `currencyConfig` onto the formula, or run `inferFormulaReturn` and write what it returns.

### Patch Changes

- Updated dependencies [317cddd]
- Updated dependencies [fec87e7]
- Updated dependencies [0253192]
- Updated dependencies [bfc15d2]
- Updated dependencies [7aa8d51]
- Updated dependencies [95a8435]
- Updated dependencies [60bcfe7]
- Updated dependencies [d112087]
- Updated dependencies [4806b18]
- Updated dependencies [1802315]
- Updated dependencies [06cc45d]
- Updated dependencies [7de0265]
- Updated dependencies [7895671]
- Updated dependencies [b389e43]
- Updated dependencies [c8b062f]
- Updated dependencies [117d34d]
- Updated dependencies [6729e10]
- Updated dependencies [1920cf3]
- Updated dependencies [41d0d40]
- Updated dependencies [c52bfb4]
- Updated dependencies [c7d6037]
- Updated dependencies [72b26ed]
- Updated dependencies [2d21b9c]
- Updated dependencies [f66fdc7]
- Updated dependencies [9fdb127]
- Updated dependencies [615c696]
- Updated dependencies [968acc8]
- Updated dependencies [111ffff]
- Updated dependencies [12b9daf]
- Updated dependencies [d85615d]
- Updated dependencies [6a06e3b]
- Updated dependencies [0e9e7b7]
- Updated dependencies [0af4f66]
- Updated dependencies [9a0401f]
- Updated dependencies [9c93ce6]
- Updated dependencies [ac9f8bd]
- Updated dependencies [04e776b]
- Updated dependencies [a7df552]
- Updated dependencies [2f70c22]
- Updated dependencies [78f841b]
- Updated dependencies [c565813]
- Updated dependencies [d5a14dd]
- Updated dependencies [93125ae]
- Updated dependencies [56c8844]
- Updated dependencies [d4680d2]
- Updated dependencies [cdeabec]
- Updated dependencies [d7c5c33]
- Updated dependencies [a87d8be]
- Updated dependencies [15ec50e]
- Updated dependencies [db4c45b]
- Updated dependencies [51290bc]
- Updated dependencies [ad381fd]
- Updated dependencies [2b61f2d]
- Updated dependencies [8f2e808]
- Updated dependencies [3b49318]
- Updated dependencies [4e9fe9f]
- Updated dependencies [9ad3d24]
- Updated dependencies [326a90a]
- Updated dependencies [9fe7448]
- Updated dependencies [2e11d90]
- Updated dependencies [4578c56]
- Updated dependencies [c512c25]
- Updated dependencies [215e662]
- Updated dependencies [3d886ee]
- Updated dependencies [d8d0711]
- Updated dependencies [40a6ee5]
- Updated dependencies [5910b5e]
- Updated dependencies [081e6a0]
- Updated dependencies [1884948]
- Updated dependencies [e23eccb]
- Updated dependencies [ac8f2c5]
- Updated dependencies [db9cf80]
- Updated dependencies [e75dced]
- Updated dependencies [9af0005]
- Updated dependencies [440bed6]
- Updated dependencies [b2549a8]
- Updated dependencies [ee8751d]
- Updated dependencies [96e4be4]
- Updated dependencies [35ef501]
- Updated dependencies [faf6348]
- Updated dependencies [557ae7c]
- Updated dependencies [6a3fe25]
- Updated dependencies [7731d70]
- Updated dependencies [3073b72]
- Updated dependencies [c76edeb]
- Updated dependencies [5b12503]
- Updated dependencies [514bf3c]
- Updated dependencies [20e7d52]
- Updated dependencies [b3a3634]
- Updated dependencies [3e72f93]
- Updated dependencies [f89b5f5]
- Updated dependencies [d25b187]
- Updated dependencies [0e00d36]
- Updated dependencies [d748ae8]
- Updated dependencies [dab6bf4]
- Updated dependencies [ed1de8c]
- Updated dependencies [a00cf99]
- Updated dependencies [5fb1746]
- Updated dependencies [29a163f]
- Updated dependencies [e223152]
- Updated dependencies [9f5eca5]
- Updated dependencies [9963322]
- Updated dependencies [b27b894]
- Updated dependencies [02d9f69]
- Updated dependencies [f53f14b]
- Updated dependencies [a800912]
- Updated dependencies [d973c34]
- Updated dependencies [156ddfa]
- Updated dependencies [5081090]
- Updated dependencies [b6eb25f]
- Updated dependencies [165587e]
- Updated dependencies [e04759d]
- Updated dependencies [ea9fd99]
- Updated dependencies [b32ee3e]
- Updated dependencies [e5899a6]
- Updated dependencies [490cb6d]
- Updated dependencies [e865300]
- Updated dependencies [ec7c7e0]
- Updated dependencies [85edd61]
- Updated dependencies [e84aeb3]
- Updated dependencies [322ff1e]
- Updated dependencies [5fc57b3]
- Updated dependencies [581ca7d]
- Updated dependencies [3f0b6f2]
- Updated dependencies [9814035]
- Updated dependencies [55382dc]
- Updated dependencies [b1d701b]
- Updated dependencies [efcbac7]
- Updated dependencies [20028df]
- Updated dependencies [69d4218]
- Updated dependencies [5ce6773]
- Updated dependencies [9432bac]
- Updated dependencies [3f69471]
- Updated dependencies [e5687cb]
- Updated dependencies [1e62f71]
- Updated dependencies [ec7f7f8]
- Updated dependencies [038d4c9]
- Updated dependencies [147a0d1]
- Updated dependencies [1959aac]
- Updated dependencies [1badd31]
- Updated dependencies [55828c5]
- Updated dependencies [7856110]
- Updated dependencies [9b37edb]
- Updated dependencies [a22e67b]
- Updated dependencies [62ce45d]
- Updated dependencies [39e93ef]
- Updated dependencies [02bec6c]
- Updated dependencies [719183f]
- Updated dependencies [8464380]
- Updated dependencies [252a582]
- Updated dependencies [f931e76]
- Updated dependencies [e5f9f01]
- Updated dependencies [ef1fcb2]
- Updated dependencies [ace0a53]
- Updated dependencies [de70e97]
- Updated dependencies [74c4b34]
- Updated dependencies [e040b8c]
- Updated dependencies [f451a59]
- Updated dependencies [ba95607]
- Updated dependencies [b53b949]
- Updated dependencies [ea9fd99]
- Updated dependencies [1e44436]
- Updated dependencies [2acff87]
- Updated dependencies [299a2c6]
- Updated dependencies [e23eccb]
- Updated dependencies [bf492c8]
  - @objectstack/spec@18.0.0-next.0

## 17.7.0

### Minor Changes

- 7aab759: fix(formula)!: `matchesFilterCondition` compares a bare-day upper bound as written; its own whole-day copy is deleted (ADR-0053 D-D1 items 5 and 9)
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) a change of how one runtime evaluator answers an ordering comparison, not of anything an author writes: no spec key, spelling, export or stored shape moves. FilterConditionSchema, every RLS policy, object and query definition parse and save as before, @objectstack/formula exports the same names with the same types, and no stored row is read or rewritten. What moves is the answer for a bare-day upper bound that reaches the evaluator without the shared lowering, which the seams already apply, so there is nothing for objectstack migrate meta to rewrite. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id covers a filter's bound semantics and this diff adds none (not registered / already-registered); and the change is runtime behaviour, not a declaration (not runtime-interface-only / type-surface-only). -->
  
  **BREAKING**: this narrows what the RLS write check admits on columns that are not `datetime`, and moves a few `engine.aggregate` answers that no seam lowers. It ships as `minor` under the launch-window convention for accept-set narrowings. No export or published type changes.
  
  **What is deleted.** `matchesFilterCondition` no longer reads a bare `YYYY-MM-DD` `$lte`, or a `$between` maximum, as "through that whole day", and no longer drops the bound on `9999-12-31`. It compares the value as written, as every other ordering operator here does, and as `driver-sql` compares it on the read. The whole day is applied once, at the seams that feed this evaluator, by the shared `lowerFilterCondition` (`@objectstack/spec/data`): the RLS compile seam lowers every policy filter on the object's declared `datetime` columns, the engine lowers `having` and `aggregations[i].filter` the same way, and the RLS write check judges a declared `date`, `datetime` or `time` column in its stored form. So a `check` on a `date` or `datetime` column answers exactly as before.
  
  **The RLS write check now agrees with the read on other columns.** Measured through `ObjectQL.insert` and `SecurityPlugin` on `SqlDriver` (better-sqlite3), as a member whose policy has the same `using` and `check`:
  
  - a `text` column under `record.title <= '2026-01-05'`, written as `'2026-01-05T15:00:00Z'` or `'2026-01-05 noon'`: the write was admitted while the read hid the stored row. It is now refused `PERMISSION_DENIED` / 403, and the read still hides it;
  - two `text` columns, `record.title <= record.code`, with `code` holding `'2026-01-05'`: the same, admitted before and 403 now, with the read hiding the row;
  - a `number` column under `record.amount <= '9999-12-31'`: the write was admitted because an epoch number read as an instant on the last supported day. A number is not less than a day string, so it is now 403. The engine refuses the same comparison in a `where` (`INVALID_FILTER` / 400: a day string is not a number).
  
  The access explanation (`explain`) judges a stored row with this evaluator, so its row verdict moves the same way: for the two `text` cells it now says hidden, as the read does.
  
  **`engine.aggregate` answers that no seam lowers.** A `{ $field }` referent is per row, so no seam can lower it. These positions are now compared as written:
  
  - two declared `text` columns of one class, at a per-aggregation `filter` or between two `having` group columns: `'2026-01-05 noon'` against `'2026-01-05'` is no longer counted or kept, which is what the same comparison answers in a `where`;
  - the pairs the class rule cannot judge because a side has no declaration: an object the registry does not declare, and an audit-opt-out object's row-carried `created_at` / `updated_at` against a `date`. An instant on the due day is no longer counted against that bare day;
  - a direct `applyInMemoryAggregation` call, which applies no class rule.
  
  **The remedy.** Compare a `datetime` with a `datetime` and a `date` with a `date`. A `datetime` against a calendar day has no single answer across SQL and memory, and a declared pair of the two is already refused. A number compared with a day string has no answer at all: compare a number with a number. A caller that evaluates a filter on a `datetime` column without passing a seam lowers it first with `lowerFilterCondition(filter, { isDatetimeColumn })` to get the whole-day reading.
  
  **Unchanged.** A `check` on a declared `date`, `datetime` or `time` column, a `{ $field }` pair of two `date` or two `datetime` columns (with or without `addDays`), a full-ISO bound, `$gte` / `$gt` / `$lt` and `$eq`.

### Patch Changes

- 0a0debb: Provenance comments in `@objectstack/formula` cite the commit that decided them, not a tracker number that no longer resolves
  
  Clause-②: no
  
  Comments and docblocks in the package cited an issue-tracker number that now answers 404 on GitHub.
  Each one now cites the commit in this repository's history that made the decision it describes. One of
  these docblocks sits on an exported member (`SCOPE_ROOTS`), so the reworded text appears in the
  published `index.d.ts` / `index.d.mts`; one comment esbuild keeps inside that list appears in the
  JavaScript output (`index.js` / `index.mjs`); the sourcemaps do not change.
  
  Comment only: no export, type, error code, status, message text or runtime behaviour changes.
- 41a3c8d: Published comments that named `driver-memory`'s retired reference matcher as a live filter backend now name what replaced it
  
  Clause-②: no
  
  `driver-memory`'s reference matcher (`memory-matcher.ts`) was retired in commit `8fec76a2b`. Four published packages still described it as a live surface in text that ships:
  
  - `@objectstack/spec`:
    - The backend table in the filter-logic conformance docblock, which ships in `data/index.d.ts` and `data/index.d.mts`, now lists the in-memory backend as `driver-memory`'s query path (`normalizeFilterCondition`, then mingo) where it listed `memory-matcher`, and says the matcher held that row until commit `8fec76a2b` retired it.
    - `src/data/filter.zod.ts` ships as source. In it, the `$icontains` implementation table lists `driver-memory`'s query path and analytics face, both on `asciiCaseInsensitiveRegexSource`. The `$like` / `$ilike` and `$empty` tables keep the matcher only in a note that commit `8fec76a2b` retired it. The `foldAsciiCase` docblock counts five JS evaluation faces where it counted six. The `asciiCaseInsensitiveContains` docblock names objectql's `having` and `formula` as its callers. The string-ordering note says `driver-memory`'s query path hands the comparison to mingo. Of these, the `foldAsciiCase`, `asciiCaseInsensitiveContains` and `FILTER_OPERATORS` docblocks also ship in the filter declaration chunk (`filter.zod-*.d.ts` / `.d.mts`).
    - `src/ui/view.zod.ts` ships as source. It now says that `driver-memory`'s query path runs `assertFilterConditionShape` through `convertToMongoQuery`, where it said `match()` did.
    - A comment inside `FILTER_TEXT_CASES` ships in `data/index.js` / `.mjs` and `browser/data/index.js` / `.mjs`. It now says the reference matcher measured case-exact until commit `8fec76a2b` retired it.
  - `@objectstack/service-analytics`: two comments in `ObjectQLStrategy`, which ship in the JavaScript output (the first also in `index.d.ts` / `index.d.cts`), changed. The first names `driver-memory`'s query path, not its matcher, as a face that pins `{$not: {}}` as the zero-row filter. The second says in the past tense that `memory-matcher.ts` read `$regex` as a real regex, until `$regex` was retired and commit `8fec76a2b` retired the matcher too.
  - `@objectstack/formula`: the comment over the `$icontains` arm in `matches-filter.ts` ships in `index.js` / `index.mjs`. It now names objectql's `having` as the other caller of `asciiCaseInsensitiveContains`. It says `driver-memory`'s reference matcher called it until commit `8fec76a2b` retired it, and that `driver-memory`'s query path folds through `asciiCaseInsensitiveRegexSource`.
  - `@objectstack/objectql`: the comment over the `having` walker's `$notContains` arm in `having-filter.ts` ships in `index.js` / `index.mjs` and `core.js` / `core.mjs`. It now says the record-at-a-time faces (`formula` and this walker) answer the predicate on a stored value that is not a string, as `driver-memory`'s reference matcher did until commit `8fec76a2b` retired it.
  
  Comment only: no export, type, error code, status, message text or runtime behaviour changes.
- Updated dependencies [ecb6ca0]
- Updated dependencies [135daaa]
- Updated dependencies [22c2d6f]
- Updated dependencies [909229e]
- Updated dependencies [0721848]
- Updated dependencies [bdd3654]
- Updated dependencies [aead296]
- Updated dependencies [ad7c351]
- Updated dependencies [e901c27]
- Updated dependencies [a387354]
- Updated dependencies [f6b7520]
- Updated dependencies [36e4647]
- Updated dependencies [93a54b8]
- Updated dependencies [f623e2f]
- Updated dependencies [96a9719]
- Updated dependencies [41a3c8d]
- Updated dependencies [c52c49d]
- Updated dependencies [cfa4d74]
- Updated dependencies [99589f9]
- Updated dependencies [36ad321]
- Updated dependencies [dcc5ef4]
- Updated dependencies [9b7a0ef]
- Updated dependencies [5a9292e]
- Updated dependencies [1c52a5e]
- Updated dependencies [99e1912]
- Updated dependencies [7ebb543]
- Updated dependencies [3911901]
- Updated dependencies [222ecc2]
- Updated dependencies [3937ad2]
- Updated dependencies [3a6d92f]
- Updated dependencies [7526058]
- Updated dependencies [53fd35e]
- Updated dependencies [23365ea]
- Updated dependencies [32d5769]
- Updated dependencies [16eefc6]
- Updated dependencies [6e33b67]
- Updated dependencies [57cc695]
- Updated dependencies [db3fee3]
- Updated dependencies [4c8363f]
- Updated dependencies [9f13c94]
- Updated dependencies [6d67ad5]
- Updated dependencies [ca0dfb6]
- Updated dependencies [45efcfa]
- Updated dependencies [c9c555a]
- Updated dependencies [68c5ab7]
- Updated dependencies [b793010]
- Updated dependencies [5555047]
- Updated dependencies [aa46322]
- Updated dependencies [100c394]
- Updated dependencies [72217cd]
- Updated dependencies [72af58c]
- Updated dependencies [1289925]
- Updated dependencies [958cfe2]
- Updated dependencies [ced3e1a]
- Updated dependencies [7d674df]
- Updated dependencies [3f1bc81]
- Updated dependencies [72f3c74]
- Updated dependencies [529d971]
- Updated dependencies [16d241a]
- Updated dependencies [4331a6b]
- Updated dependencies [6c5697d]
- Updated dependencies [9a4182a]
- Updated dependencies [41b1333]
- Updated dependencies [f1e4ae5]
- Updated dependencies [eb9ef79]
- Updated dependencies [f83d066]
- Updated dependencies [9e9d693]
- Updated dependencies [6ec54f0]
- Updated dependencies [98eb3b9]
- Updated dependencies [a2aadab]
- Updated dependencies [fe10172]
- Updated dependencies [ed15448]
- Updated dependencies [9d91f58]
- Updated dependencies [9059082]
- Updated dependencies [309224d]
- Updated dependencies [e83c9f6]
- Updated dependencies [045f764]
- Updated dependencies [2df3d13]
- Updated dependencies [07bf21f]
- Updated dependencies [6fb7115]
- Updated dependencies [53021e3]
- Updated dependencies [ba57588]
- Updated dependencies [a43d90a]
- Updated dependencies [607463d]
- Updated dependencies [cab6396]
- Updated dependencies [e864db5]
- Updated dependencies [866683f]
- Updated dependencies [88a39c0]
- Updated dependencies [8e35895]
- Updated dependencies [1f04696]
- Updated dependencies [bab7685]
- Updated dependencies [fb69825]
- Updated dependencies [48eb9c1]
- Updated dependencies [8832655]
- Updated dependencies [100f68b]
- Updated dependencies [8963dbf]
- Updated dependencies [1354e7b]
- Updated dependencies [1cbe165]
- Updated dependencies [15fe567]
- Updated dependencies [0bddffd]
- Updated dependencies [7e0066a]
  - @objectstack/spec@17.7.0

## 17.6.0

### Patch Changes

- 3fbf3ca: Refusals, log lines and field help in core, the in-memory and MongoDB drivers, formula, metadata, metadata-core, objectql and platform-objects no longer cite tracker numbers; each states the reason in words
  
  Clause-②: no
  
  Many messages these packages show to authors, administrators and operators ended with an issue-tracker
  number where the reason belonged. The number goes, and where the sentence did not already say what was
  decided, it now does. Where an ADR stood beside the number, the ADR stays.
  
  - Refusals and prescriptions: the retired health-check keys, the `IMetadataService.register` refusals
    (the contract refuses loudly and names the mismatch, never coerces a value into storability), the
    kernel's plugin-ordering errors (registration order is not a contract), the in-memory and MongoDB
    filter and aggregation refusals, formula's empty field constraint, the retired `artifact-api`
    source, and the by-id update and delete refusals. The MongoDB retired-aggregate refusal now says the
    function left `AggregationFunction` because no SQL backend compiled it; its undeclared-aggregate
    refusal says the builder used to sum an unrecognised name before this refusal existed.
  - The `findOne` no-predicate refusal loses its citation in `objectql` and in `metadata-core`'s
    `engineFindOnePredicateRefusalMessage` together, so the two still read byte for byte the same.
  - The in-memory and MongoDB drivers' multi-tenancy refusals (`MEMORY_MULTI_TENANT_UNSUPPORTED`,
    `MONGODB_MULTI_TENANT_UNSUPPORTED`) no longer end with a `Tracking:` line linking a tracker card;
    the sentence above it already says the driver refuses rather than run or answer unisolated.
  - Field help and protection text: the `sys_account` token help (and its es-ES, ja-JP and zh-CN
    translations), the `sys_email` headers help and the SCIM credential store's protection reason.
  - Log lines: the superseded-registration warning, the authz cache posture line, the endpoint matcher's
    excluded-item error, the metadata history and loader-read failure errors, and the fresh-datastore
    attestation info lines.
  
  Text only: no error code, field name, status or behaviour changes.
- 1a75e39: fix(spec,drivers): a `datetime` filter `$lte '9999-12-31'`, or a `$between` whose maximum is that day, includes the whole last supported day on every backend (#20600)
  
  Clause-②: yes (widening) — three new exports on `@objectstack/spec` (`data`) and `@objectstack/core`: the constant `UNBOUNDED_ABOVE`, its type `UnboundedAbove` and the guard `isUnboundedAbove`; `nextUtcCalendarDay` answers the constant for one input that used to answer a string. Nothing any door accepted before is refused, and nothing is removed or renamed.
  
  **BREAKING for TypeScript and JavaScript callers of `nextUtcCalendarDay`** (`@objectstack/spec/data`, re-exported by `@objectstack/core`): its return type gains a member and its answer for one input changes from a string to a symbol, landing in the launch window as `minor` (the lockstep convention: the bump level is not the carrier, this banner and the disposition below are). No filter an author writes and no stored row changes meaning except that a whole-day upper bound on `9999-12-31` now includes that day.
  
  `9999-12-31` is the last day of the supported years (0001..9999). A bare-day upper bound on a `datetime` field — `$lte`, a `$between` maximum, an analytics `dateRange` end — means that whole day, and is compiled as "before the next day's midnight". That day has no next day with a `YYYY-MM-DD` spelling: `nextUtcCalendarDay('9999-12-31')` answered the five-digit `'10000-01-01'`, which sorts below `'2026-…'` as text. So on SQLite, where a `datetime` column is ISO text, `$lte '9999-12-31'` and `$between ['2026-01-01', '9999-12-31']` answered no rows; PostgreSQL parsed the bound as an instant and answered them. The memory and mongo drivers, the analytics strategies and the draft preview built their bound from the same answer, and `formula`'s RLS `check` evaluator compared a `'2026-…'` value against it and denied the write.
  
  Every supported value is at most the last millisecond of `9999-12-31`, so that day's whole-day bound bounds nothing. `nextUtcCalendarDay('9999-12-31')` now answers `UNBOUNDED_ABOVE`, a symbol that is neither `null` ("not a calendar day", which would compile the day's midnight and miss the rest of it) nor a string, and every backend compiles no upper bound for it:
  
  - `$lte` / `<=` on that day asks only that the value is not null: `IS NOT NULL` on the SQL drivers and the analytics echo, `$ne: null` on the memory and mongo drivers.
  - A `$between` / `between` whose maximum is that day, and an explicit analytics `dateRange` ending on it, keep only their minimum.
  - The type-blind `formula` `check` evaluator and the draft preview admit every value that denotes an instant, and compare any other value as written.
  - `$gte`, `$gt`, `$lt` and `$eq` on that day are unchanged: they anchor to its midnight, as on every other day. `9999-12-30` and every earlier day compile the same bound as before.
  
  Measured through `POST /api/v1/data/:object/query`, rows at `2026-07-15T14:00Z`, `9999-12-30T10:00Z`, `9999-12-31T00:00Z`, `T10:00Z` and `T23:59:59.999Z`: on SQLite, `$lte '9999-12-31'` and `$between ['2026-01-01', '9999-12-31']` answered none of them and now answer all five; `$between ['9999-12-31', '9999-12-31']` answered none and now answers the three on that day. PostgreSQL 16 answers the same before and after. `$lte '9999-12-30'` answers the first two rows on both, before and after.
  
  **If your code stops compiling.** `nextUtcCalendarDay` now returns `string | UnboundedAbove | null`, where `UnboundedAbove` is a `symbol` with a structural brand. TypeScript refuses that member in a template literal (TS2731), a relational comparison (TS2469) and a `string` parameter (TS2345), so code that used the answer as a day string no longer compiles until it handles the last day. Test the answer with `isUnboundedAbove(answer)` (or `typeof answer === 'symbol'`) first: on its false branch the answer is `string | null` as before, and on its true branch there is no upper bound to compile. `answer === UNBOUNDED_ABOVE` compares correctly but does not narrow, because the branded type is not a unit type. The type is structural on purpose: `@objectstack/spec` ships `./data` as `index.d.mts` and `index.d.ts`, and a `unique symbol` would be two unrelated types in a program that meets both.
  
  **If your JavaScript code handled the answer as text.** For `'9999-12-31'` it is now a registered symbol (`Symbol.for('objectstack.calendarDay.unboundedAbove')`), not `'10000-01-01'`: a template literal or a relational comparison on it throws a `TypeError`, and better-sqlite3 and `pg` refuse to bind it. Every other input answers exactly as before.
  
  The shared temporal conformance kit (`TEMPORAL_ROWS` / `TEMPORAL_CASES` in `@objectstack/spec/data`) gains the row `z_last` (`9999-12-31T10:00:00.000Z`) and five last-day cases, so every backend it drives is held to this answer; three existing `$gte` / `$gt` cases now also expect `z_last`.
  
  <!-- adr-0087: not-required (no-migration-prescription) Nothing an author writes moves — no spec key, no stored row and no accept set changes, so `objectstack migrate meta` has nothing to reach — and what moves is one published function's return type and its answer for one input, whose channel is the caller's compiler and the banner above. -->
- e18fea6: fix(objectql,driver-mongodb,formula): the `having` and per-aggregation evaluator compiles the whole-day comparison it is handed, and `$contains` asks membership on a JSON-stored field in `MongoDBDriver` and in `matchesFilterCondition` (ADR-0053 D-D1 items 5 and 9; the `FILTER_OPERATORS` `$contains` contract, #20822)
  
  Clause-②: no
  
  - **`@objectstack/objectql`: the aggregate evaluator's own whole-day copy is deleted.** The walker behind `having` and `aggregations[i].filter` no longer widens a bare `YYYY-MM-DD` `$lte`, or a `$between` maximum, on a `datetime` column to the whole day, and no longer drops the bound on `9999-12-31`. Through `engine.aggregate` nothing changes: the engine's seam lowers both positions with the shared `lowerFilterCondition` (`@objectstack/spec/data`) before the walker runs, by the object's declared `datetime` fields for the per-aggregation `filter` and by the aggregated column's type for `having`. A caller that passes no seam gets the comparison it wrote: `applyInMemoryAggregation(rows, ast, tz, fields)` called directly now counts `{ at: { $lte: '2026-02-01' } }` against that day's midnight. To keep the seam's reading on a direct call, lower each `filter` first with `lowerFilterCondition(filter, { isDatetimeColumn })`.
  - **`@objectstack/driver-mongodb`: `$contains` / `$notContains` ask membership on a declared JSON-stored field.** On a field `syncSchema` recorded as `multiple: true`, a multi-option type (`tags`, `multiselect`, `checkboxes`) or a JSON type, `translateFilter` (every verb, and the aggregation `$match`) now emits an array-only `$elemMatch` over the members the comparand names, with the candidate rule the SQL dialects bind (`jsonMembershipCandidates`, `@objectstack/core`): `'1'` names the string `'1'` or the number `1`, `'true'` the string or `true`. It used to emit a `$regex`, which MongoDB applies to each element, so `{ owners: { $contains: 'u1' } }` matched a stored `['u10']` and `{ tags: { $contains: 'red' } }` a stored `['redwood']`. `$notContains` is the exact complement, and still admits a row with no value. A scalar column, and a field whose declaration the driver does not hold (an object never synced, a standalone `translateFilter` call), keep the substring `$regex`.
  - **`@objectstack/formula`: `matchesFilterCondition` asks membership of a JSON-stored column.** When the caller supplies `options.fields` and it names the column, the declaration decides: membership on a JSON-stored column, substring on any other. Otherwise the stored value decides: an array asks membership, anything else substring. A stored array used to fail `$contains` and pass `$notContains` whatever it held.
    - **The RLS write check, which evaluates a policy with this function, moves with it.** Under a `check` such as `record.tags.contains('x')` on a multi-valued field, a write whose post-image holds `['x']` (a row the same policy's read shows) is now admitted; it was refused `PERMISSION_DENIED` / 403. `['xy']` stays refused, and the read hides it.
    - A scalar written to a declared multi-valued field is judged as written, before the write door wraps it in a list. So `tags: 'xy'`, which the check used to admit while the read hides the stored `['xy']`, is now refused 403. And `tags: 'x'` is now refused 403 too, although the read shows the stored `['x']`. Send the list, `tags: ['x']`.
  - **`@objectstack/spec`: docblock only, in the shipped `src/data/filter.zod.ts`.** The three pointers to the deleted `SqlDriver.calendarDayUpperBoundRewrite` / `calendarDayBetweenRewrite` now name the shared `lowerFilterCondition` at the seams, and the `FILTER_OPERATORS` `$contains` implementation-status list gains `driver-mongodb` and `formula`. No schema, type or export changes.
  - No exported name changes.
- 05be352: fix(formula,plugin-security): the refusal of a field-to-field comparison across comparison classes now leads with its remedy, so the remedy reaches REST callers (#20869)
  
  Clause-②: no
  
  A row-level policy that compares two fields of no shared comparison class (text against a number, or any field against a file field, a formula field, or a field that holds a list or an object) is refused with `INVALID_FILTER` / 400. The REST door keeps a 4xx message under 500 characters by cutting it to its first 499 characters plus an ellipsis. Both messages for this refusal put the remedy last, so the remedy was always cut off, and a caller read the diagnosis but never the fix:
  
  - The record matcher's message (`@objectstack/formula`, raised by the RLS write check on an insert or update through `/data`) was 972 characters, with the remedy starting at character 825.
  - The explain engine's message (`@objectstack/plugin-security`, answered by `GET` / `POST /api/v1/security/explain`) put the remedy after the policy names and the diagnostic. Those have no length limit, so the message was 601 characters with a short policy name and longer with longer names.
  
  Both messages now start with the remedy. It is the same sentence as before and has only moved:
  
  - The record matcher's message is 494 characters and reaches the wire whole. In order it says: the remedy; that the two columns share no class, and which classes exist; why the comparison is refused; and why the columns are not named. It still names no column, operator or policy; the server log names them.
  - The explain engine's message starts with the remedy, then names the policy and both columns, then gives the reason. Whatever the names' length, the remedy sits in the first 125 characters. With long names the REST door may cut the reason at the end.
  
  Unchanged: the error code (`INVALID_FILTER`), the status (400), which comparisons are refused, the refusal a find answers with (driver-sql's read refusal, 383 characters, which already reached the wire whole), and every other refusal.
- Updated dependencies [e5c7d07]
- Updated dependencies [addbbf0]
- Updated dependencies [93d4e0e]
- Updated dependencies [88b484e]
- Updated dependencies [9905e61]
- Updated dependencies [f11b5f2]
- Updated dependencies [0cb72cf]
- Updated dependencies [c1d8051]
- Updated dependencies [a918fe7]
- Updated dependencies [41dcf11]
- Updated dependencies [c46279f]
- Updated dependencies [688ddef]
- Updated dependencies [b1aab1e]
- Updated dependencies [274e162]
- Updated dependencies [0efbdc3]
- Updated dependencies [c8dd8dd]
- Updated dependencies [03cdb9a]
- Updated dependencies [15b586d]
- Updated dependencies [542670d]
- Updated dependencies [e73ee2d]
- Updated dependencies [92fe081]
- Updated dependencies [c4c68ca]
- Updated dependencies [d78a0bd]
- Updated dependencies [5363e2d]
- Updated dependencies [c876a74]
- Updated dependencies [f1e921a]
- Updated dependencies [7a1faf1]
- Updated dependencies [c9d234c]
- Updated dependencies [24d521e]
- Updated dependencies [3a89d45]
- Updated dependencies [f379f57]
- Updated dependencies [05cb2bc]
- Updated dependencies [7510663]
- Updated dependencies [1a75e39]
- Updated dependencies [d7631d5]
- Updated dependencies [d830d71]
- Updated dependencies [1ab9892]
- Updated dependencies [fbec216]
- Updated dependencies [35587f7]
- Updated dependencies [ace770d]
- Updated dependencies [ed54768]
- Updated dependencies [99786f9]
- Updated dependencies [63bfe69]
- Updated dependencies [1940afd]
- Updated dependencies [4f83db5]
- Updated dependencies [f5c7b2c]
- Updated dependencies [6afccda]
- Updated dependencies [671d4c1]
- Updated dependencies [bbcd20c]
- Updated dependencies [c8111a5]
- Updated dependencies [9ad6544]
- Updated dependencies [c9c182e]
- Updated dependencies [4b4ee88]
- Updated dependencies [f10d802]
- Updated dependencies [93e9e42]
- Updated dependencies [ca5408c]
- Updated dependencies [b280546]
- Updated dependencies [975b248]
- Updated dependencies [ebb66aa]
- Updated dependencies [ceee88f]
- Updated dependencies [e18fea6]
- Updated dependencies [f750119]
- Updated dependencies [660a9b2]
- Updated dependencies [f6ccca4]
- Updated dependencies [26437ae]
- Updated dependencies [32d3b3c]
- Updated dependencies [c6b3a01]
- Updated dependencies [bee75ce]
- Updated dependencies [2742e53]
- Updated dependencies [a75311d]
- Updated dependencies [d98bf24]
- Updated dependencies [8368f1c]
- Updated dependencies [31c3996]
- Updated dependencies [95555e7]
- Updated dependencies [a29a0ea]
- Updated dependencies [83480c6]
- Updated dependencies [013f97d]
- Updated dependencies [5d5e679]
- Updated dependencies [e07566b]
- Updated dependencies [11d28c1]
- Updated dependencies [399e3aa]
- Updated dependencies [ba03198]
- Updated dependencies [94608a7]
- Updated dependencies [b3d7a70]
- Updated dependencies [b3917d9]
- Updated dependencies [c27404f]
- Updated dependencies [27c0cf3]
- Updated dependencies [70dae53]
- Updated dependencies [665cab3]
- Updated dependencies [62b90d7]
- Updated dependencies [cb45469]
- Updated dependencies [f3b16fc]
- Updated dependencies [d6d6e87]
- Updated dependencies [df1feae]
- Updated dependencies [336e191]
- Updated dependencies [9bdc6d3]
- Updated dependencies [24c554d]
- Updated dependencies [3dc33b2]
- Updated dependencies [9969228]
- Updated dependencies [95e24b0]
- Updated dependencies [1a4c7f8]
- Updated dependencies [c7396f1]
- Updated dependencies [434c6c7]
- Updated dependencies [4b59a38]
- Updated dependencies [cfa9315]
- Updated dependencies [0803a8b]
- Updated dependencies [0d42104]
- Updated dependencies [a3d7588]
- Updated dependencies [b8191f7]
- Updated dependencies [315888d]
- Updated dependencies [1741c5d]
- Updated dependencies [3711e0b]
- Updated dependencies [a8acee2]
- Updated dependencies [a51920f]
- Updated dependencies [0f6dcac]
- Updated dependencies [682873f]
- Updated dependencies [2123fcc]
  - @objectstack/spec@17.6.0

## 17.5.0

### Minor Changes

- ce57857: feat(spec)!: every engine-evaluated expression slot requires a non-blank `source` — the #15430 rule generalised from the flow-node ledger to the other 36 declaring positions (#15811, decision batch #122 item 2)
  
  <!-- adr-0087: registered evaluated-expression-slots-source-required -->
  
  **BREAKING** accept-set narrowing on 36 published metadata slots. Each of them
  composed `ExpressionInputSchema` and now composes `EvaluatedExpressionInputSchema`,
  so an envelope carrying only `ast` (`{ dialect: 'cel', ast: … }` with no `source`)
  and a `source` that is blank after trimming — through the envelope key or through
  the bare-string shorthand — are refused at the door instead of parsing and then
  faulting at run time. The prescription is registered under protocol major 18 as
  the semantic migration `evaluated-expression-slots-source-required`.
  
  **⚠️ Graded `minor`, not `major`, and the ruling said `major`.** Decision batch
  #122 item 3 ordered a 「`major` changeset」. This repo's launch-window convention
  ships breaking changes as `minor` while the fixed group versions in lockstep, and
  `scripts/check-changeset-no-major.mjs` enforces it: a `major` marker here would
  promote all ~70 packages to a whole-stack major release, which is a release act.
  The convention's own written carriers for breaking-ness are used instead and both
  are present — this **BREAKING** banner and the ADR-0087 disposition above. The
  ruling's substance (a breaking narrowing, carried by an ADR-0087 semantic
  migration entry) is delivered; only the marker differs, and it differs because a
  repo gate forbids the marker.
  
  **What is NOT narrowed.** `ExpressionSchema` / `ExpressionInputSchema` remain the
  persistence contract (`source` OR `ast`), by item 2 of the same ruling, and so
  does `PredicateInputSchema`, which is a plain alias of the latter. A slot that
  only PERSISTS an envelope is untouched; the narrowing is at the slots an engine
  EVALUATES. An `ast` carried BESIDE a string `source` stays admitted everywhere.
  
  **The population was re-derived, not inherited.** By identity — a negative
  lookaround on identifier characters, so `CronExpressionInputSchema` and
  `TemplateExpressionInputSchema` cannot leak in as substrings — over
  `packages/spec/src`, non-test: 34 declaring source lines, two of which are
  file-local alias consts (`ui/action.zod.ts` `ActionConditionInputSchema`,
  `system/settings-manifest.zod.ts` `SettingsVisibilityInputSchema`) that mount two
  slots each, giving **36 declaring positions**. Three of them reach the schema as a
  union member rather than head-of-declaration (`RecordAlertProps.visible`,
  `ServiceLevelIndicator.successCriteria`, `TraceSamplingConfig.composite[].condition`).
  
  On **two of those three the sibling arm is untouched**: `RecordAlertProps.visible`
  still takes a boolean literal, and `ServiceLevelIndicator.successCriteria` still
  takes its structured `{ threshold, operator, percentile? }` object — including one
  that happens to carry a `dialect` key.
  
  ⚠️ **On the third, `TraceSamplingConfig.composite[].condition`, the sibling arm
  narrows too, and deliberately.** Its structured-filter arm is a bare
  `z.record(z.string(), z.unknown())`, which accepted `{ dialect: 'cel', ast }` as an
  ordinary filter — so swapping the expression arm changed nothing at all there. That
  arm now declines any object carrying a `dialect` key, and six shapes the base
  accepted THROUGH THAT ARM ALONE (measured: the base's `ExpressionInputSchema`
  refused every one of them) are refused at this slot:
  
  | authored `condition` | base | now |
  |---|---|---|
  | `{ dialect: 'cel' }` | accepted | refused |
  | `{ dialect: 'js', source: 'x' }` | accepted | refused |
  | `{ dialect: 'nope', source: 'x' }` | accepted | refused |
  | `{ dialect: 'cel', source: 5 }` | accepted | refused |
  | `{ dialect: 'cel', source: 'x', meta: { rationale: 5 } }` | accepted | refused |
  | `{ dialect: 'zzz', foo: 1 }` | accepted | refused |
  
  FROM → TO at that slot: if the value really is a **structured filter**, drop the
  `dialect` key (`{ dialect: 'cel', service: 'api' }` → `{ service: 'api' }`); if it is
  an **expression**, give it a dialect this platform evaluates and a non-blank `source`
  (`{ dialect: 'js', source: 'x' }` → `{ dialect: 'cel', source: 'x' }`). A structured
  filter that carries no `dialect` key — `{}`, `{ service: 'api' }`,
  `{ attributes: { 'http.route': '/v1/orders' } }` — is accepted exactly as before.
  
  **Why an authoring-time refusal and not a run-time one.** Measured at the
  chokepoint, `celEngine.evaluate` never silently succeeds on either shape — it
  returns a `parse` fault — so what happened next was decided entirely by the
  slot's fail policy, and the two halves of that population fail in opposite
  directions: fail-CLOSED slots (`ObjectFieldGroup.visibleWhen`,
  `RowCrudActionOverride.visibleWhen`, `BulkActionDef.visible`, the two
  settings-manifest `visible` slots) hid a group, a row button, or silently excluded
  every selected record from a bulk run and reported them as *skipped*; fail-SOFT
  slots left a gate that had stopped gating. Nothing in between said a word: the
  authoring lint `validateVisibilityPredicates` measured 0 findings on an `ast`-only
  envelope and 0 on a blank `source`, against two control legs that each measured 1.
  
  **`@objectstack/formula` gains `printCelAst(ast)`** — the inverse of
  `parseCelToAst`, and the lossless half of the migration: an `ast`-only CEL
  envelope is printed back to surface syntax mechanically, with no judgment asked of
  the author. It is lossless about MEANING, not bytes (the printer re-renders from
  the parse tree, so `'x'` comes back as `"x"`), and it answers `null` — never a
  guess — for anything it cannot round-trip through the platform's own bounded
  parser. That `null`, and every blank `source`, are what the semantic migration
  entry's structured TODO covers.
  
  **The published TypeScript interface `RowCrudPredicates` narrows with it**
  (`Expression | ExpressionInput` → `EvaluatedExpression | EvaluatedExpressionInput`),
  because it mirrors the two `RowCrudActionOverride` slots and a type that still
  promised an `ast`-only envelope would advertise what the schema now refuses.
  
  **So do the four expression constructors — `expression()`, `cel`, `tmpl`, `cron`
  (and therefore the `F` / `P` aliases) — which now return `EvaluatedExpression`
  instead of `Expression`.** Each one assigns a `string` to `source`
  unconditionally, so the wider return type described none of them; it was slop
  that cost nothing until an evaluated slot began requiring `source`, at which
  point ``visibleWhen: P`…` `` — the spelling the spec's own docblock teaches —
  stopped type-checking, and `@objectstack/platform-objects` failed its DTS build
  on exactly that. `EvaluatedExpression` is assignable to `Expression`, so every
  persistence-contract slot keeps accepting these values unchanged; what the
  narrower return type adds is that an evaluated slot accepts them too. An author
  who genuinely has no `source` was never calling these constructors — an
  `ast`-only envelope is an object literal, and an evaluated slot refuses it on
  purpose.
- 9be2b59: `EvalContext` no longer declares `api?: { exists, count, lookup }` — the kernel query API behind `os.exists` / `os.count` / `os.lookup`, which `buildScope()` never bound (#18318).
  
  **BREAKING** for a TypeScript consumer: an `EvalContext` literal that carries `api` stops compiling. The level stays `minor` because the launch window refuses `major` outright — while it is open, breaking-ness is carried by this banner and by the ADR-0087 disposition at the foot of this changeset, not by the bump.
  
  The member's docblock said it was "implemented opportunistically by call sites that have a query engine", and no call site ever could: `ctx.api` was read **zero** times in this package — control in the same sweep, `ctx.user`, three reads in `stdlib.ts` — so the three functions reached no evaluation scope however completely a caller populated the member. An author who wrote a predicate to the declaration got `runtime: found no matching overload for 'dyn.lookup(string, dyn)'` instead, and because an unevaluable predicate refuses the write it guards, a validation rule authored that way locked **every** write on its object. The harm came from the declaration existing, not from the implementation missing, so it is removed rather than implemented — with the reason written at the deletion site, and with no shim, alias or reserved spelling left behind.
  
  **Your fix — delete the `api: { … }` property.** There is no replacement key and nothing to re-point: every implementation ever passed there was discarded before evaluation, so removing the property changes no result your predicates produce. TypeScript is where you will hear about it: an `EvalContext` literal carrying `api` now fails to compile, which is the whole of the break. Reading a related record's field from inside a predicate remains unexpressible in any spelling — that capability is tracked as its own card, relationship traversal (`record.crm_account.type`), and deliberately not as `os.lookup` queries; no schedule is implied by this removal.
  
  <!-- adr-0087: not-required (runtime-interface-only packages/formula/src/types.ts#EvalContext) `EvalContext` is a published runtime TypeScript interface with no metadata surface — no Zod schema, no `packages/spec` declaration, no stored representation — so `objectstack migrate meta` has nothing to rewrite and the ledger has no channel to carry. The compiler at the consumer's own call site reaches every affected caller instead. Nothing is re-pointed either: `buildScope()` never read `ctx.api`, so the whole remedy is deleting a property that was already inert. -->
  
  Clause-②: yes
- 627382b: Add `current_user.can(object, verb)` — the permission predicate — to the CEL engine, together with the data it is answered from.
  
  `Clause-②: yes` — a new callable name widens the authorable surface. Purely additive: nothing is removed, renamed or narrowed, and every expression that evaluated before evaluates the same way.
  
  **What you can write now**
  
  ```cel
  current_user.can('crm_lead', 'edit')
  ```
  
  `can` is registered **receiver-only**, so it is called ON the acting subject (`current_user`, or its `user` / `ctx.user` / `os.user` aliases — the same object). A bare `can(object, verb)` is deliberately not registered and keeps faulting: a permission question with no subject has no meaning.
  
  The verb vocabulary is the closed table `OBJECT_PERMISSION_VERBS` in `@objectstack/spec/security` — `read`, `create`, `edit`/`update`/`write`, `delete`/`remove`, `export`, `transfer`, `import`. A verb outside it is refused loudly rather than answered `false`. The answer folds the super-user bits exactly as the enforcement door does, so a predicate and the server's 403 cannot disagree.
  
  **What a call site must pass**
  
  `EvalContext` gains `permissions` — a pure data map, object name → `EffectiveObjectPermission`, which is the `objects` map of the published `/auth/me/permissions` response, unchanged. Build it through the new `toEvalPermissions(response.objects)`, which refuses a payload that is not that shape.
  
  ```ts
  import { toEvalPermissions } from '@objectstack/formula';
  
  const permissions = toEvalPermissions(mePermissions.objects);
  ExpressionEngine.evaluate(predicate, { user, record, permissions });
  ```
  
  **With no permission data in the context, `can` THROWS** (`ok: false`, `kind: 'runtime'`) and names the missing input. It never answers `true` (which would reveal what the subject may not see) and never answers a silent `false` (which would hide a gated element from everyone, indistinguishable from a real denial). An *empty* map is a real answer and evaluates to `false`, as does an object the map does not mention.
  
  **Also new, all additive**: `EvalPermissions` and `PermissionBinding` types, `registerPermissionPredicate()`, and an optional fourth argument on `registerStdLib()` carrying the binding. Existing three-argument calls are unaffected.
- e75cc3c: `ExprSchemaHint` gains `roots` — an authoring surface naming the binding roots it mounts beyond the platform baseline, so `validateExpression` can accept them without standing down on everything else (#18554).
  
  A page component's `visibleWhen` binds three roots at runtime, and `ExprSchemaHint` could express neither of the two shapes it needs: `scope: 'record'` refused `page.selectedProjectId != ''` — the worked example `packages/spec/src/ui/page.zod.ts`'s own `visibleWhen` describe ends with, under a sentence naming the contract-bound roots as `record`, `current_user` and page state as `page.<var>` — and prescribed `record.page`, which names nothing on any layer; `scope: 'flattened'` accepted that example and accepted a bare `status == 'done'` with it, which is the shorthand the narrowing exists to catch. Downstream the refusal is not cosmetic: an editor that lints a page block on the `record` face disables Save for the author who wrote the platform's own documented spelling.
  
  ```ts
  validateExpression('predicate', "page.selectedProjectId != ''", {
    scope: 'record',
    roots: ['page'],      // what this surface mounts beyond the baseline
  });                     // -> ok; `status == 'done'` at the same site is still an error
  ```
  
  - **It only ever adds.** A root listed in `roots` is declared alongside `SCOPE_ROOTS`, never instead of it, so passing the key can turn a refusal into an acceptance and never the reverse — a caller adopting it cannot silently lose a check it has today, and a call site that does not pass it gets the verdict and the prescription it got before, byte for byte.
  - **Declaring a root is not becoming permissive.** The bare-field shorthand, an undeclared root, and a typo of a declared root are all still hard errors at a surface that declares `page`. Trading a false refusal for a silent acceptance is the worse of the two directions, so the surface says *which* roots it binds rather than asking the validator to stop checking.
  - **A mistyped root is sent to the root, not to `record.<typo>`.** When a surface has declared its roots, a namespace reference within edit distance of one of them (`pge.selectedProjectId`) is named as an unbound root and pointed at `page`. Every other shape — a bare value reference, a known field used as a JSON namespace, any site with no declared roots — keeps the existing `record.<name>` prescription, which is the right fix for the case it was written for.
  - **`introspectScope` advertises what the validator accepts.** Declared roots join the roots it hands an author, from the same declaration, so a root that is accepted is never one an author has no way to discover.
  - **Not a closed-set mechanism.** A surface that must *refuse* a baseline root it never mounts still says so with `collectCelRootIdentifiers`, which reads the AST and is independent of this key. The two directions stay two mechanisms.
  
  Clause-②: yes (widening)
- 1f05ea4: A validation rule can read one hop through a lookup — `record.account.type` on an opportunity resolves the owning account's field instead of faulting (#18682)
  
  Clause-②: yes (widening)
  
  A validation predicate could only read the record it guards. A `lookup` /
  `master_detail` field carries an **id**, so the natural cross-object rule —
  "a partner account may not carry an opportunity over 10000" — faulted with
  `runtime: No such key: type`, and because a broken validation is fail-closed it
  rejected every write on the object. The capability mainstream platforms provide
  as a matter of course could not be authored at all.
  
  ### What you can write now
  
  ```ts
  validations: [{
    name: 'partner_cap',
    type: 'script',
    message: 'Partner accounts are capped at 10000.',
    condition: "record.account.type == 'partner' && record.amount > 10000",
  }]
  ```
  
  One hop, through any reference-typed field (`lookup`, `master_detail`, `user`,
  `tree`). The engine reads the related row before evaluating and binds it in
  place of the id, so `record.<reference field>.<field>` resolves.
  
  ### It is data pinned BEFORE evaluation, not a query from inside CEL
  
  There is no `os.lookup(...)` / `os.exists` / `os.count` — those stay removed.
  The engine statically analyses the predicate, learns exactly which reference
  fields it reads through and which related fields it names, and loads those
  **before** evaluation. Every registered function stays pure once `now` is
  pinned, so `objectstack build` artifacts stay byte-stable.
  
  The cost is bounded by construction: one hop, only the fields a rule actually
  names, one batched read per reference field per write, and nothing at all when
  no rule traverses.
  
  ### Read authority — system, bounded by the projection
  
  The related row is read under **system authority**. A validation rule's output
  is a pass/fail the *system* enforces, not data handed to the caller — which is
  why RLS predicates are excluded from this capability altogether. Reading as the
  acting user instead made the rule unauthorable for exactly the persona it exists
  to constrain: a member with CRUD on the child and no read on the parent faulted
  on every write.
  
  What bounds the elevation is the **projection**: only the
  columns the predicate names, intersected with the related object's declared
  fields. A column the related object does not declare never enters the query, and
  is refused as the authoring fault it is — distinct from a column that exists and
  is empty, which evaluates as `null`.
  
  A related object no organization wall scopes — no tenant column (`sys_user`
  behind a `user` field), `tenancy.enabled: false`, or `external` — is bounded by
  row as well: for any caller that is not system (a user, a public-form
  submitter, a caller with no principal), only a row the caller's own read of that
  object returns. A reference to any other row refuses the write as not readable,
  whatever that row holds. Under a walled posture (`group` or `isolated`), such a
  caller with no active organization gets no related read at all: a rule reading
  through a stored reference refuses the write as not found.
  
  ⚠️ **The accepted cost, stated plainly.** A caller can *infer* a related value
  they cannot see by observing which writes are refused. The value itself never
  appears — the refusal names the field and the rule, never the value — and the
  channel is deliberately no wider than "this rule refused this write".
  
  ### Two shapes are refused, with a prescription
  
  Both fault at evaluation today, so neither removes anything that works:
  
  | Shape | Why | Write instead |
  | --- | --- | --- |
  | `record.account.type == 'x' && record.account == 'acc_1'` | reading through the relationship resolves `record.account` to the related RECORD, so the id comparison would stop matching — silently | `record.account.id == 'acc_1'` for the value comparison |
  | `record.account.owner.email` | a second hop is not loaded | denormalise onto `account`'s object, or read it in a hook |
  
  A field that is **not** reference-typed is untouched: `record.address.city` on
  an object-valued field traverses today and keeps traversing.
  
  ### `@objectstack/plugin-security` gains `canWriteObject`
  
  The WRITE admission — the sibling of the existing `canReadObject`, running the
  middleware's own arms in the middleware's own order: system bypass; then, before
  anything resolves, the ADR-0103 engine-owned write guard and the ADR-0090 D12
  delegated-administration gate, each called as the middleware's own primitive;
  then no resolved permission sets, unresolvable posture, the ADR-0066 D3
  `requiredPermissions` capability AND-gate for both principals, the CRUD grant,
  the ADR-0090 D10 delegator check, and — when the caller's payload is supplied —
  the field-level security WRITE gate over it (`getFieldPermissions`, folded
  through the D3 field-capability contract, intersected with the delegator's mask
  under D10, then the forbidden-write detection); and last, the ADR-0123 D2
  no-active-organization wall, the same verdict the middleware's step 3.7 throws
  on. It exists for doors that must ask
  "could this caller perform this write" without running the engine middleware —
  the write preview is the first.
  
  ⭐ What it answers, POSITIVELY — by naming what it RUNS, never a category of the
  write decision: the ADR-0103 engine-owned affordance gate, the ADR-0090 D12
  delegated-admin gate, the fail-closed postures (#3545's unresolvable posture and
  the D10 dangling delegator), the ADR-0066 D3 capability AND-gate for both
  principals, the `allowCreate`/`allowEdit` CRUD grant, the D10 delegator's
  independent grant, the step 2.5 FLS write gate over the keys the payload
  names, and the ADR-0123 D2 organization wall. It says nothing about any refusal
  not in that list. `@objectstack/plugin-security`'s
  `can-write-object-admission.test.ts` pins the method's answer equal to the
  registered middleware's on its equivalence block's cases, and pins one D12
  UPDATE case as a direction: the method `false`, the middleware `true`.
  
  ⛔ `true` never means the write will succeed, and ⛔ what follows is not an
  enumeration of the distance to success: the middleware refuses both before and
  after `next()` for reasons this method is never asked. Nearest to hand are the
  remaining pre-resolution gates that run beside the two named above — the
  package-managed and system-row write gates, which judge a row's PROVENANCE; the
  curated-capability-name and audience-anchor binding refusals, which judge a
  payload VALUE; and the ADR-0056 public-form grant, which no caller can present
  to this method and which has no extracted primitive to call; the row-level and
  post-image refusals — the `using` pre-image, the ADR-0055 controlled-by-parent
  master edit, the RLS `check` post-image and the Layer 0 tenant post-image, none
  of which this method can judge because it is asked about no ROW; the
  payload-VALUE refusals the same caller passes by simply not sending the value —
  the masked echo and the `owner_id` forge, which therefore widen the caller class
  by nothing; the anti-filter-oracle guard on the caller's own predicate, which
  this method is handed none of; the post-`next()` assertion that the insert
  `check` seam really ran, which judges an executed write; and, outside the
  middleware entirely, `readonlyWhen`, the static `readonly` strip and the
  validation rules themselves.
  
  ### Scope
  
  Object validation rules (`script` / `cross_field`) — and the system-authority
  read is confined to that one seam. The field-level
  `requiredWhen` / `readonlyWhen` / option `visibleWhen` predicates fail **open**
  and are deliberately not covered here; RLS predicates are out too. Depth is one
  hop. The cleanup UPDATE a `set_null` delete issues on a referencing record
  resolves no relationship, so a rule there is evaluated as before this release —
  against the bare id, where reading through it faults and refuses the cleanup,
  and with it the delete.
- 9347c1f: A row-level or sharing-rule predicate comparing a field against a list with `!=` / `==` is refused at the CEL lowering instead of lowering to a filter that widens on driver-mongodb, and driver-mongodb refuses `$ne` with an array comparand (#19886).
  
  **BREAKING** — an accept-set narrowing, shipped by `@objectstack/formula`, `@objectstack/driver-mongodb`, `@objectstack/plugin-security`, `@objectstack/plugin-sharing` and `@objectstack/lint` as `minor` under the repo's launch-window convention for accept-set narrowings. The hand-migration prescription is registered under protocol major 18 as `cel-predicate-list-comparand-refused`.
  
  Clause-②: no (narrowing)
  
  **Security fix for RLS reads on MongoDB and RLS write checks.** A policy written `record.status != ['closed', 'archived']` (or `!(record.status == [...])`, or `!=` against a `current_user` membership set) lowered to `{ status: { $ne: [...] } }` (or `$not` around a bare-array equality). The RLS `using` clause is composed into the query after the engine's comparand-shape check, and driver-mongodb passed the shape to the server, where it selects every scalar row: the read returned the rows the policy was written to hide. A `check` written `!=` against a membership set admitted every write.
  
  - `@objectstack/formula`: `compileCelToFilter` refuses `==` / `!=` whose comparand is a list (`unsupported`): a list literal, or a `current_user` variable that resolves to an array. The authoring shape check (`isPushdownableCel`, `isSupportedRlsExpression`) reports the literal; a resolved array is refused per request.
  - `@objectstack/plugin-security`: the RLS compiler drops such a policy and fails closed when no other policy applies (`RLS_DENY_FILTER`: reads return no rows, `check` writes are refused 403). A CEL-authored `check` gets this 403; the `INVALID_FILTER` / 400 of `matchesFilterCondition` remains for a filter passed to it directly.
  - `@objectstack/plugin-sharing`: a declared sharing rule with such a `condition` is skipped at bootstrap and never seeded.
  - `@objectstack/lint`: the list-literal form is reported (`rls-predicate-unenforceable`, `sharing-rule-unlowerable-condition`). The RLS reference pass probes each kernel-resolved `current_user` key with its runtime type.
  - `@objectstack/driver-mongodb`: `translateFilter` refuses `$ne` with an array comparand at any depth, with `INVALID_FILTER` / 400, as driver-sql and driver-memory already do.
  - `@objectstack/spec`: the migration registry carries the entry.
  
  **What to change.** "One of these values" is `record.status in ['open', 'pending']`; "none of these values" is `!(record.status in ['closed', 'archived'])`. In a raw filter, use `$in` / `$nin`. `in`, scalar `==` / `!=`, `null` and field-to-field comparisons are unchanged.
  
  <!-- adr-0087: registered cel-predicate-list-comparand-refused -->
- c164186: `matchesFilterCondition` refuses an array comparand under `$ne` and in the equality position (`{ field: [...] }`, `$eq: [...]`) with `INVALID_FILTER` / 400, before any record is judged (#19886).
  
  **BREAKING** — an accept-set narrowing, shipped by `@objectstack/formula` and `@objectstack/plugin-security` as `minor` under the repo's launch-window convention for accept-set narrowings. The hand-migration prescription is registered under protocol major 18 as `rls-predicate-array-comparand-refused`.
  
  Clause-②: no (narrowing)
  
  **Security fix for row-level write checks.** This evaluator is what `@objectstack/plugin-security` runs against the post-image of an insert or update to enforce a row-level `check`. It compared strictly, and no stored value ever equals an array, so:
  
  - a `check` written `record.status != ['closed', 'archived']`, or `!=` against a `current_user` membership array, lowered to `{ status: { $ne: [...] } }` and matched **every** post-image;
  - a `check` written `!(record.status == ['closed', 'archived'])` lowered to `{ $not: { status: [...] } }` and did the same.
  
  Every write such a policy was written to refuse was admitted and stored. The positive `record.status == ['open', 'pending']` already refused every write (403).
  
  The message withholds the field, the operator and the value, because the filter is usually an access policy the caller did not write, and the comparand may be a resolved membership set.
  
  **What to change.** A `check` or `using` predicate that means "one of these values" or "none of these values" is spelled with `in`: `record.status in ['open', 'pending']`, or `!(record.status in ['closed', 'archived'])`. Those, scalar `!=` / `==`, `null`, `Date` comparands and `{ $field }` references evaluate exactly as before.
  
  <!-- adr-0087: registered rls-predicate-array-comparand-refused -->
- 4d7e740: A row-level or sharing-rule predicate whose comparison is handed something other than one value is refused at the CEL lowering or at the write-check evaluator, instead of admitting writes and reads it was written to refuse (#19886).
  
  **BREAKING** — an accept-set narrowing, shipped by `@objectstack/formula`, `@objectstack/plugin-security`, `@objectstack/plugin-sharing`, `@objectstack/lint` and `@objectstack/objectql` as `minor` under the repo's launch-window convention for accept-set narrowings. The hand-migration prescription is registered under protocol major 18 as `cel-predicate-one-value-comparand-refused`.
  
  Clause-②: no (narrowing)
  
  **Security fix for RLS write checks and reads.** Each shape below was measured through the real plugin-security on driver-sql and driver-memory:
  
  - `!(record.status in [['closed', 'archived']])` (a list nested in an `in` list) admitted and stored every write the `check` was written to refuse, and a `using` read returned every row on driver-memory.
  - `current_user.org_user_ids != 'x'` and `current_user.org_user_ids > 'a'` (a membership set on a comparison with no field) folded to "no restriction": every write admitted, every row read, on every driver.
  - `record.status > ['m']` compared the list as the string `'m'` on the write check, while the analytics read scope bound the whole list as one SQL parameter. `record.reviewer_id > current_user` compared the whole caller object as a string and admitted and stored every write; in this release the RLS compiler's comparand faces (#20212) already drop that policy, and this change refuses it at the lowering for every caller of the compiler.
  - `record.status != record.tags`, its negation `!(record.status == record.tags)`, and the mirror `record.tags != record.status`, with `tags` a `json` field or a `multiple` lookup, admitted and stored every write.
  
  What changes:
  
  - `@objectstack/formula`: `compileCelToFilter` refuses, with `unsupported`, a list comparand under every comparison (the ordering operators now included, and on the constant-fold branch, whichever side), the `current_user` root or a key resolving to an object under an ordering operator, and an `in` list whose member is itself a list. The authoring shape check (`isPushdownableCel`, `isSupportedRlsExpression`) reports each literal form; a resolved value is refused per request. `matchesFilterCondition` refuses, with `INVALID_FILTER` / 400, an array under `$gt` / `$gte` / `$lt` / `$lte`, an array member of `$in` / `$nin`, and a `{ $field }` comparison (`$eq`, `$ne` or an ordering operator) whose column holds a list or an object on the record being judged, on either side. The message withholds the field, the operator and the value.
  - `@objectstack/plugin-security`: the RLS compiler drops a policy the compiler refuses and fails closed when no other policy applies (`RLS_DENY_FILTER`: reads return no rows, `check` writes are refused 403, and `getReadFilter` hands the analytics read scope the deny scope). A `check` comparing a field with a list-holding column is refused 400 and stores nothing.
  - `@objectstack/plugin-sharing`: a declared sharing rule with such a `condition` is skipped at bootstrap and never seeded.
  - `@objectstack/lint`: the literal forms are reported as `rls-predicate-unenforceable`, and an ordering comparison against a membership set through the reference pass.
  - `@objectstack/objectql`: a `having` comparison against a `{ $field }` column whose aggregated row holds a list is refused 400 where the row carries the list itself (driver-memory); driver-sql rows carry the stored JSON text and compare as before.
  - `@objectstack/spec`: the migration registry carries the entry.
  
  The stage 2a changeset's sentence that `{ $field }` references evaluate as before no longer holds for a column holding a list or an object: that comparison is now refused.
  
  **What to change.** "One of these values" is `record.status in ['open', 'pending']`, and "none of these values" is `!(record.status in ['closed', 'archived'])`, with the list flat. An ordering takes one bound (`record.status > 'm'`); a range is two comparisons joined by `&&`. Compare against one key of the caller (`record.reviewer_id > current_user.id`). A field compared with a `json` or `multiple` field has no pushdown form: compare with a single-valued column, or move the condition into a validation rule or hook. In a raw filter, use `$in` / `$nin` with flat lists and one bound per ordering operator.
  
  Not changed: a field compared with a `json` or `multiple` field still lowers and is not reported at authoring time, because the lowering sees the predicate's text and not the object's field types; driver-memory still answers a `{ $field }` comparison on a read without evaluating the reference.
  
  <!-- adr-0087: registered cel-predicate-one-value-comparand-refused -->
- de091b5: A row-level write check that orders a field against a bound (`>`, `>=`, `<`, `<=`) is refused with `INVALID_FILTER` / 400 when that field holds a list or an object on the record being written, instead of comparing the list's string form and admitting the write (#19886).
  
  **BREAKING** — an accept-set narrowing, shipped by `@objectstack/formula` and `@objectstack/plugin-security` as `minor` under the repo's launch-window convention for accept-set narrowings. The hand-migration prescription is registered under protocol major 18 as `rls-predicate-stored-list-ordering-refused`.
  
  Clause-②: no (narrowing)
  
  **Security fix for RLS write checks.** Measured through the real plugin-security on driver-sql and driver-memory: `record.tags > 'a'`, with `tags` a `json` field holding `['m']`, compared `'m' > 'a'` and admitted and stored the write. `record.meta < 'a'` with `meta` holding `{ a: 1 }` compared `'[object Object]' < 'a'` and did the same, and so did a `multiple` lookup. `using` stands in as the check for a policy that declares no `check`, so the same predicate in `using` was enforced the same way on writes. No shipped row-level or sharing-rule predicate orders a field at all.
  
  What changes:
  
  - `@objectstack/formula`: `matchesFilterCondition` refuses `$gt` / `$gte` / `$lt` / `$lte` and `$between` on a field whose value on the record is a list or a plain object, whatever the comparand, with the same `INVALID_FILTER` / 400 and the same message as the stage 2d refusals. The refusal is per record: a record whose `json` field holds one scalar is compared as before. `null` and `Date` values are unchanged, and so is every equality against a stored list (`$eq`, `$ne`, implicit equality, `$in`, `$nin`). `$between` is not produced by the CEL lowering, so it reaches this only through a filter passed to `matchesFilterCondition` directly.
  - `@objectstack/plugin-security`: a check insert or by-id update whose post-image holds a list or an object in an ordered field is refused 400 and stores nothing. That includes a by-id update that edits another field of a row whose stored `json` column holds a list, because the post-image merges the stored row.
  - `@objectstack/spec`: the migration registry carries the entry. The stage 2a entry `rls-predicate-array-comparand-refused` now ends "Scalar != and ==, null, Date comparands, and { $field } references between single-valued columns evaluate exactly as before", which is true since stage 2d.
  
  Three moves, named:
  
  1. **The write check now matches driver-sql's read.** driver-sql refuses every ordering comparison, and `$between`, on a column it stores as JSON text, by declared type (400, #7398). The in-process check now refuses the same predicate on the same row (400).
  2. **driver-memory's read parts from the write check.** driver-memory, a test driver, compares a stored list element by element on a read and keeps returning those rows (`record.tags > 'a'` reads a row holding `['m']`), while the check now refuses writing it. This is declared on #15104, as for stage 2d's `{ $field }` half.
  3. **A list written into a scalar field under an ordering check now answers 400.** `status: ['m']` into a `text` field under `record.status > 'a'`, or `amount: [500]` into a `number` field under `record.amount > 10`, was admitted, and driver-sql stored it as the text `'["m"]'` / `'[500]'`. It is now refused before anything is stored.
  
  **The explain answer.** `security/explain` evaluates the business RLS predicate in-process on the fetched record, so it now answers `INVALID_FILTER` / 400 where the record holds a list or an object under an ordering predicate (this stage). It already answered 400 for a `{ $field }` comparison against a list-holding column (stage 2d). For both, per operation:
  
  | explain operation | driver | the enforced operation answers | same as explain's 400? |
  |---|---|---|---|
  | `read` | driver-sql | 400 `INVALID_FILTER` (the driver's refusal) | yes |
  | `update` | driver-memory | 400 `INVALID_FILTER` (the post-image check) | yes |
  | `update` | driver-sql | 403 `PERMISSION_DENIED`: the pre-image gate fails closed on the driver's 400 | no — both deny |
  | `read` | driver-memory | the rows its element-wise read admits | no — the test driver's read |
  
  Explain itself is unchanged.
  
  **What to change.** Order a single-valued column (`record.priority > 2`), or test membership in the list with `in` (`record.status in ['open', 'pending']`). A `json` or `multiple` field has no ordering.
  
  <!-- adr-0087: registered rls-predicate-stored-list-ordering-refused -->
- 560b724: A row-level or sharing-rule predicate comparing with `!=` / `==` against the bare `current_user` root is refused at the CEL lowering instead of lowering against the whole caller context object (#19959).
  
  **BREAKING** — an accept-set narrowing, shipped by `@objectstack/formula`, `@objectstack/plugin-security`, `@objectstack/plugin-sharing` and `@objectstack/lint` as `minor` under the repo's launch-window convention for accept-set narrowings. The hand-migration prescription is registered under protocol major 18 as `cel-predicate-variable-root-comparand-refused`.
  
  Clause-②: no (narrowing)
  
  **Security fix for RLS write checks.** A policy written `record.owner_id != current_user` (or `== current_user`, or `!(record.owner_id == current_user)`) named the variable root alone, which resolved to the whole caller context, and lowered to `{ owner_id: { $ne: <that object> } }` (or the bare object, or `$not` around it). A strict compare never equals an object, so a `check` so written admitted and stored every insert and by-id update it was written to refuse, a USING-only such policy admitted every insert, and explain reported the read as narrowed with the caller's membership sets echoed in its `readFilter`. A constant comparison such as `current_user != 'guest'` folded to no restriction.
  
  - `@objectstack/formula`: `compileCelToFilter` refuses `==` / `!=` whose operand is the bare variable root (`unsupported`), in both of its modes, so the authoring shape check (`isPushdownableCel`, `isSupportedRlsExpression`) reports it before any request. A variable that resolves to an object is refused per request; a `Date` still passes.
  - `@objectstack/plugin-security`: the RLS compiler drops such a policy and fails closed when no other policy applies (`RLS_DENY_FILTER`: reads return no rows, `check` writes are refused 403, explain answers `denies`).
  - `@objectstack/plugin-sharing`: a declared sharing rule with such a `condition` is still skipped at bootstrap, now with reason `unsupported` instead of `unresolved-variable`.
  - `@objectstack/lint`: the shape is reported as `rls-predicate-unenforceable` on either RLS clause, where it was silent, and as `sharing-rule-unlowerable-condition` on a sharing condition, where it was `sharing-rule-runtime-variable-condition`.
  - `@objectstack/spec`: the migration registry carries the entry.
  
  **What to change.** Compare against the key the predicate means: `record.owner_id != current_user` becomes `record.owner_id != current_user.id` (or `current_user.organization_id`, `current_user.email`); a membership test is `record.owner_id in current_user.org_user_ids`. Scalar keys, `in`, `null`, literals and field-to-field comparisons are unchanged.
  
  <!-- adr-0087: registered cel-predicate-variable-root-comparand-refused -->
- 93cfc3f: `$like` / `$ilike`: `_` matches exactly one Unicode code point on every face, so an emoji or any other character outside the Basic Multilingual Plane is one `_`, as SQL `LIKE` and SQLite `GLOB` count it (#20143).
  
  The SQLite faces (`driver-sql` on better-sqlite3, `driver-sqlite-wasm`, `driver-turso` local and remote) already answered by code points. The JavaScript faces did not: they compiled the spec's `likePatternToRegexSource` with no regular-expression flags, so `_` read one UTF-16 code unit, which is half of an emoji. The same REST filter returned a different row set depending on which driver backed the object. Measured at `e7f69dbb` over values holding `😀` (U+1F600) and `𝒜` (U+1D49C), 48 answer cells on the JS faces differed from the SQLite faces; after this change, none do.
  
  - **`@objectstack/spec`**: a new export, `likePatternToRegExp(pattern, foldAscii?)`, compiles the translation with the `u` flag, the one compilation in which `_` is one code point. `matchesLikePattern` evaluates it. `likePatternToRegexSource` is unchanged and still exported; its source means one code point per `_` only under `u`. The `$like` description now says that a character is one Unicode code point.
  - **`@objectstack/formula`**: `matchesFilterCondition` answers `$like` / `$ilike` by code points, through the spec's `matchesLikePattern`. Its own CEL `size()` already counted code points.
  - **`@objectstack/driver-memory`**: all three `$like` doors (the `$like` filter and the AST `like` / `ilike` node through mingo, and the reference matcher) answer by code points.
  
  The answer set moves in both directions on those three faces, only for values holding a character outside the BMP:
  
  | pattern | a stored `😀` | `a😀b` | `a😀😀b` |
  |---|---|---|---|
  | `_` | now matches | — | — |
  | `__` | no longer matches | — | — |
  | `a_b` | — | now matches | — |
  | `a__b` | — | no longer matches | now matches |
  
  `$ilike` moves the same way. No pattern is newly refused and no refusal is lifted. Values made only of characters inside the BMP answer exactly as before.
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) Nothing an author writes is removed or renamed: no spec key, no export and no config field moves, and no stored metadata representation changes, so `objectstack migrate meta` has nothing to rewrite. What moves is the row set a `$like` / `$ilike` query returns on the JavaScript faces, and only for stored values holding a character outside the BMP, where it now equals what every SQLite face already returned. -->
- 862b6ce: Expression refusals now carry a stable `code` and typed `params` beside their English `message`, so a localized author surface can render its own words: `validateExpression` (every entry in `errors[]` and `warnings[]`), `collectCelRootIdentifiers` (its `ok: false` arm), `predicateSlotRefusal` and `structuralConditionRefusal` (#20291)
  
  Clause-②: yes
  
  Until now the only thing a refusal said was an English sentence, and a designer running in another locale could only show it verbatim, beside its own translated headings. Each refusal now also names its code — one of a closed, kebab-case set — and the values its sentence interpolates, so a consumer keys a catalogue row to the code and fills it from the params. The `message` is the same sentence, byte for byte; nothing is removed or renamed, so no existing reader changes.
  
  - `@objectstack/formula` exports `EXPRESSION_REFUSAL_CODES` (the closed set as a frozen list) and the types `ExpressionRefusalCode`, `ExpressionRefusalParams` (code → params), `ExpressionRefusal`, `ExprValidationCode`, `CelRootsRefusalCode`, `CelFieldRole`, `ExpressionSourceKind` and `CelRootIdentifiersResult`. `ExprValidationError` gains `code` and `params`.
  - `@objectstack/spec/automation` exports `FLOW_SLOT_REFUSAL_CODES` (the closed set of both flow-slot refusal producers, as a frozen list) and the types `FlowSlotRefusalCode`, `FlowSlotRefusalParams` (code → params), `PredicateSlotRefusalCode`, `PredicateSlotRefusal`, `PredicateSlotValueKind`, `StructuralConditionRefusalCode`, `StructuralConditionRefusal` and `StructuralConditionValueKind`. `predicateSlotRefusal` returns `PredicateSlotRefusal` and `structuralConditionRefusal` returns `StructuralConditionRefusal`; each is its previous `{ message, source }` plus `code` and `params`.
  - Narrowing on `code` narrows `params`. A code never changes once published: a reworded message keeps its code, and a new refusal gets a new one.
  - A `detail` param is the CEL or template engine's own diagnostic, in English, passed through as the message carries it.
  - These are authoring diagnostics returned as values, not ADR-0112 request error codes, which is why they are kebab-case.
  - The `validate_expression` MCP tool forwards `validateExpression`'s `errors` and `warnings` as they are, so each entry in its answer now also carries `code` and `params`.
- aeb0557: fix(security)!: the RLS write check refuses a field-to-field comparison the read refuses — one comparison class, one answer per policy (#20355)
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: registered rls-predicate-cross-class-field-comparison-refused -->
  
  **BREAKING** — an accept-set narrowing on the row-level write check, shipped as `minor`
  under the launch-window convention (`check-changeset-no-major` refuses `major` until GA;
  breaking-ness is carried by this banner and the ADR-0087 disposition above, not by the
  level). The hand-migration prescription is registered under protocol major 18 as
  `rls-predicate-cross-class-field-comparison-refused`, one ADR-0087 D3 entry for the whole
  family: the authoring arm `os validate` gained in #20347 and this write-check arm.
  
  **What changed.** A row-level policy that compares two fields of no shared comparison
  class — `record.status != record.amount` (text and a number), `record.status !=
  record.photo` (text and a file field), `record.status != record.is_open` (text and a
  formula field), `record.status != record.meta` (text and a json field) — already had
  every read it scopes refused with `INVALID_FILTER` / 400 on the SQL drivers, because
  driver-sql compiles a column-to-column comparison only within one class. The write
  check did not know the rule: it compared the two raw values in-process, so an insert
  or update the policy's `check` judges (or its `using`, standing in as the check) was
  admitted and stored whenever that comparison happened to hold. Measured through
  plugin-security and ObjectQL on SQLite, sqlite-wasm and PostgreSQL. The write check
  now refuses the comparison too, with the read's envelope, `INVALID_FILTER` / 400, for
  every insert (single or array), by-id update and predicate update it judges, and
  nothing is stored. The same-class comparisons it always compared are compared as
  before. The 400 names no column of the policy; the server log names the policy and
  both columns. A comparison against a json or `multiple` field is refused by its
  declared type now, where it used to be judged by the value each record held.
  
  **`@objectstack/formula`.** `matchesFilterCondition(record, filter, options?)` takes an
  optional third argument: `options.fields`, the object's declared columns (`type` and
  `multiple` per field name). Given it, every `{ $field }` comparison between two
  declared columns is judged by `crossFieldComparisonVerdict` from
  `@objectstack/spec/data` before any record is read, and one the platform defines no
  answer for throws `INVALID_FILTER` / 400. Without it the evaluator behaves exactly as
  before. Two new exports go with it: `findCrossFieldClassRefusal(filter, fields)`, the
  pure judgement, and `crossFieldClassRefusalCarriedBy(error)`, which reads the refused
  comparison off the error for a server-side log.
  
  **`@objectstack/driver-sql`.** `crossFieldComparisonClass` reads the same export
  (`crossFieldColumnVerdict`) instead of keeping its own copy of the classification, and
  layers above it only its internal type aliases. Every read answers as before.
  
  **`@objectstack/lint`.** The `rls-predicate-unenforceable` finding for such a
  comparison now states the write answer the runtime gives: the in-process write check
  refuses it by the same classification and stores nothing.
  
  **If a policy of yours is refused.** The platform defines no comparison between those
  two columns on any path, so the policy never protected a read either. Compare a field
  only with a field of the same class — a number with a number, text with text, a
  boolean with a boolean, a date with a date, a datetime with a datetime, a time of day
  with a time of day — or, if the two columns do hold comparable values, correct the
  declaration of the one declared with the wrong type. `os validate` names every such
  comparison.
- fb38607: feat(drivers,formula,objectql): the engine's filter faces answer the staged `$empty` operator (#20444)
  
  Clause-②: yes (widening)
  
  `$empty: true | false` is declared by `@objectstack/spec` (`FieldOperatorsSchema`) with a per-type meaning: a text-like field is empty when it is null or `''`, a multi-value field (multiselect, checkboxes, tags, or a select / radio / lookup / user / file / image with `multiple: true`) when it is null or `[]`, and every other type only when it is null. `$empty: false` is the exact complement. Until now every face in this list refused it (`INVALID_FILTER` / 400), except `matchesFilterCondition`, which answered `false` for every record. **A driver or evaluator called directly now answers it:**
  
  - **By the field's declared type**, through the spec's one expansion (`expandEmptyOperator`): `driver-sql`'s filter compiler (and so `driver-sqlite-wasm` and `driver-turso`'s local transport, which inherit it), `driver-turso`'s remote transport, `driver-memory`'s query path (`find` / `count` / `update` / `delete`) and `driver-mongodb`'s `translateFilter` (its `find`, its aggregate `$match`). The declaration is the one each driver already receives — `initObjects` / `registerObjectMetadata` / `registerExternalObject` on the SQL family, `syncSchema` on the others. On SQL a multi-value field's empty list is tested as stored JSON per dialect (SQLite `json_array_length` behind a `json_valid` guard, PostgreSQL a `jsonb` comparison, MySQL `JSON_LENGTH`), never as an equality comparand.
  - **By value** — null, a missing value, `''` and `[]` are empty (`isEmptyFilterValue`) — on the faces that read no field declaration: `@objectstack/formula`'s `matchesFilterCondition` (the RLS write-side `check`), `driver-memory`'s reference matcher, and `@objectstack/objectql`'s `having` and per-aggregation `filter`. In `having`, a `count` or `sum` holding `0` is not empty.
  
  **Refused, never guessed** (`INVALID_FILTER` / 400): `$empty` on a field whose declaration the driver does not hold (a table built outside its registration, a builtin column such as `id`, a field with no `type`, or `translateFilter` / `RemoteTransport` used standalone without a declaration), a multi-value field on a SQL dialect the driver does not model, and a flag that is not a boolean. `driver-memory`'s analytics (cube) face refuses `$empty` as an operator it cannot compile, as it does `$null`.
  
  New optional API: `translateFilter(where, temporalKind?, valueShape?)` in `@objectstack/driver-mongodb` takes a declared-value-shape resolver (type `ValueShapeResolver`), and `buildAggregationPipeline` a `valueShape` option; `RemoteTransport.setDeclaredValueShapeResolver` in `@objectstack/driver-turso`, which `TursoDriver` wires. `@objectstack/spec`'s shared `FILTER_LOGIC_CASES` table gains seven `$empty` cases: a backend that runs it answers `$empty` or goes red, and its harness must declare the fixture's columns.
  
  `$empty` stays staged: it is not in `FILTER_OPERATORS`, so the engine's front door still refuses it until the flip card adds it, and the view operators `is_empty` / `is_not_empty` still lower to `$null`.
- 5505646: fix(formula): the strict declaredness env declares `SCOPE_ROOTS` as `dyn`, so a bare reference behind a root name is no longer masked (#16412)
  
  <!-- adr-0087: not-required (no-migration-prescription) Nothing authorable is renamed, retired or re-typed: no `packages/spec` key changes its name, its type or its optionality, no stored shape moves, and every view, form, flow and formula parses byte-identically to before. `objectstack migrate meta` therefore has nothing to rewrite, and this changeset carries no rewrite instructions. What narrows is the ACCEPT SET of published CHECKERS at build time: `validateExpression` and two `@objectstack/lint` rules now report a bare field reference they previously left unjudged, which is the same verdict each of them already returns for that identifier when it is written first in the same predicate. The sources that newly report are already broken at RUN time and were before this change: a bare identifier in a record-scoped site resolves to nothing, the expression evaluates to null and a visibility predicate falls open, which is #1928's class. The remedy is per-source and the diagnostic already names it in full, naming the identifier and the namespace it belongs under; there is no authored artifact and no stored representation for a migration to act on. -->
  
  **BREAKING** in the accept-set sense — an accept-set narrowing on published
  CHECKERS, in the same sense as a route that starts refusing a request it should
  always have refused — landing in the launch window as `minor` on both packages (during the window the bump level is
  not the carrier of breaking-ness; this paragraph and the disposition above
  are). Nothing that was already reported stops being reported, and no source
  that is correct starts being reported.
  
  `firstUndeclaredReference` asks cel-js's checker for the first undeclared
  identifier in a source. That checker returns exactly ONE error, and the helper
  acts only on `Unknown variable: X`, so whenever the first error is of another
  class every undeclared reference behind it in the same source went unjudged and
  the helper answered `null` — which is also the value that means "every
  reference is rooted". Four published call sites read that answer, and none of
  them can tell the two readings apart.
  
  The widest way to reach that state was a disagreement between two environments
  in this package about the same names. The strict env declared every
  `SCOPE_ROOTS` member (`data`, `config`, `record`, `result`, `item`, `event`,
  `input`, `user`, …) as `map`, while the permissive env that `celEngine.compile`
  type-checks in leaves them `dyn`. `map` has no `==`, `<` or `+` overload, so an
  ordinary comparison on one of those names compiled clean and then faulted `no
  such overload` in the strict env only — taking the single error slot and
  silencing everything behind it. An author reaches it by naming an object field
  or a flow variable after a namespace root and reading it bare, which on a
  metadata-editing form is not even a coincidence: that layer binds the row under
  edit as `data`.
  
  The strict env now declares those roots `dyn`, which is what the list's own
  doc-comment already claimed it was for — member access, arithmetic and
  comparison on a root all deferring to runtime — and which `map` delivered only
  the first of. The two environments agree about these names, so the class cannot
  arise rather than being compensated for downstream.
  
  What starts reporting, measured on each published surface:
  
  - `@objectstack/formula` `validateExpression` with `scope: 'record'` — a bare
    reference behind a root name is the hard error it always was for the same
    identifier written first (`ok` was `true` with zero errors; it is now `false`).
  - `@objectstack/formula` `validateExpression` with `scope: 'flattened'` — the
    did-you-mean warning reaches a misspelled field behind a root name.
  - `@objectstack/lint` `visibility-bare-identifier` — a bare identifier behind a
    root name in a `visibleWhen` predicate is a finding. Per that rule's own
    message the console otherwise falls open and the element renders
    unconditionally.
  - `@objectstack/lint` flow-variable shadowing — a shadowed field read behind a
    root name is warned. That rule's documented blind spot is now name-local, as
    its wording always claimed: the colliding name itself is still not reported.
  
  ⚠️ One published answer also WIDENS, and it is not a reporting surface.
  `inferExpressionType` (`@objectstack/formula`, re-exported from the package
  root; read by `@objectstack/mcp` as `validate_expression.inferredType`) infers a
  formula's coarse value type through `inferCelType`, which shares this same
  strict environment. While the roots were `map` there was no `==`, `<` or `+`
  overload for them, so an expression using a namespace root as a DIRECT OPERAND
  did not type-check at all and the answer was `'unknown'`. With the roots `dyn`
  those expressions type-check and the answer is the truthful CEL type:
  `result + 1` and `record ? 1 : 2` → `'number'`, `record == "x"` → `'boolean'`,
  `data == "x" ? "a" : "b"` → `'text'`, uniformly for every name on the list. No
  answer changes from one concrete type to another and nothing narrows to
  `'unknown'` — `size(record)` and `"a" in record` still answer, and a root that
  is only the base of a member access (`record.amount > 100`) never consulted this
  declaration. A consumer that keys off a concrete type therefore sees strictly
  more expressions classified, never a different classification; for the
  motivating consumer that means a formula written as `data == "x" ? "a" : "b"` is
  now correctly seen as text rather than as unprovable. Pinned on both sides in
  `validate.test.ts`.
  
  ⛔ Two first-error classes are NOT closed by this, and both stay pinned. A CEL
  TYPE name (`type`, `string`, `int`, …) is declared by CEL itself, so no
  declaration this package makes can reach it; measured on the strict env, the
  message for `type == 'grid'` is byte-identical under a `map` and a `dyn` root
  declaration. And `has()` handed a non-select argument still faults its own
  class, which `@objectstack/lint`'s visibility rule masks at its own call site
  (#16118) and which nothing else masks.
  
  The narrowing this helper is built on is unchanged: it still acts only on
  `Unknown variable`, so `type(record.x) == string`, comprehension macros, guard
  idioms, optional chaining and stdlib calls report nothing, and a widening of
  that regex onto the overload message remains refused.

### Patch Changes

- de62769: `SCOPE_ROOTS`'s docblock says it is a **baseline**, not a per-surface accept set, and points at where the per-surface verdict actually lives
  
  The exported `SCOPE_ROOTS` constant carried a docblock that made **a false statement about itself**. Its opening line read *"Namespace roots that a `record`-scoped CEL site may legitimately reference"* — which, read alone, is exactly the per-surface accept-set reading. Ninety lines below, the companion block asserted *"This list is a 'never faults' BASELINE, not a per-surface contract — **the doc-comment above says so**"*. The doc-comment above did not say so; it said close to the opposite.
  
  **This is not a docs nit, and the evidence is a card.** The accept-set reading is what a downstream seat took away, and it generated a cross-repo card filed against this package (this one) about a lint/runtime disagreement that is not a disagreement at all: the baseline declares a root, the per-surface gate refuses it, and both are correct.
  
  - **The opening line now states the contract it actually is**: the roots the strict check env declares, so that naming one is never itself a fault — and explicitly ⛔ *not* a claim that any surface **binds** the root.
  - **It points at the per-surface authority by name**: `@objectstack/lint`'s `fieldRuleRootIssue`, judged against that surface's own closed `FIELD_RULE_BOUND_ROOTS` (`record` / `previous` / `parent`). A reader asking "may THIS surface reference this root?" is now sent one hop to the symbol that answers it, instead of reading the answer off this list.
  - **It names `data` as the standing example** of a root this list declares and the field-rule surface does not bind — the two answers doing their separate jobs, ⛔ not something to repair by editing this list.
  - **The self-reference is now true.** The companion block cites `SCOPE_ROOTS`'s own doc-comment, which now opens by saying exactly what the citation claims it says.
  
  ⛔ **Zero behaviour change.** `SCOPE_ROOTS` keeps all **27** members, byte for byte — no member is added, removed or reordered, and ⛔ `app` is not added (objectstack#16420 closed `not_planned` on that and this does not reopen it). Narrowing was refuted by measurement rather than by preference: six `*.form.ts` metadata-form modules in this repo carry live `data.` predicates. The diff is comment lines only.
  
  **This publishes, which is why it is `patch` rather than `skip-changeset`.** `@objectstack/formula`'s `files[]` ships `dist`, and this TSDoc is emitted into the built declarations — measured on the built artifact at three readings: the new text's distinctive phrase present at 1 in both `dist/index.d.ts` and `dist/index.d.mts`, an untouched neighbouring sentence from the same docblock present at 1 as the lit control, and a fabricated phrase at 0 as the dark control. The companion block is a plain `/* */` comment attached to no declaration and reads 0 in `dist` — it is the half that does not ship, and the half that does is the half that was wrong.
- 7465eeb: fix(formula,objectql): the two refusals a traversing validation rule on an optional lookup meets now name the repairs that work — a `conditional` wrapper or `required: true` (#20007)
  
  Clause-②: no
  
  An author who wants to refuse a write when an OPTIONAL lookup is set and its related record is secret writes `record.line != null && record.line.kind == 'secret'`. Two refusals then sent them in a circle:
  
  1. That expression reads `line` both through the relationship and as a plain value, which cannot be served, and is refused. The refusal said to "compare the id explicitly" and write `record.line.id` for the value comparison.
  2. `record.line.id != null && record.line.kind == 'secret'` reads through `line` too, so an order with no line is refused before the rule is evaluated, as "no single related record". That refusal said to "guard the rule on the reference being set" and named no spelling for the guard.
  
  Which writes are refused is unchanged, and so are the error, the `rule_violation` field error and its `constraint` (`reason: 'unevaluable'` and the fault). `@objectstack/lint` passes the formula refusal through unchanged, so it shows the new text too. Only the prescriptions change. Both now name the two spellings measured to work for an optional reference, and the guard is worded exactly as in the delete-cleanup refusal:
  
  ```text
  … To compare the id, write `record.line.id` for the value comparison, and keep
  `record.line.<related field>` for the traversal. `record.line.id` is not a null guard: it
  reads through `line` too, and a rule that reads through an empty `line` rejects the write
  instead of being skipped. If the plain value tests for empty, take that test out of this
  expression. To skip the rule while `line` is empty, guard it on `line` being set: make it
  the `then` of a `conditional` rule whose `when` is `record.line != null`. To refuse an
  empty `line`, make `line` required (`required: true`).
  ```
  
  ```text
  … A predicate resolves ONE hop through a single reference. To skip the rule while `line`
  is empty, guard it on `line` being set: make it the `then` of a `conditional` rule whose
  `when` is `record.line != null` — `record.line.id != null` inside the rule is no guard, as
  it reads through `line` too. To refuse an empty `line`, make `line` required
  (`required: true`). For a multi-value reference, test it with a macro (`exists`, `size`)
  instead of reading through it.
  ```
  
  The repair as an author writes it, measured end to end on insert and update. It accepts an order with no line or a public line, and refuses a secret line with the rule's own message:
  
  ```ts
  validations: [{
    name: 'no_secret_line_when_set', type: 'conditional',
    message: 'Only checked while the order names a line.',
    when: 'record.line != null',
    then: { name: 'no_secret_line', type: 'script', message: 'An order may not carry a secret line.',
            condition: "record.line.kind == 'secret'" },
  }]
  ```
  
  With `required: true` on `line` instead, an order with no line is refused at the field (`required`), and the rule still judges one with a line.
- Updated dependencies [863c7c4]
- Updated dependencies [0f95f43]
- Updated dependencies [825d70f]
- Updated dependencies [6057357]
- Updated dependencies [a60e04d]
- Updated dependencies [abc4b83]
- Updated dependencies [7382c5d]
- Updated dependencies [ea2940d]
- Updated dependencies [7d0f911]
- Updated dependencies [48f5200]
- Updated dependencies [245f360]
- Updated dependencies [d0f1845]
- Updated dependencies [9dcdb77]
- Updated dependencies [6175da8]
- Updated dependencies [0283cb9]
- Updated dependencies [324968e]
- Updated dependencies [7843663]
- Updated dependencies [ce57857]
- Updated dependencies [744a0a3]
- Updated dependencies [c7d4825]
- Updated dependencies [4844840]
- Updated dependencies [fe71032]
- Updated dependencies [74eaab8]
- Updated dependencies [0b788da]
- Updated dependencies [f7a3495]
- Updated dependencies [97f4f8c]
- Updated dependencies [482d34d]
- Updated dependencies [7a25a3e]
- Updated dependencies [839d1b0]
- Updated dependencies [2fc092b]
- Updated dependencies [2dfe070]
- Updated dependencies [6059b29]
- Updated dependencies [88a072e]
- Updated dependencies [d4a1a28]
- Updated dependencies [3d8779d]
- Updated dependencies [0bd7dae]
- Updated dependencies [d34f9b6]
- Updated dependencies [57343f7]
- Updated dependencies [271d6bb]
- Updated dependencies [1e20f81]
- Updated dependencies [38472ce]
- Updated dependencies [8b48903]
- Updated dependencies [2d235bc]
- Updated dependencies [aaacf1d]
- Updated dependencies [9dacf61]
- Updated dependencies [146c291]
- Updated dependencies [4db1bf1]
- Updated dependencies [e0e4a56]
- Updated dependencies [7aae005]
- Updated dependencies [bdb247d]
- Updated dependencies [d5c91dd]
- Updated dependencies [0e51278]
- Updated dependencies [48203ff]
- Updated dependencies [ada2869]
- Updated dependencies [d88a47d]
- Updated dependencies [2f1a6f6]
- Updated dependencies [23fc5d6]
- Updated dependencies [2d34f32]
- Updated dependencies [7b1e4a4]
- Updated dependencies [d7c0241]
- Updated dependencies [9e3c485]
- Updated dependencies [e1796ad]
- Updated dependencies [8271c81]
- Updated dependencies [c9eb773]
- Updated dependencies [fbc12be]
- Updated dependencies [ec2ede0]
- Updated dependencies [4342c99]
- Updated dependencies [132dd13]
- Updated dependencies [d285bf0]
- Updated dependencies [dfeba25]
- Updated dependencies [9059a94]
- Updated dependencies [0a88a80]
- Updated dependencies [2c1011b]
- Updated dependencies [12bb672]
- Updated dependencies [97233b9]
- Updated dependencies [c199772]
- Updated dependencies [f5a7250]
- Updated dependencies [1a2bb9e]
- Updated dependencies [eea7ccc]
- Updated dependencies [097d268]
- Updated dependencies [182bbde]
- Updated dependencies [5ce3705]
- Updated dependencies [24d622b]
- Updated dependencies [0252320]
- Updated dependencies [2eb4724]
- Updated dependencies [e04a0af]
- Updated dependencies [6b97a20]
- Updated dependencies [75237a9]
- Updated dependencies [497655f]
- Updated dependencies [ada7012]
- Updated dependencies [3a9ad22]
- Updated dependencies [6d2571f]
- Updated dependencies [2bf6ef1]
- Updated dependencies [092d460]
- Updated dependencies [09e16a5]
- Updated dependencies [98bd798]
- Updated dependencies [cbcae14]
- Updated dependencies [8261ff7]
- Updated dependencies [24489f1]
- Updated dependencies [fc28c1d]
- Updated dependencies [6d64785]
- Updated dependencies [00c332b]
- Updated dependencies [b3b43b6]
- Updated dependencies [d93400f]
- Updated dependencies [b1d3945]
- Updated dependencies [134b410]
- Updated dependencies [84e6b05]
- Updated dependencies [cb1f274]
- Updated dependencies [5c28cc7]
- Updated dependencies [b0eb9a5]
- Updated dependencies [e233db9]
- Updated dependencies [176b035]
- Updated dependencies [a83dbb6]
- Updated dependencies [d3a2331]
- Updated dependencies [51297e9]
- Updated dependencies [2d892dd]
- Updated dependencies [156792e]
- Updated dependencies [5ba2ec3]
- Updated dependencies [abb01f1]
- Updated dependencies [e64ae15]
- Updated dependencies [02bdeaa]
- Updated dependencies [66abef3]
- Updated dependencies [25c9a83]
- Updated dependencies [ee5812a]
- Updated dependencies [68fea8b]
- Updated dependencies [c049e74]
- Updated dependencies [bb9794a]
- Updated dependencies [d402e32]
- Updated dependencies [63a8eb4]
- Updated dependencies [9a910c4]
- Updated dependencies [adabccf]
- Updated dependencies [340b6dc]
- Updated dependencies [99fcb4a]
- Updated dependencies [55095cc]
- Updated dependencies [0f1cd83]
- Updated dependencies [a3d4c59]
- Updated dependencies [1aa5026]
- Updated dependencies [2b80461]
- Updated dependencies [2bdb81f]
- Updated dependencies [b9d5422]
- Updated dependencies [c7448dc]
- Updated dependencies [627382b]
- Updated dependencies [0b31d90]
- Updated dependencies [4b58dcf]
- Updated dependencies [c23cfb3]
- Updated dependencies [559041d]
- Updated dependencies [e0d0553]
- Updated dependencies [5100c42]
- Updated dependencies [596090e]
- Updated dependencies [5380daa]
- Updated dependencies [00b38d7]
- Updated dependencies [47a9002]
- Updated dependencies [7056ca5]
- Updated dependencies [731f020]
- Updated dependencies [5eebc9e]
- Updated dependencies [72c1640]
- Updated dependencies [5e5ec9f]
- Updated dependencies [170fd83]
- Updated dependencies [922923b]
- Updated dependencies [2cac363]
- Updated dependencies [fc91239]
- Updated dependencies [e6c34f6]
- Updated dependencies [062f5cd]
- Updated dependencies [5d8319f]
- Updated dependencies [43f4766]
- Updated dependencies [8e8ea99]
- Updated dependencies [a484966]
- Updated dependencies [021755a]
- Updated dependencies [b929e0a]
- Updated dependencies [dbd4744]
- Updated dependencies [14a762f]
- Updated dependencies [b146102]
- Updated dependencies [75c0dac]
- Updated dependencies [9bb059d]
- Updated dependencies [07c6f82]
- Updated dependencies [502f179]
- Updated dependencies [f20fe29]
- Updated dependencies [362035c]
- Updated dependencies [7e0bfce]
- Updated dependencies [c120dbd]
- Updated dependencies [32b5831]
- Updated dependencies [74554a3]
- Updated dependencies [e56112c]
- Updated dependencies [aeaaa44]
- Updated dependencies [43460b9]
- Updated dependencies [44a2332]
- Updated dependencies [f34dda6]
- Updated dependencies [488f4f5]
- Updated dependencies [15f9284]
- Updated dependencies [a4ca69a]
- Updated dependencies [1ff3a8f]
- Updated dependencies [61dd96f]
- Updated dependencies [b971924]
- Updated dependencies [6afa59d]
- Updated dependencies [e37ea4d]
- Updated dependencies [8f6d831]
- Updated dependencies [fa29803]
- Updated dependencies [b01bdbc]
- Updated dependencies [adbdbc5]
- Updated dependencies [6cc8dcd]
- Updated dependencies [ba77509]
- Updated dependencies [408ca2e]
- Updated dependencies [ec292cf]
- Updated dependencies [dc0ab6a]
- Updated dependencies [19e58e2]
- Updated dependencies [7e1b048]
- Updated dependencies [342808c]
- Updated dependencies [b3615f1]
- Updated dependencies [0b4022b]
- Updated dependencies [a60c913]
- Updated dependencies [5c5b67f]
- Updated dependencies [3f9e2ea]
- Updated dependencies [77f54bf]
- Updated dependencies [ccccdcc]
- Updated dependencies [48c91e9]
- Updated dependencies [2b52a5b]
- Updated dependencies [0f057b6]
- Updated dependencies [3875ae6]
- Updated dependencies [1c16889]
- Updated dependencies [1912237]
- Updated dependencies [fc29c74]
- Updated dependencies [95fb417]
- Updated dependencies [4ec3987]
- Updated dependencies [5b9402d]
- Updated dependencies [2cf9db7]
- Updated dependencies [dc1b986]
- Updated dependencies [655e8c0]
- Updated dependencies [041c8cf]
- Updated dependencies [e3277c3]
- Updated dependencies [cc6dfd9]
- Updated dependencies [7536721]
- Updated dependencies [9df3934]
- Updated dependencies [0b83e01]
- Updated dependencies [ebc6afe]
- Updated dependencies [6696056]
- Updated dependencies [0e06f3b]
- Updated dependencies [c1dfa52]
- Updated dependencies [2548ba5]
- Updated dependencies [9282578]
- Updated dependencies [ecf90b2]
- Updated dependencies [90ff10a]
- Updated dependencies [2bbebf5]
- Updated dependencies [369bcbe]
- Updated dependencies [3bd28e2]
- Updated dependencies [9347c1f]
- Updated dependencies [c164186]
- Updated dependencies [e7344f0]
- Updated dependencies [4d7e740]
- Updated dependencies [de091b5]
- Updated dependencies [6aa3188]
- Updated dependencies [ae7a35a]
- Updated dependencies [cf55914]
- Updated dependencies [17bd318]
- Updated dependencies [681868c]
- Updated dependencies [2274894]
- Updated dependencies [e462186]
- Updated dependencies [b5853da]
- Updated dependencies [4ac9319]
- Updated dependencies [560b724]
- Updated dependencies [16c5473]
- Updated dependencies [b276d44]
- Updated dependencies [3f86dc5]
- Updated dependencies [172b4cf]
- Updated dependencies [67c98f6]
- Updated dependencies [b98fbc2]
- Updated dependencies [e7f69db]
- Updated dependencies [84156c7]
- Updated dependencies [e0f17a3]
- Updated dependencies [0bf85ea]
- Updated dependencies [1df29df]
- Updated dependencies [8a44ce7]
- Updated dependencies [ca753c0]
- Updated dependencies [8ecbe0f]
- Updated dependencies [6a4aec7]
- Updated dependencies [e4471e6]
- Updated dependencies [e8fcf55]
- Updated dependencies [8d1f7ab]
- Updated dependencies [cfc3bcf]
- Updated dependencies [dd1b803]
- Updated dependencies [03d6cb0]
- Updated dependencies [9e7824a]
- Updated dependencies [08c8484]
- Updated dependencies [93cfc3f]
- Updated dependencies [6ac33a5]
- Updated dependencies [443b2f4]
- Updated dependencies [7e7fab7]
- Updated dependencies [b09ce67]
- Updated dependencies [4df101c]
- Updated dependencies [6a6a17b]
- Updated dependencies [733822c]
- Updated dependencies [a91d12a]
- Updated dependencies [bea6d2e]
- Updated dependencies [f415bcf]
- Updated dependencies [5f9d7d7]
- Updated dependencies [31d281d]
- Updated dependencies [569d4d2]
- Updated dependencies [9e9bb46]
- Updated dependencies [0d7ed5a]
- Updated dependencies [2aa25ef]
- Updated dependencies [0e1afe8]
- Updated dependencies [288611e]
- Updated dependencies [dfd8e39]
- Updated dependencies [28ad7e4]
- Updated dependencies [e6b7d8c]
- Updated dependencies [40b315b]
- Updated dependencies [f2c7eef]
- Updated dependencies [7e36a3c]
- Updated dependencies [5a6267f]
- Updated dependencies [0bbe400]
- Updated dependencies [862b6ce]
- Updated dependencies [80153f5]
- Updated dependencies [26daf0b]
- Updated dependencies [826f327]
- Updated dependencies [7e5246d]
- Updated dependencies [b810ddb]
- Updated dependencies [7dc45eb]
- Updated dependencies [17e4f52]
- Updated dependencies [dcd3bce]
- Updated dependencies [2d91c9a]
- Updated dependencies [b285508]
- Updated dependencies [2c31070]
- Updated dependencies [7db1332]
- Updated dependencies [aeb0557]
- Updated dependencies [1c1b8c8]
- Updated dependencies [05077d4]
- Updated dependencies [ba5927f]
- Updated dependencies [75b2169]
- Updated dependencies [de8c973]
- Updated dependencies [65352b7]
- Updated dependencies [e956924]
- Updated dependencies [2304b16]
- Updated dependencies [c7ad16f]
- Updated dependencies [48efe91]
- Updated dependencies [fb38607]
- Updated dependencies [dc07593]
- Updated dependencies [e967cbd]
- Updated dependencies [8255a51]
- Updated dependencies [d1c01ff]
- Updated dependencies [9e1689f]
- Updated dependencies [b057434]
- Updated dependencies [5f392f0]
- Updated dependencies [a362e0e]
- Updated dependencies [f26fb8e]
- Updated dependencies [0da638c]
- Updated dependencies [041d9fd]
- Updated dependencies [b8ec127]
- Updated dependencies [e81c4e5]
- Updated dependencies [28f9277]
- Updated dependencies [929d9e3]
- Updated dependencies [8a5240a]
- Updated dependencies [c1d54db]
- Updated dependencies [c7af6bd]
- Updated dependencies [1f0b565]
- Updated dependencies [23aa83c]
- Updated dependencies [357f499]
- Updated dependencies [80aef80]
- Updated dependencies [65ad77d]
- Updated dependencies [a61ae59]
- Updated dependencies [fb59fb5]
- Updated dependencies [a54ecaa]
- Updated dependencies [854639b]
- Updated dependencies [44c917a]
- Updated dependencies [613d35a]
- Updated dependencies [e08c8b0]
- Updated dependencies [0ee32ed]
- Updated dependencies [58b36fa]
- Updated dependencies [4792049]
- Updated dependencies [53ec0b1]
- Updated dependencies [0a56d3b]
- Updated dependencies [f8e5790]
- Updated dependencies [d2c1d19]
- Updated dependencies [681871e]
- Updated dependencies [54e8234]
- Updated dependencies [d127f9b]
- Updated dependencies [4bbf766]
- Updated dependencies [c17b494]
- Updated dependencies [d414e2b]
- Updated dependencies [af98a04]
- Updated dependencies [43cbe14]
- Updated dependencies [c86d351]
- Updated dependencies [6e3e546]
- Updated dependencies [c4d1759]
- Updated dependencies [f7a9740]
- Updated dependencies [96451ec]
- Updated dependencies [9cdffbe]
- Updated dependencies [331a1a2]
- Updated dependencies [9788f1e]
- Updated dependencies [3cf6449]
- Updated dependencies [3cf6449]
- Updated dependencies [2bd53f1]
- Updated dependencies [5f9f846]
- Updated dependencies [5d527f7]
- Updated dependencies [5bf2330]
- Updated dependencies [9165d5c]
- Updated dependencies [d9e1587]
- Updated dependencies [07150b3]
- Updated dependencies [143c715]
- Updated dependencies [fb2bccf]
- Updated dependencies [d2badf7]
- Updated dependencies [d64bcb6]
- Updated dependencies [d4f5232]
- Updated dependencies [396eae3]
- Updated dependencies [ecdfc94]
- Updated dependencies [f04be62]
- Updated dependencies [de1a611]
- Updated dependencies [4fba503]
- Updated dependencies [db76982]
- Updated dependencies [5cf58eb]
- Updated dependencies [66e266c]
- Updated dependencies [3b1dab9]
- Updated dependencies [7607076]
- Updated dependencies [1555ed4]
- Updated dependencies [776d64c]
- Updated dependencies [03b19d9]
- Updated dependencies [6154165]
- Updated dependencies [199002b]
- Updated dependencies [ab450f4]
- Updated dependencies [21ab410]
- Updated dependencies [025588a]
- Updated dependencies [a49e8ae]
- Updated dependencies [f3e3d59]
- Updated dependencies [9bd4344]
- Updated dependencies [51efbf1]
- Updated dependencies [9c44eed]
- Updated dependencies [bbca441]
- Updated dependencies [7cd5874]
- Updated dependencies [3cb84d0]
- Updated dependencies [119a02b]
- Updated dependencies [eea8787]
- Updated dependencies [7887077]
- Updated dependencies [29dd1a6]
  - @objectstack/spec@17.5.0

## 17.4.0

### Minor Changes

- 098cbb7: `validateExpression` now refuses a non-string expression `source` through `errors[]`, instead of throwing a raw `TypeError` that wiped out the caller's located reporting.
  
  `validateExpression(role, input)` accepts `string | { dialect?, source? }`, and read the envelope's `source` unguarded — `if (!source.trim())`. `ExprInput` declares `source?: string`, but every production call site casts, because the value comes out of **metadata**, where a declaration is a claim about stored data and not a guarantee about it. An envelope whose `source` was present and not a string therefore threw `TypeError: source.trim is not a function` out of a validator whose own docblock promises it never throws.
  
  **The defect was not "it throws" — it was that it threw the wrong kind and bypassed a whole located-reporting contract.** `AutomationEngine.validateFlowExpressions` collects located findings and throws one assembled error naming the flow, the node, the slot and the source (ADR-0032 §1d); `@objectstack/lint`'s stack walk attributes every finding to the hook, sharing rule, action or field it came from. An exception raised *inside* the shared validator skipped both, so the author was handed an internal message naming none of them. Measured before the fix, on a stack whose `hooks[].condition` was `{ source: { nested: 1 } }`: the whole `objectstack validate` run died on `source.trim is not a function`. After: one located `error` reading ``hook 'gate_hook' (lead) condition``.
  
  The guard sits at `toSource`, the entry `validateExpression` and `inferExpressionType` share — **once**, not in each caller's own `try`/`catch`, which is the tolerant-consumer shape Prime Directive #12 forbids. `validateExpression` returns `ok: false` with one `ExprValidationError` naming what was found and both authorable forms; `inferExpressionType` answers `'unknown'`, its existing "cannot prove a type".
  
  **No exported symbol or signature moves** — measured by diffing the built `dist/index.d.ts` before and after: 39 exported declarations on both sides, and `validateExpression`'s declaration byte-identical. What changes is behaviour at a published entry, which is why this is `minor` rather than `patch`: an input that previously produced **no verdict at all** now produces a rejection.
  
  **What does not change.** Absent, `null`, empty and whitespace-only sources still read as "not authored" (`ok: true`), an `{ ast }` envelope carrying no `source` is still admitted (its admission is `ExpressionSchema`'s rule, not this entry's), and a malformed *string* still gets its own diagnostic — the brace trap, the dialect mismatch, the unknown function — never the shape refusal. No input that previously returned `ok: true` now returns `ok: false`, and none that returned `ok: false` now returns `ok: true`.
  
  A caller that relied on catching the `TypeError` would need to read `result.ok` instead. None does: all nine production call sites (`@objectstack/lint` ×4, its docs gate ×2, `@objectstack/service-automation` ×3) read `.errors`/`.warnings` directly, and the one call site inside a `try` (`@objectstack/mcp`'s `validate_expression` tool) has a handler-level catch that degrades to an error result and declares its `expression` parameter `z.string()`.

### Patch Changes

- 86c75f4: `firstUndeclaredReference` now documents the side of its contract it was silent about: it can false-NEGATIVE, and a `null` is "nothing was reported", not "every reference is rooted".
  
  The existing sentence — "Acts ONLY on cel-js's `Unknown variable: X` fault, so it cannot false-positive on arithmetic/comparison overloads" — is true, and stays. What it never said is what that narrowing costs. cel-js's checker returns exactly ONE error, so when the first one is of another class every undeclared reference behind it in the same source goes unjudged and the helper answers `null` — the same value that means the source is clean. A contract that declares only which error it cannot make reads as making neither.
  
  No behaviour changes. This is the contract text, and it ships: the amended block is JSDoc on a published export, so it is emitted into `@objectstack/formula`'s `dist/index.d.ts` and `dist/index.d.mts` (measured — the declaration file grew 53.45 KB to 55.99 KB) and is what a consumer reads on hover.
  
  What the amendment adds, all of it measured rather than reasoned:
  
  - **The masking is positional, not name-keyed.** The masked name is not the one that triggered the first error, so excluding the trigger's own name does not reach it. `data == 'x' && status == 'q'` answers `null`; the same two names in the other order answer `"status"`.
  - **`celEngine.compile()` is not a gate against it.** `compile` type-checks in the permissive environment, where every unlisted name is `dyn`. The strict environment here declares `SCOPE_ROOTS` as `map`, so a root — or an object field sharing one of those names (`data`, `config`, `result`, `item`, `event`, `input`, `user`, …) — used as the operand of an operator with no `map` overload faults HERE and nowhere else. A caller that only reaches the helper on a clean compile is therefore not protected by its own gate.
  - **The CEL type-name class is the same shape.** `type == 'grid'` is already pinned as a blind spot in `@objectstack/lint`'s `visibility-bare-identifier` suite, but pinned per NAME; the masking it causes is source-wide.
  - **What closing it would take, and why that is not this change.** Widening the regex onto the overload message is the false positive the narrowing buys off (`type(record.x) == string` is legitimate CEL). Reporting past the first error needs a re-check loop over a neutralised source, or a checker entry returning more than one error — cel-js 8.0.0 has neither; its `TypeCheckResult` carries a single `error`. Both change what every consuming rule reports, so the oracle's shape is a design decision.
  
  `@objectstack/lint` carries a second comment-only correction, to `flow-variable-scope`'s account of the same oracle. Its "known, deliberate blind spot" note bounded the under-report to a flow variable named after a `SCOPE_ROOTS` member; measured, the bound does not hold — such a name in an operand position terminates the discovery loop on iteration 0 and every shadow in that source is lost, whatever it is named. That block sits on an internal function, so unlike the `formula` half it reaches no published declaration file; the entry is here because the package is touched and published.
- Updated dependencies [fe0d9a4]
- Updated dependencies [ecd2158]
- Updated dependencies [f2b5e46]
- Updated dependencies [ed7243d]
- Updated dependencies [6ba0db4]
- Updated dependencies [625b0c3]
- Updated dependencies [233222e]
- Updated dependencies [07f40e5]
- Updated dependencies [ceb4877]
- Updated dependencies [e9fcd6b]
- Updated dependencies [90e7e6d]
- Updated dependencies [2bdabe6]
- Updated dependencies [ca326b5]
- Updated dependencies [8f404a5]
- Updated dependencies [68437d4]
- Updated dependencies [abb140c]
- Updated dependencies [8333a6c]
- Updated dependencies [3e3ecb0]
- Updated dependencies [3030369]
- Updated dependencies [d5d8d50]
- Updated dependencies [e08892d]
- Updated dependencies [ae05f2e]
- Updated dependencies [b548e43]
- Updated dependencies [c463d03]
- Updated dependencies [64bd6a3]
- Updated dependencies [13c48c2]
- Updated dependencies [132742f]
- Updated dependencies [85a2459]
- Updated dependencies [50dc214]
- Updated dependencies [e89fa92]
- Updated dependencies [e9fcd6b]
- Updated dependencies [8976ea1]
- Updated dependencies [56fe8c2]
- Updated dependencies [acabd24]
- Updated dependencies [ab50c8f]
- Updated dependencies [6491463]
- Updated dependencies [89cf4d6]
- Updated dependencies [21c5dcb]
- Updated dependencies [6d4d5d3]
- Updated dependencies [ed5d557]
- Updated dependencies [bca21f7]
- Updated dependencies [e9fcd6b]
- Updated dependencies [1a7a7c9]
- Updated dependencies [e9fcd6b]
- Updated dependencies [ef3a138]
- Updated dependencies [68d5dfd]
- Updated dependencies [3e21cf0]
- Updated dependencies [4cfc93b]
- Updated dependencies [efd6b43]
- Updated dependencies [859ded3]
- Updated dependencies [fa125f3]
- Updated dependencies [74628d9]
- Updated dependencies [a646120]
- Updated dependencies [6f1ce7d]
- Updated dependencies [7778115]
- Updated dependencies [2c753fe]
- Updated dependencies [52804cd]
- Updated dependencies [3f89967]
- Updated dependencies [53cf263]
- Updated dependencies [21aabbc]
- Updated dependencies [9c270bb]
- Updated dependencies [76c8c5a]
- Updated dependencies [a84e1ce]
- Updated dependencies [bf1054a]
- Updated dependencies [d8d2776]
- Updated dependencies [222dc0f]
- Updated dependencies [e9fcd6b]
- Updated dependencies [32c917d]
- Updated dependencies [f9a3c32]
- Updated dependencies [f502898]
- Updated dependencies [af7edfe]
- Updated dependencies [b60f48b]
- Updated dependencies [c78c918]
- Updated dependencies [cf9bda4]
- Updated dependencies [784cb92]
- Updated dependencies [7629f4d]
- Updated dependencies [51df9fd]
- Updated dependencies [a7da4de]
- Updated dependencies [de0bcdd]
- Updated dependencies [70f7d6d]
- Updated dependencies [c677cda]
- Updated dependencies [554a160]
- Updated dependencies [f7da71e]
- Updated dependencies [7f745c3]
- Updated dependencies [5eb24f8]
- Updated dependencies [2a3decc]
- Updated dependencies [cc00df2]
- Updated dependencies [f4e6adf]
- Updated dependencies [ee4a59b]
- Updated dependencies [4db3c61]
- Updated dependencies [5ca314a]
- Updated dependencies [e0af1a8]
- Updated dependencies [414c1fc]
- Updated dependencies [22c0279]
- Updated dependencies [0db2947]
- Updated dependencies [92b5d7f]
- Updated dependencies [613bfbd]
- Updated dependencies [abae16a]
- Updated dependencies [094b8fd]
- Updated dependencies [c7aca0d]
- Updated dependencies [c1d8f98]
- Updated dependencies [8e0b297]
- Updated dependencies [5f7fa1d]
- Updated dependencies [87f0ccc]
- Updated dependencies [aedbaef]
- Updated dependencies [c5d6803]
- Updated dependencies [10d05bb]
- Updated dependencies [69602e5]
- Updated dependencies [c3ce76c]
- Updated dependencies [7936b29]
- Updated dependencies [46803fa]
- Updated dependencies [c2a336c]
- Updated dependencies [9f890d3]
- Updated dependencies [0bb2318]
- Updated dependencies [f7db8f4]
- Updated dependencies [1ecee3e]
- Updated dependencies [9408b7f]
- Updated dependencies [e9fcd6b]
- Updated dependencies [9bcd9be]
- Updated dependencies [b398ad2]
- Updated dependencies [99261a7]
- Updated dependencies [81b426f]
- Updated dependencies [001af1c]
- Updated dependencies [fb77aa5]
- Updated dependencies [581d8f8]
- Updated dependencies [f81afe3]
- Updated dependencies [40a44b9]
- Updated dependencies [7a7fb03]
- Updated dependencies [8fd246d]
  - @objectstack/spec@17.4.0

## 17.3.0

### Minor Changes

- 4a4a35d: feat(formula): `matchesFilter` resolves the `addDays` offset of a `{ $field }` reference
  
  A reference carrying `addDays` — an integer literal or a nested `{ $field }` reference to a
  numeric column (dot-paths walked, as for `$field`) — resolves to the referenced value
  shifted by that many whole days, in the shape it arrived in: a `YYYY-MM-DD` calendar day
  stays a calendar day (so a `$lte` still covers the whole shifted day), an ISO instant keeps
  its time of day, a `Date` stays a `Date`. A NULL offset contributes zero days; a NULL
  referenced column — or a value that cannot be read as a date, or an offset that is not a
  number — makes the comparison false for every operator, `$ne` included, so `$not` re-admits
  the row. A fractional offset value is truncated toward zero, the same reading the SQL
  dialects apply. Pinned against the same rows the SQL drivers' conformance corpus carries.
- 038f333: feat(lint,formula): refuse a visibility predicate that calls a function the CEL environment does not register (#13594)
  
  An accept-set narrowing at `objectstack validate` and at the runtime publish
  door, ruled by the maintainer on 2026-08-31 (director batch #21) on a censused
  premise.
  
  **The hole.** `validate-visibility-predicates` — the gate that judges
  `visibleWhen` on view form sections/fields and page components — was
  deliberately parse-only. So a predicate that parses perfectly and calls a
  function that does not exist passed CLEAN, measured side by side with two
  controls that fired:
  
  ```text
  source                       lint gate (before)   validateExpression
  totallyBogusFn(1,2)          CLEAN                ok=false
  record.x.nosuchmethod('a')   CLEAN                ok=false
  country === "USA"            syntax               ok=false   <- control
  status == 'active'           bare-identifier      ok=true    <- control
  ```
  
  The runtime fault it hides is the worst-shaped one the platform has: on a view
  or page surface it falls OPEN (the element renders unconditionally, identical
  to carrying no predicate at all), and on an action surface — evaluated with
  `throwOnError: true` — it falls CLOSED, so the action disappears for every
  user *including one who holds the grant*, behind a single deduped
  `console.warn` (objectui#4421). A plausible-looking function name that does not
  exist is exactly what a generator invents.
  
  **What changed.**
  
  - `@objectstack/formula` publishes `firstUnknownFunctionCall(source)` — the
    function-EXISTENCE verdict, isolated from everything else cel-js's `check()`
    has an opinion about. The oracle is the evaluation environment's own
    registration set, read through the same `buildEnv` seam `celEngine.compile`
    and `celEngine.evaluate` build with — never the advertised
    `CEL_STDLIB_FUNCTIONS` catalog, which lists 35 of the 72 registered names and
    would have refused 37 functions that resolve and evaluate today (`type`,
    `map`, `filter`, `split`, `getFullYear`, `json`, …).
  - `@objectstack/lint` gains `visibility-predicate-unknown-function`
    (**error**), covering both call forms — global (`totallyBogusFn(1,2)`) and
    receiver/member (`record.x.nosuchmethod('a')`). The message quotes the
    engine's own `found no matching overload for '…'` verbatim so publish time
    and run time read as one system, and offers **no** "did you mean" suggestion:
    nearest-name matching over the function namespace was measured to answer
    `min` for `can`.
  
  **Scoped supersession, not a widening.** The module's parse-only ruling stands
  for everything except function existence. A registered name called with wrong
  arguments (`upper(1, 2)`), a registered name called in the wrong position
  (bare `split('a,b')`), the CEL-type blind spot (`type == 'grid'`) and every
  operator-overload fault (`1 + 'a'`) are all still unreported — `type(record.x)
  == string` and every other legal `dyn` predicate is untouched. Refusing an
  unregistered call cannot be a false positive: the validation and runtime
  environments are the same builder (53 probes, 0 divergence), so the call this
  refuses is a call that would have faulted.
  
  **Migration.** A refused predicate names a function that does not exist and
  never evaluated — replace it with an advertised callable, or precompute the
  value into a formula field on the object and test that field. The census found
  **0** host-registered extra CEL functions across the reachable corpus
  (objectstack `packages/`/`examples/`/`apps/`, objectui, one shipped host app),
  with a firing positive control, and this repo's `examples/**` and `apps/**`
  sweep produces **0** new refusals. `cloud`, `objectos` and published
  third-party apps were NOT MEASURED — if a host in one of those registers extra
  CEL functions, its predicates are refused; that gap was declared before the
  ruling and accepted with it.

### Patch Changes

- 713f83f: fix(formula): fail closed on a null MEMBER of a resolved membership array in the CEL pushdown (#13496)
  
  `compileCelToFilter` already fails closed when a `current_user.*` variable
  resolves to `undefined`/`null` — the module's docblock calls it "the no active
  org fail-closed path" and it is pinned for the SCALAR case. `lowerMembership`
  did not apply the same discipline one level in: it checked only
  `Array.isArray(value)` and emitted the list verbatim, so a null MEMBER of a
  resolved membership array went straight into a security `$in`. The one shape
  that IS a permission predicate was the one shape that did not fail closed.
  
  `lowerMembership` now refuses a `null`/`undefined` member of a **variable-resolved**
  membership array with the same `unresolved-variable` reason the scalar path
  uses, which the RLS path already turns into the deny sentinel.
  
  Maintainer ruling, 2026-08-31 (quoted unchanged): 「membership 数组中的 null
  **成员**触发与 null 标量同款处置——`unresolved-variable` / deny sentinel,⛔ 不
  strip、不静默清洗。」
  
  **Why refuse rather than strip.** Stripping the unresolved member is safe in
  POSITIVE polarity only. `not in` is a supported, pinned member of the pushdown
  subset (`!(x in y)` lowers to `$not` wrapping `$in`), and `$in: []` matches
  nothing on every backend — so `$not { $in: [] }` matches the WHOLE table.
  Stripping therefore inverts into fail-OPEN exactly where the predicate is a
  blocklist, and it silently deletes a blocklist entry in the mixed
  `['u1', null]` case. Refusing needs no polarity awareness at all: it throws
  before any `$not` wrapper is built. Both polarities are pinned.
  
  **No shipped behaviour changes.** No first-party provider puts a null into a
  membership array — `resolve-authz-context.ts` filters non-strings out of
  `org_user_ids`, and the kernel spec declares `org_user_ids: z.array(z.string())`
  — so the refused shape was never a declared-valid input. This makes the
  implementation match the declaration rather than narrowing it. A fully resolved
  list, an empty list (`$in: []`, a legitimate declared predicate) and the
  authoring-time `isPushdownableCel` shape gate are all unchanged and pinned so.
  
  Out of scope, deliberately: an AUTHORED literal null inside a list
  (`record.status in ['lost', null]`) is a declared predicate, not an unresolved
  variable, and what such a filter should select is a separate open question. It
  is untouched, with a pin recording that.
- 77d4b3c: Pin `CEL_STDLIB_FUNCTIONS` to the real CEL `Environment` as a declared subset
  
  The exported catalog advertises 35 function names while the evaluation
  environment resolves 72, and nothing asserted the relationship between them. A
  new drift pin (`cel-stdlib-drift.test.ts`) reads the authoritative environment
  through `Environment.getDefinitions()` and holds three directions: every
  advertised name is registered **and bare-callable**; every bare-callable
  function `registerStdLib` adds is advertised; and the bare-callable built-ins
  deliberately withheld (`bytes`, `dyn`, `type`, `uint`) are exactly a declared
  list, so a cel-js upgrade cannot add one unnoticed.
  
  The catalog's contents are unchanged. Its docblock now records the measured
  decomposition of the 72 and states the membership rule that makes the gap
  deliberate rather than stale: 33 of the 72 are callable only on a receiver
  (`s.split(',')`), and every consumer spends an entry as a bare call.
- 1d8ad0f: fix(formula): a stdlib function written as a method gets the bare call shape, not the dialect (#14203)
  
  `validateExpression` refused `record.name.upper()` correctly and then handed the
  author the generic dialect trailer — "`predicate`s are bare CEL (e.g.
  `record.rating >= 4`)" — advice that cannot succeed on a source that already IS
  bare CEL and parses fine. The third instance of the same defect family as the
  `bounds` class (#7073) and the unknown-name class (#13821), and the one neither
  of them could cover: #13821's arm fires only when the name is ABSENT from
  `CEL_STDLIB_FUNCTIONS`, and `upper` is present, so this class had no
  prescription at all. The name is right; the call SHAPE is wrong.
  
  It is a high-frequency AI-author mistake, not an exotic one: method-call syntax
  is what almost every other language uses for string operations, so a generator
  that knows `upper` exists reaches for `record.name.upper()` before
  `upper(record.name)`. The remedy is one sentence and it is mechanical — the
  correct spelling is derivable from the fault itself:
  
  ```
  invalid CEL predicate: found no matching overload for 'dyn.upper()'
  
  >    1 | record.name.upper()
           ^ — `upper` is callable bare, not as a method — a CALL-SHAPE fault, not
  a dialect mistake, so re-spelling the expression will not fix it. Write
  `upper(record.name)` instead. The callable names this platform advertises for
  authoring (the `functions` list `introspectScope` returns,
  `CEL_STDLIB_FUNCTIONS`) take their subject as an argument; only cel-js's own
  receiver methods (`record.name.split(',')`) are written after a dot.
  ```
  
  The spelling is assembled from the SOURCE, because cel-js's message names the
  receiver's TYPE (`dyn.upper()`) and never the author's expression. When the
  receiver is not a plain dotted chain (`record.tags[0].upper()`,
  `(a + b).upper()`, `'lit'.upper()`) the message names the call shape —
  `upper(…)` with the receiver as its first argument — rather than inventing a
  spelling it cannot derive.
  
  The arm is keyed on membership of the bare-callable catalog plus the
  environment's own record of the receiver form, never on the call shape alone.
  Two classes therefore keep exactly the behaviour they had:
  
  - the 33 receiver-only names cel-js registers (`split`, `map`, `getFullYear`)
    are correct ONLY after a dot — `record.name.split(',')` type-checks and never
    reaches this arm;
  - the seven advertised names registered BOTH ways (`contains`, `endsWith`,
    `matches`, `size`, `startsWith`, `string`, `trim`) keep the existing trailer
    when a receiver call of them faults, because the fault there is the arguments
    (`record.name.contains()`), and a bare rewrite would fault just as hard.
  
  No change to `CEL_STDLIB_FUNCTIONS`, to the registered environment, or to what
  `validateExpression` accepts: the receiver call was refused before this change
  and is refused after it. Only the sentence the author is told to act on changes.
- 9738c35: fix(formula): an unknown-function refusal names the function and points at the callable set (#13821)
  
  `validateExpression` refused an unknown CEL function correctly and then handed
  the author a prescription that could not succeed: "`predicate`s are bare CEL
  (e.g. `record.rating >= 4`)" — advice to write bare CEL, on a source that
  already is bare CEL and parses fine. An unknown-function fault is graded `type`
  by the engine's own `check()`, so it fell through `bracesHint` (null, no brace)
  and out to that generic dialect trailer.
  
  This is the second leg of the repair #7073 / PR #7209 made for the `bounds`
  class, for the same reason `boundsHint`'s doc-comment gives: an author who obeys
  the last sentence they were given — an LLM author above all — rewrites the
  dialect, learns nothing, and comes back with the same unresolvable name. The
  last sentence pointed at the one thing that was already correct.
  
  The `type` class now gets its own prescription, which **names the function that
  did not resolve** and points at the callable set `introspectScope` publishes:
  
  ```
  invalid CEL predicate: found no matching overload for 'dyn.nosuchmethod(string)'
  
  >    1 | record.x.nosuchmethod('a')
           ^ — `nosuchmethod` is not a callable name here — a NAME fault, not a
  dialect mistake, so re-spelling the expression will not fix it. The callable
  names this platform advertises for authoring are the `functions` list
  `introspectScope` returns (`CEL_STDLIB_FUNCTIONS`) — pick one of those, or
  precompute the value in a stored field and reference that field instead.
  ```
  
  The front half is unchanged: it is cel-js's own vocabulary and matches the
  runtime fault exactly. Only the trailer after the dash is new. `CEL_STDLIB_FUNCTIONS`
  itself is untouched, and the message names no member count — what the catalog
  contains is being adjudicated separately, and a sentence asserting a size would
  be falsified by that ruling.
  
  **The did-you-mean suggestion is thresholded, and the threshold is the point.**
  Against this catalog the shared `nearestName` budget answers
  `nearestName('can', CEL_STDLIB_FUNCTIONS)` with `'min'` — two edits on a
  three-character name, a jump from a permission verb to a numeric function. That
  suggestion is worse than silence: an author who takes it writes
  `min(object, verb)`. This class therefore narrows locally to at most one edit per
  three characters of the longer name, keeping the case that makes suggesting
  worthwhile (`isBlnk` → `isBlank`) and refusing the measured hazard (`can` → no
  suggestion). Both cases are pinned. The shared `nearestName` budget is unchanged,
  so field-name suggestions are unaffected.
  
  Message-only. The refusal fires on exactly the same inputs it did before — no
  rule id, severity, match set or gate behaviour changed. Faults in the `type`
  class that name no unresolvable call keep the existing trailer: an operator or
  ternary mismatch (`1 + 'a'`), and a real function handed arguments no overload
  accepts (`upper(1, 2)`, which produces the same cel-js message shape) — calling
  `upper` "not a callable name" would replace a useless sentence with a false one.
- Updated dependencies [809d417]
- Updated dependencies [387e231]
- Updated dependencies [f794e4e]
- Updated dependencies [cae2169]
- Updated dependencies [b812a54]
- Updated dependencies [2d4fa75]
- Updated dependencies [0e4e51b]
- Updated dependencies [e84bbf6]
- Updated dependencies [effae80]
- Updated dependencies [d62f990]
- Updated dependencies [c45d8e6]
- Updated dependencies [2e3e8c7]
- Updated dependencies [e621291]
- Updated dependencies [40a93b5]
- Updated dependencies [d5b330d]
- Updated dependencies [dda969c]
- Updated dependencies [1f45690]
- Updated dependencies [277948f]
- Updated dependencies [8bdd955]
- Updated dependencies [f3bbbef]
- Updated dependencies [4f24e9d]
- Updated dependencies [474242f]
- Updated dependencies [63cd487]
- Updated dependencies [bd4aa4e]
- Updated dependencies [803eaab]
- Updated dependencies [f8e8f03]
- Updated dependencies [eae824e]
- Updated dependencies [f6fa22c]
- Updated dependencies [8a483b3]
- Updated dependencies [97bcd99]
- Updated dependencies [df59de0]
- Updated dependencies [96e25a8]
- Updated dependencies [f75a38a]
- Updated dependencies [7a25e7d]
- Updated dependencies [1fa05a6]
- Updated dependencies [c85a265]
- Updated dependencies [dcb10a5]
- Updated dependencies [773a999]
- Updated dependencies [35dffea]
- Updated dependencies [776a098]
- Updated dependencies [5060877]
- Updated dependencies [4f6325d]
- Updated dependencies [52954c0]
- Updated dependencies [2aa8456]
- Updated dependencies [93809a3]
- Updated dependencies [7c0d0c3]
- Updated dependencies [daae7aa]
- Updated dependencies [8dc22d6]
- Updated dependencies [279431e]
- Updated dependencies [948dd6b]
- Updated dependencies [3b4c56c]
- Updated dependencies [ae8edd2]
- Updated dependencies [e25403c]
- Updated dependencies [64baa68]
- Updated dependencies [9fa70d7]
- Updated dependencies [09db64a]
- Updated dependencies [92916e7]
- Updated dependencies [a84f3ea]
- Updated dependencies [f2eaae8]
- Updated dependencies [c09451b]
- Updated dependencies [ba64877]
- Updated dependencies [7345308]
- Updated dependencies [79b6a22]
- Updated dependencies [30d96ab]
- Updated dependencies [f658793]
- Updated dependencies [c95ad19]
- Updated dependencies [e58ea8b]
- Updated dependencies [4a17645]
- Updated dependencies [3795c5f]
- Updated dependencies [8ab926b]
- Updated dependencies [7317cf2]
- Updated dependencies [e25e839]
- Updated dependencies [5997207]
- Updated dependencies [8b13cc8]
- Updated dependencies [4a4a35d]
- Updated dependencies [86e765a]
- Updated dependencies [1d7e76a]
- Updated dependencies [53dc739]
- Updated dependencies [fd289be]
- Updated dependencies [03bf7b1]
- Updated dependencies [f90e820]
- Updated dependencies [18d816a]
- Updated dependencies [e8bd715]
- Updated dependencies [b91c351]
- Updated dependencies [a28a3c0]
- Updated dependencies [daeaaf9]
- Updated dependencies [c459da6]
- Updated dependencies [e914733]
- Updated dependencies [f887e52]
- Updated dependencies [881f8d8]
- Updated dependencies [3bfa1e6]
- Updated dependencies [901355c]
- Updated dependencies [34ce8e7]
- Updated dependencies [33681ea]
- Updated dependencies [4635f3e]
- Updated dependencies [ee3595c]
- Updated dependencies [b2eab95]
- Updated dependencies [93940d4]
- Updated dependencies [3a04b01]
- Updated dependencies [45b9051]
- Updated dependencies [b9e9227]
- Updated dependencies [d395692]
- Updated dependencies [5894d30]
- Updated dependencies [a3765f6]
- Updated dependencies [e22158f]
- Updated dependencies [7404925]
- Updated dependencies [0c2334f]
- Updated dependencies [778c59f]
- Updated dependencies [d2619fd]
- Updated dependencies [6acb11a]
- Updated dependencies [33c5fd3]
- Updated dependencies [20b0fdb]
- Updated dependencies [905019b]
- Updated dependencies [a286411]
- Updated dependencies [98c0d33]
- Updated dependencies [368a82e]
- Updated dependencies [a3d5724]
- Updated dependencies [93ea19b]
- Updated dependencies [9ee2dcf]
- Updated dependencies [8cb96ec]
- Updated dependencies [8f10a79]
- Updated dependencies [6269a55]
- Updated dependencies [0fb8760]
- Updated dependencies [e5ce2ed]
- Updated dependencies [be21955]
- Updated dependencies [bc56e18]
- Updated dependencies [be21955]
- Updated dependencies [a9ee989]
- Updated dependencies [4d0d944]
- Updated dependencies [15d58db]
- Updated dependencies [d63b014]
- Updated dependencies [9abe4e4]
- Updated dependencies [2cc7122]
- Updated dependencies [50d6c92]
- Updated dependencies [9e0ba21]
- Updated dependencies [311433f]
- Updated dependencies [3e5ad08]
- Updated dependencies [9abe4e4]
- Updated dependencies [b7131f3]
- Updated dependencies [e5812fa]
- Updated dependencies [7085f90]
- Updated dependencies [dee4dd4]
- Updated dependencies [ce7e497]
- Updated dependencies [51ecb2f]
- Updated dependencies [9086761]
- Updated dependencies [42a117b]
- Updated dependencies [1401ae7]
- Updated dependencies [4297fe7]
- Updated dependencies [e398863]
- Updated dependencies [d16df74]
- Updated dependencies [f11fc61]
- Updated dependencies [e808890]
- Updated dependencies [8f79379]
- Updated dependencies [e6ca40e]
- Updated dependencies [0c77ea4]
- Updated dependencies [52954c0]
- Updated dependencies [89eb997]
- Updated dependencies [aa5994e]
- Updated dependencies [be93457]
- Updated dependencies [a65db76]
- Updated dependencies [15eb2c9]
- Updated dependencies [5691b07]
- Updated dependencies [2a6122b]
- Updated dependencies [225e769]
- Updated dependencies [8af88dd]
- Updated dependencies [fb5fbb8]
- Updated dependencies [d7b3963]
- Updated dependencies [b72db01]
- Updated dependencies [dce5cd4]
- Updated dependencies [177ebdc]
- Updated dependencies [8d237b4]
- Updated dependencies [2d2e6f0]
- Updated dependencies [2d8dd8d]
- Updated dependencies [22d573e]
- Updated dependencies [b5a2398]
- Updated dependencies [348860c]
- Updated dependencies [5383fa6]
- Updated dependencies [5b3ff63]
- Updated dependencies [1a6a19c]
- Updated dependencies [527e050]
- Updated dependencies [dd33bf9]
- Updated dependencies [4cb2a90]
- Updated dependencies [74a7804]
- Updated dependencies [53d3689]
- Updated dependencies [b3a63d3]
- Updated dependencies [033a34c]
- Updated dependencies [4d25d22]
- Updated dependencies [1ffee51]
- Updated dependencies [5ae4303]
- Updated dependencies [ece4dad]
- Updated dependencies [e9b377e]
- Updated dependencies [146f448]
- Updated dependencies [735f5c7]
- Updated dependencies [a7e18de]
- Updated dependencies [366f895]
- Updated dependencies [dc75ba8]
- Updated dependencies [cce0aa9]
- Updated dependencies [e764507]
- Updated dependencies [cff17af]
- Updated dependencies [39404f3]
- Updated dependencies [ca1965f]
- Updated dependencies [8619f95]
- Updated dependencies [b706af9]
- Updated dependencies [fc9ba76]
- Updated dependencies [0f94cc7]
- Updated dependencies [a11c1a5]
- Updated dependencies [71f9cd1]
- Updated dependencies [ee17d86]
- Updated dependencies [cdbd920]
- Updated dependencies [18c432e]
- Updated dependencies [3c418c4]
- Updated dependencies [fa8715a]
- Updated dependencies [a933ed7]
- Updated dependencies [b3ca463]
- Updated dependencies [a933ed7]
- Updated dependencies [0d4a6a8]
- Updated dependencies [518d5e5]
- Updated dependencies [6643ba1]
- Updated dependencies [eeba2ef]
- Updated dependencies [ec4c4d2]
- Updated dependencies [424f73c]
- Updated dependencies [cccbe51]
- Updated dependencies [a8d6b1d]
- Updated dependencies [e4a7695]
- Updated dependencies [87075b1]
- Updated dependencies [fc58a99]
- Updated dependencies [14cfc00]
- Updated dependencies [1c6f7b4]
- Updated dependencies [e854a53]
- Updated dependencies [dfebfc8]
- Updated dependencies [d028b37]
- Updated dependencies [122ef38]
- Updated dependencies [4a37870]
- Updated dependencies [428f9b2]
- Updated dependencies [aa7ff56]
- Updated dependencies [c41b42e]
- Updated dependencies [c4db311]
- Updated dependencies [750fff5]
- Updated dependencies [c19035e]
- Updated dependencies [ececf7a]
- Updated dependencies [d173125]
- Updated dependencies [8eeca27]
- Updated dependencies [8425c17]
- Updated dependencies [a5ef1d8]
- Updated dependencies [772d5de]
- Updated dependencies [ce80ec2]
- Updated dependencies [b372318]
- Updated dependencies [97a2263]
- Updated dependencies [29d0676]
- Updated dependencies [0169d49]
- Updated dependencies [6bd3231]
- Updated dependencies [d2b5ba8]
- Updated dependencies [b799ac5]
- Updated dependencies [8f74307]
- Updated dependencies [d23dc08]
- Updated dependencies [644ad50]
- Updated dependencies [0da7cd2]
- Updated dependencies [28a5c3e]
- Updated dependencies [4bc18e5]
  - @objectstack/spec@17.3.0

## 17.2.0

### Patch Changes

- Updated dependencies [6936d07]
- Updated dependencies [59eb04d]
- Updated dependencies [9f05b7d]
- Updated dependencies [7d2d112]
- Updated dependencies [5fa0d72]
- Updated dependencies [02b3b07]
- Updated dependencies [914c413]
- Updated dependencies [55809a0]
- Updated dependencies [52db1d1]
- Updated dependencies [5649efb]
- Updated dependencies [2306a76]
- Updated dependencies [e5ea701]
- Updated dependencies [a40dcc1]
- Updated dependencies [def0d3e]
- Updated dependencies [8d0bb79]
- Updated dependencies [5acb58d]
- Updated dependencies [2e3cf95]
- Updated dependencies [4c93387]
- Updated dependencies [a037f7c]
- Updated dependencies [3ee8ddf]
- Updated dependencies [16cef97]
- Updated dependencies [a79bd35]
- Updated dependencies [6ceaa4b]
- Updated dependencies [15ea214]
- Updated dependencies [de19489]
- Updated dependencies [c684d00]
- Updated dependencies [923c424]
- Updated dependencies [1ec36b7]
- Updated dependencies [5f2e54c]
- Updated dependencies [189373b]
- Updated dependencies [35ad101]
- Updated dependencies [ceb33a9]
- Updated dependencies [73d9795]
- Updated dependencies [8012960]
- Updated dependencies [f34f56b]
- Updated dependencies [f399618]
- Updated dependencies [75e9301]
- Updated dependencies [2810695]
  - @objectstack/spec@17.2.0

## 17.1.0

### Patch Changes

- Updated dependencies [56656aa]
- Updated dependencies [07e630e]
- Updated dependencies [2f65b1b]
- Updated dependencies [720ee95]
- Updated dependencies [f287435]
- Updated dependencies [9aa8890]
- Updated dependencies [7c9c1dd]
- Updated dependencies [75b7c24]
- Updated dependencies [d5552ca]
- Updated dependencies [d9813a9]
- Updated dependencies [8640fb2]
- Updated dependencies [2420641]
- Updated dependencies [2ad91c3]
- Updated dependencies [f57fb38]
- Updated dependencies [00777a0]
- Updated dependencies [d491625]
- Updated dependencies [420804d]
- Updated dependencies [716ac9b]
- Updated dependencies [62b1427]
- Updated dependencies [7ea1372]
- Updated dependencies [23abe27]
- Updated dependencies [985a9cd]
- Updated dependencies [a8189ae]
- Updated dependencies [26e70fb]
- Updated dependencies [42b05af]
- Updated dependencies [2b292ce]
- Updated dependencies [abcf853]
- Updated dependencies [8b9eba5]
- Updated dependencies [d575779]
- Updated dependencies [94f7ef8]
- Updated dependencies [c5ac5e4]
- Updated dependencies [a777944]
- Updated dependencies [dd88e1c]
- Updated dependencies [856527c]
- Updated dependencies [870f710]
- Updated dependencies [79c46da]
- Updated dependencies [7ff3975]
- Updated dependencies [29d055b]
- Updated dependencies [65589d6]
- Updated dependencies [2c86fe3]
- Updated dependencies [e196c6a]
- Updated dependencies [4ab7523]
- Updated dependencies [19539b4]
- Updated dependencies [11b779e]
- Updated dependencies [739fe5b]
- Updated dependencies [4bfe1a5]
- Updated dependencies [2065e31]
- Updated dependencies [b69d0f5]
- Updated dependencies [4d47afe]
- Updated dependencies [e4e5c6e]
- Updated dependencies [9a56784]
- Updated dependencies [d00d2f6]
- Updated dependencies [df0c12d]
- Updated dependencies [d31785f]
- Updated dependencies [c308a4f]
- Updated dependencies [e2899f6]
- Updated dependencies [3851f87]
- Updated dependencies [2a29caa]
- Updated dependencies [09a6eee]
- Updated dependencies [1a7f907]
- Updated dependencies [cd455c8]
- Updated dependencies [30d3752]
- Updated dependencies [c80e7ae]
- Updated dependencies [09a9a8a]
- Updated dependencies [07026cf]
- Updated dependencies [5d4f3d5]
- Updated dependencies [4d80e8b]
- Updated dependencies [30b1c63]
- Updated dependencies [079b457]
- Updated dependencies [e43b211]
- Updated dependencies [890b38f]
- Updated dependencies [8bee54b]
- Updated dependencies [7a537ce]
- Updated dependencies [593c4bf]
- Updated dependencies [ff08691]
- Updated dependencies [60e0f90]
- Updated dependencies [90c5285]
- Updated dependencies [7901b2d]
- Updated dependencies [56bca91]
- Updated dependencies [79394d7]
- Updated dependencies [730fd9a]
- Updated dependencies [44bc51d]
- Updated dependencies [73cfddf]
- Updated dependencies [d634e66]
  - @objectstack/spec@17.1.0

## 17.0.0

### Minor Changes

- f6cd635: fix(formula): the CEL pushdown compiler parses through the canonical front end, so `DEFAULT_LIMITS` finally apply to RLS/sharing predicates (#6132)

  `cel-to-filter.ts` — the ONE canonical CEL → `FilterCondition` pushdown compiler
  (ADR-0058 D1/D2/D6), consumed by the RLS path (`plugin-security`'s
  `RLSCompiler`), the sharing seeder (`plugin-sharing`), and the analytics SQL
  backend — kept a **private, limitless** parse environment of its own:

  ```ts
  new Environment({ unlistedVariablesAreDyn: true, enableOptionalTypes: true });
  ```

  no `limits`, no stdlib, no `rewriteNullableTernary`. That made the pushdown path
  the one place on the platform that answered a _different_ question from
  `celEngine.compile()` about what parses. Measured: a 300-term addition, a
  60-level parenthesis nest and a 200-element list literal all parsed there while
  the interpreter refused each one outright (`Exceeded maxAstNodes (256)` /
  `maxDepth (32)` / `maxListElements (64)`). Escalated: an 80-term conjunction, a
  40-level nest and a 200-element `$in` all reached **real pushdown SQL**,
  silently — and `isSupportedRlsExpression`, the ADR-0056 D4 authoring gate, was a
  thin wrapper over the same limitless environment, so it was no independent check
  either.

  It now parses through `parseCelToAstWithReason` — #4812's canonical entry, with
  `DEFAULT_LIMITS`, the stdlib and the #3306 null-guard rewrite. "What parses" has
  one answer again.

  **Within the limits nothing moves, and that is measured, not asserted.** Across
  the 710 sources of the pushdown corpus that both front ends accept, the only AST
  difference is `rewriteNullableTernary`'s `dyn(…)` wrap on the three null-guard
  ternaries — and a ternary faults on its own `?:` node before the lowerer
  descends into a branch, so verdict _and_ detail come out byte-identical. Pinned
  in `cel-to-filter-parse-convergence.test.ts`, which rebuilds the old environment
  to compare against.

  **Over the limits, behaviour changes — in two dated steps.**

  - **Now, during `17.0.0-rc.x` (`rc-grace`):** an over-limit predicate **still
    compiles** — nothing that enforces today stops enforcing on this upgrade — and
    emits one WARN per predicate naming the bound that was exceeded
    (`maxAstNodes` / `maxDepth` / `maxListElements` / …), the platform's value for
    it, and what the predicate itself measures (cel-js's own accounting: the
    smallest bound it parses under), plus what will happen at GA.
  - **At v17.0.0 GA (`fail-closed`):** the same predicate is **refused** —
    `{ ok: false, reason: 'parse-error', detail: 'Exceeded maxAstNodes (256)' }` —
    and the RLS path turns that into `RLS_DENY_FILTER`, i.e. zero rows, fail
    closed. A sharing rule with such a condition is not seeded.

  **The flip is one line.** `CEL_PUSHDOWN_LIMITS_MODE` in
  `packages/formula/src/cel-pushdown-limits.ts` — the single dated switch,
  shipping as `'rc-grace'`, to be set to `'fail-closed'` at the v17.0.0 GA release
  (i.e. when this package's version leaves `17.0.0-rc.x`). Both positions are
  exercised in CI today, in `@objectstack/formula` and in
  `@objectstack/plugin-security` (where the `RLS_DENY_FILTER` outcome lives), so
  the GA half is proven before it ships rather than after. Two tests are written
  to go red on that line so the flip cannot be silent.

  **If you author RLS or sharing predicates:** a predicate over any of these
  bounds is already refused everywhere else on the platform (`os build`,
  `os validate`, the interpreter). Split it, or move the logic into a hook/action
  body (`ScriptBody { language: 'js' }`), before upgrading past the rc line. The
  WARN names the predicate and its measure so you can find them.

  **New public surface**, for consumers that must _report_ a refusal rather than
  merely react to one:

  - `parseCelToAstWithReason(source, opts?)` — the reason-carrying sister entrance
    to `parseCelToAst`. Same front end, same verdict, but it distinguishes
    `'parse'` (not valid CEL) from `'bounds'` (valid CEL, over budget) and names
    the exceeded limit, its platform value, and the source's measure. Graded by
    the same by-class/by-code classifier `celEngine.compile` uses (#6223) — never
    by error prose. `parseCelToAst` is unchanged and still collapses every refusal
    to `null`.
  - `CelParseResult`, `CelBoundsOverrun`, `CelLimitKey`, `ParseCelToAstOptions`.
  - `CEL_PUSHDOWN_LIMITS_MODE`, `celPushdownLimitsMode()`,
    `setCelPushdownLimitsModeForTests()`, `CelPushdownLimitsMode`.

  `@objectstack/lint` needs no change, at either position of the switch. Its two
  enforceability gates read `isSupportedRlsExpression` and `compileCelToFilter`,
  both downstream of this switch, and both suites pin "the lint verdict IS the
  consumer's verdict" in both directions — so authoring-time reporting flips with
  the runtime by construction. An over-limit sharing `condition` is in fact
  already an authoring **error** today (`expression-invalid`, from the general
  expression rule, quoting `Exceeded maxAstNodes (256)`), because that rule has
  always gone through the canonical front end.

- 0f17114: fix(driver-sql,driver-memory,formula)!: `{ field: {} }` 一律拒收 —— 零个操作符的字段约束不再在四个后端有三个答案 (#5240)

  `{ a: {} }`(一个字段,后面跟零个操作符)是 `FilterConditionSchema` 今天**声明合法**的形状,
  而同一个 filter 在同仓四条路径上有三个答案:

  | 路径                                | 改前                                                                                            | 改后                          |
  | ----------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------- |
  | `driver-sql`,顶层 plain map         | 抛 `INVALID_FILTER`(#5041 的比较数闸门)                                                         | 抛 `INVALID_FILTER`(专用消息) |
  | `driver-sql`,`$and`/`$or`/`$not` 内 | 遍历零个操作符 → 不产出任何 SQL → **TRUE(匹配全表)**                                            | 抛 `INVALID_FILTER`           |
  | `driver-memory`                     | 实时路径经 mingo 变成「字段深等于空文档」;参考匹配器落到 `JSON.stringify` 结构相等 → 顺带 FALSE | 抛 `INVALID_FILTER`           |
  | `@objectstack/formula`              | `keys.length === 0` 显式 fail-closed → FALSE                                                    | 抛 `INVALID_FILTER`           |

  于是 `{ $or: [ { a: {} }, { b: 2 } ] }` 在 SQL 上编译成 `(b = 2)` —— 既不是「零约束即 TRUE」
  该给的全表,也不是两个 JS 后端给的 FALSE,而是**子句被 knex 连同空分组一起丢掉**的结果;
  而 `driver-sql` 自己内部就不自洽:同一个 `{ a: {} }` 写在顶层被响亮拒收,包进一层 `$or`
  就变成静默的 TRUE。

  维护者拍板取**拒收**(不取 TRUE、不取 FALSE):这个形状几乎必然是编写期事故 ——
  筛选器记下了字段却没记下操作符,或生成的元数据把操作符弄丢了 —— 让它在编写期就炸,
  好过在某个后端上安静地多返回或少返回几行。与 #5041 已在 driver-sql 顶层建立的先例一致,
  本次只是把同一道闸门补进组合子内部。四个后端(第四个是继承 `SqlDriver` 的
  `driver-sqlite-wasm`)现在给出同一个 `INVALID_FILTER` / 400,消息里指名出事的位置
  (如 `filter.$or[0].stage`)。

  **⚠️ 可观察的行为变更 —— RLS `check` 求值路径。** `@objectstack/formula` 的
  `matchesFilterCondition` 是 `plugin-security` 对 insert/update **后像**执行行级 `check`
  的那条路径(没有查询可下推,这个求值器就是执行本身)。它改为抛出后,落在 #4775
  「求不出值 = 该次操作失败」的既定姿态上。这不只是「拒绝得更响」——有一类结果直接翻转:

  | `check` 策略                                    | 改前                                  | 改后                     |
  | ----------------------------------------------- | ------------------------------------- | ------------------------ |
  | `{ a: {} }`                                     | FALSE → 写入被拒(403)                 | 抛出 → 该次写入失败(400) |
  | `{ $or: [ { a: {} }, { owner: '{userId}' } ] }` | FALSE 被另一析取项吸收 → 写入**放行** | 抛出 → 该次写入失败      |
  | `{ $not: { a: {} } }`                           | `!false` → 写入**放行**               | 抛出 → 该次写入失败      |

  后两行是**原本能成功、现在会失败**的写入。这是拍板的目的而非副作用:一条含
  `{ field: {} }` 的权限规则,是一条作者弄丢了操作符的规则,它的含义不该取决于四个后端里
  哪一个在求值。升级后请检查 `check`/`using` 策略里是否存在零操作符的字段约束——
  错误消息会指名位置。

  同一条改动也让 `@objectstack/driver-memory` 的两个过滤面(经 mingo 的实时查询路径,
  与跨后端一致性套件所用的 `memory-matcher` 参考匹配器)第一次对这个形状给出同一个答案。

  非空形状**逐字符不变**:普通比较、`$in`、`$or`/`$and` 组合、`$not` 的 #5146 NULL-safe 改写,
  编译出的 SQL 文本与匹配结果都与改前相同;`{}`(零个键的**节点**,#5134 的布尔单位元)
  与 `{ field: {} }` 是两个不同形状,前者的语义不受本次影响。

  注:本次收紧的是**实现**。`packages/spec` 的 `FilterConditionSchema` 仍然声明这个形状合法
  (非递归半边是 `z.record(z.string(), z.unknown())`),即实现现在比已声明的契约更严;
  契约收窄与 `FILTER_LOGIC_CASES` 补条归 spec 车道另行处理。

- 2fa4ca1: Dynamic approver routing for approval nodes (#3447 P2) — three new declarative capabilities:

  **`expression` approvers.** A new approver type whose CEL expression resolves WHO approves at node entry, over exactly three roots: `current.*` (the record's live state), `trigger.*` (the submit-time snapshot) and `vars.*` (flow variables, incl. upstream node outputs). `record` and bare field names are rejected before evaluation — on this platform `record` always means "the record at event time", which is ambiguous at an approval node — with error messages that prescribe the correct spelling. The optional `resolveAs: 'user' | 'department' | 'position' | 'team'` re-expands each resolved id through the same graph lookups the static types use; with `behavior: 'per_group'` each intermediate value (e.g. each returned department) forms its own sign-off group. A missing key fails the node loudly; only a present-but-empty result counts as an empty slate.

  **`onEmptyApprovers` policy.** What an empty resolved slate does, node-level, for all approver types: `admin_rescue` (default — request opens for privileged takeover, the #3424 behaviour), `fail` (node fails), or `auto_approve` (skip the request, continue down the `approve` edge with `output.autoApproved = true`). To support auto-approve, the automation engine now honours `NodeExecutionResult.branchLabel` on the synchronous completion path — the field existed but was only ever consumed via resume signals.

  **Decision outputs.** `decide(..., { outputs })` hands structured data from the approver to the flow: the author declares allowed keys on the node (`decisionOutputs`), approvers fill values only, and accepted outputs resume the run as `<nodeId>.<key>` variables — a later approval node's expression can read `vars.<nodeId>.picked_departments`, closing "the previous approver picks the next step's approvers" without a record-field detour. Undeclared keys reject the decision; `decision`/`requestId` are reserved. Multi-approver tallies now always pin to the open-time approver snapshot (previously unanimous re-resolved at each decision against the payload snapshot).

  Also: `collectCelRootIdentifiers` is exported from `@objectstack/formula` (shared by the new `os lint` rules and the runtime pre-check, so they can never drift), resolution inputs are audited on the request snapshot as `__resolvedFrom`, and three new lint rules gate expressions, empty-slate policies and reserved output keys at author time.

- 58f3220: 新增规范 parse-to-AST 入口 `parseCelToAst(source)`,并 re-export AST 节点类型 `CelAstNode`(#4812)。

  `parseCelToAst` 与 `compile` / `evaluate` / `collectCelRootIdentifiers` 共用同一条前端链路
  ——#3306 的 `rewriteNullableTernary` 重写、`DEFAULT_LIMITS` 边界、以及注册了 stdlib 的
  `unlistedVariablesAreDyn: true` 环境 —— 因此全仓对「什么能解析」只有一个答案。此前消费方
  若自建 `new Environment(...)`,拿到的是一份**不带 limits** 的答案:它会解析、并进而推理
  `compile()` 直接拒绝的表达式。

  `parseCelToAst` 只做 parse,不做 check(后者是 `compile()` 的职责):解析成功但类型检查失败的
  表达式(大量 `dyn` 操作数的谓词即是)仍然会拿到 AST。解析失败返回 `null` 而不抛错。

  `CelAstNode` 的 re-export 补上了一个既有缺口:`lowerCelAst` 一直接收 cel-js 的 `ASTNode`,
  而该类型从未导出,消费方只能越过本包直接依赖 `@marcbachmann/cel-js` —— 这正是第二个解析入口
  的成因。

- 3f8817a: feat(spec,drivers,objectql,analytics,formula): `$icontains` reaches every JS evaluation face (#6520)

  The other half of #5702. That change implemented `$icontains` on the SQL family
  and correctly left the spec's `FILTER_OPERATORS` alone; this one adds the
  operator to that array and gives every remaining evaluation face an arm, in ONE
  change, because those two steps cannot be separated.

  **Why one PR.** `FILTER_OPERATORS` is not a word list, it is a runtime allowlist:
  `driver-memory`'s shape gate derives from it, and its matcher's `default:` arm
  assumes the gate already refused anything unimplemented. Measured on a branch
  that added the name early (#5701): the gate stopped refusing, the matcher fell
  through, and `match({ name: 'zzz' }, { name: { $icontains: 'acme' } })` returned
  `true` — the predicate silently dropped, every row matched. A dropped predicate
  does not narrow a query, it WIDENS it, and on an RLS read scope that is a
  permission bypass rather than a degraded feature (#3948). So the word list
  travels with the evaluators or not at all.

  **What now answers it**, all folding the same domain: `driver-memory` (query
  path, reference matcher, and the analytics/cube face), `driver-mongodb`,
  `objectql`'s `having`, `@objectstack/formula`'s `matchesFilterCondition` (the RLS
  write-side `check`), and `service-analytics`' three SQL compilers (the RLS
  lowering, the native-SQL strategy, and the `/analytics/sql` echo).

  **The fold is ASCII-only, and that is the contract, not an implementation
  detail** (#4706 Q1 = A). `$icontains: 'café'` does not match `CAFÉ`. Every face
  reads one shared definition — `foldAsciiCase` /
  `asciiCaseInsensitiveContains` / `asciiCaseInsensitiveRegexSource`, new exports
  on `@objectstack/spec/data` — because the two obvious per-package spellings are
  both wrong in the same direction: `toLowerCase()` folds the whole Unicode range,
  and so does a `RegExp` built with the `i` flag. SQLite folds ASCII only and three
  of the five drivers are SQLite underneath, so a Unicode fold on a JS face would
  re-open exactly the divergence the ruling closed. The pattern-binding faces
  (mingo, mongo) therefore emit one `[Aa]` character class per ASCII letter and
  pass NO flags; mongo's `$icontains` is the one arm in its family that does not
  set `$options: 'i'`.

  The comparand keeps the rules its SQL twin has: matched LITERALLY (`%`, `_` and
  regex metacharacters are ordinary characters), and refused when empty or
  non-string — an empty comparand matches every row, which is a predicate that
  constrains nothing.

  **User-visible effect.** A filter using `$icontains` now behaves the same on the
  in-memory double and on SQL, so an app whose tests run on one and whose
  production runs the other stops getting two answers from one filter. Downstream,
  #5814 (better-auth `Where.mode: 'insensitive'`) no longer hits a 400 on the
  memory double.

  Not changed, and still tracked: the `$contains` family still folds Unicode on
  `driver-memory`'s query path and `driver-mongodb` (#6682) — both remain DEBT rows
  in `scripts/check-driver-conformance.mjs`, now naming one open requirement each
  instead of two. `formula`'s unknown-operator posture stays a silent, fail-closed
  `false` (it governs a write-side check, where an unevaluable condition denies
  rather than widens); the decision and its limits are documented on
  `matches-filter.ts`, and no operator the spec DECLARES is answered that way any
  more.

- d063a96: fix(spec,drivers,formula,client): `like`/`ilike` stop being folded onto `$contains` at the wire (#7536)

  A `like` predicate that arrived over HTTP was rewritten into a substring search
  before any driver saw it, because `AST_OPERATOR_MAP` (`data/filter.zod.ts`)
  carried `'like': '$contains'`. `$contains` LIKE-escapes its comparand and wraps
  it in `%…%`, which breaks a `like` in **both** directions at once. Measured in
  QA run #7463 against showcase on SQLite:

  | filter                          | before                                                                              | now                               |
  | ------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------- |
  | `["name","like","%Industries"]` | `200`, **0 rows** — the `%` bound as a literal percent sign                         | the rows ENDING WITH `Industries` |
  | `["name","like","Industries"]`  | a substring match, **byte-identical to the `$contains` control**                    | an EXACT match                    |
  | `["name","ilike","…"]`          | `400` — `ilike` had no lowering at all, so `isFilterAST()` refused the whole filter | the case-insensitive twin         |

  The second row is the tell: `like` and `$contains` producing the same bytes
  means `like` was not reaching the driver as a pattern at all.

  The file already documented the contract being violated. `canonicalAstOperator`,
  thirty lines below the map entry, carried a hand-written exemption for
  `like`/`ilike` whose comment read: _"they are NOT substring matches at the
  driver: driver-sql passes them to SQL verbatim, so the caller binds the
  wildcards. Folding them onto `contains` would silently wrap the value in `%…%`
  and change what the query means."_ That exemption only ever shaped its own
  output; the lowering the wire path takes had none. A consequence worth naming:
  driver-sql's `like`/`ilike` handling has been unreachable from the wire since
  #5158.

  ## What changed

  **New operators `$like` / `$ilike`** on `StringOperatorSchema` and
  `FieldOperatorsSchema`. The comparand IS the pattern: `%` matches any sequence,
  `_` matches exactly one character, a backslash escapes either, and the pattern
  must cover the WHOLE value — so a pattern with no wildcards is an exact
  comparison, not a substring search. `$like` is case-SENSITIVE (the #4706 Q2 = A
  contract its `$contains` sibling answers); `$ilike` folds ASCII case and nothing
  else (Q1 = A), so `café` does not match `CAFÉ`.

  `AST_OPERATOR_MAP` now lowers `like` → `$like` and `ilike` → `$ilike`. `ilike`
  enters the AST vocabulary for the first time — it previously had no entry, so
  `isFilterAST()` refused it. `canonicalAstOperator`'s hand-written exemption is
  retired: the generic round-trip answers `like`/`ilike` by construction now, so
  the special case is gone along with the reason it existed.

  The pattern language is defined **once**, in the spec, and shared by every face
  that needs it — `hasDanglingLikeEscape`, `likePatternToRegexSource`,
  `matchesLikePattern` and `likePatternToGlobPattern`. Six faces implementing one
  pattern language separately is the `#3948` shape reached through translation
  instead of vocabulary.

  **Which backends answer, and which refuse.** `$like`/`$ilike` are deliberately
  NOT in `FILTER_OPERATORS`, the runtime allowlist several packages derive
  acceptance from — adding a name there before every face has an arm turns a loud
  refusal into a silently DROPPED predicate, which is the widening measured in
  #5701 and ruled on in #3948.

  | face                                                                 | `$like` / `$ilike`                                                                                  |
  | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
  | `driver-sql` (and `driver-sqlite-wasm`, which inherits its compiler) | **answers** — `LIKE` on Postgres/MySQL, `GLOB` on SQLite                                            |
  | `driver-turso`, both transports                                      | **answers** — the remote transport compiles independently, holds to the local one by a parity suite |
  | `driver-memory`, both faces                                          | **answers** — the in-memory double must not 400 for a filter that works in production               |
  | `@objectstack/formula` (`matchesFilterCondition`)                    | **answers** — so a write-side RLS `check` agrees with the read-side SQL                             |
  | `driver-mongodb`, objectql `having`, `service-analytics`             | **refuse**, loudly, in the ADR-0112 `INVALID_FILTER` envelope                                       |

  The refusals are the point rather than a gap: #7536 exists because a `like` was
  silently given `$contains`' meaning, and a face that quietly answers a different
  question is worse than one that refuses. Clearing the remainder means arms on
  those faces in one PR — the #6520 direction.

  **Why SQLite gets `GLOB`.** `$like` is case-exact and SQLite's `LIKE` folds
  ASCII unconditionally, which cannot be switched off per statement
  (`PRAGMA case_sensitive_like` is connection-global). That is #6518's finding,
  and the operator it landed on. Because GLOB speaks a different pattern language
  (`*`/`?`, and `%`/`_` are ordinary characters), the pattern is TRANSLATED rather
  than escaped — including GLOB's own metacharacters, which are ordinary to LIKE:
  an unescaped `*` in a GLOB pattern is the same filter bypass an unescaped `%` is
  under LIKE (#5567).

  **Refused rather than given a meaning:** a pattern ending in a lone unpaired
  backslash. No reading survives every backend — Postgres rejects such a pattern
  outright, GLOB has no escape character at all — so it is refused at the door on
  every face, by one shared test.

  ## ⚠️ Behaviour changes

  1. **`like` now means `LIKE`.** If you were relying on `like` behaving as a
     substring search — the defect — write `contains` instead. A wildcard-free
     `like` is now an exact match.
  2. **`like`/`ilike` on `driver-mongodb`, objectql `having` and analytics now
     return `400 INVALID_FILTER`** where a (wrong) substring answer came back
     before. Write `$contains`/`$icontains` on those backends. `driver-memory` is
     deliberately NOT in that list — it implements the operators, because an
     application whose tests run on the in-memory double and whose production runs
     SQL must not meet a 400 in test for a filter that works in production.
  3. **`@objectstack/client`'s `.contains()`, `.startsWith()` and `.endsWith()`
     emit different operators.** They used to build a `like` tuple by gluing
     wildcards onto the caller's value (`[field, 'like', '%' + value + '%']`),
     which was wrong twice over: the wire folded `like` onto `$contains`, which
     escaped the glued `%` back into a literal, so `.contains('name','Corp')`
     searched for the text `%Corp%` and matched only rows containing percent
     signs. And once `like` reaches the driver as a real pattern, the glue becomes
     the _other_ bug — a `%` or `_` inside the caller's own value would silently
     become a wildcard. They now emit `contains` / `starts_with` / `ends_with`,
     whose comparand is text. `.like()` is unchanged and finally works; `.ilike()`
     is new.

     Note the case semantics this corrects on paper too: `.contains()`'s docblock
     claimed "case-insensitive", but the `$contains` family is case-SENSITIVE by
     contract (#4706 Q2 = A). Use `.ilike()` for a case-insensitive pattern.

- 6965160: feat(lint): view/page 可见性谓词的裸标识符构建期闸门 —— 坏谓词发不出去(#6128)

  新增 **error 级** 规则 `visibility-bare-identifier`:view/page 的可见性谓词
  (`visibleWhen` 及其两个已弃用别名 `visibleOn` / `visibility`)里引用了任何绑定根都解析不到的
  顶层标识符时,`os validate` / `os build` / `os lint` 一律拒收。写成 `status == 'active'`
  而不是 `record.status == 'active'` 的谓词,从此发不出去。

  按 #5149 维护者 2026-08-06 裁决的构建期半边落地(运行时 warn-once 半边已由 objectui#3541 合入)。
  本仓传统的准确表述是:fail-open 或 fail-closed 都可以裁,**静默不可以**。谓词失败仍然 fail-open
  (已发货 app 行为不变),但坏谓词不再能进入产物。

  **为什么现有两道闸都放行**(#5149 Repro 1 实测,已写进规则注释,防后人误并):
  ADR-0032 的标识符闸(`validate-expressions.ts`)解析 record 作用域的裸引用,但它的遍历只覆盖
  objects / flows / actions / sharingRules / hooks,**从不走 views 与 pages**;ADR-0089 D3b
  只判**有根**的谓词根错层(runtime 面的 `data.`、metadata 面的 `record.`),**无根**的谓词两边都不匹配。
  两闸之间正好漏掉「作者按文档示例写了裸字段名 → 谓词永远解析失败 → 控制台 fail-open 静默显示」。

  **判定由两个既有 oracle 合成,本包不自建 CEL 环境**(#4812 的教训):声明性判定取
  `@objectstack/formula` 的 `firstUndeclaredReference`(即 `validateExpression` 给 record 作用域
  裸引用定罪的同一个严格环境),AST 取规范入口 `parseCelToAst`。AST 先收集所有处于**接收者位置**
  的标识符(`a.b` / `a?.b` / `a['b']` / `a.exists(…)`)并在检查前声明它们,于是只剩「当作裸值引用」
  的标识符会被判 —— 未知**根**(`my_record.x`)交还给 ADR-0089 D3b,不在本规则射程内。

  **与 #4953(全量 vs 稀疏绑定)的边界**:#4953 实测同一求值器在两种绑定下语义相反
  (`has(record.a)` 全量 true / 稀疏 false;`record.a != null` 全量 false / 稀疏 FAULT)。本规则
  **按构造与该分叉无关** —— 它从不追问某个 KEY 在已绑定的根上是否存在,只追问标识符有没有根,
  而无根标识符在两种绑定下都解析不到。`has(record.x)` / `record.x != null` 等守卫写法在本闸门下
  一律绿,无论 #4953 最终怎么裁;已加测试钉住这条边界。

  **遍历按实测修正,否则规则生来即死**:`os build` 跑 `examples/app-showcase` 得到的唯一一条
  view 表单谓词落在 `views[0].formViews.edit.sections[0].fields[6].visibleWhen` —— 运行时 app 形状下
  `views[]` 条目是**视图容器**(`ViewSchema` 声明的自有键就是 `list` / `form` / `listViews` /
  `formViews`),`sections` 在下一层。原遍历只读 `views[].sections`,在这份 stack 上报告「干净」。
  现在覆盖容器的 `form` 与每个 `formViews.<key>`,以及仍然直接携带 `sections` 的 `defineForm` 形状;
  pages 改走共享的 `walkPageComponents`(regions、slotted 页的 `slots`、以及 `properties` 里的
  `page:tabs` / `page:accordion` / `page:card` 子树都随之覆盖,source-authored 页按其既有语义跳过)。
  `objects[].views` 明确不读 —— 该键已被 schema 立碑拒绝,读它只会造出一条永不触发的幽灵检查。
  两条既有 ADR-0089 D3b advisory 随遍历一并变得真正可达。

  注册表 tier `advisory` → `gating`(#5762 的先例):tier 声明并非自述,
  `authoring-rule-wiring.test.ts` 会读规则源码核对。

  已知盲点(已钉测试、方向安全):字段名与 CEL **类型名**相同时(`type` / `int` / `string` / `list`
  / `map` / `timestamp` …)不判 —— CEL 自身声明这些标识符,`type == 'grid'` 到检查器那里是类型
  overload 错误而非未知变量;改读 overload 消息会误杀合法的 `type(record.x) == string`。语法不通过
  的谓词同样不判,交还给拥有该判定的闸门。两者都是漏判,永远不会变成误红。

  仓内 `app-todo` / `app-crm` / `app-showcase` 三个示例 `os validate` 全部通过、零 visibility finding,
  无需修改任何示例内容。

  `@objectstack/formula` 侧:公开导出 `firstUndeclaredReference`(理由与既有的
  `collectCelRootIdentifiers` 一致 —— 绑定根集合不同的消费方需要的是同一个答案,替代方案是在消费方
  自建严格 `Environment`,而那正是 #4812 从本包消费方手里拿掉的私有前端)。

- bf1edef: feat(formula,lint): wire ADR-0056 D4's RLS authoring gate, from the runtime's own predicate (#4983)

  `isSupportedRlsExpression` has carried the same docblock since ADR-0056 D4:
  "exposed so an authoring-time gate (`objectstack compile`) can REJECT a
  predicate the runtime would silently drop … A `false` here means 'this
  predicate will never enforce'." It had **no non-test consumer anywhere** — the
  function written to fix declared-but-never-read was itself declared and never
  read. This lands the consumer, in two steps that had to happen in this order.

  **1. `sqlPredicateToCel` and `isSupportedRlsExpression` move FROM
  `@objectstack/plugin-security` (`src/rls-compiler.ts`) TO `@objectstack/formula`
  (`src/rls-predicate.ts`), and are exported from its root.** Executable code
  unchanged — a change of address, not of behaviour; `plugin-security` now imports
  them from `@objectstack/formula` and keeps no copy, so there is still exactly
  one definition. No import path outside the two packages changes: neither symbol
  was ever exported from `@objectstack/plugin-security`'s entry point. The move is
  what makes step 2 possible at all — `@objectstack/lint` may depend on
  `@objectstack/spec` and never on a runtime, so with the predicate living in a
  runtime the gate's only other door was copying the SQL→CEL bridge, whose
  boundary conditions (quoted literals are never rewritten; canonical CEL passes
  through unchanged) _are_ the gate's red/green line. A fork drifting by one
  character rejects policies the runtime executes correctly — the false-positive
  direction, which is worse than the gap. ADR-0058 D1 asks for a single canonical
  shape gate; the bridge is part of that gate.

  **2. New `@objectstack/lint` rule `validateRlsPredicateEnforceability`,
  `error`, on all three authoring commands**, over
  `permissions[].rowLevelSecurity[].using` and `.check`:

  - **`rls-predicate-unenforceable`** — parses as CEL, outside the pushdown
    subset: a function call (`size(...)`, `has(...)`), arithmetic, a ternary, a
    cross-object path (`record.account.region`).
  - **`rls-predicate-unparseable`** — does not parse as CEL even after the legacy
    SQL bridge (`=` → `==`, `IN` → `in`): SQL `AND` / `OR` / `LIKE`, a subquery.
    Its own id because the fix is different — write CEL (`&&`, `||`), not a
    different shape.

  What the gate prevents, measured through `plugin-security` rather than inferred:
  `RLSCompiler` drops the policy and logs one request-time WARN. On the read path,
  when it is the only applicable policy, `compileFilter` returns the
  `RLS_DENY_FILTER` sentinel instead, which is AND-ed onto the where clause — so
  every select / update / delete on the object matches **zero rows**. On the
  ADR-0058 D4 write path the post-image `check` becomes that same sentinel, which
  no record satisfies, so every insert / update fails with `PermissionDeniedError`.
  The runtime fails closed, which is why this was survivable: the result is not a
  hole but a policy that reads as an authorization and behaves as a blanket
  refusal, with nothing at authoring time pointing at the line that caused it.

  Fix a flagged predicate by rewriting it inside the lowerable subset — `==` `!=`
  `>` `<` `>=` `<=`, `in`, `&&` `||` `!`, `== null` / `!= null`, and
  `startsWith` / `endsWith` / `contains` over single-column field paths (ADR-0058
  D2), against a literal or a `current_user.*` value. Two specific migrations:
  `has(x)` / `size(x) > 0` → `x != null` (a function call is correct in an object
  _validation_ rule, which is interpreted, and wrong here, where the predicate is
  compiled to a filter); and a related record's field → denormalise it onto this
  object (formula/rollup) and test that column, since RLS cannot join (ADR-0055).

  Same construction as the sharing-rule gate (#4698): the rule does not model the
  consumer or grep for it — it calls `isSupportedRlsExpression`, the exact
  function `RLSCompiler.compileFilter` consults to decide whether a dropped policy
  earns its warning, so the two verdicts are one boolean by construction, pinned
  in both directions over a shared corpus. Measured before shipping: every RLS
  predicate declared anywhere in this repo — the `plugin-security` platform seeds,
  the examples, the dogfood fixtures, the authoring skill — is supported, so the
  gate turns nothing red that works today. Unlike the sharing-rule gate, CEL
  _syntax_ is reported here rather than deferred to `expression-invalid`:
  `validateStackExpressions` does not walk `rowLevelSecurity` at all, and could not
  judge this field correctly if it did, because `owner_id = current_user.id` is a
  CEL syntax error and a working RLS predicate at the same time.

- 4965bfa: Warn on flow-node `config` keys the node type does not declare (#4045).

  `FlowNodeSchema.config` is `z.record(z.unknown())`, so a misspelled or invented
  config key was accepted in total silence: `visibleIf` instead of `visibleWhen`
  registered cleanly, was never read, and the only symptom was a feature that quietly
  did not happen. That diagnostic vacuum is what made #3528 take three passes and two
  wrong diagnoses to resolve.

  `registerFlow` now compares each node's `config` against its descriptor's
  `configSchema` and warns on anything undeclared, located and with the declared set
  listed:

  ```
  [flow 'lead_conversion'] node 'screen_1' (screen): unknown config key `visibleIf`
    at config.fields[0].visibleIf — It is not declared by this node type's
    configSchema, so nothing reads it. Declared here: name, label, type, required,
    visibleWhen.
  ```

  The walk descends where the schema declares structure and **stops at free-form
  keyValue maps**, whose keys are author data (`filter: { status: 'stale' }`).
  Descending matters: the #3528 typo class lives _inside_ the `screen` field
  repeater, so a top-level-only comparison would miss the exact mistake this exists
  to catch.

  **Warn, never reject.** An undeclared key is an author typo, a key the executor
  genuinely reads that its hand-written `configSchema` never declared (`notify.source`
  was exactly this), or dead config. Only 4 of the 13 schema-carrying builtins have
  been audited for the second population, so hard-failing would gamble on the other
  nine. Tightening to an error is a later, per-key decision once this warning has
  measured the real distribution. Nothing about the published `configSchema` changes,
  so no consumer sees a different shape.

  `@objectstack/formula` now exports `nearestName`, the edit-distance helper already
  used for unknown-field and unknown-role suggestions, so "did you mean?"
  diagnostics share one threshold. It is deliberately a bonus rather than the
  mechanism — `visibleIf` → `visibleWhen` is distance 4 against a threshold of 3, so
  the declared set is always listed instead of only as a fallback.

  Also fixes the first real finding from the new check: `showcase_inquiry_purge`'s
  `get_record` node carried `mode: 'records'`, which no executor reads, with a comment
  crediting it for behaviour that `limit > 1` actually produces.

### Patch Changes

- 2af1988: fix(formula,spec,core): the RLS write-side `check` evaluator honours calendar-day upper bounds (ADR-0053 D-D)

  `@objectstack/formula`'s `matchesFilterCondition` — the evaluator behind RLS
  write-side `check` policies (ADR-0058 D4) — compared a bare `YYYY-MM-DD` `$lte`
  bound literally. On a `datetime` post-image that meant a policy of the shape
  `{ signed_on: { $lte: '{today}' } }` **denied every write made after 00:00**:
  the write-side twin of the read-side data loss #3777 fixed, and the last of the
  platform's filter backends that disagreed about what a bare day means as a
  bound.

  `$lte` and a `$between` max now evaluate half-open against the next calendar
  day, matching the SQL compiler, the memory and mongo drivers, and the analytics
  preview evaluator. Unchanged, per the same semantics table: full-ISO bounds keep
  exact-instant semantics, `$gte`/`$gt`/`$lt` keep their midnight anchoring, and a
  plain `YYYY-MM-DD` value compares identically (string ordering makes the two
  forms equivalent). The evaluator stays fail-closed on a null bound.

  **Where the rule now lives.** `nextUtcCalendarDay` moved from
  `@objectstack/core` to `@objectstack/spec/data` — beside `date-macros.zod.ts`,
  whose vocabulary it interprets. `formula` cannot depend on `core`, and a second
  copy of the rule is exactly the divergence #3777 catalogued; `spec` is the one
  package all six consumers already depend on, so this adds no dependency edge.

  No import changes are required: `@objectstack/core` re-exports the symbol, so
  existing `import { nextUtcCalendarDay } from '@objectstack/core'` keeps working.
  New code should prefer `@objectstack/spec/data`.

- b230e5e: fix(formula): `classifyError` grades a CEL fault by error class + code, never by the message (#6223)

  `EvalResult.error.kind` is author-facing — `@objectstack/objectql`'s `cel-fault`
  puts it in front of the author as `` `${kind}: ${first line}` `` and
  `packages/rest` re-emits it as the HTTP body's `reason`. cel-js embeds the
  author's own **source line** in `message` (`formatErrorWithHighlight`), so a
  classifier that regex-matches that text is matching text the author writes.
  PR #6202 closed the `ParseError` arm this way and left `type` / `runtime` on the
  keyword table pending a per-code audit. This is that audit, and its verdict is
  that the table goes entirely.

  Measured on cel-js 8.0.0 — one `no such overload` **evaluation** fault, four
  field names, three wrong answers:

  ```text
  record.status        > 1  ->  runtime   (right)
  record.parse_status  > 1  ->  parse     (wrong)
  record.syntax_mode   > 1  ->  parse     (wrong)
  record.type_code     > 1  ->  type      (wrong)
  ```

  `parse` is the inverse of the #6133 misdirection: the expression is
  syntactically perfect and failed on the data, and the author was told to go fix
  an expression that has nothing wrong with it.

  `classifyError` now reads only structured contract:

  - `ParseError` -> `bounds` when `code === 'limit_exceeded'`, else `parse`
    (unchanged, from #6202);
  - `EvaluationError` -> `type` for the one declaration-class code
    (`unknown_variable`, the root identifier is not bound in this scope at all),
    else `runtime`;
  - anything that is not a cel-js error -> `runtime`.

  Two findings from the audit worth recording. First, the residual keyword arm was
  **not** dormant: `matches()` is an ObjectStack stdlib binding over `new
RegExp(...)`, so an uncompilable pattern escapes as a native `SyntaxError` whose
  message echoes the pattern — and the pattern can come off the row, not just out
  of the source. `matches(record.name, record.re)` with `re = "type("` was
  graded `type`; with `"Exceeded maxAstNodes("` it was graded `bounds`. A data
  value was picking the error kind. Second, there is deliberately no `TypeError`
  arm: cel-js raises that class only from its non-evaluating `TypeChecker`, which
  runs only inside `Environment#check`, and that method catches it and _returns_
  `{ valid: false, error }`. The check-time `TypeError -> type` mapping already
  lives in `celEngine.compile`, which reads that object.

  Six evaluate-time codes change verdict from `type` to `runtime`
  (`int_conversion_error`, `uint_conversion_error`, `double_conversion_error`,
  `invalid_index_type`, `heterogeneous_list_element`,
  `invalid_comprehension_range`). Each is a fault decided against the row; every
  one of them was graded `type` only because cel-js happens to use the word "type"
  in its prose (`int() type error: cannot convert to int`). Every evaluate-time
  code the engine can reach now has a fixture pinning its `kind`.

- 5d24f4b: fix(formula): the ADR-0032 §1c retry rewrites only the operands that faulted (#7098)

  **A CEL expression could return a silently wrong boolean.** No fault, no log
  line, no failing test — `{ ok: true }` with the wrong answer. If you have
  compound CEL that mixes a numeric comparison with a string equality over
  string-serialized fields, read the "which expressions change answer" list below:
  those expressions answer differently after this fix, and the new answer is the
  right one.

  ## What was wrong

  When a comparison faults on a string-serialized numeric or date field
  (`record.rating >= 4` where `rating` reads back as `"5.0"` — #1530 / #1534),
  ADR-0032 §1c hydrates and retries. The retry hydrated the **entire scope** and
  re-ran the **entire expression**, justified by a docblock claim that it

  > can never change a comparison that already evaluated cleanly — it only rescues
  > one that already faulted.

  That claim was false, and it was load-bearing: it was the stated reason the
  hydration was allowed to be unconditional and scope-wide. The retry knows only
  that the _whole expression_ faulted, not that each sub-comparison did. So:

  ```text
  record.n >= 4 && record.s == "5.0"    with { n: "7", s: "5.0" }
    before -> { ok: true, value: false }        after -> { ok: true, value: true }
  ```

  `record.n >= 4` faults and is correctly rescued. But `record.s` was hydrated to
  the number `5` as well, so the author's deliberate string equality — **true**
  when it was evaluated the first time — became `5 == "5.0"`, which CEL answers
  `false` across types. The expression returned `false`, and nothing reported that
  a clean answer had been overruled.

  ## Which expressions change answer

  Only expressions that **already reached the §1c retry** — i.e. some operand
  faulted `no such overload`. Everything that evaluates without faulting is
  untouched. Within that set, an expression changes answer when it also contains:

  - **a string equality / inequality on a numeric-looking or ISO-date field** —
    `record.n >= 4 && record.s == "5.0"`, and the `!=` and ternary forms. Now
    answers on the string the author wrote.
  - **a string membership test** — `record.s in ["5.0", "x"]`.
  - **the same field compared as a number in one place and as a string in
    another** — `record.n >= 4 && record.n == "7"`. Both answers are now correct
    at once; previously the second was collateral damage from the first.
  - **a numeric-looking string the expression RETURNS rather than compares** —
    `record.n >= 4 ? record.s : "none"` returned the number `5`; it now returns
    the string `"5.0"`. A `Field.formula` of type text was storing a different
    value than the record held.

  One class becomes a **loud fault where it used to be silently rescued**: an
  operand whose value the rewrite cannot read before deciding — bound by a
  comprehension (`record.items.exists(i, i.price > 100)`), or behind a computed
  index. That is the deliberate trade of this fix. Rescuing an operand we cannot
  prove faulted is exactly the defect being closed, so those report the original
  `no such overload` instead of guessing. The reported error is unchanged in shape
  and message.

  ## What replaces it

  The coercion is now **per operand position** — the same discipline
  `rewriteTemporalEquality` already documents ("no field-wide trade-off"), one
  step stricter. The scope is never rewritten; the faulting operand is wrapped in
  `double(…)` or `date(…)` in place. An operand is rewritten only when all three
  hold, which makes the docblock's guarantee true by construction rather than by
  assertion:

  1. the operator **raises** on a string-versus-number/Timestamp pair instead of
     answering one, so the comparison cannot have produced an answer;
  2. the counterpart is a number or a Timestamp **in this scope**, read off the
     values in hand rather than off a static type (every field is `dyn` under
     `unlistedVariablesAreDyn`);
  3. the operand's own value is a §1c serialization artifact — an entirely-numeric
     string or an ISO-8601 date. A zip like `"02134"`, or free text, still faults
     loudly.

  Measured per operator on cel-js 8.0.0 and pinned in the new tests: `<` `<=` `>`
  `>=` `+` `-` `*` `/` `%` **fault** on a mixed pair and are eligible. `==`, `!=`
  and `in` **answer** across types — CEL equality is total — so they already had
  an answer and are never rewritten. That measurement is the root of the defect:
  the string equality above never faulted at all.

  `Field.date` strings not matching a Timestamp under `==` remains owned by
  `rewriteTemporalEquality`, which wraps them statically on the clean path, where
  both sides are known from the source instead of inferred from an unrelated
  conjunct's fault.

  ## Reach

  `celEngine.evaluate` — the only home of this retry — does **not** reach RLS.
  Row-level security compiles its `using` / `check` predicates through
  `compileCelToFilter` (SQL pushdown) and `matchesFilterCondition` (write-side
  post-image), and declared sharing rules do the same; neither calls this
  evaluator. No access-control decision could be inverted by this.

  It does reach write-gating decisions, which is why the behaviour was not
  acceptable as documented: validation-rule predicates and `when` conditionals,
  `readonlyWhen`, hook `condition`s, automation/flow conditions, and formula
  fields and default values. A validation rule is **fail-closed** on a fault
  (#4649) — but a silently flipped boolean is not a fault, so a rule that should
  have rejected a write instead read as "not violated" and let it through.

- 29b94ed: fix(formula): the CEL hydration retry arms off cel-js's structured code, not the phrase "no such overload" (#6679)

  `celEngine.evaluate` catches a fault and asks `isNumericOverloadError` whether to
  hydrate string-serialized numeric / date fields and re-evaluate once — the
  ADR-0032 §1c accommodation for `Field.rating` → `"5.0"` and `Field.date` →
  `"2026-06-20"` (#1530, #1534). That question was answered by
  `/no such overload/i.test(err.message)`: the last message-text read in
  `cel-engine.ts` that armed behaviour after #6223 / PR #6677 closed the same hole
  in `classifyError`. It now reads
  `err instanceof EvaluationError && err.code === 'no_such_overload'`, the same
  class-and-code rule `classifyCelFault` already follows one function below.

  The phrase was reachable from a **native** throw, not only from cel-js. Our
  `matches()` stdlib binding is `new RegExp(String(re)).test(...)`, so an
  uncompilable pattern escapes cel-js unwrapped as a `SyntaxError` echoing the
  pattern verbatim — `Invalid regular expression: /no such overload(/` — which
  matched. The pattern can be written in the source or read off a row via
  `matches(record.name, record.re)`.

  The filing recorded this as observation-class, expecting the consequence to be
  nil because the retry re-throws the original error. Measuring it for the fix
  found one case where it is not nil, so this ships as a fix rather than a
  tolerance removal: when hydration lets the expression short-circuit around the
  throwing call, the spurious retry **succeeds** and returns a value where the
  fault was the right answer.

  ```text
  record.s == "5.0" ? matches(record.name, "no such overload(") : false
    { s: "5.0", name: "x" }   ->  was: ok, false        now: the regex fault
  record.s == "5.0" ? matches(record.name, "(") : false
    { s: "5.0", name: "x" }   ->  the regex fault       (unchanged)
  ```

  Evaluation 1 takes the `matches(...)` branch and throws natively; the phrase
  armed the retry; hydration made `record.s` the number `5`, so `5 == "5.0"` went
  false, the ternary took the other branch, and `matches` was never called. Two
  expressions that differ only in whether a regex literal happens to contain the
  phrase no longer disagree about whether they fault.

  The behaviour change is one-directional and narrow. A genuine cel-js
  `no_such_overload` still arms the retry and every §1c hydration behaves exactly
  as before; only a native throw whose message merely contains the phrase stops
  arming it. Faults are otherwise unchanged — a native throw carries no cel-js
  contract, so it is still reported as `runtime` (#6223).

- 07c68b0: fix(formula): 括号/引号/转义等 parse 期错误不再被误报为 `runtime`

  `celEngine` 的错误分类此前完全靠**错误文案关键词**判定,而 cel-js 8.0.0 的 parse 期错误有约 19 种措辞,只有 3 种含 `parse` / `unexpected` / `syntax`。其余整类 —— 最典型的括号/方括号/花括号不配对(`Expected RPAREN, got EOF`)、未闭合字符串、非法转义、保留字 —— 全部落到默认值 `runtime`。

  `kind` 不是内部字段:它被原样拼进作者可见的写入拒绝文案(`@objectstack/objectql` 的 `rule-validator` / `cel-fault`)与 REST 错误响应体的 `reason`。少写一个右括号的校验规则,作者读到的是 `(runtime: …)` —— 指向数据与求值期,而真正该改的是表达式本身,与 ADR-0032 D1d 的"消息面向自纠"相悖。

  改为按 cel-js 抛出的**错误类**判定:`ParseError` → `parse`(其中 `code: 'limit_exceeded'` 仍 → `bounds`,cel-js 的越界一律由 parser 抛出)。这一层不再读文案,因此也修掉了关键词方案无法修的一格:cel-js 会把**作者自己的源码行**嵌进 `message`(`formatErrorWithHighlight`),于是字段名能决定错误分类 —— 实测 `((record.type_id)` 这条普通的括号不配对,此前被判为 `type`,只因回显的源码里含子串 "type"。

  `type` / `runtime` 两支暂仍走原关键词表:cel-js 的 `TypeChecker` 按**阶段**而非按故障选择错误类(`isEvaluating ? evaluationError : typeError`),同一个 `unknown_variable` 在 check 期是 `TypeError`、在 eval 期是 `EvaluationError`,整体结构化会改变这些既有判定。审计见 #6133。

  kind 词表本身(`parse` / `type` / `runtime` / `bounds` / `dialect`)未变,消费方未改。

- 2e836de: chore(packaging): CHANGELOG.md ships in every npm tarball (#4261)

  The AGENTS.md post-task checklist requires breaking changesets to carry their
  FROM → TO migration because "this text ships to consumers as `CHANGELOG.md`
  inside the npm package and is what an upgrading agent greps after the tombstone
  error." That delivery path was severed for 68 of the 69 publishable packages:
  npm packs `package.json` / `README*` / `LICENSE*` unconditionally but — unlike
  older npm versions — not `CHANGELOG.md`, and the canonical
  `"files": ["dist", "README.md"]` whitelist never named it. Measured on npm
  10.9.7: `npm pack --dry-run` on `@objectstack/types` shipped 3 files while its
  70KB `CHANGELOG.md` stayed behind. Only `@objectstack/spec` listed it
  explicitly.

  The tombstone-error scenario is precisely the one where the repo is out of
  reach — the upgrading agent has `node_modules` and nothing else — so the
  migration text has to ride in the tarball. Every publishable package now
  declares `CHANGELOG.md` in `files`, and the canonical whitelist is
  `["dist", "README.md", "CHANGELOG.md"]`.

  The other half is the gate: `check:published-files` gains a fifth invariant,
  COMPLETE — a whitelist that fails to cover `CHANGELOG.md` fails the
  always-required lint job, so the next package cannot silently sever the path
  again. `@objectstack/spec`'s per-package EXTRA_ENTRIES exemption dissolves
  into the canonical set.

  Consumer-visible change: one more file per install (the package's changelog,
  e.g. 70.8KB for `@objectstack/types`), and `grep -r "removed key"
node_modules/@objectstack/*/CHANGELOG.md` now finds the migration it was
  promised.

- e9b5265: fix(formula,lint): `current_user` becomes a declared root, and its field-level rejection becomes a real rule (#6290)

  `@objectstack/formula` told two stories about one root. `introspectScope` handed
  `current_user` to authors as a legal namespace and `checkRoleCatalog`'s four
  position-membership regexes all lead with it — both correct, because ADR-0068 D1
  makes `current_user` THE canonical spelling and `buildScope` really does mount
  the same `EvalUser` under it. Only `cel-engine.ts`'s `SCOPE_ROOTS` disagreed, so
  the strict environment read the blessed spelling as a BARE FIELD REFERENCE while
  its two aliases (`user`, `ctx`) passed unremarked.

  Three things change.

  **1. `SCOPE_ROOTS` declares `current_user`.** That list is a "never faults"
  baseline, not a per-surface contract, and it now advertises exactly what the
  package advertises elsewhere. A new pin asserts the property directly: every
  root `introspectScope` reports must resolve in the strict env.

  **2. The wrong prescription is gone.** Because the rejection used to fall out of
  the baseline's omission, the author got the GENERIC bare-field diagnostic —
  "Write `record.current_user`". That shape binds on no layer of the platform, so
  an author who followed the message ended up with something strictly worse than
  what they started with, still silent. The field-level verdict now comes from a
  rule of its own in `@objectstack/lint`, which names the real failure (unbound ⇒
  fault ⇒ visibility falls back to `true` ⇒ the field a `current_user` test was
  meant to hide stays visible for everyone, #6146) and prescribes surfaces that
  exist: move the predicate to the option's own `visibleWhen`, declare field-level
  security on a permission set (`fields: { '<object>.<field>': { readable: false } }`),
  or rewrite it against `record`. It covers `visibleWhen`, `readonlyWhen` and
  `requiredWhen`, which share the one evaluator.

  **3. Per-option `visibleWhen` is validated at all.** `validate-expressions.ts`
  walked field-level conditional rules and stopped there, so `SelectOption.visibleWhen`
  — an authorable CEL slot the client filters on AND the server enforces — reached
  compile, validate and run time checked by nobody. A bare field reference, a
  reference to a field that does not exist, a syntax error or a template-dialect
  predicate in an option all shipped in silence, and the option simply never
  offered itself. Options are now walked, located by option value, on the same
  `record` scope as their host field.

  The two surfaces deliberately give opposite verdicts on `current_user`, because
  their evaluators differ: field-level rules go through `evalFieldPredicate`
  (`record` + `previous` + `parent`, never a user), options through
  `resolveCascadingOptions` against the host's predicate scope, which does bind it
  (ADR-0068 / objectui#2284). The showcase's role-gated option
  (`'admin' in current_user.positions`) had never met this rule before and is now
  pinned as the legal usage it is.

  Sweep: `objectstack validate` is clean on all three example apps
  (`app-showcase`, `app-crm`, `app-todo`) with the option walk active — zero new
  findings, including the showcase object that carries both a record-scoped
  cascade and the role-gated option.

- d5e9f6e: 字段级 `*When` 的未绑定根检查:黑名单翻成白名单,并把因果句按槽位分档

  同一段诊断上的两条**正交**分档轴,一次设计通过 —— 分开做会把这段文案写两遍,
  且第二遍推翻第一遍。

  ## 轴一:根集合从 3 项黑名单翻成 3 项白名单(#6713)

  字段级 `visibleWhen` / `readonlyWhen` / `requiredWhen` 实测只绑 `record`、
  `previous`、`parent` 三个根,三处独立证据一致:服务端
  `rule-validator.ts` 的两处绑定(`readonlyWhen` 绑
  `{ record, previous, extra: { parent } }`,`requiredWhen` 绑
  `{ record, previous, ...parentScope }`);客户端 `evalFieldPredicate` 绑
  `record` + `previous` + 调用方 `scope`,而 objectui 全部五个字段级调用点
  (`form.tsx` ×3、`WizardForm.tsx`、`GridField.tsx`)传的 `scope` 只可能是
  `undefined` 或 `{ parent }`;作者端 objectui 的
  `FIELD_RULE_ROOTS = ['record', 'previous', 'parent']`,注释明写 "nothing else"。

  而检查此前是一张**黑名单** —— #6584 一项、#6711 三项
  (`current_user` / `user` / `ctx`)。黑名单在这个面上结构性地追不上
  `SCOPE_ROOTS`:每新增一个根都要有人记得抄过来(`current_user` 自己就是 #6290
  加进去、#6584 才被发现的)。实测有 **21 个根**落在这条缝里,它们同样未绑定、
  同样 fault、而且同样**静默** —— 都在 `SCOPE_ROOTS` 里,所以裸引用检查也从不
  报它们。其中两个是高可信度的作者笔误而非理论成员:

  - `os.user.id` —— ADR-0068 D1 的**第四种**用户拼写(`buildScope` 把同一个
    `EvalUser` 挂在 `current_user` / `user` / `ctx.user` / `os.user` 下),#6711
    收了三种,`os` 这一支没收;
  - `data.status == 'x'` —— `data` 是**元数据表单**里同一个 `visibleWhen` 键的
    **合法**根(`view.zod.ts`:"Root: `record` … in runtime forms, or `data` in
    metadata forms"),两种表单同一个键名、不同的根。

  判定改为 `SCOPE_ROOTS` 成员减去白名单,列表直接从 `@objectstack/formula` 取,
  不在消费端重述 —— 因此 `SCOPE_ROOTS` 将来新增的成员自动被覆盖。

  处方随之**按根分档**:用户根(`current_user` / `user` / `ctx` / `os`)保留原有
  的选项级 `visibleWhen` 与权限集 FLS 两条用户向处方;`data` 给出元数据表单 vs
  运行期表单的解释;其余根给出通用的「改写成 `record` 谓词」。此前只有用户向处方,
  对写了 `data.type == 'select'` 的作者是答非所问。

  ## 轴二:因果句按槽位分档(#6716)

  三个槽位此前共用一句「falls back to VISIBLE … showing for everyone」,而这句话
  只对其中一个精确。三格全部**实测**,每格量了两端:

  - **`visibleWhen` —— 仅客户端、fail-OPEN,原文案正确。** 服务端根本不评估字段级
    `visibleWhen`(`ConditionalFieldDef` 无此成员,`fieldsNeedPrior` 只看
    `requiredWhen || readonlyWhen ||` 选项可见性),唯一裁决来自渲染端,
    `resolveFieldRuleState` 对可见性传 `fallback: true`。
  - **`readonlyWhen` —— 两端方向相反,服务端说了算,原文案是反的。** 服务端
    `isReadonlyWhenLocked` 命中 `unknownVariableOf` 后返回 `true`(#4889 的
    carve-out,其触发条件正是未绑定根这一类),`stripReadonlyWhenFields` 随即把该
    字段从 payload 中删除;客户端 `resolveFieldRuleState` 传 `fallback: false`,
    表单仍渲染为可编辑。按 ADR-0057 D10(server enforces, client is courtesy)以
    服务端为准:作者改了字段、保存报成功、值静默不落库。原文案告诉作者「对所有人
    可见」—— 失败方向与排障方向都相反。
  - **`requiredWhen` —— 两端都 fail-OPEN,且与可见性无关。** 服务端记日志后
    `continue`(#4977 明确没有采用 #4889 的 carve-out),客户端 `fallback: false`,
    两端都不强制,记录带着空字段保存成功。原文案在这里不只是不精确,而是说错了
    字段的哪个属性。

  `conditionalRequired` 在 `FieldSchema` 里是 `retiredKey`(按名字拒绝),解析后的
  编译路径上该分支是惰性的,因此给它一条与槽位无关的通用句,而不是编造第四格测量。

  ## `@objectstack/formula`

  `SCOPE_ROOTS` 改为公开导出。一个绑定**封闭**根集合的面,必须能说出它**不**绑定
  的那些根,而那个补集就是 `SCOPE_ROOTS` 减去该面自己的白名单;消费端手抄的列表
  追不上这张表。注意它不能用 `firstUndeclaredReference` 替代:严格环境同时声明了
  CEL 的**类型名**,`type(record.x) == string` 里的 `string` 会被判成「能解析的根」
  —— 实测按可解析性判定会误杀这条合法谓词(1 例),按 `SCOPE_ROOTS` 成员判定不会。

- cafec0a: `validateExpression`: give an over-budget expression a SIZE prescription instead of the dialect trailer (#7073)

  ADR-0032's shared validator appended one trailer to every `celEngine.compile`
  refusal, byte for byte — `— predicates are bare CEL (e.g. \`record.rating >= 4\`).`
  That sentence is right for a dialect mistake and actively wrong for a **bounds**
  refusal: an 80-clause conjunction is already bare CEL, perfectly good syntax, and
  merely over the platform's parse budget. The author was told to change the one
  thing that was never wrong; an AI author, which obeys the last sentence it was
  handed, rewrites the dialect and regresses. Reported by #6833's measurement.

  The refusal is unchanged — same inputs refused, same `Exceeded maxAstNodes (256)`
  front half from cel-js. Only the prescription is now class-aware: a `bounds`
  verdict (read off the engine's own `error.kind`, with the exceeded bound named by
  `parseCelToAstWithReason`) produces

  > invalid CEL predicate: Exceeded maxAstNodes (256) … — this is valid CEL that
  > exceeds the `maxAstNodes` budget (limit 256) — a SIZE fault, not a dialect
  > mistake, so re-spelling the expression will not fix it. Shrink it (fewer
  > clauses, shallower nesting, fewer list elements), or precompute the heavy part
  > into a stored field and reference that field instead. …

  while a genuine dialect/syntax fault keeps the old trailer verbatim. Fixed once at
  the producer, so all ~10 expression slots benefit — build, metadata registration,
  lint's `validateStackExpressions`, and the `validate_expression` tool. The
  remedies are deliberately slot-generic: the slots' combination semantics differ,
  so PR #6831's RLS-specific "splitting the top-level `&&` widens the grant" is not
  portable and splitting is offered only with a caveat.

  Also documents, text-only, the completeness gap in `cel-pushdown-limits.ts`'s
  "nothing else needs to move at GA": a third lint gate (`validateStackExpressions`)
  covers the same `sharingRules[].condition` and is mode-agnostic, so during the
  rc grace window lint is stricter than the runtime — benign, tightening-direction,
  and self-healing at GA. No behaviour change there.

- 07f1822: fix(formula): `matchesFilterCondition` 的 `$exists` 改读「有值」,与 `$null` 成严格互补

  **行为变更,影响 RLS 写侧 `check` 的判定。** `{ x: { $exists: true } }` 对
  `{ x: null }` 以前答 `true`(键存在),现在答 `false`(没有值)。

  `matchesFilterCondition` 是 RLS `check` 子句(insert/update 的 post-image)的求值器 ——
  写路径上没有查询可以下推,只能逐记录判定。它此前把 `$exists` 读成「键是否存在」
  (`actual !== undefined`),而 `driver-sql` 一直把同一个算子编译成 `IS NOT NULL`。
  于是同一条规则里的 `$exists`,写侧放行的记录读侧看不见。

  2026-08-06 裁定取「有值」,理由是另一种读法在最要紧的地方**无法兑现**:SQL 里列
  **就是** schema,一行不可能「缺一个键」,所以 `driver-sql` 除了 `IS NOT NULL` 别无
  可编译的东西。字段的存在性是 **schema** 的属性,不是**记录**的属性;spec 若声明
  「键是否存在」,就是在承诺两个后端永远交付不了的语义。因此 `driver-sql` 的发射器
  一字未动,移动的是本求值器。

  对齐之后 `$exists` 与 `$null` 在每个后端上都是严格互补:
  `$exists: true` ≡ `$null: false`,`$exists: false` ≡ `$null: true`。
  「键缺失」与「值为 null」在这里是同一个事实 —— 这也正是 `getPath` 对两者本来就
  返回同一个 `undefined` 的原因。

  `$ne` / `$nin` / `$notContains` / `$null` 四个算子本来就是本次裁定的目标语义,
  一字未改。

- cc2de0e: chore(packaging): 20 packages stop publishing their sources, tests and build tooling (#4248)

  These 20 packages declared no `files` field, so npm fell back to packing the
  whole package directory. `npm pack --dry-run` on `@objectstack/plugin-webhooks`
  listed **21 files** — 15 under `src/`, three of them unit tests
  (`auto-enqueuer.test.ts`, `bootstrap-declared-webhooks.test.ts`, …), plus the
  build-time `scripts/i18n-extract.config.ts`. `dist/` lands on top of that at
  publish time rather than instead of it, so consumers were installing the
  TypeScript sources and the test suite alongside the artifact they asked for.

  Each now declares `"files": ["dist", "README.md"]`, matching the 29 packages
  that already did. Nothing a consumer imports moves: every `main` / `types` /
  `exports` target in all 20 already resolved inside `dist/`, which the new
  `check:published-files` guard verifies rather than assumes. The visible change
  is a smaller install and a smaller dependency-scanning surface — `npm pack` on
  `@objectstack/plugin-webhooks` now yields 2 files plus `dist/`.

  The other half of the fix is the gate. Half the packages declaring `files` and
  half not was the #3786 shape — a hand-copied convention with nothing enforcing
  it, where whoever forgets the line gets no signal at all. `check:published-files`
  (new, wired into the always-required `lint` job) holds every non-private
  workspace package to four invariants: `files` is **declared**; it is
  **sufficient** (covers every entry point, so tightening a whitelist cannot ship
  a package that fails to resolve); it is **minimal** (admits no test, test-harness
  config or build script); and anything beyond `dist` + `README.md` is
  **registered** with a reason, reconciled in both directions so a stale exemption
  is an error rather than dead text. `@objectstack/spec` is the one package with
  registered extras — its `.zod.ts` sources, JSON Schemas, liveness ledgers and
  `CHANGELOG.md` are product, not build input.

  This also closes an assumption #4206 was resting on. Excluding `<pkg>/scripts/**`
  from the docs-drift implementation test is sound only while no package publishes
  `scripts/` as runtime code; that held, but it held because someone read all three
  offenders by hand. It is now checked on every PR.

- 078e28b: fix(formula): `==` / `!=` between a date STRING field and a Date-valued binding no longer answers a silent `false` (#7168)

  A mixed-provenance comparison — the shape a hook or validation predicate writes
  every day — returned the wrong boolean with no fault and no log line:

  ```text
  record.due == previous.due
    with { record: { due: "2026-06-20" }, previous: { due: Date(2026-06-20T00:00:00Z) } }
    ->  { ok: true, value: false }        // same field, same instant
  ```

  `previous` arrives from the driver hydrated as a `Date`; `record` arrives from a
  JSON payload as a `"YYYY-MM-DD"` string. cel-js compares a `string` against a
  `google.protobuf.Timestamp` and never matches, so the predicate answered `false`
  — and `!=` on the same pair answered `true`. Nothing errored, so nothing pointed
  at it. This is the failure class that hurts most in an AI-authored filter: the
  wrong answer is shaped exactly like a legitimate one.

  `rewriteTemporalEquality` already fixed this for a temporal **call** counterpart
  (`record.due == today()`, #3183) by coercing the string operand with `date(...)`.
  It now covers a Date-valued **binding** counterpart as well. A binding's runtime
  type is not visible in the AST, so this arm is decided per row against the values
  in the evaluation scope, and its verdict is deliberately never cached against the
  expression source.

  **Comparisons that change answer** — one operand an ISO-8601 date/date-time
  string, the other a binding holding a `Date`:

  - `record.due == previous.due` (same instant) — was `false`, now `true`
  - `record.due != previous.due` (same instant) — was `true`, now `false`
  - either operand order, and a `"…T14:33:00Z"` string against the same instant

  **Comparisons that deliberately do NOT change** — the coercion requires the
  counterpart to be a real `Date` _and_ this operand to be an ISO-8601 string that
  parses, so everything below answers exactly as it did before:

  - two strings — `"2026-06-20" == "2026-06-20"` stays STRING equality
  - two `Date`s — already compared as instants
  - a different calendar day — stays `false`
  - a non-date string against a `Date` (`"hello"`) — stays `false`
  - a **numeric** string against a `Date` (`"5"`) — stays `false`. Load-bearing:
    `new Date("5")` and `new Date("05")` both parse to 2001-05-01, so coercing here
    would invent an equality between two different strings
  - a date-ONLY string against a `Date` carrying wall-clock time — stays `false`.
    `date()` parses, it does not truncate to a calendar day, and those are
    genuinely different instants; truncating both sides would turn a correct
    `false` into a wrong `true` for real datetime comparisons
  - ordering (`<` / `>=`) is untouched — that path is ADR-0032 §1c's retry
  - a string LITERAL counterpart is untouched — it is not a binding

  Cross-type `in` membership (`record.n in [1, 7]` with `n: "7"`) is a separate
  clean-path question and is unchanged, deferred by maintainer ruling on #7168
  pending a measured victim.

- e4c2dc8: Order temporal operands correctly when one side is a JS `Date` on the two
  type-blind filter backends (ADR-0053 D-A3 / #4191).

  `utcInstantMs` joins `nextUtcCalendarDay` in `@objectstack/spec/data`
  (re-exported from `@objectstack/core`): it reads the UTC instant a temporal
  operand denotes, accepting only unambiguous spellings — a `Date`, epoch ms, a
  bare `YYYY-MM-DD`, and an ISO timestamp with or without an explicit zone (a
  zone-naive one being UTC, per D-B2) — and returning `null` for everything
  else, notably a bare wall clock, which denotes no instant.

  Both type-blind evaluators now use it to compare a `Date` against wire text,
  which JS relational operators cannot do: `<` and friends coerce with hint
  `number`, so the `Date` becomes its epoch and the string becomes `NaN`.

  - `formula`'s `matchesFilterCondition` (the RLS write-side `check`) dropped
    every `Date`-valued row in 10 of the 16 shared conformance cases. The
    post-image is the caller's raw write payload, so an SDK write of
    `new Date()` hit this directly, and fail-closed turned it into a **denied
    write**.
  - `service-analytics`' preview evaluator diverged on the same 10 cases in
    BOTH directions, because `String(new Date())` sorts after every `'2026-…'`
    comparand — a drafted chart both lost rows and gained ones, then changed
    its numbers at publish. Rows from a mongo-backed dataset arrive as BSON
    `Date`s, so this was reachable in normal use.

  Comparisons that did not involve a `Date` are unchanged.

- Updated dependencies [50616d9]
- Updated dependencies [430dcc2]
- Updated dependencies [6a67d7a]
- Updated dependencies [333a374]
- Updated dependencies [9fe9c1d]
- Updated dependencies [3d5c090]
- Updated dependencies [e5bd768]
- Updated dependencies [08b5a3d]
- Updated dependencies [e027b3e]
- Updated dependencies [e6ac4bd]
- Updated dependencies [c2429b0]
- Updated dependencies [445a0c2]
- Updated dependencies [d99aeb3]
- Updated dependencies [f6609e6]
- Updated dependencies [4727eb8]
- Updated dependencies [a70358a]
- Updated dependencies [0ecc656]
- Updated dependencies [06772eb]
- Updated dependencies [d4e0809]
- Updated dependencies [80334c7]
- Updated dependencies [f63cd09]
- Updated dependencies [97e7e3c]
- Updated dependencies [ce5242c]
- Updated dependencies [a7163ea]
- Updated dependencies [e6e9379]
- Updated dependencies [5823d59]
- Updated dependencies [3140f9c]
- Updated dependencies [9500ba4]
- Updated dependencies [fa3d0cf]
- Updated dependencies [af5a224]
- Updated dependencies [71f76e1]
- Updated dependencies [37b1346]
- Updated dependencies [99736a0]
- Updated dependencies [fe67e34]
- Updated dependencies [fdb4f50]
- Updated dependencies [270650f]
- Updated dependencies [3aef718]
- Updated dependencies [1bd5652]
- Updated dependencies [14252d3]
- Updated dependencies [7fb436c]
- Updated dependencies [879ea13]
- Updated dependencies [8828b9e]
- Updated dependencies [1ea6bce]
- Updated dependencies [c1dcacd]
- Updated dependencies [ad303ed]
- Updated dependencies [32ccb23]
- Updated dependencies [f5a4ef0]
- Updated dependencies [2d3e255]
- Updated dependencies [a8940e4]
- Updated dependencies [7d7521f]
- Updated dependencies [5dc4d02]
- Updated dependencies [f724f69]
- Updated dependencies [98877c9]
- Updated dependencies [98877c9]
- Updated dependencies [53068c1]
- Updated dependencies [ee58392]
- Updated dependencies [f16e54e]
- Updated dependencies [06be54e]
- Updated dependencies [28ad90e]
- Updated dependencies [76d74ec]
- Updated dependencies [201b31f]
- Updated dependencies [e6b1b69]
- Updated dependencies [259459d]
- Updated dependencies [3f7f14e]
- Updated dependencies [e2616e0]
- Updated dependencies [6fdc5c6]
- Updated dependencies [8b9d71e]
- Updated dependencies [05154a1]
- Updated dependencies [33f5e23]
- Updated dependencies [259af21]
- Updated dependencies [f8644c7]
- Updated dependencies [306ca50]
- Updated dependencies [978fed2]
- Updated dependencies [cfc293f]
- Updated dependencies [587fc91]
- Updated dependencies [de70b42]
- Updated dependencies [9b6fe7c]
- Updated dependencies [fb3d99b]
- Updated dependencies [1986594]
- Updated dependencies [6968885]
- Updated dependencies [eaed61f]
- Updated dependencies [cdfbee2]
- Updated dependencies [ad4af62]
- Updated dependencies [debe2f6]
- Updated dependencies [d44dbfa]
- Updated dependencies [29c6c9d]
- Updated dependencies [d21c001]
- Updated dependencies [ad047d2]
- Updated dependencies [8c711fb]
- Updated dependencies [f1cc3a3]
- Updated dependencies [09e4547]
- Updated dependencies [97b0798]
- Updated dependencies [474fe39]
- Updated dependencies [0bc685a]
- Updated dependencies [b949059]
- Updated dependencies [2826d1e]
- Updated dependencies [be1c52c]
- Updated dependencies [c5ff96d]
- Updated dependencies [5a84d41]
- Updated dependencies [84e7be9]
- Updated dependencies [91f4c78]
- Updated dependencies [ddc2527]
- Updated dependencies [820eff9]
- Updated dependencies [a6c3f38]
- Updated dependencies [debc23a]
- Updated dependencies [0f8ad09]
- Updated dependencies [553a47f]
- Updated dependencies [43a7a8d]
- Updated dependencies [a98085f]
- Updated dependencies [20b1a9e]
- Updated dependencies [344a22a]
- Updated dependencies [4827e91]
- Updated dependencies [8d895ff]
- Updated dependencies [86f7a20]
- Updated dependencies [a3a884d]
- Updated dependencies [cfed092]
- Updated dependencies [203a449]
- Updated dependencies [8f9689f]
- Updated dependencies [73f69dc]
- Updated dependencies [04c56aa]
- Updated dependencies [f6472d7]
- Updated dependencies [57a3bb3]
- Updated dependencies [b3efeb7]
- Updated dependencies [ddd075a]
- Updated dependencies [88154be]
- Updated dependencies [e8dc61e]
- Updated dependencies [9c82146]
- Updated dependencies [5f9a987]
- Updated dependencies [744b8f5]
- Updated dependencies [ac37fc6]
- Updated dependencies [2f3e793]
- Updated dependencies [4820f55]
- Updated dependencies [462d9c4]
- Updated dependencies [78caf51]
- Updated dependencies [7d21581]
- Updated dependencies [37785ed]
- Updated dependencies [62a789b]
- Updated dependencies [2e284b2]
- Updated dependencies [d8e8d9c]
- Updated dependencies [789ad63]
- Updated dependencies [f2445c9]
- Updated dependencies [94e749b]
- Updated dependencies [ea1d916]
- Updated dependencies [2af1988]
- Updated dependencies [1b49eaf]
- Updated dependencies [ae31a19]
- Updated dependencies [e0f300b]
- Updated dependencies [0161c7f]
- Updated dependencies [e900015]
- Updated dependencies [db02d47]
- Updated dependencies [b5bdf48]
- Updated dependencies [23338c3]
- Updated dependencies [12a19a8]
- Updated dependencies [5b843fb]
- Updated dependencies [62b6a2f]
- Updated dependencies [7e5af5c]
- Updated dependencies [5b4780b]
- Updated dependencies [a933452]
- Updated dependencies [9d1d9c7]
- Updated dependencies [8140915]
- Updated dependencies [a019e52]
- Updated dependencies [e8f8f6c]
- Updated dependencies [41dcda3]
- Updated dependencies [7b48cf9]
- Updated dependencies [b5404f4]
- Updated dependencies [64fc6d5]
- Updated dependencies [b4487aa]
- Updated dependencies [1007379]
- Updated dependencies [65ca83a]
- Updated dependencies [0bfdf46]
- Updated dependencies [947d4f9]
- Updated dependencies [f764691]
- Updated dependencies [e120a5a]
- Updated dependencies [e5bd2f6]
- Updated dependencies [e650d67]
- Updated dependencies [04476e7]
- Updated dependencies [67bf2e2]
- Updated dependencies [eaaf03c]
- Updated dependencies [d17df80]
- Updated dependencies [7d0e7b5]
- Updated dependencies [c6d1cb4]
- Updated dependencies [6513c17]
- Updated dependencies [36030ff]
- Updated dependencies [79228cd]
- Updated dependencies [6117f7b]
- Updated dependencies [e533b0b]
- Updated dependencies [cdf4d9a]
- Updated dependencies [aee1806]
- Updated dependencies [c13350b]
- Updated dependencies [c13350b]
- Updated dependencies [2c1988c]
- Updated dependencies [9ca2d85]
- Updated dependencies [c13350b]
- Updated dependencies [891d345]
- Updated dependencies [c8124e5]
- Updated dependencies [a52e2ef]
- Updated dependencies [5293114]
- Updated dependencies [376a061]
- Updated dependencies [c142ced]
- Updated dependencies [211abdb]
- Updated dependencies [b3363e9]
- Updated dependencies [eda599e]
- Updated dependencies [a1a4140]
- Updated dependencies [7c7e246]
- Updated dependencies [2ef1807]
- Updated dependencies [f35cdc5]
- Updated dependencies [d03fe25]
- Updated dependencies [217e2e6]
- Updated dependencies [2672f85]
- Updated dependencies [20bc357]
- Updated dependencies [11066f6]
- Updated dependencies [916af17]
- Updated dependencies [84c86fb]
- Updated dependencies [2a2a9fb]
- Updated dependencies [86a71d1]
- Updated dependencies [c001422]
- Updated dependencies [77022a9]
- Updated dependencies [d5c75e2]
- Updated dependencies [03d26f7]
- Updated dependencies [5966c2a]
- Updated dependencies [2382580]
- Updated dependencies [9ea2bc5]
- Updated dependencies [a2e157c]
- Updated dependencies [95c4227]
- Updated dependencies [2a61116]
- Updated dependencies [52760bf]
- Updated dependencies [5543020]
- Updated dependencies [880d343]
- Updated dependencies [6e82972]
- Updated dependencies [d4df105]
- Updated dependencies [4615a18]
- Updated dependencies [f505689]
- Updated dependencies [d9fa683]
- Updated dependencies [606d577]
- Updated dependencies [4384921]
- Updated dependencies [e2798fa]
- Updated dependencies [3c628ce]
- Updated dependencies [c2d9098]
- Updated dependencies [0fd8556]
- Updated dependencies [3c7bcc0]
- Updated dependencies [4b6cac7]
- Updated dependencies [7631964]
- Updated dependencies [ac471a0]
- Updated dependencies [60ae58e]
- Updated dependencies [7f62706]
- Updated dependencies [667fa44]
- Updated dependencies [37e38d1]
- Updated dependencies [e906126]
- Updated dependencies [ce92674]
- Updated dependencies [08363a0]
- Updated dependencies [444de5b]
- Updated dependencies [a227ed7]
- Updated dependencies [7cb922e]
- Updated dependencies [1d22114]
- Updated dependencies [1eb13a0]
- Updated dependencies [c52e608]
- Updated dependencies [9613396]
- Updated dependencies [3f7b4ff]
- Updated dependencies [74155c7]
- Updated dependencies [b5f9397]
- Updated dependencies [ed77493]
- Updated dependencies [6908830]
- Updated dependencies [8b06bba]
- Updated dependencies [58a03d2]
- Updated dependencies [2bacd1a]
- Updated dependencies [e47b342]
- Updated dependencies [4c54037]
- Updated dependencies [dc530b4]
- Updated dependencies [9f601e8]
- Updated dependencies [6a9dec6]
- Updated dependencies [0f7157b]
- Updated dependencies [4dc1c7d]
- Updated dependencies [d9bef45]
- Updated dependencies [4dfd002]
- Updated dependencies [f549a0d]
- Updated dependencies [51c5227]
- Updated dependencies [82da264]
- Updated dependencies [77be690]
- Updated dependencies [4ed7ed4]
- Updated dependencies [9b9b70f]
- Updated dependencies [f5a9bc2]
- Updated dependencies [e59786e]
- Updated dependencies [2fa4ca1]
- Updated dependencies [bcf1112]
- Updated dependencies [baeb4f0]
- Updated dependencies [29488cc]
- Updated dependencies [881a3cc]
- Updated dependencies [f5a2320]
- Updated dependencies [ad6317b]
- Updated dependencies [811c30c]
- Updated dependencies [a4a85c8]
- Updated dependencies [859cb83]
- Updated dependencies [07a4e26]
- Updated dependencies [9774b78]
- Updated dependencies [8a88885]
- Updated dependencies [deb538f]
- Updated dependencies [b49ccfd]
- Updated dependencies [5b89711]
- Updated dependencies [85d95e7]
- Updated dependencies [08cd163]
- Updated dependencies [0c8a22f]
- Updated dependencies [5f7669e]
- Updated dependencies [becbe53]
- Updated dependencies [b127c8b]
- Updated dependencies [763931e]
- Updated dependencies [ec975f1]
- Updated dependencies [168f60f]
- Updated dependencies [b07d829]
- Updated dependencies [de9af8a]
- Updated dependencies [eb4204b]
- Updated dependencies [a80302a]
- Updated dependencies [a648e96]
- Updated dependencies [a47ac06]
- Updated dependencies [e4c61a7]
- Updated dependencies [cc60165]
- Updated dependencies [474f131]
- Updated dependencies [081aa6f]
- Updated dependencies [91f4c78]
- Updated dependencies [050cd82]
- Updated dependencies [4d552af]
- Updated dependencies [44d677c]
- Updated dependencies [c32944d]
- Updated dependencies [1dd780f]
- Updated dependencies [e8d0c21]
- Updated dependencies [244ca86]
- Updated dependencies [546ab3c]
- Updated dependencies [c4df271]
- Updated dependencies [c8d6f6e]
- Updated dependencies [0b51bb6]
- Updated dependencies [d9971d3]
- Updated dependencies [7dc1067]
- Updated dependencies [4f13be2]
- Updated dependencies [a41ba5c]
- Updated dependencies [189854c]
- Updated dependencies [0e3a226]
- Updated dependencies [92a67f2]
- Updated dependencies [9136327]
- Updated dependencies [bf0ae99]
- Updated dependencies [abeb375]
- Updated dependencies [cb3b6cd]
- Updated dependencies [73b7234]
- Updated dependencies [d2b97c3]
- Updated dependencies [61cc079]
- Updated dependencies [0e96e46]
- Updated dependencies [c1d44f7]
- Updated dependencies [59b794f]
- Updated dependencies [ef4efa8]
- Updated dependencies [cbb6a5c]
- Updated dependencies [fc3a36a]
- Updated dependencies [ab9fb5c]
- Updated dependencies [69787f0]
- Updated dependencies [5d022a1]
- Updated dependencies [042b9ee]
- Updated dependencies [f985b3f]
- Updated dependencies [795b6e1]
- Updated dependencies [d52d4fe]
- Updated dependencies [742cebb]
- Updated dependencies [175d789]
- Updated dependencies [f549a0d]
- Updated dependencies [427344c]
- Updated dependencies [8af76ae]
- Updated dependencies [1d4756e]
- Updated dependencies [720c5ad]
- Updated dependencies [a8d1e24]
- Updated dependencies [b85cc54]
- Updated dependencies [a36db28]
- Updated dependencies [7a8476f]
- Updated dependencies [518ca7a]
- Updated dependencies [41642b0]
- Updated dependencies [4cca74c]
- Updated dependencies [88ef03e]
- Updated dependencies [9a4932a]
- Updated dependencies [3f8817a]
- Updated dependencies [a2443e3]
- Updated dependencies [e1554b1]
- Updated dependencies [9e2caf3]
- Updated dependencies [4856789]
- Updated dependencies [81ce41a]
- Updated dependencies [85e1e4e]
- Updated dependencies [c3f4916]
- Updated dependencies [55dbbba]
- Updated dependencies [33e0385]
- Updated dependencies [dac6a08]
- Updated dependencies [72c3c86]
- Updated dependencies [2d8dba3]
- Updated dependencies [7f1a635]
- Updated dependencies [2205363]
- Updated dependencies [09fe58d]
- Updated dependencies [f9fc874]
- Updated dependencies [d62f8eb]
- Updated dependencies [d0a5ceb]
- Updated dependencies [a7586cd]
- Updated dependencies [4c5e80e]
- Updated dependencies [4b5702a]
- Updated dependencies [011b386]
- Updated dependencies [e18a162]
- Updated dependencies [394b7a1]
- Updated dependencies [ce92674]
- Updated dependencies [cf2c9b7]
- Updated dependencies [d127ff0]
- Updated dependencies [36d90fc]
- Updated dependencies [7777e8f]
- Updated dependencies [9b86cf6]
- Updated dependencies [d063a96]
- Updated dependencies [8825a06]
- Updated dependencies [5087ac6]
- Updated dependencies [677b591]
- Updated dependencies [cf7c694]
- Updated dependencies [ddd0f06]
- Updated dependencies [d77d1b7]
- Updated dependencies [0f9faa2]
- Updated dependencies [2d1ddf0]
- Updated dependencies [354b00f]
- Updated dependencies [3de535b]
- Updated dependencies [fe2e15a]
- Updated dependencies [5b79a34]
- Updated dependencies [502564d]
- Updated dependencies [603cab8]
- Updated dependencies [c757854]
- Updated dependencies [471839d]
- Updated dependencies [507b92a]
- Updated dependencies [b508244]
- Updated dependencies [df95346]
- Updated dependencies [3dede58]
- Updated dependencies [c6b6bb4]
- Updated dependencies [594508e]
- Updated dependencies [7cf42fe]
- Updated dependencies [5966c2a]
- Updated dependencies [0045682]
- Updated dependencies [7309c81]
- Updated dependencies [2f59da0]
- Updated dependencies [d56012f]
- Updated dependencies [f78dd83]
- Updated dependencies [a2cd18a]
- Updated dependencies [9051802]
- Updated dependencies [20bc1ec]
- Updated dependencies [1c625ca]
- Updated dependencies [2f8328c]
- Updated dependencies [2a6c279]
- Updated dependencies [8c8f0df]
- Updated dependencies [8ad609c]
- Updated dependencies [bbee302]
- Updated dependencies [90c2b15]
- Updated dependencies [4638aaa]
- Updated dependencies [0222d3c]
- Updated dependencies [08863dd]
- Updated dependencies [f293d45]
- Updated dependencies [56664f5]
- Updated dependencies [71f205d]
- Updated dependencies [f067930]
- Updated dependencies [414395b]
- Updated dependencies [42eeb7d]
- Updated dependencies [31cbe90]
- Updated dependencies [6b7129a]
- Updated dependencies [97ace2a]
- Updated dependencies [26e1029]
- Updated dependencies [0a936ea]
- Updated dependencies [90bbf25]
- Updated dependencies [023c00b]
- Updated dependencies [eb91eba]
- Updated dependencies [42da73d]
- Updated dependencies [01e124d]
- Updated dependencies [ef7b5ef]
- Updated dependencies [9514767]
- Updated dependencies [8f20201]
- Updated dependencies [155507e]
- Updated dependencies [643b7c7]
- Updated dependencies [7bba90b]
- Updated dependencies [8813b90]
- Updated dependencies [108ba8d]
- Updated dependencies [2a5f04a]
- Updated dependencies [4f740b0]
- Updated dependencies [7ce02eb]
- Updated dependencies [b4ad984]
- Updated dependencies [a9f32df]
- Updated dependencies [aeb9b27]
- Updated dependencies [7d27da0]
- Updated dependencies [1a15893]
- Updated dependencies [b70e534]
- Updated dependencies [7e05d8e]
- Updated dependencies [8f1851e]
- Updated dependencies [61ea810]
- Updated dependencies [2233a85]
- Updated dependencies [67452d1]
- Updated dependencies [089767f]
- Updated dependencies [a13827e]
- Updated dependencies [66d99ec]
- Updated dependencies [cb43296]
- Updated dependencies [b61afc1]
- Updated dependencies [79021fc]
- Updated dependencies [7733604]
- Updated dependencies [40e420f]
- Updated dependencies [62dd69a]
- Updated dependencies [d13004a]
- Updated dependencies [e15e679]
- Updated dependencies [2ab1257]
- Updated dependencies [0fc6219]
- Updated dependencies [061406d]
- Updated dependencies [e4c8b6c]
- Updated dependencies [acb10f6]
- Updated dependencies [605e190]
- Updated dependencies [c6c59f1]
- Updated dependencies [b0e78a8]
- Updated dependencies [f31cc8d]
- Updated dependencies [f343dc4]
- Updated dependencies [8269e32]
- Updated dependencies [74f7339]
- Updated dependencies [a6c35a2]
- Updated dependencies [c2f1002]
- Updated dependencies [4cc4fb7]
- Updated dependencies [97b6658]
- Updated dependencies [2c26040]
- Updated dependencies [f758cec]
- Updated dependencies [5b47ab5]
- Updated dependencies [b09d8d9]
- Updated dependencies [b09d8d9]
- Updated dependencies [8675db6]
- Updated dependencies [b09d8d9]
- Updated dependencies [27358d5]
- Updated dependencies [1c3da1f]
- Updated dependencies [c1f344b]
- Updated dependencies [3eb1b2b]
- Updated dependencies [9c93465]
- Updated dependencies [a34fd2e]
- Updated dependencies [ebb209c]
- Updated dependencies [76bcb83]
- Updated dependencies [59b85c0]
- Updated dependencies [889ae47]
- Updated dependencies [4f4c3fb]
- Updated dependencies [78f0be8]
- Updated dependencies [6e357ed]
- Updated dependencies [d6938bf]
- Updated dependencies [35f7fb4]
- Updated dependencies [0410522]
- Updated dependencies [63b33e6]
- Updated dependencies [f163028]
- Updated dependencies [814db6d]
- Updated dependencies [a5302c7]
- Updated dependencies [31e0be9]
- Updated dependencies [4bfd455]
- Updated dependencies [ffd2ce2]
- Updated dependencies [2a44c1d]
- Updated dependencies [7084313]
- Updated dependencies [f07808c]
- Updated dependencies [7ffc3d3]
- Updated dependencies [88346ba]
- Updated dependencies [4631592]
- Updated dependencies [62f8017]
- Updated dependencies [32ff033]
- Updated dependencies [a831df1]
- Updated dependencies [f752ee3]
- Updated dependencies [a1b61e0]
- Updated dependencies [cd6b9f2]
- Updated dependencies [2cb6d3c]
- Updated dependencies [af2a095]
- Updated dependencies [5ac93d4]
- Updated dependencies [695cfbd]
- Updated dependencies [0e043d8]
- Updated dependencies [93f267f]
- Updated dependencies [7445149]
- Updated dependencies [ec796d5]
- Updated dependencies [071d0dc]
- Updated dependencies [0024abf]
- Updated dependencies [8dd98bf]
- Updated dependencies [e87fea1]
- Updated dependencies [c65e529]
- Updated dependencies [0848bea]
- Updated dependencies [d51bed2]
- Updated dependencies [dadd1ad]
- Updated dependencies [acbf364]
- Updated dependencies [3ca34c1]
- Updated dependencies [7adc841]
- Updated dependencies [239c3a3]
- Updated dependencies [b8b3c64]
- Updated dependencies [2f2e63c]
- Updated dependencies [4845f85]
- Updated dependencies [486d526]
- Updated dependencies [94a0bbc]
- Updated dependencies [d6bfb3d]
- Updated dependencies [8a9c079]
- Updated dependencies [7b005b4]
- Updated dependencies [cc3555e]
- Updated dependencies [a2266a6]
- Updated dependencies [d25a0ec]
- Updated dependencies [89d7b35]
- Updated dependencies [94f7b6a]
- Updated dependencies [5c94f83]
- Updated dependencies [ea936f3]
- Updated dependencies [0c0fbd9]
- Updated dependencies [667b83e]
- Updated dependencies [f3141d8]
- Updated dependencies [7687f7b]
- Updated dependencies [5a84d41]
- Updated dependencies [fd3013a]
- Updated dependencies [85ec26d]
- Updated dependencies [73e576f]
- Updated dependencies [f6476fc]
- Updated dependencies [69ac82c]
- Updated dependencies [4ac12ef]
- Updated dependencies [833ed84]
- Updated dependencies [a18abf3]
- Updated dependencies [c6a4eeb]
- Updated dependencies [1659072]
- Updated dependencies [f450ae7]
- Updated dependencies [abceb0d]
- Updated dependencies [627b188]
- Updated dependencies [8d4eae7]
- Updated dependencies [c5a5996]
- Updated dependencies [0c302a7]
- Updated dependencies [b88f5e8]
- Updated dependencies [65a3a84]
- Updated dependencies [6633337]
- Updated dependencies [21676eb]
- Updated dependencies [e9cb9ab]
- Updated dependencies [42cc219]
- Updated dependencies [d7e0b42]
- Updated dependencies [3510e4a]
- Updated dependencies [f00d8d4]
- Updated dependencies [5326b36]
- Updated dependencies [aa4b90d]
- Updated dependencies [ccd9397]
- Updated dependencies [503be86]
- Updated dependencies [54299ca]
- Updated dependencies [ae490ef]
- Updated dependencies [e124711]
- Updated dependencies [dc61def]
- Updated dependencies [bca935b]
- Updated dependencies [c54c822]
- Updated dependencies [8dcc0f5]
- Updated dependencies [75b9e51]
- Updated dependencies [f61c8cf]
- Updated dependencies [e3ef52b]
- Updated dependencies [0a2f233]
- Updated dependencies [8621cdd]
- Updated dependencies [251e888]
- Updated dependencies [07f1822]
- Updated dependencies [e336549]
- Updated dependencies [3bb9340]
- Updated dependencies [1e604c4]
- Updated dependencies [04fab5e]
- Updated dependencies [183b4c4]
- Updated dependencies [7f713b6]
- Updated dependencies [d40f43a]
- Updated dependencies [2fdb36e]
- Updated dependencies [6f23667]
- Updated dependencies [cde1975]
- Updated dependencies [0bc685a]
- Updated dependencies [20526f5]
- Updated dependencies [efedd28]
- Updated dependencies [5d21a48]
- Updated dependencies [5278e11]
- Updated dependencies [c5eef1d]
- Updated dependencies [e5e7ee0]
- Updated dependencies [23dba62]
- Updated dependencies [e0f300b]
- Updated dependencies [761a0ba]
- Updated dependencies [c960170]
- Updated dependencies [19365b7]
- Updated dependencies [ba98e26]
- Updated dependencies [b7ed26d]
- Updated dependencies [a2ebea2]
- Updated dependencies [800bdb0]
- Updated dependencies [9d4dfc4]
- Updated dependencies [1059965]
- Updated dependencies [def5919]
- Updated dependencies [60b672e]
- Updated dependencies [6b441a8]
- Updated dependencies [ce0cfe9]
- Updated dependencies [04f1182]
- Updated dependencies [be87153]
- Updated dependencies [dd0f681]
- Updated dependencies [60f0dd8]
- Updated dependencies [a87c5cd]
- Updated dependencies [a47f338]
- Updated dependencies [b3a3d83]
- Updated dependencies [7a55913]
- Updated dependencies [35accbf]
- Updated dependencies [6038de7]
- Updated dependencies [fc5f536]
- Updated dependencies [5647006]
- Updated dependencies [e654bfd]
- Updated dependencies [01a7337]
- Updated dependencies [b45c71e]
- Updated dependencies [f8cfbb4]
- Updated dependencies [6e6c872]
- Updated dependencies [2598216]
- Updated dependencies [11949fc]
- Updated dependencies [2c7e62d]
- Updated dependencies [eb95d97]
- Updated dependencies [b098b0e]
- Updated dependencies [4d00b13]
- Updated dependencies [1363084]
- Updated dependencies [fa5758e]
- Updated dependencies [38f7e4f]
- Updated dependencies [eb7613c]
- Updated dependencies [c57f3cf]
- Updated dependencies [ecc9110]
- Updated dependencies [e4c2dc8]
- Updated dependencies [97faca3]
- Updated dependencies [57bab76]
- Updated dependencies [c89d18c]
- Updated dependencies [1bd2795]
- Updated dependencies [f7bd4e2]
- Updated dependencies [361bd5b]
- Updated dependencies [aac90a5]
- Updated dependencies [3da3da5]
- Updated dependencies [1e6ab15]
- Updated dependencies [b90086a]
- Updated dependencies [8186a70]
- Updated dependencies [a329cca]
- Updated dependencies [c87ef70]
- Updated dependencies [3cb0618]
- Updated dependencies [32a0874]
- Updated dependencies [6eec18c]
- Updated dependencies [4d7bebf]
- Updated dependencies [821ac7a]
- Updated dependencies [8f81731]
- Updated dependencies [7055c22]
- Updated dependencies [785a748]
- Updated dependencies [3af0354]
- Updated dependencies [866ff16]
- Updated dependencies [5a85e67]
- Updated dependencies [8b50cb3]
- Updated dependencies [a0fdc56]
- Updated dependencies [b95577a]
- Updated dependencies [0dcbc11]
- Updated dependencies [d88f3e9]
- Updated dependencies [ad5fe25]
- Updated dependencies [c183a12]
- Updated dependencies [83c161f]
- Updated dependencies [d8c4957]
- Updated dependencies [b9f930b]
- Updated dependencies [f24cb83]
- Updated dependencies [5dbbb92]
- Updated dependencies [ea90179]
- Updated dependencies [1818998]
- Updated dependencies [ce92674]
- Updated dependencies [5ef0b5b]
- Updated dependencies [8c2db68]
- Updated dependencies [22b5e54]
- Updated dependencies [0166bd5]
- Updated dependencies [8064b07]
- Updated dependencies [09ee21c]
- Updated dependencies [4a56dbd]
- Updated dependencies [289d04a]
- Updated dependencies [f549a0d]
- Updated dependencies [48fbacb]
- Updated dependencies [06df4fa]
- Updated dependencies [3fc2e48]
- Updated dependencies [c9b809f]
- Updated dependencies [e8f435c]
- Updated dependencies [32386f8]
- Updated dependencies [9b702dc]
- Updated dependencies [ab16331]
- Updated dependencies [41610f6]
- Updated dependencies [69f1dfd]
- Updated dependencies [bbe05de]
- Updated dependencies [355e951]
- Updated dependencies [a1dd1e4]
- Updated dependencies [dadb43f]
  - @objectstack/spec@17.0.0

## 17.0.0-rc.6

### Minor Changes

- f6cd635: fix(formula): the CEL pushdown compiler parses through the canonical front end, so `DEFAULT_LIMITS` finally apply to RLS/sharing predicates (#6132)

  `cel-to-filter.ts` — the ONE canonical CEL → `FilterCondition` pushdown compiler
  (ADR-0058 D1/D2/D6), consumed by the RLS path (`plugin-security`'s
  `RLSCompiler`), the sharing seeder (`plugin-sharing`), and the analytics SQL
  backend — kept a **private, limitless** parse environment of its own:

  ```ts
  new Environment({ unlistedVariablesAreDyn: true, enableOptionalTypes: true });
  ```

  no `limits`, no stdlib, no `rewriteNullableTernary`. That made the pushdown path
  the one place on the platform that answered a _different_ question from
  `celEngine.compile()` about what parses. Measured: a 300-term addition, a
  60-level parenthesis nest and a 200-element list literal all parsed there while
  the interpreter refused each one outright (`Exceeded maxAstNodes (256)` /
  `maxDepth (32)` / `maxListElements (64)`). Escalated: an 80-term conjunction, a
  40-level nest and a 200-element `$in` all reached **real pushdown SQL**,
  silently — and `isSupportedRlsExpression`, the ADR-0056 D4 authoring gate, was a
  thin wrapper over the same limitless environment, so it was no independent check
  either.

  It now parses through `parseCelToAstWithReason` — #4812's canonical entry, with
  `DEFAULT_LIMITS`, the stdlib and the #3306 null-guard rewrite. "What parses" has
  one answer again.

  **Within the limits nothing moves, and that is measured, not asserted.** Across
  the 710 sources of the pushdown corpus that both front ends accept, the only AST
  difference is `rewriteNullableTernary`'s `dyn(…)` wrap on the three null-guard
  ternaries — and a ternary faults on its own `?:` node before the lowerer
  descends into a branch, so verdict _and_ detail come out byte-identical. Pinned
  in `cel-to-filter-parse-convergence.test.ts`, which rebuilds the old environment
  to compare against.

  **Over the limits, behaviour changes — in two dated steps.**

  - **Now, during `17.0.0-rc.x` (`rc-grace`):** an over-limit predicate **still
    compiles** — nothing that enforces today stops enforcing on this upgrade — and
    emits one WARN per predicate naming the bound that was exceeded
    (`maxAstNodes` / `maxDepth` / `maxListElements` / …), the platform's value for
    it, and what the predicate itself measures (cel-js's own accounting: the
    smallest bound it parses under), plus what will happen at GA.
  - **At v17.0.0 GA (`fail-closed`):** the same predicate is **refused** —
    `{ ok: false, reason: 'parse-error', detail: 'Exceeded maxAstNodes (256)' }` —
    and the RLS path turns that into `RLS_DENY_FILTER`, i.e. zero rows, fail
    closed. A sharing rule with such a condition is not seeded.

  **The flip is one line.** `CEL_PUSHDOWN_LIMITS_MODE` in
  `packages/formula/src/cel-pushdown-limits.ts` — the single dated switch,
  shipping as `'rc-grace'`, to be set to `'fail-closed'` at the v17.0.0 GA release
  (i.e. when this package's version leaves `17.0.0-rc.x`). Both positions are
  exercised in CI today, in `@objectstack/formula` and in
  `@objectstack/plugin-security` (where the `RLS_DENY_FILTER` outcome lives), so
  the GA half is proven before it ships rather than after. Two tests are written
  to go red on that line so the flip cannot be silent.

  **If you author RLS or sharing predicates:** a predicate over any of these
  bounds is already refused everywhere else on the platform (`os build`,
  `os validate`, the interpreter). Split it, or move the logic into a hook/action
  body (`ScriptBody { language: 'js' }`), before upgrading past the rc line. The
  WARN names the predicate and its measure so you can find them.

  **New public surface**, for consumers that must _report_ a refusal rather than
  merely react to one:

  - `parseCelToAstWithReason(source, opts?)` — the reason-carrying sister entrance
    to `parseCelToAst`. Same front end, same verdict, but it distinguishes
    `'parse'` (not valid CEL) from `'bounds'` (valid CEL, over budget) and names
    the exceeded limit, its platform value, and the source's measure. Graded by
    the same by-class/by-code classifier `celEngine.compile` uses (#6223) — never
    by error prose. `parseCelToAst` is unchanged and still collapses every refusal
    to `null`.
  - `CelParseResult`, `CelBoundsOverrun`, `CelLimitKey`, `ParseCelToAstOptions`.
  - `CEL_PUSHDOWN_LIMITS_MODE`, `celPushdownLimitsMode()`,
    `setCelPushdownLimitsModeForTests()`, `CelPushdownLimitsMode`.

  `@objectstack/lint` needs no change, at either position of the switch. Its two
  enforceability gates read `isSupportedRlsExpression` and `compileCelToFilter`,
  both downstream of this switch, and both suites pin "the lint verdict IS the
  consumer's verdict" in both directions — so authoring-time reporting flips with
  the runtime by construction. An over-limit sharing `condition` is in fact
  already an authoring **error** today (`expression-invalid`, from the general
  expression rule, quoting `Exceeded maxAstNodes (256)`), because that rule has
  always gone through the canonical front end.

- 3f8817a: feat(spec,drivers,objectql,analytics,formula): `$icontains` reaches every JS evaluation face (#6520)

  The other half of #5702. That change implemented `$icontains` on the SQL family
  and correctly left the spec's `FILTER_OPERATORS` alone; this one adds the
  operator to that array and gives every remaining evaluation face an arm, in ONE
  change, because those two steps cannot be separated.

  **Why one PR.** `FILTER_OPERATORS` is not a word list, it is a runtime allowlist:
  `driver-memory`'s shape gate derives from it, and its matcher's `default:` arm
  assumes the gate already refused anything unimplemented. Measured on a branch
  that added the name early (#5701): the gate stopped refusing, the matcher fell
  through, and `match({ name: 'zzz' }, { name: { $icontains: 'acme' } })` returned
  `true` — the predicate silently dropped, every row matched. A dropped predicate
  does not narrow a query, it WIDENS it, and on an RLS read scope that is a
  permission bypass rather than a degraded feature (#3948). So the word list
  travels with the evaluators or not at all.

  **What now answers it**, all folding the same domain: `driver-memory` (query
  path, reference matcher, and the analytics/cube face), `driver-mongodb`,
  `objectql`'s `having`, `@objectstack/formula`'s `matchesFilterCondition` (the RLS
  write-side `check`), and `service-analytics`' three SQL compilers (the RLS
  lowering, the native-SQL strategy, and the `/analytics/sql` echo).

  **The fold is ASCII-only, and that is the contract, not an implementation
  detail** (#4706 Q1 = A). `$icontains: 'café'` does not match `CAFÉ`. Every face
  reads one shared definition — `foldAsciiCase` /
  `asciiCaseInsensitiveContains` / `asciiCaseInsensitiveRegexSource`, new exports
  on `@objectstack/spec/data` — because the two obvious per-package spellings are
  both wrong in the same direction: `toLowerCase()` folds the whole Unicode range,
  and so does a `RegExp` built with the `i` flag. SQLite folds ASCII only and three
  of the five drivers are SQLite underneath, so a Unicode fold on a JS face would
  re-open exactly the divergence the ruling closed. The pattern-binding faces
  (mingo, mongo) therefore emit one `[Aa]` character class per ASCII letter and
  pass NO flags; mongo's `$icontains` is the one arm in its family that does not
  set `$options: 'i'`.

  The comparand keeps the rules its SQL twin has: matched LITERALLY (`%`, `_` and
  regex metacharacters are ordinary characters), and refused when empty or
  non-string — an empty comparand matches every row, which is a predicate that
  constrains nothing.

  **User-visible effect.** A filter using `$icontains` now behaves the same on the
  in-memory double and on SQL, so an app whose tests run on one and whose
  production runs the other stops getting two answers from one filter. Downstream,
  #5814 (better-auth `Where.mode: 'insensitive'`) no longer hits a 400 on the
  memory double.

  Not changed, and still tracked: the `$contains` family still folds Unicode on
  `driver-memory`'s query path and `driver-mongodb` (#6682) — both remain DEBT rows
  in `scripts/check-driver-conformance.mjs`, now naming one open requirement each
  instead of two. `formula`'s unknown-operator posture stays a silent, fail-closed
  `false` (it governs a write-side check, where an unevaluable condition denies
  rather than widens); the decision and its limits are documented on
  `matches-filter.ts`, and no operator the spec DECLARES is answered that way any
  more.

- 6965160: feat(lint): view/page 可见性谓词的裸标识符构建期闸门 —— 坏谓词发不出去(#6128)

  新增 **error 级** 规则 `visibility-bare-identifier`:view/page 的可见性谓词
  (`visibleWhen` 及其两个已弃用别名 `visibleOn` / `visibility`)里引用了任何绑定根都解析不到的
  顶层标识符时,`os validate` / `os build` / `os lint` 一律拒收。写成 `status == 'active'`
  而不是 `record.status == 'active'` 的谓词,从此发不出去。

  按 #5149 维护者 2026-08-06 裁决的构建期半边落地(运行时 warn-once 半边已由 objectui#3541 合入)。
  本仓传统的准确表述是:fail-open 或 fail-closed 都可以裁,**静默不可以**。谓词失败仍然 fail-open
  (已发货 app 行为不变),但坏谓词不再能进入产物。

  **为什么现有两道闸都放行**(#5149 Repro 1 实测,已写进规则注释,防后人误并):
  ADR-0032 的标识符闸(`validate-expressions.ts`)解析 record 作用域的裸引用,但它的遍历只覆盖
  objects / flows / actions / sharingRules / hooks,**从不走 views 与 pages**;ADR-0089 D3b
  只判**有根**的谓词根错层(runtime 面的 `data.`、metadata 面的 `record.`),**无根**的谓词两边都不匹配。
  两闸之间正好漏掉「作者按文档示例写了裸字段名 → 谓词永远解析失败 → 控制台 fail-open 静默显示」。

  **判定由两个既有 oracle 合成,本包不自建 CEL 环境**(#4812 的教训):声明性判定取
  `@objectstack/formula` 的 `firstUndeclaredReference`(即 `validateExpression` 给 record 作用域
  裸引用定罪的同一个严格环境),AST 取规范入口 `parseCelToAst`。AST 先收集所有处于**接收者位置**
  的标识符(`a.b` / `a?.b` / `a['b']` / `a.exists(…)`)并在检查前声明它们,于是只剩「当作裸值引用」
  的标识符会被判 —— 未知**根**(`my_record.x`)交还给 ADR-0089 D3b,不在本规则射程内。

  **与 #4953(全量 vs 稀疏绑定)的边界**:#4953 实测同一求值器在两种绑定下语义相反
  (`has(record.a)` 全量 true / 稀疏 false;`record.a != null` 全量 false / 稀疏 FAULT)。本规则
  **按构造与该分叉无关** —— 它从不追问某个 KEY 在已绑定的根上是否存在,只追问标识符有没有根,
  而无根标识符在两种绑定下都解析不到。`has(record.x)` / `record.x != null` 等守卫写法在本闸门下
  一律绿,无论 #4953 最终怎么裁;已加测试钉住这条边界。

  **遍历按实测修正,否则规则生来即死**:`os build` 跑 `examples/app-showcase` 得到的唯一一条
  view 表单谓词落在 `views[0].formViews.edit.sections[0].fields[6].visibleWhen` —— 运行时 app 形状下
  `views[]` 条目是**视图容器**(`ViewSchema` 声明的自有键就是 `list` / `form` / `listViews` /
  `formViews`),`sections` 在下一层。原遍历只读 `views[].sections`,在这份 stack 上报告「干净」。
  现在覆盖容器的 `form` 与每个 `formViews.<key>`,以及仍然直接携带 `sections` 的 `defineForm` 形状;
  pages 改走共享的 `walkPageComponents`(regions、slotted 页的 `slots`、以及 `properties` 里的
  `page:tabs` / `page:accordion` / `page:card` 子树都随之覆盖,source-authored 页按其既有语义跳过)。
  `objects[].views` 明确不读 —— 该键已被 schema 立碑拒绝,读它只会造出一条永不触发的幽灵检查。
  两条既有 ADR-0089 D3b advisory 随遍历一并变得真正可达。

  注册表 tier `advisory` → `gating`(#5762 的先例):tier 声明并非自述,
  `authoring-rule-wiring.test.ts` 会读规则源码核对。

  已知盲点(已钉测试、方向安全):字段名与 CEL **类型名**相同时(`type` / `int` / `string` / `list`
  / `map` / `timestamp` …)不判 —— CEL 自身声明这些标识符,`type == 'grid'` 到检查器那里是类型
  overload 错误而非未知变量;改读 overload 消息会误杀合法的 `type(record.x) == string`。语法不通过
  的谓词同样不判,交还给拥有该判定的闸门。两者都是漏判,永远不会变成误红。

  仓内 `app-todo` / `app-crm` / `app-showcase` 三个示例 `os validate` 全部通过、零 visibility finding,
  无需修改任何示例内容。

  `@objectstack/formula` 侧:公开导出 `firstUndeclaredReference`(理由与既有的
  `collectCelRootIdentifiers` 一致 —— 绑定根集合不同的消费方需要的是同一个答案,替代方案是在消费方
  自建严格 `Environment`,而那正是 #4812 从本包消费方手里拿掉的私有前端)。

### Patch Changes

- b230e5e: fix(formula): `classifyError` grades a CEL fault by error class + code, never by the message (#6223)

  `EvalResult.error.kind` is author-facing — `@objectstack/objectql`'s `cel-fault`
  puts it in front of the author as `` `${kind}: ${first line}` `` and
  `packages/rest` re-emits it as the HTTP body's `reason`. cel-js embeds the
  author's own **source line** in `message` (`formatErrorWithHighlight`), so a
  classifier that regex-matches that text is matching text the author writes.
  PR #6202 closed the `ParseError` arm this way and left `type` / `runtime` on the
  keyword table pending a per-code audit. This is that audit, and its verdict is
  that the table goes entirely.

  Measured on cel-js 8.0.0 — one `no such overload` **evaluation** fault, four
  field names, three wrong answers:

  ```text
  record.status        > 1  ->  runtime   (right)
  record.parse_status  > 1  ->  parse     (wrong)
  record.syntax_mode   > 1  ->  parse     (wrong)
  record.type_code     > 1  ->  type      (wrong)
  ```

  `parse` is the inverse of the #6133 misdirection: the expression is
  syntactically perfect and failed on the data, and the author was told to go fix
  an expression that has nothing wrong with it.

  `classifyError` now reads only structured contract:

  - `ParseError` -> `bounds` when `code === 'limit_exceeded'`, else `parse`
    (unchanged, from #6202);
  - `EvaluationError` -> `type` for the one declaration-class code
    (`unknown_variable`, the root identifier is not bound in this scope at all),
    else `runtime`;
  - anything that is not a cel-js error -> `runtime`.

  Two findings from the audit worth recording. First, the residual keyword arm was
  **not** dormant: `matches()` is an ObjectStack stdlib binding over `new
RegExp(...)`, so an uncompilable pattern escapes as a native `SyntaxError` whose
  message echoes the pattern — and the pattern can come off the row, not just out
  of the source. `matches(record.name, record.re)` with `re = "type("` was
  graded `type`; with `"Exceeded maxAstNodes("` it was graded `bounds`. A data
  value was picking the error kind. Second, there is deliberately no `TypeError`
  arm: cel-js raises that class only from its non-evaluating `TypeChecker`, which
  runs only inside `Environment#check`, and that method catches it and _returns_
  `{ valid: false, error }`. The check-time `TypeError -> type` mapping already
  lives in `celEngine.compile`, which reads that object.

  Six evaluate-time codes change verdict from `type` to `runtime`
  (`int_conversion_error`, `uint_conversion_error`, `double_conversion_error`,
  `invalid_index_type`, `heterogeneous_list_element`,
  `invalid_comprehension_range`). Each is a fault decided against the row; every
  one of them was graded `type` only because cel-js happens to use the word "type"
  in its prose (`int() type error: cannot convert to int`). Every evaluate-time
  code the engine can reach now has a fixture pinning its `kind`.

- 5d24f4b: fix(formula): the ADR-0032 §1c retry rewrites only the operands that faulted (#7098)

  **A CEL expression could return a silently wrong boolean.** No fault, no log
  line, no failing test — `{ ok: true }` with the wrong answer. If you have
  compound CEL that mixes a numeric comparison with a string equality over
  string-serialized fields, read the "which expressions change answer" list below:
  those expressions answer differently after this fix, and the new answer is the
  right one.

  ## What was wrong

  When a comparison faults on a string-serialized numeric or date field
  (`record.rating >= 4` where `rating` reads back as `"5.0"` — #1530 / #1534),
  ADR-0032 §1c hydrates and retries. The retry hydrated the **entire scope** and
  re-ran the **entire expression**, justified by a docblock claim that it

  > can never change a comparison that already evaluated cleanly — it only rescues
  > one that already faulted.

  That claim was false, and it was load-bearing: it was the stated reason the
  hydration was allowed to be unconditional and scope-wide. The retry knows only
  that the _whole expression_ faulted, not that each sub-comparison did. So:

  ```text
  record.n >= 4 && record.s == "5.0"    with { n: "7", s: "5.0" }
    before -> { ok: true, value: false }        after -> { ok: true, value: true }
  ```

  `record.n >= 4` faults and is correctly rescued. But `record.s` was hydrated to
  the number `5` as well, so the author's deliberate string equality — **true**
  when it was evaluated the first time — became `5 == "5.0"`, which CEL answers
  `false` across types. The expression returned `false`, and nothing reported that
  a clean answer had been overruled.

  ## Which expressions change answer

  Only expressions that **already reached the §1c retry** — i.e. some operand
  faulted `no such overload`. Everything that evaluates without faulting is
  untouched. Within that set, an expression changes answer when it also contains:

  - **a string equality / inequality on a numeric-looking or ISO-date field** —
    `record.n >= 4 && record.s == "5.0"`, and the `!=` and ternary forms. Now
    answers on the string the author wrote.
  - **a string membership test** — `record.s in ["5.0", "x"]`.
  - **the same field compared as a number in one place and as a string in
    another** — `record.n >= 4 && record.n == "7"`. Both answers are now correct
    at once; previously the second was collateral damage from the first.
  - **a numeric-looking string the expression RETURNS rather than compares** —
    `record.n >= 4 ? record.s : "none"` returned the number `5`; it now returns
    the string `"5.0"`. A `Field.formula` of type text was storing a different
    value than the record held.

  One class becomes a **loud fault where it used to be silently rescued**: an
  operand whose value the rewrite cannot read before deciding — bound by a
  comprehension (`record.items.exists(i, i.price > 100)`), or behind a computed
  index. That is the deliberate trade of this fix. Rescuing an operand we cannot
  prove faulted is exactly the defect being closed, so those report the original
  `no such overload` instead of guessing. The reported error is unchanged in shape
  and message.

  ## What replaces it

  The coercion is now **per operand position** — the same discipline
  `rewriteTemporalEquality` already documents ("no field-wide trade-off"), one
  step stricter. The scope is never rewritten; the faulting operand is wrapped in
  `double(…)` or `date(…)` in place. An operand is rewritten only when all three
  hold, which makes the docblock's guarantee true by construction rather than by
  assertion:

  1. the operator **raises** on a string-versus-number/Timestamp pair instead of
     answering one, so the comparison cannot have produced an answer;
  2. the counterpart is a number or a Timestamp **in this scope**, read off the
     values in hand rather than off a static type (every field is `dyn` under
     `unlistedVariablesAreDyn`);
  3. the operand's own value is a §1c serialization artifact — an entirely-numeric
     string or an ISO-8601 date. A zip like `"02134"`, or free text, still faults
     loudly.

  Measured per operator on cel-js 8.0.0 and pinned in the new tests: `<` `<=` `>`
  `>=` `+` `-` `*` `/` `%` **fault** on a mixed pair and are eligible. `==`, `!=`
  and `in` **answer** across types — CEL equality is total — so they already had
  an answer and are never rewritten. That measurement is the root of the defect:
  the string equality above never faulted at all.

  `Field.date` strings not matching a Timestamp under `==` remains owned by
  `rewriteTemporalEquality`, which wraps them statically on the clean path, where
  both sides are known from the source instead of inferred from an unrelated
  conjunct's fault.

  ## Reach

  `celEngine.evaluate` — the only home of this retry — does **not** reach RLS.
  Row-level security compiles its `using` / `check` predicates through
  `compileCelToFilter` (SQL pushdown) and `matchesFilterCondition` (write-side
  post-image), and declared sharing rules do the same; neither calls this
  evaluator. No access-control decision could be inverted by this.

  It does reach write-gating decisions, which is why the behaviour was not
  acceptable as documented: validation-rule predicates and `when` conditionals,
  `readonlyWhen`, hook `condition`s, automation/flow conditions, and formula
  fields and default values. A validation rule is **fail-closed** on a fault
  (#4649) — but a silently flipped boolean is not a fault, so a rule that should
  have rejected a write instead read as "not violated" and let it through.

- 29b94ed: fix(formula): the CEL hydration retry arms off cel-js's structured code, not the phrase "no such overload" (#6679)

  `celEngine.evaluate` catches a fault and asks `isNumericOverloadError` whether to
  hydrate string-serialized numeric / date fields and re-evaluate once — the
  ADR-0032 §1c accommodation for `Field.rating` → `"5.0"` and `Field.date` →
  `"2026-06-20"` (#1530, #1534). That question was answered by
  `/no such overload/i.test(err.message)`: the last message-text read in
  `cel-engine.ts` that armed behaviour after #6223 / PR #6677 closed the same hole
  in `classifyError`. It now reads
  `err instanceof EvaluationError && err.code === 'no_such_overload'`, the same
  class-and-code rule `classifyCelFault` already follows one function below.

  The phrase was reachable from a **native** throw, not only from cel-js. Our
  `matches()` stdlib binding is `new RegExp(String(re)).test(...)`, so an
  uncompilable pattern escapes cel-js unwrapped as a `SyntaxError` echoing the
  pattern verbatim — `Invalid regular expression: /no such overload(/` — which
  matched. The pattern can be written in the source or read off a row via
  `matches(record.name, record.re)`.

  The filing recorded this as observation-class, expecting the consequence to be
  nil because the retry re-throws the original error. Measuring it for the fix
  found one case where it is not nil, so this ships as a fix rather than a
  tolerance removal: when hydration lets the expression short-circuit around the
  throwing call, the spurious retry **succeeds** and returns a value where the
  fault was the right answer.

  ```text
  record.s == "5.0" ? matches(record.name, "no such overload(") : false
    { s: "5.0", name: "x" }   ->  was: ok, false        now: the regex fault
  record.s == "5.0" ? matches(record.name, "(") : false
    { s: "5.0", name: "x" }   ->  the regex fault       (unchanged)
  ```

  Evaluation 1 takes the `matches(...)` branch and throws natively; the phrase
  armed the retry; hydration made `record.s` the number `5`, so `5 == "5.0"` went
  false, the ternary took the other branch, and `matches` was never called. Two
  expressions that differ only in whether a regex literal happens to contain the
  phrase no longer disagree about whether they fault.

  The behaviour change is one-directional and narrow. A genuine cel-js
  `no_such_overload` still arms the retry and every §1c hydration behaves exactly
  as before; only a native throw whose message merely contains the phrase stops
  arming it. Faults are otherwise unchanged — a native throw carries no cel-js
  contract, so it is still reported as `runtime` (#6223).

- 07c68b0: fix(formula): 括号/引号/转义等 parse 期错误不再被误报为 `runtime`

  `celEngine` 的错误分类此前完全靠**错误文案关键词**判定,而 cel-js 8.0.0 的 parse 期错误有约 19 种措辞,只有 3 种含 `parse` / `unexpected` / `syntax`。其余整类 —— 最典型的括号/方括号/花括号不配对(`Expected RPAREN, got EOF`)、未闭合字符串、非法转义、保留字 —— 全部落到默认值 `runtime`。

  `kind` 不是内部字段:它被原样拼进作者可见的写入拒绝文案(`@objectstack/objectql` 的 `rule-validator` / `cel-fault`)与 REST 错误响应体的 `reason`。少写一个右括号的校验规则,作者读到的是 `(runtime: …)` —— 指向数据与求值期,而真正该改的是表达式本身,与 ADR-0032 D1d 的"消息面向自纠"相悖。

  改为按 cel-js 抛出的**错误类**判定:`ParseError` → `parse`(其中 `code: 'limit_exceeded'` 仍 → `bounds`,cel-js 的越界一律由 parser 抛出)。这一层不再读文案,因此也修掉了关键词方案无法修的一格:cel-js 会把**作者自己的源码行**嵌进 `message`(`formatErrorWithHighlight`),于是字段名能决定错误分类 —— 实测 `((record.type_id)` 这条普通的括号不配对,此前被判为 `type`,只因回显的源码里含子串 "type"。

  `type` / `runtime` 两支暂仍走原关键词表:cel-js 的 `TypeChecker` 按**阶段**而非按故障选择错误类(`isEvaluating ? evaluationError : typeError`),同一个 `unknown_variable` 在 check 期是 `TypeError`、在 eval 期是 `EvaluationError`,整体结构化会改变这些既有判定。审计见 #6133。

  kind 词表本身(`parse` / `type` / `runtime` / `bounds` / `dialect`)未变,消费方未改。

- e9b5265: fix(formula,lint): `current_user` becomes a declared root, and its field-level rejection becomes a real rule (#6290)

  `@objectstack/formula` told two stories about one root. `introspectScope` handed
  `current_user` to authors as a legal namespace and `checkRoleCatalog`'s four
  position-membership regexes all lead with it — both correct, because ADR-0068 D1
  makes `current_user` THE canonical spelling and `buildScope` really does mount
  the same `EvalUser` under it. Only `cel-engine.ts`'s `SCOPE_ROOTS` disagreed, so
  the strict environment read the blessed spelling as a BARE FIELD REFERENCE while
  its two aliases (`user`, `ctx`) passed unremarked.

  Three things change.

  **1. `SCOPE_ROOTS` declares `current_user`.** That list is a "never faults"
  baseline, not a per-surface contract, and it now advertises exactly what the
  package advertises elsewhere. A new pin asserts the property directly: every
  root `introspectScope` reports must resolve in the strict env.

  **2. The wrong prescription is gone.** Because the rejection used to fall out of
  the baseline's omission, the author got the GENERIC bare-field diagnostic —
  "Write `record.current_user`". That shape binds on no layer of the platform, so
  an author who followed the message ended up with something strictly worse than
  what they started with, still silent. The field-level verdict now comes from a
  rule of its own in `@objectstack/lint`, which names the real failure (unbound ⇒
  fault ⇒ visibility falls back to `true` ⇒ the field a `current_user` test was
  meant to hide stays visible for everyone, #6146) and prescribes surfaces that
  exist: move the predicate to the option's own `visibleWhen`, declare field-level
  security on a permission set (`fields: { '<object>.<field>': { readable: false } }`),
  or rewrite it against `record`. It covers `visibleWhen`, `readonlyWhen` and
  `requiredWhen`, which share the one evaluator.

  **3. Per-option `visibleWhen` is validated at all.** `validate-expressions.ts`
  walked field-level conditional rules and stopped there, so `SelectOption.visibleWhen`
  — an authorable CEL slot the client filters on AND the server enforces — reached
  compile, validate and run time checked by nobody. A bare field reference, a
  reference to a field that does not exist, a syntax error or a template-dialect
  predicate in an option all shipped in silence, and the option simply never
  offered itself. Options are now walked, located by option value, on the same
  `record` scope as their host field.

  The two surfaces deliberately give opposite verdicts on `current_user`, because
  their evaluators differ: field-level rules go through `evalFieldPredicate`
  (`record` + `previous` + `parent`, never a user), options through
  `resolveCascadingOptions` against the host's predicate scope, which does bind it
  (ADR-0068 / objectui#2284). The showcase's role-gated option
  (`'admin' in current_user.positions`) had never met this rule before and is now
  pinned as the legal usage it is.

  Sweep: `objectstack validate` is clean on all three example apps
  (`app-showcase`, `app-crm`, `app-todo`) with the option walk active — zero new
  findings, including the showcase object that carries both a record-scoped
  cascade and the role-gated option.

- d5e9f6e: 字段级 `*When` 的未绑定根检查:黑名单翻成白名单,并把因果句按槽位分档

  同一段诊断上的两条**正交**分档轴,一次设计通过 —— 分开做会把这段文案写两遍,
  且第二遍推翻第一遍。

  ## 轴一:根集合从 3 项黑名单翻成 3 项白名单(#6713)

  字段级 `visibleWhen` / `readonlyWhen` / `requiredWhen` 实测只绑 `record`、
  `previous`、`parent` 三个根,三处独立证据一致:服务端
  `rule-validator.ts` 的两处绑定(`readonlyWhen` 绑
  `{ record, previous, extra: { parent } }`,`requiredWhen` 绑
  `{ record, previous, ...parentScope }`);客户端 `evalFieldPredicate` 绑
  `record` + `previous` + 调用方 `scope`,而 objectui 全部五个字段级调用点
  (`form.tsx` ×3、`WizardForm.tsx`、`GridField.tsx`)传的 `scope` 只可能是
  `undefined` 或 `{ parent }`;作者端 objectui 的
  `FIELD_RULE_ROOTS = ['record', 'previous', 'parent']`,注释明写 "nothing else"。

  而检查此前是一张**黑名单** —— #6584 一项、#6711 三项
  (`current_user` / `user` / `ctx`)。黑名单在这个面上结构性地追不上
  `SCOPE_ROOTS`:每新增一个根都要有人记得抄过来(`current_user` 自己就是 #6290
  加进去、#6584 才被发现的)。实测有 **21 个根**落在这条缝里,它们同样未绑定、
  同样 fault、而且同样**静默** —— 都在 `SCOPE_ROOTS` 里,所以裸引用检查也从不
  报它们。其中两个是高可信度的作者笔误而非理论成员:

  - `os.user.id` —— ADR-0068 D1 的**第四种**用户拼写(`buildScope` 把同一个
    `EvalUser` 挂在 `current_user` / `user` / `ctx.user` / `os.user` 下),#6711
    收了三种,`os` 这一支没收;
  - `data.status == 'x'` —— `data` 是**元数据表单**里同一个 `visibleWhen` 键的
    **合法**根(`view.zod.ts`:"Root: `record` … in runtime forms, or `data` in
    metadata forms"),两种表单同一个键名、不同的根。

  判定改为 `SCOPE_ROOTS` 成员减去白名单,列表直接从 `@objectstack/formula` 取,
  不在消费端重述 —— 因此 `SCOPE_ROOTS` 将来新增的成员自动被覆盖。

  处方随之**按根分档**:用户根(`current_user` / `user` / `ctx` / `os`)保留原有
  的选项级 `visibleWhen` 与权限集 FLS 两条用户向处方;`data` 给出元数据表单 vs
  运行期表单的解释;其余根给出通用的「改写成 `record` 谓词」。此前只有用户向处方,
  对写了 `data.type == 'select'` 的作者是答非所问。

  ## 轴二:因果句按槽位分档(#6716)

  三个槽位此前共用一句「falls back to VISIBLE … showing for everyone」,而这句话
  只对其中一个精确。三格全部**实测**,每格量了两端:

  - **`visibleWhen` —— 仅客户端、fail-OPEN,原文案正确。** 服务端根本不评估字段级
    `visibleWhen`(`ConditionalFieldDef` 无此成员,`fieldsNeedPrior` 只看
    `requiredWhen || readonlyWhen ||` 选项可见性),唯一裁决来自渲染端,
    `resolveFieldRuleState` 对可见性传 `fallback: true`。
  - **`readonlyWhen` —— 两端方向相反,服务端说了算,原文案是反的。** 服务端
    `isReadonlyWhenLocked` 命中 `unknownVariableOf` 后返回 `true`(#4889 的
    carve-out,其触发条件正是未绑定根这一类),`stripReadonlyWhenFields` 随即把该
    字段从 payload 中删除;客户端 `resolveFieldRuleState` 传 `fallback: false`,
    表单仍渲染为可编辑。按 ADR-0057 D10(server enforces, client is courtesy)以
    服务端为准:作者改了字段、保存报成功、值静默不落库。原文案告诉作者「对所有人
    可见」—— 失败方向与排障方向都相反。
  - **`requiredWhen` —— 两端都 fail-OPEN,且与可见性无关。** 服务端记日志后
    `continue`(#4977 明确没有采用 #4889 的 carve-out),客户端 `fallback: false`,
    两端都不强制,记录带着空字段保存成功。原文案在这里不只是不精确,而是说错了
    字段的哪个属性。

  `conditionalRequired` 在 `FieldSchema` 里是 `retiredKey`(按名字拒绝),解析后的
  编译路径上该分支是惰性的,因此给它一条与槽位无关的通用句,而不是编造第四格测量。

  ## `@objectstack/formula`

  `SCOPE_ROOTS` 改为公开导出。一个绑定**封闭**根集合的面,必须能说出它**不**绑定
  的那些根,而那个补集就是 `SCOPE_ROOTS` 减去该面自己的白名单;消费端手抄的列表
  追不上这张表。注意它不能用 `firstUndeclaredReference` 替代:严格环境同时声明了
  CEL 的**类型名**,`type(record.x) == string` 里的 `string` 会被判成「能解析的根」
  —— 实测按可解析性判定会误杀这条合法谓词(1 例),按 `SCOPE_ROOTS` 成员判定不会。

- cafec0a: `validateExpression`: give an over-budget expression a SIZE prescription instead of the dialect trailer (#7073)

  ADR-0032's shared validator appended one trailer to every `celEngine.compile`
  refusal, byte for byte — `— predicates are bare CEL (e.g. \`record.rating >= 4\`).`
  That sentence is right for a dialect mistake and actively wrong for a **bounds**
  refusal: an 80-clause conjunction is already bare CEL, perfectly good syntax, and
  merely over the platform's parse budget. The author was told to change the one
  thing that was never wrong; an AI author, which obeys the last sentence it was
  handed, rewrites the dialect and regresses. Reported by #6833's measurement.

  The refusal is unchanged — same inputs refused, same `Exceeded maxAstNodes (256)`
  front half from cel-js. Only the prescription is now class-aware: a `bounds`
  verdict (read off the engine's own `error.kind`, with the exceeded bound named by
  `parseCelToAstWithReason`) produces

  > invalid CEL predicate: Exceeded maxAstNodes (256) … — this is valid CEL that
  > exceeds the `maxAstNodes` budget (limit 256) — a SIZE fault, not a dialect
  > mistake, so re-spelling the expression will not fix it. Shrink it (fewer
  > clauses, shallower nesting, fewer list elements), or precompute the heavy part
  > into a stored field and reference that field instead. …

  while a genuine dialect/syntax fault keeps the old trailer verbatim. Fixed once at
  the producer, so all ~10 expression slots benefit — build, metadata registration,
  lint's `validateStackExpressions`, and the `validate_expression` tool. The
  remedies are deliberately slot-generic: the slots' combination semantics differ,
  so PR #6831's RLS-specific "splitting the top-level `&&` widens the grant" is not
  portable and splitting is offered only with a caveat.

  Also documents, text-only, the completeness gap in `cel-pushdown-limits.ts`'s
  "nothing else needs to move at GA": a third lint gate (`validateStackExpressions`)
  covers the same `sharingRules[].condition` and is mode-agnostic, so during the
  rc grace window lint is stricter than the runtime — benign, tightening-direction,
  and self-healing at GA. No behaviour change there.

- Updated dependencies [3d5c090]
- Updated dependencies [e5bd768]
- Updated dependencies [e027b3e]
- Updated dependencies [c2429b0]
- Updated dependencies [445a0c2]
- Updated dependencies [f6609e6]
- Updated dependencies [a70358a]
- Updated dependencies [97e7e3c]
- Updated dependencies [8828b9e]
- Updated dependencies [53068c1]
- Updated dependencies [ee58392]
- Updated dependencies [f16e54e]
- Updated dependencies [06be54e]
- Updated dependencies [259459d]
- Updated dependencies [3f7f14e]
- Updated dependencies [6968885]
- Updated dependencies [eaed61f]
- Updated dependencies [debe2f6]
- Updated dependencies [97b0798]
- Updated dependencies [43a7a8d]
- Updated dependencies [73f69dc]
- Updated dependencies [04c56aa]
- Updated dependencies [b3efeb7]
- Updated dependencies [ddd075a]
- Updated dependencies [88154be]
- Updated dependencies [e8dc61e]
- Updated dependencies [2f3e793]
- Updated dependencies [d8e8d9c]
- Updated dependencies [94e749b]
- Updated dependencies [ea1d916]
- Updated dependencies [ae31a19]
- Updated dependencies [e0f300b]
- Updated dependencies [62b6a2f]
- Updated dependencies [5b4780b]
- Updated dependencies [a933452]
- Updated dependencies [8140915]
- Updated dependencies [7b48cf9]
- Updated dependencies [b5404f4]
- Updated dependencies [f764691]
- Updated dependencies [e120a5a]
- Updated dependencies [e650d67]
- Updated dependencies [04476e7]
- Updated dependencies [79228cd]
- Updated dependencies [b3363e9]
- Updated dependencies [2ef1807]
- Updated dependencies [d03fe25]
- Updated dependencies [2672f85]
- Updated dependencies [11066f6]
- Updated dependencies [916af17]
- Updated dependencies [84c86fb]
- Updated dependencies [2a2a9fb]
- Updated dependencies [a2e157c]
- Updated dependencies [95c4227]
- Updated dependencies [2a61116]
- Updated dependencies [d4df105]
- Updated dependencies [e2798fa]
- Updated dependencies [0fd8556]
- Updated dependencies [74155c7]
- Updated dependencies [6908830]
- Updated dependencies [8b06bba]
- Updated dependencies [4c54037]
- Updated dependencies [0f7157b]
- Updated dependencies [d9bef45]
- Updated dependencies [f549a0d]
- Updated dependencies [82da264]
- Updated dependencies [9b9b70f]
- Updated dependencies [f5a9bc2]
- Updated dependencies [881a3cc]
- Updated dependencies [ad6317b]
- Updated dependencies [8a88885]
- Updated dependencies [5f7669e]
- Updated dependencies [becbe53]
- Updated dependencies [b127c8b]
- Updated dependencies [a80302a]
- Updated dependencies [474f131]
- Updated dependencies [050cd82]
- Updated dependencies [4d552af]
- Updated dependencies [44d677c]
- Updated dependencies [c32944d]
- Updated dependencies [1dd780f]
- Updated dependencies [c8d6f6e]
- Updated dependencies [92a67f2]
- Updated dependencies [9136327]
- Updated dependencies [bf0ae99]
- Updated dependencies [cb3b6cd]
- Updated dependencies [73b7234]
- Updated dependencies [d2b97c3]
- Updated dependencies [59b794f]
- Updated dependencies [fc3a36a]
- Updated dependencies [69787f0]
- Updated dependencies [5d022a1]
- Updated dependencies [042b9ee]
- Updated dependencies [f549a0d]
- Updated dependencies [a36db28]
- Updated dependencies [3f8817a]
- Updated dependencies [a2443e3]
- Updated dependencies [e1554b1]
- Updated dependencies [4856789]
- Updated dependencies [c3f4916]
- Updated dependencies [33e0385]
- Updated dependencies [2205363]
- Updated dependencies [09fe58d]
- Updated dependencies [d0a5ceb]
- Updated dependencies [e18a162]
- Updated dependencies [d127ff0]
- Updated dependencies [9b86cf6]
- Updated dependencies [8825a06]
- Updated dependencies [5087ac6]
- Updated dependencies [2d1ddf0]
- Updated dependencies [354b00f]
- Updated dependencies [3de535b]
- Updated dependencies [fe2e15a]
- Updated dependencies [c6b6bb4]
- Updated dependencies [2f59da0]
- Updated dependencies [8ad609c]
- Updated dependencies [bbee302]
- Updated dependencies [08863dd]
- Updated dependencies [56664f5]
- Updated dependencies [31cbe90]
- Updated dependencies [90bbf25]
- Updated dependencies [eb91eba]
- Updated dependencies [42da73d]
- Updated dependencies [643b7c7]
- Updated dependencies [1a15893]
- Updated dependencies [b70e534]
- Updated dependencies [2233a85]
- Updated dependencies [62dd69a]
- Updated dependencies [e15e679]
- Updated dependencies [2ab1257]
- Updated dependencies [4cc4fb7]
- Updated dependencies [2c26040]
- Updated dependencies [f758cec]
- Updated dependencies [78f0be8]
- Updated dependencies [35f7fb4]
- Updated dependencies [a5302c7]
- Updated dependencies [7084313]
- Updated dependencies [0e043d8]
- Updated dependencies [dadd1ad]
- Updated dependencies [2f2e63c]
- Updated dependencies [486d526]
- Updated dependencies [89d7b35]
- Updated dependencies [85ec26d]
- Updated dependencies [f6476fc]
- Updated dependencies [4ac12ef]
- Updated dependencies [b88f5e8]
- Updated dependencies [42cc219]
- Updated dependencies [d7e0b42]
- Updated dependencies [3510e4a]
- Updated dependencies [aa4b90d]
- Updated dependencies [54299ca]
- Updated dependencies [dc61def]
- Updated dependencies [251e888]
- Updated dependencies [183b4c4]
- Updated dependencies [2fdb36e]
- Updated dependencies [20526f5]
- Updated dependencies [c5eef1d]
- Updated dependencies [e0f300b]
- Updated dependencies [761a0ba]
- Updated dependencies [be87153]
- Updated dependencies [60f0dd8]
- Updated dependencies [a87c5cd]
- Updated dependencies [a47f338]
- Updated dependencies [2598216]
- Updated dependencies [2c7e62d]
- Updated dependencies [eb7613c]
- Updated dependencies [ecc9110]
- Updated dependencies [f7bd4e2]
- Updated dependencies [361bd5b]
- Updated dependencies [1818998]
- Updated dependencies [09ee21c]
- Updated dependencies [f549a0d]
- Updated dependencies [3fc2e48]
- Updated dependencies [e8f435c]
- Updated dependencies [41610f6]
  - @objectstack/spec@17.0.0-rc.6

## 17.0.0-rc.5

### Patch Changes

- Updated dependencies [e8f8f6c]
- Updated dependencies [7f713b6]
- Updated dependencies [c960170]
- Updated dependencies [def5919]
- Updated dependencies [ce0cfe9]
- Updated dependencies [1363084]
  - @objectstack/spec@17.0.0-rc.5

## 17.0.0-rc.4

### Minor Changes

- 0f17114: fix(driver-sql,driver-memory,formula)!: `{ field: {} }` 一律拒收 —— 零个操作符的字段约束不再在四个后端有三个答案 (#5240)

  `{ a: {} }`(一个字段,后面跟零个操作符)是 `FilterConditionSchema` 今天**声明合法**的形状,
  而同一个 filter 在同仓四条路径上有三个答案:

  | 路径                                | 改前                                                                                            | 改后                          |
  | ----------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------- |
  | `driver-sql`,顶层 plain map         | 抛 `INVALID_FILTER`(#5041 的比较数闸门)                                                         | 抛 `INVALID_FILTER`(专用消息) |
  | `driver-sql`,`$and`/`$or`/`$not` 内 | 遍历零个操作符 → 不产出任何 SQL → **TRUE(匹配全表)**                                            | 抛 `INVALID_FILTER`           |
  | `driver-memory`                     | 实时路径经 mingo 变成「字段深等于空文档」;参考匹配器落到 `JSON.stringify` 结构相等 → 顺带 FALSE | 抛 `INVALID_FILTER`           |
  | `@objectstack/formula`              | `keys.length === 0` 显式 fail-closed → FALSE                                                    | 抛 `INVALID_FILTER`           |

  于是 `{ $or: [ { a: {} }, { b: 2 } ] }` 在 SQL 上编译成 `(b = 2)` —— 既不是「零约束即 TRUE」
  该给的全表,也不是两个 JS 后端给的 FALSE,而是**子句被 knex 连同空分组一起丢掉**的结果;
  而 `driver-sql` 自己内部就不自洽:同一个 `{ a: {} }` 写在顶层被响亮拒收,包进一层 `$or`
  就变成静默的 TRUE。

  维护者拍板取**拒收**(不取 TRUE、不取 FALSE):这个形状几乎必然是编写期事故 ——
  筛选器记下了字段却没记下操作符,或生成的元数据把操作符弄丢了 —— 让它在编写期就炸,
  好过在某个后端上安静地多返回或少返回几行。与 #5041 已在 driver-sql 顶层建立的先例一致,
  本次只是把同一道闸门补进组合子内部。四个后端(第四个是继承 `SqlDriver` 的
  `driver-sqlite-wasm`)现在给出同一个 `INVALID_FILTER` / 400,消息里指名出事的位置
  (如 `filter.$or[0].stage`)。

  **⚠️ 可观察的行为变更 —— RLS `check` 求值路径。** `@objectstack/formula` 的
  `matchesFilterCondition` 是 `plugin-security` 对 insert/update **后像**执行行级 `check`
  的那条路径(没有查询可下推,这个求值器就是执行本身)。它改为抛出后,落在 #4775
  「求不出值 = 该次操作失败」的既定姿态上。这不只是「拒绝得更响」——有一类结果直接翻转:

  | `check` 策略                                    | 改前                                  | 改后                     |
  | ----------------------------------------------- | ------------------------------------- | ------------------------ |
  | `{ a: {} }`                                     | FALSE → 写入被拒(403)                 | 抛出 → 该次写入失败(400) |
  | `{ $or: [ { a: {} }, { owner: '{userId}' } ] }` | FALSE 被另一析取项吸收 → 写入**放行** | 抛出 → 该次写入失败      |
  | `{ $not: { a: {} } }`                           | `!false` → 写入**放行**               | 抛出 → 该次写入失败      |

  后两行是**原本能成功、现在会失败**的写入。这是拍板的目的而非副作用:一条含
  `{ field: {} }` 的权限规则,是一条作者弄丢了操作符的规则,它的含义不该取决于四个后端里
  哪一个在求值。升级后请检查 `check`/`using` 策略里是否存在零操作符的字段约束——
  错误消息会指名位置。

  同一条改动也让 `@objectstack/driver-memory` 的两个过滤面(经 mingo 的实时查询路径,
  与跨后端一致性套件所用的 `memory-matcher` 参考匹配器)第一次对这个形状给出同一个答案。

  非空形状**逐字符不变**:普通比较、`$in`、`$or`/`$and` 组合、`$not` 的 #5146 NULL-safe 改写,
  编译出的 SQL 文本与匹配结果都与改前相同;`{}`(零个键的**节点**,#5134 的布尔单位元)
  与 `{ field: {} }` 是两个不同形状,前者的语义不受本次影响。

  注:本次收紧的是**实现**。`packages/spec` 的 `FilterConditionSchema` 仍然声明这个形状合法
  (非递归半边是 `z.record(z.string(), z.unknown())`),即实现现在比已声明的契约更严;
  契约收窄与 `FILTER_LOGIC_CASES` 补条归 spec 车道另行处理。

- 58f3220: 新增规范 parse-to-AST 入口 `parseCelToAst(source)`,并 re-export AST 节点类型 `CelAstNode`(#4812)。

  `parseCelToAst` 与 `compile` / `evaluate` / `collectCelRootIdentifiers` 共用同一条前端链路
  ——#3306 的 `rewriteNullableTernary` 重写、`DEFAULT_LIMITS` 边界、以及注册了 stdlib 的
  `unlistedVariablesAreDyn: true` 环境 —— 因此全仓对「什么能解析」只有一个答案。此前消费方
  若自建 `new Environment(...)`,拿到的是一份**不带 limits** 的答案:它会解析、并进而推理
  `compile()` 直接拒绝的表达式。

  `parseCelToAst` 只做 parse,不做 check(后者是 `compile()` 的职责):解析成功但类型检查失败的
  表达式(大量 `dyn` 操作数的谓词即是)仍然会拿到 AST。解析失败返回 `null` 而不抛错。

  `CelAstNode` 的 re-export 补上了一个既有缺口:`lowerCelAst` 一直接收 cel-js 的 `ASTNode`,
  而该类型从未导出,消费方只能越过本包直接依赖 `@marcbachmann/cel-js` —— 这正是第二个解析入口
  的成因。

- bf1edef: feat(formula,lint): wire ADR-0056 D4's RLS authoring gate, from the runtime's own predicate (#4983)

  `isSupportedRlsExpression` has carried the same docblock since ADR-0056 D4:
  "exposed so an authoring-time gate (`objectstack compile`) can REJECT a
  predicate the runtime would silently drop … A `false` here means 'this
  predicate will never enforce'." It had **no non-test consumer anywhere** — the
  function written to fix declared-but-never-read was itself declared and never
  read. This lands the consumer, in two steps that had to happen in this order.

  **1. `sqlPredicateToCel` and `isSupportedRlsExpression` move FROM
  `@objectstack/plugin-security` (`src/rls-compiler.ts`) TO `@objectstack/formula`
  (`src/rls-predicate.ts`), and are exported from its root.** Executable code
  unchanged — a change of address, not of behaviour; `plugin-security` now imports
  them from `@objectstack/formula` and keeps no copy, so there is still exactly
  one definition. No import path outside the two packages changes: neither symbol
  was ever exported from `@objectstack/plugin-security`'s entry point. The move is
  what makes step 2 possible at all — `@objectstack/lint` may depend on
  `@objectstack/spec` and never on a runtime, so with the predicate living in a
  runtime the gate's only other door was copying the SQL→CEL bridge, whose
  boundary conditions (quoted literals are never rewritten; canonical CEL passes
  through unchanged) _are_ the gate's red/green line. A fork drifting by one
  character rejects policies the runtime executes correctly — the false-positive
  direction, which is worse than the gap. ADR-0058 D1 asks for a single canonical
  shape gate; the bridge is part of that gate.

  **2. New `@objectstack/lint` rule `validateRlsPredicateEnforceability`,
  `error`, on all three authoring commands**, over
  `permissions[].rowLevelSecurity[].using` and `.check`:

  - **`rls-predicate-unenforceable`** — parses as CEL, outside the pushdown
    subset: a function call (`size(...)`, `has(...)`), arithmetic, a ternary, a
    cross-object path (`record.account.region`).
  - **`rls-predicate-unparseable`** — does not parse as CEL even after the legacy
    SQL bridge (`=` → `==`, `IN` → `in`): SQL `AND` / `OR` / `LIKE`, a subquery.
    Its own id because the fix is different — write CEL (`&&`, `||`), not a
    different shape.

  What the gate prevents, measured through `plugin-security` rather than inferred:
  `RLSCompiler` drops the policy and logs one request-time WARN. On the read path,
  when it is the only applicable policy, `compileFilter` returns the
  `RLS_DENY_FILTER` sentinel instead, which is AND-ed onto the where clause — so
  every select / update / delete on the object matches **zero rows**. On the
  ADR-0058 D4 write path the post-image `check` becomes that same sentinel, which
  no record satisfies, so every insert / update fails with `PermissionDeniedError`.
  The runtime fails closed, which is why this was survivable: the result is not a
  hole but a policy that reads as an authorization and behaves as a blanket
  refusal, with nothing at authoring time pointing at the line that caused it.

  Fix a flagged predicate by rewriting it inside the lowerable subset — `==` `!=`
  `>` `<` `>=` `<=`, `in`, `&&` `||` `!`, `== null` / `!= null`, and
  `startsWith` / `endsWith` / `contains` over single-column field paths (ADR-0058
  D2), against a literal or a `current_user.*` value. Two specific migrations:
  `has(x)` / `size(x) > 0` → `x != null` (a function call is correct in an object
  _validation_ rule, which is interpreted, and wrong here, where the predicate is
  compiled to a filter); and a related record's field → denormalise it onto this
  object (formula/rollup) and test that column, since RLS cannot join (ADR-0055).

  Same construction as the sharing-rule gate (#4698): the rule does not model the
  consumer or grep for it — it calls `isSupportedRlsExpression`, the exact
  function `RLSCompiler.compileFilter` consults to decide whether a dropped policy
  earns its warning, so the two verdicts are one boolean by construction, pinned
  in both directions over a shared corpus. Measured before shipping: every RLS
  predicate declared anywhere in this repo — the `plugin-security` platform seeds,
  the examples, the dogfood fixtures, the authoring skill — is supported, so the
  gate turns nothing red that works today. Unlike the sharing-rule gate, CEL
  _syntax_ is reported here rather than deferred to `expression-invalid`:
  `validateStackExpressions` does not walk `rowLevelSecurity` at all, and could not
  judge this field correctly if it did, because `owner_id = current_user.id` is a
  CEL syntax error and a working RLS predicate at the same time.

### Patch Changes

- 07f1822: fix(formula): `matchesFilterCondition` 的 `$exists` 改读「有值」,与 `$null` 成严格互补

  **行为变更,影响 RLS 写侧 `check` 的判定。** `{ x: { $exists: true } }` 对
  `{ x: null }` 以前答 `true`(键存在),现在答 `false`(没有值)。

  `matchesFilterCondition` 是 RLS `check` 子句(insert/update 的 post-image)的求值器 ——
  写路径上没有查询可以下推,只能逐记录判定。它此前把 `$exists` 读成「键是否存在」
  (`actual !== undefined`),而 `driver-sql` 一直把同一个算子编译成 `IS NOT NULL`。
  于是同一条规则里的 `$exists`,写侧放行的记录读侧看不见。

  2026-08-06 裁定取「有值」,理由是另一种读法在最要紧的地方**无法兑现**:SQL 里列
  **就是** schema,一行不可能「缺一个键」,所以 `driver-sql` 除了 `IS NOT NULL` 别无
  可编译的东西。字段的存在性是 **schema** 的属性,不是**记录**的属性;spec 若声明
  「键是否存在」,就是在承诺两个后端永远交付不了的语义。因此 `driver-sql` 的发射器
  一字未动,移动的是本求值器。

  对齐之后 `$exists` 与 `$null` 在每个后端上都是严格互补:
  `$exists: true` ≡ `$null: false`,`$exists: false` ≡ `$null: true`。
  「键缺失」与「值为 null」在这里是同一个事实 —— 这也正是 `getPath` 对两者本来就
  返回同一个 `undefined` 的原因。

  `$ne` / `$nin` / `$notContains` / `$null` 四个算子本来就是本次裁定的目标语义,
  一字未改。

- Updated dependencies [9fe9c1d]
- Updated dependencies [d4e0809]
- Updated dependencies [f724f69]
- Updated dependencies [28ad90e]
- Updated dependencies [f8644c7]
- Updated dependencies [306ca50]
- Updated dependencies [978fed2]
- Updated dependencies [cfc293f]
- Updated dependencies [de70b42]
- Updated dependencies [fb3d99b]
- Updated dependencies [cdfbee2]
- Updated dependencies [29c6c9d]
- Updated dependencies [d21c001]
- Updated dependencies [f1cc3a3]
- Updated dependencies [ddc2527]
- Updated dependencies [553a47f]
- Updated dependencies [a3a884d]
- Updated dependencies [cfed092]
- Updated dependencies [2e284b2]
- Updated dependencies [1b49eaf]
- Updated dependencies [0161c7f]
- Updated dependencies [e900015]
- Updated dependencies [b5bdf48]
- Updated dependencies [a019e52]
- Updated dependencies [64fc6d5]
- Updated dependencies [947d4f9]
- Updated dependencies [eaaf03c]
- Updated dependencies [d17df80]
- Updated dependencies [7d0e7b5]
- Updated dependencies [6513c17]
- Updated dependencies [c142ced]
- Updated dependencies [eda599e]
- Updated dependencies [c001422]
- Updated dependencies [77022a9]
- Updated dependencies [52760bf]
- Updated dependencies [5543020]
- Updated dependencies [880d343]
- Updated dependencies [6e82972]
- Updated dependencies [4615a18]
- Updated dependencies [7f62706]
- Updated dependencies [667fa44]
- Updated dependencies [37e38d1]
- Updated dependencies [1eb13a0]
- Updated dependencies [c52e608]
- Updated dependencies [4dfd002]
- Updated dependencies [77be690]
- Updated dependencies [811c30c]
- Updated dependencies [b49ccfd]
- Updated dependencies [85d95e7]
- Updated dependencies [168f60f]
- Updated dependencies [244ca86]
- Updated dependencies [546ab3c]
- Updated dependencies [0b51bb6]
- Updated dependencies [d9971d3]
- Updated dependencies [abeb375]
- Updated dependencies [ef4efa8]
- Updated dependencies [cbb6a5c]
- Updated dependencies [795b6e1]
- Updated dependencies [175d789]
- Updated dependencies [55dbbba]
- Updated dependencies [72c3c86]
- Updated dependencies [7f1a635]
- Updated dependencies [502564d]
- Updated dependencies [471839d]
- Updated dependencies [b508244]
- Updated dependencies [594508e]
- Updated dependencies [1c625ca]
- Updated dependencies [71f205d]
- Updated dependencies [414395b]
- Updated dependencies [26e1029]
- Updated dependencies [108ba8d]
- Updated dependencies [b4ad984]
- Updated dependencies [a9f32df]
- Updated dependencies [aeb9b27]
- Updated dependencies [7d27da0]
- Updated dependencies [089767f]
- Updated dependencies [e4c8b6c]
- Updated dependencies [acb10f6]
- Updated dependencies [1c3da1f]
- Updated dependencies [a34fd2e]
- Updated dependencies [889ae47]
- Updated dependencies [4f4c3fb]
- Updated dependencies [7adc841]
- Updated dependencies [4845f85]
- Updated dependencies [7b005b4]
- Updated dependencies [94f7b6a]
- Updated dependencies [5c94f83]
- Updated dependencies [73e576f]
- Updated dependencies [c5a5996]
- Updated dependencies [ae490ef]
- Updated dependencies [f61c8cf]
- Updated dependencies [e3ef52b]
- Updated dependencies [07f1822]
- Updated dependencies [04fab5e]
- Updated dependencies [efedd28]
- Updated dependencies [5278e11]
- Updated dependencies [23dba62]
- Updated dependencies [ba98e26]
- Updated dependencies [fc5f536]
- Updated dependencies [f8cfbb4]
- Updated dependencies [c89d18c]
- Updated dependencies [aac90a5]
- Updated dependencies [1e6ab15]
- Updated dependencies [c87ef70]
- Updated dependencies [3cb0618]
- Updated dependencies [32a0874]
- Updated dependencies [7055c22]
- Updated dependencies [785a748]
- Updated dependencies [3af0354]
- Updated dependencies [866ff16]
- Updated dependencies [5a85e67]
- Updated dependencies [c183a12]
- Updated dependencies [8064b07]
- Updated dependencies [4a56dbd]
- Updated dependencies [06df4fa]
  - @objectstack/spec@17.0.0-rc.4

## 17.0.0-rc.2

### Patch Changes

- Updated dependencies [430dcc2]
- Updated dependencies [e6ac4bd]
- Updated dependencies [80334c7]
- Updated dependencies [ce5242c]
- Updated dependencies [a7163ea]
- Updated dependencies [e6e9379]
- Updated dependencies [98877c9]
- Updated dependencies [98877c9]
- Updated dependencies [e6b1b69]
- Updated dependencies [ad047d2]
- Updated dependencies [2826d1e]
- Updated dependencies [5a84d41]
- Updated dependencies [20b1a9e]
- Updated dependencies [203a449]
- Updated dependencies [ac37fc6]
- Updated dependencies [4820f55]
- Updated dependencies [462d9c4]
- Updated dependencies [7d21581]
- Updated dependencies [f2445c9]
- Updated dependencies [23338c3]
- Updated dependencies [5b843fb]
- Updated dependencies [b4487aa]
- Updated dependencies [65ca83a]
- Updated dependencies [67bf2e2]
- Updated dependencies [c6d1cb4]
- Updated dependencies [36030ff]
- Updated dependencies [6117f7b]
- Updated dependencies [e533b0b]
- Updated dependencies [cdf4d9a]
- Updated dependencies [aee1806]
- Updated dependencies [c13350b]
- Updated dependencies [c13350b]
- Updated dependencies [9ca2d85]
- Updated dependencies [c13350b]
- Updated dependencies [891d345]
- Updated dependencies [a52e2ef]
- Updated dependencies [5293114]
- Updated dependencies [20bc357]
- Updated dependencies [5966c2a]
- Updated dependencies [2382580]
- Updated dependencies [d9fa683]
- Updated dependencies [3c7bcc0]
- Updated dependencies [4b6cac7]
- Updated dependencies [7631964]
- Updated dependencies [ac471a0]
- Updated dependencies [60ae58e]
- Updated dependencies [ce92674]
- Updated dependencies [9f601e8]
- Updated dependencies [51c5227]
- Updated dependencies [a4a85c8]
- Updated dependencies [07a4e26]
- Updated dependencies [ec975f1]
- Updated dependencies [eb4204b]
- Updated dependencies [4f13be2]
- Updated dependencies [61cc079]
- Updated dependencies [0e96e46]
- Updated dependencies [d52d4fe]
- Updated dependencies [742cebb]
- Updated dependencies [ce92674]
- Updated dependencies [cf2c9b7]
- Updated dependencies [0f9faa2]
- Updated dependencies [7cf42fe]
- Updated dependencies [5966c2a]
- Updated dependencies [f78dd83]
- Updated dependencies [a2cd18a]
- Updated dependencies [4638aaa]
- Updated dependencies [0222d3c]
- Updated dependencies [0a936ea]
- Updated dependencies [023c00b]
- Updated dependencies [155507e]
- Updated dependencies [7bba90b]
- Updated dependencies [7e05d8e]
- Updated dependencies [061406d]
- Updated dependencies [c1f344b]
- Updated dependencies [9c93465]
- Updated dependencies [ebb209c]
- Updated dependencies [63b33e6]
- Updated dependencies [2a44c1d]
- Updated dependencies [695cfbd]
- Updated dependencies [7445149]
- Updated dependencies [071d0dc]
- Updated dependencies [0848bea]
- Updated dependencies [d51bed2]
- Updated dependencies [b8b3c64]
- Updated dependencies [0c0fbd9]
- Updated dependencies [f3141d8]
- Updated dependencies [5a84d41]
- Updated dependencies [fd3013a]
- Updated dependencies [21676eb]
- Updated dependencies [e336549]
- Updated dependencies [d40f43a]
- Updated dependencies [e5e7ee0]
- Updated dependencies [a2ebea2]
- Updated dependencies [800bdb0]
- Updated dependencies [04f1182]
- Updated dependencies [5647006]
- Updated dependencies [38f7e4f]
- Updated dependencies [c57f3cf]
- Updated dependencies [97faca3]
- Updated dependencies [ad5fe25]
- Updated dependencies [ea90179]
- Updated dependencies [ce92674]
- Updated dependencies [5ef0b5b]
- Updated dependencies [48fbacb]
- Updated dependencies [355e951]
- Updated dependencies [dadb43f]
  - @objectstack/spec@17.0.0-rc.2

## 17.0.0-rc.1

### Minor Changes

- 4965bfa: Warn on flow-node `config` keys the node type does not declare (#4045).

  `FlowNodeSchema.config` is `z.record(z.unknown())`, so a misspelled or invented
  config key was accepted in total silence: `visibleIf` instead of `visibleWhen`
  registered cleanly, was never read, and the only symptom was a feature that quietly
  did not happen. That diagnostic vacuum is what made #3528 take three passes and two
  wrong diagnoses to resolve.

  `registerFlow` now compares each node's `config` against its descriptor's
  `configSchema` and warns on anything undeclared, located and with the declared set
  listed:

  ```
  [flow 'lead_conversion'] node 'screen_1' (screen): unknown config key `visibleIf`
    at config.fields[0].visibleIf — It is not declared by this node type's
    configSchema, so nothing reads it. Declared here: name, label, type, required,
    visibleWhen.
  ```

  The walk descends where the schema declares structure and **stops at free-form
  keyValue maps**, whose keys are author data (`filter: { status: 'stale' }`).
  Descending matters: the #3528 typo class lives _inside_ the `screen` field
  repeater, so a top-level-only comparison would miss the exact mistake this exists
  to catch.

  **Warn, never reject.** An undeclared key is an author typo, a key the executor
  genuinely reads that its hand-written `configSchema` never declared (`notify.source`
  was exactly this), or dead config. Only 4 of the 13 schema-carrying builtins have
  been audited for the second population, so hard-failing would gamble on the other
  nine. Tightening to an error is a later, per-key decision once this warning has
  measured the real distribution. Nothing about the published `configSchema` changes,
  so no consumer sees a different shape.

  `@objectstack/formula` now exports `nearestName`, the edit-distance helper already
  used for unknown-field and unknown-role suggestions, so "did you mean?"
  diagnostics share one threshold. It is deliberately a bonus rather than the
  mechanism — `visibleIf` → `visibleWhen` is distance 4 against a threshold of 3, so
  the declared set is always listed instead of only as a fallback.

  Also fixes the first real finding from the new check: `showcase_inquiry_purge`'s
  `get_record` node carried `mode: 'records'`, which no executor reads, with a comment
  crediting it for behaviour that `limit > 1` actually produces.

### Patch Changes

- 2af1988: fix(formula,spec,core): the RLS write-side `check` evaluator honours calendar-day upper bounds (ADR-0053 D-D)

  `@objectstack/formula`'s `matchesFilterCondition` — the evaluator behind RLS
  write-side `check` policies (ADR-0058 D4) — compared a bare `YYYY-MM-DD` `$lte`
  bound literally. On a `datetime` post-image that meant a policy of the shape
  `{ signed_on: { $lte: '{today}' } }` **denied every write made after 00:00**:
  the write-side twin of the read-side data loss #3777 fixed, and the last of the
  platform's filter backends that disagreed about what a bare day means as a
  bound.

  `$lte` and a `$between` max now evaluate half-open against the next calendar
  day, matching the SQL compiler, the memory and mongo drivers, and the analytics
  preview evaluator. Unchanged, per the same semantics table: full-ISO bounds keep
  exact-instant semantics, `$gte`/`$gt`/`$lt` keep their midnight anchoring, and a
  plain `YYYY-MM-DD` value compares identically (string ordering makes the two
  forms equivalent). The evaluator stays fail-closed on a null bound.

  **Where the rule now lives.** `nextUtcCalendarDay` moved from
  `@objectstack/core` to `@objectstack/spec/data` — beside `date-macros.zod.ts`,
  whose vocabulary it interprets. `formula` cannot depend on `core`, and a second
  copy of the rule is exactly the divergence #3777 catalogued; `spec` is the one
  package all six consumers already depend on, so this adds no dependency edge.

  No import changes are required: `@objectstack/core` re-exports the symbol, so
  existing `import { nextUtcCalendarDay } from '@objectstack/core'` keeps working.
  New code should prefer `@objectstack/spec/data`.

- 2e836de: chore(packaging): CHANGELOG.md ships in every npm tarball (#4261)

  The AGENTS.md post-task checklist requires breaking changesets to carry their
  FROM → TO migration because "this text ships to consumers as `CHANGELOG.md`
  inside the npm package and is what an upgrading agent greps after the tombstone
  error." That delivery path was severed for 68 of the 69 publishable packages:
  npm packs `package.json` / `README*` / `LICENSE*` unconditionally but — unlike
  older npm versions — not `CHANGELOG.md`, and the canonical
  `"files": ["dist", "README.md"]` whitelist never named it. Measured on npm
  10.9.7: `npm pack --dry-run` on `@objectstack/types` shipped 3 files while its
  70KB `CHANGELOG.md` stayed behind. Only `@objectstack/spec` listed it
  explicitly.

  The tombstone-error scenario is precisely the one where the repo is out of
  reach — the upgrading agent has `node_modules` and nothing else — so the
  migration text has to ride in the tarball. Every publishable package now
  declares `CHANGELOG.md` in `files`, and the canonical whitelist is
  `["dist", "README.md", "CHANGELOG.md"]`.

  The other half is the gate: `check:published-files` gains a fifth invariant,
  COMPLETE — a whitelist that fails to cover `CHANGELOG.md` fails the
  always-required lint job, so the next package cannot silently sever the path
  again. `@objectstack/spec`'s per-package EXTRA_ENTRIES exemption dissolves
  into the canonical set.

  Consumer-visible change: one more file per install (the package's changelog,
  e.g. 70.8KB for `@objectstack/types`), and `grep -r "removed key"
node_modules/@objectstack/*/CHANGELOG.md` now finds the migration it was
  promised.

- cc2de0e: chore(packaging): 20 packages stop publishing their sources, tests and build tooling (#4248)

  These 20 packages declared no `files` field, so npm fell back to packing the
  whole package directory. `npm pack --dry-run` on `@objectstack/plugin-webhooks`
  listed **21 files** — 15 under `src/`, three of them unit tests
  (`auto-enqueuer.test.ts`, `bootstrap-declared-webhooks.test.ts`, …), plus the
  build-time `scripts/i18n-extract.config.ts`. `dist/` lands on top of that at
  publish time rather than instead of it, so consumers were installing the
  TypeScript sources and the test suite alongside the artifact they asked for.

  Each now declares `"files": ["dist", "README.md"]`, matching the 29 packages
  that already did. Nothing a consumer imports moves: every `main` / `types` /
  `exports` target in all 20 already resolved inside `dist/`, which the new
  `check:published-files` guard verifies rather than assumes. The visible change
  is a smaller install and a smaller dependency-scanning surface — `npm pack` on
  `@objectstack/plugin-webhooks` now yields 2 files plus `dist/`.

  The other half of the fix is the gate. Half the packages declaring `files` and
  half not was the #3786 shape — a hand-copied convention with nothing enforcing
  it, where whoever forgets the line gets no signal at all. `check:published-files`
  (new, wired into the always-required `lint` job) holds every non-private
  workspace package to four invariants: `files` is **declared**; it is
  **sufficient** (covers every entry point, so tightening a whitelist cannot ship
  a package that fails to resolve); it is **minimal** (admits no test, test-harness
  config or build script); and anything beyond `dist` + `README.md` is
  **registered** with a reason, reconciled in both directions so a stale exemption
  is an error rather than dead text. `@objectstack/spec` is the one package with
  registered extras — its `.zod.ts` sources, JSON Schemas, liveness ledgers and
  `CHANGELOG.md` are product, not build input.

  This also closes an assumption #4206 was resting on. Excluding `<pkg>/scripts/**`
  from the docs-drift implementation test is sound only while no package publishes
  `scripts/` as runtime code; that held, but it held because someone read all three
  offenders by hand. It is now checked on every PR.

- e4c2dc8: Order temporal operands correctly when one side is a JS `Date` on the two
  type-blind filter backends (ADR-0053 D-A3 / #4191).

  `utcInstantMs` joins `nextUtcCalendarDay` in `@objectstack/spec/data`
  (re-exported from `@objectstack/core`): it reads the UTC instant a temporal
  operand denotes, accepting only unambiguous spellings — a `Date`, epoch ms, a
  bare `YYYY-MM-DD`, and an ISO timestamp with or without an explicit zone (a
  zone-naive one being UTC, per D-B2) — and returning `null` for everything
  else, notably a bare wall clock, which denotes no instant.

  Both type-blind evaluators now use it to compare a `Date` against wire text,
  which JS relational operators cannot do: `<` and friends coerce with hint
  `number`, so the `Date` becomes its epoch and the string becomes `NaN`.

  - `formula`'s `matchesFilterCondition` (the RLS write-side `check`) dropped
    every `Date`-valued row in 10 of the 16 shared conformance cases. The
    post-image is the caller's raw write payload, so an SDK write of
    `new Date()` hit this directly, and fail-closed turned it into a **denied
    write**.
  - `service-analytics`' preview evaluator diverged on the same 10 cases in
    BOTH directions, because `String(new Date())` sorts after every `'2026-…'`
    comparand — a drafted chart both lost rows and gained ones, then changed
    its numbers at publish. Rows from a mongo-backed dataset arrive as BSON
    `Date`s, so this was reachable in normal use.

  Comparisons that did not involve a `Date` are unchanged.

- Updated dependencies [6a67d7a]
- Updated dependencies [0ecc656]
- Updated dependencies [06772eb]
- Updated dependencies [270650f]
- Updated dependencies [3aef718]
- Updated dependencies [1ea6bce]
- Updated dependencies [c1dcacd]
- Updated dependencies [ad303ed]
- Updated dependencies [32ccb23]
- Updated dependencies [f5a4ef0]
- Updated dependencies [2d3e255]
- Updated dependencies [7d7521f]
- Updated dependencies [5dc4d02]
- Updated dependencies [05154a1]
- Updated dependencies [9b6fe7c]
- Updated dependencies [8c711fb]
- Updated dependencies [09e4547]
- Updated dependencies [91f4c78]
- Updated dependencies [820eff9]
- Updated dependencies [8d895ff]
- Updated dependencies [f6472d7]
- Updated dependencies [78caf51]
- Updated dependencies [62a789b]
- Updated dependencies [789ad63]
- Updated dependencies [2af1988]
- Updated dependencies [12a19a8]
- Updated dependencies [41dcda3]
- Updated dependencies [c8124e5]
- Updated dependencies [a1a4140]
- Updated dependencies [217e2e6]
- Updated dependencies [86a71d1]
- Updated dependencies [d5c75e2]
- Updated dependencies [03d26f7]
- Updated dependencies [4384921]
- Updated dependencies [3c628ce]
- Updated dependencies [7cb922e]
- Updated dependencies [1d22114]
- Updated dependencies [b5f9397]
- Updated dependencies [ed77493]
- Updated dependencies [58a03d2]
- Updated dependencies [dc530b4]
- Updated dependencies [e59786e]
- Updated dependencies [bcf1112]
- Updated dependencies [9774b78]
- Updated dependencies [b07d829]
- Updated dependencies [a648e96]
- Updated dependencies [a47ac06]
- Updated dependencies [e4c61a7]
- Updated dependencies [cc60165]
- Updated dependencies [081aa6f]
- Updated dependencies [91f4c78]
- Updated dependencies [e8d0c21]
- Updated dependencies [c1d44f7]
- Updated dependencies [ab9fb5c]
- Updated dependencies [f985b3f]
- Updated dependencies [9a4932a]
- Updated dependencies [f9fc874]
- Updated dependencies [011b386]
- Updated dependencies [7777e8f]
- Updated dependencies [507b92a]
- Updated dependencies [7309c81]
- Updated dependencies [20bc1ec]
- Updated dependencies [90c2b15]
- Updated dependencies [42eeb7d]
- Updated dependencies [01e124d]
- Updated dependencies [7ce02eb]
- Updated dependencies [a13827e]
- Updated dependencies [7733604]
- Updated dependencies [40e420f]
- Updated dependencies [d13004a]
- Updated dependencies [5b47ab5]
- Updated dependencies [b09d8d9]
- Updated dependencies [b09d8d9]
- Updated dependencies [8675db6]
- Updated dependencies [b09d8d9]
- Updated dependencies [3eb1b2b]
- Updated dependencies [59b85c0]
- Updated dependencies [6e357ed]
- Updated dependencies [d6938bf]
- Updated dependencies [31e0be9]
- Updated dependencies [4bfd455]
- Updated dependencies [ffd2ce2]
- Updated dependencies [62f8017]
- Updated dependencies [a831df1]
- Updated dependencies [f752ee3]
- Updated dependencies [a1b61e0]
- Updated dependencies [cd6b9f2]
- Updated dependencies [2cb6d3c]
- Updated dependencies [af2a095]
- Updated dependencies [ec796d5]
- Updated dependencies [e87fea1]
- Updated dependencies [c65e529]
- Updated dependencies [3ca34c1]
- Updated dependencies [239c3a3]
- Updated dependencies [94a0bbc]
- Updated dependencies [d6bfb3d]
- Updated dependencies [a2266a6]
- Updated dependencies [d25a0ec]
- Updated dependencies [667b83e]
- Updated dependencies [627b188]
- Updated dependencies [8d4eae7]
- Updated dependencies [65a3a84]
- Updated dependencies [ccd9397]
- Updated dependencies [bca935b]
- Updated dependencies [c54c822]
- Updated dependencies [8dcc0f5]
- Updated dependencies [75b9e51]
- Updated dependencies [0a2f233]
- Updated dependencies [8621cdd]
- Updated dependencies [6f23667]
- Updated dependencies [5d21a48]
- Updated dependencies [19365b7]
- Updated dependencies [b7ed26d]
- Updated dependencies [b3a3d83]
- Updated dependencies [7a55913]
- Updated dependencies [35accbf]
- Updated dependencies [6038de7]
- Updated dependencies [eb95d97]
- Updated dependencies [e4c2dc8]
- Updated dependencies [1bd2795]
- Updated dependencies [8186a70]
- Updated dependencies [a329cca]
- Updated dependencies [6eec18c]
- Updated dependencies [4d7bebf]
- Updated dependencies [821ac7a]
- Updated dependencies [8f81731]
- Updated dependencies [8b50cb3]
- Updated dependencies [8c2db68]
- Updated dependencies [22b5e54]
- Updated dependencies [0166bd5]
- Updated dependencies [9b702dc]
- Updated dependencies [ab16331]
  - @objectstack/spec@17.0.0-rc.1

## 17.0.0-rc.0

### Minor Changes

- 2fa4ca1: Dynamic approver routing for approval nodes (#3447 P2) — three new declarative capabilities:

  **`expression` approvers.** A new approver type whose CEL expression resolves WHO approves at node entry, over exactly three roots: `current.*` (the record's live state), `trigger.*` (the submit-time snapshot) and `vars.*` (flow variables, incl. upstream node outputs). `record` and bare field names are rejected before evaluation — on this platform `record` always means "the record at event time", which is ambiguous at an approval node — with error messages that prescribe the correct spelling. The optional `resolveAs: 'user' | 'department' | 'position' | 'team'` re-expands each resolved id through the same graph lookups the static types use; with `behavior: 'per_group'` each intermediate value (e.g. each returned department) forms its own sign-off group. A missing key fails the node loudly; only a present-but-empty result counts as an empty slate.

  **`onEmptyApprovers` policy.** What an empty resolved slate does, node-level, for all approver types: `admin_rescue` (default — request opens for privileged takeover, the #3424 behaviour), `fail` (node fails), or `auto_approve` (skip the request, continue down the `approve` edge with `output.autoApproved = true`). To support auto-approve, the automation engine now honours `NodeExecutionResult.branchLabel` on the synchronous completion path — the field existed but was only ever consumed via resume signals.

  **Decision outputs.** `decide(..., { outputs })` hands structured data from the approver to the flow: the author declares allowed keys on the node (`decisionOutputs`), approvers fill values only, and accepted outputs resume the run as `<nodeId>.<key>` variables — a later approval node's expression can read `vars.<nodeId>.picked_departments`, closing "the previous approver picks the next step's approvers" without a record-field detour. Undeclared keys reject the decision; `decision`/`requestId` are reserved. Multi-approver tallies now always pin to the open-time approver snapshot (previously unanimous re-resolved at each decision against the payload snapshot).

  Also: `collectCelRootIdentifiers` is exported from `@objectstack/formula` (shared by the new `os lint` rules and the runtime pre-check, so they can never drift), resolution inputs are audited on the request snapshot as `__resolvedFrom`, and three new lint rules gate expressions, empty-slate policies and reserved output keys at author time.

### Patch Changes

- Updated dependencies [50616d9]
- Updated dependencies [08b5a3d]
- Updated dependencies [d99aeb3]
- Updated dependencies [4727eb8]
- Updated dependencies [f63cd09]
- Updated dependencies [fa3d0cf]
- Updated dependencies [af5a224]
- Updated dependencies [71f76e1]
- Updated dependencies [37b1346]
- Updated dependencies [99736a0]
- Updated dependencies [fe67e34]
- Updated dependencies [fdb4f50]
- Updated dependencies [1bd5652]
- Updated dependencies [14252d3]
- Updated dependencies [7fb436c]
- Updated dependencies [879ea13]
- Updated dependencies [201b31f]
- Updated dependencies [e2616e0]
- Updated dependencies [6fdc5c6]
- Updated dependencies [8b9d71e]
- Updated dependencies [33f5e23]
- Updated dependencies [259af21]
- Updated dependencies [587fc91]
- Updated dependencies [1986594]
- Updated dependencies [ad4af62]
- Updated dependencies [d44dbfa]
- Updated dependencies [474fe39]
- Updated dependencies [0bc685a]
- Updated dependencies [b949059]
- Updated dependencies [be1c52c]
- Updated dependencies [c5ff96d]
- Updated dependencies [84e7be9]
- Updated dependencies [a6c3f38]
- Updated dependencies [debc23a]
- Updated dependencies [0f8ad09]
- Updated dependencies [8f9689f]
- Updated dependencies [57a3bb3]
- Updated dependencies [5f9a987]
- Updated dependencies [db02d47]
- Updated dependencies [0bfdf46]
- Updated dependencies [376a061]
- Updated dependencies [7c7e246]
- Updated dependencies [f35cdc5]
- Updated dependencies [9ea2bc5]
- Updated dependencies [c2d9098]
- Updated dependencies [a227ed7]
- Updated dependencies [9613396]
- Updated dependencies [e47b342]
- Updated dependencies [4ed7ed4]
- Updated dependencies [2fa4ca1]
- Updated dependencies [f5a2320]
- Updated dependencies [deb538f]
- Updated dependencies [5b89711]
- Updated dependencies [0c8a22f]
- Updated dependencies [763931e]
- Updated dependencies [de9af8a]
- Updated dependencies [c4df271]
- Updated dependencies [a41ba5c]
- Updated dependencies [189854c]
- Updated dependencies [0e3a226]
- Updated dependencies [1d4756e]
- Updated dependencies [720c5ad]
- Updated dependencies [a8d1e24]
- Updated dependencies [41642b0]
- Updated dependencies [4cca74c]
- Updated dependencies [88ef03e]
- Updated dependencies [9e2caf3]
- Updated dependencies [81ce41a]
- Updated dependencies [85e1e4e]
- Updated dependencies [dac6a08]
- Updated dependencies [394b7a1]
- Updated dependencies [677b591]
- Updated dependencies [d77d1b7]
- Updated dependencies [5b79a34]
- Updated dependencies [c757854]
- Updated dependencies [0045682]
- Updated dependencies [2a5f04a]
- Updated dependencies [4f740b0]
- Updated dependencies [67452d1]
- Updated dependencies [0fc6219]
- Updated dependencies [605e190]
- Updated dependencies [c6c59f1]
- Updated dependencies [b0e78a8]
- Updated dependencies [f31cc8d]
- Updated dependencies [f343dc4]
- Updated dependencies [8269e32]
- Updated dependencies [74f7339]
- Updated dependencies [a6c35a2]
- Updated dependencies [c2f1002]
- Updated dependencies [f163028]
- Updated dependencies [f07808c]
- Updated dependencies [7ffc3d3]
- Updated dependencies [88346ba]
- Updated dependencies [4631592]
- Updated dependencies [32ff033]
- Updated dependencies [5ac93d4]
- Updated dependencies [93f267f]
- Updated dependencies [0024abf]
- Updated dependencies [acbf364]
- Updated dependencies [7687f7b]
- Updated dependencies [1659072]
- Updated dependencies [abceb0d]
- Updated dependencies [0c302a7]
- Updated dependencies [6633337]
- Updated dependencies [f00d8d4]
- Updated dependencies [503be86]
- Updated dependencies [cde1975]
- Updated dependencies [0bc685a]
- Updated dependencies [11949fc]
- Updated dependencies [b098b0e]
- Updated dependencies [4d00b13]
- Updated dependencies [57bab76]
- Updated dependencies [b90086a]
- Updated dependencies [b95577a]
- Updated dependencies [83c161f]
- Updated dependencies [d8c4957]
- Updated dependencies [f24cb83]
- Updated dependencies [5dbbb92]
- Updated dependencies [69f1dfd]
  - @objectstack/spec@17.0.0-rc.0

## 16.1.0

### Patch Changes

- Updated dependencies [9e45b63]
  - @objectstack/spec@16.1.0

## 16.0.0

### Minor Changes

- 6b51346: feat(formula): `dateField == today()` now matches — AST temporal-comparison rewrite (#3183)

  **Behavior change (the fix):** a `Field.date` compared with `==`/`!=` against a
  temporal function now matches on the calendar day. Previously it **silently
  returned the wrong answer** — `record.due_date == today()` was always `false`
  (and `!= today()` always `true`) even for a same-day record, because a
  `Field.date` reads back as a `YYYY-MM-DD` **string** (ADR-0053 Phase 1) and
  cel-js's equality (`overloads.js` `isEqual`) treats a string and a timestamp as
  unequal without consulting any overload.

  `celEngine.evaluate` now rewrites the parsed AST: for each `==`/`!=` whose one
  operand is `today()`/`daysFromNow()`/`daysAgo()`/`now()`, the **field operand**
  is wrapped in `date(...)` (the stdlib coercion), then the expression is
  serialized and evaluated. So `record.due_date == today()` runs as
  `date(record.due_date) == today()`.

  - **Per-occurrence**, not per-field: `record.d == "2026-06-20" || record.d == today()`
    keeps the string-literal comparison intact while fixing the temporal one.
  - **Type-blind-safe**: `date()` degrades gracefully — an already-`Date`
    (`Field.datetime`) operand passes through; a non-date string or null →
    `Invalid Date` → the comparison stays `false`, exactly as before. No
    field-type information is needed, and no currently-correct result is worsened.
  - **Cheap**: the rewrite only reserializes when such a comparison is present
    (a plain-`includes` gate skips the rest), and is memoized per source string.

  Applies to every interpreter site — read-time `Field.formula`, default values,
  validation rules, hook conditions, and flow conditions — since all route through
  `celEngine.evaluate`. RLS/sharing conditions are unaffected: they compile via
  `cel-to-filter`, which already rejects function calls as a loud authoring error.

  **Supersedes the #3192 advisory lint.** That build-time warning
  (`checkTemporalDateEquality`) flagged `dateField == today()` as a silent-miss;
  with the runtime fixed it would be a false alarm, so it (and the
  `temporalEqualityFields` helper it used) is removed. Authors can now write the
  natural `record.due_date == today()` directly; the `date(...)` /
  `daysBetween(...) == 0` / range idioms all keep working.

- 80273c8: feat(formula): warn when a `date` field is compared to a temporal function with `==`/`!=` (#3183)

  A `Field.date` deserializes as a `YYYY-MM-DD` **string** (ADR-0053 Phase 1), and
  cel-js's equality hard-codes `string == <timestamp>` to `false` — it returns
  `false` for a string left operand without ever consulting a registered overload,
  and refuses cross-type object equality (`@marcbachmann/cel-js` `overloads.js`
  `isEqual`). So the most natural "is it due today" predicate —

  ```cel
  record.due_date == today()      // silently false, even when due_date IS today
  record.due_date != today()      // silently true for a same-day record
  ```

  — compiles clean, throws nothing, and silently never matches. Same silent-miss
  family as #1928; **timezone-independent** (fails identically at UTC) and
  cross-cutting (formulas, validation, RLS, flow/action/sharing/hook predicates).

  cel-js gives no operator-layer hook to fix the comparison, so this adds a
  **build-time advisory warning** (the established ADR-0032 guardrail strategy)
  rather than a runtime behavior change. `validateExpression` reuses the shared
  `ExprSchemaHint.fieldTypes` (the same per-field type map the #1928 tier-4
  soundness check already threads through `@objectstack/lint`) to flag a `==`/`!=`
  between a `date` field (`record.`/`previous.`/bare) and
  `today()`/`daysFromNow()`/`daysAgo()`/`now()`, with a self-correcting message
  pointing at the working idioms: `date(record.d) == today()`, a range
  (`>= … && <= …`), or `daysBetween(today(), record.d) == 0`.

  Warning severity — never fails the build (the write/validation path may carry a
  real `Date`). Restricted to `type: 'date'` (unambiguously a string); `datetime`
  is excluded to avoid false positives. Ordering operators (`>=`/`<=`/`<`/`>`)
  already work — cel-js _throws_ for them, tripping the engine's existing
  string-hydration retry — so they are not flagged.

  A runtime fix (normalizing the peer of a temporal operand in the data layer)
  remains tracked in #3183; a naive "hydrate date fields to `Date`" version would
  trade this silent-miss for another (breaking `dateField == "2026-06-20"`), so it
  needs its own design.

- 7125007: **Stored `Field.formula` fields that compute dates/durations no longer silently evaluate to `null` (#3306).** Three independent CEL gaps made shipped template formulas (e.g. `hr_employee.tenure_years`, `hr_time_off_request.days`) return `null` with no parse/build/runtime error:

  1. **The null-guard idiom `cond ? <value> : null` now compiles and evaluates.** cel-js's ternary type-unifier rejects a concrete `int`/`double`/`string` branch against `null` — so even `true ? 5 : null` faulted _"Ternary branches must have the same type"_ and the whole formula nulled. A `Field.formula` is inherently nullable and the catalog blesses both ternary and `== null`, so this is the canonical "compute value, else blank" shape. An AST pre-pass (mirroring the #3183 temporal-equality rewrite) wraps the non-null branch in `dyn(...)` — value-preserving, null-branch-only, idempotent — so it type-checks and runs. Applied in `compile()`, `evaluate()`, and the build soundness check alike.

  2. **`floor(x)` / `ceil(x)` are now registered** (parallel to `round`/`abs`) and advertised in the catalog. They round toward −∞ / +∞, so `floor(-1.2) == -2` — NOT interchangeable with integer division's round-toward-zero. Previously `floor(...)` faulted `found no matching overload` and the formula nulled.

  3. **Date arithmetic is now a build-time ERROR instead of a silent runtime `null`.** `record.end_date - record.start_date + 1`, `today() + 30`, `record.date + n` type-check clean (operands are `dyn`) but always fault at runtime and never recover (a date string is not numeric, so hydration can't rescue it). The build soundness check now types `date`/`datetime` fields as `google.protobuf.Timestamp` and flags date/duration **arithmetic against a number** with a corrective message pointing at `daysBetween(a, b)` / `daysFromNow(n)` / `addDays(d, n)` / `addMonths(d, n)`. Sound by construction — ordering (`date < today()`, `date < "2026-01-01"` string-lex), equality (#3183), and string concatenation (`"Due: " + date`) are all runtime-tolerated and never flagged; only arithmetic against a number is. A `!= null` guard on a date field no longer masks the inner fault (`== null` no-op overloads registered in the check-only env).

  > **Heads-up for downstream:** (3) adds a NEW build-time error. A stored formula or predicate doing arithmetic on a `date`/`datetime` field (`end - start + 1`, `today() + 30`) that previously built (and nulled at runtime) will now fail `objectstack build` / `validateStackExpressions` with a message telling you to use `daysBetween` / `daysFromNow` / `addDays`. This only fires for genuinely-broken expressions that already returned `null`.

  Fixes #3306.

- ea32ec7: feat(formula,lint): advisory type-soundness warnings for formula/predicate expressions (#1928 tier 4)

  Closes the last open guardrail from #1928. A `Field.formula` or record-scoped
  predicate that uses a **text or boolean field with an arithmetic (`+ - * / %`)
  or ordering (`< > <= >=`) operator against a number** faults the runtime
  overload and silently evaluates to `null` (e.g. `record.title * 2`,
  `record.is_active + 1`). The build now surfaces this as a **non-blocking
  warning** with the offending field and a corrective message.

  Honours the ADR-0032 design law — the checker only flags what the runtime
  would also fail:

  - Number / currency / percent / date / datetime fields are declared `dyn`, so
    the cases the runtime rescues never warn — `record.amount / 100` (the #1930
    `registerOperator` fix), `record.due == today()` and numeric-string / ISO-date
    values (the string-hydration retry), and numeric-coded `select` option values.
  - Equality (`==` / `!=`) is excluded: a heterogeneous equality is runtime-safe
    (evaluates to `false`), never a fault.

  New `firstTypeMismatch(source, fieldCelTypes, scope)` export in
  `@objectstack/formula` (and an optional `fieldTypes` hint on
  `validateExpression`); `@objectstack/lint`'s `validateStackExpressions` threads
  each object's field types into every checked site:

  - **record-scoped** sites (`record.<field>`) — formula fields, validation rules,
    action / hook / sharing predicates;
  - **flattened** flow / automation conditions (bare `field`) — where flow
    variables stay `dyn` and are never flagged, and equality stays runtime-safe.

  Warnings are advisory in `objectstack build` / `validate` (fatal only under
  `--strict`), matching the tier-3 channel.

### Patch Changes

- e0859b1: fix(formula): retire the `js` expression dialect and fix the `hasDialect` false-positive (#3278)

  The `js` **expression** dialect was declared in `ExpressionDialect` but never
  shipped — it existed only as a registry stub with no engine and no author helper
  (`cel`/`F`/`P` → CEL, `tmpl` → template, `cron` → cron; nothing ever emitted
  `js`). Per ADR-0049 (enforce-or-remove) it is removed from the enum; the set is
  now `{cel, cron, template}`.

  Procedural JavaScript is unaffected: it remains the **L2** authoring surface —
  the sandboxed, capability-gated `ScriptBody { language: 'js' }` in hook/action
  bodies — which is a separate enum (`hook-body.zod.ts`), not an expression
  dialect.

  Also fixes a latent bug in `hasDialect`: it detected stubs via
  `dialect.startsWith('stub:')`, but stubs were registered under their real name,
  so the check was dead code and `hasDialect('js')` returned a false-positive
  `true`. With the stub removed, `hasDialect` reports only registered real
  engines, and the registry test now asserts the negative case (`hasDialect('js')
=== false`) so the gate can actually go red.

  No runtime behavior changes for any valid persisted artifact — no producer ever
  emitted `dialect: 'js'`. See the ADR-0058 addendum.

- Updated dependencies [f972574]
- Updated dependencies [6289ec3]
- Updated dependencies [22013aa]
- Updated dependencies [3ad3dd5]
- Updated dependencies [8efa395]
- Updated dependencies [3a18b60]
- Updated dependencies [a8aa34c]
- Updated dependencies [a3823b2]
- Updated dependencies [43a3efb]
- Updated dependencies [524696a]
- Updated dependencies [bfa3c3f]
- Updated dependencies [5e3301d]
- Updated dependencies [46e876c]
- Updated dependencies [158aa14]
- Updated dependencies [62a2117]
- Updated dependencies [d2723e2]
- Updated dependencies [fefcd54]
- Updated dependencies [beaf2de]
- Updated dependencies [369eb6e]
- Updated dependencies [06ff734]
- Updated dependencies [b659111]
- Updated dependencies [5754a23]
- Updated dependencies [6c270a6]
- Updated dependencies [668dd17]
- Updated dependencies [8abf133]
- Updated dependencies [e0859b1]
- Updated dependencies [04ecd4e]
- Updated dependencies [4d5a892]
- Updated dependencies [16cebeb]
- Updated dependencies [86d30af]
- Updated dependencies [8923843]
- Updated dependencies [a2795f6]
- Updated dependencies [f16b492]
- Updated dependencies [4b6fde8]
- Updated dependencies [2018df9]
- Updated dependencies [fc5a3a2]
- Updated dependencies [8ff9210]
  - @objectstack/spec@16.0.0

## 16.0.0-rc.1

### Minor Changes

- 7125007: **Stored `Field.formula` fields that compute dates/durations no longer silently evaluate to `null` (#3306).** Three independent CEL gaps made shipped template formulas (e.g. `hr_employee.tenure_years`, `hr_time_off_request.days`) return `null` with no parse/build/runtime error:

  1. **The null-guard idiom `cond ? <value> : null` now compiles and evaluates.** cel-js's ternary type-unifier rejects a concrete `int`/`double`/`string` branch against `null` — so even `true ? 5 : null` faulted _"Ternary branches must have the same type"_ and the whole formula nulled. A `Field.formula` is inherently nullable and the catalog blesses both ternary and `== null`, so this is the canonical "compute value, else blank" shape. An AST pre-pass (mirroring the #3183 temporal-equality rewrite) wraps the non-null branch in `dyn(...)` — value-preserving, null-branch-only, idempotent — so it type-checks and runs. Applied in `compile()`, `evaluate()`, and the build soundness check alike.

  2. **`floor(x)` / `ceil(x)` are now registered** (parallel to `round`/`abs`) and advertised in the catalog. They round toward −∞ / +∞, so `floor(-1.2) == -2` — NOT interchangeable with integer division's round-toward-zero. Previously `floor(...)` faulted `found no matching overload` and the formula nulled.

  3. **Date arithmetic is now a build-time ERROR instead of a silent runtime `null`.** `record.end_date - record.start_date + 1`, `today() + 30`, `record.date + n` type-check clean (operands are `dyn`) but always fault at runtime and never recover (a date string is not numeric, so hydration can't rescue it). The build soundness check now types `date`/`datetime` fields as `google.protobuf.Timestamp` and flags date/duration **arithmetic against a number** with a corrective message pointing at `daysBetween(a, b)` / `daysFromNow(n)` / `addDays(d, n)` / `addMonths(d, n)`. Sound by construction — ordering (`date < today()`, `date < "2026-01-01"` string-lex), equality (#3183), and string concatenation (`"Due: " + date`) are all runtime-tolerated and never flagged; only arithmetic against a number is. A `!= null` guard on a date field no longer masks the inner fault (`== null` no-op overloads registered in the check-only env).

  > **Heads-up for downstream:** (3) adds a NEW build-time error. A stored formula or predicate doing arithmetic on a `date`/`datetime` field (`end - start + 1`, `today() + 30`) that previously built (and nulled at runtime) will now fail `objectstack build` / `validateStackExpressions` with a message telling you to use `daysBetween` / `daysFromNow` / `addDays`. This only fires for genuinely-broken expressions that already returned `null`.

  Fixes #3306.

### Patch Changes

- Updated dependencies [6289ec3]
- Updated dependencies [8efa395]
- Updated dependencies [bfa3c3f]
- Updated dependencies [62a2117]
- Updated dependencies [06ff734]
  - @objectstack/spec@16.0.0-rc.1

## 16.0.0-rc.0

### Minor Changes

- 6b51346: feat(formula): `dateField == today()` now matches — AST temporal-comparison rewrite (#3183)

  **Behavior change (the fix):** a `Field.date` compared with `==`/`!=` against a
  temporal function now matches on the calendar day. Previously it **silently
  returned the wrong answer** — `record.due_date == today()` was always `false`
  (and `!= today()` always `true`) even for a same-day record, because a
  `Field.date` reads back as a `YYYY-MM-DD` **string** (ADR-0053 Phase 1) and
  cel-js's equality (`overloads.js` `isEqual`) treats a string and a timestamp as
  unequal without consulting any overload.

  `celEngine.evaluate` now rewrites the parsed AST: for each `==`/`!=` whose one
  operand is `today()`/`daysFromNow()`/`daysAgo()`/`now()`, the **field operand**
  is wrapped in `date(...)` (the stdlib coercion), then the expression is
  serialized and evaluated. So `record.due_date == today()` runs as
  `date(record.due_date) == today()`.

  - **Per-occurrence**, not per-field: `record.d == "2026-06-20" || record.d == today()`
    keeps the string-literal comparison intact while fixing the temporal one.
  - **Type-blind-safe**: `date()` degrades gracefully — an already-`Date`
    (`Field.datetime`) operand passes through; a non-date string or null →
    `Invalid Date` → the comparison stays `false`, exactly as before. No
    field-type information is needed, and no currently-correct result is worsened.
  - **Cheap**: the rewrite only reserializes when such a comparison is present
    (a plain-`includes` gate skips the rest), and is memoized per source string.

  Applies to every interpreter site — read-time `Field.formula`, default values,
  validation rules, hook conditions, and flow conditions — since all route through
  `celEngine.evaluate`. RLS/sharing conditions are unaffected: they compile via
  `cel-to-filter`, which already rejects function calls as a loud authoring error.

  **Supersedes the #3192 advisory lint.** That build-time warning
  (`checkTemporalDateEquality`) flagged `dateField == today()` as a silent-miss;
  with the runtime fixed it would be a false alarm, so it (and the
  `temporalEqualityFields` helper it used) is removed. Authors can now write the
  natural `record.due_date == today()` directly; the `date(...)` /
  `daysBetween(...) == 0` / range idioms all keep working.

- 80273c8: feat(formula): warn when a `date` field is compared to a temporal function with `==`/`!=` (#3183)

  A `Field.date` deserializes as a `YYYY-MM-DD` **string** (ADR-0053 Phase 1), and
  cel-js's equality hard-codes `string == <timestamp>` to `false` — it returns
  `false` for a string left operand without ever consulting a registered overload,
  and refuses cross-type object equality (`@marcbachmann/cel-js` `overloads.js`
  `isEqual`). So the most natural "is it due today" predicate —

  ```cel
  record.due_date == today()      // silently false, even when due_date IS today
  record.due_date != today()      // silently true for a same-day record
  ```

  — compiles clean, throws nothing, and silently never matches. Same silent-miss
  family as #1928; **timezone-independent** (fails identically at UTC) and
  cross-cutting (formulas, validation, RLS, flow/action/sharing/hook predicates).

  cel-js gives no operator-layer hook to fix the comparison, so this adds a
  **build-time advisory warning** (the established ADR-0032 guardrail strategy)
  rather than a runtime behavior change. `validateExpression` reuses the shared
  `ExprSchemaHint.fieldTypes` (the same per-field type map the #1928 tier-4
  soundness check already threads through `@objectstack/lint`) to flag a `==`/`!=`
  between a `date` field (`record.`/`previous.`/bare) and
  `today()`/`daysFromNow()`/`daysAgo()`/`now()`, with a self-correcting message
  pointing at the working idioms: `date(record.d) == today()`, a range
  (`>= … && <= …`), or `daysBetween(today(), record.d) == 0`.

  Warning severity — never fails the build (the write/validation path may carry a
  real `Date`). Restricted to `type: 'date'` (unambiguously a string); `datetime`
  is excluded to avoid false positives. Ordering operators (`>=`/`<=`/`<`/`>`)
  already work — cel-js _throws_ for them, tripping the engine's existing
  string-hydration retry — so they are not flagged.

  A runtime fix (normalizing the peer of a temporal operand in the data layer)
  remains tracked in #3183; a naive "hydrate date fields to `Date`" version would
  trade this silent-miss for another (breaking `dateField == "2026-06-20"`), so it
  needs its own design.

- ea32ec7: feat(formula,lint): advisory type-soundness warnings for formula/predicate expressions (#1928 tier 4)

  Closes the last open guardrail from #1928. A `Field.formula` or record-scoped
  predicate that uses a **text or boolean field with an arithmetic (`+ - * / %`)
  or ordering (`< > <= >=`) operator against a number** faults the runtime
  overload and silently evaluates to `null` (e.g. `record.title * 2`,
  `record.is_active + 1`). The build now surfaces this as a **non-blocking
  warning** with the offending field and a corrective message.

  Honours the ADR-0032 design law — the checker only flags what the runtime
  would also fail:

  - Number / currency / percent / date / datetime fields are declared `dyn`, so
    the cases the runtime rescues never warn — `record.amount / 100` (the #1930
    `registerOperator` fix), `record.due == today()` and numeric-string / ISO-date
    values (the string-hydration retry), and numeric-coded `select` option values.
  - Equality (`==` / `!=`) is excluded: a heterogeneous equality is runtime-safe
    (evaluates to `false`), never a fault.

  New `firstTypeMismatch(source, fieldCelTypes, scope)` export in
  `@objectstack/formula` (and an optional `fieldTypes` hint on
  `validateExpression`); `@objectstack/lint`'s `validateStackExpressions` threads
  each object's field types into every checked site:

  - **record-scoped** sites (`record.<field>`) — formula fields, validation rules,
    action / hook / sharing predicates;
  - **flattened** flow / automation conditions (bare `field`) — where flow
    variables stay `dyn` and are never flagged, and equality stays runtime-safe.

  Warnings are advisory in `objectstack build` / `validate` (fatal only under
  `--strict`), matching the tier-3 channel.

### Patch Changes

- e0859b1: fix(formula): retire the `js` expression dialect and fix the `hasDialect` false-positive (#3278)

  The `js` **expression** dialect was declared in `ExpressionDialect` but never
  shipped — it existed only as a registry stub with no engine and no author helper
  (`cel`/`F`/`P` → CEL, `tmpl` → template, `cron` → cron; nothing ever emitted
  `js`). Per ADR-0049 (enforce-or-remove) it is removed from the enum; the set is
  now `{cel, cron, template}`.

  Procedural JavaScript is unaffected: it remains the **L2** authoring surface —
  the sandboxed, capability-gated `ScriptBody { language: 'js' }` in hook/action
  bodies — which is a separate enum (`hook-body.zod.ts`), not an expression
  dialect.

  Also fixes a latent bug in `hasDialect`: it detected stubs via
  `dialect.startsWith('stub:')`, but stubs were registered under their real name,
  so the check was dead code and `hasDialect('js')` returned a false-positive
  `true`. With the stub removed, `hasDialect` reports only registered real
  engines, and the registry test now asserts the negative case (`hasDialect('js')
=== false`) so the gate can actually go red.

  No runtime behavior changes for any valid persisted artifact — no producer ever
  emitted `dialect: 'js'`. See the ADR-0058 addendum.

- Updated dependencies [f972574]
- Updated dependencies [22013aa]
- Updated dependencies [3ad3dd5]
- Updated dependencies [3a18b60]
- Updated dependencies [a8aa34c]
- Updated dependencies [a3823b2]
- Updated dependencies [43a3efb]
- Updated dependencies [524696a]
- Updated dependencies [5e3301d]
- Updated dependencies [46e876c]
- Updated dependencies [158aa14]
- Updated dependencies [d2723e2]
- Updated dependencies [fefcd54]
- Updated dependencies [beaf2de]
- Updated dependencies [369eb6e]
- Updated dependencies [b659111]
- Updated dependencies [5754a23]
- Updated dependencies [6c270a6]
- Updated dependencies [668dd17]
- Updated dependencies [8abf133]
- Updated dependencies [e0859b1]
- Updated dependencies [04ecd4e]
- Updated dependencies [4d5a892]
- Updated dependencies [16cebeb]
- Updated dependencies [86d30af]
- Updated dependencies [8923843]
- Updated dependencies [a2795f6]
- Updated dependencies [f16b492]
- Updated dependencies [4b6fde8]
- Updated dependencies [2018df9]
- Updated dependencies [fc5a3a2]
  - @objectstack/spec@16.0.0-rc.0

## 15.1.1

### Patch Changes

- @objectstack/spec@15.1.1

## 15.1.0

### Patch Changes

- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [3fe9df1]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [4109153]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [627f225]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
  - @objectstack/spec@15.1.0

## 15.0.0

### Patch Changes

- Updated dependencies [28b7c28]
- Updated dependencies [13749ec]
- Updated dependencies [e62c233]
- Updated dependencies [ed61c9b]
- Updated dependencies [31d04d4]
  - @objectstack/spec@15.0.0

## 14.8.0

### Patch Changes

- Updated dependencies [16b4bf6]
- Updated dependencies [16b4bf6]
- Updated dependencies [10e8983]
- Updated dependencies [607aaf4]
- Updated dependencies [bb71321]
  - @objectstack/spec@14.8.0

## 14.7.0

### Patch Changes

- Updated dependencies [d6a72eb]
  - @objectstack/spec@14.7.0

## 14.6.0

### Patch Changes

- Updated dependencies [609cb13]
- Updated dependencies [ce6d151]
  - @objectstack/spec@14.6.0

## 14.5.0

### Patch Changes

- Updated dependencies [526805e]
- Updated dependencies [d79ca07]
- Updated dependencies [33ebd34]
- Updated dependencies [c044f08]
- Updated dependencies [01274eb]
  - @objectstack/spec@14.5.0

## 14.4.0

### Patch Changes

- Updated dependencies [7953832]
- Updated dependencies [82e745e]
- Updated dependencies [f3035bd]
- Updated dependencies [82c0d94]
- Updated dependencies [7449476]
  - @objectstack/spec@14.4.0

## 14.3.0

### Patch Changes

- Updated dependencies [2a71f48]
- Updated dependencies [02f6af4]
- Updated dependencies [c1064f1]
  - @objectstack/spec@14.3.0

## 14.2.0

### Patch Changes

- Updated dependencies [ac8f029]
- Updated dependencies [4ab9958]
  - @objectstack/spec@14.2.0

## 14.1.0

### Patch Changes

- Updated dependencies [5a8465f]
- Updated dependencies [7f8620b]
- Updated dependencies [82ba3a6]
  - @objectstack/spec@14.1.0

## 14.0.0

### Patch Changes

- Updated dependencies [0a8e685]
- Updated dependencies [afa8115]
- Updated dependencies [80f12ca]
- Updated dependencies [e2fa074]
- Updated dependencies [23c8668]
- Updated dependencies [29f017d]
- Updated dependencies [216fa9a]
- Updated dependencies [6c22b12]
  - @objectstack/spec@14.0.0

## 13.0.0

### Major Changes

- 6d83431: ADR-0090 P1 breaking wave — permission model v2 concept convergence.

  Pre-launch one-step renames and secure defaults (no compatibility aliases, per
  ADR-0090 D3/D4 superseding ADR-0057 D5/D7's alias discipline):

  - `sys_role` → `sys_position`, `sys_user_role` → `sys_user_position` (field
    `role` → `position`), `sys_role_permission_set` → `sys_position_permission_set`
    (field `role_id` → `position_id`); `RoleSchema`/`defineRole` →
    `PositionSchema`/`definePosition` with **no `parent`** (positions are flat;
    hierarchy lives on the business-unit tree).
  - `ExecutionContext.roles[]` → `positions[]`; the EvalUser/CEL contract
    `current_user.roles` → `current_user.positions` (formula validators updated);
    stack property `roles:` → `positions:`; metadata kinds `role`/`profile` →
    `position` (profile kind removed).
  - `isProfile` removed from `PermissionSetSchema` (ADR-0090 D2); `isDefault`
    narrows to an install-time suggestion; `appDefaultProfileName` →
    `appDefaultPermissionSetName` (isDefault-only).
  - OWD enum drops legacy aliases `read`/`read_write`/`full`; new optional
    `externalSharingModel` (external dial, `private` default) lands as P1 spec
    shape (ADR-0090 D11).
  - **Secure default (D1)**: a custom object with an owner field and NO
    `sharingModel` now resolves `private` (was: fully public). System objects
    keep their explicit posture. Unrecognised stored values fail closed.
  - ExecutionContext gains the P1 principal-taxonomy shape (D10):
    `principalKind` / `audience` / `onBehalfOf` (optional, semantics phase in
    later).
  - Sharing recipients: `role` → `position` (expanded via `sys_user_position`
    ∪ the better-auth membership transition source); `role_and_subordinates`
    removed — `unit_and_subordinates` now expands the business-unit subtree
    (finishes ADR-0057 D5's re-homing).

### Patch Changes

- Updated dependencies [6d83431]
- Updated dependencies [01917c2]
- Updated dependencies [b271691]
- Updated dependencies [a5a1e41]
- Updated dependencies [466adf6]
- Updated dependencies [5be00c3]
- Updated dependencies [466adf6]
- Updated dependencies [2bee609]
- Updated dependencies [fc7e7f7]
  - @objectstack/spec@13.0.0

## 12.6.0

### Patch Changes

- Updated dependencies [6cebf22]
  - @objectstack/spec@12.6.0

## 12.5.0

### Patch Changes

- Updated dependencies [8b3d363]
  - @objectstack/spec@12.5.0

## 12.4.0

### Patch Changes

- Updated dependencies [60dc3ba]
  - @objectstack/spec@12.4.0

## 12.3.0

### Patch Changes

- Updated dependencies [e7eceec]
  - @objectstack/spec@12.3.0

## 12.2.0

### Patch Changes

- Updated dependencies [fce8ff4]
- Updated dependencies [3962023]
- Updated dependencies [2bb193d]
- Updated dependencies [0426d27]
- Updated dependencies [da807f7]
  - @objectstack/spec@12.2.0

## 12.1.0

### Patch Changes

- Updated dependencies [93e6d02]
  - @objectstack/spec@12.1.0

## 12.0.0

### Patch Changes

- Updated dependencies [a8df396]
- Updated dependencies [e695fe0]
- Updated dependencies [7c09621]
- Updated dependencies [7709db4]
- Updated dependencies [2082109]
- Updated dependencies [7c09621]
- Updated dependencies [9860de4]
- Updated dependencies [069c205]
  - @objectstack/spec@12.0.0

## 11.10.0

### Patch Changes

- Updated dependencies [6a9397e]
- Updated dependencies [c0efe5d]
  - @objectstack/spec@11.10.0

## 11.9.0

### Patch Changes

- Updated dependencies [d3595d9]
  - @objectstack/spec@11.9.0

## 11.8.0

### Patch Changes

- @objectstack/spec@11.8.0

## 11.7.0

### Patch Changes

- Updated dependencies [5178906]
  - @objectstack/spec@11.7.0

## 11.6.0

### Patch Changes

- @objectstack/spec@11.6.0

## 11.5.0

### Patch Changes

- Updated dependencies [6ee4f04]
- Updated dependencies [c1e3a65]
  - @objectstack/spec@11.5.0

## 11.4.0

### Patch Changes

- Updated dependencies [5821c51]
- Updated dependencies [a0fce3f]
  - @objectstack/spec@11.4.0

## 11.3.0

### Patch Changes

- Updated dependencies [58e8e31]
- Updated dependencies [b4a5df0]
  - @objectstack/spec@11.3.0

## 11.2.0

### Patch Changes

- Updated dependencies [d0f4b13]
- Updated dependencies [302bdab]
  - @objectstack/spec@11.2.0

## 11.1.0

### Patch Changes

- Updated dependencies [ecf193f]
- Updated dependencies [51bec81]
- Updated dependencies [3e593a7]
- Updated dependencies [63d5403]
  - @objectstack/spec@11.1.0

## 11.0.0

### Minor Changes

- ef3ed67: Formula field typing: `inferExpressionType()` + a declared `returnType`.

  - `@objectstack/formula`: new `inferExpressionType()` (and lower-level `inferCelType()`) surfaces the cel-js type-checker's result for a CEL value/formula expression, mapped to `number | text | boolean | date | unknown`. Conservative — two `dyn` operands stay `unknown`; typed literals/stdlib returns pin a concrete type.
  - `@objectstack/spec`: `FieldSchema` gains an optional `returnType` (`number|text|boolean|date`) so a formula field can carry its declared value type (the way Salesforce/Airtable do), letting consumers (dataset measures, formatting, validation) read a declared type instead of re-parsing the expression.

### Patch Changes

- Updated dependencies [ab5718a]
- Updated dependencies [4845c12]
- Updated dependencies [c1a754a]
- Updated dependencies [6fbe91f]
- Updated dependencies [715d667]
- Updated dependencies [5eef4cf]
- Updated dependencies [72759e1]
- Updated dependencies [6c4fbd9]
- Updated dependencies [ef3ed67]
- Updated dependencies [cd51229]
- Updated dependencies [7697a0e]
- Updated dependencies [e7e04f1]
- Updated dependencies [cfd5ac4]
- Updated dependencies [2be5c1f]
- Updated dependencies [ad143ce]
- Updated dependencies [5c4a8c8]
- Updated dependencies [3afaeed]
- Updated dependencies [8801c02]
- Updated dependencies [3d04e06]
- Updated dependencies [4a84c98]
- Updated dependencies [d980f0d]
- Updated dependencies [a658523]
- Updated dependencies [82ff91c]
- Updated dependencies [638f472]
  - @objectstack/spec@11.0.0

## 10.3.0

### Patch Changes

- @objectstack/spec@10.3.0

## 10.2.0

### Patch Changes

- Updated dependencies [b496498]
  - @objectstack/spec@10.2.0

## 10.1.0

### Patch Changes

- Updated dependencies [49da36e]
- Updated dependencies [ac79f16]
  - @objectstack/spec@10.1.0

## 10.0.0

### Minor Changes

- cfd86ce: ADR-0058 — expression & predicate surface unification. Adds the canonical
  CEL→FilterCondition pushdown compiler in `@objectstack/formula`
  (`compileCelToFilter`, `isPushdownableCel`, `lowerCelAst`) plus an in-memory
  `matchesFilterCondition` backend (one AST, three backends). `plugin-security`
  (RLS `using`, via a SQL bridge) and `plugin-sharing` (`celToFilter`) cut over to
  it, retiring the bespoke regex/field-equality front-ends. Compound sharing
  conditions now compile and enforce end-to-end (closes #1887). The RLS `check`
  clause is now enforced on the write post-image (insert/by-id update), fail-closed.
  Non-pushdownable predicates (arithmetic, functions, subqueries, cross-object) are
  an authoring compile error, never silently dropped (ADR-0049/0055).

### Patch Changes

- 48a307a: build: validate UI action `visible` / `disabled` predicates at compile time

  Extends the ADR-0032 build-time expression check to cover action `visible` and
  `disabled` predicates (stack-level and object-attached), evaluated record-scoped
  like validation rules. A record-header / row action's `visible` is evaluated by
  `ActionEngine` against `{ record, recordId, objectName, user, … }` with
  fail-closed semantics, so a **bare** field reference (`!done` instead of
  `!record.done`) throws at runtime and the action is **silently hidden on every
  record** — the trap behind the #2183 "Mark Done never hides" debugging hunt.
  `os build` now reports it as an error with the corrective `record.<field>`
  message instead of letting it ship.

  `@objectstack/formula`: `ctx` and `features` are added to the record-scope
  namespace roots (alongside the existing `user`, `data`, `context`, …) so the
  ambient globals real action predicates use (`record.id == ctx.user.id`,
  `features.multiOrgEnabled`) are not false-positives. Verified against the full
  monorepo build (every example + platform bundle still compiles clean).

- 25fc0e4: build: extend ADR-0032 predicate validation to all flat record-scoped sites

  Builds on the action-predicate guard. `os build` now also validates these
  record-scoped predicates for bare field references (`status` instead of
  `record.status`), which otherwise evaluate to nothing at runtime and silently
  mis-behave:

  - **field conditional rules** — `requiredWhen`, `readonlyWhen`,
    `conditionalRequired`, `visibleWhen` (server-enforced; a broken one is
    fail-open — the required/readonly rule just never fires);
  - **sharing-rule `condition`** (security-critical — decides which rows a
    principal sees);
  - **lifecycle hook `condition`** (skips the handler when false);
  - **nested `when`** on `conditional` validation rules (previously only the
    top-level rule predicate was checked).

  `@objectstack/formula`: adds `parent` to the record-scope namespace roots —
  master-detail inline grids inject the header record as `parent` for a child
  field's `readonlyWhen`/`requiredWhen` (ADR-0036, #1581), so `parent.status` is
  legitimate, not a bare ref. Verified against the full monorepo build (76 tasks
  clean).

  Not yet covered (separate follow-up — needs a recursive view/page tree walker
  and per-node scope classification): deeply-nested UI visibility predicates
  (`view` element/section `visibleOn`/`condition`, `page` component `visibility`),
  object field-group `visibleOn`, and app-nav `visible` (user/feature-scoped, not
  record-scoped).

- Updated dependencies [d7ff626]
- Updated dependencies [2a1b16b]
- Updated dependencies [e16f2a8]
- Updated dependencies [e411a82]
- Updated dependencies [a581385]
- Updated dependencies [220ce5b]
- Updated dependencies [3efe334]
- Updated dependencies [feead7e]
- Updated dependencies [6ca20b3]
- Updated dependencies [5f875fe]
- Updated dependencies [b469950]
  - @objectstack/spec@10.0.0

## 9.11.0

### Patch Changes

- Updated dependencies [e7f6539]
- Updated dependencies [2365d07]
- Updated dependencies [6595b53]
- Updated dependencies [fa8964d]
- Updated dependencies [36138c7]
- Updated dependencies [a8e4f3b]
- Updated dependencies [4c213c2]
- Updated dependencies [2afb612]
  - @objectstack/spec@9.11.0

## 9.10.0

### Minor Changes

- 1f88fd9: Add `addDays(date, n)` and `addMonths(date, n)` to the CEL standard library — shift an arbitrary date by a (possibly negative) number of days or months. Unlike `daysFromNow`, these operate on a _given_ date (the "next service date = last service + cycle" shape). `addMonths` clamps to the target month's last day (`addMonths(date('2026-01-31'), 1)` → Feb 28, never overflowing into March). Both coerce their inputs (Date | ISO string | epoch) and type `n` as `dyn` so a record number field arriving as a `double` doesn't fault `no such overload` (#1928).

### Patch Changes

- Updated dependencies [db02bd5]
- Updated dependencies [641675d]
- Updated dependencies [94e9040]
- Updated dependencies [1f88fd9]
- Updated dependencies [1f88fd9]
  - @objectstack/spec@9.10.0

## 9.9.1

### Patch Changes

- @objectstack/spec@9.9.1

## 9.9.0

### Minor Changes

- d99a75a: feat(formula): timezone-aware `today()` / `daysFromNow()` / `daysAgo()` (ADR-0053 Phase 2)

  These are now **calendar-day** functions resolved in a reference timezone, threaded from `ExecutionContext.timezone` (#1978) through `EvalContext.timezone` into the CEL stdlib. Each returns the reference-tz calendar day expressed as a **UTC-midnight `Date`** (ADR-0053 decision D1) — the one representation consistent with how `Field.date` strings hydrate, how the SQL driver normalizes date filters, and how Phase 1 stores dates. So `record.close_date == daysFromNow(30)` now matches in-memory too, not just at the storage boundary. The timezone calculation uses `Intl.DateTimeFormat` (DST-safe; no hand-rolled offset math).

  **⚠️ Behavior change:** `daysFromNow(n)` / `daysAgo(n)` previously kept the wall-clock time of `now` (e.g. `daysFromNow(30)` at `10:00Z` → `…T10:00:00Z`). They now drop the time and return the calendar day at **midnight** (`…T00:00:00Z`) — the ADR-0053 "defect #3" fix. `today()` is unchanged at UTC (it already truncated to start-of-day). For a genuine sub-day offset use the documented escape hatch `now() + duration("Nh")`.

  With no reference timezone configured the zone resolves to `UTC`, so `today()` is byte-for-byte unchanged; only the `daysFromNow`/`daysAgo` midnight-truncation differs from before. `objectql` threads `execCtx.timezone` into read-time formula evaluation (`applyFormulaPlan`) and default-value expressions (`applyFieldDefaults`).

  Part of #1980. (Consuming a non-UTC reference timezone end-to-end also needs the `localization` settings manifest noted in #1978.)

- 575448d: feat(formula,email): render `datetime` in a reference timezone (ADR-0053 Phase 2)

  `datetime` template holes now render in a reference timezone's wall-clock when one is supplied, at the presentation boundary — storage stays UTC.

  - **Formula template engine** — the `datetime` formatter takes the reference timezone from `EvalContext.timezone` (threaded in #1980) and passes it to `Intl.DateTimeFormat`. `{{ ts | datetime }}` renders in that zone; `{{ ts | datetime:iso }}` stays UTC (machine-readable). Calendar-day `date` rendering is intentionally **unchanged** (tz-naive — a `Field.date` has no zone). New exported `formatValue(name, value, arg, { locale, timeZone })` makes the whitelisted formatters reusable outside the full CEL template engine.
  - **Email pipeline** — `plugin-email`'s renderer previously bypassed the formatter pipeline (`String()` only), so a datetime went out as raw ISO. Email holes now accept the shared formula formatters — `{{ order.total | currency }}`, `{{ ts | datetime }}` — reusing `formatValue` (single source of truth), while keeping the engine's HTML-escaping and `{{{ }}}` raw-output semantics. `SendTemplateInput.timezone` (mirroring the existing `locale`) flows into rendering so an email's datetime shows the recipient's wall-clock.

### Patch Changes

- Updated dependencies [84249a4]
- Updated dependencies [11af299]
- Updated dependencies [d5774b5]
- Updated dependencies [134043a]
- Updated dependencies [90108e0]
- Updated dependencies [9afeb2d]
- Updated dependencies [6bec07e]
- Updated dependencies [601cc11]
- Updated dependencies [575448d]
  - @objectstack/spec@9.9.0

## 9.8.0

### Minor Changes

- c17d2c8: feat(formula): register the CEL functions the authoring catalog advertises (daysBetween, abs, round, min, max, upper, lower, contains, startsWith, endsWith, matches, len, isEmpty, date, datetime)

  `introspectScope` / `CEL_STDLIB_FUNCTIONS` advertised 25 functions to authors
  (incl. AI), but only 8 were registered — 14 faulted at runtime (`daysBetween`,
  `abs`, `round`, `min`, `max`, `upper`, `lower`, `len`, `isEmpty`, `contains`,
  `startsWith`, `endsWith`, `matches`, plus `date`/`datetime`). Authors were told
  to call functions that don't exist (e.g. `daysBetween` for "days remaining").

  Register the genuinely-useful set in `registerStdLib` with dyn-lenient signatures
  (so a `Field.date` arriving as a string still works) and internal coercion, and
  reconcile the catalog so every advertised entry resolves — guarded by a test that
  evaluates every `CEL_STDLIB_FUNCTIONS` entry. Pure additions; no behavior change
  to existing expressions.

### Patch Changes

- Updated dependencies [97c55b3]
- Updated dependencies [1b1f490]
  - @objectstack/spec@9.8.0

## 9.7.0

### Minor Changes

- ff0a87a: feat(validate): flag bare field references in record-scoped CEL sites at build time

  > **Heads-up for downstream:** this adds a NEW build-time error. A `Field.formula`
  > or validation predicate that references a field bare (`amount` instead of
  > `record.amount`) now fails `objectstack compile`. These expressions were already
  > silently broken at runtime (they evaluated to `null` / never fired), so this is a
  > fix that surfaces a latent bug — but a stack carrying one will go from
  > "builds, silently wrong" to "fails the build" on upgrade. The error message
  > states the exact correction (`write record.<field>`).

  A `Field.formula` and an object validation predicate evaluate against the
  `record` namespace only — there is no field flattening — so a bare top-level
  identifier (`amount`, `status`) resolves to nothing and the expression silently
  evaluates to `null` / never fires. This is the silent-at-runtime class behind
  the broken example-crm formulas (#1927) and is exactly what AI authors get wrong.

  `validateExpression` now takes an evaluation `scope` and, for `scope: 'record'`,
  reports a bare reference with the corrective form (`write record.<field>`). The
  check is schema-free and acts only on cel-js's `Unknown variable` fault, so it
  cannot false-positive on arithmetic/comparison/null-guard type overloads. Flow
  and automation conditions keep the default `scope: 'flattened'` — the record's
  fields ARE spread to top-level there (alongside flow variables), so bare refs
  are correct and are NOT flagged. `objectstack compile` wires `record` scope for
  field formulas and validation predicates; flow conditions stay flattened.

### Patch Changes

- 82c7438: fix(formula): register mixed `double <op> int` arithmetic overloads so number-field formulas compute

  cel-js types a record field number as `double` and a bare integer literal as
  `int`, and ships overloads only for matching numeric pairs. So an everyday
  formula like `record.amount / 100` or `record.price * 2` faulted at runtime
  (`no such overload: dyn<double> / int`); the engine caught the fault and the
  formula silently evaluated to `null` — passing build, empty at runtime (#1928).

  The CEL engine now registers the missing `double <op> int` / `int <op> double`
  overloads for `+ - * / %`, computing the result as a `double` (CEL's mixed-numeric
  promotion). Pure `int op int` is untouched, so integer division (`7 / 2 == 3`)
  keeps its semantics — the overloads fire only when the operands are genuinely a
  `double` and an `int`. Authors no longer need the `/ 100.0` float-literal workaround.

- 417b6ac: feat(validate): advisory did-you-mean warnings for likely field typos in flow conditions

  Adds a non-blocking warning channel to build-time expression validation (#1928
  tier 3). Flow / automation conditions flatten the record's fields to top-level,
  so a bare `status` is correct — but a bare NON-field identifier is either a flow
  variable or a typo. When it is a near-miss of a known field (edit distance), the
  build now emits a `did you mean \`status\`?`warning instead of staying silent,
WITHOUT failing the build (a genuine flow variable won't be close to a field
name, so it stays quiet).`ExprValidationResult`gains a`warnings`array and`ExprIssue`a`severity`; `objectstack compile` prints warnings and only fails on
  errors. This closes the silent-skip gap for misspelled trigger-condition fields
  (the #1877 family) without the false-positive risk of a hard gate.

  - @objectstack/spec@9.7.0

## 9.6.0

### Patch Changes

- bb00a50: fix(formula): catch unknown functions in CEL conditions at build (#1877)

  `compile()` discarded cel-js's type-check verdict because `check()` returns a `TypeCheckResult` object (`{ valid, error }`), not an array — so the `Array.isArray(checkErrors)` guard never matched. A condition calling an unknown function (`PRIOR(status)`, a typo'd `isBlnk(...)`) type-checks as `found no matching overload`, but that result never surfaced, so `objectstack compile`, `registerFlow`, and the `validate_expression` tool all accepted the predicate, which then silently no-op'd the flow at runtime. Now reads the documented `{ valid, error }` shape, closing the gap for flow conditions, validation rules, and field formulas at once.

- Updated dependencies [d1e930a]
- Updated dependencies [71578f2]
- Updated dependencies [5e3a301]
- Updated dependencies [5db2742]
  - @objectstack/spec@9.6.0

## 9.5.1

### Patch Changes

- Updated dependencies [ee72aae]
  - @objectstack/spec@9.5.1

## 9.5.0

### Patch Changes

- Updated dependencies [d08551c]
- Updated dependencies [707aeed]
- Updated dependencies [7a103d4]
- Updated dependencies [4b01250]
  - @objectstack/spec@9.5.0

## 9.4.0

### Patch Changes

- Updated dependencies [060467a]
- Updated dependencies [0856476]
- Updated dependencies [b678d8c]
- Updated dependencies [b678d8c]
- Updated dependencies [b678d8c]
  - @objectstack/spec@9.4.0

## 9.3.0

### Patch Changes

- Updated dependencies [1ada658]
- Updated dependencies [3219191]
- Updated dependencies [290f631]
- Updated dependencies [50b7b47]
- Updated dependencies [f15d6f6]
- Updated dependencies [f8684ea]
- Updated dependencies [b4765be]
  - @objectstack/spec@9.3.0

## 9.2.0

### Patch Changes

- Updated dependencies [2f57b75]
- Updated dependencies [2f57b75]
  - @objectstack/spec@9.2.0

## 9.1.0

### Patch Changes

- Updated dependencies [b9062c9]
  - @objectstack/spec@9.1.0

## 9.0.1

### Patch Changes

- Updated dependencies [1817845]
  - @objectstack/spec@9.0.1

## 9.0.0

### Patch Changes

- Updated dependencies [4c3f693]
- Updated dependencies [0bf39f1]
- Updated dependencies [f533f42]
- Updated dependencies [1c83ee8]
  - @objectstack/spec@9.0.0

## 8.0.1

### Patch Changes

- @objectstack/spec@8.0.1

## 8.0.0

### Patch Changes

- Updated dependencies [a46c017]
- Updated dependencies [b990b89]
- Updated dependencies [99111ec]
- Updated dependencies [d5a8161]
- Updated dependencies [5cf1f1b]
- Updated dependencies [9ef89d4]
- Updated dependencies [3306d2f]
- Updated dependencies [bc44195]
- Updated dependencies [9e2e229]
  - @objectstack/spec@8.0.0

## 7.9.0

### Patch Changes

- @objectstack/spec@7.9.0

## 7.8.0

### Patch Changes

- f01f9fa: fix(formula): hydrate ISO date/datetime strings on CEL `no such overload` fault (#1530)

  Date-typed formula fields and date predicates always evaluated to `null`:
  `Field.date`/`Field.datetime` serialize to ISO strings, and cel-js compared the
  raw string against the `google.protobuf.Timestamp` from `today()`/`now()`/
  `daysFromNow()`, raising `no such overload` (swallowed to null). The existing
  numeric-string fault-retry (#1534) is now extended to also coerce strict ISO-8601
  date/date-time strings to `Date` before retrying once, fixing every caller
  (formula fields, flow conditions, validation/workflow predicates). Hydration runs
  only after a fault, so clean expressions are never re-interpreted and genuine
  non-temporal strings still fault loudly.

- Updated dependencies [06f2bbb]
- Updated dependencies [36719db]
- Updated dependencies [424ab26]
  - @objectstack/spec@7.8.0

## 7.7.0

### Patch Changes

- 825ab06: fix(formula): hydrate string-serialized numeric fields in CEL comparisons (#1534)

  Numeric fields that serialize as strings — `Field.rating(allowHalf)` → `"5.0"`, `Field.currency(scale)` → `"250000.00"`, `Field.percent` — made comparisons like `record.rating >= 4` fault under strict CEL with `no such overload: dyn >= int`. In flow decision/edge conditions this silently dead-ended the run (no edge matched), and in objectql `applyFormulaPlan` it swallowed to `null`.

  The CEL engine now retries an evaluation **once** with purely-numeric strings hydrated to numbers, but only after a `no such overload` fault — so a comparison that already type-checks is never re-interpreted (a zip like `"02134"` stays a string in `record.zip == "02134"`). Because both the automation condition path (`service-automation` `evaluateCondition`) and the objectql formula path route through `ExpressionEngine.evaluate`, both are fixed consistently. A genuinely non-numeric operand (e.g. `record.rating >= 4` where `rating` is `"high"`) still faults loudly rather than being silently rescued.

- Updated dependencies [b391955]
- Updated dependencies [f06b64e]
- Updated dependencies [023bf93]
  - @objectstack/spec@7.7.0

## 7.6.0

### Minor Changes

- c4a4cbd: ADR-0032 (phase 1): validate-by-default expression layer — no silent failure.

  Kills the #1491 class where a malformed predicate (e.g. the `{record.x}`
  template-brace-in-CEL mistake) silently evaluated to `false` and made a flow
  "fire" with no effect:

  - **service-automation**: flow `evaluateCondition` no longer swallows CEL
    failures to `false` — it throws an attributed, corrective error; and
    `registerFlow` now parse-validates every predicate (start/decision/edge
    condition) at registration, failing loudly with the offending location +
    source + the fix.
  - **formula**: new shared validator — `validateExpression(role, src, schema?)`,
    `introspectScope`, `CEL_STDLIB_FUNCTIONS` — with schema-aware field-existence
    - did-you-mean. The `{{ }}` template engine gains a formatter whitelist
      (`currency`/`number`/`percent`/`date`/`datetime`/`truncate`/`upper`/`lower`/
      `default`/…) with defined value→string semantics; arbitrary logic in holes is
      rejected. Plain `{{ path }}` stays back-compatible.
  - **cli**: `objectstack compile` validates every flow / validation-rule /
    field-formula predicate against the resolved object schema and fails the
    build with located, corrective messages.
  - **service-ai**: new agent-callable `validate_expression` tool so authoring
    agents self-correct before committing.
  - **spec**: fix the `FlowSchema` JSDoc example that taught the bad
    `condition: "{amount} < 500"` single-brace form.

### Patch Changes

- Updated dependencies [955d4c8]
- Updated dependencies [c4a4cbd]
- Updated dependencies [b046ec2]
- Updated dependencies [2170ad9]
- Updated dependencies [02d6359]
- Updated dependencies [7648242]
- Updated dependencies [8fa1e7f]
- Updated dependencies [55866f5]
- Updated dependencies [60f9c45]
  - @objectstack/spec@7.6.0

## 7.5.0

### Patch Changes

- @objectstack/spec@7.5.0

## 7.4.1

### Patch Changes

- @objectstack/spec@7.4.1

## 7.4.0

### Patch Changes

- Updated dependencies [23c7107]
- Updated dependencies [c72daad]
- Updated dependencies [f115182]
- Updated dependencies [2faf9f2]
- Updated dependencies [2faf9f2]
- Updated dependencies [2faf9f2]
- Updated dependencies [58b450b]
- Updated dependencies [82eb6cf]
- Updated dependencies [13d8653]
- Updated dependencies [ff3d006]
- Updated dependencies [5e831de]
  - @objectstack/spec@7.4.0

## 7.3.0

### Patch Changes

- Updated dependencies [5e7c554]
  - @objectstack/spec@7.3.0

## 7.2.1

### Patch Changes

- @objectstack/spec@7.2.1

## 7.2.0

### Patch Changes

- @objectstack/spec@7.2.0

## 7.1.0

### Patch Changes

- Updated dependencies [47a92f4]
  - @objectstack/spec@7.1.0

## 7.0.0

### Patch Changes

- Updated dependencies [74470ad]
- Updated dependencies [d29617e]
- Updated dependencies [dc72172]
  - @objectstack/spec@7.0.0

## 6.9.0

### Patch Changes

- @objectstack/spec@6.9.0

## 6.8.1

### Patch Changes

- @objectstack/spec@6.8.1

## 6.8.0

### Patch Changes

- Updated dependencies [6e88f77]
- Updated dependencies [c8b9f57]
  - @objectstack/spec@6.8.0

## 6.7.1

### Patch Changes

- @objectstack/spec@6.7.1

## 6.7.0

### Patch Changes

- Updated dependencies [430067b]
- Updated dependencies [4f9e9d4]
  - @objectstack/spec@6.7.0

## 6.6.0

### Patch Changes

- Updated dependencies [a49cfc2]
  - @objectstack/spec@6.6.0

## 6.5.1

### Patch Changes

- @objectstack/spec@6.5.1

## 6.5.0

### Patch Changes

- @objectstack/spec@6.5.0

## 6.4.0

### Patch Changes

- Updated dependencies [f8651cc]
- Updated dependencies [f8651cc]
- Updated dependencies [0bf6f9a]
  - @objectstack/spec@6.4.0

## 6.3.0

### Patch Changes

- @objectstack/spec@6.3.0

## 6.2.0

### Patch Changes

- Updated dependencies [b4c74a9]
  - @objectstack/spec@6.2.0

## 6.1.1

### Patch Changes

- @objectstack/spec@6.1.1

## 6.1.0

### Patch Changes

- Updated dependencies [93c0589]
  - @objectstack/spec@6.1.0

## 6.0.0

### Patch Changes

- Updated dependencies [629a716]
- Updated dependencies [dbc4f7d]
- Updated dependencies [944f187]
  - @objectstack/spec@6.0.0

## 5.2.0

### Patch Changes

- Updated dependencies [bab2b20]
- Updated dependencies [fa011d8]
- Updated dependencies [b806f58]
  - @objectstack/spec@5.2.0

## 5.1.0

### Patch Changes

- Updated dependencies [75f4ee6]
- Updated dependencies [823d559]
  - @objectstack/spec@5.1.0

## 5.0.0

### Patch Changes

- Updated dependencies [2f9073a]
  - @objectstack/spec@5.0.0

## 4.2.0

### Patch Changes

- Updated dependencies [2869891]
  - @objectstack/spec@4.2.0

## 4.1.1

### Patch Changes

- @objectstack/spec@4.1.1

## 4.1.0

### Patch Changes

- Updated dependencies [2108c30]
- Updated dependencies [23db640]
  - @objectstack/spec@4.1.0

## 4.0.5

### Patch Changes

- 15e0df6: chore: unify all package versions to a single patch release
- Updated dependencies [15e0df6]
  - @objectstack/spec@4.0.5
