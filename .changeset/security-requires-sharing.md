---
'@objectstack/plugin-security': patch
'@objectstack/plugin-dev': patch
'@objectstack/plugin-auth': patch
'@objectstack/skills': patch
---

fix(plugin-security)!: a kernel that composes SecurityPlugin boots only with an enforcing record-sharing service

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (runtime-interface-only packages/plugins/plugin-security/src/sharing-floor.ts#SecurityWithoutSharingError) No authorable key, accepted value or metadata type changes, and every metadata document that parsed before parses the same. What narrows is which plugin compositions boot: no stored row or authored value has to be rewritten. -->

**BREAKING — upgrade note.** A kernel that composes `SecurityPlugin` must also mount `SharingServicePlugin` (`@objectstack/plugin-sharing`); it now refuses to boot otherwise. `SecurityPlugin` decides which objects and operations a principal may use, and the sharing service decides which rows, so the two are mounted together on every kernel, whatever objects it registers.

- `bootstrap()` is refused with `SecurityWithoutSharingError` (exported by `@objectstack/plugin-security`), whose message names the fix. The check runs per kernel at `kernel:bootstrapped`, before any socket opens.
- Only a sharing service whose enforcement middleware is installed counts. There is no switch that turns the check off, and `SecurityPlugin` does not mount the sharing service itself: the packages stay independent.

Who moves, and the fix:

- `os serve` with the default preset: nothing. `sharing` is on the always-on slate.
- `os serve --preset minimal` with `auth`: list `sharing` in `requires` (`requires: ['auth', 'sharing']`).
- A hand-composed kernel: mount `SharingServicePlugin` from `@objectstack/plugin-sharing` on every kernel that composes `SecurityPlugin`, beside it. On a host that runs one kernel per environment, that is every environment kernel, and the host's own kernel when it composes `SecurityPlugin`.

What a kernel that mounts the sharing service for the first time now does, for API clients and tests alike:

- Rows are scoped by each object's sharing model: a private object's rows are read by their owner and by the principals they are shared with, and an external member of an organization reads only the rows it owns on an org-readable object.
- A by-id write to a row the caller cannot read answers `RECORD_NOT_FOUND` (404), as on every kernel that mounts the sharing service. It is still a refusal.
- The sharing service registers its own objects, so the first boot creates their tables.

`DevPlugin` (`@objectstack/plugin-dev`) composes `SharingServicePlugin` beside `SecurityPlugin`, so a dev stack boots as before and record sharing is enforced in it. The identity-objects kit example in `@objectstack/plugin-auth` mounts it beside `SecurityPlugin`, and the `objectstack-platform` skill states the rule.
