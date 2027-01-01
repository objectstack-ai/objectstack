---
'@object-ui/core': patch
---

fix(core): an action link that starts with the server's address opens when the server has an origin of its own

Clause-②: no
Metadata-protocol: none

Where the Console and the server have different origins, an action whose `target` starts with `${ctx.apiBase}` was refused as an invalid address, because the address was percent-encoded like a value. `${ctx.apiBase}` and `${ctx.origin}` at the head of a `target` or of `onSuccess.navigate` are now written as they are when a path, a query, a fragment or the end of the target follows. Everywhere else, and for every value that a person or a record supplies, the encoding stays. With one shared origin, `${ctx.apiBase}` is empty as before; a target that starts with `${ctx.origin}`, refused until now on every deployment, opens too.
