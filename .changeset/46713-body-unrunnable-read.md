---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: an action or hook body with a `ctx.api` read that always throws is refused with body-unrunnable-read

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: updated here — content/docs/automation/hook-bodies.mdx and content/docs/deployment/validating-metadata.mdx; skills/objectstack-data/references/data-hooks.md already teaches the right forms and teaches none that is refused

<!-- adr-0087: registered body-unrunnable-reads-refused -->

**BREAKING** accept-set narrowing at the metadata write doors and on the CLI.

- **A body with a read that can never answer is refused.** In an L2 action body (an object's inline `actions[]` included) or an L2 hook body, each of these is now `body-unrunnable-read` at `error`: `find`, `findOne`, `count`, `aggregate`, `query` or `insert` called on `ctx.api` itself; `get`, `findById`, `list` or `first` on `ctx.api.object(X)`; a read with a query key it does not take, where the value is written out and not null (`find({ name: 'A' })`, `find({ sort: 'name' })`, `find({ select: ['name'] })`, `count({ limit: 10 })`); a read whose query is a non-empty text or a list with a written-out item (`find('abc')`, `count(['A'])`); and a `findOne` that names no record (`findOne()`, `findOne({})`, `findOne({ id })`, an empty `where` with no `orderBy` and no `search`) or whose query is a text, a number or a list. `os validate`, `os build` and `os lint` report it, the draft verdict answers `publishable: false` with the finding, and a publish of the action, hook or object, or a save that goes live without a draft, is refused `422 INVALID_METADATA`. A draft holding such a body still saves, and its verdict names the fix. Before, those doors accepted the body, and the call threw each time it ran.
- **Only calls that throw each time they run are reported.** `find({ id })` with a variable is not: it throws when `id` has a value, and answers every record when it is empty. Neither is a query held in a variable, one with a spread or a computed key, a field that a `where` names, an optional call (`get?.(…)`), a call on `ctx.api.sudo()`, or a call through a name that the body also uses for a parameter or a function. Nor is any call of a body that writes to `ctx.api` or to a handle, or hands one of them or the whole `ctx` on: it may have put a method of its own there, in any spelling (`repo.get = …`, `ctx.api['findOne'] = …`, `Object.assign(repo, …)`), and the call then answers. `filter` for `where`, `top` for `limit` on `find` and `findOne`, and `lockRows` stay legal.
- **Some bodies are refused although they complete today.** The source is read, not parsed or run. So a call that is caught or guarded (`try`, `.catch`, `if (repo.get)`), one on a path that never runs, a query that is not awaited, and a call in a hook with `onError: 'log'`, whose write completes, are refused like any other. So is a call of a method the body puts there without naming `ctx.api` or the handle (through `{ ...ctx }`, a prototype or `eval`): write `ctx.api.findOne = …`, or call the function by its own name. And text in a template literal nested inside another is read as code.
- **A finding says what to write.** On `find` and `findOne`, `sort`, `order` and `sortBy` are `orderBy`; `select` and `columns` are `fields`; `skip` is `offset`; `take` and `pageSize` are `limit`; `page` is `offset: (page - 1) * limit`; `include` and `populate` are `expand`. `filters` is `where` on every read. Any other key is a condition for `where`, or is removed, and the finding lists what the method takes.
- **The other rules on script bodies read a regular expression as one, too.** Until now its characters were read as code. A closing bracket in one (`where: { code: raw.replace(/\}/g, ''), stage: 'won' }`) could get a right `update` or `delete` refused; now it is not. A quote in one (`/'/g`) or two slashes hid the rest of its line; a call there is now judged like any other, by `body-update-fields-as-options`, `body-delete-options-invalid`, `body-unrunnable-write`, `action-delete-unconfirmed` and the rules on `body.capabilities`.
- **An inline `handler` or `target` that `os build` lowers to a body is judged as that body.** The calls fail in process as well.
- **Nothing changes at run time.** A stored action, hook or object with such a body still loads. Its next publish, or save that goes live, is refused until the call is replaced. So is a rollback to a version with such a body (`422 INVALID_METADATA`), and duplicating its package copies the other items and reports this one as failed.
- `@objectstack/lint` exports the rule id as `BODY_UNRUNNABLE_READ`, and `os explain body-unrunnable-read` answers for it.

| Before (refused now) | After |
|:--|:--|
| `await ctx.api.findOne('deal', { where: { code } })` | `await ctx.api.object('deal').findOne({ where: { code } })` |
| `await ctx.api.object('deal').get(id)` | `await ctx.api.object('deal').findOne({ where: { id } })` |
| `await ctx.api.object('deal').findOne({ id })` | `await ctx.api.object('deal').findOne({ where: { id } })` |
| `await ctx.api.object('deal').find({ stage: 'won', sort: 'name' })` | `await ctx.api.object('deal').find({ where: { stage: 'won' }, orderBy: [{ field: 'name', order: 'asc' }] })` |
| `await ctx.api.object('deal').count({ limit: 10 })` | `await ctx.api.object('deal').count()` |

FROM → TO: `ctx.api.findOne('deal', …)` → `ctx.api.object('deal').findOne({ where: { … } })`. Fix: call the read on `ctx.api.object(NAME)`, and put every condition inside `where`.

`os migrate meta` lists the entry `body-unrunnable-reads-refused`.
