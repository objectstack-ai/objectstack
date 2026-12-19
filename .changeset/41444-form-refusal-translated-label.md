---
'@objectstack/rest': patch
'@objectstack/service-storage': patch
'@objectstack/spec': patch
---

fix(rest,service-storage): a public form's refusals name the field by the label the visitor's form shows

Clause-②: yes (widening)
Metadata-protocol: none

The public form submit door (`POST /forms/:slug/submit`) refuses a missing required field, a value in a file field and a value outside an entry's `options` subset before anything is written, in the visitor's language. The field inside those sentences was still its authored label, so a visitor on a translated form read a sentence that mixed two languages (「Receipt不能在这里上传文件…」) while the form itself showed the translated label. The door now names each field by the label the form's `GET /forms/:slug` serves the same visitor: the label translated for the visitor's locale from the app's translation bundle, else the authored label, else the field name. With no translated label in the bundle, the sentence is unchanged.

The storage service's refusal of a file in an anonymous write (any anonymous write door, wire code `invalid_value`) was a hard-coded English sentence. It is now worded by the validation message catalog under the new key `anonymous_write_file_refused`, in the caller's locale (`en`, `zh-CN`, `ja-JP`, `es-ES`), and names the field by its label translated for that locale from the deployment's translation bundle, else the authored label, else the field name; a deployment can override it at `validation.field.anonymous_write_file_refused`. With no locale on the write, the English sentence is unchanged.
