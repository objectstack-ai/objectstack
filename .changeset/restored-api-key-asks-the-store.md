---
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/runtime': patch
'@objectstack/plugin-auth': patch
'@objectstack/plugin-approvals': patch
'@objectstack/service-automation': patch
'@objectstack/trigger-record-change': patch
---

fix: restoring an API key asks the store whether the session still holds

Clause-②: yes (widening)
Metadata-protocol: none

Restoring a revoked API key asks the store whether the session still holds, as creating one does. A session that does not hold gets `401`, and one that cannot be read gets `503`; the key stays revoked. The question is also asked when an action, a hook, a flow or an import that the request started restores the key. A paused flow goes on for the request that resumes it or decides its approval, so the question is asked of that person's session. A caller with an API key or an OAuth access token has no session and is served as before.

New at the entry of `@objectstack/core`: `admittedSessionOf`, `carryAdmittedSession`, `withoutAdmittedSession`, `assertAdmittedSessionHolds` and the type `AdmittedSession`. Nothing is removed or renamed.
