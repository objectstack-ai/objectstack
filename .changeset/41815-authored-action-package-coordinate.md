---
'@objectstack/objectql': patch
---

fix(objectql): a package-stamped authored action is reachable by its package-qualified address

Clause-②: yes (widening)
Metadata-protocol: none

A stored script action stamped with a package (a package installed through the protocol and authored in the environment) ran through a dispatch that named no package, but every addressed door answered `404 RESOURCE_NOT_FOUND "Action … not found"`: `dispatchAction` with a namespace, the REST route `/actions/:namespace/:object/:action`, MCP `run_action` with a namespace, and a tool record whose action name another package also declares on the same object. The authored-action resync bound every body in the environment's handler slot, and a call naming a package reads only that package's slot and the shared ones.

The resync now binds a package-stamped body at its package's coordinate, under the same `metadata-service` owner label, so the teardown on every resync, the owner count of a dispatch that names no package, and the runtime's refusal when the metadata plane cannot be read all treat it as before. A package-less row, or one stamped with the `sys_metadata` sentinel, stays in the environment's slot. Two packages' authored rows of one name on one object no longer collapse into one: each binds its own body, and each package's address runs its own.

`ObjectQL#registerAction` takes an optional fifth argument, `coordinate`: the package coordinate of the handler when its owner label does not imply it. Omitted, nothing changes.

A call naming a package with no handler of its own now falls back only to a shared handler judged by its code owner: a stack the authored-action resync alone bound (a package-stamped body, or a declared override whose base's handler has not arrived yet) belongs to its package and is never run for another package's call.
