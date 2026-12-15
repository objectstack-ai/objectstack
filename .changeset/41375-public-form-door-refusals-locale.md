---
'@objectstack/rest': patch
'@objectstack/spec': patch
---

fix(rest): a public form's own required, file-field and option refusals answer in the visitor's language

Clause-②: yes (widening)
Metadata-protocol: none

`POST /forms/:slug/submit` refuses a field the form requires but the submission left empty, a value in a file field (an anonymous submission carries no file), and a value outside the options a form entry offers, before anything is written. Those three sentences are now rendered in the visitor's locale, the one the same submission already hands the write (the `Accept-Language` header, then `?locale=`, then the deployment's default), negotiated against the locales the deployment's i18n service holds, as the engine negotiates before it renders the write's own refusals; a deployment's `validation.field.*` translation for that negotiated locale overrides the built-in sentence. A visitor sending `es-MX` to a deployment that holds `es` reads the `es` override, as the write's refusals do. Before, they came back in English on a form whose labels and rule refusals were in the visitor's language.

The submit door now normalises the visitor locale: a tag it cannot use, one that is malformed or longer than 35 characters, reads the deployment's default language, for the door's refusals and the write's alike.

The refusal codes, fields and status are unchanged, and nothing an author writes changes.

The file-field sentence is a new entry of the built-in validation message catalog (`BUILTIN_VALIDATION_MESSAGES`, all four platform locales), `public_form_file_refused`, so a deployment can override it as `validation.field.public_form_file_refused`. Its English wording is unchanged.
