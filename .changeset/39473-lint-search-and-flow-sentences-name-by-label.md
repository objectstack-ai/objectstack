---
'@objectstack/lint': patch
---

fix(lint): the search warning on a react page list and the flow save warnings name things by the label the admin typed, falling back to the API name

Clause-②: no
Metadata-protocol: none

The search warning a `<ListView searchableFields>` on a react page draws now names the object by its stored label, as the same warning on an object or list view already did: both surfaces run one search check, and the object's label now travels with it. An object with no label, a blank label or a label that is not a plain string (an inline locale map) is still named by its API name; the injected column keeps its API name, since it has no label of its own.

Rule ids, `message`, `hint`, `where`, the `os explain` entries and `os validate` output keep the API names, and the sentence wording is unchanged. Nothing to change in metadata.
