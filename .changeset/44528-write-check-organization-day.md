---
'@objectstack/objectql': patch
'@objectstack/plugin-security': patch
'@objectstack/spec': patch
---

fix(plugin-security): the write check asked without a write reads a field permission's day in the organization's time zone, as the write does

Clause-②: no
Metadata-protocol: none

A field permission's `when` can lock a field on a bare day, for example `at >= '2026-07-28' && at <= '2026-07-28'`. The write reads that day in the organization's time zone. `canWriteObject` on the `security` service, which answers whether a write would be refused without making it, read it in UTC when the caller's context carried no time zone, and so did the write gate of the validation preview (`ObjectQL.validate()`). For the hours in which the two zones are on different days, both could refuse an insert the write admits, or admit one the write refuses.

Both now complete such a context first, with the organization's zone or, when it names no organization, the deployment's default, by the step that completes the write's own, and answer what the insert answers. Unchanged: a context that carries a time zone (a signed-in request's does), a context that names no user, and an organization on UTC.

That step now also reads the zone on the transaction the context names. A caller outside a write (this check, the preview, `getReadFilter` and the service's other answers) that carried an open transaction only by the handle from `beginTransaction()`, and no time zone, waited for the connection that transaction held on a one-connection database such as SQLite.

The text of `ISecurityService.canWriteObject` in `@objectstack/spec/contracts` says so. No signature changes. Nothing to migrate.
