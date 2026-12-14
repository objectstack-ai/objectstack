---
name: objectstack-formula
description: >
  Write a CEL expression wherever ObjectStack takes one, in a project or through
  MCP: formula fields, `visibleWhen` / `requiredWhen` rules, validation, sharing
  and visibility predicates, flow conditions, seed values, Salesforce formulas
  ported to CEL. Use when asked how to express a condition or calculation, or
  writing an `F`, `P` or `cel` literal. Not for ObjectQL query filters
  (objectstack-query), SQL fragments, or hook bodies (objectstack-data).
license: Apache-2.0
compatibility: Requires @objectstack/spec 19.x and @objectstack/formula 19.x (CEL)
metadata:
  author: objectstack-ai
  version: "19.0.0"
  domain: expression
  tags: cel, formula, predicate, condition, validation, visibility, seed-dynamic
---

# Expressions (CEL) — ObjectStack Formula Protocol

Every expression in metadata is one envelope, `{ dialect, source }` (`Expression`); a computed
value or a condition is **CEL**. Dialects: `cel`, `cron`, `template`; there is no `js`.

## First checks

1. **Version.** Where the installed `@objectstack/spec` version differs from this skill's
   `compatibility` line, the installed contract is right.
2. **Read first**: the object's declared fields (every `record.<field>` must be one, and whether
   it is nullable decides its guard) and the contract of the key that takes the expression
   ([references/_index.md](./references/_index.md)). Never recall a function: the list below
   is the advertised bare-callable set; an unknown name fails `os build`.
3. **Bare CEL under a tag**: `F` for a formula field's `expression`, `P` for a predicate,
   `cel` for a seed or default value. Never wrap a field reference in braces: `{…}` is a CEL
   map literal, a parse error. Structured-output JSON carries the envelope, never a bare
   string; a bare-string `defaultValue` is a literal. Salesforce spellings fail the build:
   `AND` / `OR` / `NOT` are `&&` / `||` / `!`, `=` / `<>` are `==` / `!=`, `ISBLANK(x)` is
   `isBlank(record.x)`, `OLD.x` / `NEW.x` are `previous.x` / `record.x`, a bare field is
   `record.field`.
4. **Verify**: `os validate` and `os build` judge every expression in the stack; the
   `validate_expression` agent tool judges one before it is saved.

<!-- os:check -->
```ts
import { F, P, cel } from '@objectstack/spec';

F`coalesce(record.first_name, '') + ' ' + coalesce(record.last_name, '')`; // null + text throws
F`coalesce(record.cost, 0) > 0 ? ((coalesce(record.revenue, 0) - record.cost) * 100) / record.cost : 0.0`;
F`isoDate(date(record.start_at))`;
F`isoDate(addDays(record.due_date, 7))`;
F`'v' + string(record.version_no) + ' · ' + label(record.kind)`;
P`record.amount != null && record.amount > 10000 && record.region in ['us', 'eu']`;
P`previous != null && previous.status != 'escalated' && record.status == 'escalated'`;
const seed = { close_date: cel`daysFromNow(45)` };
```

## Scope and functions

Roots: `record`, `previous`, `input` (hook payload), `parent` (a line item's header), `data` (a
metadata-form row), `current_user` (alias `user`), `os.user.id`, `os.org.id`, `os.org.tier` (no
`slug` or `name`), `os.env`; in a flow, `vars.<step>.<key>`.

- Dates: `now()`, `today()`, `daysFromNow(n)`, `daysAgo(n)`, `daysBetween(a, b)`, `addDays(d, n)`,
  `addMonths(d, n)`, `date(s)`, `datetime(s)`, `isoDate(t)`, `isoDatetime(t)`,
  `addWorkingDays(d, n[, code])`, `workingDaysBetween(a, b[, code])`, `addWorkingHours(t, h[, code])`
- Numbers: `abs(x)`, `round(x)`, `floor(x)`, `ceil(x)`, `min(a, b)`, `max(a, b)`, `rmbUpper(x)`
- Text: `upper(s)`, `lower(s)`, `trim(s)`, `contains(s, sub)`, `startsWith(s, p)`, `endsWith(s, p)`,
  `matches(s, re)`, `joinNonEmpty(list, sep)`
- Null-ish: `isBlank(v)`, `isEmpty(v)`, `coalesce(v, fallback)`, `len(v)`. Options: `label(record.f)`
- CEL built-ins: `has(x)`, `size(x)`, `int(x)`, `string(x)`, `bool(x)`, `double(x)`,
  `timestamp(s)`, `duration(s)`

## Traps

