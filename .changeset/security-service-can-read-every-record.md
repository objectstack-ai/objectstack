---
'@objectstack/spec': patch
'@objectstack/plugin-security': patch
---

feat(spec): `ISecurityService` declares `canReadEveryRecord?`, whether a caller reads every record an object holds for them

Clause-②: yes (widening)
Metadata-protocol: none

- **`ISecurityService.canReadEveryRecord?(object, context?)`** (optional member, `@objectstack/spec/contracts`) answers `true` when nothing but the organization boundary narrows what the caller reads of the object: the read is granted, no row rule, record scope or sharing rule narrows it, and, for a detail object that follows its master, the same holds for the master. Anything that cannot be decided is `false`, and it does not throw. A consumer that finds the member absent reads "cannot be decided", never "yes".
- **`@objectstack/plugin-security`** serves it from the same compositions `getReadFilter` uses, so the two cannot disagree. It is about records; `getReadableFields` and `getQueryableFields` still answer for fields.

Nothing to migrate, and nothing about who may read what changes.
