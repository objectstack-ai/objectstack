<!-- GENERATED — DO NOT EDIT BY HAND. -->
<!-- Regenerate: node scripts/tenant-audit-census.mjs --write -->

# `plugins/plugin-auth` — tenant-audit census shard (generated)

The write call sites in `packages/plugins/plugin-auth/`, as `scripts/tenant-audit-census.mjs`
derives them from the tree: one section per source file, one row per distinct
verb · object · tenancy · tenant context. No count of them is committed anywhere;
`node scripts/check-tenant-audit-census.mjs` prints the census totals. The
method is in [the ledger index](../../2026-08-tenant-audit-write-call-sites.counts.md). ⛔ Never hand-patch
a row here — fix the code, or the census, and regenerate.

## Every kind of write, by source file

### `packages/plugins/plugin-auth/src/admin-import-users-added-fields.ts`

- `update` · `sys_user` · enabled · context, elevation undecidable

### `packages/plugins/plugin-auth/src/admin-import-users-business-unit.ts`

- `insert` · `sys_business_unit_member` · enabled · context, elevation undecidable

### `packages/plugins/plugin-auth/src/admin-import-users.ts`

- `insert` · `sys_audit_log` · enabled · options unreadable · in `runAdminImportUsers`
- `update` · `sys_user` · enabled · options unreadable · in `createData`
- `update` · `sys_user` · enabled · options unreadable · in `updateData`
- `insert` · `sys_user_position` · enabled · context, elevation undecidable

### `packages/plugins/plugin-auth/src/admin-set-user-manager.ts`

- `update` · `sys_user` · enabled · context, elevation undecidable

### `packages/plugins/plugin-auth/src/admin-user-endpoints.ts`

- `insert` · `sys_audit_log` · enabled · elevated
- `update` · `sys_user` · enabled · elevated
- `insert` · `sys_user_permission_set` · enabled · context, elevation undecidable
- `insert` · `sys_user_position` · enabled · context, elevation undecidable

### `packages/plugins/plugin-auth/src/adopt-membership.ts`

- `update` · `SystemObjectName.MEMBER` · undecidable · PROVABLY NONE · in `adoptExistingMembership`

### `packages/plugins/plugin-auth/src/audience-gate-test-support.ts`

- `insert` · `sys_invitation` · enabled · elevated

### `packages/plugins/plugin-auth/src/auth-manager-database-hooks.ts`

- `update` · `sys_user` · enabled · options unreadable · in `stampIdentitySource`

### `packages/plugins/plugin-auth/src/auth-manager-membership-admission.ts`

- `insert` · `sys_user_permission_set` · enabled · elevated

### `packages/plugins/plugin-auth/src/auth-manager-password-session-policy.ts`

- `update` · `sys_account` · enabled · options unreadable · in `recordPasswordHistory`
- `update` · `sys_session` · enabled · options unreadable · in `enforceConcurrentCap`
- `update` · `sys_session` · enabled · options unreadable · in `enforceSessionControls`
- `update` · `sys_two_factor` · enabled · options unreadable · in `unlockUser`
- `update` · `sys_user` · enabled · options unreadable · in `resolveUserAuthGates`
- `update` · `sys_user` · enabled · options unreadable · in `stampPasswordChangedAt`
- `update` · `sys_user` · enabled · options unreadable · in `unlockUser`

### `packages/plugins/plugin-auth/src/auth-manager-sign-in-lockout.ts`

- `update` · `sys_user` · enabled · options unreadable · in `stampLastLogin`
- `update` · `sys_user` · enabled · options unreadable · in `writeCounterIfUnchanged`
- `update` · `sys_user` · enabled · options unreadable · in `writeLockoutCleared`

### `packages/plugins/plugin-auth/src/auth-manager.ts`

- `update` · `sys_session` · enabled · elevated
- `delete` · `sys_verification` · enabled · elevated
- `insert` · `sys_verification` · enabled · elevated

### `packages/plugins/plugin-auth/src/auth-plugin.ts`

- `update` · `sys_oauth_application` · enabled · PROVABLY NONE · in `AuthPlugin.mountAuthRoutes`
- `update` · `sys_user` · enabled · elevated
- `update` · `SystemObjectName.USER` · undecidable · elevated

### `packages/plugins/plugin-auth/src/calendar-feed-revocation.ts`

- `delete` · `sys_calendar_feed` · enabled · context, elevation undecidable

### `packages/plugins/plugin-auth/src/calendar-feed-routes.ts`

- `delete` · `sys_calendar_feed` · enabled · elevated
- `insert` · `sys_calendar_feed` · enabled · elevated
- `update` · `sys_calendar_feed` · enabled · elevated

### `packages/plugins/plugin-auth/src/credential-change-ends-reset-tokens.ts`

