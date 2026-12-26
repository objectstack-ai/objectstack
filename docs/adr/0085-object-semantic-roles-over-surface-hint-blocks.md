# ADR-0085: Presentation intent on an object is declared as cross-surface semantic roles, never as per-surface hint blocks (delete `detail`, retire `views.*`, type `stageField`)

**Status**: Accepted (2026-07-16) — proposed 2026-07-02; execution complete through PR4 + real-backend verification, see the as-built addendum
**Deciders**: ObjectStack Protocol Architects
**Builds on**: [ADR-0049](./0049-no-unenforced-security-properties.md) (enforce-or-remove trichotomy), [ADR-0078](./0078-no-silently-inert-metadata.md) (completeness gate; "AI is the author, silent no-op manufactures false completion"), [ADR-0032](./0032-unified-expression-layer.md) (validate-by-default, no silent failure), ADR-0079 (`nameField` — the canonical object-level semantic-role precedent)
**Supersedes**: the `detail.*` passthrough-block approach adopted by [objectui#2065](https://github.com/objectstack-ai/objectui/issues/2065) and proposed in [objectui#2148](https://github.com/objectstack-ai/objectui/issues/2148) §方案-6 (that mechanism was the right escape hatch *given* the spec of the day; this ADR replaces the mechanism, not the goals — both issues' goals ship)
**Consumers**: `@objectstack/spec` (`ObjectSchema`), `@object-ui` (plugin-detail synth, plugin-form, app-shell `RecordDetailView`, object designer), templates/examples, the `objectstack-ui` authoring skill, cloud AI-build prompts
**Surfaced by**: the objectui [PR #2149](https://github.com/objectstack-ai/objectui/pull/2149) review — wiring `fieldGroups` into detail pages exposed the full pathology of the hint channels (inventory below)

---

## TL;DR

The object protocol accumulated **three parallel channels** for "how should this object present itself", and every one of them is broken in a way invisible to its authors:

| Channel | State found (2026-07) |
|---|---|
| `objectDef.views.*` (`views.form.sections`, `views.detail.highlightFields`, …) | Readers-only legacy. `ObjectSchema.create()` rejects the key; **zero authors** exist in framework or objectui (examples, templates, packages, docs all grepped). Dead code with a doc trail that still teaches it. |
| `detail: { … }.passthrough()` | Spec types 3 keys; the UI reads **9**. Of the typed keys, `hideReferenceRail` is a **no-op for spec authors** (the rail is default-off and the only enabling key, `showReferenceRail`, is untyped — spec typed the useless half of the pair). Passthrough bred wild riders (`relatedLayout`, `showReferenceRail`) that parse fine and do whatever the console of the week does. |
| `fieldGroups[]` (typed, ADR-worthy MVP) | **Two-way key drift**: spec declares `defaultExpanded`/`icon`/`description`/`visibleOn` — no UI consumer reads any of them; the UI (form + detail) reads `collapsible`/`collapsed` — the spec rejects/strips both. Designer-authored objects (bare-key DB hydration) collapse correctly; spec-authored packages silently can't. |

Each key individually looks like a small fix. The **generator** of the bug class is architectural: a per-surface hint block plus passthrough invites every surface to mint its own dialect, and none of the three gates (validity lint, liveness ledger, prove-it-runs) sees the drift because each key is "valid" somewhere.

**Decision.** An object declares presentation intent **only as object-level semantic roles** — facts about the data a machine cannot infer, consumed by *every* surface: `nameField` (what a record is called), `highlightFields` (which fields matter most — **renamed from `compactLayout`** via the ADR-0079 alias pattern), `stageField` (which field is the linear lifecycle; `false` = declared non-linear), `fieldGroups` (how fields cluster semantically). The `detail` block is **deleted** and `views.*` readers are **deleted**. Per-surface presentation toggles are **rejected at this layer** — full-page control already exists via assigned pages.

---

## Context

objectui#2148 set out to make the detail page honour `fieldGroups` (only forms did) and discovered along the way that every detail-page hint the console documented was written on keys the spec rejects. PR #2149 fixed both correctly *within the rules of the day*: it routed hints through the one spec-writable location — the passthrough `detail` block. Reviewing that PR, we inventoried the entire hint surface across both repos and found the table above.

Three observations turn this from cleanup into an architecture decision:

1. **The bug class regenerates.** `views.*` was objectui's pre-spec dialect; when spec rejected it, authors routed around through `detail` passthrough; passthrough then bred `showReferenceRail`/`relatedLayout` riders. Killing keys without killing the channel just moves the dialect.
2. **Every failure mode is a silent no-op**, which ADR-0078 identifies as the worst possible shape when AI is the primary author: the AI writes `detail.stagefield` or `fieldGroups[].collapsed`, gets a success envelope, and reports done. A human might notice the page didn't change; an agent will not.
3. **The survivors all share one property.** Working through the nine `detail.*` keys, each either (a) duplicated an existing semantic role, (b) toggled the presentation of *correct* information, or (c) injected business intent no machine can infer. Only class (c) survived scrutiny — and class (c) keys are never page-scoped. That property is the invariant worth writing down.

## Decision

### 1. The semantic-role invariant

`ObjectSchema` carries presentation-relevant metadata **only** as object-level semantic roles. A semantic role:

- states a fact about the business meaning of the data (**not** about one page's layout);
- is consumed by **every** surface where it is meaningful — grids, forms, detail pages, drawers, previews, AI summaries;
- is named after the *fact*, never after a page (`stageField`, not `detail.stageField`).

The four roles, three of which already exist:

| Role | Question it answers | Consumers (non-exhaustive) |
|---|---|---|
| `nameField` (ADR-0079) | What is this record called? | headers, links, lookups, breadcrumbs |
| `highlightFields: string[]` **(renamed from `compactLayout`)** | Which fields matter most, in priority order? (`[0]` wins where only one field fits) | default list/grid columns (ObjectGrid, ObjectView, InterfaceListPage), child-record previews, `record:details` auto layout, **detail highlight strip (first 4)**; future: kanban card fields — Salesforce compact-layout semantics |
| `stageField: string \| false` **(newly typed)** | Which field is the linear lifecycle? `false` = the status-like field is *non-linear*; suppress stage heuristics | detail path/stepper; future: kanban default grouping, list badges, report bucketing |
| `fieldGroups[]` + `Field.group` | How do fields cluster semantically? | form sections, detail sections, drawers, designer |

**Why the rename.** `compactLayout` is a misnomer twice over: the value is an ordered field list, not a layout (no structure — the name primes an AI author to expect columns/sections), and its heaviest real consumer is default list columns, which are not a "compact" context. `highlightFields` is already the renderer-side term of art (`HighlightField`, `record:highlights`, `HeaderHighlight`, `deriveFieldGroupSections`' sibling `deriveHighlightFields`, `HighlightFieldsProvider`) and the name the retired docs taught (`views.detail.highlightFields`) — renaming the protocol key unifies the metadata vocabulary with the renderer vocabulary, one fewer mapping for an AI to hold. Mechanics follow ADR-0079's `displayNameField → nameField` precedent exactly: `compactLayout` is accepted as a parse-time alias, copied onto `highlightFields`, both preserved on output, describe marks the old key deprecated. In-repo authors (35 platform-objects + examples) migrate mechanically in the same PR.

Zero-config stays zero-config: heuristics (name-based stage detection, auto highlight derivation, auto primary/"more details" split) remain the defaults; roles override them; `stageField: false` is the one explicit "stop guessing" signal.

### 2. The admission test for future keys

A new presentation-intent key enters `ObjectSchema` only if **both** hold:

1. it injects business intent **not inferable** from the schema (the machine cannot know whether `status` is ordinal, or which four fields this business watches);
2. it binds to the object **across surfaces** — if the honest name for the key contains a page name, it fails.

Keys that merely hide/re-arrange correct information (`hideRelatedTab`, `showReferenceRail`, `relatedLayout`, `useFieldGroups`, explicit `detail.sections`, or a **modal-vs-page presentation surface** such as a `recordSurface` key) are rejected at this layer. The supported path for per-page control is the one that already exists and is honestly scoped: an **assigned page** (full page schema). A record's *default* surface (full page vs. drawer/modal overlay) is not authored at all: it is **derived** from how heavy the record is — `deriveRecordSurface` (#2578) — because field count is exactly the kind of fact a machine can infer, so a `recordSurface` key fails admission test #1. If a genuine relationship-level need appears (e.g. "this child object is noise on every parent"), it gets modeled at the relationship layer, not as a page toggle.

> **Note (2026-10-28, #27069).** Two keys entered under this test. The parent
> object's `relatedLists` (the business order of its related lists) passes test
> 1, since which relationships matter most is business intent no schema
> carries, and test 2, since it orders the object's relationships on every
> record surface and names no page, the `highlightFields` precedent. A field
> group's `relatedList` (a group standing for one list's body table) is a
> layout-role entry under §5, as `fieldGroups` already is. And the FK's
> `relatedList: 'primary'`, admitted as a prominence hint, is re-read as a
> placement (the record body rather than a side card), at the relationship
> layer this paragraph names; it no longer orders anything
> ([ADR-0035](./0035-config-driven-master-detail.md)'s amendment of the same
> date).

> **Note (2026-11-20, [#35897](https://github.com/objectstack-ai/objectstack/issues/35897) and
> [#35899](https://github.com/objectstack-ai/objectstack/issues/35899), epic
> [#35896](https://github.com/objectstack-ai/objectstack/issues/35896)).** The maintainer's
> words on the epic: 「但是你看右侧，他显示哪些子表都是通过tab配置出来的。删除tab就是不现实。」
> (that is, removing a tab means not showing it), 「其实除了 overview，我们直接用 relatedLists
> 是不是就可以。」 and 「三个内置项，是不是可以直接用对应的对象名」, then 「按对象名这版，立专题」.
> So a **declared** `relatedLists` is now the object's record-page TAB LIST, not only an order:
> the related lists it names show, in its order, and a side list it leaves out shows no tab.
> The attachments, approvals and activity-stream tabs are placed in it by the platform object
> each draws (`sys_attachment`, `sys_approval_request`, `sys_activity`), and an entry may give
> its list a title and columns on the parent (`{ list, label, columns }`). This is the one
> place §2's "keys that merely hide/re-arrange correct information are rejected at this
> layer" yields, by that ruling: the key still passes both admission tests as the 2026-10-28
> note reads them (which relationships matter on this object is business intent; it binds
> every record surface and names no page), and showing is now part of that intent rather
> than a page toggle. The guard keeps its force for every other key: no per-page show/hide
> switch (`hideRelatedTab`, `showReferenceRail`) returns, and an undeclared `relatedLists`
> shows every list as before. Body tables stay the field groups' to place (`fieldGroups[]
> .relatedList`); the FK's `relatedList: false` still hides a list everywhere. A child list
> another package adds is no exception: once `relatedLists` is declared it shows no tab until
> the parent names it, and a build accepts that name only when the package is in the parent's
> stack. Letting an extension package place its own list is the epic's child card
> [#35901](https://github.com/objectstack-ai/objectstack/issues/35901).

> **Note (2026-11-22, [#35901](https://github.com/objectstack-ai/objectstack/issues/35901), epic
> [#35896](https://github.com/objectstack-ai/objectstack/issues/35896)).** The previous note's last
> sentence is superseded. An extension package now says where the fields, groups and child lists it
> brings go (`ObjectExtensionSchema.place`, applied once by the registry fold, ADR-0146 D10's note of
> the same date), and a child list another package brings is **not** hidden by the parent's declared
> `relatedLists`: placed, it sits where its package puts it; unplaced, it shows at the end of the
> tabs (the maintainer: 「装了就自动排在末尾」, ruling 7073014077, flipping ruling 7072511859). The
> parent's tab list still decides everything the parent's own package and package-less metadata
> bring. The ruling's consequence, for the approver: the parent cannot hide another package's list.
> It can move it by naming it in its own `relatedLists`; only `relatedList: false` on that package's
> FK hides it, and that FK is the other package's to set. Placement arranges what the parent declares (「父对象声明了才生效」): a group or field placement
> applies only where the parent declares `fieldGroups`, so §5's derivation is unchanged: an
> extension's group lands among the declared groups (after or before one of them, or last) and a
> field it places lands inside a group's member list, never above the parent's own fields on a
> parent that declares no groups.

> **Note (2026-11-23, [#36366](https://github.com/objectstack-ai/objectstack/issues/36366), ruling on
> [#36635](https://github.com/objectstack-ai/objectstack/issues/36635)).** The 2026-11-20 note calls
> `relatedLists` "the one place" where §2's "keys that merely hide/re-arrange correct information
> are rejected at this layer" yields. There are now two places. `actionLayout` is the second, and
> it is a **ruled exception**, by the maintainer's ruling on #36635 (record
> [`7101013317`](https://github.com/objectstack-ai/objectstack/issues/36635#issuecomment-7101013317),
> 「36635 选 A」). This note does not claim that the key passes the admission test. The key only
> re-arranges an object's own actions. Its placement is the one the maintainer asked for on
> 2026-11-22, 「放在对象上，分列表和记录」: `ObjectSchema` and `ObjectExtensionSchema` carry an
> optional `actionLayout` with a `list` arm and a `record` arm
> (`packages/spec/src/data/object-action-layout.ts`), each naming at most three pinned actions in
> order, then the order of the "More" menu. An arm is a scope, not a page. The `record` arm orders
> every surface that draws a record's actions: the record header, the side preview, a phone's
> bottom bar and a list row's menus. The `list` arm has a single reader today, the list page
> toolbar. An object without the key draws as before. On an installed object only its paired
> `.custom` package writes the key (ADR-0146 D10's note of 2026-11-24). The guard keeps its force
> for every other key, above all per-page show/hide switches. Built by
> [#36629](https://github.com/objectstack-ai/objectstack/pull/36629); the row menus by
> [#36815](https://github.com/objectstack-ai/objectstack/pull/36815).

> **Note (2026-11-27, [#37800](https://github.com/objectstack-ai/objectstack/issues/37800), ruling
> recorded on #37800 and [#37792](https://github.com/objectstack-ai/objectstack/issues/37792)).** The
> 2026-11-23 note counts two places where §2's "keys that merely hide/re-arrange correct information
> are rejected at this layer" yields, `relatedLists` (2026-11-20) and its own `actionLayout`. There
> are now three. The third is one ruling that carries two object keys, `pinOverview` and `fieldTabs`,
> and both are **ruled exceptions**. This note does not claim that either key passes the admission
> test: each only re-arranges one surface, the synthesized (default) record page. The maintainer
> (Jack) asked for them in the seat thread on 2026-11-27,
> 「我觉得这个应该是一个元数据的配置项吧，这种应该是常见需求。」 (03:36Z) and
> 「我能够具体配置每一个页签显示哪些分组吗？然后还有一个开关控制第一个页面要不要pin到左侧」 (03:40Z), and
> chose 「例外 + 新键 fieldTabs」 on the 04:07Z decision card (records
> [`7209632085`](https://github.com/objectstack-ai/objectstack/issues/37800#issuecomment-7209632085)
> on #37800 and
> [`7209608089`](https://github.com/objectstack-ai/objectstack/issues/37792#issuecomment-7209608089)
> on #37792; the card bodies quote him). His 「是否建议保留 relatedList 这个语法」 (03:51Z) ended with
> `relatedLists` kept, unrenamed and unchanged: field tabs are a sibling key, not entries in it.
> `pinOverview` says whether the overview (the 概览 tab, the record's own fields) pins to the left
> column, on the wide (desktop) full page only, where pinning is otherwise derived
> (`ui/packages/plugin-detail/src/synth/recordPageColumns.ts#recordPagePinsDetails`); the side
> preview and a phone never pin. `fieldTabs` names field groups that leave the overview and are drawn
> as tabs right after it, in declared order, ahead of every other tab. An object that declares
> neither key draws as before. Neither key is in the spec yet: `ObjectSchema` is strict and refuses
> both until [#37792](https://github.com/objectstack-ai/objectstack/issues/37792) lands `pinOverview`
> and [#37802](https://github.com/objectstack-ai/objectstack/issues/37802) lands `fieldTabs`. This
> object-level `fieldTabs` is not the form-level `FormSchema.fieldTabs` that the `@object-ui` form
> renderer reads (`ui/packages/types/src/form.ts`, beside `defaultFieldTab` and `fieldTabsPosition`),
> which spreads one form's fields across tab panels. It is the same word at a different layer, and
> this note rules only the object key. The guard keeps its force for every other key: any other
> object key that only hides or only re-arranges still needs its own ruling, above all per-page
> show/hide switches.

> **Note (2026-11-30, [#37792](https://github.com/objectstack-ai/objectstack/issues/37792), carried by
> [#38438](https://github.com/objectstack-ai/objectstack/issues/38438)).** The 2026-11-27 note says
> "Neither key is in the spec yet: `ObjectSchema` is strict and refuses both until #37792 lands
> `pinOverview` and #37802 lands `fieldTabs`." The first half is answered, and no decision changes.
> `pinOverview` is in the spec: `ObjectSchema.pinOverview` is an optional boolean
> (`packages/spec/src/data/object.zod.ts#pinOverview`). Absent or `true`, the pin stays derived, as before.
> `false`: the desktop full standard record page never pins, at any width; the overview is its first
> tab, open by default, and its fields lay out by width in up to three columns, also when the
> overview holds a related table. The side preview and a phone draw as before. The reader is
> `ui/packages/plugin-detail/src/synth/recordPageColumns.ts#recordPagePinsDetails`. An object
> extension does not carry the key: `ObjectExtensionSchema` refuses it with guidance that names
> `ObjectSchema.pinOverview`, so the switch is declared by the package that defines the object, and
> its paired `.custom` package does not write it either. Built by
> [#38679](https://github.com/objectstack-ai/objectstack/pull/38679). The second half stands:
> `fieldTabs` is not in the spec, and `ObjectSchema` refuses it until
> [#37802](https://github.com/objectstack-ai/objectstack/issues/37802) lands it. The 2026-11-27 note
> is left as written; read that sentence with this note.

> **Note (2026-12-01, [#37802](https://github.com/objectstack-ai/objectstack/issues/37802), carried
> by [#38438](https://github.com/objectstack-ai/objectstack/issues/38438)).** The second half of
> that sentence of the 2026-11-27 note is answered too, so both keys are built, and no decision
> changes. The 2026-11-30 note above says "The second half stands: `fieldTabs` is not in the spec";
> that no longer describes `main`. `fieldTabs` is in the spec: `ObjectSchema.fieldTabs` is an
> optional list of `{ key, groups }` entries
> (`packages/spec/src/data/object.zod.ts#ObjectFieldTabSchema`). `key` names the tab, and `groups`
> lists keys of the object's own `fieldGroups`: those groups are drawn in that order in a tab of
> their own and leave the overview. The tabs come right after the overview, in declared order, ahead
> of every other tab, as the 2026-11-27 note says. A tab takes its title and icon from its first
> group, and the reader's arrangement neither moves nor hides it. The parse refuses a group the
> object does not declare, a group two tabs name, a group that places a related list, and a repeated
> `key`. The field tabs are drawn on every tier of the standard record page: the full page, the side
> preview and a phone. The limit to the wide full page in the 2026-11-27 note is `pinOverview`'s
> alone. Only the standard record page reads the key: the entry form, print pages and authored
> `full`, `html` and `react` pages lay out every group as before. Like `pinOverview`, it is not an
> object-extension key: `ObjectExtensionSchema` refuses it with guidance that names
> `ObjectSchema.fieldTabs`. The placement is
> `ui/packages/plugin-detail/src/synth/buildDefaultPageSchema.ts#fieldTabPlacement`. Built by
> [#38742](https://github.com/objectstack-ai/objectstack/pull/38742); `pinOverview` was built by
> [#38679](https://github.com/objectstack-ai/objectstack/pull/38679), as the note above records. The
> two notes above are left as written; read "Neither key is in the spec yet" and "The second half
> stands" with this note.
>
> **Note (2026-12-15, [#41075](https://github.com/objectstack-ai/objectstack/issues/41075), ruling of
> record [`7725445217`](https://github.com/objectstack-ai/objectstack/issues/41075#issuecomment-7725445217), option A).** One sentence of the 2026-12-01 note no longer holds: the parse
> no longer refuses "a group that places a related list". The maintainer's principle, verbatim:
> 「问题一，关于子表放在哪里，属于布局，不应该定义在字段上。」 A field tab may name a field group whose
> `relatedList` places a child (`fieldGroups[].relatedList`). The parent's create and edit forms
> still draw the child's table at that group. The standard record page draws that table in the
> field tab, at the group's position among the tab's groups, and no longer in the overview. The
> child's own related-list tab is not drawn, so the child has one tab; a `relatedLists` entry that
> names the child still gives that table its title and columns, and adds no second tab. Whether the
> wide page pins the overview is judged after the move, so a page whose child tables all sit in
> field tabs pins again. A tab led by a placing group with no label takes its title from the table.
> The parse still refuses a group the object does not declare, a group two tabs name, and a
> repeated `key`. No key is added, and nothing is added to the child's foreign key: where the table
> sits stays the parent's layout. Placement:
> `ui/packages/plugin-detail/src/synth/buildDefaultPageSchema.ts#fieldTabPlacement`; pin:
> `ui/packages/plugin-detail/src/synth/recordPageColumns.ts#recordPagePinsDetails`. Built by
> [#41418](https://github.com/objectstack-ai/objectstack/pull/41418). The 2026-12-01 note is left
> as written; read its list of refusals with this note.

> **Note (2026-12-16, [#41400](https://github.com/objectstack-ai/objectstack/issues/41400), the
> maintainer's words as that card records them, 2026-12-15).** This note records a withdrawal. It amends no
> sentence of this record, because no note here carried the rule it withdraws. That rule is
> [#40473](https://github.com/objectstack-ai/objectstack/issues/40473), the maintainer's platform
> rule of 2026-12-09, shipped in 19.0.0: on the standard record page each `markdown`, `richtext` or
> `html` field left its field group and was drawn in a tab of its own, which the rule put first
> and open by default. The tab was derived from the field's type; no key declared it. The
> maintainer's words as #41400 records them (06:07Z), on a screenshot of a record page whose first
> tab was such a field, verbatim:
> 「后来增加了一些场景，文本字段好像自动变成标签页了, 感觉反而很奇怪，这种还是应该以主动声明为准。」
> The derived tab is withdrawn. A long-text field (`markdown`, `richtext`, `html`) is drawn like
> any other field, in its field group, and it gets a record-page tab only where the object's
> `fieldTabs` names its group. An author who wants the tab gives the field a `fieldGroups` entry of
> its own and names that group in `fieldTabs`, as the starter app's help article does
> (`examples/app-starter/src/objects/article.object.ts`); the tab is then a field tab as the
> 2026-12-01 note describes one, right after the overview and titled by its group. No key is added:
> `fieldTabs` is the key the 2026-11-27 note rules, and the derived tab was never a key. A stored
> address that names a withdrawn tab (`field:FIELD`) opens no tab of its own: a narrow page opens
> the overview, and a page that pins the overview opens the first tab beside it. A stored page that
> carries such a tab is drawn as written, not in columns
> (`ui/packages/plugin-detail/src/synth/recordPageColumns.ts#recordPageColumnOfTab` answers no
> column for it). The last clause of the maintainer's sentence is the principle
> [ADR-0035](./0035-config-driven-master-detail.md)'s note of 2026-12-15 on #41409 cites for the
> order of related lists. Placement:
> `ui/packages/plugin-detail/src/synth/buildDefaultPageSchema.ts#fieldTabPlacement`. Pinned in
> `ui/packages/plugin-detail/src/synth/__tests__/longTextFieldTabs-41400.test.ts` and
> `ui/packages/plugin-detail/src/__tests__/RecordPageColumns.longTextTabs-41400.test.tsx`. Built by
> [#41519](https://github.com/objectstack-ai/objectstack/pull/41519). The notes above are left as
> written.

> **Note (2026-12-16, [#41411](https://github.com/objectstack-ai/objectstack/issues/41411), under the
> layout topic [#41407](https://github.com/objectstack-ai/objectstack/issues/41407), ruling record
> [`7732150933`](https://github.com/objectstack-ai/objectstack/issues/41407#issuecomment-7732150933)
> of 2026-12-15, questions 1 and 3).** The 2026-11-20 note's tab list gains one entry that names no
> list. A declared `relatedLists` may hold the bare `'*'` once, meaning "the remaining lists here".
> Every list the page shows when `relatedLists` is absent and no other entry names is drawn at
> `'*'`, in registration order (stack package order, then each package's `objects` order), as it
> is drawn with the key absent. A built-in tab no entry names keeps the place it has with the key
> absent. So `[{ list, label }, '*']` titles and orders one list on the parent without hiding the
> others, also a list a child adds later. The key still passes both admission tests as the
> 2026-10-28 note reads them: `'*'` declares that the rest of the object's relationships show, in
> the order the stack gives them, and names no page. What `'*'` does not draw: a record pointer
> list still shows only where an entry names it, `relatedList: false` on the child's foreign key
> (`lookup` or `master_detail`) still hides a list (ruling question 1), and a list the paired
> `.custom` arrangement hides stays hidden. Where the owner's list holds `'*'`, a list another
> package brings no longer goes to the end of the tabs as the 2026-11-22 note says. Unplaced, it
> is drawn at `'*'` with the remaining lists, because the owner does not name it; this half is
> #41411's own change, not a maintainer ruling. Placed with no anchor, or an anchor nobody has, it
> goes right before `'*'`, first among the remaining lists; this half is the seat's ruling on the
> contract review of [#41510](https://github.com/objectstack-ai/objectstack/pull/41510) (record
> [`7768085241`](https://github.com/objectstack-ai/objectstack/pull/41510#issuecomment-7768085241),
> S1), not a maintainer ruling. `'*'` is refused
> anywhere one list is named: as `{ list: '*' }`, a field group's `relatedList`, an extension's
> `place` anchor, or in a `.custom` package's `relatedLists`; a second `'*'` is refused at its
> index. No key is added. Spec: `packages/spec/src/data/related-list-entry.ts#RELATED_LISTS_REMAINDER`;
> order: `ui/packages/app-shell/src/utils/deriveRelatedLists.ts#resolveRelatedListOrder`.
> Built by [#41510](https://github.com/objectstack-ai/objectstack/pull/41510). The notes above
> are left as written.

### 3. Deletions (all evidenced zero-author)

- **`detail` block removed from `ObjectSchema`** — all three typed keys. `renderViaSchema` retires *together with* the legacy monolith renderer path in objectui (separate execution PR; the key is only that path's steering wheel, deleting it alone saves nothing). `hideReferenceRail`/`hideRelatedTab` are removed outright (the former is a proven no-op for spec authors; the latter's raison d'être — overriding rail/tab dedup — died with the rail).
- **`views.*` reader paths deleted** from `RecordDetailView` (3 sites). No deprecation window: a deprecation window protects existing authors, and the authored population is measured zero.
- **No second "important fields" list.** The detail highlight strip consumes `highlightFields` (first 4) → existing heuristic; it does not get its own key. One curated list, every surface.
- **`fieldGroups.visibleOn` removed from the MVP schema** (ADR-0049: no consumer anywhere → remove; re-add with its enforcement when a consumer ships). `icon`/`description` get wired by the shared derivation below or entered in the liveness ledger with a milestone.

### 4. Collapse semantics converge on one enum

`fieldGroups[].collapse: 'none' | 'expanded' | 'collapsed'` (default `'none'`) replaces spec `defaultExpanded` **and** UI `collapsible`/`collapsed`. One key, three valid states, no expressible contradiction (`collapsible:false, collapsed:true` dies with the pair). `defaultExpanded` and the UI pair are accepted as normalization-time aliases for one minor, then dropped; a designer-data migration maps existing bare-key rows.

### 5. One shared derivation, every surface

The grouping semantics — declared order, empty groups dropped, ungrouped fields to a trailing untitled bucket, collapse passthrough, audit/system-field handling — are **protocol semantics**, authored once as a pure helper (`deriveFieldGroupLayout(def)`) in `@objectstack/spec` (the ADR-0078 §2 shared-predicate pattern). `@object-ui` plugin-form, plugin-detail synth, app-shell, and the designer consume it; the two existing near-identical objectui copies are deleted. objectui already pins its spec version, so semantics version with the protocol.

### 6. Author-time guardrails (two-tier, per the existing lint idiom)

Warnings (fragile): `Field.group` references an undeclared group key; a declared group no field references; `stageField`/`compactLayout` entries naming fields that don't exist. These are the completeness predicates ADR-0078 expects for this type — the runtime stays forgiving (unknown group → ungrouped bucket), the author gets told.

## Consequences

- **Spec surface change is breaking on paper, dead in practice.** Removal of the `detail` block keys falls under the ADR-0059 §4 discussion; since every removed key is provably unauthorable or no-op (evidence in this ADR), the documented dead-export exception (PR #2272 precedent) plausibly applies. Release owner decides major vs. exception at version time.
- **objectui PR #2149 simplifies**: keep the `fieldGroups` detail wiring and tests (the valuable 80%); drop all `detail.*`/`views.*` reads; `detectStatusField` reads top-level `stageField` only; highlight derivation reads `highlightFields` (with the `compactLayout` alias honoured until the spec bump lands); the never-merged `detail.sections`/`sectionGroups`/`useFieldGroups` additions are dropped before they become contract.
- **The rename sweep is mechanical but wide**: ~36 in-repo authors (35 platform-objects + examples) plus five objectui consumer sites (ObjectGrid, ObjectView ×2, InterfaceListPage, RecordDetailView child preview, `record:details` auto layout) move to `highlightFields`; external/DB metadata keeps parsing via the alias. A follow-up wires kanban card fields to the role (today: view-level `cardFields` + heuristic only).
- **Objects with `fieldGroups` change appearance on detail pages** (grouped cards instead of auto two-section). Intended; release-noted; recoverable by editing the groups. No per-surface escape hatch is provided — that was decided deliberately under §2.
- **Docs and skills** teaching `views.*` or `detail.*` are updated in the same change series (the docs-accuracy harness owns the sweep).
- **What this does *not* restrict**: assigned pages keep full per-page power; `record:reference_rail` remains a renderer capability composable in a page schema — it just has no object-level switch.

## Alternatives considered

- **Type the `detail` block (strict) and keep it** — rejected. It legitimizes the per-surface config layer that generated the bug class; every future page grows a sibling block (`list.*`, `kanban.*`), each a new dialect.
- **Keep passthrough, add lint warnings for unknown keys** — rejected per ADR-0032/0078: warnings on a success path do not stop an AI author; the envelope still says done.
- **Keep a `useFieldGroups: false` / `detail.sections` escape hatch for the detail redesign** — rejected. The risk it hedges is aesthetic and recoverable (edit the groups); the cost is a permanent per-surface divergence concept plus (for `sections`) an exclusive field list whose omissions silently hide data. Re-adding a hatch later is a minor; carrying an unused one is forever.
- **Add `highlightFields` alongside `compactLayout`** — rejected. Two curated "important fields" lists drift; Salesforce solved this the same way: the compact layout drives the highlights panel. (Resolved instead as a rename: one list, the clearer name.)
- **Keep the `compactLayout` name** — rejected. The name claims a structure the value doesn't have, misses its own biggest consumer (default list columns), and mismatches the renderer vocabulary that already says "highlight" everywhere. A protocol whose keys are named for what they actually do is itself an AI guardrail; the rename costs one alias (ADR-0079 machinery already exists) and a mechanical in-repo sweep.
- **Deprecation window for `views.*`** — rejected as cargo cult: there is no author to deprecate for. Windows are for populations, not for ghosts.

## As-built addendum (2026-07-16)

Execution landed across both repos; differences from the proposal are noted inline.

- **Roles & rename** — `highlightFields` shipped with the ADR-0079 alias machinery; the `compactLayout` alias was then fully retired by framework#2536 (served metadata now carries the canonical key only). `stageField` is spec-typed including the strict-`false` suppression contract (renderer side objectui#2168).
- **§5 shared derivation** — `deriveFieldGroupLayout` lives in `@objectstack/spec` (`packages/spec/src/data/field-group-layout.ts`) and passes group `icon`/`description`/`collapse` through; objectui form/detail synth consume it (the two pre-existing near-copies were deleted).
- **§6 guardrails** — `@objectstack/lint` `validate-semantic-roles`: undeclared `Field.group` reference, declared-but-unreferenced group, dangling `stageField`/`highlightFields` pointers; plus `field-group-shadowed` (added by the #2548 follow-up): a group whose every visible member is hoisted into the detail highlight strip (or is the record title) renders on forms but never on detail pages.
- **PR4 (legacy-path deletion)** — objectui#2546 removed the monolith `DetailView` branch in `RecordDetailView` together with the `detail.renderViaSchema` kill-switch and the `?renderViaSchema=0` debug param; schema-driven is the only path.
- **Cross-surface consumption** — kanban default card fields ride `highlightFields` (objectui#2541), alongside grids/lists/detail strip.
- **Verification** — parse: `@objectstack/spec` suite; served pipeline: `packages/qa/dogfood/test/semantic-roles.dogfood.test.ts`; real-backend browser pass over the four detail shapes (grouped / ungrouped / `stageField: false` / related-heavy): framework#3019, runbook + results in `docs/audits/2026-07-adr-0085-detail-shapes-browser-verify.md`, and a permanent Playwright spec in `examples/app-showcase/e2e/detail-shapes.spec.ts`.
- **Consequence surfaced by the browser pass** — because detail bodies hide strip fields, a fully-highlighted group silently disappears from detail pages. Judged working-as-intended (one curated list, every surface) but author-surprising — hence the `field-group-shadowed` warning and the semantic-zoo fixture keeping one non-highlighted member per group.

## Addendum (2026-08-28): `fieldGroups[].visibleWhen` re-introduced, with its enforcement

§3 removed the group-level visibility slot under the ADR-0049 enforce-or-remove rule, with the exit condition stated in the same breath: *"re-add with its enforcement when a consumer ships."* That consumer shipped — objectui#6236 landed the section-gating contract (a `section-divider` row carries a membership claim, `FormField.fields`, and the form renderer gates the whole claimed group — header included — on the divider's own visibility verdict). Its six-way ablation matrix then measured the two fieldGroups-derived synthesis paths (ModalForm / DrawerForm `derivedSections`) as structurally fail-open for exactly one reason: this vocabulary had no predicate slot for the divider to carry (#12715).

Maintainer ruling (2026-08-28, #12715): **option A — re-introduce the slot, this time with enforcement**, closing the loop as designed:

- **`fieldGroups[].visibleWhen`** — CEL via `ExpressionInputSchema`, the ADR-0089 canonical spelling shared with field, action and row predicates. No second predicate language, no new semantics.
- **§5's shared derivation** (`deriveFieldGroupLayout`) passes the predicate through to the derived section verbatim (bare string or expression envelope), alongside `icon`/`description`/`collapse`. Evaluation stays the renderer's: grouping is static layout, visibility is per-record state.
- **Whole-group disappearance (header included) rides the landed objectui#6236 contract unchanged** — FALSE (or a faulting predicate, fail-closed) hides the divider and every claimed member.
- The `visibleOn` spelling stays rejected with guidance pointing at `visibleWhen` (the #8382 posture: pointed, not aliased).
- Both directions of the ADR-0049 trichotomy are now on this key's record: removed while unenforced, re-declared when declared = enforced holds on day one.

## Addendum (2026-11-22): on the synthesized record page the reader folds every titled group

§4 gave `collapse` one meaning on every surface, and §5 one derivation for every surface. Once the default record page drew its fields as one long list, a group whose object declared nothing (or `'none'`) could not be folded there, and most groups in real apps declare nothing.

Maintainer ruling (2026-11-22, objectstack#36269, option (b), 「都能折叠，默认展开」):

- **On the synthesized (default) record page every titled field group folds** from its title row, whatever its `collapse`: the side preview, the phone details tab, the pinned left column and the full page. Folding a group there is the reader's action, not a fact about the data (§1).
- **`collapse` still sets the first state there**: `'collapsed'` starts closed; `'none'` and `'expanded'` start open. The system-information group keeps starting closed.
- **Every other surface keeps §4 as written**: on forms and in the designer preview `'none'` is always open with no toggle; an authored record page keeps its own faces; a print page draws every group open. The untitled ungrouped bucket has no toggle, and the fold state is not saved.
- **§5 is unchanged**: `deriveFieldGroupLayout` still passes `collapse` through, and the synth still emits `collapsible` / `defaultCollapsed` from it. Only the record page's frameless face reads the result differently.
- No key, value or default changes, so no ADR-0087 entry; the `collapse` description, the object form's help text and the docs say where the meanings differ.

## Addendum (2026-12-26): on a phone, a table list's card follows that list's own columns

§1 makes `highlightFields` the object's answer to "which fields matter most", and a phone card had read it for every list. A list that declares its own columns has already answered that question for itself, and its phone card showed other fields than its table.

Maintainer ruling (2026-12-26, objectstack#45792, 「跟着列表自己的列」; records 8084129709 and 8084337707; it amends the first sentence of ruling 7235312203 on objectstack#37891, "phone cards follow the object's `highlightFields`", for lists that declare columns):

- **A table list that declares columns draws its phone card from the columns it shows, in their order.**
- **`highlightFields` are the card where the list declares none**, and for a related list whose relationship names no columns.
- "No new key" of ruling 7235312203 stands, and §3's "No second "important fields" list" with it: a list's columns are that list's own statement, not a second list on the object.
- No key, value or default changes, so no ADR-0087 entry.
