---
'@objectstack/spec': minor
---

fix(book)!: a gated book keeps its claim over the environment's doc of the same name; `?` in an include pattern is refused

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — the published skills teach neither a book group's `include` pattern nor how a book's audience claims a doc; `content/docs/ui/doc-pages.mdx` carries both rules

<!-- adr-0087: registered book-include-question-mark-refused -->

**BREAKING** narrowing of the value a book group's `include` name pattern may hold, and a restored audience claim (ADR-0046 §6.2.1, §6.7).

- A gated book (an `audience` naming a permission set or a capability) keeps its claim over the environment's package-less doc of a name that one of the book's packages (its own, or a group's `package`) also ships, wherever the book would claim that doc if none of its packages shipped the name: the doc stays under that book's audience gate. The prefer-local rule still decides what the book's tree shows (the book's own package's doc of the name, listed once); it no longer decides whose audience gate the environment's doc is under. Books of every other audience claim what their tree shows, as before.
- A doc-name pattern has one wildcard, `*`, which stands for any run of characters (none included); every other character is matched as written. `?` is not part of the pattern grammar and no doc name can hold it, so `BookSchema` now refuses an `include` pattern holding a `?` (`defineStack`, `os validate` / `lint` / `build`, and saving the book through Studio, REST `/meta` or MCP). The published JSON Schema carries the same rule as a `pattern`. A tag include (`{ tag }`) is unchanged.

Fix: write each pattern that held a `?` with `*` (`crm_guide*` matches `crm_guide` and `crm_guides`), or pin each name in the group's `pages` and keep `'...'` there to keep the group's rule members. Stored books are not rewritten or refused at boot; until such a book is next saved, a stored pattern holding a `?` matches no doc, since `?` is matched as written and no doc name holds one; the next save or publish of such a book is refused with the fix named. `os migrate meta --from 18` lists the entry `book-include-question-mark-refused`.
