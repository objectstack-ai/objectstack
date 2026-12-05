---
'@objectstack/plugin-security': patch
'@objectstack/plugin-sharing': patch
'@objectstack/plugin-dev': patch
---

fix(plugin-security)!: a kernel that serves an object with a private sharing model boots only with an enforcing record-sharing service

Clause-②: no (narrowing — refuses a composition that was accepted)
Metadata-protocol: none
Skills-docs: skills/objectstack-platform/SKILL.md (the `queues` / `assignmentRules` note now names private objects on a boot with `auth`) and its `config-plugins-ops` eval

<!-- adr-0087: not-required (runtime-interface-only packages/plugins/plugin-sharing/src/sharing-plugin.ts#SharingPluginOptions) No authorable key, accepted value or metadata type changes, and every metadata document that parsed before parses the same. What moves is a plugin constructor's options interface, which no metadata reads, and which compositions boot: no stored row or authored value has to be rewritten. -->

**BREAKING — upgrade note.** Two rules now hold on every kernel:

- **A kernel that composes the security plugin and registers an object whose effective sharing model is `private` (declared `private`, or undeclared on a custom object) boots only with an enforcing record-sharing service.** Otherwise `bootstrap()` is refused with `PrivateObjectsWithoutSharingError` (exported by `@objectstack/plugin-security`), naming every such object. It is judged per kernel at `kernel:bootstrapped`, before any socket opens; there is no switch that turns it off. The built-in tasks and notes (`sys_task`, `sys_note`) are private objects.
- **`SharingServicePlugin` has no `enforce` option.** Its enforcement middleware and sharing-rule hooks are always installed; the share-link service is registered as before.

What to do:

- `os serve` with the default preset: nothing. `sharing` is on the always-on slate.
- `os serve --preset minimal` with `auth`: list `sharing` in `requires` (`requires: ['auth', 'sharing']`).
- A hand-composed kernel: mount `SharingServicePlugin` from `@objectstack/plugin-sharing` on every kernel that composes `SecurityPlugin` and serves a private object. On a host that runs one kernel per environment, mount it on each environment kernel that serves such objects; a kernel that registers none is not affected.
- `new SharingServicePlugin({ enforce: false })` → `new SharingServicePlugin()`. Remove the key: it no longer compiles.

`DevPlugin` (`@objectstack/plugin-dev`) now composes `SharingServicePlugin` beside `SecurityPlugin`: a dev stack serving a private object boots as before, and record sharing is now enforced in that stack.
