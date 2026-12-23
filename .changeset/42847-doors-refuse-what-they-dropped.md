---
'@objectstack/spec': patch
'@objectstack/rest': patch
'@objectstack/runtime': patch
'@objectstack/metadata-core': patch
'@objectstack/metadata-protocol': patch
'@objectstack/service-datasource': patch
'@objectstack/service-settings': patch
---

fix(spec,rest,metadata-protocol,service-datasource,service-settings)!: five doors refuse a mistake they answered 200 to

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable metadata key or stored row changes; what narrows is what five request doors accept, and each request refused now was answered without doing what it asked, so there is no rewritten form to prescribe -->

**BREAKING** accept-set narrowing of five request doors. Each of these requests answered 200 and did something other than what it said. No switch restores the old behaviour.

- **`GET` and `POST /api/v1/security/explain`**: a key the request does not have, and an empty `recordId`, answer `400 VALIDATION_FAILED`. They were dropped, so `{ "operations": ["update"] }` was answered about `read`. Fix: send `object`, `operation`, `recordId`, `recordIds`, `userId` only, and leave `recordId` out to ask about the object.
- **`PATCH /api/v1/datasources/:name`**: another `name`, `origin` or `external.credentialsRef` than the datasource holds answers `400 DATASOURCE_ADMIN_ERROR` with `details.reason: 'not_editable'`. Nothing was changed before either. Sending back the stored value is still accepted. Fix: leave the key out; to replace a credential, send `secret`.
- **Analytics queries and dataset selections**: a `timezone` that is no IANA time zone answers `400 VALIDATION_FAILED`. It was read as UTC. Fix: correct the name, or leave `timezone` out to use the workspace's.
- **`PUT /api/settings/:namespace`**: a blank string on a `select`, `radio` or `multiselect` setting answers `400 SETTINGS_VALIDATION` (`invalid_option`) unless the setting offers a blank option. The blank was stored and became the value in effect. Fix: send `null` to clear the setting. A blank already stored is read as before, but a save of the setting its visibility depends on judges it: with a blank `auth.mfa_required` stored, turning email sign-in on is refused until `mfa_required` is cleared.
- **`PUT /api/v1/security/permission-sets/:name/adjustment`**: a grant added on an object nothing defines answers `422 INVALID_METADATA`, as an ordinary permission-set save does, on a dry run too. Fix: correct the object's name. A grant the stored adjustment already carries is kept.

Also, the `409` for switching a queue, sharing rule or assignment rule that two packages declare no longer says to address it by its package, which that door refuses. It says to rename one of them, or to disable a package that declares it.
