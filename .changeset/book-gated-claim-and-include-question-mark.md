---
'@objectstack/spec': minor
---

fix(book)!: a gated book keeps its claim over the environment's doc of the same name; `?` in an include pattern is refused

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — the published skills teach neither a book group's `include` pattern nor how a book's audience claims a doc; `content/docs/ui/doc-pages.mdx` carries both rules

<!-- adr-0087: registered book-include-question-mark-refused -->

**BREAKING** narrowing of the value a book group's `include` name pattern may hold, and a restored audience claim (ADR-0046 §6.2.1, §6.7).

- A gated book (an `audience` naming a permission set or a capability) keeps its claim over the environment's package-less doc of a name that one of the book's packages (its own, or a group's `package`) also ships, wherever the book claims that doc with the prefer-local rule off. That claim counts as any other: a doc several gated books claim reads as the union of their gates. Wherever the book, placed over the docs without its packages' docs of that name, reaches the environment's doc (a group scoped to the package, by rule or by pin, or a package book's own scope), the doc is also read under the book's gate, and that reading only restricts. A doc identity the corpus does not hold is admitted only where the books' trees alone admit both its name and that doc as well. No verdict is wider than both the books' trees alone and 19.0.0: wherever a verdict is wider than the trees alone give, it is the 19.0.0 verdict. The prefer-local rule still decides what the book's tree shows (the book's own package's doc of the name, listed once). Books of every other audience claim what their tree shows, as before. `resolveDocAudiences` reads a name the way the reader's `name()` does, over both readings, so `docAudienceAllows` over its list never admits a caller `name()` refuses. Where a name's verdict is the AND of two different gates (the two readings each admit only by a gate the other's list does not hold), no single audience list expresses it, and `resolveDocAudiences` refuses (throws) for that corpus rather than list a wider verdict; `resolveDocAudienceReader(...).name()` answers it. Read verdicts through `resolveDocAudienceReader`, not the exported map.
- A doc-name pattern has one wildcard, `*`, which stands for any run of characters (none included); every other character is matched as written. `?` is not part of the pattern grammar and is refused at publish: `defineStack`, `os validate` / `lint` / `build`, and saving the book through Studio, REST `/meta` or MCP. A built artifact holding such a pattern still loads, with a finding (the rule joins `AT_REST_TOLERATED_RULES`). A tag include (`{ tag }`) is unchanged.

Fix: write each pattern that held a `?` with `*` (`crm_guide*` matches `crm_guide` and `crm_guides`), or pin each name in the group's `pages` and keep `'...'` there to keep the group's rule members. Stored and published books still load; the next save or publish of such a book is refused with the fix named. `os migrate meta --from 18` lists the entry `book-include-question-mark-refused`.
