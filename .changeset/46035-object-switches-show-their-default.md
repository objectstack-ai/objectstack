---
'@objectstack/spec': minor
'@objectstack/platform-objects': patch
---

fix(spec,platform-objects): two switches of an object that are on while unset are drawn on in Studio

Clause-②: yes
Metadata-protocol: semantic

Studio drew an object's `pinOverview` and `userActions.exportCsv` off while the key was not set, although the record page pins its overview and Export is offered. The published JSON Schema now says `default: true` for both keys, and Studio draws the unset switch on.

It is a note for tools, not a value: a parse adds nothing, an unset key stays unset in what is saved and published, and every page behaves as before. One press writes `false`; a second press writes `true`, which means the same as unset.

New, Import, Edit, Delete and Change Owner are still drawn off while unset, because what they do then depends on the object. The help lines say so in every language of the form. The help line of `userActions` now lists the `synced` kind, which offers only Export, and the one of `highlightFields` names the cards it drives: the phone cards of a list that declares no columns and of a related list that names none, and the cards of a board that names neither card fields nor columns.
