---
'@objectstack/metadata-protocol': patch
'@objectstack/objectql': patch
---

fix(objectql,metadata-protocol): an environment's own action keeps working beside an installed package's action of the same name

Clause-②: yes
Metadata-protocol: none

An action is identified by the object it is on and its name, and an action on no object is an item of its own. An environment can hold an action stored with no package, and a package installed later can ship an action of the same name. Two things were wrong.

**On different objects, or where one of the two is on no object**, the package's action hid the environment's:

- The action list now holds both. It held the package's alone, and nothing while the package was disabled.
- `POST /api/v1/actions/<object>/<name>` on the environment's own object (or `global`) now runs the environment's action. It answered `404`, or ran the package's body there.
- `GET /api/v1/meta/action/<name>` with no package now answers the environment's action, as it does for every other type. It answered the package's, or `404`. `GET /api/v1/meta/action/_env/<name>` now answers it too. To read the package's, name the package: `?package=<package id>`.
- The served object keeps the package's button beside the environment's.
- The switch that turns an action off (`POST /api/v1/actions/_activation/<object>/<name>`) turns off every action of a name at once. For such a pair it now refuses with `409 RESOURCE_CONFLICT`, naming both objects, as it already did for two packages. It used to answer `200` and stop the environment's action too.
- A read that names a package which is no longer installed (`?package=<package id>`) now answers `409` for such a pair whatever happened before the uninstall. After a metadata re-read it used to answer the environment's action.

**On the same object, or both on no object**, the package's action is the one that runs, and the stored one is not served. The install did this, but a restart gave the call back to the stored action: on a self-hosted server for good, on any other server until the first action list read. A restart now gives what the install gave. While the package is disabled, a call there answers `404`. For two actions on one object it used to run the disabled package's code on a self-hosted server, and the stored action after a restart. Uninstall the package and the stored action works again.

An action's required permissions are checked as before. Nothing stored changes and there is nothing to migrate. An action name that is already switched off stays off, on both objects, until it is switched on again, which the switch still allows.
