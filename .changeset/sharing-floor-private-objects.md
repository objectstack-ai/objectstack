---
'@objectstack/plugin-security': patch
'@objectstack/plugin-sharing': patch
'@objectstack/plugin-dev': patch
---

fix(plugin-security)!: a kernel that composes SecurityPlugin boots only with an enforcing record-sharing service

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (runtime-interface-only packages/plugins/plugin-sharing/src/sharing-plugin.ts#SharingPluginOptions) No authorable key, accepted value or metadata type changes, and every metadata document that parsed before parses the same. What moves is a plugin constructor's options interface, which no metadata reads, and which compositions boot: no stored row or authored value has to be rewritten. -->

**BREAKING — upgrade note.** Two rules now hold on every kernel:

- **A kernel that composes `SecurityPlugin` must also mount `SharingServicePlugin`; it now refuses to boot otherwise.** `bootstrap()` is refused with `SecurityWithoutSharingError` (exported by `@objectstack/plugin-security`), naming the fix, whatever objects the kernel registers. It is judged per kernel at `kernel:bootstrapped`, before any socket opens. Only a sharing service whose enforcement middleware is installed counts, and there is no switch that turns the check off. `SecurityPlugin` does not mount the sharing service itself: the packages stay independent.
- **`SharingServicePlugin` has no `enforce` option.** Its enforcement middleware and sharing-rule hooks are always installed; the share-link service is registered as before.

What to do:

- `os serve` with the default preset: nothing. `sharing` is on the always-on slate.
- `os serve --preset minimal` with `auth`: list `sharing` in `requires` (`requires: ['auth', 'sharing']`).
- A hand-composed kernel: mount `SharingServicePlugin` from `@objectstack/plugin-sharing` on every kernel that composes `SecurityPlugin`. On a host that runs one kernel per environment, that is every environment kernel and the host's own kernel when it composes `SecurityPlugin`.
- `new SharingServicePlugin({ enforce: false })` → `new SharingServicePlugin()`. Remove the key: it no longer compiles.
- Tests that assert on a by-id write to a row the caller cannot read: with the sharing service mounted, that write answers `RECORD_NOT_FOUND` (404), as on every kernel that mounts it. It is still a refusal.

`DevPlugin` (`@objectstack/plugin-dev`) composes `SharingServicePlugin` beside `SecurityPlugin`, so a dev stack boots as before and record sharing is enforced in it.
