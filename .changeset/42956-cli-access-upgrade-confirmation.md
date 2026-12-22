---
'@objectstack/cli': patch
'@objectstack/spec': patch
---

feat(cli): `os package publish --install` and `os deploy` can confirm an upgrade that changes access choices on ObjectOS Cloud

Clause-②: yes (widening)
Metadata-protocol: none

The hosted control plane refuses an upgrade that would change what an access choice made in the environment covers (`409 ACCESS_UPGRADE_CONFIRMATION_REQUIRED`) until the request carries the findings' token. The command line had no way to send it, so the upgrade could only be finished in the console.

- `os package publish --install` takes `--confirm-access-upgrade <token>`, and `os deploy` takes it on ObjectOS Cloud too, where it was refused before. Both send it as `confirm_access_upgrade`, beside `--confirm-upgrade` for schema findings.
- The refusal prints every finding and the exact command that confirms them. An upgrade that meets both stops gets one command with both flags. On a terminal, `os deploy` asks `Deploy anyway, accepting each finding as listed? [y/N]`, as it does for schema findings.
- `--dry-run`, and the plan printed before an install, report the access findings as well. Before, a dry run could read as clean and the publish then stopped. When not every access choice could be read, the dry run says so.
- `os deploy --json` gains `accessWouldStop`, and `confirm` names every token the upgrade needs.

An upgrade with nothing to confirm sends the request it always sent. `os package install` and `os deploy` to a self-hosted runtime are unchanged: they already took the flag.

`@objectstack/spec` records, in the error code ledger's provenance waivers, that the command line names this code itself when a dry run predicts the refusal. No code is added.
