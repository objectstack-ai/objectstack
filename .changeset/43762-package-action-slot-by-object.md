---
'@objectstack/objectql': patch
'@objectstack/metadata': patch
'@objectstack/metadata-protocol': patch
'@objectstack/runtime': patch
---

fix(objectql): a package that ships two actions of one name on different objects serves both, each at its own object

Clause-②: yes
Metadata-protocol: none

A package may bind one action name to two objects, or to an object and to none. Those are two actions (ADR-0150 D4), and one of them, the one declared first, was not kept. Now both are kept: each is on its own object, in the action lists, in the package's export and, when exposed to AI, among the MCP action tools; it runs its own body and is judged by its own declaration. This holds for a package installed on a running server, one a plugin registers and one in the artifact the server starts from, and after a restart, an upgrade and a disable and enable. An upgrade that drops one of the two leaves the other.

- **A read by name alone** (`GET /api/v1/meta/action/NAME`) still answers one action: the one bound to no object when the package ships one, else the one declared last. Before, it was always the one declared last.
- **A customization** the environment saves on one of the two stands over that one only. It runs on its own object, and the other keeps running the package's body. For a package in the artifact the server starts from, the export still leaves out the action that is customized.
- **An action on an object whose package was uninstalled** is found on its own route, also when its package ships a second action of the name.
- **The on/off switch** has one row for the name in a package (ADR-0126 §4), so it stands for both actions. For an installed package that binds the name to two objects, `POST /api/v1/actions/_activation/OBJECT/NAME` with `enabled: false` now answers `409 RESOURCE_CONFLICT` on either object; the one action that was kept could be switched off before. Where it answers `200`, it turns both off and on together. A name that was already switched off is off for both, and can be switched on again. To switch the two separately, give them different names.
- **`SchemaRegistry.getPackageOwnActions(name, packageId)`** (`@objectstack/objectql`) is new: every action a package itself registered under a name, one per object. `getArtifactItem` and `getPackageScopedItem` see no object and answer one of them.
