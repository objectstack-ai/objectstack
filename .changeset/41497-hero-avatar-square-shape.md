---
'@object-ui/types': minor
'@object-ui/app-shell': minor
---

feat(ui): `hero`'s avatar can be a square with rounded corners, so a logo keeps its corners

Clause-②: yes (widening)
Metadata-protocol: added

`hero`'s `avatar` takes an optional `shape`: `'circle'`, or `'square'` for a square with rounded corners, the shape the organization pages draw a logo in. The picture and the name's letter both take it. Before, the avatar was always a circle, so a square logo had its corners cut off.

An avatar that declares no `shape` is a circle, as before. `avatar-stack` items stay circles and refuse the key.
