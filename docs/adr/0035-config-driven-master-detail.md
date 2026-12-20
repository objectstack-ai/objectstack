# ADR-0035: Config-driven master-detail (declare on the relationship, forms derive)

**Status**: Accepted · **Amended** (2026-10-28, [#27069](https://github.com/objectstack-ai/objectstack/issues/27069), maintainer rulings on that card: 「A」, an ordered list on the parent, and 「明细行的子表放在右侧合适嘛？」 / 「他如果做到放在基本信息下面，而条款和备注在后面」, line items in the record body) — `relatedList: 'primary'` is a **placement** (the record body, as a full-width table), no longer a prominence hint that orders lists; the order is the parent object's `relatedLists`; and an omitted `relatedList` on a `master_detail` FK that sets `inlineEdit` is now `'primary'` by default. See the note under the read-side table. · **Amended** (2026-11-19, [#35597](https://github.com/objectstack-ai/objectstack/issues/35597), under the record-page epic [#35590](https://github.com/objectstack-ai/objectstack/issues/35590), maintainer's words on that card: 「就是master-detail表类型的子表」 / 「主从的子表是否应该默认出现在概览的左侧区域？关键字段下面。」) — an omitted `relatedList` on ANY `master_detail` FK is `'primary'` (a body table) by default, `inlineEdit` or not; its totals are server-owned. See the second note under the read-side table. · **Amended** (2026-11-20, [#35889](https://github.com/objectstack-ai/objectstack/issues/35889), same epic, maintainer's words on that card: 「主从子表我认为不应该自动申明放在概览中，除非我通过 fieldGroup 强制指定」) — that default is withdrawn: an omitted `relatedList` on a `master_detail` FK is a tab, and the list is a body table (in the record page, the parent's forms and its edit state) only where a parent field group names it, and `inlineEdit` no longer inlines a child in the form by itself. See the third note under the read-side table. · **Amended** (2026-11-20, [#35897](https://github.com/objectstack-ai/objectstack/issues/35897) and [#35899](https://github.com/objectstack-ai/objectstack/issues/35899), epic [#35896](https://github.com/objectstack-ai/objectstack/issues/35896), maintainer's words: 「其实除了 overview，我们直接用 relatedLists 是不是就可以。」 / 「三个内置项，是不是可以直接用对应的对象名」) — a declared `relatedLists` is the record page's tab list (unlisted side lists show no tab), with the attachments, approvals and activity-stream tabs placed by object name and an entry's own title and columns. See the fourth note under the read-side table. · **Amended** (2026-12-02, [#38140](https://github.com/objectstack-ai/objectstack/issues/38140), ruling record [`7303122859`](https://github.com/objectstack-ai/objectstack/issues/38140#issuecomment-7303122859) of 2026-12-01, the option the maintainer chose: 「退役这个配置」) — the layered surface loses its middle layer: a form view's `subforms` is retired at protocol 19, and authoring it is refused. A child table entered with its parent is declared on the parent object, by the field group of the third note under the read-side table. See the note under the layered-surface table and the note under "Where derivation is wired". · **Amended** (2026-12-15, [#41386](https://github.com/objectstack-ai/objectstack/issues/41386), ruling record [`7720512413`](https://github.com/objectstack-ai/objectstack/issues/41075#issuecomment-7720512413), ask 3 of #41075, the maintainer's words: 「元数据明确写了合计的才合计」) — the editable grid's running total is drawn only where declared; the derived first-numeric/currency column is withdrawn (in code by PR #41423). See the note under Derivation rules. · **Amended** (2026-12-15, [#41075](https://github.com/objectstack-ai/objectstack/issues/41075), ruling record [`7725445217`](https://github.com/objectstack-ai/objectstack/issues/41075#issuecomment-7725445217), option A, the maintainer's words: 「关于子表放在哪里，属于布局，不应该定义在字段上。」) — a field group's body table may be drawn in a record-page field tab named by `fieldTabs`, and the child's own tab is then not drawn. See the #41075 note of 2026-12-15 under the read-side table. · **Amended** (2026-12-15, [#41409](https://github.com/objectstack-ai/objectstack/issues/41409), under the layout topic [#41407](https://github.com/objectstack-ai/objectstack/issues/41407), the maintainer's principle as that card records it: 「这种还是应该以主动声明为准」) — the derived order of related lists is no longer owned (`master_detail`) children first: with no `relatedLists` on the parent they come in discovery order (the child objects in the order the stack serves them, each child's FK fields in field order), and the relationship's type orders nothing. The maintainer ruled that order on the same date (ruling record [`7732150933`](https://github.com/objectstack-ai/objectstack/issues/41407#issuecomment-7732150933) on the topic card, the maintainer's words as it records them: 「布局专题的四个问题加一个新发现 同意」): it is registration order (stack package order, then each package's `objects` order), the same order as the discovery order named here, and the ruling confirms the order of the lists a declared `relatedLists` keeps without naming them (reading A, [`7729455596`](https://github.com/objectstack-ai/objectstack/pull/41430#issuecomment-7729455596)). See the seventh note under the read-side table. · **Amended** (2026-12-16, [#41410](https://github.com/objectstack-ai/objectstack/issues/41410), under the layout topic [#41407](https://github.com/objectstack-ai/objectstack/issues/41407), ruling record [`7732150933`](https://github.com/objectstack-ai/objectstack/issues/41407#issuecomment-7732150933) of 2026-12-15, question 2, the maintainer's words as it records them: 「布局专题的四个问题加一个新发现 同意」) — the form factor of a placed child is no longer picked from the child's shape: with no `inlineEdit` on its relationship field the child is edited in the grid, and the per-row form is drawn only where `inlineEdit: 'form'` is written. See the eighth note under the read-side table. · **Amended** (2026-12-16, [#41561](https://github.com/objectstack-ai/objectstack/issues/41561) and [#41570](https://github.com/objectstack-ai/objectstack/issues/41570), under the layout topic [#41407](https://github.com/objectstack-ai/objectstack/issues/41407), two findings on the eighth note's case of declared `inlineColumns`; ruling record [`7732150933`](https://github.com/objectstack-ai/objectstack/issues/41407#issuecomment-7732150933), question 2, stands) — a placed child whose relationship field declares `inlineColumns` is offered a row form in its grid: its entry carries the child's row-form fields, and the grid offers the row form wherever one of them is missing from the declared columns, compared by field name and no longer by count (in code by PRs #41566 and #41575). See the ninth note under the read-side table. · **Amended** (2026-12-18, [#41374](https://github.com/objectstack-ai/objectstack/issues/41374), the seat's naming record [`7723829771`](https://github.com/objectstack-ai/objectstack/issues/41374#issuecomment-7723829771) of 2026-12-15 on that card, the maintainer's words of that date on #41075's decision as it cites them: 「子表放在哪里属于布局，不应该定义在字段上」) — a field group that places a child (the third note under the read-side table) takes `initialRows`: the parent's create form (New), and only that form, opens the child's table with that many blank rows on the child's defaults, and a row left untouched is not saved (in code by PR #41402). See the tenth note under the read-side table. · **Amended** (2026-12-20, [#41466](https://github.com/objectstack-ai/objectstack/issues/41466), the maintainer's choice B of 2026-12-15 on that card, 「B 必须写明合计哪一列(推荐)」, under ruling record [`7720512413`](https://github.com/objectstack-ai/objectstack/issues/41075#issuecomment-7720512413) and recorded with ruling record [`7732150933`](https://github.com/objectstack-ai/objectstack/issues/41407#issuecomment-7732150933)) — a master-detail entry that declares `totalField` must declare `amountField`; the default sum of the child column `amount` is withdrawn (in code by PR #41869). See the status line under Derivation rules. · **Amended** (2026-12-20, [#41414](https://github.com/objectstack-ai/objectstack/issues/41414), under the layout topic [#41407](https://github.com/objectstack-ai/objectstack/issues/41407), ruling record [`7732150933`](https://github.com/objectstack-ai/objectstack/issues/41407#issuecomment-7732150933) of 2026-12-15, questions 4 and 5, under the maintainer's principle 「子表放在哪里属于布局，不应该定义在字段上」) — the child relationship field's layout keys `inlineEdit`, `inlineColumns`, `inlineAmountField`, `inlineTitle` and `relatedListTitle` are retired at protocol 19.1, and their values live on the parent: the placing field group's `inlineEdit`, `formColumns`, `amountField` and `label`, and the label of the parent's `relatedLists` entry (in code by PRs #41979, #42201 and #42340). See the eleventh note under the read-side table.
**Author**: surfaced while making master-detail (parent + child line-item) entry a first-class, low-config capability
**Affects**: `@objectstack/spec` (field schema), `@object-ui/plugin-form`, `@object-ui/plugin-view`, `@object-ui/app-shell`; builds on ADR-0034 (atomic multi-write) and the cross-object batch endpoint (#1604)

---

## TL;DR

Entering a record together with its child line items (invoice + lines, project +
tasks) must **not** require a hand-authored page or a per-form columns block. The
structure is already declared in the data model — a child's `master_detail`
relationship to its parent. So the **inline-editing intent belongs on the
relationship too**: set `inlineEdit: true` on the child's FK field, and every
standard create/edit form for the parent auto-renders an atomic master-detail
form. Forms **derive** the UI from metadata; they don't re-declare it.
*(`inlineEdit: true` is retired: the parse refuses a boolean since protocol
19, and the key left the relationship field at protocol 19.1. What inlines a
child is a field group of the parent that names it, the 2026-12-20 note
under the read-side table.)*

---

## Context

Master-detail is one of the most common enterprise entry patterns. The naive
implementations force authors to either (a) build a custom page that composes a
form + an editable grid, or (b) hand-write the child columns in every form. Both
duplicate information that already lives in the metadata (the relationship, the
child's fields) and don't scale to an AI-authored platform, where the generator
should target a small, semantic vocabulary — not bespoke UI.

Two facts make derivation possible:

- The child→parent link is a `master_detail` field whose `reference` is the
  parent (ownership + cascade already implied).
- The child object's fields fully describe the editable grid columns.

What was missing was (1) a place to declare *intent* ("edit these inline"),
(2) runtime plumbing to persist parent + children atomically, and (3) the
derivation that turns the relationship into a rendered, editable grid.

## Decision

**Intent lives in the data model; the UI is derived; forms just follow.**

```
relationship inlineEdit (data model)  ──derive──▶  every standard form renders
                                                    an atomic master-detail form
```

### The layered surface (most → least automatic)

| Layer | Where | When |
|---|---|---|
| ~~**Relationship `inlineEdit`**~~ **Parent field group** (`fieldGroups[].relatedList`, with its `inlineEdit` / `formColumns` / `amountField`) | ~~child `master_detail` field~~ parent object | default; zero view/page config |
| ~~**Form view `subforms`**~~ | ~~object form view~~ | ~~override derived columns/order, or expose a non-`inlineEdit` child~~ |
| **`object-master-detail-form`** | page block | bespoke/free-form layouts |

All three converge on the same runtime: `MasterDetailForm`, which renders the
parent's fields + an editable child grid per collection and persists everything
through the transactional batch.

> **Amended (2026-12-02, #38140; built by #39061).** The table's middle row no
> longer holds and is struck through in place: a form view's `subforms` is
> retired at protocol 19 under
> ADR-0049's enforce-or-remove (ruling record 7303122859 on the card: the
> maintainer chose 「退役这个配置」, the option whose consequence line reads
> 「写了直接报错并提示改用对象字段分组里的子表」). The key had no reader left.
> The console's record create and edit forms stopped loading a form view
> (#36425; ADR-0050's note of 2026-11-24 on that card) and take a record's
> child tables from the object alone
> (`ui/packages/app-shell/src/utils/recordFormNavigation.ts#recordFormSubforms`),
> and the page a named or public form opens on
> (`ui/apps/console/src/components/FormPage.tsx`) does not read the key. So
> the key is a tombstone on `packages/spec/src/ui/view.zod.ts#FormViewSchema`,
> and on the `form` item that takes that shape by reference (ADR-0159 D2):
> writing it is refused at parse with a prescription that names the
> replacement, and the protocol-19 conversion `form-view-subforms-removed`
> deletes it from stored rows and existing sources. The replacement is the
> 2026-11-20 note under the read-side table (#35889): a field group of the
> PARENT object whose `relatedList` names the child
> (`fieldGroups[].relatedList`), which every create and edit form of the
> object draws (the 2026-11-21 note says where). The conversion does not write
> that group, because placing a child on the object changes every form of the
> object; the semantic entry `ui-form-view-subforms-retired` leaves that
> choice to the author. What the row offered is written in the data model
> too: a child needs no `inlineEdit` for a group to place it (the 2026-11-20
> note says which lists a group may place), and the derived columns are
> overridden on the child's relationship field (`inlineColumns`, beside
> `inlineTitle` and `inlineAmountField`). *(Retired at protocol 19.1: they are
> the placing group's `formColumns`, `label` and `amountField`, the 2026-12-20
> note under the read-side table.)* Two layers are left in metadata: the
> parent's field group (the first row, read with the 2026-11-20 note) and the
> `object-master-detail-form` page block. "All three converge" now counts
> those two and the React `ObjectForm` block's own `subforms` prop, which the
> retirement keeps: the prop's declaration moved off the form view's schema
> into the block's own overlay in `packages/spec/src/ui/react-blocks.ts`.
> The entry keys Derivation rules names as overrides
> (`relationshipField`, `columns`, `amountField`) are still written on that
> prop and on a page block's `details` entry. Four more sentences of this
> record name the retired layer and are read with this note. "(a form view
> that declares its own subforms still inlines what it declares)" in the
> 2026-11-20 note no longer holds. "(a form view's own subforms)" in the
> 2026-11-21 note names a case that is gone; its rule stands for a child no
> group places that a page block's `details` or the React block's `subforms`
> hands in. "`subforms` (view) overrides" under Consequences is no longer an
> escape hatch. "`subforms` on `ObjectFormSchema`/`FormViewSchema`" under
> Status of implementation records what shipped: objectui's
> `ObjectFormSchema` keeps the prop, and `FormViewSchema` now refuses the key.
> `form-view-subforms.spec.ts`, listed there, keeps its name and drives the
> table the object derives. The wiring has its own note, under "Where
> derivation is wired".

### Derivation rules

- **Relationship FK**: the child field of type `master_detail`/`lookup` whose
  `reference` is the parent (master_detail preferred). Auto-detected; override
  with `relationshipField`.
- **Grid columns**: the child object's fields, skipping system/audit fields, the
  back-reference FK, and non-editable types (formula/summary/autonumber/file/
  json/…); select options and lookup references carry through. Override with
  `columns` / `inlineColumns`, now the placing field group's `formColumns`
  (the child FK's `inlineColumns` retired at protocol 19.1, the 2026-12-20
  note under the read-side table).
- **Running total**: in the editable grid (the entry form and the record
  page's edit-state table), drawn only where declared: `inlineAmountField` on
  the child's relationship field, now `amountField` on the placing field
  group (the FK key retired with `inlineColumns`), or `amountField` on a master-detail entry (a
  page block's `details` entry or the React `ObjectForm` block's `subforms`
  prop). With neither, the grid draws no totals line and no tax stack. Nothing
  is derived from the grid's columns: not by field name, not by a computed
  column, not by the last currency or numeric column. One documented default
  remains: an entry that declares `totalField` and no `amountField` sums the
  child column `amount` (the entry's `amountField` default); whether it
  survives the ruling is open with the maintainer. The read-state body table's
  totals row is a different line, drawn from the parent's `summary` roll-ups
  (the 2026-11-19 note). This rule takes effect with PR #41423; until that
  merges, the grid still derives a column as the former rule did.

  *Status (2026-12-20):* PR #41423 merged on 2026-12-15 (merge `ea8651b4`),
  so the rule holds. The `amount` default no longer remains, and it is no
  longer open: the maintainer settled it on #41466 on 2026-12-15, choice B,
  「B 必须写明合计哪一列(推荐)」 (recorded with ruling record
  [`7732150933`](https://github.com/objectstack-ai/objectstack/issues/41407#issuecomment-7732150933)),
  and PR #41869 (merge `4d00ac55`, 2026-12-18) built it. A page block's
  `details[]` entry and the `record:line_items` block that declare
  `totalField` without `amountField` are refused at parse, with a
  prescription naming `amountField`
  (`packages/spec/src/ui/component.zod.ts#totalFieldWithoutAmountFieldRefusal`);
  the forms sum `amountField` alone; and the ADR-0087 conversion
  `master-detail-amount-field-defaulted` writes into existing entries the
  column the form summed (`amount`, or the relationship's
  `inlineAmountField` where the entry derived it), leaving an entry whose
  column it cannot prove (a stored page row read without its child object)
  as stored with a TODO. The React `ObjectForm` block's `subforms` prop is
  not parsed: an entry there with `totalField` alone writes no parent total
  and the form logs a warning. At this date card #41948 is open on those
  stored rows and on that prop.
- **Only `inlineEdit` children are inlined.** `master_detail` ≠ "show in the
  entry form": comments, attachments, audit, activity are commonly
  `master_detail` (cascade delete) but are associations, not line items, and
  must stay out of the parent's create form (surface as related lists).

> **Amended (2026-12-15, #41386).** Ruling record
> [`7720512413`](https://github.com/objectstack-ai/objectstack/issues/41075#issuecomment-7720512413)
> (ask 3 of #41075): 「那就这样吧，元数据明确写了合计的才合计」. The running
> total is drawn only where the metadata declares one; the former
> first-numeric/currency-column rule is withdrawn, in code by PR #41423 (open
> when this note was written; the rule holds once it merges). Still open with
> the maintainer: an entry's `amount` default when only `totalField` is
> declared.
>
> *Status (2026-12-20):* neither point is open. PR #41423 merged on
> 2026-12-15, and the `amount` default was settled on #41466 (the
> maintainer's choice B of 2026-12-15: an entry that declares `totalField`
> must declare `amountField`) and withdrawn by PR #41869; see the status
> line under Derivation rules.

### Read-side mirror: detail-page related lists

Inline editing is the **write** side — the child pulled *into* the parent's
entry form. Its read-side counterpart is the **related list** on the parent's
record detail page. Both intents live on the same relationship:

| Side | Flag (on the child's FK field) | Effect |
|---|---|---|
| Write | ~~`inlineEdit: true`~~ — now on the parent: a field group naming the child (`fieldGroups[].relatedList`, with its `inlineEdit` / `formColumns` / `amountField` / `label`) | child rendered as an editable grid inside the parent's create/edit form (atomic save) |
| Read | `relatedList: boolean \| 'primary'` (+ ~~`relatedListTitle`~~ / `relatedListColumns`; the title is now the `label` of the parent's `relatedLists` entry) | child rendered as a related list on the parent's detail page; `'primary'` promotes it to its own tab |

Related lists are **shown by default** for every child relationship
(`master_detail` and `lookup`) — owned (`master_detail`) children are ordered
first. `relatedList` is tri-state (a *prominence* hint, not a layout switch —
see ADR-0085): `false` suppresses a noisy association/audit link; `true` /
omitted shows the child under a single shared **Related** tab; `'primary'`
promotes the relationship to its **own tab** on the detail page. `relatedListTitle` /
`relatedListColumns` override the derived title / columns — both optional, with
columns auto-deriving from the child object's `highlightFields` when omitted.
*(`relatedListTitle` retired at protocol 19.1: the title is the `label` of the
parent's `relatedLists` entry, the 2026-12-20 note.)*
Audit FKs (`created_by` / `updated_by` / `owner_id`) are skipped; a child that
references the parent through several FKs yields **one related list per FK**, and
a self-referential FK surfaces a "children" list.

> **Amended (2026-10-28, #27069).** Two sentences of the paragraph above no
> longer hold. (1) "`true` / omitted shows the child under a single shared
> **Related** tab": an omitted `relatedList` on a `master_detail` FK that sets
> `inlineEdit` (any arm, `true` / `'grid'` / `'form'`) is `'primary'` by
> default, because line items the parent's form edits inline belong in the
> record body (the maintainer's ruling on the card); `relatedList: true` on
> that FK keeps the shared Related tab. On every other FK, omitted still means
> the shared Related tab. (2) "a *prominence* hint, not a layout switch":
> `'primary'` now says WHERE a list is drawn, in the record's body as a
> full-width table rather than as a side card, which on today's tabbed record
> page is still its own tab. It no longer orders lists. The order of a record
> page's related lists is the parent object's `relatedLists` (an ordered list
> of child object names, or `object.field` for one FK); unlisted lists follow
> in the derived order described above (owned first). `false` still
> suppresses a list whatever `relatedLists` says. The read-side table's
> "`'primary'` promotes it to its own tab" stays true on the tabbed page.

> **Amended (2026-11-19, #35597; epic #35590).** Clause (1) of the note above,
> and ruling B on #27055 as #27478 implemented it (the one body-table predicate,
> `isBodyTableRelationship` in `@objectstack/spec/data`), required `inlineEdit`
> on the `master_detail` FK. They no longer do: an omitted `relatedList` on a
> `master_detail` FK is `'primary'` by default whether or not the FK sets
> `inlineEdit`, because a master-detail child is the parent's own rows (the
> maintainer on #35597: 「就是master-detail表类型的子表」). `relatedList: true`
> keeps it a side list (the related column and the related tab), `false` hides
> it, `'primary'` is unchanged, and an omitted `relatedList` on a `lookup` FK
> is still a side list. The predicate stays the one judgement every reader
> follows (the record page, Studio, and the field-group refusal at
> `defineStack` and the publish door). On the record page such a table sits in
> the overview's details column under the header strip and above the field
> sections, in the parent's `relatedLists` order (a field group whose
> `relatedList` names it still places it among the field sections instead,
> and with no field section at all the details node leads and the tables
> follow it), is drawn even when empty, and its totals line is the server's
> (a parent `summary` roll-up when one sums that column over the same rows,
> otherwise an aggregate over all the child rows by the list's own
> condition), never a sum of the rows on show. "Only `inlineEdit` children
> are inlined" (Decision → Derivation rules) is the WRITE side (the parent's
> create/edit form) and is unchanged: a master-detail child that does not set
> `inlineEdit` is a body table on the record page and stays out of the
> parent's form.

> **Amended (2026-11-20, #35889; epic #35590).** The default of the note above
> is withdrawn; the rest of it stands. An omitted `relatedList` on a
> `master_detail` FK is a TAB of the parent's record page (with its count), as
> on a `lookup` FK, `inlineEdit` or not (the maintainer on #35889:
> 「主从子表我认为不应该自动申明放在概览中，除非我通过 fieldGroup 强制指定」,
> 「我们已经开发好的功能也没必要作废」). Such a list becomes a body table only
> where a field group of the PARENT names it (`fieldGroups[].relatedList`, a
> child object name or `object.field`): the record page draws it at that
> group's position, the parent's create and edit forms inline it, and the
> record page's Edit saves the record fields and its rows in one batch
> (#35599); its tab stays on the tab row (on a record page whose object
> declares no `relatedLists`: a declared one decides the tabs, see the next
> note). `relatedList: 'primary'` on the FK
> still makes a body table with no group (and no tab, positioned by a group or not), `true` keeps a tab that no group can
> place, and `false` hides it. The set a field group may name is unchanged
> (`isGroupPlaceableRelationship`, read by the refusal at `defineStack` and at
> the publish door); `isBodyTableRelationship` is still the one body-table
> judgement, now told whether a parent group places the list. The WRITE side
> follows the same group (maintainer ruling B on #35889,
> 「明细表应该改成指看分组的定义了」): "Only `inlineEdit` children are inlined"
> (Decision → Derivation rules) no longer holds. The parent's form, as derived
> from its relationships, inlines a child exactly where a parent field group
> names it (a form view that declares its own subforms still inlines what it
> declares); `inlineEdit` on the FK no longer inlines a child by itself and
> only picks the form factor of a placed one (`'grid'`, `'form'`, or the
> shape-picked default), placed in the form below the record's fields until
> the form places it at the group. A group may name only a list it can place,
> so an `inlineEdit` child on a `lookup` FK, or on a FK declaring
> `relatedList: true`, needs `relatedList: 'primary'` on its FK as well as the
> group (a `master_detail` FK may instead drop `relatedList: true`); a group
> naming a list its FK hides (`false`) is refused.

> **Amended (2026-11-20, #35897 and #35899; epic #35896).** The sentence
> "unlisted lists follow in the derived order described above (owned first)"
> of the 2026-10-28 note no longer holds for a DECLARED `relatedLists`: that
> list is now the record page's tab list (the maintainer on the epic:
> 「删除tab就是不现实」, meaning removing a tab is not showing it; 「其实除了
> overview，我们直接用 relatedLists 是不是就可以」). A side list no entry names
> shows no tab; the listed ones show in the listed order. That includes a child
> list another package adds: it is hidden until the parent names it, and a build
> accepts that name only when the package is in the parent's stack (an extension
> package placing its own list is the epic's child card #35901). The record page's
> three built-in tabs are entries too, by the platform object each draws
> (「三个内置项，是不是可以直接用对应的对象名」): `sys_attachment` (shown only
> when listed, and still only with `enable.files`), `sys_approval_request`
> (when unlisted it follows the listed tabs, and still only on a record with
> requests) and `sys_activity` (the one stream; when unlisted it closes the
> strip). An entry may be `{ list, label, columns }`, giving that list its
> title and columns on the parent; they win over the FK's `relatedListTitle` /
> `relatedListColumns` wherever the list is drawn. *(The FK's
> `relatedListTitle` retired at protocol 19.1 and converts to that `label`:
> the 2026-12-20 note.)* Unchanged: an undeclared or
> empty `relatedLists` shows every list in the derived order; `false` still
> suppresses a list whatever `relatedLists` says; body tables are placed by
> the field groups, not hidden by this list. A `master_detail` list that a
> field group places keeps its tab (the note above) only while `relatedLists`
> is undeclared: once it is declared, that list shows a tab only if an entry
> names it, and its body table stays at its group. See
> [ADR-0085](./0085-object-semantic-roles-over-surface-hint-blocks.md)'s note
> of the same date.

> **Note (2026-11-21, #35889, second slice).** The entry form now draws a
> placed child where the record page does, so "placed in the form below the
> record's fields until the form places it at the group" above is superseded.
> A form laid out from the parent's field groups draws the child's table
> after the sections of the groups declared before the placing group and
> before those declared after it; a tabbed form gives it a tab of its own at
> that position, labelled with the group's label (a wizard master-detail form
> is drawn as the simple form, as before). A form whose sections name no
> declared field group, and a child no group places (a form view's own
> subforms), keep the table below the record's fields. The table is the same
> one: it still saves with the record in one batch, and the document totals
> stay at the foot of the form.

> **Amended (2026-12-15, #41075, ruling record [`7725445217`](https://github.com/objectstack-ai/objectstack/issues/41075#issuecomment-7725445217), option A).** A
> body table that a field group places (the 2026-11-20 note) may now sit in a
> record-page field tab instead of the overview: when the parent's
> `fieldTabs` names the placing group, the record page draws the child's
> table in that tab, at the group's position, and the child's own tab is not
> drawn, so the child shows once. The maintainer's principle, verbatim:
> 「问题一，关于子表放在哪里，属于布局，不应该定义在字段上。」 The parent's forms
> are unchanged: they still draw the table at the group (the 2026-11-21
> note). Nothing is added to the child's FK, and `relatedList: true` on it is
> not what moves the table. The table is still one of the record's body
> tables, read from the field tab as from the overview
> (`ui/packages/plugin-detail/src/synth/recordPageColumns.ts#bodyTableIdsOf`),
> so its totals line, where one is declared, is drawn in the tab. In the
> record's Edit state the table is edited in that tab, and the page keeps the
> tab mounted while another tab is open, so edited lines are not dropped by a
> tab change before Save. See
> [ADR-0085](./0085-object-semantic-roles-over-surface-hint-blocks.md)'s note
> of the same date. Built by #41418. This supersedes two sentences of the
> 2026-11-20 notes where `fieldTabs` names the group: the third note's "its
> tab stays on the tab row" (the child's own tab is not drawn), and the
> fourth note's "its body table stays at its group" in the overview (it is
> drawn in the field tab, even when a `relatedLists` entry names the child).

> **Amended (2026-12-15, #41409; layout topic #41407).** "owned
> (`master_detail`) children are ordered first" in the read-side paragraph no
> longer holds, and neither does the "(owned first)" beside "the derived
> order" in the 2026-10-28 note and in the sentence of it that the fourth
> note quotes. The derived order is now DISCOVERY order: the child objects in
> the order the stack serves them, and each child's FK fields in that child's
> field order, `master_detail` and `lookup` children interleaved as they are
> declared. The relationship's type orders nothing, so a `lookup` child
> served before a `master_detail` child has its list first. The maintainer's
> principle of that date, as the card records it: 「这种还是应该以主动声明为准」.
> Layout derived from a field's type gives way to an explicit declaration,
> so a parent that wants a particular order declares `relatedLists`. The
> order itself is a maintainer ruling of the same date: ruling record
> [`7732150933`](https://github.com/objectstack-ai/objectstack/issues/41407#issuecomment-7732150933)
> on topic #41407, the maintainer's words as it records them: 「布局专题的四个问题加一个新发现 同意」,
> approving the answers to the topic's questions. Its answer to question 3
> ("With no `relatedLists`, is the default related-list order the declaration
> order rather than 'master-detail first'?"): the tabs follow REGISTRATION
> order, which is stack package order, then each package's `objects` order.
> That is the same order as the discovery order of this note, under the
> ruling's name for it: the derivation takes the child objects as the stack
> serves them, and the ruling asks for a pin so that the server keeps them in
> registration order. The same ruling confirms the order of the lists a
> declared `relatedLists` keeps without naming them (below), reading A of
> [`7729455596`](https://github.com/objectstack-ai/objectstack/pull/41430#issuecomment-7729455596)
> on PR #41430. Read "in
> the derived order" wherever these notes say it as this order, the fourth
> note's "an undeclared or empty `relatedLists` shows every list in the
> derived order" included. The lists a declared `relatedLists` names keep the
> declared order and still come first. One thing changes inside a single
> entry: a bare child name names every `lookup` / `master_detail` list of
> that child
> (`ui/packages/plugin-detail/src/synth/relatedListEntry.ts#relatedListEntryNames`),
> and those several lists now follow that child's field order, where they
> used to come `master_detail` first
> (`ui/packages/app-shell/src/utils/deriveRelatedLists.ts#relatedListNamingEntries`
> takes them in the derived order). `child.field` entries, one for each
> list, fix the order. The lists it does not name but
> still keeps follow them in the same discovery order, where they used to
> follow owned first: a body table no entry names (the fourth note), a list
> another package brings (kept since
> [ADR-0085](./0085-object-semantic-roles-over-surface-hint-blocks.md)'s note
> of 2026-11-22; read the fourth note's "it is hidden until the parent names
> it" with that note) and the lists the environment's tab list keeps shown
> ([ADR-0146](./0146-studio-designs-setup-administers-one-editor-per-item-paired-customize-package.md#d10)
> D10's note of 2026-11-24). Unchanged: which lists show, `false` suppressing
> a list, where a body table is drawn, and a list's title and columns.
> `isOwned` stays on each derived list as a fact about the relationship and
> orders nothing; the approval page's child tables still select by it
> (`ui/packages/app-shell/src/views/approval-decision/SubmittedRecord.tsx#SubmittedChildTables`).
> Built by PR #41430 (merge `71acf59b`):
> `ui/packages/app-shell/src/utils/deriveRelatedLists.ts#deriveRelatedLists`,
> pinned in
> `ui/packages/app-shell/src/utils/__tests__/deriveRelatedLists.declarationOrder-41409.test.ts`.
> At this date the `relatedLists` description in `@objectstack/spec` and
> Studio's hint for an undeclared `relatedLists` still state the old order;
> card #41411 carries both.

> **Amended (2026-12-16, #41410; layout topic #41407).** "the shape-picked
> default" in the third note (2026-11-20, #35889) no longer holds: there is
> none. That note says `inlineEdit` on the FK "only picks the form factor of
> a placed one (`'grid'`, `'form'`, or the shape-picked default)". With
> `inlineEdit` left out, the form factor was picked from the child's fields:
> one long-text, JSON, location or address field, two file, image or avatar
> fields, or more than eight row-form fields turned the parent's entry grid
> into the per-row form, and nothing in the metadata said so. Now a placed
> child whose relationship field writes no `inlineEdit` is edited in the
> grid, whatever its fields, and the per-row form is drawn only where
> `inlineEdit: 'form'` is written. This is the maintainer's ruling of
> 2026-12-15 on the layout topic: ruling record
> [`7732150933`](https://github.com/objectstack-ai/objectstack/issues/41407#issuecomment-7732150933)
> on #41407, the maintainer's words as it records them:
> 「布局专题的四个问题加一个新发现 同意」, approving the answers to the
> topic's questions. Its answer to question 2: a placed child with no
> `inlineEdit` gets the grid, and `'form'` only where it is written, with a
> lint hint that is advice only. The resolver is
> `ui/packages/plugin-form/src/deriveMasterDetail.ts#resolveInlineMode`: the
> declared `'grid'` or `'form'`, else `'grid'`. It no longer reads the
> child's fields, and the key's description states the same default
> (`packages/spec/src/data/field.zod.ts#inlineEdit`). The same resolver
> serves an `object-master-detail-form` page block: a `details[]` entry with
> no `inlineMode` takes the child relationship's `inlineEdit`, and with none
> it is the grid (an entry that names both `relationshipField` and its
> columns is kept as authored, a grid, as before). Where the grid's
> columns are derived from the child's fields, no field becomes
> uneditable under the default: a `textarea` is a grid cell, and a
> grid row still opens the child's full form when that form draws
> fields the cells leave out. That does not hold where the
> relationship field declares `inlineColumns` (at least one column).
> For that placed child the parent's form draws exactly those columns,
> derives no row-form fields, and offers no row form in the grid:
> `ui/packages/plugin-form/src/MasterDetailForm.tsx` keeps the entry
> as authored, and a grid offers the row form only where the form has
> more fields than the grid has columns
> (`packages/spec/src/data/inline-grid-columns.ts#isInlineRowFormOffered`).
> While those columns stay declared, a child field outside them is
> entered from the parent's form only where `inlineEdit: 'form'` is
> written (its per-row form is the child's full form) or once the
> field is added to the columns, where a grid cell can edit its type.
> The shape-picked default drew the per-row form for such a child
> whenever the child's fields picked it, and the grid default never
> does: at this date card #41561 is open on that case.
> `os lint` suggests a declaration, and the suggestion never
> fails a run: a placed child with long-text or JSON fields and no
> `inlineEdit` is asked to write `'grid'` or `'form'`
> (`relationship/placed-child-form-factor`,
> `packages/lint/src/data-model-rules.ts#RELATIONSHIP_PLACED_CHILD_FORM_FACTOR`).
> A child that was drawn as the per-row form with no declaration keeps it by
> writing `inlineEdit: 'form'` on its relationship field. Unchanged: which
> children a parent's form inlines (those a field group places, the third
> note), the grid's derived columns, and what `'grid'` and `'form'` each
> draw. Built by PR #41527 (merge `5cebb414`), pinned in
> `ui/packages/plugin-form/src/deriveMasterDetail.test.ts` and
> `packages/lint/src/data-model-rules.inline-edit-advisories.test.ts`. The
> third note is left as written; read its "(`'grid'`, `'form'`, or the
> shape-picked default)" with this note.

> **Amended (2026-12-16, #41561 and #41570; layout topic #41407).** Two
> statements of the note above (2026-12-16, #41410) no longer hold. Both
> are about a placed child whose relationship field declares
> `inlineColumns` (at least one column). That note is left as written;
> read them with this note. Neither change moves the ruling it records
> (ruling record
> [`7732150933`](https://github.com/objectstack-ai/objectstack/issues/41407#issuecomment-7732150933)
> on #41407, question 2): with no `inlineEdit` the child is still edited
> in the grid, and the `'form'` factor (a list with a per-row form) is
> still drawn only where `inlineEdit: 'form'` is written. (1) "derives no
> row-form fields, and offers no row form in the grid" no longer holds
> where the child is edited in the grid. The row-form fields are now
> derived for that child before its entry reaches the form:
> `ui/packages/app-shell/src/providers/MetadataProvider.tsx#attachInlineSubforms`
> hands the entry the child's row-form fields
> (`packages/spec/src/data/inline-grid-columns.ts#deriveInlineRowFormFields`)
> beside the declared columns, which stay exactly as declared, wherever
> the entry's resolved form factor is `'grid'` (`inlineEdit` left out, or
> `'grid'`). `ui/packages/plugin-form/src/MasterDetailForm.tsx` still keeps
> the entry as authored and derives no row-form fields of its own, so the
> fields the entry carries are the ones a grid row's form draws, and the
> grid offers that form by the rule of (2). A declared `inlineEdit: 'form'`
> gets no such list, and its per-row form is still the child's full form.
> Built by PR #41566 (merge `8b8621fa`) for card #41561, which that note
> names as open. (2) "a grid offers the row form only where the form has
> more fields than the grid has columns" no longer holds.
> `packages/spec/src/data/inline-grid-columns.ts#isInlineRowFormOffered`
> now compares field names, not counts: the row form is offered where the
> form factor is `'form'`, and otherwise where the name of any row-form
> field is missing from the names of the columns. Equal counts could hide
> a missing field: with columns `qty`, `price` and `total`, a formula
> field the row form leaves out, and row-form fields `qty`, `price` and
> `notes`, the count rule offered no row form and `notes` could not be
> entered from the parent's form; the name rule offers it. Built by PR
> #41575 (merge `3b060dae`) for card #41570. Together: for that placed
> child, a field outside the declared columns is now entered from the
> parent's form through the grid's row form, when it is one of the child's
> row-form fields. Read that note's "only where `inlineEdit: 'form'` is
> written (its per-row form is the child's full form) or once the field is
> added to the columns", which rested on both statements, as two ways that
> still work and are no longer the only ones. Unchanged: a grid whose
> columns are derived (its columns are a subset of its row-form fields, so
> both rules give it the same answer). The same helper serves an
> `object-master-detail-form` page block, so (2) holds for a `details[]`
> entry too, and (1) does not: an entry that names both `relationshipField`
> and its columns is still kept as authored, with no row-form fields
> derived for it, and as a grid it is offered the row form only where its
> own `formFields` names a field its columns lack
> (`packages/spec/src/ui/component.zod.ts#masterDetailDetailEntry`). (3)
> At this date `os lint` has not followed (1): for a placed relationship,
> its `field-no-consumers` rule credits a row form only where the grid's
> columns are derived
> (`packages/lint/src/validate-field-consumers.ts#walkObject`), so a child
> field that only the row form of a grid with declared columns draws, and
> that nothing else reads, is still reported as having no consumer.
> Finding #41581 is open on that gap. Pinned in
> `ui/packages/app-shell/src/providers/__tests__/MetadataProvider.inlineColumnsRowForm-41561.test.tsx`
> and `packages/spec/src/data/inline-grid-columns.test.ts`.

> **Amended (2026-12-18, #41374).** The field group of the third note
> (2026-11-20, #35889) takes one more key, `initialRows`: on the parent
> `fieldGroups[]` entry whose `relatedList` places a child, it is how many
> blank rows that child's table starts with on the parent's create form
> (New), and only on that form; each row starts on the child's static
> defaults, as a row made by Add does, and a row the user leaves untouched
> is not saved and is not flagged for an empty required cell. It is a whole
> number of at least 1 with no default, so a group that does not write it
> starts no rows, as before. The edit form and the record page's Edit state
> show the stored rows and add none. A child drawn as a list with a per-row
> form (`inlineEdit: 'form'` on its relationship field, the eighth note)
> starts empty: a blank list row cannot be edited in place. A group without
> `relatedList` places no child, so `initialRows` on it is refused at parse
> (`packages/spec/src/data/object.zod.ts#ObjectFieldGroupSchema`). The name
> and the place are the seat's naming record
> [`7723829771`](https://github.com/objectstack-ai/objectstack/issues/41374#issuecomment-7723829771)
> of 2026-12-15 on #41374, which says a public name is the seat's call. The
> card asked for a key on the child's relationship field (its example:
> `inlineInitialRows`); the record puts it on the placing group instead,
> because that group is the one declaration that inlines a child in the
> parent's forms (the third note), so a starting row count means something
> only there, and because how a form opens a placed table is form layout,
> which sits with the placement. For the second reason it cites the
> maintainer's words of 2026-12-15 on #41075's decision:
> 「子表放在哪里属于布局，不应该定义在字段上」 (the #41075 note of
> 2026-12-15 above quotes the maintainer on the same decision verbatim,
> from ruling record 7725445217). The `object-master-detail-form` page
> block's `details[]` entry takes the same key with the same meaning
> (`packages/spec/src/ui/component.zod.ts#masterDetailDetailEntry`): the
> console hands a placing group's count to the form through that entry
> (`ui/packages/app-shell/src/providers/MetadataProvider.tsx#placingGroupInitialRows`),
> and a count above an entry's `maxRows` is cut to it. Built by PR #41402
> (merge `05a5cfcd`): the starting rows are made in
> `ui/packages/plugin-form/src/initialRows.ts#initialRowsFor`, which
> `ui/packages/plugin-form/src/MasterDetailForm.tsx` calls on a create form
> only. Pinned in `packages/spec/src/data/field-group-initial-rows.test.ts`,
> `ui/packages/plugin-form/src/initialRows.test.ts`,
> `ui/packages/plugin-form/src/MasterDetailForm.test.tsx` and
> `ui/packages/app-shell/src/providers/MetadataProvider.merge.test.ts`. The
> third note is left as written; read its field group with this note.
> Unchanged: which children a parent's forms inline and where (the third
> note and the 2026-11-21 note), and every group that does not write the
> key.

> **Amended (2026-12-20, #41414; layout topic #41407).** The child's
> relationship field no longer carries the parent's layout: its
> `inlineEdit`, `inlineColumns`, `inlineAmountField`, `inlineTitle` and
> `relatedListTitle` are retired at protocol 19.1 (`@objectstack/spec`
> 19.1.0, ADR-0049 enforce-or-remove), and each value now lives on the
> PARENT. This is the maintainer's ruling of 2026-12-15 on the layout topic:
> ruling record
> [`7732150933`](https://github.com/objectstack-ai/objectstack/issues/41407#issuecomment-7732150933)
> on #41407, questions 4 (two column sets, both on the parent where the
> table is placed) and 5 (the form factor and the totals column move off the
> child's field), under the principle the #41075 note quotes:
> 「子表放在哪里属于布局，不应该定义在字段上」. PR #41979 (merge `88ea89f3`)
> first gave the placing field group of the third note (the parent's
> `fieldGroups[]` entry whose `relatedList` names the child,
> `packages/spec/src/data/object.zod.ts#ObjectFieldGroupSchema`) four keys,
> each refused on a group without `relatedList`: `tableColumns` (the body
> table's columns on the record page, as child field names), `formColumns`
> (the entry grid's columns on the parent's forms), `inlineEdit` (`'grid'`
> or `'form'`; absent, the grid) and `amountField` (the column the grid
> totals; absent, no total). The FK keys then became tombstones the parse
> refuses with a prescription naming the replacement, and an ADR-0087
> conversion moves each value onto the parent. (1) PR #42201 (merge
> `0d1ff1dd`), conversion `field-inline-grid-keys-to-placing-group`:
> `inlineEdit` becomes the placing group's `inlineEdit`, `inlineColumns` its
> `formColumns` and `inlineAmountField` its `amountField`, each value
> unchanged. A group that declares the key keeps its own value; with no
> placing group the keys acted on nothing and are deleted; where the parent
> is not in the stack they stay in sources with a TODO and are deleted at
> rest. The readers read the group alone
> (`ui/packages/app-shell/src/providers/MetadataProvider.tsx#attachInlineSubforms`,
> `ui/packages/plugin-form/src/deriveMasterDetail.ts#placingGroupOverrides`).
> (2) PR [#42340](https://github.com/objectstack-ai/objectstack/pull/42340) (card #41414's second PR), with this note, conversion
> `field-title-keys-to-parent`: `relatedListTitle` becomes the `label` of
> the parent's `relatedLists` entry `{ list, label }` (`list` is the child,
> or `child.field` where the child has several relationships to the
> parent). An entry's own `label` wins. A parent with no `relatedLists` gets
> `[{ list, label }, '*']`, so its other lists still show; a declared list
> with neither an entry for the child nor `'*'` is left to the author with a
> TODO, since an entry would add a tab, and a stored row deletes the title
> with a notice. Where such a list still draws without a tab (a table a
> field group places, or a list another package brings), the title is lost:
> it is headed by the child's plural label. `inlineTitle` becomes the placing
> group's `label` where that group holds only the table, because the FK's
> title was the heading the table showed; where the group holds fields too,
> its label heads them and stands, and the title is dropped, as it is with
> no placing group. A parent outside the stack is handled as in (1). The
> translations move with the values:
> `objects.<child>.fields.<field>.relatedListTitle` to
> `objects.<parent>._relatedLists.<list>.label`, and `.inlineTitle` to
> `objects.<parent>._sections.<group>.label`. For both PRs, stored rows read
> together convert as one batch
> (`packages/spec/src/conversions/stored.ts#applyConversionsToStoredItems`),
> so a stored child's values land on the stored parent row, and
> `os migrate meta --stored --apply` writes them back. Not retired here:
> the FK's `relatedListColumns` (a `relatedLists` entry's `columns`, and a
> group's `tableColumns` for its body table, win over it; at this date card
> #41415 is open on its retirement) and `relatedList: false` (question 1 of
> the same ruling). The layered-surface table, the read-side table,
> Derivation rules and the read-side paragraph now name the current keys,
> the retired ones struck through or marked, and Consequences and Status of
> implementation carry a pointer. The earlier notes are left as
> written: where they put `inlineEdit`, `inlineColumns`, `inlineAmountField`
> or `inlineTitle` on the child's relationship field, read the placing
> group's `inlineEdit`, `formColumns`, `amountField` or `label`, and for
> `relatedListTitle` the `relatedLists` entry's `label`. In the eighth note
> (2026-12-16, #41410), `packages/spec/src/data/field.zod.ts#inlineEdit` is
> now the tombstone, the grid default is stated on the group's key, and a
> page block's `details[]` entry with no `inlineMode` takes the placing
> group's `inlineEdit`. The TL;DR, the Decision diagram and the first
> Consequences bullet still name the relationship's `inlineEdit` as the
> intent; since the third note that intent is the parent's field group. The
> read-side table's `relatedList` cell is older still: card #41413 retired
> its `'primary'` and `true` at protocol 19, which this record does not yet
> note. Unchanged: which children a parent's forms inline and where (the
> third note and the 2026-11-21 note), and what `'grid'` and `'form'` each
> draw.
>
> *Note (2026-12-20, #41560):* this record's examples still write a boolean
> `inlineEdit`, and neither the relationship field nor the placing group
> takes one. The TL;DR and the first Consequences bullet write
> `inlineEdit: true` (each now carries a pointer to this note), the
> read-side table's Write row shows it struck through, and the 2026-10-28
> note counts `true` among the key's arms ("any arm, `true` / `'grid'` /
> `'form'`"). The boolean arm left the relationship field before the key
> did, at protocol 19 (`@objectstack/spec` 19.0.0, ADR-0049
> enforce-or-remove; card #35926, PR #36802, merge `236c8044`), which this
> record did not note. Once a parent field group decided what the form
> inlines (the third note), `true` and `false` both read as an absent key, a
> declared value that did nothing, so the arm was removed: the parse refused
> a boolean, and the conversion `field-inline-edit-boolean-removed`
> (`packages/spec/src/conversions/entries/19/field-inline-edit-boolean-removed.ts`)
> deletes one from stored rows and existing sources and adds no group. So
> the move this note records finds `'grid'` or `'form'` and nothing else,
> and the placing group's `inlineEdit` takes those two alone. Read
> `inlineEdit: true` in those places as the placement, not as a value to
> carry over: a field group of the PARENT that names the child,
> `fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'invoice_line' }]`,
> puts the child's rows in the parent's create and edit forms, as an
> editable grid where the group writes no `inlineEdit` (the eighth note) and
> as a list with a per-row form where it writes `inlineEdit: 'form'`. Pinned
> in `packages/spec/src/data/field-inline-edit-boolean.pin.test.ts` and
> `packages/spec/src/data/field-group-placed-list-keys.test.ts`.

The derivation is a pure function — `deriveRelatedLists(objectDef, objects)` in
`@object-ui/app-shell` (`utils/deriveRelatedLists.ts`) — the read-side analogue
of `attachInlineSubforms`. `RecordDetailView` feeds its output into the
synthesized page's `record:related_list` renderers (and the legacy
`DetailView.related`), so both render paths surface the same relationship-derived
lists with no page config. Per-object coarse switches
(`detail.showReferenceRail` / `hideReferenceRail` / `hideRelatedTab`) still
apply on top.

### Runtime backbone (relied upon, not re-litigated here)

- **Atomic write**: parent + children in one `POST /api/v1/batch`; intra-batch
  `{ $ref: <opIndex> }` resolves a child FK to the parent created earlier in the
  same transaction. Edit mode diffs children into create/update/delete ops.
  (Depends on ADR-0034's ambient transaction.)
- **Server-side rollup**: a parent `summary` field is recomputed by the engine
  when children change, inside the same transaction — totals are server-owned,
  not summed on the client.

### Where derivation is wired (objectui)

`MetadataProvider.attachInlineSubforms` scans objects for `inlineEdit`
relationships and merges the resulting child collections into each parent's form
view as `subforms`. Because every form host — the create/edit modal
(`AppContent` → `ModalForm`), `DrawerForm`, full-page `RecordFormPage`, and
`ObjectView`'s own form — already reads `form.subforms`, they all render the
master-detail form for free. `ModalForm`/`DrawerForm` host the master-detail form
inside their envelope and suppress their own footer (the form owns its Save).

> **Amended (2026-12-02, #38140).** The paragraph above is the wiring as first
> shipped. Two later changes and the retirement replace its first two
> sentences; the third, on the envelope and the footer, is unchanged.
> `ui/packages/app-shell/src/providers/MetadataProvider.tsx#attachInlineSubforms`
> no longer scans for `inlineEdit` relationships: for each parent it collects
> the children a field group of that parent places (#35889, the 2026-11-20
> note under the read-side table). It no longer merges them into a form view
> either: it sets them on the parent object as `groupSubforms` (#36425). The
> console's record forms (the New and Edit dialog, the full-page form, and a
> create or edit an action opens) load no form view, so none reads a form
> view's `subforms`: each asks the object for that list
> (`recordFormSubforms`, cited in the note under the layered-surface table)
> and hands it to the form it opens as the `subforms` prop. `ObjectForm`,
> `ModalForm` and `DrawerForm` each still route a `subforms` they are handed
> to `MasterDetailForm`. With the form view's key retired, that derived list
> is the only one a record form carries. `ObjectView`'s own form, the fourth
> host the paragraph lists, still reads a `form.subforms`:
> `ui/packages/plugin-view/src/ObjectView.tsx` forwards the `subforms` of its
> own node's `form` slot to the `ObjectForm` it opens. That slot is the
> objectui node's own, typed from `ObjectFormSchema` (which keeps the prop, as
> the note under the layered-surface table records). It is not a form view's
> key, and none of the `object-view` nodes the console builds sets it.

## Consequences

- **For authors / AI generators**: master-detail is a one-line modeling decision
  (`inlineEdit: true`) made where the schema is defined — not a UI task. The skills
  (`objectstack-data` → Relationships → Inline Editing; `objectstack-ui` →
  Master-Detail Forms) document the convention.
  *(`inlineEdit: true` is retired: the one line is now a field group of the
  parent that names the child, the 2026-12-20 note under the read-side
  table.)*
- **Single source of truth**: relationship + child metadata drive the UI; changing
  a child field updates every parent form. Skins/form types/apps stay consistent.
- **Safe by default**: opt-in per relationship avoids inlining associations.
- **Escape hatches preserved**: `subforms` (view) overrides; a page block handles
  bespoke layouts; explicit `relationshipField`/`columns` override derivation.
- **Read/view mode mirrors the write side** — inline editing applies to
  create/edit forms; the parent's detail page auto-derives related lists from the
  same relationships (`relatedList` opt-out + `relatedListTitle`/`relatedListColumns`
  overrides). No detail-page config for the common case. *(`relatedListTitle`
  retired at protocol 19.1: a list's title is the `label` of the parent's
  `relatedLists` entry, the 2026-12-20 note under the read-side table.)*

## Status of implementation

Shipped and live-verified: spec `field.inlineEdit` (+ `inlineTitle`/
`inlineColumns`/`inlineAmountField`); column/FK derivation; `subforms` on
`ObjectFormSchema`/`FormViewSchema`; rendering in ObjectForm/ModalForm/DrawerForm/
RecordFormPage/ObjectView; `attachInlineSubforms`; server-side `summary` rollup;
atomic `/api/v1/batch` with `$ref`. Covered by unit tests and live browser e2e
(`e2e/live/master-detail.spec.ts`, `form-view-subforms.spec.ts`,
`summary-rollup.spec.ts`).

Read-side mirror shipped: spec `field.relatedList` (+ `relatedListTitle`/
`relatedListColumns`); `deriveRelatedLists` pure helper (unit-tested) wired into
`RecordDetailView` for both the synthesized and legacy detail paths; showcase
demonstrates a zero-config Projects related list on the Account detail page.

*Status (2026-12-20):* the two paragraphs above record what shipped. Of the
FK keys they list, `inlineEdit`, `inlineTitle`, `inlineColumns`,
`inlineAmountField` and `relatedListTitle` are retired at protocol 19.1, and
their values live on the parent: the placing field group's `inlineEdit`,
`label`, `formColumns` and `amountField`, and the `label` of the parent's
`relatedLists` entry (the 2026-12-20 note under the read-side table).
`field.relatedList` and `relatedListColumns` are still live.
