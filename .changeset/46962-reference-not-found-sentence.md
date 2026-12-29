---
"@objectstack/spec": patch
---

fix(spec): the refusal of a reference no longer says that the record does not exist

Clause-②: no
Metadata-protocol: none

A write that names a record its caller cannot read is refused exactly like one that names a record that exists nowhere, so that the answer does not tell the two apart. The sentence they share said that no such record exists. A member who created a `sys_attachment` through the data API for a file they had just uploaded was therefore told that the file did not exist.

- FROM: `File: no sys_file record has id "…"`
- TO: `File: no sys_file record that you have permission to read has id "…"`

It changes in all four locales, for every `lookup`, `master_detail`, `user` and `tree` field. The two cases still give one identical answer, and the status (400), `VALIDATION_FAILED` and `reference_not_found` are unchanged. Code that matches the old sentence should branch on `fields[].code` instead.
