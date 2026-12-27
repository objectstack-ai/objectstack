---
'@objectstack/plugin-security': patch
---

fix(plugin-security): the upgrade notice no longer calls a switched-off action or flow you wrote yourself a leftover

Clause-②: no
Metadata-protocol: none

After each start, the upgrade notice lists the switches that cover nothing any more. It also listed a switched-off action that belongs to no object, or a switched-off flow, when you wrote the item yourself in this environment or in your own customization package. The item is there and the switch does keep it off, so that advice was wrong.

- An action or flow you wrote counts as in use, whether it stands alone, in your own package, or in a package that is disabled for now. An action on an object was already counted, except while its package was disabled; now it is counted then too.
- A switch whose package was uninstalled is still listed, in the same words. A notice whose findings stay the same is not sent again.
