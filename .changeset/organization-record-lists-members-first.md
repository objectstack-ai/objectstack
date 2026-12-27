---
"@objectstack/platform-objects": patch
---

fix(platform-objects): on a phone and in the side preview, the organization record opens with Members, Invitations and Teams

Clause-②: no
Metadata-protocol: none

A phone and the side preview draw an organization with one tab per list that points to it, in the order the objects were installed, so Members sat inside "More" behind dozens of unrelated lists. Members, Invitations and Teams now come first, with the columns the desktop page shows. Every other list keeps its tab after them. The desktop page does not change.
