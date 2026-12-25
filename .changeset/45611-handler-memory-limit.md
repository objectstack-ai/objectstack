---
'@objectstack/spec': minor
'@objectstack/cli': minor
'@object-ui/core': patch
---

feat(spec,cli): `memoryMb` stands beside a `handler` function

A hook, a `script` action and a job whose `handler` names a function of `logic/` may now state `memoryMb`, from 1 to 256, as a hand-written `body` can. `os build` puts it into the `body` it writes, so a script that needs more than the default 32 MB can be a function too:

```ts
{ name: 'plan', schedule, handler: plan, capabilities: ['api.read', 'api.write'], memoryMb: 256 }
```

Without the key nothing changes. Without a function that has `capabilities` beside it, `memoryMb` is refused and the message says where it goes instead.

Clause-②: yes (widening)
Metadata-protocol: added
