---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: a save naming no package of an action an app ships inside its object is refused, as the save of its standalone action is

Clause-②: yes (narrowing)
Metadata-protocol: none

**BREAKING** An app may ship an action only inside its object's `actions`. `PUT /api/v1/meta/action/NAME` with no package, for such an action on that object, answered `200` and stored a row that nothing serves or runs: the app's action kept running. It is now refused `403 NOT_OVERRIDABLE`, the code, status and first sentence the save of an action the app ships as an item gets. The rest of the sentence says what works: an action of your own under a new name in a writable package, or switching the app's action off. An action on another object is a key of its own and saves as before.

`GET /api/v1/meta/action/NAME` with no package no longer answers such a stored row while the app is installed: it answers `404`, as the app's address does, because the app's action is not an item of its own. Once the app is uninstalled, the stored row is answered again.

**What to do:** save the action under a new name in a writable package (`?package=ID`), or switch the app's action off (`POST /api/v1/actions/_activation/OBJECT/NAME` with body `{ "enabled": false }`). A script that saved such an action with no package now sees `403`; one that read it back by name now sees `404`.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, public export or metadata schema changes; what narrows is the answer of a package-less REST save and read of an action an installed app ships inside its object, on that key only, and the way on is a new name in a writable package or the activation switch, which no metadata migration can write -->
