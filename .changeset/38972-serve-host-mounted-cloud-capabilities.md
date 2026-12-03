---
'@objectstack/cli': patch
---

fix(cli): `os serve` no longer tells the operator to remove a cloud capability the host mounted itself

Clause-②: no
Metadata-protocol: none

An enterprise host that mounts the provider of a packageless cloud token in its own `plugins[]` (for example `AiSeatPlugin` for `ai-seat`, `AiGovernancePlugin` for `governance`) and serves an app declaring that token in `requires` used to get a start-up warning saying the token "is provided only by a cloud runtime and has no open-edition provider … Remove it from `requires`", while the same boot ran the provider. `os serve` now recognises those providers in `plugins[]` by their exact plugin name or class name (`CLOUD_TIER_PROVIDER_IDENTITIES`, covering `ai-seat`, `governance`, `audit-compliance` and `access-policy-console`) and prints the warning only for a declared token nothing mounts. The boot itself is unchanged, and `os validate` / `os verify` read the same as before.
