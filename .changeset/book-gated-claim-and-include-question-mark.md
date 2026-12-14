---
'@objectstack/spec': minor
---

fix(book)!: a gated book keeps its claim over the environment's doc of the same name; `?` in an include pattern is refused

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — the published skills teach neither a book group's `include` pattern nor how a book's audience claims a doc; `content/docs/ui/doc-pages.mdx` carries both rules

<!-- adr-0087: registered book-include-question-mark-refused -->

**BREAKING** narrowing of the value a book group's `include` name pattern may hold, and a restored audience claim (ADR-0046 §6.2.1, §6.7).

- A gated book (an `audience` naming a permission set or a capability) also claims the environment's package-less doc of a name that one of the book's packages (its own, or a group's `package`) ships, wherever the book, placed over the docs without its packages' docs of that name, would claim it. That claim only narrows: every verdict reads the claims with it and the claims of the books' trees alone, and admits a caller only where both do. The prefer-local rule still decides what the book's tree shows (the book's own package's doc of the name, listed once). Books of every other audience claim what their tree shows, as before.
- A doc-name pattern has one wildcard, `*`, which stands for any run of characters (none included); every other character is matched as written. `?` is not part of the pattern grammar and is refused at publish: `defineStack`, `os validate` / `lint` / `build`, and saving the book through Studio, REST `/meta` or MCP. A built artifact holding such a pattern still loads, with a finding (the rule joins `AT_REST_TOLERATED_RULES`). A tag include (`{ tag }`) is unchanged.

Fix: write each pattern that held a `?` with `*` (`crm_guide*` matches `crm_guide` and `crm_guides`), or pin each name in the group's `pages` and keep `'...'` there to keep the group's rule members. Stored and published books still load; the next save or publish of such a book is refused with the fix named. `os migrate meta --from 18` lists the entry `book-include-question-mark-refused`.
