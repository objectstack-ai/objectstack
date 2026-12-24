---
'@objectstack/objectql': patch
'@objectstack/metadata': patch
'@objectstack/metadata-protocol': patch
'@objectstack/runtime': patch
---

fix(objectql)!: a package that ships two actions of one name on different objects serves both, each at its own object

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes; a package that binds one action name to two objects now has both served, and a few requests that name only the shared name have no rewritten form other than naming the object or giving the actions distinct names -->

A package may bind one action name to two objects, or to an object and to none. Those are two actions (ADR-0150 D4), and one of them, the one declared first, was not kept. Now both are served, each at its own object, and each is judged by its own declaration: each is on its own object, in the action lists, in the package's export and, when exposed to AI, among the MCP action tools, and it runs its own body. This holds for a package installed on a running server, one a plugin registers and one in the artifact the server starts from; for the actions a stack lists beside its packages; after a restart, an upgrade and a disable and enable; and beside another owner's action of the name. An upgrade that drops one of the two leaves the other.

**BREAKING** for a package that ships such a pair. Only the second action of a name brings these refusals; a package with one action per name answers as before. No setting restores the old answers.

- **The on/off switch.** `POST /api/v1/actions/_activation/OBJECT/NAME` on a pair bound to two objects, of a package that is installed or that a plugin registers: FROM `200` on the one action that was kept, TO `409 RESOURCE_CONFLICT` on either, with nothing written. One stored row stands for a name in a package (ADR-0126 §4), so it would stop both. Way out: give the two actions distinct names. Where the switch still answers `200`, it turns both off and on together. A name that was already switched off is off for both, and can be switched on again.
- **A customization beside a locked action.** Saving a customization of one of the two, or removing one: FROM `200`, TO `403 ITEM_LOCKED` when the other one carries a `_lock` that forbids the write. A lock is read by the action's name, so naming the package and the object does not help yet (#44622 lifts this). Way out: give the two actions distinct names, or ship the lock on neither.
- **MCP `run_action` with the name alone**, for a package that is installed or that a plugin registers: FROM running the one action that was kept, TO a refusal that lists the objects and asks for `objectName`. Way out: pass `objectName`, as the refusal says. The answer already was this for a package in the artifact the server starts from.
- **An action bound to an object that no package registers**, declared before the other one of its name: FROM a server that starts without that action, TO `422 INVALID_METADATA` naming the action and the object at the start. An install of such a package was refused already, and so was the start when the action was declared last. Way out: correct `objectName`, remove the action, or load the package that registers the object.
- **An action of a switched-off package, on a host without the metadata protocol.** A call to one of the two while the package is disabled: FROM `200` where that host kept the action, TO `404` on both. A host with the protocol already answered `404`. Way out: enable the package.
- **The environment's own action of the same name, beside such a switched-off package, on a host without the metadata protocol.** A call to an action the environment wrote itself, on any object, that only the metadata service holds and the registry does not: FROM `200`, TO `404` while the package is disabled. The stored action names no package, so that host cannot tell it from a customization of one of the two. Way out: enable or uninstall the package, or give the environment's action another name.

What else answers differently:

- **A read by name alone** (`GET /api/v1/meta/action/NAME`) still answers one action: the one bound to no object when the package ships one, else the one declared last. Before, it was always the one declared last.
- **A customization** the environment saves on one of the two stands over that one only. It runs on its own object, and the other keeps running the package's body. An environment stores one customization of an action name per package, so a second one, saved for the other of the two, replaces the first. For a package in the artifact the server starts from, the export still leaves out the action that is customized.
- **An action on an object whose package was uninstalled** is found on its own route, also when its package ships a second action of the name.
- **An action of the same name that the environment wrote itself**, saved before the package was installed: where the package's own action of that name was the one that was not kept, the environment's ran on the package's object. The package's action runs there now, as it does for a package with one action of the name.
- **`SchemaRegistry.getPackageOwnActions(name, packageId)`** (`@objectstack/objectql`) is new: every action a package itself registered under a name, one per object. `getArtifactItem` and `getPackageScopedItem` see no object and answer one of them. `SchemaRegistry.registerItem` takes a new optional `run`, the slots one run of registrations outside a package's body has written.
