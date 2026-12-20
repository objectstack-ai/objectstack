---
'@object-ui/app-shell': patch
---

fix(studio): the item editor's canvas and inspector keep their 62 / 38 split at every window width

Clause-②: no
Metadata-protocol: none

Studio's item editor now draws its canvas and inspector at 62 % and 38 % of the editor, with floors of 30 % and 22 %, at every window width. Before, these sizes reached the panel library as bare numbers, which it reads as pixels: on a phone-width window the inspector was squeezed to about 127 px and its field labels overprinted.

An inspector width an author dragged earlier is still remembered and restored as a percentage. No prop or metadata changed. Nothing to migrate.
