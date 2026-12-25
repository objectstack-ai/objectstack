---
'@objectstack/objectql': patch
---

fix(objectql): the validation preview reads `today()` in the organization's time zone when the caller's context carries none, as the save does

Clause-②: no
Metadata-protocol: none

A save completes a context built without a time zone with the organization's before it judges the record. `ObjectQL.validate()`, which answers whether a save would be accepted without making it, did not, and read `today()`, `daysFromNow(n)` and `daysAgo(n)` as the UTC day. For the hours in which the two zones are on different days, the preview could pass a record the save refuses, or refuse one the save accepts.

The preview now takes the zone by the same step, so an object's validation rules, a field's `requiredWhen` and `visibleWhen`, an option's `visibleWhen` and a default of `today()` name the same day in both. When the context names no organization, the zone is the deployment's default.

This reaches server code that calls `validate()` with a context it built itself. Unchanged: a context that carries a time zone (a signed-in request's does, so an import's "Validate data" already agreed with the save), a context that names neither a user nor the system, and an organization on UTC. Nothing to migrate.
