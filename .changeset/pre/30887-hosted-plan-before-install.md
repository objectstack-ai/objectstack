---
'@objectstack/cli': patch
---

feat(cli): `os deploy` and `os package publish --install` print the ObjectOS Cloud upgrade plan before installing; `--dry-run` on ObjectOS Cloud

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: a developer deploying a package to ObjectOS Cloud with `os deploy` (or the `d` key in `os dev`) or `os package publish --install`, on a control plane that offers a dry run of the install (objectstack-ai/cloud#5409).

- **Before:** on ObjectOS Cloud nothing was printed before the install. An upgrade that renamed or retyped a stored field stopped with only its findings, and `os deploy --dry-run` was refused there.
- **Now:** before installing, the command asks the control plane for a dry run (the same publish, judged the same way, storing nothing) and prints the upgrade plan grouped by change: objects and fields added and removed, renames declared with `renamedFrom`, suspected renames, type changes, seed datasets and the permissions the version asks for beyond the installation's grant. A plan with only additions and declared renames installs without a question, and the declared renames are listed under the install result. A plan that would stop for confirmation stops before any version or install is sent (the package's catalog row is still registered first, as before), with the same findings, ways forward and `--confirm-upgrade` token as before. In `os deploy --json` that stop's `refusal` keeps the control plane's `409` / `SCHEMA_UPGRADE_CONFIRMATION_REQUIRED` and adds `details.fromDryRun: true`.
- `os deploy --dry-run` now works on ObjectOS Cloud: it builds, prints the plan and whether the install would stop, and exits `0` without registering, publishing or installing anything. `os package publish --install --dry-run` is new and does the same. `os deploy --json` fills `plan` and `environment` from the dry run, and a new `permissions` key carries the permission widening it read (`null` on a runtime or when none). When the version asks for permissions beyond the installation's grant, the dry run says the install would be refused until that widening is accepted, and does not say it would apply.
- The dry-run key is sent only after a check, which no control plane can store anything for, confirms the control plane reads it. An older control plane gets no dry run: the commands behave as before, and `--dry-run` there exits `1` saying the control plane offers none.
- `--dry-run` on ObjectOS Cloud addresses the package by its manifest id, so it has no plan to read for a package the control plane does not know yet (a first deploy) and exits `1` there.
