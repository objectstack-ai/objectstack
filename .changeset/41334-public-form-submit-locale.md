---
'@objectstack/rest': patch
---

fix(rest): a public form's submission is refused in the visitor's language

Clause-②: no
Metadata-protocol: none

`POST /forms/:slug/submit` now hands the visitor's locale to the write, read the way `GET /forms/:slug` already reads it: the `Accept-Language` header, then `?locale=`, then the deployment's default locale. A validation rule whose message a package translates (`objects.OBJECT._validations.RULE.message`) is therefore refused in the visitor's language at the public form, as the record door already refuses it for a signed-in caller. Before, the refusal came back in the source language on a form whose labels were all in the visitor's.

Nothing an author writes changes, and the submission is judged and written as before.
