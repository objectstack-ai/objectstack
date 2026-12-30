---
'@objectstack/objectql': patch
'@objectstack/spec': patch
'@objectstack/runtime': patch
'@object-ui/app-shell': patch
---

fix(objectql)!: a write refuses a color that is not a hex color, and a vector of another length than its field declares

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, export or stored shape changes, and no stored row is read or rewritten by an upgrade. What narrows is the accept set of a record write: the value of a `color` field, and the number of entries in a `vector` field that declares `dimensions`. -->

**BREAKING** accept-set narrowing of every write of a record: create, update, batch, import, seed, hook and flow. Both answer `400 VALIDATION_FAILED` with a sentence that names the field and the right form, as `email`, `url` and `date` fields do. No switch restores the old behaviour. It ships as `patch` because it is not a metadata-protocol change.

- **A `color` field** takes `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`, in either case, stored as written: the rule the Setup settings already use. FROM: `"red"`. TO: `"#ff0000"`. Any other text is `invalid_format`; a number, a list or an object is `invalid_type`. A hex value without its `#`, or with spaces around it, is refused too.
- **A `vector` field that declares `dimensions`** takes a list of exactly that many numbers. FROM: 4 numbers in a field of `dimensions: 1536`. TO: the 1536 numbers of the embedding, or the `dimensions` the field really has. Another length, an empty list included, is `invalid_shape`, with `{ dimensions, actual }` in `constraint`. A vector field without `dimensions` takes any length, as before.
- **Unchanged:** only a value being written is judged. A stored row keeps the value it has, is read as before, and still takes an edit of another field through the API. An empty value is accepted as before. A restore from the recycle bin puts a record back as it stood.
- **A stored bad value is not repaired by itself.** The Console's edit form shows the stored text as it is and asks for a hex color before it saves the record, as it already did; in-place editing of another field saves. Cloning a record is a create, so a stored bad value is refused there until the clone names a good one, as a stored bad e-mail address is. The undo of an import that had replaced a bad value cannot write that value back either: the record keeps what was imported, and the undo names it as not restored.
- **Seeds and defaults:** `os validate` and `os build` name a seed record with such a value, and a create that takes a field's `defaultValue` is refused when the default is no hex color.

Fix: send the hex form of the color, and a vector of the declared length. An integration that sends color names maps them to hex first.

`@objectstack/spec`: the two sentences, in English, Chinese, Japanese and Spanish. A deployment can override them as `validation.field.invalid_color` and `validation.field.invalid_vector_length`.

`@objectstack/runtime`: the table of field-level codes lists the two the record validator now writes. Nothing it does changes.

`@object-ui/app-shell`: the example request in Studio's API tab shows a hex color, and leaves out a vector too long to write out instead of showing 3 numbers.
