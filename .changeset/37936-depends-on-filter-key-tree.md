---
'@objectstack/lint': minor
'@objectstack/spec': patch
---

fix(lint)!: a tree field's `dependsOn` filter key is judged like a lookup's

Clause-②: no (narrowing)
Metadata-protocol: narrowed

An import scopes a reference cell by the field's `dependsOn` entries on `lookup`, `master_detail`, `user` and `tree` fields, the spec's reference types (`REFERENCE_VALUE_TYPES`, `@objectstack/spec/data`). Rule `object-field-ref-unknown` judged the filter half of a `dependsOn` entry (`param`, or the bare name) only on `lookup`, `master_detail` and `user`, so on a `tree` field a filter key that names no field, or names a field computed on read such as a `formula`, published clean and every import of the column failed its lookup. The rule now judges that position on all four types, reading the set from `@objectstack/spec/data` rather than restating it, so a tree field's filter key is refused at `error` on `os validate` and at the runtime publish gate, against the object that declares the tree. A tree field that names no `reference` is judged against its own object too, the self-reference the registry stamps on it, so the runtime publish gate refuses it on the raw body it receives. `lookupColumns` and `lookupFilters` are still judged only on the three picker types.

To fix a refused entry, point `param` at a stored field of the object that declares the tree, written as `{ field: 'this_record_field', param: 'stored_field' }`, fix the misspelt name, or drop the entry.

The `dependsOn` description in `@objectstack/spec` now names every reference type it scopes, and the ADR-0087 ledger gains the semantic entry `lookup-depends-on-param-computed-field-refused-on-tree`.

<!-- adr-0087: registered lookup-depends-on-param-computed-field-refused-on-tree -->
