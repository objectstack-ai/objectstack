---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: an action or hook body that calls a write on `ctx.api` itself is refused with body-unrunnable-write

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: updated here — content/docs/automation/hook-bodies.mdx and content/docs/deployment/validating-metadata.mdx; no published skill teaches a refused call, and skills/objectstack-data/references/data-hooks.md already teaches the right forms

<!-- adr-0087: registered body-unrunnable-writes-on-api-refused -->

**BREAKING** accept-set narrowing at the metadata write doors and on the CLI.

- **A body that calls a write without naming the object first is refused.** `ctx.api` offers `object` and `transaction`, and no write. So `update`, `updateById`, `updateEach`, `delete`, `upsert`, `updateMany`, `deleteMany` or `deleteById` called on `ctx.api` itself, in an L2 action body (an object's inline `actions[]` included) or an L2 hook body, is now `body-unrunnable-write` at `error`. `os validate`, `os build` and `os lint` report it, the draft verdict answers `publishable: false` with the finding, and a publish of the action, hook or object, or a save that goes live without a draft, is refused `422 INVALID_METADATA`. A draft holding such a body still saves, and its verdict names the right call. Before, those doors accepted the body, and the call threw `TypeError: not a function` each time it ran. An `insert` there is `body-unrunnable-read`, as before.
- **What is not reported.** An optional call (`update?.(…)`), a call through `ctx.api.sudo()` or `withRunAs`, a call on the `tx` handle of `ctx.api.transaction`, and a call through a name that the body also uses for a parameter or a function. Nor is a write on `ctx.api` in a body that writes to `ctx.api` or to a handle, or hands one of them or the whole `ctx` on: it may have put a method of its own there, and the call then answers.
- **Some bodies are refused although they complete today.** The source is read, not parsed or run. So a call that is caught or guarded (`try`, `if (ctx.api.update)`), one on a path that never runs, one inside an async function that is not awaited, or that has its own `.catch`, and a call in a hook with `onError: 'log'`, whose write completes, are refused like any other. So is a call of a method the body puts there without naming `ctx.api` (through `{ ...ctx }`, a prototype or `eval`), and text in a template literal nested inside another is read as code.
- **An inline `handler` or `target` that `os build` lowers to a body is judged as that body.** The calls fail in process as well.
- **Nothing changes at run time.** A stored action, hook or object with such a body still loads. Its next publish, or save that goes live, is refused until the call is replaced. So is a rollback to a version with such a body, and duplicating its package copies the other items and reports this one as failed.

| Before (refused now) | After |
|:--|:--|
| `await ctx.api.update('deal', { id, stage: 'won' })` | `await ctx.api.object('deal').update({ id, stage: 'won' })` |
| `await ctx.api.updateById('deal', id, { stage: 'won' })` | `await ctx.api.object('deal').updateById(id, { stage: 'won' })` |
| `await ctx.api.delete('deal', id)` | `await ctx.api.object('deal').delete({ where: { id } })` |
| `await ctx.api.updateMany('deal', { stage: 'won' }, { where })` | `await ctx.api.object('deal').update({ stage: 'won' }, { where, multi: true })` |

FROM → TO: `ctx.api.update('deal', …)` → `ctx.api.object('deal').update({ id, … })`. Fix: call the write on `ctx.api.object(NAME)`; it needs the `api.write` capability.

`os migrate meta` lists the entry `body-unrunnable-writes-on-api-refused`.
