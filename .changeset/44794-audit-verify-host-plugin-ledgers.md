---
'@objectstack/cli': patch
'@objectstack/plugin-audit': patch
---

fix(cli): `os audit verify` checks the sealed objects the host config's plugins declare, and no longer passes when it skipped one

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none — the skill text on `lifecycle.seal` names the command and not its exit codes; `content/docs/deployment/cli.mdx` carries them

An audit ledger declared by a plugin of `objectstack.config.ts` was never read: rows of it changed or deleted in the database still answered "The sealed ledger verifies", exit 0.

- **The plugins of the host config are composed**, for their declarations only (`init()` runs, `start()` does not), so their sealed objects are checked. A host config that does not load is refused with exit 2.
- **A ledger that could not be checked is named.** When the database holds signed checkpoints of an object this run does not know (its plugin was removed or its licence lapsed), the report lists it under `unchecked`, `ok` is `false`, and the run exits 2 if nothing it did check failed, 1 if something did. If a script reads exit 0 as a pass, it now stops at such a ledger.
- **The proof bundle carries `unchecked`**, so `--bundle` does not pass on a partial run. An older bundle reads as before.
- **A checkpoint signer that a host plugin registers in `init()` is asked** which keys to trust. One that is registered and cannot be resolved ends the run with exit 2.
- A plugin that depends on a plugin only `os serve` adds, such as `com.objectstack.auth`, cannot be composed here yet: the run exits 2 and names the dependency, as `os migrate plan` does.
