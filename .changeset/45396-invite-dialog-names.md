---
'@object-ui/app-shell': patch
---

fix(app-shell): the Members page's invite dialog calls business units and positions by name

Clause-②: no
Metadata-protocol: none

The dialog listed business units by their record id and positions by their machine name. It now shows their names, as Setup's Invite User does, with the units in the order of their names. Where a name cannot be read, the id or the machine name still shows.

On a phone, with many positions to choose from, the dialog grew taller than the screen and cut off its title and its Cancel button. Now only its fields scroll.
