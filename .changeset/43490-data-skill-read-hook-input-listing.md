---
'@objectstack/skills': patch
---

docs(skills): the data skill lists what a read hook's `ctx.input` holds, `ast` and `options`

Clause-②: no
Metadata-protocol: none

`objectstack-data`'s hook reference listed a `beforeFind` / `afterFind` input as `query: { filter, sort, limit, offset }` with `options: { includeCount: true }`. The engine sends neither `query` nor `includeCount`, so a hook written from the listing read `ctx.input.query.filter`, which is `undefined`. The listing now shows what the engine sends: `ast`, the query as a QueryAST (`object`, `where`, `orderBy`, `limit`), and `options`, what the caller passed. It also says that this is what an inline `handler` reads and that a sandboxed `body` gets no `ast`.

The `ctx.api` method table spelled the sort key of `find` as `sort`, which the engine refuses with a pointer to `orderBy`; it now says `orderBy`.

The file is the size it was: the new lines are paid for by three example lines cut from the same listing. Nothing an author can write changes.
