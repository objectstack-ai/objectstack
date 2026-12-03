---
'@objectstack/cli': patch
---

feat(cli): `os deploy` to ObjectOS Cloud and `os package publish --install` stop on an undeclared rename or a risky type change, print both ways forward, and take `--confirm-upgrade`

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: a developer deploying to their ObjectOS Cloud environment with `os deploy` (or the `d` key in `os dev`), or publishing with `os package publish --install`.

- **A plain upgrade is not interrupted.** The control plane judges the install inside the publish, before it stores anything, with the framework's own verdict. A version with only additions and renames declared with `renamedFrom` installs with no question, so the `d` key stays one key press.
- **An undeclared suspected rename or a type change that is not safe stops before anything is published.** The command prints each finding the control plane listed and the two ways forward: declare the old key in the new field's `renamedFrom` and deploy (or publish) again, or confirm the findings as listed with `os deploy --env <environment> --confirm-upgrade <token>` (or the same `os package publish` command with `--confirm-upgrade <token>`). It exits 1. The printed command always names the environment that refused, because the token confirms the findings and names no environment, and it never prints your API key: `--token` is left out, so pass the key again (or use `OS_CLOUD_API_KEY` or `os cloud login`). The control plane stores no version for a refused install, so the confirmed run publishes the same version. There is no `--rename` flag: a rename is declared in the package.
- **On a terminal**, `os deploy` (and so the `d` key) asks "Deploy anyway, accepting each finding as listed?" after the stop, as it already did for a self-hosted runtime. Yes publishes the same version again with the refusal's token; anything else deploys nothing and exits 1. Off a terminal or with `--json`, nothing is asked.
- **`--confirm-upgrade <token>`** is now accepted by `os deploy` on the ObjectOS Cloud target and is new on `os package publish`, where it needs `--install` (without it the command refuses before sending anything). The token is sent as the control plane's `confirm_schema_upgrade`.
- **`os deploy --json`** now works on the ObjectOS Cloud target too: the same one document, with `target: cloud`, the control plane's refusal verbatim in `refusal`, its findings in `wouldStop` and the confirming command in `confirm`. `plan` and `environment` are `null` there, because the control plane's refusal carries the findings and not the plan.
- **`os deploy --dry-run` stays refused on ObjectOS Cloud**, before anything is built or sent, now saying why: the control plane previews only a version it already stores, and a deploy publishes a new one.
- For code that runs the publish command in-process: `PackagePublishCommand` gains `refusal` (`status`, `code`, `message`, `details`, and `schemaUpgrade` when the refusal is a schema upgrade stop, set whenever the version POST is refused) and `retryCommand` (the command a schema upgrade stop names as its retry; unset, the run's own `os package publish` arguments without `--token` or `--confirm-upgrade`).
