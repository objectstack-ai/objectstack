---
'@objectstack/core': patch
---

fix(core): callers that need the same factory-backed service at the same moment no longer fail with a false "Circular dependency detected"

Clause-②: no
Metadata-protocol: none

- Two concurrent `getServiceScoped()` / `getServiceAsync()` calls for one service failed when the first call's factory was still running, although nothing was circular. Requests with different scope ids now each get their own instance. Concurrent callers of the same scope, or of a singleton, share one factory run and get the same instance; a transient service gives each caller its own.
- If the shared factory run fails, every caller that waited for it gets that error, and the next call runs the factory again.
- A real cycle is still refused with the same error. The message now names only the services in the cycle.
