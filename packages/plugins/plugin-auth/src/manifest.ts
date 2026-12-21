// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Canonical plugin-auth manifest source.
 *
 * Both `objectstack.config.ts` (compile-time) and `auth-plugin.ts`
 * (runtime `manifest.register`) import from this file so the two
 * registration paths cannot drift (D7).
 */

import {
  SysAccount,
  SysApiKey,
  SysDeviceCode,
  SysIdpGroupMapping,
  SysInvitation,
  SysMember,
  SysJwks,
  SysOauthAccessToken,
  SysOauthApplication,
  SysOauthClientAssertion,
  SysOauthClientResource,
  SysOauthConsent,
  SysOauthRefreshToken,
  SysOauthResource,
  SysOrganization,
  SysSession,
  SysSsoProvider,
  SysScimConnectionBinding,
  SysScimConnectionCredential,
  SysScimGroup,
  SysScimGroupMember,
  SysScimIdentityTombstone,
  SysScimProjectionGrant,
  SysScimSubject,
  SysScimUser,
  SysTeam,
  SysTeamMember,
  SysTwoFactor,
  SysUser,
  SysUserPreference,
  SysPersonalView,
  SysCalendarFeed,
  SysVerification,
} from '@objectstack/platform-objects/identity';
import { Field } from '@objectstack/spec/data';

export const AUTH_PLUGIN_ID = 'com.objectstack.plugin-auth';
export const AUTH_PLUGIN_VERSION = '3.0.1';

/** Identity objects owned by plugin-auth. */
export const authIdentityObjects: any[] = [
  SysUser,
  SysSession,
  SysAccount,
  SysVerification,
  SysOrganization,
  SysMember,
  SysInvitation,
  SysTeam,
  SysTeamMember,
  SysApiKey,
  SysTwoFactor,
  // A user's own per-user key-value state. Its owner is fixed when it is saved
  // (`user-preference-hooks.ts`, on the shared `owner-fixed-rule.ts`).
  SysUserPreference,
  // A reader's own named list views: user data on the preference template
  // (ruling 6570568131 on #28971). Its save validation and the same owner rule
  // live in `personal-view-hooks.ts`; which view opens by default is the
  // reader's per-object pin, not this object's.
  SysPersonalView,
  // A person's private calendar subscription links, one per calendar view:
  // written only by the calendar feed doors (`calendar-feed-routes.ts`).
  SysCalendarFeed,
  SysOauthApplication,
  SysOauthAccessToken,
  SysOauthRefreshToken,
  SysOauthConsent,
  SysOauthResource,
  SysOauthClientResource,
  SysOauthClientAssertion,
  SysJwks,
  SysDeviceCode,
  SysSsoProvider,
  // Stable @better-auth/scim 1.7.x model set (#3653): seven library-managed
  // tables plus the ObjectStack-owned credential store for the app-owned
  // verifyBearerToken route. The rc.1-era SysScimProvider retired under
  // commit 4d25d22d4.
  SysScimConnectionBinding,
  SysScimConnectionCredential,
  SysScimGroup,
  SysScimGroupMember,
  SysScimIdentityTombstone,
  SysScimProjectionGrant,
  SysScimSubject,
  SysScimUser,
  // The group → permission-set mapping the SCIM projection reads
  // (`scim-group-projection.ts`); written only by the platform-admin door.
  SysIdpGroupMapping,
];

