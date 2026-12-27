---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a save naming no package of an action an app ships inside its object is refused, as the save of its standalone action is

Clause-②: no
Metadata-protocol: none

An app may ship an action only inside its object's `actions`. `PUT /api/v1/meta/action/NAME` with no package, for such an action on that object, answered `200` and stored a row that nothing serves or runs: the app's action kept running. It is now refused `403 NOT_OVERRIDABLE`, the code, status and first sentence the save of an action the app ships as an item gets. The rest of the sentence says what works: an action of your own under a new name in a writable package, or switching the app's action off. An action on another object is a key of its own and saves as before.

`GET /api/v1/meta/action/NAME` with no package no longer answers such a stored row while the app is installed: it answers `404`, as the app's address does, because the app's action is not an item of its own. Once the app is uninstalled, the stored row is answered again.
