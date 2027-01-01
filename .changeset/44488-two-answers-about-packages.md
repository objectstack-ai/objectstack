---
'@objectstack/runtime': patch
---

fix(runtime): two answers about packages say what an administrator can really do, and what really changes

Clause-②: no
Metadata-protocol: none

- **Switching off one of two actions that share a name.** `POST /api/v1/actions/_activation/OBJECT/ACTION` still refuses with `409 RESOURCE_CONFLICT`, in the same cases. Its advice was always to give the actions distinct names, also to a person who cannot. It now depends on who owns them. Two apps: the author of one of them changes the name. One is the environment's own: save it under a new name and remove the old one. One is stored in no package while an app ships an action item of that name: nothing changes it while the app is installed, so the app's author has to. Beside an app's action it also says that disabling the whole app stops that action, where Setup → Packages offers Disable.
- **What disabling or deleting a `.custom` package does to access.** `GET /api/v1/security/package-access-census?package=APP.custom` listed permission cells on an object that the `.custom` package itself created as adjustments of the app that stop applying. Those cells go together with the object, so they are now only counted, in `otherAdjustments`, as a cell on a field the package adds already was. A cell on an object of the app stays listed, also where the package extends that object.
