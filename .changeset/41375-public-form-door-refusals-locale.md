---
'@objectstack/rest': patch
---

fix(rest): a public form's own required and option refusals answer in the visitor's language

Clause-②: no
Metadata-protocol: none

`POST /forms/:slug/submit` refuses a field the form requires but the submission left empty, and a value outside the options a form entry offers, before anything is written. Those two sentences are now rendered in the visitor's locale, the one the same submission already hands the write (the `Accept-Language` header, then `?locale=`, then the deployment's default), with a deployment's `validation.field.*` translation as the override, as the engine renders the same codes. Before, they came back in English on a form whose labels and rule refusals were in the visitor's language.

The refusal codes, fields and status are unchanged, and nothing an author writes changes. The refusal of a file in a file field on an anonymous form still answers in English.
