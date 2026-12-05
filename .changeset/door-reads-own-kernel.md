---
'@objectstack/runtime': patch
---

fix(runtime): a dispatcher door reads its service only from the request's own kernel

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authored metadata, stored row or public export changes; the rule is about which kernel a dispatcher door reads a service from, and a host composes its kernels in code -->

Who sees it: a host that wires a `kernel-resolver` and places requests on a kernel of their own (one per environment). A host with one kernel, including one serving per-environment scoped factories, reads exactly as before.

- On such a host every service lookup a dispatcher door makes (`DomainHandlerDeps.resolveService`, `resolveServiceOrLoud`, `classifyServiceOrLoud`, `getObjectQL`, with or without an environment id) reads the request's own kernel alone. A slot that kernel does not register is absent, and the door gives the answer it gives for an absent service (`501`, `503` or an empty capability, as before for that door).
- A posture a door reads is the request kernel's.
- Identity is judged with one `auth` per request: the request kernel's, or the host kernel's when the request kernel registers none. The identity step, the authentication gate, the key-signing door and declared endpoints all read that same one, so a key is signed under the policy it is admitted under and "who is calling" has one answer. A request kernel `auth` that is registered and fails to resolve is an outage (`503`), never answered by the host kernel; one registered with no instance in the request's scope reads as a miss, so the host kernel's answers. Every other read the identity step makes is the request kernel's alone. A request no resolver placed on a kernel of its own reads the identity `auth` exactly as before.
- The HTTP transport slot (`http.server`) is no environment's service and is read as before.

**BREAKING** for a host that places requests on their own kernels and registers a service a dispatcher door uses on the host kernel only: that door now answers as it does when the service is absent. An optional posture, policy or ledger slot a door reads (apart from the identity `auth` above) that is absent on the request kernel reads as none: no wall refusal, no invocation audit row.
The fix for such a host: register the service on each environment kernel whose requests should be served by it.
