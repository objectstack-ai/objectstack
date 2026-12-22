---
'@objectstack/runtime': patch
---

fix(runtime)!: the action switch sees an installed package's action of the same name, and refuses instead of switching both

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes and no stored row is rewritten; what narrows is the activation door's answer for an action name two objects declare, a request with no rewritten form -->

**BREAKING** narrowing of `POST /api/v1/actions/_activation/:object/:action`, for an action name that two objects declare. No switch restores the old answer.

The switch stores one row per action name, so it refuses a name two objects declare (`409 RESOURCE_CONFLICT`). It did not see an action that a package installed on the running server binds to another package's object, or to no object. Now it counts every action the server serves:

- FROM `200` and one row, after which both actions answered `409 ACTION_DISABLED`; TO `409 RESOURCE_CONFLICT` naming both objects, in both directions, with nothing written. Give the two actions distinct names, or disable the package you do not need, then switch.
- An action of a **disabled** package no longer counts: FROM `409` where the package binds it to its own object (or was part of the booted app), TO `200`. The stored choice is by name, so it applies to that package's action as well once the package is enabled again; the switch then answers `409`.
- A row that already switches such a pair off stays in force. To switch the pair on again, disable one of the two packages (or uninstall it), switch the action on, then enable the package.

A name one object declares, and a pair in packages the server booted with, answer as before.
