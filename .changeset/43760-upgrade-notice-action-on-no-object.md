---
'@objectstack/plugin-security': patch
---

fix(plugin-security): the upgrade notice also names a switched-off action that shares its name with an action on no object

Clause-②: no
Metadata-protocol: none

One switch turns off every action of the same name. After an upgrade, the notice to the administrator lists each switched-off action name that is in use in more than one place, but it looked at objects only. A name used on one object and by an action that belongs to no object was left out, so nobody was told that the one switch had turned both off.

The notice now lists such a name and says that an action that belongs to no object uses it too, in all eleven languages. It also says that one of the actions cannot be switched off alone until their names differ. An action of a disabled package, or one that calls another site from the browser, is no longer counted, because the switch is not what stops it.

A notice about names shared by objects alone is not sent again. Nothing to migrate.
