---
"@objectstack/spec": minor
"@objectstack/cli": minor
"@objectstack/lint": minor
"@objectstack/cloud-connection": minor
"@objectstack/runtime": patch
---

Clause-②: yes (widening)
Metadata-protocol: added

A package can declare **upgrade scripts**: code that corrects the records earlier versions of it wrote. This release checks and builds them. It does not run them yet.

- **New key `upgradeScripts` on a stack, with `defineUpgradeScript`.** Each script has a `name`, the `version` that brings it, a `description`, the `objects` it writes, and its code as a function in `handler` with `capabilities`. `UpgradeScriptContext` from `@objectstack/spec/system` types the function.
- **`os validate` and `os build` refuse** two scripts of one name, a version above the package's own, a capability a script cannot have (mail and timeline entries among them), a field the package's own object does not declare, a listed object the package neither declares nor extends, and a write to an object the script does not list. The new rules are `upgrade-script-unknown-field`, `upgrade-script-unlisted-object` and `upgrade-script-source-unparseable`; `os explain` describes them.
- **`os build` states the platform release the scripts need** (`>=19.2.0`) in `engines.platform` of the artifact, and prints a line when it does. A range that admits only older releases is refused.
- **Installing a package with upgrade scripts is refused** with `422 VALIDATION_ERROR` until a release that runs them. Nothing is written.
- **A package export leaves the scripts out** and names `upgradeScripts` in `leftOut`, with the reason `code`.

A package without `upgradeScripts` is built and installed as before. An older platform does not run the scripts: most ways to load the package there refuse the key by its name.