1. **`has()` is not a null check.** A server-evaluated predicate (validation, `requiredWhen`,
   `readonlyWhen`, option `visibleWhen`, hook `condition`, a record-triggered flow) reads a
   record total over the declared fields: an empty one is `null`, `has(record.f)` is always
   true, and the guard is `!= null` or `!isBlank()`.
   The build refuses a validation, `requiredWhen`, hook or record-triggered flow predicate with
   an ordering or arithmetic operator (never `==` or `in`) on a nullable field (no `required`,
   no default; or an injected `organization_id`, `owner_id`, `created_by`, `updated_by`,
   `owning_business_unit_id` or `queue`, null on some writes) and no such test in the same
   branch. In a flow condition a bare `budget` is `record.budget` unless a flow variable
   or node id holds it; spell the guard `record.budget != null && record.budget > 200000`, or
   a null fails the run after the write that fired it has landed.
2. **Action `visible` / `disabled` are the exception.** They read the row the client holds,
   where a key can be absent and reading it faults: the action is hidden, or left refused,
   silently. Guard `has(record.x) && record.x != null`, one `has()` per segment of a nested
   path; `has()` alone is enough beside a literal `==` / `!=`.
3. **A transition compares `previous`.** `record` is the state after the write, true on every
   later update too. `previous` is that row's pre-write row, per row on a bulk
   (`multi: true`) write (hooks in both phases, validation, record-change triggers); on
   insert it is `null`, so `previous.x` faults: write `previous != null && …`. A hook
   `condition` that cannot evaluate (a typo'd key, a read off a null `previous`) ABORTS the
   write with no `onError` escape. Above 10 000 matched rows a predicate write on an object
   with per-row hooks is refused: paginate.
4. **A list field never `==` a scalar.** `record.tags == 'vip'` is refused (`list-equality`) for
   `multiselect` / `checkboxes` / `tags` and any `multiple: true` field. Test membership,
   null-guarded and parenthesised, per site:
   - evaluated as CEL (hook, validation, visibility): `(has(record.tags) && record.tags != null && 'vip' in record.tags)`
   - a flow condition's bare name: `(tags != null && 'vip' in tags)`
   - a `SharingRule` `condition`, compiled to a query filter where `has()` and a literal-first
     `in` do not lower (the build fails): `(record.tags != null && record.tags.contains('vip'))`
5. **A `date` / `datetime` field is its ISO text.** The build refuses it in a timestamp-only
   call or method (`date-text-call`); wrap it in `date()` first, as above and in
   `date(record.start_date).getFullYear()`. `daysBetween`, `addDays` and `addMonths` take it
   as is. `timestamp(s)` parses a full instant, never a `date` field. The build refuses date
   arithmetic (`end - start`, `date + n`) and a date ordered against a number (`date > 5`): days
   remaining is `daysBetween(today(), record.due)`, `n` days ahead `daysFromNow(n)`, hours
   `double((datetime(record.end_at) - datetime(record.start_at)).getMinutes()) / 60.0`, a
   sub-day offset `now() + duration("3h")`. `daysFromNow` / `daysAgo` take whole days as an
   int, never a field read: on a number-valued field (`day-offset-number-field`) write
   `daysFromNow(int(record.n))` or `addDays(today(), record.n)` (`-record.n` for `daysAgo`); on
   any other (`day-offset-field`), an int literal or a number through `int(…)`.
6. **`label()` and the working-day functions are for a formula or a stored field's
   `expression`.** `label(record.kind)` reads a select value's option label in the reader's
   locale, `''` for null; on a `multiple: true` select, every selected label in stored order
   joined with `, `; a stored field stores the declared label. In a predicate it faults:
   compare the option value, never its label (✅ `record.kind == 'urgent'` ❌ `== 'Urgent'`,
   which a field rule refuses: `field-rule-option-label`). The working-day functions (calendar
   `code` a quoted literal) are refused anywhere else; with no default calendar, or a count past its maintained span, they
   read null.
7. **A dynamic seed value is `` cel`…` ``, never a JavaScript date**: that is evaluated at
   build, so every customer gets the author's clock and two builds differ.
8. **A `template` is not CEL.** It is `{{ path }}` or `{{ path | formatter[:arg] }}`: double
   braces only, no conditionals, a missing path renders empty; the formatters are
   `TEMPLATE_FORMATTERS` (`@objectstack/formula`). `currency` takes a literal code
   (`currency:EUR`); only an email template may read it from the send's data,
   `{{ amount | currency:@currency_code }}`.

## Where to go

| Need | Open |
|:-|:-|
| The envelope and helpers; which keys take an expression | `node_modules/@objectstack/spec/src/shared/expression.zod.ts`, then the key's own schema |
| What a function returns, the cookbook, working days, the legacy table, formatters | https://objectstack.ai/docs/data-modeling/formulas |
| Filter, sort or search: a `formula` field is virtual and all three refuse it (`400`); a view filter is a structured rule or date macro, not CEL | **objectstack-query** |
| Fields, [conditional rules](../objectstack-data/SKILL.md#conditional-field-rules), validation, hooks (per-row rewrites), seeds, sharing | **objectstack-data** |
| Flow conditions, schedules | **objectstack-automation** |
| View and action predicates; a form-view `visibleWhen` is client-side and faults OPEN (it renders for everyone), never access control | **objectstack-ui** |
