# Data Lifecycle Hooks — Reference

- [Core Concepts](#core-concepts) · [Hook Lifecycle Events](#hook-lifecycle-events) · [Before vs After Hooks](#before-vs-after-hooks)
- [Hook Definition Schema](#hook-definition-schema) · [Key Properties Explained](#key-properties-explained)
- [Sandboxed Hook Bodies (`body`)](#sandboxed-hook-bodies-body--what-the-sandbox-ctx-can-call) · [Capabilities — the complete list](#capabilities--the-complete-list) · [Sandbox restrictions](#sandbox-restrictions)
- [Hook Context API](#hook-context-api) · [Common Patterns](#common-patterns) · [Registration Methods](#registration-methods)
- [Best Practices](#best-practices) · [Error Handling](#error-handling) · [References](#references)

---

## Core Concepts

### Hook Lifecycle Events

| Event | When It Fires | Use Cases |
|:-|:-|:-|
| `beforeFind` | Before any read — `find` **and** `findOne` | Filter queries by user context, log access |
| `afterFind` | After any read — `find` **and** `findOne` | Transform results, enrich data |
| `beforeInsert` | Before creating a record | Set defaults, validate, normalize |
| `afterInsert` | After creating a record | Send notifications, create related records |
| `beforeUpdate` | Before updating a record (single **or** bulk `multi:true`) | Validate changes, check permissions |
| `afterUpdate` | After updating a record (single **or** bulk) | Trigger workflows, sync external systems |
| `beforeDelete` | Before deleting a record (single **or** bulk `multi:true`) | Check dependencies, prevent deletion |
| `afterDelete` | After deleting a record (single **or** bulk) | Clean up related data, notify users |

> **Why so few?** The read events fire for `findOne` as well as `find`, so one
> subscription covers every read shape — there is no `beforeFindOne`/`afterFindOne`. Likewise the
> write events fire on bulk `multi:true` operations, so there is no `*Many` event. A
> bulk write hands hooks **no** row-scoping predicate: it lives on the engine-internal
> `OperationContext.ast`, so the RLS / sharing filters composed onto it bind
> the driver call itself, where no handler can widen them — scope a batch through
> `options.where` at the caller. Both phases dispatch **once per matched row**,
> each on a single-record-shaped context whose `input.id` (`handler`; a `body`: `ctx.previous.id`) names that row and
> whose `previous` is that row's pre-image (ADR-0058 Addendum II). And there is
> no `beforeCount`/`beforeAggregate`: read authorization and
> row filtering belong to **RLS / permission rules**, and field masking to
> **field-level metadata** — declarative mechanisms that apply everywhere, rather than
> a hook every author must remember to re-attach.

### Before vs After Hooks

| Aspect | `before*` Hooks | `after*` Hooks |
|:-|:-|:-|
| **Can modify** | `ctx.input` (mutable) | `ctx.result` (mutable) |
| **Can abort** | Yes (throw error → rollback) | A sync after-hook's throw still rolls back the transaction (see error handling) |
| **Transaction** | One transaction with the outer write: a refusal anywhere in it (a validation, a later hook, a driver constraint) rolls back the hook's `ctx.api` writes; no per-hook opt-out. Exits: a caller's open transaction decides; a hooked object off the default datasource, or a default driver with no transactions (Turso's remote transport), opens none, so those writes stay stored after a refusal; a hook registered in code (`registerHook`) opens none. A standalone MongoDB refuses every write of such a transaction (501 `NOT_IMPLEMENTED`); a single-node replica set is enough. On PostgreSQL and a MongoDB replica set a failed `ctx.api` statement refuses the outer write even when caught, logged (`onError: 'log'`) or retried (`25P02` / `251`); SQLite lets it through | **Within the transaction**. `async: true` on `afterInsert` / `afterUpdate` / `afterDelete`: starts once the outermost transaction commits, never if it rolls back (a failed commit included); on `afterFind`: starts as the read is dispatched; outside a transaction: starts at once |
| **Error handling** | Aborts by default (`onError: 'abort'`) | **Also aborts by default**; set `onError: 'log'` on side-effect hooks |

---

## Hook Definition Schema

Every hook must conform to `HookSchema`. Author it with `defineHook()`, not a
bare `: Hook` literal: it validates when the
module is imported, so constraint-level mistakes an annotation can't catch — a
non-`snake_case` `name`, a misspelled key routed through a spread — fail while you
author, not at deploy, and the export carries defaults already materialized.

<!-- os:check -->
```ts
import { P } from '@objectstack/spec';
import { defineHook } from '@objectstack/spec/data';

const myHook = defineHook({
  // Required: Unique identifier (snake_case)
  name: 'crm_validation_hook',

  // Required
  object: 'account',  // string | string[] | '*'

  // Required
  events: ['beforeInsert', 'beforeUpdate'],

  // The logic: a sandboxed body
  body: {
    language: 'js',
    source: `/* statements against ctx */`,
    capabilities: [],  // the ctx APIs it may call — see Capabilities
  },

  // Optional: Execution priority (lower runs first)
  priority: 100,  // System: 0-99, App: 100-999, User: 1000+

  // Optional: Run in background (after* events only)
  async: false,

  // Optional: Conditional execution (CEL predicate over `record`)
  condition: P`record.status == 'active' && record.amount != null && record.amount > 1000`,

  // Optional
  description: 'Validates account data before save',

  // Optional
  onError: 'abort',  // 'abort' | 'log'

  // Optional, ms
  timeoutMs: 5000,

  // Optional
  retryPolicy: {
    maxRetries: 3,
    backoffMs: 1000,
  },
});
```

### Key Properties Explained

#### `condition` — Declarative Filtering

Skips the hook when false. Write a **CEL
predicate** over `record` and `previous` (use `P\`...\`` from
`@objectstack/spec`; SQL-style `=` / `AND` / `IN (...)` is not CEL). It binds only
those two: build and publish refuse any other root, the acting user included
(`current_user`, `user`, `ctx.user`); read the user in the hook body (`ctx.user`):

```ts
condition: P`record.status in ['pending', 'in_review']`

// A transition: only the update that completes the task
condition: P`previous.done != true && record.done == true`
```

**`beforeFind` / `afterFind` carry no row:** `record` is the read's request and
`previous` is unbound. Only `record.ast` (the query) and `record.options` (the
caller's options) evaluate, on any target if every event is a read event; on a
hook also listing a write event they are judged as the object's fields. Every
read sets `record.ast` and `record.ast.object`. Any other step, `record.options`
too, faults when the read left it out, under `!= null` too: build and publish
refuse it without one `has(...)` per step
(`has(record.ast.limit) && record.ast.limit > 1000`;
`has(record.options) && has(record.options.limit) && …`).
Any other `record.` or `previous` read is refused. Decide in the
hook body (`ctx.input`, `ctx.user`), or split the read event into its own hook.

**`record` here is the RECORD, not this write's payload.** The condition
reads the stored row overlaid with the fields this write carries,
total over the object's **declared** fields (`null` for one in neither). So:

- Reference **any** declared field: `record.done == true` works on an update
  that only sets `status`.
- `record` describes the record's **state**, not the diff. `record.done == true`
  fires on every update of an already-done record. **For the transition,
  compare against `previous`**: the stored
  pre-write row, total over the same declared fields.
- **`previous` is `null` on insert** (`beforeInsert` / `afterInsert`), so
  `previous == null || …` judges an insert and `previous != null && …` skips
  one; a column read off it there faults, and build and
  publish refuse it unguarded on a hook with an insert event, an operand
  of an ordering or arithmetic operator included (`previous.n > 5`):
  `has(previous.done)` and `previous.?done.orValue(false)` are safe,
  `previous.done != null` is not a guard.
  On a write `previous` is UNBOUND only for one to an existing row whose prior
  state is not in hand, which fails closed rather than reading an update as an
  insert. A predicate (`multi: true`) write is **not** such a case: a transition
  condition evaluates per matched row as on a single-record write, `record`
  being that row's state, stored ⊕ payload. Only the *payload* is batch-scoped:
  every row's dispatch carries the one payload, so a rewrite on any row
  applies to all, and one *decided* per row must assign the
  same key set on every row, in place (`ctx.input.x = …`, never a replaced
  object) — the engine refuses the batch whole, before any write, when two rows'
  key sets differ (`MULTI_UPDATE_HOOK_KEY_DIVERGENCE`, status 400; ADR-0058
  Amendment II.3).
- **Guard optional values with `!= null`, never with `has(...)`.** A declared
  field holding `null` is *present*, so `has(record.spent)` is uniformly true and
  `has(record.spent) && record.spent > record.budget` still faults on
  `null > null`.

⚠️ **An unevaluable condition ABORTS the operation.** A typo'd key
(`record.stauts`) or a comparison CEL has no overload for does not skip the
hook: it **fails the write**.

---

## Sandboxed Hook Bodies (`body`) — What the Sandbox `ctx` Can Call

### `body` (sandboxed) vs `handler` (inline) — pick one

| | **`body`** — sandboxed script | **`handler`** — inline function (deprecated) |
|:-|:-|:-|
| Shape | `body: { language, source, capabilities }` (pure metadata) | `handler: async (ctx) => { … }` |
| Runs in | An isolated **QuickJS VM** (edge-safe, capability-gated) | The host process (**full Node**) |
| Both present? | Runtime uses **`body`** and ignores `handler` | — |

A `handler` with `capabilities` beside it is neither: a [`logic/` function](#code-in-logic--handler--capabilities)
that `os build` bundles into the `body`.

### The `body` shape

```jsonc
body: {
  language: 'js',  // 'js' = L2 sandboxed script | 'expression' = L1 pure formula
  source: "/* function body */",
  capabilities: ['api.read', 'api.write', 'log'],  // default: []
  timeoutMs: 250,  // optional, ≤ 30000 (hook default 250ms, action 5000ms)
  memoryMb: 32,  // optional, ≤ 256 (best-effort under QuickJS)
}
```

- `source` is the **function body**, which the runtime wraps as
  `(async (ctx) => { <source> })(ctx)`. Write **statements** against `ctx`.
- In a `before*` hook, change the write by assigning `ctx.input.x = …` **or**
  `return { x: … }` (a returned object is shallow-merged onto `ctx.input`).
- `language: 'expression'` is a pure CEL formula for a computed value or
  predicate — no IO, no `ctx.api`.

### What lives on the sandbox `ctx`

The sandbox is handed a **JSON snapshot** of these (built by
`buildSandboxContext`), not live engine objects:

| `ctx.*` | Shape | Notes |
|:-|:-|:-|
| `ctx.input` | object | The write payload (mutable). On update, only the **changed** fields; `id` only if the payload has it (the row: `ctx.previous.id`). |
| `ctx.previous` | object \| `undefined` | Pre-write record on update/delete. **`undefined` on insert** → use `!ctx.previous` to detect *create*. |
| `ctx.result` | varies | `after*` only. afterUpdate: the whole record, or `null` (gotcha 1). |
| `ctx.user` | object \| `undefined` | `{ id, name, email, organizationId }`. `undefined` for system / unauthenticated writes. |
| `ctx.session` | object \| `undefined` | `{ userId, organizationId, isSystem, … }` (`tenantId` left in v16; `isSystem`: an engine self-write). **No role list** — `session.roles` was retired in 17.0.0: the security service judges privilege, never a session claim. |
| `ctx.event` | string | e.g. `'afterUpdate'` — dispatch on it when one hook subscribes to several events. |
| `ctx.object` | string | The target object name. |
| `ctx.api` | object | Cross-object CRUD. Gated by `api.read` / `api.write` — see below. |
| `ctx.log` | `{ debug, info, warn, error }` | Gated by `log`. Call **`ctx.log.info(msg, data?)`** — `ctx.log` is an **object, not** callable as `ctx.log(msg)`. Emission is **best-effort** (see Troubleshooting). |
| `ctx.crypto` | `{ randomUUID }` | Gated by `crypto.uuid`. |
| `ctx.email` | `{ send }` | Gated by `email.send`. |
| `ctx.activity` | `{ append }` | Gated by `activity.append`. |
| `ctx.notice` | `(message) => void` | **Tell the saver what this save set in motion** — answered as the create/update `notice`, shown on the save toast. No capability; insert/update only; last call wins. [`rules/lifecycle.md` § Save Notice](../rules/lifecycle.md#save-notice). |
| `ctx.text` | `(key, params?) => Promise<string>` | A declared sentence in the organization's language — [`texts`](#declared-texts-texts). |
| `ctx.timezone` | string | The organization's IANA time zone (`UTC` for an anonymous request). Its day is `new Intl.DateTimeFormat('en-CA', { timeZone: ctx.timezone }).format(new Date())`; `toISOString().slice(0, 10)` is the UTC day, another day for some hours. |
| `ctx.currency` | string \| `undefined` | The organization's default currency (ISO 4217). `undefined` when none is set or the settings cannot be read: refuse by a declared code, never write a currency of your own. |
| `ctx.title` | `(field?) => Promise<string \| null>` | **Name the record, not its id.** `ctx.title()` resolves this object's `nameField`, a **formula** included (no extra read); `ctx.title('account_id')` resolves a lookup's title (needs `api.read`). `null` when there is no title, never the id. **Per door:** `body` has it; a deprecated `handler` gets it at runtime, undeclared on `HookContext` (TS2339 when annotated) — use `body`; `ql.registerHook` and a bare `ObjectQL` `bindHooks` lack it. |

(Action bodies additionally receive `ctx.recordId` and `ctx.record`, and their
wrap is `(async (input, ctx) => { … })(input, ctx)` — the action params arrive as
`input`. Both are already bound: `const input = ctx.input || {};` or `let ctx`
is `action-body-does-not-compile`, refused
[like a hook body's](#sandbox-restrictions).)

### `ctx.api.object(name)` — the cross-object repo

`ctx.api.object('<object>')` returns a repository bound to the current
org / user / transaction. Methods:

| Method | Capability | Call |
|:-|:-|:-|
| `find(opts)` | `api.read` | `find({ where: { … }, fields, orderBy, limit })` → array |
| `findOne(opts)` | `api.read` | `findOne({ where: { id } })` → record \| `null` — needs a predicate or an `orderBy`, see below |
| `count(opts)` | `api.read` | `count({ where: { … } })` → number |
| `insert(data)` | `api.write` | `insert({ … })` |
| `update(data, opts?)` | `api.write` | **`update({ id, ...fields })`** — put the id **inside** `data`; bulk: `update(fields, { where, multi: true })` |
| `updateEach(list)` | `api.write` | `updateEach([{ where: { id, … }, data }])` → `{ changed, unchanged }`, see below |
| `delete(opts)` | `api.write` | `delete({ where: { id } })`; bulk: `delete({ where, multi: true })` |
| `aggregate(opts)` | `api.read` | same `where` shape |

**Query shape — the key is `where`.** It takes an object with `$`-operators, the
same DSL as the [objectstack-query](../../objectstack-query/SKILL.md) skill:

```js
await ctx.api.object('invoice').count({ where: { amount: { $gte: 1000 } } });
const uid = ctx.session?.userId;
if (!uid) return;
await ctx.api.object('task').find({ where: { $and: [{ done: false }, { owner_id: uid }] } });
```

> `filter:` is tolerated as an **object-valued** alias (normalised to `where`),
> but prefer `where`. Do **not** pass an array-of-triples such as
> `[['id', '=', x]]` — an unsupported shape that silently matches nothing.

**`findOne` must say which record it wants.** An absent or empty
predicate would return not `null` but the object's **first row**, an unrelated
record your `if (!row)` cannot catch. So `findOne()`, `findOne({})`
and `findOne({ where: {} })` **throw**. Be specific in one of three ways:

```js
await ctx.api.object('candidate').findOne({ where: { id } });  // by predicate
await ctx.api.object('candidate').findOne({ search: 'Acme' });  // by search
await ctx.api.object('audit')
  .findOne({ orderBy: [{ field: 'created_at', order: 'desc' }] });// "the newest one"
await ctx.api.object('candidate').find({ limit: 1 });  // any row will do
```

An unpredicated `find` / `count` is fine: every row is an honest answer.

**Taking from or adding to a stored number** (stock, points): pass the amount. Reading 5 and
writing 2 back sells 6 of 5 when two callers read at once.

```js
await ctx.api.object('stock').update({ id }, { increment: { qty: { by: -3, min: 0 } } }); // take 3 if there are 3
```

By id only. Past `min` / `max` it throws, `e.code` `INCREMENT_OUT_OF_BOUNDS`, nothing
written. On `CONCURRENT_UPDATE` repeat it: uncaught, it fails the hook like any throw. Rules
and hooks judge the new number. An empty field is refused: declare `defaultValue: 0`.
MongoDB refuses it (`NOT_IMPLEMENTED`).

**Many records, each with its own values** (a document's stock lines): one `updateEach`,
never a loop of `update`.

```js
const { unchanged } = await ctx.api.object('stock').updateEach([
  { where: { id: 'a', on_hand: 100 }, data: { on_hand: 97 } }, // only while on_hand is still 100
  { where: { id: 'b' }, data: { reserved: 0 } },
]);
```

Each entry names one record by `id` and runs an update's permissions, hooks and validation.
One whose record is gone, is not the caller's to change or fails its conditions writes
nothing and is no error: `unchanged` lists its position; to refuse the whole document
then, throw inside a transaction. A refused entry fails the
call. At most 10,000 entries.

### Capabilities — the complete list

A body may only touch a `ctx` API it declared in `capabilities`. A call in the
table below whose token is missing is refused at save
(`hook-body-capability-undeclared`: an **error** from `os validate`,
`os build`, `os lint` and a runtime save, `422 INVALID_METADATA`): add the
token the message names, or remove the call. The rule reads a call on `ctx`,
on a local bound once to it (`const log = ctx.log`) or on a handle bound once
to `.object(…)`; one spelled another way **throws inside the VM** —
`capability '<token>' not granted to hook '<name>' …` — which surfaces as a
hook error (see Troubleshooting). The legal tokens (`HookBodyCapability`):

| Token | Unlocks |
|:-|:-|
| `api.read` | `ctx.api.object(n).find` / `findOne` / `count` / `aggregate`; also `ctx.title('<lookup field>')`. |
| `api.write` | `ctx.api.object(n).insert` / `update` / `updateById(id, patch)` / `updateEach` / `delete`; bulk via `multi: true`, above |
| `api.transaction` | `ctx.api.transaction(async () => { … })` — runs the callback's `ctx.api` ops in **one transaction on the default datasource**: commit on return, rollback on throw. A write in it to an object on another datasource is refused before it runs (`400 ERR_CROSS_DATASOURCE_TRANSACTION_WRITE`), except an append-only ledger (`lifecycle.class` `audit` / `telemetry` / `event`), written outside the unit and surviving its rollback. Inside a unit already open (the hook's write's, a caller's, or one an action body opened with `ctx.api.transaction`) it **joins** that unit: its return is no commit and its throw no rollback; the outer unit commits or rolls back all of it, so a throw the body catches keeps the callback's writes. Hooks of a write made inside a body's transaction run in that unit, and their `ctx.api` writes and own `ctx.api.transaction` join it. One level per body: a nested call is refused ("nested ctx.api.transaction is not supported"). On PostgreSQL and a MongoDB replica set a failed statement aborts the whole unit, even when caught. A driver with no transactions (remote Turso) runs the callback with none, and the body is not told: each write is stored as made, and a throw undoes none. Pair it with `api.write`. |
| `crypto.uuid` | `ctx.crypto.randomUUID()` |
| `log` | `ctx.log.debug` / `info` / `warn` / `error(msg, data?)` |
| `email.send` | `ctx.email.send({ to, subject, text })` — mail via the mail service; sender, user and organization are stamped (`BodyMailSendInputSchema`). **Not in a hook body** (refused at parse and at bind): a message cannot be taken back if the hook's write rolls back. Mail on a record change goes through an action, a job or a flow. |
| `activity.append` | `ctx.activity.append({ object, recordId, type, summary })` — one record-timeline entry; actor and origin are stamped (`BodyActivityAppendInputSchema`). `type` is the app's own, never a `SYS_ACTIVITY_PLATFORM_TYPES` value (403 `PERMISSION_DENIED`, aborting the write under `onError: 'abort'`); never inside `ctx.api.transaction` (409 `RESOURCE_CONFLICT`). Commits or rolls back with the write that runs the body. |

There is **no `http.fetch` capability** by design — outbound calls go through
[Connector recipes](../../objectstack-automation/references/integration-recipes.md)
(`connector_action` in a flow) so they stay auditable and replayable.

### Sandbox restrictions

The body's VM is **not** Node:

- **Available:** standard JS built-ins — `Date`, `Math`, `JSON`, `Object`,
  `Array`, `String`, `Number`, `RegExp`, `Map`, `Set`, `Promise`, `parseInt`,
  `encodeURIComponent`, … — plus `ctx.*` and `await`.
- **Not available:** `console` (use
  `ctx.log`), `fetch`, `setTimeout` / `setInterval`, `URL`,
  `TextEncoder` / `TextDecoder`, `structuredClone`, `atob` / `btoa`, `require`,
  Node modules, the filesystem.
- **Rejected by `objectstack build`:** `import` / `require` / dynamic `import()`,
  `process`, `globalThis`, `eval`, `new Function`, and any **free identifier** —
  a name bound at module scope, e.g. a `const slugify = …` helper sitting next to
  the hook. A `body` must be **self-contained**: inline the helper, or move the
  code to [`logic/`](#code-in-logic--handler--capabilities), where it imports one.
- **Refused when it does not compile:** a `js` source compiles, unrun, in a
  wrapper that declares `ctx`, so `const ctx = ctx.input || {};` (or `let ctx`,
  one name declared twice, any syntax error) is `hook-body-does-not-compile`: an
  **error** from `os validate`, `os build`, `os lint` and a runtime save
  (`422 INVALID_METADATA`). Fix: use `ctx` or rename the local. A job's `js`
  body, same wrapper: `job-body-does-not-compile`, from the three commands. A
  regex pattern the runtime refuses too is that error; only a duplicate named
  group, a modifier group (`(?i:a)`) or a Unicode property name only the runtime
  knows (any refused one on a pre-17.0-Unicode host) warns.

> **A deadline stamped from an hours table is wall-clock hours** — nights, weekends and
> holidays count. Name it `*_WALL_CLOCK_HOURS`, add `hours * 3_600_000` ms, never label it
> "business hours"; an approval's `escalation.clock: 'working_time'` counts working hours.

### Code in `logic/` — `handler` + `capabilities`

A hook, a `type: 'script'` action or a job takes its code from a function that a file in
`src/logic/` (one package's: `src/PACKAGE/logic/`) exports. `os build` bundles it with its
imports into the `body`, so definitions share a helper without a copy of its text:

```ts
// src/logic/keep-warehouse.ts
export async function keepWarehouse(ctx: HookContext<'warehouse', 'beforeUpdate'>) { /* … */ }

// src/hooks/warehouse.hook.ts
export default defineHook({ name: 'keep_warehouse', object: 'warehouse', events: ['beforeUpdate'],
  handler: keepWarehouse, capabilities: ['api.read'] }); // `[]` when it uses nothing
```

- The function is called as the body's wrapper is: `(ctx)`, an action's `(input, ctx)`.
  `capabilities` is what says "bundle this one"; no `body`, `target` or `memoryMb` beside it.
- A `logic/` file imports code by relative path only: `logic/` files (its package's and
  `src/logic/`), a file of nothing but types and `export const` literals, JSON. An
  `import type` may name anything. Anything else (an npm package, a Node module, a function
  no `logic/` file exports), or a `ctx` call whose capability the list lacks, stops the build: this form has
  no fallback outside the sandbox.
- `bootStack(config)` refuses such a config: build, then
  `bootStack(config, { artifact: 'dist/objectstack.json' })`.

### ⚠️ Gotcha 1 — on afterUpdate only `ctx.input` is partial

`ctx.input` carries only the fields this PATCH touched; `ctx.result` is the whole record
after the write (bulk: stored ⊕ payload). Read a field you did **not** write — a lookup FK,
a status — off `ctx.result`; query only for *another* record. By id `ctx.result` is `null`
when the update moved the row out of the caller's scope: guard it (the row: `ctx.previous.id`).

An update whose every caller key a strip took (`readonly`, a TRUE `readonlyWhen`, `formula`,
primary key) writes nothing and runs **no** `afterUpdate`, stamp, roll-up or realtime event: by
id it answers the current record, by predicate 0, and still reports the drops. A key a
`beforeUpdate` hook wrote keeps it a real update.

### ⚠️ Gotcha 2 — cross-object writes obey the *target's* sharing model

A hook's `ctx.api.object('other').update(…)` goes through the engine's normal
write path, so it is gated by **`other`'s** permission / sharing rules — not by
whoever is elevated. If the acting user cannot edit the target (e.g. it is
`public_read`), the write throws:

```
FORBIDDEN: <a localized sentence; match on code, not prose>
```

**An admin is not automatically exempt** — the gate is `canEdit`, driven by the
sharing model. If a hook must write a target, give the
acting principal edit access to it (sharing rule / permission set), or drive the
write from a system-context automation.

### Copy-paste example — afterUpdate + cross-object update + capabilities

When a `candidate` is marked `hired`, flip its `position` to `filled`:

<!-- os:check -->
```ts
import { defineHook } from '@objectstack/spec/data';

const fillPositionOnHire = defineHook({
  name: 'crm_fill_position_on_hire',
  object: 'candidate',
  events: ['afterUpdate'],
  body: {
    language: 'js',
    source: `
      if (!ctx.result || ctx.result.stage !== 'hired') return;
      const positionId = ctx.result.position_id;
      if (!positionId) return;
      await ctx.api.object('position').update({ id: positionId, status: 'filled' });
      ctx.log.info('position filled', { position: positionId });
    `,
    capabilities: ['api.write', 'log'],
  },
  onError: 'log',
});

export default fillPositionOnHire;
```

### Troubleshooting (`[BodyRunner]` log lines)

- **`[BodyRunner] invalid hook.body shape`** *(warn)* — `body` failed
  `HookBodySchema`; the hook is skipped. Check `language` / `source` /
  `capabilities`.
- **`[BodyRunner] sandboxed hook threw`** *(error; a refusal: `info`, shown under
  `OS_LOG_LEVEL=info`)* — the body raised. `at` names the hook and the line and column of
  `body.source` (`hook 'order_guard' line 12, column 9`); for a `logic/` function the file
  and line too: `source` in development, `os locate server.log` on a production log. Throw
  an `Error`: an object or a string has no position. The usual causes are a missing
  capability, a `FORBIDDEN` cross-object write (gotcha 2), or a `ReferenceError` from a
  free identifier or an unavailable global.
- **`ctx.log.*` produced no output** — without the `log` capability the call
  **throws**; **with** it, it emits only when the runtime wired a logger into the
  hook context — otherwise it is a **silent no-op**. Never proof a hook ran: assert on
  the data it writes.

---

## Hook Context API

> The `ctx` below, the engine's `HookContext`, is the deprecated in-process
> `handler`'s; a `body` sees the [sandbox subset](#what-lives-on-the-sandbox-ctx).

### Context Properties

That `HookContext` is another shape: it has members a body lacks (`ql`, the engine;
`transaction`; `id`, the execution id; `submitted`; `dispatch.scope`) and declares none of
the body-only `log`, `crypto`, `email`, `activity`, `timezone`, `currency`, `title`. Its
type is in `hook.zod.ts` (References).

### Typed code — `os generate types`

`os generate types` writes `src/types/objectstack.d.ts`: run it again after an object
changes. A function typed
`HookContext<'app_move', 'beforeUpdate'>` (with arguments, the sandbox `ctx`), `ActionContext<'app_batch', { reason: string }>`
(`@objectstack/spec/ui`) or `JobContext` (`@objectstack/spec/system`) then fails `tsc`, and
a `logic/` one the build, on an unknown object, field or select option in `ctx.input`,
`ctx.previous`, `ctx.record` and `ctx.api` calls. Never checked: a key that arrives inside a
spread or a variable (a literal key beside a spread is), a platform object's (`sys_*`)
fields, the rows `aggregate` answers.

### Reading the current organization

To scope by the caller's **active organization**, read **`organizationId`**:

<!-- os:check -->
```ts
import type { HookContext } from '@objectstack/spec/data';

// ✅ Blessed — matches columns, RLS `current_user`, and seed data
const orgOf = (ctx: HookContext) => ctx.user?.organizationId ?? ctx.session?.organizationId;
```

> **Two isolation axes — don't conflate them.** `organization_id` is
> **org row-scoping**: many organizations share one database and every row
> carries its owning org (`current_user.organizationId` filters reads/writes;
> it needs a walled posture — `OS_TENANCY_POSTURE=isolated` — with
> `@objectstack/organizations` declared by the app, open core since
> ADR-0132). That is different from
> **environment / database-per-tenant** isolation (`service-tenant`,
> `driver-turso`), where "tenant" means an entire environment/database and the
> generic driver-layer `tenantId` knob (`execCtx.tenantId` / `DriverOptions.tenantId`)
> can carry that environment id. The
> object-metadata `tenancy.*` knob configures the *mechanism* (isolation on/off
> + which column); the *value* you read and write is your `organization_id`
> column. Under `single` the bootstrapped Default Organization is the only
> one, so there is nothing to scope by (`rules/security.md` § Multi-tenancy).

### `input` — Operation Parameters

`ctx.input` varies by event:

```ts
// beforeInsert, afterInsert
{
  name: 'Acme Corp',
}
// beforeUpdate, afterUpdate
{
  id: '123',
  status: 'active',
}
// beforeDelete, afterDelete
{
  id: '123',
}
// beforeFind, afterFind (`handler`; a `body`: `options.where` only)
{
  ast: { // QueryAST
    object: 'account',
    where: { status: 'active' },
    orderBy: [{ field: 'created_at', order: 'desc' }],
    limit: 50,
  },
  options: { ... }, // what the caller passed
}
```

### `result` — Operation Result

```ts
// afterInsert
{ id: '123', name: 'Acme Corp', ... }
// afterUpdate by id: `null` if the row left the caller's scope (bulk: per row, stored ⊕ payload)
{ id: '123', status: 'active', ... }
// afterDelete by id (bulk: per row, unset); id: `ctx.previous.id`
true
// afterFind on `find`
[{ id: '1', ... }, { id: '2', ... }]
// afterFind on `findOne`: `null` on no match
{ id: '1', ... }
```

---

## Common Patterns

Masking a value belongs in field-level configuration: `maskingRule` serves every non-system caller the
partial value; add `requiredPermissions` to serve the full one to a caller holding all of them;
`type: 'secret'` is a credential; `internal: true` omits the value from every `find` / `findOne` result
([`rules/security.md` § Sensitive fields](../rules/security.md#sensitive-fields--secret-type--requiredpermissions)).

### 1. Preventing Deletion (sandboxed `body`)

<!-- os:check -->
```ts
import { defineHook } from '@objectstack/spec/data';

const protectStrategicAccounts = defineHook({
  name: 'crm_protect_strategic_accounts',
  object: 'account',
  events: ['beforeDelete'],
  refusals: {
    STRATEGIC_ACCOUNT: { message: 'A strategic account cannot be deleted.' },
    OPEN_OPPORTUNITIES: { message: 'Close its open opportunities first.', status: 409 },
  },
  body: {
    language: 'js',
    source: `
      // A delete's ctx.input is empty: ctx.previous is the row being deleted.
      if (ctx.previous && ctx.previous.type === 'Strategic')
        throw Object.assign(new Error(), { code: 'STRATEGIC_ACCOUNT' });
      const open = await ctx.api.object('opportunity').count({
        where: { account_id: ctx.previous.id, stage: { $in: ['Prospecting', 'Negotiation'] } },
      });
      if (open > 0) throw Object.assign(new Error(), { code: 'OPEN_OPPORTUNITIES' });
    `,
    capabilities: ['api.read'],
  },
});
```

### 2. Creating Related Records (audit trail, sandboxed `body`)

<!-- os:check -->
```ts
import { defineHook } from '@objectstack/spec/data';

const createAuditTrail = defineHook({
  name: 'crm_audit_trail',
  object: ['account', 'contact', 'opportunity'],
  events: ['afterInsert', 'afterUpdate', 'afterDelete'],
  body: {
    language: 'js',
    source: `
      await ctx.api.object('audit_log').insert({
        object_type: ctx.object,
        record_id: String((ctx.previous || ctx.result || {}).id || ''),
        action: ctx.event.replace('after', '').toLowerCase(),
        user_id: ctx.session && ctx.session.userId,
        timestamp: new Date().toISOString(),
        changes: ctx.event === 'afterUpdate' ? { before: ctx.previous, after: ctx.result } : undefined,
      });
    `,
    capabilities: ['api.write'],
  },
});
```

### 3. No two of mine overlap (sandboxed `body`)

No declarative key refuses two overlapping leave requests of one person; copy
this hook, renaming its `name`, `object` and fields (`date` fields: set `DATE_ONLY`).

<!-- os:check -->
```ts
import { defineHook } from '@objectstack/spec/data';

export default defineHook({
  name: 'leave_request_no_overlap',
  object: 'leave_request',
  events: ['beforeInsert', 'beforeUpdate'],
  runAs: 'system', // count the rows the saver cannot read too
  refusals: { OVERLAP: { message: 'This overlaps another request of yours.', status: 409 } },
  body: {
    language: 'js',
    capabilities: ['api.read'],
    source: `
      const DATE_ONLY = false; // true when start_at / end_at are date fields: the end day is booked too
      const r = Object.assign({}, ctx.previous, ctx.input); // update: stored row under the patch
      const off = ['rejected', 'cancelled'];
      if (!r.owner_id || !r.start_at || !r.end_at || off.includes(r.status)) return;
      const where = {
        owner_id: r.owner_id,
        status: { $nin: off },  // fail closed: a new status counts until listed here
        start_at: DATE_ONLY ? { $lte: r.end_at } : { $lt: r.end_at },  // datetime is half-open:
        end_at: DATE_ONLY ? { $gte: r.start_at } : { $gt: r.start_at }, // 18:00 end, 18:00 start is no overlap
      };
      if (ctx.previous) where.id = { $ne: ctx.previous.id }; // not the record itself
      if (await ctx.api.object(ctx.object).count({ where }) > 0)
        throw Object.assign(new Error(), { code: 'OVERLAP' });
    `,
  },
});
```

Known limits: it is a read-then-write check, so two concurrent saves can both
pass; a recycle-bin restore runs no insert hook; an import with automations off
skips hooks; rows of one bulk insert or update do not see each other; and a row
with no start or end is neither checked nor counted.

---

## Registration Methods

**1. Declarative — `defineStack({ hooks })`, the default.** `AppPlugin` auto-binds
these at startup: no `register*Hook` boilerplate. A string-named `handler` (deprecated) resolves through the stack's
`functions` map.

<!-- os:check -->
```ts
// objectstack.config.ts
import { defineStack } from '@objectstack/spec';

export default defineStack({
  hooks: [{ name: 'crm_h', object: 'account', events: ['beforeInsert'], handler: 'normalize' }],  // plus each hook's default export
  functions: { normalize: async (ctx) => { /* ... */ } },
});
```

**2. Programmatic — `ctx.ql.registerHook()`, the `onEnable` escape hatch.** Pass
`packageId` so the hook can be unregistered cleanly. ⚠️ Hooks bound this way get
**none** of the declarative `condition` / `retryPolicy` / `timeoutMs` / `onError` /
`async` semantics — those apply only through `defineStack({ hooks })` or
`ql.bindHooks([...])`.

```ts
// in the app's `onEnable` export (objectstack.config.ts). A kernel plugin has no
// `ctx.ql`: from `start(ctx)`, `ctx.getService('objectql').registerHook(…)`.
ctx.ql.registerHook('beforeInsert', async (hookCtx) => { /* ... */ },
  { object: 'account', priority: 100, packageId: 'my-plugin' });
```

**3. Hook files — `src/objects/{object}.hook.ts`.** One `defineHook({ ... })` per
file, default-exported, then listed in the stack's `hooks` array (method 1).

---

## Best Practices

✅ **DO** — set `async: true` for non-critical background work; go through
`ctx.api` for cross-object operations.

❌ **DON'T** — do expensive work in `before*` (it blocks the transaction); write
business records to another datasource from a `before*` hook through `ctx.api`
(its transaction refuses that write with `CrossDatasourceTransactionWriteError`,
except an append-only ledger, as under `api.transaction`); let a hook re-trigger itself;
use `object: '*'` unless you mean every object; react to a refused or
rolled-back write from an `async: true` hook, which never runs then — use a sync
hook (its `ctx.api` writes roll back with the write) or record it in the caller,
where the write is made.

---

## Error Handling

A throw aborts the operation and rolls back its transaction; `onError: 'log'`
(above) makes an `after*` hook log and continue instead; neither gives the hook's own code.

### Declared refusals (`refusals`)

A hook that enforces a business rule declares a `refusals` catalogue, one
SCREAMING_SNAKE code per rule, and throws the code. Without one, a `body`'s
throw is answered `HOOK_ABORTED`, the platform's code: fine for an unplanned failure, not
for a rule the user can act on. A cross-object guard a validation rule cannot read:

<!-- os:check -->
```ts
import { defineHook } from '@objectstack/spec/data';

export default defineHook({
  name: 'checkout_requires_stock',
  object: 'asset_checkout',
  events: ['beforeInsert'],
  refusals: {
    ASSET_NOT_IN_STOCK: {
      message: 'Only an in-stock asset can be checked out.',
      status: 409,
      params: ['due'],
      reasons: { on_loan: { message: 'This asset is on loan until {{ due }}.' } },
    },
  },
  body: {
    language: 'js',
    capabilities: ['api.read'],
    source: `
      const id = ctx.input.asset_id;
      const asset = id && await ctx.api.object('asset').findOne({ where: { id } });
      if (asset?.status === 'on_loan') throw Object.assign(new Error(),
        { code: 'ASSET_NOT_IN_STOCK', reason: 'on_loan', params: { due: asset.due_date } });
      if (asset?.status !== 'in_stock') throw Object.assign(new Error(), { code: 'ASSET_NOT_IN_STOCK' });
    `,
  },
});
```

- A `js` `body` or a `handler` (inline or named) can declare one; an
  `expression` body, or neither, is refused at save.
- The wire `code` is the status's (default 400), with the hook's as `declaredCode`.
- `reasons` maps a snake_case reason (thrown as `reason`) to `{ message }` only: a
  sentence under the code's wire `code` and status; another status needs another code.
- `params` names what a `{{ name }}` hole, a reason's too, may fill (thrown as
  `params`); a hole over any other name, or any hole with no `params`, is refused.
- For several reasons throw `reasons: [{ reason: 'on_loan', params: { due } }, …]`, not
  `reason`: one translated line each, filled from its own `params`. `userMessage` joins
  them by newlines and ends with the entry's `message`, filled from the throw's
  `params` (else holes are empty). On any host (Hono too), `/data` routes cut
  `userMessage` (a single sentence's too) at 500 characters, so a long list loses its
  closing line. They and `/actions` answer `details.refusals: [{ reason, message }]`
  uncut (MCP tools relay them as text), absent for a single `reason`.
- Translated via `hooks.<hook>.refusals.<CODE>.message` (or
  `….<CODE>.reasons.<REASON>.message`); the thrown text and `status` are unused.
- An undeclared code (or none), or a reason missing from a code's `reasons` (a listed
  one even when the code declares none), is refused: at save if thrown literally, else
  as a `500`. A `reasons` not a non-empty list of `{ reason, params? }`, or beside
  `reason`, is a `500`. Unchanged `ctx.api` errors and crashes pass through.

### Declared texts (`texts`)

A sentence the hook writes into a record (a task's subject, a logged summary) is
read by the whole organization: declare it in `texts` and ask for it with
`ctx.text(key, params?)` — no capability; a `js` body or a `handler`, never an
`expression` body.

```ts
texts: { follow_up_subject: { message: 'Follow up with lead: {{ lead }}', params: ['lead'] } },
// afterInsert body (capabilities: ['api.write']):
const subject = await ctx.text('follow_up_subject', { lead: ctx.input.name });
await ctx.api.object('crm_task').insert({ subject, related_to_lead: ctx.result.id });
```

- In the **organization's** language (Setup → Localization, else the app's
  `i18n.defaultLocale`), never the saver's.
- Translated first, then the `{{ }}` holes are filled from `params` (holes as in `refusals`).
- A missing translation never fails the hook: the declared `message` is written.
- An unreadable Localization setting rejects `ctx.text`; catch it to write anyway.
- Only declared keys: another is refused at save if asked for literally, else as
  a `500`. A string the hook builds itself is written as it is.
- Translation key `hooks.<hook>.texts.<key>.message`; the bundle: [objectstack-i18n](../../objectstack-i18n/SKILL.md).

---

## References

- `node_modules/@objectstack/spec/src/data/hook.zod.ts` — Hook schema definition, HookContext interface
- [objectstack-platform/references/plugin-hooks.md](../../objectstack-platform/references/plugin-hooks.md) — plugin/kernel hooks (a different extension point)
- [objectstack-automation](../../objectstack-automation/SKILL.md) — Flows and Workflows
- [objectstack-project/SKILL.md](../../objectstack-project/SKILL.md) — testing an app's hooks (`bootStack`); a plugin's: objectstack-platform

---
