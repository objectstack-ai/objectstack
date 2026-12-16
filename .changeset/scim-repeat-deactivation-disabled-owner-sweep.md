---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth)!: a repeated SCIM deactivation re-runs the clean-up; first boot suspends AI service accounts of disabled owners

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or exported type changes; what narrows is what a deployment keeps running: a SCIM Users write that leaves an inactive person inactive repeats the deactivation steps, and the one-time boot step suspends AI service accounts whose owner is no longer accountable, which an administrator resumes through the existing resume door after naming a new owner, so no author runs a migration -->

Who sees it: a deployment that provisions people through SCIM, and anyone who runs an AI service account.

**A SCIM write that leaves an already-inactive person inactive re-runs the deactivation.** Each step of a SCIM deactivation after the ban (revoking the person's API keys, suspending the AI service accounts they are accountable for, disabling the OAuth applications they registered and revoking the SCIM credentials they minted, removing their local password) is reported once at `error` when it cannot finish, and the next SCIM write to the person that leaves them inactive runs it again. An identical `PATCH active: false` that the identity provider sends again now counts as such a write, as a replace or an attribute change already did: every step runs again, a finished one changes nothing, and the person's sessions end. The SCIM answer is unchanged; a repeat whose steps cannot run is reported once at `error` and the next such write retries it. A write on a person who is active, or who has another active source, runs nothing extra.

**BREAKING** for AI service accounts that run although their owner is not accountable:

At the first boot of this release, every AI service account that runs (its own ban does not hold) and whose accountable owner is not accountable in the account's organization is suspended once: the owner is gone, holds no membership that holds now in that organization, or is banned by an administrator or deactivated by the directory. Its ban reason is the one the owner's state names, as the doors that disable an owner write it today: `Accountable owner left the organization`, `Accountable owner banned by an administrator` or `Accountable owner deactivated by the directory`. Nothing is revoked: the account's keys are refused while it is suspended. One server log line at `warn` lists every account it suspended, with its reason. An account already suspended or stopped keeps its own reason, an account whose owner is an active member is left running, and a retired account is left as it is. The pass is recorded in `sys_migration` as `adr-0151-service-account-disabled-owner-sweep` and then runs once. On a kernel without that ledger (one composed without `PlatformObjectsPlugin`), or where it cannot be read, it runs at every boot and passes over every account it already suspended. A pass that cannot finish is reported at `error`, records nothing and runs again at the next boot.

To bring an account back: name an active member of its organization as its owner (`POST /api/v1/auth/service-account/set-owner` with `{ "userId": "<account>", "ownerId": "<member>" }`), then resume it (`POST /api/v1/auth/service-account/resume` with `{ "userId": "<account>" }`). An integration that used the account stops at this boot until then.

The boot pass ends no OAuth application and no SCIM credential: revoking a SCIM credential pauses provisioning through its connection. For people disabled before this release, a platform administrator reviews them by hand: list the OAuth applications whose owner (`sys_oauth_application.user_id`) is a banned or deactivated person and disable each one with **Disable OAuth Application**; list the SCIM credentials whose minting administrator (`sys_scim_connection_credential.user_id`) is such a person, mint a replacement for each connection that still provisions, move the identity provider to it, and then revoke the old credential with **Revoke Credential** (`POST /api/v1/auth/admin/scim/revoke-credential`).
