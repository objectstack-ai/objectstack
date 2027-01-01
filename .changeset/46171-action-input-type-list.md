---
'@object-ui/app-shell': patch
---

Clause-②: no
Metadata-protocol: none

Studio's action designer lists every input type a person can fill in. It listed eight, so an input of type User, which is valid, read "user (not found)".

- Multi-Select, Radio and Checkboxes inputs get the choices editor that Select has, and a Tree input gets the object picker that Lookup has.
- The preview draws each type as the input dialog draws it.
- Formula, Rollup, Auto Number and Vector are not offered, because the dialog has nothing to fill in for them. An input already stored with one of these types shows its name.
