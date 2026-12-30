---
'@objectstack/objectql': patch
---

fix(objectql): a company source whose object is not loaded is passed over, and no longer stops `os migrate owning-companies`

Clause-②: no
Metadata-protocol: none

An object can take the company of its records from a linked record (`owningCompany.inheritFrom`). Where that link points to an object that is not loaded, such as one of a plugin installed by `os plugin install`, and a record has a value in it:

- **`os migrate owning-companies`** stopped with `Cannot read properties of undefined (reading 'name')`, with and without `--apply`. It now goes on: the next source in the list decides, or the owner, as for a source that has no company. The answer names each such link, in the text and in `report.notes` under `--json`, because with `--apply` that company stays on the record. Run without `--apply` first and read that line.
- **Creating such a record** failed with the same error. It is now created, and gets its company the same way.
