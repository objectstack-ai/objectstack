---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: an action or hook body that hands `update` its fields as the second argument is refused with body-update-fields-as-options

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: updated here — content/docs/automation/hook-bodies.mdx, content/docs/deployment/validating-metadata.mdx; the pages under skills/ already teach `update({ id, … })` and `updateById(id, { … })`

<!-- adr-0087: registered body-update-fields-as-options-refused -->

**BREAKING** accept-set narrowing at the metadata write doors and on the CLI.

- **A body whose `update` can never write is refused.** `ctx.api.object(X).update(data, options)` takes the record to write first and its options second, so `update(id, { stage: 'won' })` hands the engine an option named `stage`, and the engine refuses that call each time it runs. Such a call in an L2 action body (an object's inline `actions[]` included) or an L2 hook body is now `body-update-fields-as-options` at `error`. `os validate`, `os build` and `os lint` report it, the draft verdict answers `publishable: false` with the finding, and a publish of the action, hook or object, or a save that goes live without a draft, is refused `422 INVALID_METADATA`. A draft holding such a body still saves, and its verdict names the fix. Before, those doors accepted the body and the draft verdict read `publishable: true`.
- **Which calls are reported.** A two-argument `update` on a `ctx.api` object handle whose second argument is an object literal with a key that is not an `update` option, when that key's value can never be null or undefined, or when the first argument is a record id and the literal carries neither `where` nor `multi`. A record id is an id literal, a path whose last name is `id`, `…Id` or `…_id` (`ctx.recordId`, `row.id`; what the path holds is not checked), or a plain name spelled that way; a plain name the body binds to an object, or to anything else that does not read as an id, is not one, so `const withId = { id, stage: 'won' }; update(withId, { note })` is not reported. A binding made inside a template literal's `${…}`, by a `with` block, or on the global object in any spelling but `globalThis.NAME` and `this.NAME`, is not seen. A second argument held in a variable, and a literal with a spread, a computed key or a method, are not judged; neither is `update({ id, stage: 'won' }, { note })`, which writes when `note` is null.
- **Stored metadata:** a stored action, hook or object with such a body still loads. Its next publish, or save that goes live, is refused until the call is corrected.
- `@objectstack/lint` exports the rule id as `BODY_UPDATE_FIELDS_AS_OPTIONS`, and `os explain body-update-fields-as-options` answers for it.

| Before (refused now) | After |
|:--|:--|
| `await ctx.api.object('deal').update(ctx.recordId, { stage: 'won' })` | `await ctx.api.object('deal').updateById(ctx.recordId, { stage: 'won' })` |
| `await ctx.api.object('deal').update(id, { stage })` | `await ctx.api.object('deal').update({ id, stage })` |

FROM → TO: `update(id, { …fields })` → `update({ id, …fields })` or `updateById(id, { …fields })`. Fix: move the fields into the first argument with the record's id, or call `updateById`.

`os migrate meta` lists the entry `body-update-fields-as-options-refused`.
