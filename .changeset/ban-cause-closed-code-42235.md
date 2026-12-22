---
'@objectstack/plugin-auth': patch
'@objectstack/platform-objects': patch
---

feat(auth): why the platform disabled a user is a closed code labelled in every language, beside the reason a person typed

Clause-②: yes
Metadata-protocol: none

The platform's own bans stored an English sentence in `sys_user.ban_reason` ("AI service account suspended", "Accountable owner left the organization", "Deactivated via SCIM", and the others), which no language could label and which readers matched as text. They now record a closed code in a new read-only `sys_user.ban_cause` field, labelled in every shipped locale, following the `sys_api_key.revoked_reason` precedent:

- `service_account_suspended`: an AI service account suspended through its suspend door. The words it was suspended with, if any, are its `ban_reason`.
- `owner_left`, `owner_deactivated`, `owner_banned`: an AI service account suspended because its accountable owner left its organization, was deactivated by the directory, or was banned by an administrator.
- `scim_deactivated`: a person the organization's directory (SCIM) deactivated or deleted.

`ban_reason` now holds only words a person typed. An administrator's ban carries no cause and clears one an earlier ban recorded. A cause never outlives the ban it was written with, on every writer of the ban state: any write that changes `banned` or `ban_reason` without naming `ban_cause` (the general `POST /admin/update-user` included, and the lift of an expired ban at sign-in) clears the cause in the same write. A ban given no reason stores none, where it used to store the English "No reason". The Banned list and the user record's Account Status section show the cause.

Every decision that read the English text now reads the code: who may resume an AI service account, which ban the directory lifts when it re-activates a person, the `details.cause` on a refused sign-in, and which cause the boot passes record for an account whose owner is disabled. Rows written before this release carry no code and are still read by their English reason, so no migration is needed. The AI service account stop guard judges `ban_cause` as a ban column: a stop's cause cannot be changed while it is in force, except by a platform administrator's ban of a stop the family wrote, which replaces the reason and clears the cause.

`POST /api/v1/auth/service-account/suspend` now answers `reason` as the caller's words or `null`, and adds `cause`.
