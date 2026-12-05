---
'@objectstack/runtime': patch
---

fix(runtime): a dispatcher door reads its service only from the request's own kernel

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authored metadata, stored row or public export changes; the rule is about which kernel a dispatcher door reads a service from, and a host composes its kernels in code -->

Who sees it: a host that wires a `kernel-resolver` and places requests on a kernel of their own (one per environment). A host with one kernel, including one serving per-environment scoped factories, reads exactly as before.

- On such a host every service lookup a dispatcher door makes (`DomainHandlerDeps.resolveService`, `resolveServiceOrLoud`, `classifyServiceOrLoud`, `getObjectQL`, with or without an environment id) reads the request's own kernel alone. A slot that kernel does not register is absent, and the door gives the answer it gives for an absent service (`501`, `503` or an empty capability, as before for that door).
- A posture or policy a door reads (the tenancy posture, the API-key lifecycle policy) is the request kernel's.
- The HTTP transport slot (`http.server`) is no environment's service and is read as before.

**BREAKING** for a host that places requests on their own kernels and registers a service a dispatcher door uses on the host kernel only: that door now answers as it does when the service is absent.
The fix for such a host: register the service on each environment kernel whose requests should be served by it.
