---
'@objectstack/skills': patch
---

docs(skills): the data skill says delete follows the record owner on `public_read_write` too

Clause-②: no
Metadata-protocol: none

`skills/objectstack-data/rules/security.md` still said `allowDelete` removes only rows the caller created and that neither `writeScope: 'org'` nor Modify All widens a delete on a `public_read_write` object. On an object with an owner field that is no longer what runs: delete follows the record's owner on `private`, `public_read` and `public_read_write` alike, a write depth above the owner or Modify All widens it, and a creator who no longer owns the row cannot delete it. The bullet now says so, keeps the creator rule for an object with no owner field (where an authored `delete` policy still widens), and says a `controlled_by_parent` detail needs, by default, edit on its master row however it is deleted. The Three axes gloss loses its `public_read_write` exception, and the eval case for this bullet expects the owner rule.

The rewrite replaces the old sentences; the file goes from 19868 to 19861 bytes.
