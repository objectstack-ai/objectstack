---
"@objectstack/spec": minor
"@objectstack/lint": patch
"@objectstack/cli": patch
"@objectstack/objectql": patch
"@objectstack/plugin-sharing": patch
"@objectstack/plugin-security": patch
"@objectstack/platform-objects": patch
---

**The object value `ownership: 'business_unit'` is retired.** BREAKING for an app whose objects say it.

The value said that a business unit owns the records, but the platform never read which unit, and it no longer adds a column for one (ADR-0117 D1). What was left did what `'org'` does: no `owner_id`, no owner. `ownership` now takes `'user'`, `'org'` or `'none'`.

**BREAKING, FROM → TO.**

- FROM `ownership: 'business_unit'` with `sharingModel` `'public_read'`, `'public_read_write'` or `'controlled_by_parent'`
- TO `ownership: 'org'`. Who reads and writes the records does not change.
- FROM `ownership: 'business_unit'` on a private object (`sharingModel: 'private'`, or none)
- TO `ownership: 'user'`, so each record has a person as its owner, or `ownership: 'org'` with one of the three models above. That choice says who reads the records, so no tool makes it for you.
- FROM `ownership: 'business_unit'` on an object that declares an `owner_id` field of its own
- TO `ownership: 'user'` if that field is the owner of a record, or `'org'` if nobody is. This one is yours to choose too.

One-line fix: run `os migrate meta --from 19.0 --write` (`--from 18` for an app on 18.x), which rewrites the objects of the first kind and lists the others. If your app records which unit a record belongs to, declare a lookup field to `sys_business_unit`.

**What you see.**

- `tsc`, `os validate`, `os build`, Studio, `PUT /api/v1/meta/object/NAME` and MCP refuse the value and say how to change it. A draft is refused too.
- **An installed or stored app keeps loading.** An object of the first kind is served as `'org'`. A private one, or one with an `owner_id` field of its own, is served as it was stored; its next save and its next publish are refused until its ownership changes. The server names the private ones in one warning at start, as before.
- The fix line of `security-private-no-readable-owner`, which that warning repeats, now says for each choice who reads the records, and that a record already stored has no owner until you assign one.

**For code that uses the package.** The type of `ownership` no longer has the member `'business_unit'`. `@objectstack/spec/automation` adds `OBJECT_OWNERSHIP_BUSINESS_UNIT_RULE_ID`, the id under which a stored body is loaded past the refusal (`AT_REST_TOLERATED_RULES`).

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #46180

<!-- adr-0087: registered object-ownership-business-unit-retired, object-ownership-business-unit-to-org -->
