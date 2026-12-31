---
"@objectstack/cli": patch
---

fix(cli): a mistyped field helper or field type is answered with its file, its line and the right name

`Field.txet(…)` in an object file made every command that loads the config say `Field2.txet is not a function`: no file, no line, and a name the author never wrote. It now says `src/objects/company.object.ts:35:19 · Field.txet is not a function. Did you mean 'Field.text'?`.

`type: 'selcet'` on a field pointed at the object that holds the field and listed every type. It now points at the `type` and says `Unknown field type 'selcet'. Did you mean 'select'?`, with the list of types after it.

Only the words change. What was refused is still refused, with the same exit code.

Clause-②: no
Metadata-protocol: none
