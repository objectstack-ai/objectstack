---
'@objectstack/cli': patch
'@objectstack/plugin-audit': patch
---

fix(cli): `os audit verify` checks the sealed objects the host config's plugins declare, and no longer passes when it skipped one

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none — the skill text on `lifecycle.seal` names the command and not its exit codes; `content/docs/deployment/cli.mdx` carries them

An audit ledger declared by a plugin of `objectstack.config.ts` was never read: rows of it changed or deleted in the database still answered "The sealed ledger verifies", exit 0.

**Exit code change.** A run that exited 0 before can now exit non-zero. It exits 1 when a plugin's sealed ledger was changed, and 2 when the database holds checkpoints of an object the run does not know. A script that reads exit 0 as a pass now stops there, which is what it should have done. To pass again, run the check where the stack declares the object.

- **Every sealed object is checked.** The command composes the object set `os serve` registers: the host config's plugins, what `os serve` mounts around them, and the installed packages. The config's plugins run `init()` and never `start()`. A plugin whose `init()` throws ends the run with exit 2.
- **A ledger that was not checked is named.** When its plugin was removed or its licence lapsed, the report lists the object under `unchecked`, and `ok` is `false`. The run exits 2 if nothing it did check failed, and 1 if something did.
- **A plugin the command cannot compose is named, not fatal.** This is a plugin that depends on the running auth plugin, or the AI plugin that only `os serve` adds. `--json` lists it under `notComposed`.
- **The proof bundle carries `unchecked`**, so `--bundle` does not pass on a partial run. An older bundle reads as before.
- **A checkpoint signer that a host plugin registers in `init()` is asked** which keys to trust. One that is registered and cannot be resolved ends the run with exit 2.
