---
'@objectstack/runtime': patch
---

fix(runtime)!: the action switch sees another owner's action of the same name, and a switched-off action can be switched on again

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes and no stored row is rewritten; what narrows is the activation door's answer for an action name two owners declare, a request with no rewritten form -->

**BREAKING** narrowing of `POST /api/v1/actions/_activation/:object/:action`, for an action name that two owners declare. No setting restores the old answer.

The switch stores one row per action name, so it refuses a name that would stop an action you did not name (`409 RESOURCE_CONFLICT`). It missed some of those actions.

**What is refused now.** FROM `200`, after which both actions answered `409 ACTION_DISABLED`; TO `409 RESOURCE_CONFLICT` naming the objects, with nothing written, when an action of the same name belongs to another owner:

- a package installed on the running server that binds it to another package's object, or to no object;
- a package that a plugin registers during the boot, or the platform, whose packages are registered that way;
- the environment itself, for an action authored there and not shipped by a package.

The same holds for `{ "enabled": true }` on such a name when its row is already on or it has none: FROM `200`, TO the `409`, because there is nothing to switch on.

To switch one of them alone, give the actions distinct names.

**What is answered now.** FROM `409 RESOURCE_CONFLICT`, TO `200`: `{ "enabled": true }` for a name whose stored row is off, also when another package has taken the name since. The row keeps the package it names. The permission checks are unchanged.

Every other answer is as before. One package's action on several of its own objects is not affected: on a self-hosted server `invite_user` and `add_team_member` are still switched off and on together. A customized action still belongs to the package that ships it. If the metadata listing or the stored switch cannot be read, the door answers `503` and writes nothing.
