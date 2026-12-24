---
'@objectstack/runtime': patch
'@objectstack/spec': patch
---

fix(runtime)!: switching on a webhook that names no trigger is refused

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is the activation door's answer to switching on a webhook that names no trigger, a request with no rewritten form -->

**BREAKING** accept-set narrowing of the webhook activation switch, `POST /api/v1/security/_activation/webhook/:name`, with `?package=` and as `webhook/:ns/:name` too. No switch restores the old behaviour.

A webhook with no `triggers`, or with an empty list, never sends anything. Saving one as active is already refused, but the activation switch answered `200` with `enabled: true`, and only the server log said that the webhook never fires.

`{ "enabled": true }` on such a webhook now answers `422 INVALID_METADATA` and writes no activation row. `error.details.issues` holds the `webhook/without-triggers` finding, as the save answers it, and the message says what to do:

- for a webhook an installed app ships, the trigger is missing in the app, so the fix is a new version of the app;
- for any other webhook, name an event in it, then switch it on.

Not refused: switching one off, also one that was switched on without a trigger before this release, and switching on a webhook that names a trigger. A webhook already on without a trigger stays as it is stored and still never sends.
