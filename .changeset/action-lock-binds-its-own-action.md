---
'@objectstack/metadata-protocol': patch
---

A `_lock` on one of two same-named actions binds that action only.

Clause-②: no
Metadata-protocol: none

An app may ship two actions of one name, on two objects, or on an object and on none. Before, a `_lock` on one of them also refused every customization of the other with `403 ITEM_LOCKED`, and reads reported the lock on both.

Now a save, a publish, a rollback and a delete are held to the lock of the action they touch, and the by-name read, the layered read, the list and the diagnostics report each action's own lock.

The locked action stays closed. A write that does not say which action it means, or that would replace a stored customization of the locked action, is still refused. An app that ships one action of a name, and every other metadata type, answers as before.
