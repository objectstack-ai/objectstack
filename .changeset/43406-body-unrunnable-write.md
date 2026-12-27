---
'@objectstack/lint': minor
'@objectstack/runtime': minor
'@objectstack/spec': minor
'@objectstack/cli': patch
'@object-ui/app-shell': patch
---

feat(lint)!: an action or hook body that calls `upsert`, `updateMany`, `deleteMany` or `deleteById` on `ctx.api.object(…)` is refused with body-unrunnable-write

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #43490 — skills/objectstack-data/references/data-hooks.md; content/docs/automation/hook-bodies.mdx and content/docs/deployment/validating-metadata.mdx are updated here

<!-- adr-0087: registered body-unrunnable-writes-refused -->

**BREAKING** accept-set narrowing at the metadata write doors and on the CLI.

- **A body that calls a write method no script can run is refused.** The sandbox offered `upsert`, `updateMany` and `deleteMany` on `ctx.api.object(X)`, but nothing implements them, and `deleteById` is not there at all. Such a call in an L2 action body (an object's inline `actions[]` included) or an L2 hook body is now `body-unrunnable-write` at `error`. `os validate`, `os build` and `os lint` report it, the draft verdict answers `publishable: false` with the finding, and a publish of the action, hook or object, or a save that goes live without a draft, is refused `422 INVALID_METADATA`. A draft holding such a body still saves, and its verdict names the fix. Before, those doors accepted the body, and the call threw each time it ran.
- **Which calls are reported.** A call on `ctx.api.object(…)`, on a local bound once to `ctx.api`, or on a handle bound once to `.object(…)`. A method of the same name on another object is not reported, and neither is one in a comment or a string. The source is read, not parsed, so there are exceptions: a function parameter that has the same name as such a local is read as that local, and text in a template literal nested inside another is read as code. A call that is caught or guarded (`try`, `.catch`, `if (repo.deleteById)`) is refused too, also where the body completes today. A call on the `tx` handle of `ctx.api.transaction` is not reported either; the sandbox still refuses it.
- **An inline `handler` or `target` that `os build` lowers to a body is judged as that body.** `deleteById` works in a hook handler that runs in process: under `os serve` on a config that was not built, and in a test that boots such a config. There it deletes today, and `os validate`, `os build` and `os lint` now refuse that handler. The built artifact runs the body, where the call never worked. Write `delete({ where: { id } })`, which works in both.
- **At run time** `upsert`, `updateMany` and `deleteMany` answer `VALIDATION_ERROR` with status 400 and the form to write. Before, the error had no code and no status. `deleteById` still answers `TypeError: not a function`. Over a host engine that has neither `createContext` nor `object`, `upsert` used to insert a record; it is now refused too.
- **Stored metadata:** a stored action, hook or object with such a body still loads. Its next publish, or save that goes live, is refused until the call is replaced.
- `@objectstack/lint` exports the rule id as `BODY_UNRUNNABLE_WRITE`, and `os explain body-unrunnable-write` answers for it. The build's refusal of `.create()` and Studio's capability list no longer name the methods.

| Before (refused now) | After |
|:--|:--|
| `await ctx.api.object('deal').updateMany({ stage: 'won' }, { where })` | `await ctx.api.object('deal').update({ stage: 'won' }, { where, multi: true })` |
| `await ctx.api.object('deal').deleteMany({ where })` | `await ctx.api.object('deal').delete({ where, multi: true })` |
| `await ctx.api.object('deal').deleteById(id)` | `await ctx.api.object('deal').delete({ where: { id } })` |
| `await ctx.api.object('deal').upsert({ code, stage })` | `const deal = await ctx.api.object('deal').findOne({ where: { code } });` then `update({ id: deal.id, stage })` when there is one, or `insert({ code, stage })` when there is none |

FROM → TO: `updateMany(data, { where })` → `update(data, { where, multi: true })`. Fix: use `update` or `delete` with `multi: true`; for `upsert`, read first (this needs `api.read`), then write, and declare the field you match on `unique: true`.

`os migrate meta` lists the entry `body-unrunnable-writes-refused`.
