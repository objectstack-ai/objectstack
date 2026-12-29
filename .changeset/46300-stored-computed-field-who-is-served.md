---
'@objectstack/skills': patch
---

docs(skills): objectstack-data says who is served a stored computed field that reads a related record

Clause-②: no
Metadata-protocol: none

An agent asked to copy a customer's credit limit onto the order was told that the copy goes stale, and not who can read it. `rules/relationships.md` § Computed column now says so:

- **The engine computes the field with the platform's rights, whoever saves.**
- **A reader who may not read a field it reads is not served it, but is served a snapshot of that field.** Only a computed field follows what it reads; a snapshot is a plain field that a flow fills.
- **A related record that is not shared with a reader hides neither.** Set `readable: false` on the field in each permission set that must not see it.

The build warning that names such a field, `stored-expression-cross-record-input`, is unchanged. The file does not grow: repeated examples in § Roll-up Summaries are cut, and no rule is removed.
