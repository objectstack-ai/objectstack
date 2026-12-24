---
'@objectstack/cli': patch
'@objectstack/plugin-audit': patch
---

fix(cli): `os audit verify` checks the sealed objects the host config's plugins declare, and no longer passes when it skipped one

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none — the skill text on `lifecycle.seal` names the command and not its exit codes; `content/docs/deployment/cli.mdx` carries them

An audit ledger declared by a plugin of `objectstack.config.ts` was never read: rows of it changed or deleted in the database still answered "The sealed ledger verifies", exit 0.

**Exit code change.** A run that exited 0 before can now exit non-zero. It exits 1 when a plugin's sealed ledger was changed. It exits 2 when the database holds checkpoints of an object the run does not know, or when the run cannot know which key signs the checkpoints. A script that reads exit 0 as a pass now stops there, which is what it should have done. To pass again, run the check where the stack declares the object. If the plugin is gone for good, the run stays at 2, and `unchecked` in `--json` is what a script reads.

- **Every sealed object is checked.** The command composes the object set `os serve` registers: the host config's plugins, the plugins installed with `os plugin install`, what `os serve` mounts around them, and the installed packages. The plugins run `init()` and never `start()`. A plugin whose `init()` throws ends the run with exit 2.
- **A ledger that was not checked is named.** When its plugin was removed or its licence lapsed, the report lists the object under `unchecked`, and `ok` is `false`. The run exits 2 if nothing it did check failed, and 1 if something did.
- **A stored checkpoint that names no object is counted** (`unnamed_checkpoints`) and the run does not pass.
- **A plugin the command cannot compose is named.** This is a plugin with the running auth plugin in its `dependencies`, the AI plugin that only `os serve` adds, or an installed plugin that was refused. `--json` lists it under `notComposed`. When a checkpoint signer is registered without it, the rest is checked. When none is, the run answers `Not checked: the signer is not known` and exits 2, because the plugin left out may be the one that registers it.
- **The report says which signer it judged with**: `signer` in `--json` is `local` or `registered`.
- **The proof bundle of a run that left something unchecked has format `objectstack.audit.proof-bundle.v2`** and names it, so `--bundle` does not pass on a partial run, and an older version of the command refuses the file. Every other bundle stays `v1` and reads as before.
- **A checkpoint signer that a host plugin registers in `init()` is asked** which keys to trust. One that is registered and cannot be resolved ends the run with exit 2.
