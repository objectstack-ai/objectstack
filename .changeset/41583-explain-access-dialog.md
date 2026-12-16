---
'@objectstack/spec': minor
'@objectstack/plugin-security': patch
'@object-ui/app-shell': patch
---

feat(setup): "Check if someone can access" answers in plain words, and explain reports three read-only fields it already computes

Clause-②: yes (widening)
Metadata-protocol: added

Setup's Access Overview now opens its own dialog for "Check if someone can access" instead of Studio's explain drawer. Pick a person, an object (by its label, grouped under its app), an operation (view, create, edit or delete) and optionally one record. The dialog says whether they can, which position and permission set the access comes from (or that it is a personal exception), and which records it reaches. When the answer is no, it says why. It shows no API name, no ADR id and no OWD jargon, in English or Chinese. Studio's explain drawer is unchanged.

The dialog reads three new optional, read-only output fields on the explain response (`POST /api/v1/security/explain`). Each reports a value the engine already computed. No authorization path, no `allowed` verdict and no existing field changes:

- `layers[].contributors[].source` on the `object_crud` and `vama_bypass` layers: `{ kind: 'position' | 'direct' | 'baseline' | 'external_baseline', position? }`. This is the channel the `via` string names, as structure, and it appears only where the engine established that channel. It is left out when the user's direct grants were not read (they could not be read, or the caller is an agent, guest or system principal whose context carries no split), when the position definitions could not be read, and when no channel the engine reads names the set (`via` is the bare `resolved`).
- `layers[].scope` on the `depth` layer: the effective record depth (`own` … `org`). It is present when the depth axis applies and the depth is one of the five canonical values.
- `layers[].owd` on the `owd_baseline` layer: `{ model, effect }`. `model` is the declared org-wide default, or `null` when the object declares none. `effect` is the baseline this principal meets for this operation.

On the Access Overview page, a "View by position" entry whose label two positions share now names where each comes from. While the sidebar is collapsed, its expand button sits on the title row and no longer covers the title.