/**
 * [#8009] Fields plugin-auth adds to identity objects it registers.
 *
 * `sys_sso_provider.oidc_client_secret` is the encrypted home of the OIDC
 * `clientSecret`, which was measured landing BYTE-FOR-BYTE IN CLEARTEXT inside
 * the `oidc_config` JSON textarea (#8009 step 0). `type: 'secret'` puts it on
 * the engine's encrypted credential channel: the engine wraps the value with the
 * registered `ICryptoProvider`, persists the ciphertext as a `sys_secret` row,
 * keeps only an opaque `secret:` ref on this column, and returns the mask on
 * every generic read. `plugin-auth/src/sso-client-secret.ts` is the seam that
 * moves the value in and out; `objectql-adapter.ts` calls it.
 *
 * ⚠️ Declared HERE rather than on the object itself because the definition file
 * (`sys-sso-provider.object.ts`) lives in `packages/platform-objects`, which is
 * `domain:metadata`'s package, while this object is registered and owned by
 * plugin-auth (`authIdentityObjects` below) and the mechanism is `domain:identity`'s.
 * The engine merges an `objectExtensions` field into the resolved schema exactly
 * as if it had been declared inline — measured on #8009, including DDL, the
 * encrypt-on-write path and the privileged dereference. Consolidating the
 * declaration onto the object file is the tidier end state and is worth doing
 * the next time that file is opened; it is a move, not a behaviour change.
 */
export const authObjectExtensions = [
  {
    extend: 'sys_sso_provider',
    fields: {
      oidc_client_secret: Field.secret({
        label: 'OIDC Client Secret',
        required: false,
        description:
          'OAuth client secret issued by the IdP, in the engine\'s encrypted credential channel. '
          + 'Encrypted at rest into sys_secret; reads return a mask, never the secret. Written and '
          + 'read back only by the better-auth adapter seam (register / update-provider / callback).',
        group: 'Protocol',
      }),
    },
  },
];

/** Manifest header shared by compile-time config and runtime registration. */
export const authPluginManifestHeader = {
  id: AUTH_PLUGIN_ID,
  namespace: 'sys',
  version: AUTH_PLUGIN_VERSION,
  type: 'plugin' as const,
  scope: 'system' as const,
  defaultDatasource: 'cloud',
  name: 'Authentication & Identity Plugin',
  description: 'Core authentication objects for ObjectStack (User, Session, Account, Verification)',
};

/**
 * The platform's invitation action. Four identity objects declare it, kept
 * consistent by hand (`@objectstack/platform-objects` `identity/`): `sys_user`,
 * `sys_member` and `sys_invitation` at `list`, and `sys_organization` at
 * `record_page`. An organization record shows two of them: its own in the
 * header, and the `sys_member` and `sys_invitation` ones in the toolbars of
 * its Members and Invitations lists, the child-table tabs of the standard
 * record page included.
 */
export const INVITE_USER_ACTION = 'invite_user';

/**
 * `object` without the platform's invitation action: a shallow copy whose
 * `actions` leave out {@link INVITE_USER_ACTION}. An object that does not
 * declare it comes back as is. The shared definition is never mutated, so
 * another kernel in the same process still registers it whole.
 */
function withoutInviteUserAction<T extends { actions?: unknown }>(object: T): T {
  const actions = object.actions;
  if (!Array.isArray(actions) || !actions.some((a) => a?.name === INVITE_USER_ACTION)) return object;
  return { ...object, actions: actions.filter((a) => a?.name !== INVITE_USER_ACTION) };
}

/**
 * The identity-object half of plugin-auth's runtime manifest: the header, the
 * objects and the fields plugin-auth adds to them. `AuthPlugin` spreads it into
 * the one manifest it registers, and `IdentityObjectsPlugin` registers it on its
 * own, so a reduced kernel and a full one register the same list under the same
 * package id.
 *
 * `datasource` overrides the header's `defaultDatasource`, as
 * `AuthPluginOptions.manifestDatasource` does.
 *
 * `offerInviteUserAction: false` registers every object without
 * {@link INVITE_USER_ACTION}, as `AuthPluginOptions.offerInviteUserAction`
 * says. Absent or `true`, the objects are registered as authored.
 */
export function authIdentityManifest(options: { datasource?: string; offerInviteUserAction?: boolean } = {}) {
  return {
    ...authPluginManifestHeader,
    ...(options.datasource ? { defaultDatasource: options.datasource } : {}),
    objects: options.offerInviteUserAction === false ? authIdentityObjects.map(withoutInviteUserAction) : authIdentityObjects,
    objectExtensions: authObjectExtensions,
  };
}
