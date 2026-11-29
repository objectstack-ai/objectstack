# ADR-0163: A field's write lock has two tiers, two forms and two levels — `readonly` / `readonlyWhen` keep every client write out, `uiReadonly` / `uiReadonlyWhen` keep a person's hand out at the console, a field's own declaration wins over its object's default, and a `ui`-prefixed key is admitted only where the console's answer and the server's legitimately differ

**Status**: Accepted (2026-11-26) — maintainer ruling on [#36806](https://github.com/objectstack-ai/objectstack/issues/36806), ruling record [`7180466652`](https://github.com/objectstack-ai/objectstack/issues/36806#issuecomment-7180466652), verbatim 「按长远模型」, and the maintainer's ruling of 2026-11-28 on the object level, ruling record [`7235326611`](https://github.com/objectstack-ai/objectstack/issues/37402#issuecomment-7235326611), verbatim 「B 不算放开 (Recommended)」. `docs/adr/**` is Tier H (Prime Directive #14): this record lands by the maintainer's merge or enqueue, or by an authorised approval. **This record declares.** The keys it describes are on `main` already, landed by [#37436](https://github.com/objectstack-ai/objectstack/pull/37436), [#37888](https://github.com/objectstack-ai/objectstack/pull/37888) and [#38169](https://github.com/objectstack-ai/objectstack/pull/38169); the PR that carries this record changes one refusal message so that it names this record ([D6](#d6--contradictions)). Three things the rulings decide are held by no code yet, each with its card: [Ruled and not yet held](#ruled-and-not-yet-held).

- **Date**: 2026-11-28
- **Card**: [#37405](https://github.com/objectstack-ai/objectstack/issues/37405) (p2, `area:data`), a sub-issue of #36806, filed by the ruling record so that the model and the naming rule have a record to cite and do not live only in the keys' describe texts.
- **Decided by**: the maintainer, 2026-11-26, in the decision thread 「裁决 #36806 只读字段命名」: option A 「新增 uiReadonly 布尔键」 on the decision card, then 「按长远模型」, after 「我说的合理的方案是从元数据应用实际可能发生的业务需求角度出发,不等卡」 and 「考虑长远合理的方案」. Ruling record `7180466652` states the model, its phases and the naming rule. The ruling's own text is the authority this record writes down; where the two differ in words, the ruling wins and this record is corrected.
- **Ruled since**: the maintainer, 2026-11-28, on two questions the object level raised, both on [#37402](https://github.com/objectstack-ai/objectstack/issues/37402). Ruling record `7235326611`: 「B 不算放开 (Recommended)」, a field's explicit `uiReadonly: false` does not open it inside a locked record ([D3](#d3--two-levels-the-field-and-the-object-and-the-fields-own-declaration-wins)). Ruling record [`7237772411`](https://github.com/objectstack-ai/objectstack/issues/37402#issuecomment-7237772411): 「本 PR 按字面落地+立跟进卡 (Recommended)」, the inline line rows of a hand-locked parent are a follow-up card ([Ruled and not yet held](#ruled-and-not-yet-held)).
- **Builds on**: [ADR-0049](./0049-no-unenforced-security-properties.md) (a declared key is enforced on every surface it names). [ADR-0085](./0085-object-semantic-roles-over-surface-hint-blocks.md) §2 (the admission test for future keys: a key binds the object across surfaces, and fails if its honest name contains a page name). [ADR-0092](./0092-sys-user-profile-field-delegation.md) (history: it recorded field-level `readonly` as a UI hint and not a server boundary; the write-path strip has since made it one, which is why the hand lock needs a name of its own). [ADR-0124](./0124-server-enforces-client-is-courtesy.md) (the server is the enforcement point; a client gate stricter than the server is a presentation choice, D4). [ADR-0137](./0137-predicate-fault-semantics-are-contract.md) D2 (what a field-rule predicate that faults does). [ADR-0020](./0020-state-machine-converge-and-enforce.md) (the `state_machine` rule that judges the writes the hand lock lets through).
- **Leaves unchanged**: `readonly` and `readonlyWhen`, in every respect; every permission grant; the closed-state lock of [ADR-0162](./0162-an-object-declares-its-closed-states-the-record-and-its-lines-are-closed-to-change.md), which is a record lock that refuses and not a field lock.
- **Inputs**: code and docs text read on `objectstack-ai/objectstack` `main` at `c610020e`. Positions are in [As built](#as-built-read-at-c610020e).

---

## Provenance

Two kinds of statement appear below, and they are kept apart.

1. **Ruled.** [Decision](#decision) carries only what the rulings say: ruling record `7180466652` (the model, the naming rule, what counts as by hand, the contradiction handling), and ruling records `7235326611` and `7237772411` (the object level). Where a D-item quotes, the words are the ruling record's.
2. **Readings.** [As built](#as-built-read-at-c610020e) says what the code on `main` does at `c610020e`, cited by symbol anchor (`path#symbol`). A behaviour that appears only there was settled by the PR that landed it and its contract review. It is not a decision of this record.

## TL;DR

| | Server lock: no client may write | Hand lock: no person edits by hand; API, import, actions and flows write, judged by validations |
|:--|:--|:--|
| Always | `readonly` | `uiReadonly` |
| Conditional (CEL over `record`) | `readonlyWhen` | `uiReadonlyWhen` |

- Two **tiers**. The engine reads the server lock and never the hand lock. The console reads both.
- Two **forms**. A boolean, and a predicate over the record's own columns. `readonlyWhen: P\`true\`` is "set once on create"; there is no key for it.
- Two **levels**. An object's `uiReadonlyWhen` hand-locks the whole record, and a field's own hand-lock declaration replaces it for that field.
- **One naming rule.** A `ui`-prefixed twin of a key exists only where the console and the server legitimately answer the same question differently. Read-only is the only such concept today: `uiVisibleWhen` and `uiRequiredWhen` are refused.
- The hand lock is **not a security boundary**. Who may write a field is a permission.

## Context

A document's status usually moves only through its actions: an order is confirmed by Confirm, not by picking "Confirmed" in a form. Until this ruling the platform had one word for a field nobody edits, `readonly`, and that word is a server boundary: a non-system write that carries a `readonly` field has the field dropped and the rest lands. Measured on the hotcrm sales order (the body of #36806, for objectstack-ai/hotcrm#2716): with `status` declared `readonly`, a declarative update action answered success while the status stayed `draft`, a `PATCH` answered 200 with `X-ObjectStack-Dropped-Fields: status;reason=readonly`, and an import update reported the field dropped. The state machine saw none of them. So an author could keep people out of the field only by keeping the action, the import and the API out with them.

The ruling adds the second fact a field can carry, under its own name, and settles the whole model at once so that later cards do not each invent a spelling: which keys exist, at which levels, what "by hand" means, and when a `ui`-prefixed key may be added at all.

## Decision

### D1 — Two tiers: the server lock and the hand lock

A field carries two independent write facts.

- **The server lock** (`readonly`, `readonlyWhen`): no client may write the field. It is enforced on the write path, for every door.
- **The hand lock** (`uiReadonly`, `uiReadonlyWhen`): no person edits the field by hand. Writes through the API, import, actions and flows keep the field, and the object's validations judge each of them exactly as they judge an ordinary field, a `state_machine` rule included.

The engine never reads the hand-lock keys. A write to a hand-locked field is not dropped and is not reported as dropped. The console reads both tiers through one verdict: a field is read-only by hand now when `readonly` is true, or `readonlyWhen` is TRUE, or `uiReadonly` is true, or `uiReadonlyWhen` is TRUE.

The hand lock answers a different question from a permission, and it is not one. It says by which route a person changes the field, not who may change it: a caller who may edit the record can write a hand-locked field through the API. Deleting the console's check would let no caller land a write the server refuses, so under ADR-0124 the check is a presentation rule and not an enforcement point in the wrong place. Who may write a field is the permission set's `editable` grant. An object whose fields carry only hand locks is no more protected than one with none, which is the boundary ADR-0092 refused to draw in the interface and this record does not draw there either.

### D2 — Two forms: always and conditional

Each tier has a boolean and a predicate. The predicate is CEL over `record`, the bound record's own columns, and both tiers' predicates have the same scope.

"Set on create, fixed afterwards" is `readonlyWhen: P\`true\``, in the ruling record's words "the RAP `readonly:update` / OData `Core.Immutable` shape; no new key".

A create from the console leaves a `uiReadonly` field out, and the server applies the field's `defaultValue`. An insert through the API, an import or an action may set the field, judged by the validations (a state machine's initial states).

### D3 — Two levels: the field and the object, and the field's own declaration wins

The object level of the hand lock is `uiReadonlyWhen` on the object: while TRUE the whole record is locked by hand. It is a default for each field. A field that declares a hand lock of its own, `uiReadonly: true` or a `uiReadonlyWhen`, is judged by that declaration instead, in both directions: a field whose own `uiReadonlyWhen` is `P\`false\`` stays editable inside a locked record, and a field's own predicate can lock it where the object does not.

An explicit `uiReadonly: false` is not such a declaration (ruling record `7235326611`). It is that key's default, and a Studio switch turned on and then off stores it; read as an opt-out, it would silently open the field on every locked record. The one opt-out spelling is `uiReadonlyWhen: P\`false\``.

A field's server lock is not a hand-lock declaration. It keeps locking on its own, whatever the object declares.

The ruling record names an object-level `readonlyWhen` as "the symmetric completion the model allows later; not filed". This record files nothing for it either. The object level has one key today.

### D4 — What "by hand" is

Quoted from the ruling record:

> "By hand" = create/edit dialogs (and the submitted payload), record-page inline edit, highlight-strip chip, grid inline edit and multi-row save, kanban drag, calendar drag, duplicating a record from the console, and an in-app assistant acting for a person. Not by hand = REST create/update, import (including the console import wizard's mapping), declarative and script actions, flows.

ADR-0049 holds the key to every surface it names. A console surface through which a person changes a field's stored value reads the one verdict of D1, and a surface added later joins that read in the PR that adds it.

### D5 — The `ui` prefix has an admission rule

Quoted from the ruling record, which asks to be cited for it:

> a `ui`-prefixed twin of a key is admitted only where the console's and the server's answers to the same question legitimately differ. Read-only is the only such concept today: visibility has one tier (the server side is permission masking, `requiredPermissions` / FLS `readable`, a different key) and required-ness has one tier (the server; the console mirrors `requiredWhen` for feedback). `uiVisibleWhen` and `uiRequiredWhen` are refused by this rule.

`ui` names the console as a channel and not a page, which is how the two keys pass ADR-0085 §2. A later card that wants a `ui`-prefixed key cites this rule and shows the two answers that legitimately differ. One that cannot show them does not add the key.

### D6 — Contradictions

- `uiReadonly: true` beside `readonly: true` is refused at validate, at `['uiReadonly']`, at every door that parses a field. The server lock already keeps every client out, so the pair says two things at once. The refusal's text names this record.
- `uiReadonlyWhen` beside `readonlyWhen` is allowed. The two predicates can differ, and where `readonlyWhen` is TRUE the server lock is the stricter one.

### D7 — The server lock stays a strip

This record changes nothing on the write path. A client write that carries a server-locked field has the field dropped and the rest lands, and the answer names the dropped field (`X-ObjectStack-Dropped-Fields`, `droppedFields`). A mode in which the server lock refuses the write instead is out of this record's scope. The option a caller can already pass to have such a write refused whole is unchanged.

## Ruled and not yet held

Three things the rulings decide have no code holding them at `c610020e`. Each is a card, and none is re-opened here.

| Ruled | Today | Card |
|:--|:--|:--|
| An in-app assistant acting for a person is a hand surface (D4). | Its writes run in the AI service, outside this repository, which does not read the hand lock. The keys' describe texts say so. | [#37898](https://github.com/objectstack-ai/objectstack/issues/37898) |
| Duplicating a record from the console is by hand (D4): the copy takes each hand-locked field's `defaultValue`. | The console has no person-triggered duplicate. The REST clone door is an API write, which the ruling keeps. | [#38202](https://github.com/objectstack-ai/objectstack/issues/38202) |
| The inline line rows of a hand-locked parent come under its lock (ruling record `7237772411`). | A line-item column follows the child object's own lock. | [#38249](https://github.com/objectstack-ai/objectstack/issues/38249) |

## As built, read at `c610020e`

- **The four field keys and the object key**: `packages/spec/src/data/field.zod.ts#FieldSchema` (`readonly`, `readonlyWhen`, `uiReadonly`, `uiReadonlyWhen`, and the refusal of D6 in its refinement); `packages/spec/src/data/object.zod.ts#ObjectSchemaBase` (`uiReadonlyWhen`). `uiReadonly` is optional with no default materialised: absent reads as false.
- **The server lock**: `packages/objectql/src/validation/rule-validator.ts#stripReadonlyFields` and `#stripReadonlyWhenFields`. Neither reads a hand-lock key. A conditional lock is not judged on a create, which is what makes `readonlyWhen: P\`true\`` set-once. The dropped fields reach the caller through `packages/rest/src/error-response.ts#applyDroppedFieldsHeader`; the refusal a caller can opt into is `packages/objectql/src/readonly-strict-errors.ts#ReadonlyFieldRejectedError`.
- **The one hand-lock verdict**: `ui/packages/core/src/evaluator/handLock.ts#fieldReadOnlyByHand`, with the object level folded in by `#effectiveUiReadonlyWhen`. Beyond the surfaces the ruling lists, the same verdict is read by the stage path, the line-item grid, the calendar quick-create, the Gantt (drag, resize, progress handle, dependency link, in-place edit), the timesheet cell and the command palette's create-as prefill. The import wizard's target mapping and the Studio authoring reads stay on the raw `readonly`.
- **A conditional hand lock is judged on an existing record only.** The create dialog does not read `uiReadonlyWhen`.
- **A hand-lock predicate that cannot be evaluated locks the field**, since no server judges it, and the edit dialog refuses to submit until it is fixed. `os validate` checks a field's and an object's `uiReadonlyWhen` as it checks `readonlyWhen` (`packages/lint/src/validate-expressions.ts`).
- **A caller denied a field the predicate reads** is served the lock closed instead of the predicate: `uiReadonly: true` on the field, a constant TRUE for the object's (`packages/metadata-core/src/object-schema-fls-references.ts`).
- **MCP `describe_object`** reports the hand-lock keys as their own keys, never folded into `readonly`, which tells an agent to leave a field out of a write (`packages/runtime/src/domains/mcp.ts#describeServedObject`).
- **Proof that every write keeps a hand-locked field**: `packages/qa/dogfood/test/ui-readonly-hand-lock-36806.dogfood.test.ts`. Over HTTP, a `PATCH`, an import and a declarative action write a `uiReadonly` field with no dropped-fields header, the `state_machine` rule refuses an illegal move with its own message on each door, and a `readonly` sibling is stripped as the control. The verdict's pins are `ui/packages/core/src/evaluator/__tests__/handLock-36806.test.ts`; the refusal's is `packages/spec/src/data/field-ui-readonly.test.ts`.

## Consequences

- An author has an honest declaration for "people do not type this; the buttons, the imports and the API set it": `uiReadonly`. `readonly` keeps its strong meaning, and nothing about it moves.
- The console can be stricter than the server by declaration. A person who may edit the record can still write a hand-locked field through the API. Where that must not happen, the answer is a permission, or the server lock.
- The hand lock has no server judge. It holds only as far as every console surface reads the one verdict, and a surface that forgets it opens the field with no refusal anywhere. The three rows of [Ruled and not yet held](#ruled-and-not-yet-held) are that cost today.
- A card that wants another `ui`-prefixed key has a rule to meet (D5) before it has a name to pick.

## Alternatives considered

The decision analysis the maintainer read is comment [`7179210173`](https://github.com/objectstack-ai/objectstack/issues/36806#issuecomment-7179210173) on #36806. In short:

| Alternative | Why not |
|:--|:--|
| `editable: 'actions'` on the field | `editable` is the permission set's write grant. The word would mean "may write" on a grant and "the console may not write" on a field, and the value misdescribes API, import and flow writes. |
| Widen `readonly` to `boolean \| 'ui'` | The engine strips on a truthy `readonly`, so `'ui'` would be stripped on every write, the opposite of the ask, on a shipped server-enforced key. |
| No key: `readonly` plus a script action, which runs in a system context | The button works, and API and import writes to the field are still dropped silently. |
| A key for "editable on create, locked afterwards" | `readonlyWhen: P\`true\`` already says it (D2). |
| `uiVisibleWhen`, `uiRequiredWhen` | Refused by D5: each of those questions has one tier. |

## Refs

- Card [#37405](https://github.com/objectstack-ai/objectstack/issues/37405); parent [#36806](https://github.com/objectstack-ai/objectstack/issues/36806), ruling record [`7180466652`](https://github.com/objectstack-ai/objectstack/issues/36806#issuecomment-7180466652); object level [#37402](https://github.com/objectstack-ai/objectstack/issues/37402), ruling records [`7235326611`](https://github.com/objectstack-ai/objectstack/issues/37402#issuecomment-7235326611) and [`7237772411`](https://github.com/objectstack-ai/objectstack/issues/37402#issuecomment-7237772411).
- Landed by [#37436](https://github.com/objectstack-ai/objectstack/pull/37436) (the field keys and the console surfaces), [#37888](https://github.com/objectstack-ai/objectstack/pull/37888) (the Gantt, the timesheet, the calendar quick-create and the palette prefill) and [#38169](https://github.com/objectstack-ai/objectstack/pull/38169) (the object level).
- Open: [#37898](https://github.com/objectstack-ai/objectstack/issues/37898), [#38202](https://github.com/objectstack-ai/objectstack/issues/38202), [#38249](https://github.com/objectstack-ai/objectstack/issues/38249).
