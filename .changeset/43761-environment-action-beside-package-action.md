---
'@objectstack/metadata-protocol': patch
'@objectstack/objectql': patch
---

fix(objectql,metadata-protocol)!: an environment's own action keeps working beside an installed package's action of the same name

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes and no stored row is rewritten; what narrows is which of two actions of one name a request reaches, a request with no rewritten form in stored metadata -->

An action is identified by the object it is on and its name, and an action on no object is an item of its own. An environment can hold an action stored with no package, and a package installed later can ship an action of the same name. The action served on an object, its declaration and its body are now one item's, in every state of the package.

**BREAKING** narrowing of some requests that reach such a pair. An environment with no stored action of a packaged name is not affected. No setting restores the old answers.

**On different objects, or where one of the two is on no object**, these are two actions, and the environment keeps its own. The action list holds both; it held the package's alone, and nothing while the package was disabled. `POST /api/v1/actions/<object>/<name>` on the environment's own object (or `global`) runs the environment's action; it answered `404`, or ran the package's there. The served object keeps the package's button beside the environment's. What narrows:

- The switch, `POST /api/v1/actions/_activation/<object>/<name>`, stores one row per name. FROM `200`, which switched both actions, TO `409 RESOURCE_CONFLICT` naming both objects, with nothing written. It already refused on a self-hosted server when the environment's action was on another object and no metadata re-read had happened yet. To switch both at once as before, disable the package, switch the name, and enable the package again. To stop the package's action alone, disable the package. A name that is already off can still be switched on.
- The MCP tool `run_action` with no `objectName`. FROM running the package's action TO a refusal that lists the objects. Pass `objectName` (`global` for an action on no object).
- `GET /api/v1/meta/action/<name>` with no package, and its `/layers` and `/published` reads. FROM the package's action, or `404` while it is disabled, TO the environment's. To read the package's, name the package: `?package=<package id>`.

**On the same object, or both on no object**, the package's action is the one that is served and runs, and the stored one is not. This holds for an action the package ships inside its object's `actions` too. An install did this in part, and a restart gave the call back to the stored action on a self-hosted server. A restart now gives what the install gives. For an environment's own action beside a package's action, every door judges the declaration of the action whose body runs. What narrows:

- A call to the package's action, at any door. FROM the answer the stored action's declaration gave, where that one was read, TO the answer the package's own gives. Meet what the package's action declares.
- `POST /api/v1/actions/<object>/<name>` after a restart or a metadata re-read. FROM the stored action, where that one ran, TO the package's.
- The same request, and `run_action`, while the package is disabled. FROM the stored action, or the disabled package's, TO `404`. Enable the package, or uninstall it: the stored action then works again.
- `POST /api/v1/actions/_env/<object>/<name>`, which asks for the environment's own action. FROM `200` TO `404`, because none is served there. Use `/api/v1/actions/<object>/<name>`.
- The action list, where the package ships the action inside its object. FROM the stored action's entry TO none. The object's `actions` hold the package's, as before.

**A read that names a package which is no longer installed**, `GET /api/v1/meta/action/<name>?package=<package id>`. FROM `200` with the environment's action, after a metadata re-read, TO `409 RESOURCE_CONFLICT`, as before the re-read. Leave `package` out.

How a call is checked has not changed; for these pairs, the declaration it is checked against is the one of the action that runs. Nothing stored changes and there is nothing to migrate.
