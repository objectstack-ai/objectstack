---
"@objectstack/cli": patch
---

fix(cli): `os validate` finds in a syncable package what a server's publish would refuse

Clause-②: no
Metadata-protocol: none

`os validate` said "can be synced" for files that no push could publish: it held them to `defineStack` alone. It now also runs the rules that the server runs at publish, with no server and no key, and names each finding by file and line. It finds:

- a lookup to an object that does not exist, and an object without a `sharingModel`
- a list view column or a dataset measure that names no field, and a report row that its dataset does not declare
- a hook or action script, a flow condition or the code of an html page that does not parse

A lookup to an object of another package is refused until the manifest names that package in `dependencies`, as the server refuses it. `os push` and `os pull` are unchanged.
