---
'@objectstack/skills': patch
---

fix(skills): objectstack-query's aggregation and pagination rules no longer carry an unchecked copy of an example they already check

Clause-②: no
Metadata-protocol: none

`rules/aggregation.md` and `rules/pagination.md` of `objectstack-query` each ended in "common mistake" blocks that paired a wrong query with a right one. The right half repeated an example the same file already type-checks, and the pair as a whole was left out of the example check, so an agent could copy it with nothing holding it to the contract. Each mistake is now one or two sentences with the wrong spelling inline, pointing at the checked example above it:

- **`rules/aggregation.md`.** A missing `alias`, `where` on an aggregation alias, and `sum` / `avg` on a non-numeric field. Every fenced example in the file is now type-checked against `@objectstack/spec`.
- **`rules/pagination.md`.** A keyset filter on a field that is not the sort key, a page with no `orderBy`, a large `offset`, and a list query with no `limit`. The `top` / `limit` equivalence is now a type-checked example.

`rules/pagination.md`'s REST pattern also showed a route and a response the platform does not serve (`/api/v1/posts`, answering `data` plus a `pagination` object). It now shows the list route as it is: `GET /api/v1/data/post?limit=20&offset=40&sort=-created_at`, answering `{ object, records, total, hasMore }`, with `total` left out when the request sends `count=false`.

No rule is removed, and both files are shorter. Nothing an author can write changes.
