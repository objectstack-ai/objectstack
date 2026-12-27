---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: an action or hook body whose `delete` can never delete, such as `delete(id)`, is refused with body-delete-options-invalid

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: updated here — content/docs/automation/hook-bodies.mdx, content/docs/deployment/validating-metadata.mdx; the pages under skills/ already teach `delete({ where: { id } })`

<!-- adr-0087: registered body-delete-options-invalid-refused -->

**BREAKING** accept-set narrowing at the metadata write doors and on the CLI.

- **A body whose `delete` can never delete is refused.** `ctx.api.object(X).delete(options)` takes its options as its one argument and finds the record inside `where`, so `delete(id)`, `delete(id, { … })` and `delete({ id })` name no record, and the engine refuses the call each time it runs. Such a call in an L2 action body (an object's inline `actions[]` included) or an L2 hook body is now `body-delete-options-invalid` at `error`. `os validate`, `os build` and `os lint` report it, the draft verdict answers `publishable: false` with the finding, and a publish of the action, hook or object, or a save that goes live without a draft, is refused `422 INVALID_METADATA`. A draft holding such a body still saves, and its verdict names the fix. Before, those doors accepted the body and the draft verdict read `publishable: true`.
- **Which calls are reported.** A `delete` on a `ctx.api` object handle whose first argument is missing, a record id or an array literal, or is an object literal that has neither `where` nor `multi`, that holds a key which is not a `delete` option with a value that can never be null or undefined, or whose `where` is an object literal with no `id` while `multi` is absent.
- **What reads as a record id.** An id literal, a plain name spelled `id`, `…Id` or `…_id` unless the body binds it to anything that does not read as an id, and a path whose last name is spelled that way (`ctx.recordId`, `row.leave_id`) unless the body puts something else in a member of that name. A path that ends in `id` or `_id` (`row.id`) always reads as one. So `const byId = { where: { id } }; delete(byId)` and `delete(filters.byId)` over `const filters = { byId: { where: { id } } }` are not reported. A whole options object is reported although that call deletes when it is held in a member named `id` or `_id`, in a class field, or in something the body did not build, such as `ctx.input.byId`: rename the member or write the options in the call.
- **Not judged:** any other variable, a loop variable or a parameter included, and an object with a spread, a computed key or a method; `delete({ id, multi: true })`, which the engine refuses when it runs, also when `id` is null.
- **Stored metadata:** a stored action, hook or object with such a body still loads. Its next publish, or save that goes live, is refused until the call is corrected.
- `@objectstack/lint` exports the rule id as `BODY_DELETE_OPTIONS_INVALID`, and `os explain body-delete-options-invalid` answers for it.

| Before (refused now) | After |
|:--|:--|
| `await ctx.api.object('deal').delete(ctx.recordId)` | `await ctx.api.object('deal').delete({ where: { id: ctx.recordId } })` |
| `await ctx.api.object('deal').delete({ id })` | `await ctx.api.object('deal').delete({ where: { id } })` |
| `await ctx.api.object('deal').delete([a, b])` | `await ctx.api.object('deal').delete({ where: { id: { $in: [a, b] } }, multi: true })` |

FROM → TO: `delete(id)` → `delete({ where: { id } })`. Fix: name the record inside `where`; a list of ids, or any other filter, also needs `multi: true`.

`os migrate meta` lists the entry `body-delete-options-invalid-refused`.
