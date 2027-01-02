---
'@object-ui/app-shell': patch
---

fix(console): an action that calls an endpoint no longer sends an old value nobody entered

Clause-②: no
Metadata-protocol: none

- For an action whose `target` is an address, the console now reads the record once more when the person confirms. A `defaultFromRow` param left as the dialog filled it is sent with the value the record holds then, so a colleague's newer value stays. Renaming an organization no longer puts back a logo somebody else has just changed.
- Every key that was sent is still sent, and what the person entered is sent as entered. A `carryOver` param is sent as the dialog showed it. If the read fails, the request is the one it was before.
- An action without a param filled from the row makes no extra read.
- A `url` param whose stored value has no scheme (`example.com`) now counts as left alone when nobody touched it, also for an action the console writes as an update of the record.
