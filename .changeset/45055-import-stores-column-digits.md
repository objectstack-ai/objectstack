---
'@objectstack/service-datasource': patch
'@objectstack/spec': patch
'@object-ui/app-shell': patch
---

feat(service-datasource)!: an import stores the digits its columns declare

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill teaches what an import stores; `content/docs/data-modeling/external-datasources.mdx` carries the rule and is updated here

**BREAKING** Importing an external table now stores each number column's declared digits on the field: `numeric(12,2)` becomes `precision: 12, scale: 2`, and an integer column gets `scale: 0`. A write into a writable imported table with more digits than that is refused instead of silently rounded by the source. Before, PostgreSQL and MySQL stored 19.995 as 20 and the write answered as saved.

Who meets it: a flow, form, integration or sync that writes a computed amount, such as a price times a rate, into a table imported **with writes allowed**. It begins to fail after the table is **next imported**; an object that is not imported again stays as it is, and a read-only one takes no writes, so nothing begins to fail there. The answer is `400 VALIDATION_FAILED` with `max_scale` ("Amount must have at most 2 decimal places (got 3)") or `max_precision` ("Amount must have at most 12 digits in total, counting 2 decimal places (got 13)"), and nothing is stored.

Fix: round where the value is computed, to the places the column keeps.

- FROM `amount: { dialect: 'cel', source: 'price * 0.15' }`
- TO `amount: { dialect: 'cel', source: 'round(price * 0.15 * 100.0) / 100.0' }`, or `round(price * 0.15)` for a whole-number column

What else to know:

- The import that brings the limits says so: its `review` names every field that takes fewer digits than before. Studio shows these notes in the import window and in the results of "Import selected".
- Whole-number columns take whole numbers only. This includes a bare `numeric` on MySQL, which MySQL itself stores as `decimal(10,0)`.
- SQLite does not round, so there a write is refused that SQLite would have kept, and older rows can hold longer values. They still open, and editing another field in a form still saves, because a form sends only what changed. A write that sends the long value back is refused until it is rounded, even unchanged: an integration that sends whole records, or a form saved with nothing changed.
- Every import changes how its numbers are shown, a read-only one too. Lists show the declared places: 12.3 reads 12.30, and a longer value kept by SQLite reads rounded (4.5 in a whole-number column reads 5). A whole-number column loses its thousands separators, 1,234,567 reads 1234567, unless the field sets `useGrouping: true`, which the next import resets.
- A column whose digits a field cannot declare, a negative scale or one above 100, still gets no limit. The draft's and the import's `review` now say so. On Oracle, a `NUMBER` with a negative scale is read as a whole-number column instead: its field takes whole numbers only, Oracle may still round them to tens or hundreds, and no note is made.
- An imported whole-number column can now be the `watermark.field` of a pull, which needs a field with `scale: 0`.
- A drafted definition (`os datasource introspect`, Studio's generated source) is as before: it reports the digits beside the fields and does not write them, apart from the note above.

<!-- adr-0087: registered imported-columns-keep-their-declared-digits -->
