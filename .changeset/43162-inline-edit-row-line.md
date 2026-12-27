---
'@object-ui/plugin-detail': patch
---

fix(plugin-detail): in a record's edit state, a checkbox and the Upload button line up with the inputs beside them

Clause-②: no
Metadata-protocol: none

A switch, a checkbox and the one-button upload control of a file field are shorter than the 40 px text inputs of their row, and they sat at the top of the row. The inline editor now draws them in a box as tall as that input with the control centred in it, so the controls of one row share one middle line. The highlights strip at the top of the record now draws an empty file field as that same one Upload button, as the record sections do, instead of the full drop area. The full drop area elsewhere is unchanged. Nothing an author can write changes.
