---
'@objectstack/skills': patch
---

docs(skills): the data skill lists what a read hook's `ctx.input` holds, `ast` and `options`

Clause-②: no
Metadata-protocol: none

`objectstack-data`'s hook reference listed a `beforeFind` / `afterFind` input as `query: { filter, sort, limit, offset }` with `options: { includeCount: true }`. The engine sends neither `query` nor `includeCount`, so a hook written from the listing read `ctx.input.query.filter`, which is `undefined`. The listing now shows what the engine sends: `ast`, the query as a QueryAST (`object`, `where`, `orderBy`, `limit`), and `options`, what the caller passed. It also says that this is what an inline `handler` reads, and that a sandboxed `body` reads only `options.where`: no `ast` and no other key of `options` reaches it.

The `ctx.api` method table spelled the sort key of `find` as `sort`, which the engine refuses with a pointer to `orderBy`; it now says `orderBy`.

The `api.write` row of the capability table no longer lists `updateMany`, `deleteMany` and `upsert`, which no hook or action body can run; the method table already shows the bulk forms that work, `update(fields, { where, multi: true })` and `delete({ where, multi: true })`, and the row points to them.

The file is at the token count it had: the new lines are paid for by four example lines cut from the same listing. Nothing an author can write changes.
