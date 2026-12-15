---
'@objectstack/plugin-auth': patch
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(auth, console): Setup → Users on a cloud-managed environment shows the roster state its host reports, 「邀请已失效」 and 「已移出组织 · 已停用」, with the row actions each one needs

Clause-②: yes (widening)
Metadata-protocol: none

A host of the environment-user seam (`EnvironmentUserHost`) can now report each person's roster state through a new optional member, `readRosterStates(userIds)`, answering `{ <userId>: { state, since } }` for the people that have one. The two states are `invitation_lapsed` (added here, never signed in, and the invitation was cancelled, declined or expired) and `removed_from_organization` (no longer a member of the hosting organization). The framework asks it through the new `POST /api/v1/auth/admin/roster-states` (`{ userIds }`, at most 500, platform-admin gated), once per page of rows the Users list draws. The read fails open: a host that throws, answers after 2.5 seconds, answers a non-object or one that throws when read, or names any other value gives those people no state, and the list still draws. Off a managed environment, or with no host or a host without the member, the answer is empty and no host is asked. `readEnvironmentUserRosterStates`, `isEnvironmentUserRosterStateName` and the state types are exported for hosts.

On a managed environment the Users list draws the reported state as a badge beside the name, in place of the "Not authorized" marker: "Invitation lapsed", or "Removed from organization · Deactivated". The second is drawn only on a row that is deactivated (`banned` true or `1`): a row reactivated before its new invitation is accepted, or kept active as the last administrator, draws no roster badge. A state the console cannot read draws nothing, never "Removed from organization". `sys_user` gains three actions for those rows, managed only and for platform administrators, as the doors require:

- **Resend Invitation** (`resend_sso_invitation`) on a pending row: the re-add of `admin/add-sso-user`, which tells the host again so it sends a new invitation. Its result says when the invitation was not sent.
- **Deactivate User** (`deactivate_managed_user`) on a person's row, posting to `admin/ban-user`: its confirmation says the person is also removed from the hosting organization and that reactivating sends a new invitation.
- **Reactivate (Resend Invitation)** (`reactivate_managed_user`) on a deactivated person's row, pending or not, posting to `admin/unban-user`, behind a confirmation.

On a managed environment a person's row no longer offers Ban User / Unban User (the managed pair replaces them; an AI service account's row keeps them), and a pending row offers Resend Invitation and Remove Pending User but no deactivation; a pending person already deactivated is offered Reactivate (Resend Invitation) and Remove Pending User. A self-hosted environment is unchanged: no host, no states, the same actions. `@object-ui/i18n` gains four `console.objectView.managedUsers` keys in every pack (`invitationLapsed`, `invitationLapsedHint`, `removedDeactivated`, `removedHint`). The managed invite line above the list is shortened in every pack (`inviteLine`), and no longer says people appear only once they sign in. Nothing to migrate.
