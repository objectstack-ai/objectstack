---
'@objectstack/spec': patch
'@objectstack/core': patch
'@objectstack/rest': patch
'@object-ui/plugin-grid': patch
---

fix(import): the import template can be imported through a saved mapping

Clause-②: yes (widening)
Metadata-protocol: none

The import template writes the header of a required column with a mark, `Code *`. A saved import mapping looks its source columns up by their exact names, so `Code` was not found in the platform's own template. The import door refused every row with "Code is required". In the import wizard the mapping was left out without a word, or, picked by hand, held Next with "no Code column".

- A saved mapping now reads `Code *` as its source `Code` when the file has no column named `Code`. The exact name always wins, and a mapping whose own source ends in ` *` reads that column as before.
- The import wizard matches such a header the same way: it applies the only mapping to a filled template by itself, and a mapping picked by hand no longer holds Next.
- `IMPORT_REQUIRED_HEADER_MARK` in `@objectstack/spec/data` is the one definition of the mark, used by the template, the import door and the wizard.

Nothing to migrate. A mapping whose source names differ from the column labels is still not applied to the template; the wizard matches those columns by itself.