- `delete` · `VERIFICATION` · undecidable · PROVABLY NONE · in `endOutstandingResetTokens`

### `packages/plugins/plugin-auth/src/default-organization-invariant.ts`

- `insert` · `sys_organization` · enabled · elevated

### `packages/plugins/plugin-auth/src/demo-staff.ts`

- `update` · `sys_user` · enabled · elevated
- `insert` · `sys_user_permission_set` · enabled · elevated
- `insert` · `sys_user_position` · enabled · elevated

### `packages/plugins/plugin-auth/src/dev-seed-credential-retirement.ts`

- `delete` · `object` · undecidable · elevated

### `packages/plugins/plugin-auth/src/dev-seed-credential.ts`

- `update` · `SystemObjectName.USER` · undecidable · elevated

### `packages/plugins/plugin-auth/src/directory-remembered-ids.ts`

- `insert` · `sys_audit_log` · enabled · options unreadable · in `write`
- `delete` · `VERIFICATION` · undecidable · options unreadable · in `forgetId`
- `delete` · `VERIFICATION` · undecidable · options unreadable · in `forgetProvidersIds`
- `delete` · `VERIFICATION` · undecidable · options unreadable · in `forgetUnreadableIds`
- `delete` · `VERIFICATION` · undecidable · options unreadable · in `settleList`
- `insert` · `VERIFICATION` · undecidable · options unreadable · in `writeRecord`

### `packages/plugins/plugin-auth/src/ensure-default-organization.ts`

- `insert` · `object` · undecidable · elevated
- `update` · `sys_member` · enabled · elevated

### `packages/plugins/plugin-auth/src/forced-reset-revocation.ts`

- `update` · `object` · undecidable · options unreadable · in `update`
- `delete` · `SystemObjectName.ACCOUNT` · undecidable · elevated
- `update` · `SystemObjectName.API_KEY` · undecidable · elevated
- `update` · `SystemObjectName.SESSION` · undecidable · elevated

### `packages/plugins/plugin-auth/src/idp-group-mapping-admin.ts`

- `delete` · `IDP_GROUP_MAPPING_OBJECT` · undecidable · PROVABLY NONE · in `runDeleteIdpGroupMapping`
- `insert` · `IDP_GROUP_MAPPING_OBJECT` · undecidable · options unreadable · in `runSetIdpGroupMapping`
- `insert` · `sys_audit_log` · enabled · elevated
- `delete` · `sys_user_permission_set` · enabled · elevated

### `packages/plugins/plugin-auth/src/idp-group-mapping-match.ts`

- `update` · `IDP_GROUP_MAPPING_OBJECT` · undecidable · PROVABLY NONE · in `settle`

### `packages/plugins/plugin-auth/src/idp-locale-claim.ts`

- `update` · `sys_user` · enabled · elevated

### `packages/plugins/plugin-auth/src/invitation-delivery-outcome.ts`

- `update` · `sys_invitation` · enabled · elevated

### `packages/plugins/plugin-auth/src/mcp-client-last-use.ts`

- `update` · `sys_oauth_consent` · enabled · elevated

### `packages/plugins/plugin-auth/src/member-role-canonical.ts`

- `update` · `MEMBER_OBJECT` · undecidable · elevated

### `packages/plugins/plugin-auth/src/membership-backfill-ledger.ts`

- `insert` · `DATA_MIGRATION_FLAG_OBJECT` · undecidable · elevated

### `packages/plugins/plugin-auth/src/membership-ended-session.ts`

- `update` · `SystemObjectName.API_KEY` · undecidable · context, elevation undecidable
- `update` · `SystemObjectName.SESSION` · undecidable · elevated

### `packages/plugins/plugin-auth/src/oauth-grant-engine-store.ts`

- `delete` · `mapping.object` · undecidable · PROVABLY NONE · in `delete`
- `delete` · `mapping.object` · undecidable · PROVABLY NONE · in `deleteMany`

### `packages/plugins/plugin-auth/src/objectql-adapter.ts`

- `delete` · `m` · undecidable · options unreadable · in `delete`
- `insert` · `m` · undecidable · options unreadable · in `insert`
- `update` · `m` · undecidable · options unreadable · in `update`
- `delete` · `objectName` · undecidable · PROVABLY NONE · in `consumeOne`
- `delete` · `objectName` · undecidable · PROVABLY NONE · in `delete`
- `delete` · `objectName` · undecidable · PROVABLY NONE · in `deleteMany`
- `insert` · `objectName` · undecidable · options unreadable · in `create`
- `update` · `objectName` · undecidable · options unreadable · in `incrementOne`
- `update` · `objectName` · undecidable · options unreadable · in `update`
- `update` · `objectName` · undecidable · options unreadable · in `updateMany`

