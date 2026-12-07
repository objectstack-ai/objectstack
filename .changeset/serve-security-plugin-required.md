---
'@objectstack/cli': patch
'@objectstack/plugin-dev': patch
---

fix(cli,plugin-dev)!: a stack that mounts AuthPlugin refuses to boot when its security plugin fails to load

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no key of any schema is added, removed or re-shaped and no stored row is converted: what moves is whether a boot proceeds when the security plugin composed with auth fails to load, and the fix (correct the configuration or the install the error names) is made by hand, not by a mechanical conversion -->

**BREAKING** for a stack that boots with auth on while `@objectstack/plugin-security` fails to import, construct or register. No switch restores the old behaviour.

- **The rule.** On the `auth` tier, `os serve` composes `SecurityPlugin` with `AuthPlugin`. Once `AuthPlugin` has mounted, the security plugin is required: a failure to import it, construct it or register it with the kernel refuses the boot — non-zero exit, before any plugin starts or the database is opened — with an error naming `SecurityPlugin` and the plugin's own message. This holds in every posture, `--dev` included. `DevPlugin` applies the same rule: with its auth plugin mounted, a security plugin that cannot be imported, constructed or initialized makes `init()` throw, and one that fails to start makes `start()` throw before the HTTP server starts, each with the plugin's own message.
- **Unchanged.** A boot that composes no security plugin is not affected: no `auth` tier (`--preset minimal`), the CLI composes no security plugin, the cloud host kernel, or — under `DevPlugin` — a stack with auth not mounted or `services.security` set to `false`.
- **Who moves, and the fix.** A stack that used to boot with this failure now stops and names it. Correct what the error names: a configuration the plugin refuses (for example an `isDefault` permission set whose name is reserved for an AI assistant's permission ceiling) is corrected in the stack config; a missing or broken install is repaired by reinstalling the deployment's dependencies.
