---
'@objectstack/spec': patch
'@objectstack/plugin-security': patch
---

feat(spec): `ISecurityService` declares `canReadEveryRecord?`, whether a caller reads every record an object holds for them

Clause-②: yes (widening)
Metadata-protocol: none

- **`ISecurityService.canReadEveryRecord?(object, context?)`** (optional member, `@objectstack/spec/contracts`) answers `true` when nothing but the organization boundary narrows what the caller reads of the object: the read is granted, no row rule, record scope or sharing rule narrows it, the object has no middleware registered for it by name, and, for a detail object that follows its master, the same holds for the master. An object with such a middleware narrows its reads by a rule of its own, so only a platform administrator is answered `true` for it. Anything that cannot be decided is `false`, and it does not throw. A consumer that finds the member absent reads "cannot be decided", never "yes".
- **`@objectstack/plugin-security`** serves it from the same compositions `getReadFilter` uses, and a test holds the two together. It is about records; for the fields a caller reads in full, ask `getQueryableFields`.

Nothing to migrate, and nothing about who may read what changes.
