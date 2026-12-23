---
'@object-ui/app-shell': patch
---

fix(console): a permission-set or position save that the publish refuses no longer shows a "Saved" toast

Clause-②: no
Metadata-protocol: none

Setup saves a permission set or a position in two writes: the draft, then its publish. The draft save's answer can carry the authoring check's advisory findings. The console used to toast them as "Saved — the authoring check raised N advisory finding(s)" as soon as the draft returned, before the publish had answered. When the publish was then refused, the toast said "Saved" over the dialog's own "Not saved", and on a phone it covered the dialog's message.

These saves now hold the draft's advisory toast until the publish answers. If the publish lands, the findings are shown under "Published — …", leaving out any the publish already announced. If the publish is refused, they are dropped, and the dialog's refusal is the only message. Other editors are unchanged.
