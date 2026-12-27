---
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/plugin-security': patch
'@objectstack/runtime': patch
'@objectstack/service-automation': patch
---

feat(security): an app's own code may insert into the app's own append-only object

Clause-②: yes
Metadata-protocol: none

An action, a hook, a flow or a job that runs as system may insert into an object declared `managedBy: 'append-only'` when the same app owns that object, and the insert no longer logs the deprecation notice. A stock ledger an app declares and posts to from its own action is the case it is for.

The owner is a fact the server holds on both sides: the package that declares the object, never one that extends it, and the package whose body does the writing, never the one whose write or call set it off. Metadata created in an environment belongs to that environment and is not the shipped package's.

Unchanged: an insert by another app's automation, by any app into a platform ledger such as `sys_audit_log`, or by code whose app the server cannot establish (a handler or hook registered from code) still lands and logs the notice once per kind and object. An update, transfer, delete, purge or restore of a ledger row is still refused `403 PERMISSION_DENIED`, the owner's own included. That refusal now says rows are "added by the object's owner and never changed or deleted afterwards", which is true of a platform ledger and an app's alike.

For a host that builds contexts itself: `@objectstack/core` exports `AppAutomationOwner`, `shippedByPackage`, `storedInEnvironment`, `appAutomationOwnerOf`, `withAppAutomationOwner` and `sameAppAutomationOwner`, and `appAuthoredSystemContext` takes the owner as an optional third argument.
