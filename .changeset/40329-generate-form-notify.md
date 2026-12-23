---
'@objectstack/cli': patch
---

feat(cli): `os g form NAME --notify` also writes the flow that tells the owner of each new submission

Clause-②: no
Metadata-protocol: none

`objectstack generate form NAME --object OBJECT --notify` writes, beside the form, a flow in `src/flows/NAME_notify.flow.ts` (added to that directory's `index.ts`, so the starter's config carries it under `flows`). The flow starts on `record-after-create` of the form's object and puts one inbox message in front of the record's owner, or, while the record has no owner, in front of the organization's owners (`role:owner`). A record its own creator owns tells nobody. So the first submission of a public form reaches someone before anyone has set up routing.

The command writes no assignment rule and names no user: who owns a submission is each organization's choice, made in Setup > Assignment Rules, and the line printed after `os g form` now says so. Once a rule there picks an owner, that owner is told instead. The flow needs `requires: ['automation', 'triggers']`, as any `os g flow` does; a stack without them refuses it and the command writes nothing. `--notify` on any other type is refused. Without `--notify`, `os g form` writes what it wrote before. Nothing to migrate.