### `packages/plugins/plugin-auth/src/operator-password-reset.ts`

- `delete` · `object` · undecidable · elevated
- `update` · `SystemObjectName.ACCOUNT` · undecidable · elevated
- `update` · `SystemObjectName.USER` · undecidable · elevated

### `packages/plugins/plugin-auth/src/organization-delete.ts`

- `delete` · `sys_team` · enabled · elevated
- `delete` · `sys_team_member` · enabled · elevated
- `delete` · `sys_user_permission_set` · enabled · elevated

### `packages/plugins/plugin-auth/src/password-reset-ends-added-access.ts`

- `delete` · `object` · undecidable · elevated
- `update` · `SystemObjectName.API_KEY` · undecidable · elevated

### `packages/plugins/plugin-auth/src/pending-sso-users.ts`

- `insert` · `sys_user` · enabled · context, elevation undecidable
- `insert` · `sys_user_permission_set` · enabled · context, elevation undecidable
- `insert` · `sys_user_position` · enabled · context, elevation undecidable

### `packages/plugins/plugin-auth/src/reconcile-membership.ts`

- `insert` · `sys_member` · enabled · context, elevation undecidable

### `packages/plugins/plugin-auth/src/scim-connection-admin.ts`

- `insert` · `sys_audit_log` · enabled · elevated

### `packages/plugins/plugin-auth/src/scim-connection-service.ts`

- `insert` · `sys_scim_connection_credential` · enabled · PROVABLY NONE · in `mintScimConnectionCredential`
- `update` · `sys_scim_connection_credential` · enabled · elevated

### `packages/plugins/plugin-auth/src/scim-deactivation-key-revocation.ts`

- `update` · `SystemObjectName.API_KEY` · undecidable · context, elevation undecidable

### `packages/plugins/plugin-auth/src/scim-deactivation-password-removal.ts`

- `delete` · `SystemObjectName.ACCOUNT` · undecidable · context, elevation undecidable

### `packages/plugins/plugin-auth/src/scim-group-projection.ts`

- `update` · `sys_scim_projection_grant` · enabled · elevated
- `delete` · `sys_user_permission_set` · enabled · PROVABLY NONE · in `reconcileMappedGrants`
- `insert` · `sys_user_permission_set` · enabled · elevated

### `packages/plugins/plugin-auth/src/scim-identity-source.ts`

- `update` · `sys_user` · enabled · context, elevation undecidable

### `packages/plugins/plugin-auth/src/service-account-disabled-owner-sweep.ts`

- `update` · `sys_user` · enabled · context, elevation undecidable

### `packages/plugins/plugin-auth/src/service-account-doors.ts`

- `insert` · `sys_api_key` · disabled · context, elevation undecidable
- `update` · `sys_api_key` · disabled · context, elevation undecidable
- `insert` · `USER_OBJECT` · undecidable · context, elevation undecidable

### `packages/plugins/plugin-auth/src/service-account-lifecycle.ts`

- `update` · `API_KEY_OBJECT` · undecidable · context, elevation undecidable
- `delete` · `MEMBER_OBJECT` · undecidable · context, elevation undecidable
- `update` · `USER_OBJECT` · undecidable · context, elevation undecidable

### `packages/plugins/plugin-auth/src/service-account-owner-leaves.ts`

- `update` · `sys_user` · enabled · context, elevation undecidable

### `packages/plugins/plugin-auth/src/service-account-timed-ban-heal.ts`

- `update` · `sys_user` · enabled · context, elevation undecidable

### `packages/plugins/plugin-auth/src/session-tombstone.ts`

- `update` · `objectName` · undecidable · options unreadable · in `reconcileSessionDelete`

### `packages/plugins/plugin-auth/src/sign-in-phone-number.ts`

- `update` · `sys_user` · enabled · elevated

### `packages/plugins/plugin-auth/src/sso-client-secret.ts`

- `update` · `sys_sso_provider` · disabled · elevated

### `packages/plugins/plugin-auth/src/sso-provider-lifecycle.ts`

- `delete` · `IDP_GROUP_MAPPING_OBJECT` · undecidable · PROVABLY NONE · in `removeSsoProviderDependents`
- `update` · `sys_session` · enabled · elevated
- `delete` · `sys_user_permission_set` · enabled · elevated

### `packages/plugins/plugin-auth/src/sso-session-provider.ts`

- `update` · `sys_device_code` · enabled · elevated
- `update` · `sys_session` · enabled · elevated

### `packages/plugins/plugin-auth/src/user-ban-write.ts`

- `update` · `sys_user` · enabled · context, elevation undecidable

### `packages/plugins/plugin-auth/src/user-session-admission.ts`

- `update` · `sys_user` · enabled · elevated
