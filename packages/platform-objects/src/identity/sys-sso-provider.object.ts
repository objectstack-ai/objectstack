// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PLATFORM_ADMIN_SETTINGS_GATE } from './platform-admin-action-gate.js';

/**
 * sys_sso_provider — Registered external SSO identity provider (OIDC / SAML)
 *
 * Backed by `@better-auth/sso`'s `ssoProvider` model. Each row is an external
 * IdP that THIS environment federates LOGIN to (the relying-party / client
 * side) — e.g. the customer's Okta / Entra / Google Workspace. This is the
 * per-environment SSO **mechanism** (ADR-0135 D6): OPEN, configured in the env,
 * and cloud-free for self-host.
 *
 * better-auth stores the protocol detail as a JSON blob in `oidc_config`
 * (OIDC: clientId, clientSecret, endpoints, scopes, mapping, pkce, …) or
 * `saml_config` (SAML: entryPoint, cert, identifierFormat, mapping, …) — not
 * as separate columns. Field set mirrors `@better-auth/sso@1.6.20`'s
 * `BaseSSOProvider`: issuer, oidcConfig, samlConfig, userId, providerId,
 * organizationId, domain.
 *
 * All mutations route through better-auth's `/api/v1/auth/sso/*` endpoints
 * (register / update-provider / delete-provider) so config validation and
 * secret handling run;
 * the generic data layer is read-only (see `enable.apiMethods`).
 *
 * @namespace sys
 */
export const SysSsoProvider = ObjectSchema.create({
  name: 'sys_sso_provider',
  label: 'SSO Provider',
  pluralLabel: 'SSO Providers',
  icon: 'shield-check',
  color: 'purple',
  isSystem: true,
  managedBy: 'better-auth',
  // ADR-0135 D6 — env-global, ADMIN-ONLY identity config. Two orthogonal controls,
  // both re-premised in #6964 because the mechanisms they used to name expired:
  //   • `tenancy.enabled: false` — the env IS the tenant; providers are env-wide,
  //     not org-partitioned. What this marks out of the way is now the ADR-0095
  //     D1 **Layer 0 tenant wall** (`plugin-security/tenant-layer.ts`), not the
  //     wildcard `tenant_isolation` RLS `member_default` used to ship — D1
  //     retired that policy. The consequence is unchanged: this table HAS an
  //     `organization_id` column, and better-auth writes via its adapter with no
  //     tenantId → the column is never stamped, so a wall AND-composing
  //     `organization_id == <caller org>` would deny every row. Opting out sets
  //     `tenancyDisabled`, which makes `computeTenantLayer0Filter` return `null`
  //     (platform-global object ⇒ Layer 0 contributes nothing), so admins see
  //     every env provider. This is now the ONLY thing that opens the table up:
  //     under ADR-0095 W2 the `viewAllRecords` superuser bit alone no longer
  //     crosses the wall — that takes a true `PLATFORM_ADMIN`.
  //   • `requiredPermissions: ['manage_platform_settings']` — object-level
  //     capability AND-gate (ADR-0066 D3/⑤) evaluated BEFORE the CRUD grant
  //     (`security-plugin.ts` step 1.5), so ordinary members are denied
  //     "regardless of how permissive their grants are". It no longer stands
  //     against `member_default`'s `'*': allowRead` — #5491 removed that
  //     wildcard — but against any grant on this object that an app-declared
  //     default profile or a customer-authored permission set might name.
  // Together: admins see all env providers; non-admins get 403. better-auth's
  // own endpoints already read via a system context. (Env-only object — no
  // control-plane cross-tenant risk.)
  tenancy: { enabled: false },
  requiredPermissions: ['manage_platform_settings'],
  // ADR-0010 §3.7 — managed by better-auth; tenants may not edit schema.
  protection: {
    lock: 'full',
    reason: 'Identity table managed by better-auth (@better-auth/sso) — see ADR-0135 D6.',
    docsUrl: 'https://objectstack.ai/docs/permissions/locked-items',
  },
  description: 'External SSO identity providers (OIDC / SAML) this system federates login to',
  displayNameField: 'provider_id',
  nameField: 'provider_id', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['provider_id', 'issuer', 'domain'],

  // All mutations go through @better-auth/sso's endpoints under
  // /api/v1/auth/sso/* (register / update-provider / delete-provider), directly
  // or through a plugin-auth `/admin/sso/*` bridge that re-dispatches to them,
  // rather than the generic data layer, so server-side config validation +
  // secret handling run.
  //
  // The `/admin/sso/*` bridge actions are OFFERED only to the one
  // standing their door admits (ADR-0068 D4): each bridge runs the
  // platform-admin gate before it delegates and answers every other caller
  // 403 `PERMISSION_DENIED`. So each authors
  // `visible: 'current_user.isPlatformAdmin == true'`, the ADR-0095 D3
  // PLATFORM_ADMIN rung that the session payload emits and the gate judges
  // (⛔ never a `current_user.positions` read). The object-level
  // `manage_platform_settings` requirement above is a capability, not that
  // rung, so it does not stand in for it. `delete_sso_provider` carries no
  // such term: its door is @better-auth/sso's own `/sso/delete-provider`,
  // which authorizes the provider's owner or an admin of its organization.
  actions: [
    {
      name: 'register_sso_provider',
      label: 'Register SSO Provider',
      icon: 'plus-circle',
      variant: 'primary',
      mode: 'create',
      locations: ['list'],
      type: 'api',
      method: 'POST',
      // Routed through the env-side bridge (plugin-auth `auth-plugin.ts`), which
      // reshapes these FLAT form fields into the nested `oidcConfig` body that
      // `@better-auth/sso`'s /sso/register requires, then re-dispatches to it
      // (so the admin gate + discovery hydration run). Posting straight to
      // /sso/register would drop clientId/clientSecret (top-level → Zod-stripped)
      // and persist an unusable `oidc_config = null` provider.
      target: '/api/v1/auth/admin/sso/register',
      // The door's platform-admin gate, declared where both action doors read it (#30771).
      requiredPermissions: [...PLATFORM_ADMIN_SETTINGS_GATE],
      // Platform-admin standing (ADR-0068 D4) — see the actions header above.
      visible: 'current_user.isPlatformAdmin == true',
      refreshAfter: true,
      params: [
        { name: 'providerId', label: 'Provider ID', type: 'text', required: true, helpText: 'Stable identifier, e.g. "okta" or "acme-entra".' },
        { name: 'issuer', label: 'Issuer URL', type: 'text', required: true, helpText: 'IdP issuer, e.g. https://acme.okta.com. Discovery is fetched from here unless an explicit URL is given below.' },
        { name: 'domain', label: 'Email Domain', type: 'text', required: true, helpText: 'Users with this email domain are routed to this IdP, e.g. acme.com.' },
        { name: 'clientId', label: 'Client ID', type: 'text', required: true, helpText: 'OAuth client ID issued by the IdP for this system.' },
        { name: 'clientSecret', label: 'Client Secret', type: 'password', required: true, helpText: 'OAuth client secret (stored encrypted by better-auth).' },
        // The endpoints a registration can name explicitly (#32297, #33395): the
        // five members of plugin-auth `OIDC_NAMED_ENDPOINTS`. The bridge passes
        // each under the same name into `oidcConfig`, and an endpoint the
        // registration names is trusted for that registration (plugin-auth
        // `AuthManager.ssoDiscoveryTrustedOrigins` reads the issuer and every
        // named endpoint alike), so each help text says so: it is the remedy the
        // refusal of an untrusted discovery endpoint names. An IdP whose token,
        // key or userinfo endpoint sits on another host than its issuer (Google)
        // registers from this form only when each of them is named.
        { name: 'discoveryEndpoint', label: 'Discovery URL', type: 'url', required: false, helpText: 'Optional. OIDC discovery document URL (https). Leave blank to derive `<issuer>/.well-known/openid-configuration`. An endpoint named here is trusted for this provider.' },
        { name: 'authorizationEndpoint', label: 'Authorization URL', type: 'url', required: false, helpText: 'Optional. OIDC authorization endpoint URL (https), kept instead of the one the discovery document names. An endpoint named here is trusted for this provider: name it when registration is refused because the discovery document names an authorization host the server does not trust.' },
        { name: 'tokenEndpoint', label: 'Token URL', type: 'url', required: false, helpText: 'Optional. OIDC token endpoint URL (https), kept instead of the one the discovery document names. An endpoint named here is trusted for this provider: name it when registration is refused because the discovery document names a token host the server does not trust. Google: https://oauth2.googleapis.com/token' },
        { name: 'jwksEndpoint', label: 'JWKS URL', type: 'url', required: false, helpText: 'Optional. URL of the IdP’s signing-key set (JWKS, https), kept instead of the one the discovery document names. An endpoint named here is trusted for this provider: name it when registration is refused because the discovery document names a key-set host the server does not trust. Google: https://www.googleapis.com/oauth2/v3/certs' },
        { name: 'userInfoEndpoint', label: 'Userinfo URL', type: 'url', required: false, helpText: 'Optional. OIDC userinfo endpoint URL (https), kept instead of the one the discovery document names. An endpoint named here is trusted for this provider: name it when registration is refused because the discovery document names a userinfo host the server does not trust.' },
        // The OIDC userinfo opt-out, stored as the provider's `skip_user_info`
        // (plugin-auth `sso-sign-in-options.ts`): claims come from the verified
        // ID token only. Off by default, as the column is, and labelled as the column
        // is, so the register form and Edit Sign-In Options name it alike.
        { name: 'skipUserInfo', label: 'Read Claims From the ID Token Only', type: 'boolean', required: false, helpText: 'Optional. Read the user’s claims from the verified ID token only and never call the userinfo endpoint. Microsoft Entra ID: turn this on to map "preferred_username", which its userinfo endpoint does not return.' },
        { name: 'scopes', label: 'Scopes', type: 'text', required: false, placeholder: 'openid email profile', helpText: 'Optional. Space- or comma-separated OAuth scopes. Defaults to "openid email profile".' },
        // No "Map: User ID claim" param here on purpose. `@better-auth/sso@1.7.0-rc.2`
        // retired the capability: `oidcConfig.mapping` is a `z.strictObject` with no
        // `id` member, the federated subject is hard-wired to the OIDC `sub` claim
        // (`id: readStringClaim(rawUserInfo, "sub")` / `id: idToken.sub`), and
        // `extraFields` is spread BEFORE `id` in the profile literal, so it is not an
        // escape hatch either. Offering the field made the form promise a choice the
        // runtime does not have — its only accepted values were "empty" and the `sub`
        // it already defaults to, and anything else answers 400 (see the guard in
        // plugin-auth `register-sso-provider.ts`, which stays as belt-and-braces for
        // non-form callers). Removing it restores declared = enforced.
        // The Entra ID hint is static help text, as the SAML rows below carry
        // theirs (#32297): an action param's `helpText` binds only `record`, its
        // `visible` predicate reads `current_user` / `data` / `features`, and
        // neither reads the dialog's own values, so a hint keyed on the issuer
        // host the admin types has no declarable form. The claim is never set
        // for the admin: blank still maps "email".
        { name: 'mapEmail', label: 'Map: Email claim', type: 'text', required: false, placeholder: 'email', helpText: 'Optional. Claim mapped to email. Defaults to "email". Microsoft Entra ID (issuer on login.microsoftonline.com): users without a mailbox carry no "email" claim, so map "preferred_username" (or "upn") and turn on Read Claims From the ID Token Only.' },
        { name: 'mapName', label: 'Map: Name claim', type: 'text', required: false, placeholder: 'name', helpText: 'Optional. Claim mapped to display name. Defaults to "name".' },
        // The groups claim: stored as the provider's `mapping.extraFields.groups`,
        // the member an SSO sign-in reads the user's IdP groups from to grant
        // their mapped permission sets (plugin-auth `sso-group-projection.ts`).
        { name: 'mapGroups', label: 'Map: Groups claim', type: 'text', required: false, placeholder: 'groups', helpText: 'Optional. Claim that carries the user’s groups, e.g. "groups". Each sign-in grants the permission sets mapped to those groups. Leave blank to map no groups.' },
      ],
    },
    {
      name: 'register_saml_provider',
      label: 'Register SAML Provider',
      icon: 'shield',
      variant: 'primary',
      mode: 'create',
      locations: ['list'],
      type: 'api',
      method: 'POST',
      // SAML 2.0 via @better-auth/sso (samlify-backed). Routed through the
      // env-side bridge (plugin-auth `auth-plugin.ts` → register-saml), which
      // reshapes these FLAT IdP fields into the nested `samlConfig` body that
      // @better-auth/sso's /sso/register requires (entryPoint/cert/callbackUrl/
      // spMetadata/identifierFormat), derives the per-provider ACS URL, and
      // re-dispatches to /sso/register (admin gate runs). The response returns
      // the SP ACS + metadata URLs to configure on the IdP.
      target: '/api/v1/auth/admin/sso/register-saml',
      // The door's platform-admin gate, declared where both action doors read it (#30771).
      requiredPermissions: [...PLATFORM_ADMIN_SETTINGS_GATE],
      // Platform-admin standing (ADR-0068 D4) — see the actions header above.
      visible: 'current_user.isPlatformAdmin == true',
      refreshAfter: true,
      params: [
        { name: 'providerId', label: 'Provider ID', type: 'text', required: true, helpText: 'Stable identifier, e.g. "acme-saml".' },
        { name: 'issuer', label: 'IdP Entity ID', type: 'text', required: true, helpText: 'The IdP’s SAML EntityID (issuer), e.g. https://saml.acme.com/entityid.' },
        { name: 'domain', label: 'Email Domain', type: 'text', required: true, helpText: 'Users with this email domain are routed to this IdP, e.g. acme.com.' },
        { name: 'entryPoint', label: 'IdP SSO URL', type: 'text', required: true, helpText: 'The IdP’s SAML single sign-on (redirect) endpoint that receives the SAMLRequest.' },
        { name: 'cert', label: 'IdP Signing Certificate', type: 'textarea', required: true, helpText: 'The IdP’s X.509 signing certificate (PEM body). Used to verify assertion signatures.' },
        { name: 'identifierFormat', label: 'NameID Format', type: 'text', required: false, placeholder: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress', helpText: 'Optional. Requested SAML NameID format. Defaults to the IdP’s configured format.' },
        { name: 'logoutUrl', label: 'IdP Logout URL', type: 'text', required: false, helpText: 'Optional. The IdP’s SAML single logout (redirect) endpoint. Needed only to turn on “Sign Out of the Company Sign-In Too” in Edit Sign-In Options.' },
        // Who a sign-in resolves to: the assertion attributes the user's email
        // and name are read from, stored as the provider's `mapping.email` /
        // `firstName` / `lastName` / `name` (plugin-auth `register-sso-provider.ts`,
        // "The attribute mapping"). Blank keeps the vendor's default for that
        // member. The help text names the Okta and Entra ID attribute names,
        // which differ from the defaults.
        { name: 'mapEmail', label: 'Map: Email attribute', type: 'text', required: false, placeholder: 'email', helpText: 'Optional. Assertion attribute mapped to the user’s email. Defaults to "email", then the NameID. Entra ID: http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress' },
        { name: 'mapFirstName', label: 'Map: First name attribute', type: 'text', required: false, placeholder: 'givenName', helpText: 'Optional. Assertion attribute mapped to the user’s first name. Defaults to "givenName". Entra ID: http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname' },
        { name: 'mapLastName', label: 'Map: Last name attribute', type: 'text', required: false, placeholder: 'surname', helpText: 'Optional. Assertion attribute mapped to the user’s last name. Defaults to "surname". Entra ID: http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname' },
        { name: 'mapName', label: 'Map: Display name attribute', type: 'text', required: false, placeholder: 'displayName', helpText: 'Optional. Assertion attribute mapped to the user’s full name, used when the first and last name attributes are absent. Defaults to "displayName", then the NameID. Okta: name. Entra ID: http://schemas.microsoft.com/identity/claims/displayname' },
        { name: 'mapGroups', label: 'Map: Groups attribute', type: 'text', required: false, placeholder: 'groups', helpText: 'Optional. Assertion attribute that carries the user’s groups. Each sign-in grants the permission sets mapped to those groups. Leave blank to map no groups.' },
        // The attribute the provider keys its accounts on instead of the
        // NameID, stored as `mapping.extraFields.accountKey` (plugin-auth
        // `sso-saml-account-key.ts`). Blank keeps the default.
        { name: 'mapAccountKey', label: 'Map: Account key attribute', type: 'text', required: false, placeholder: 'http://schemas.microsoft.com/identity/claims/objectidentifier', helpText: 'Optional. Assertion attribute with one stable value per person that the IdP sets and the user cannot edit (Entra ID object id, Okta user id; never an email, name or other attribute a user can change), used as the account key instead of the NameID, so a sign-in from your sign-in page and one from the IdP’s app portal reach the same account, and an email change keeps it. Leave blank for the default: Microsoft Entra ID (IdP Entity ID on sts.windows.net or login.microsoftonline.com) uses http://schemas.microsoft.com/identity/claims/objectidentifier, every other IdP the NameID. Set it when the provider is registered: accounts already made keep the key they were made with.' },
      ],
    },
    {
      name: 'request_domain_verification',
      label: 'Request Domain Verification',
      icon: 'globe',
      variant: 'secondary',
      locations: ['record'],
      type: 'api',
      method: 'POST',
      // ADR-0135 D6 (opt-in OS_SSO_DOMAIN_VERIFICATION). Asks @better-auth/sso
      // for a one-time DNS-TXT challenge and reveals the ready-to-paste record
      // ONCE via `resultDialog`. Routed through the env bridge (plugin-auth /
      // cloud AuthProxyPlugin) which reshapes the `{domainVerificationToken}`
      // response into a `{ success, data: { dnsRecordName, dnsRecordValue } }`
      // envelope. The console action runtime unwraps that envelope, so the
      // `resultDialog` field paths are relative to the inner `data` payload
      // (`dnsRecordName`, not `data.dnsRecordName`) — consistent with every
      // other object's resultDialog (create_user, two-factor, OAuth). When the
      // feature is OFF the bridge returns a clear "not enabled for this
      // environment" error instead of a bare 404.
      target: '/api/v1/auth/admin/sso/request-domain-verification',
      // The door's platform-admin gate, declared where both action doors read it (#30771).
      requiredPermissions: [...PLATFORM_ADMIN_SETTINGS_GATE],
      // Platform-admin standing (ADR-0068 D4) — see the actions header above.
      visible: 'current_user.isPlatformAdmin == true',
      params: [
        { name: 'providerId', field: 'provider_id', defaultFromRow: true, required: true },
        { name: 'domain', field: 'domain', defaultFromRow: true, required: false },
      ],
      resultDialog: {
        title: 'Verify your domain',
        description:
          'Add the DNS TXT record below at your domain’s DNS provider, then run “Verify Domain”. The token is shown once.',
        acknowledge: 'Done',
        fields: [
          { path: 'dnsRecordType', label: 'Record type', format: 'text' },
          { path: 'dnsRecordName', label: 'Name / Host', format: 'secret' },
          { path: 'dnsRecordValue', label: 'Value', format: 'secret' },
        ],
      },
      // ADR-0011 identity-actions note, bucket E: exposed by plain declaration.
      ai: {
        exposed: true,
        description:
          'Start domain verification for an SSO provider (the record; params: its providerId, optionally domain): answers the DNS TXT record to publish at the domain\'s DNS provider. Verifying the domain afterwards is a separate step for a human. Platform administrators only.',
      },
    },
    {
      name: 'verify_domain',
      label: 'Verify Domain',
      icon: 'shield-check',
      variant: 'secondary',
      locations: ['record'],
      type: 'api',
      method: 'POST',
      // ADR-0135 D6. Re-checks the DNS-TXT record and flips `domain_verified`
      // on success. Routed through the env bridge, which maps @better-auth/sso's
      // empty 204 / 502 into a clear success/error toast.
      target: '/api/v1/auth/admin/sso/verify-domain',
      // The door's platform-admin gate, declared where both action doors read it (#30771).
      requiredPermissions: [...PLATFORM_ADMIN_SETTINGS_GATE],
      // Platform-admin standing (ADR-0068 D4) — see the actions header above.
      visible: 'current_user.isPlatformAdmin == true',
      successMessage: 'Domain ownership verified',
      refreshAfter: true,
      params: [
        { name: 'providerId', field: 'provider_id', defaultFromRow: true, required: true },
      ],
    },
    {
      name: 'delete_sso_provider',
      label: 'Delete SSO Provider',
      icon: 'trash',
      variant: 'danger',
      mode: 'delete',
      locations: ['record'],
      type: 'api',
      method: 'POST',
      target: '/api/v1/auth/sso/delete-provider',
      // Confirm question on `description`, not `confirmText`: this action collects
      // params, and pairing the two keys opens two dialogs for one decision
      // (#7278 ruling 2026-08-10, swept by #7309).
      //
      // [#32085] The delete unlinks every user who signed in through the
      // provider (the vendor deletes their accounts with it), so the
      // confirmation names the count before anyone confirms: the preflight
      // reads plugin-auth's `/admin/sso/delete-impact` (platform-admin gated,
      // ADR-0068 D4) and shows how many users the delete unlinks, how many of
      // them have no other sign-in method linked (no password, no other
      // provider), and the group mappings and projected grants removed with it. The door counts again
      // when it runs and names what it removed in its answer, shown by
      // `resultDialog`.
      //
      // Users the delete leaves with no other sign-in method are signed out
      // everywhere, their API keys are suspended (restored by the owner after
      // signing in again, or by a platform administrator), their calendar
      // links are deleted for good (counted apart from the keys: a link cannot
      // be restored) unless they can still sign in with a texted code or an
      // emailed link (plugin-auth `unlinked-sign-in.ts`), and the apps they authorized lose their access; their SCIM credentials and registered
      // OAuth applications are left (plugin-auth `sso-provider-lifecycle.ts`,
      // `suspendStrandedUsers`). The sessions signed in through the provider
      // end, the deleting administrator's own included.
      description:
        'Delete this SSO provider? Every user linked to it is unlinked, including users with no other sign-in method linked (no password, no other provider). Every session signed in through it ends, your own included if you signed in through it. Users left with no other sign-in method are signed out everywhere, their API keys are suspended (the owner restores them after signing in again, or a platform administrator does), their calendar links are deleted and cannot be restored (kept for users who can still sign in with a texted code or an emailed link), and the apps they authorized lose access; their SCIM credentials and registered OAuth applications are left. Its IdP group mappings and the permission-set grants they gave are removed with it. This cannot be undone.',
      refreshAfter: true,
      params: [
        { name: 'providerId', field: 'provider_id', defaultFromRow: true, required: true },
      ],
      preflight: {
        read: { url: '/api/v1/auth/admin/sso/delete-impact?providerId=${ctx.record.provider_id}' },
        path: 'data',
        fields: [
          { path: 'summary', label: 'What this delete removes', format: 'text' },
          { path: 'linkedUsers', label: 'Users unlinked', format: 'text' },
          { path: 'usersWithoutOtherSignIn', label: 'Users with no other sign-in method linked', format: 'text' },
          { path: 'apiKeysSuspended', label: 'API keys suspended', format: 'text' },
          { path: 'calendarLinksDeleted', label: 'Calendar links deleted (cannot be restored)', format: 'text' },
          { path: 'authorizedAppsSuspended', label: 'Authorized apps whose access ends', format: 'text' },
        ],
      },
      resultDialog: {
        title: 'SSO provider deleted',
        acknowledge: 'Done',
        fields: [
          { path: 'message', label: 'Removed', format: 'text' },
        ],
      },
      // ADR-0011 identity-actions note, bucket C: exposed, and the
      // confirmation is never relaxed.
      // [#46717] What the delete ends for good stands within the first 300
      // characters: MCP `list_actions` stops a platform text there.
      ai: {
        exposed: true,
        description:
          'Delete an SSO provider (the record; param: its providerId): it unlinks every user who signed in through it and ends every session signed in through it. Its IdP group mappings and the grants they gave are removed, and users left with no other sign-in method lose their calendar links for good. Those users, with no password and no other provider linked, are also signed out everywhere, their API keys are suspended (restorable by the owner after signing in again, or a platform administrator) and the apps they authorized lose access, while their SCIM credentials and registered OAuth applications are left. The calendar links are kept for users who can still sign in with a texted code or an emailed link. The caller\'s own session ends too if signed in through the provider. Ask the human to confirm before calling, naming those counts.',
        requiresConfirmation: true,
      },
    },
    {
      name: 'edit_sso_sign_in_options',
      label: 'Edit Sign-In Options',
      icon: 'settings',
      variant: 'secondary',
      locations: ['record'],
      type: 'api',
      method: 'POST',
      // The provider's two sign-in toggles (ruling record 6718355623 on the
      // Enterprise SSO operator knobs) and its OIDC userinfo opt-out
      // (`skip_user_info`), written through @better-auth/sso's own
      // /sso/update-provider, which takes them as provider additional fields
      // (plugin-auth `sso-sign-in-options.ts`). Its writers are the provider's
      // writers: the vendor's provider-access check plus plugin-auth's
      // held-caller refusal, so no `visible` term — the same door shape as
      // `delete_sso_provider`. Both fields are `trackHistory`, so a change is
      // recorded in the audit log. No `ai` block: it changes who can sign in,
      // so it stays human-only (ADR-0011 bucket H's test).
      target: '/api/v1/auth/sso/update-provider',
      successMessage: 'Sign-in options saved',
      refreshAfter: true,
      params: [
        { name: 'providerId', field: 'provider_id', defaultFromRow: true, required: true },
        { name: 'allowIdpInitiated', field: 'allow_idp_initiated', defaultFromRow: true, required: false },
        { name: 'allowJit', field: 'allow_jit', defaultFromRow: true, required: false },
        { name: 'skipUserInfo', field: 'skip_user_info', defaultFromRow: true, required: false },
        // Ruling record 6866334319: saving it on is refused for a provider
        // that cannot honour it (a SAML provider with no IdP Logout URL, an
        // OIDC provider publishing no end_session_endpoint).
        { name: 'signOutOfIdp', field: 'sign_out_of_idp', defaultFromRow: true, required: false },
      ],
    },
    // [#32085] Edit a registered provider instead of deleting and
    // re-registering it (a delete unlinks every user of the provider). Both
    // post to plugin-auth's `/admin/sso/update-provider` bridge, which writes
    // through @better-auth/sso's own /sso/update-provider and answers only the
    // names of the fields it changed. A blank field keeps what is stored, so
    // the write-only client secret is never read back into the form. The
    // stored configuration (an `internal` field the form cannot read) says
    // which protocol a provider speaks, so both are offered on every row and
    // the bridge refuses the wrong one naming the right one. What the vendor
    // treats as the provider's identity (the SAML entity ID and SSO URL, the
    // OIDC client ID) changes only while no user is linked; a certificate or a
    // client secret changes with users linked. Platform-admin standing, as for
    // the register actions (ADR-0068 D4). No `ai` block: it changes who can
    // sign in, so it stays human-only (ADR-0011 bucket H's test).
    {
      name: 'edit_saml_provider',
      label: 'Edit SAML Settings',
      icon: 'pencil',
      variant: 'secondary',
      locations: ['record'],
      type: 'api',
      method: 'POST',
      target: '/api/v1/auth/admin/sso/update-provider',
      requiredPermissions: [...PLATFORM_ADMIN_SETTINGS_GATE],
      visible: 'current_user.isPlatformAdmin == true',
      refreshAfter: true,
      params: [
        { name: 'providerId', field: 'provider_id', defaultFromRow: true, required: true },
        { name: 'issuer', field: 'issuer', label: 'IdP Entity ID', defaultFromRow: true, required: false, helpText: 'The IdP’s SAML EntityID. Changes only while no user is linked to the provider.' },
        { name: 'entryPoint', label: 'IdP SSO URL', type: 'text', required: false, helpText: 'The IdP’s single sign-on endpoint. Leave blank to keep the stored one. Changes only while no user is linked to the provider.' },
        { name: 'cert', label: 'New IdP Signing Certificate', type: 'textarea', required: false, helpText: 'The IdP’s new X.509 signing certificate (PEM). Leave blank to keep the stored certificate.' },
        { name: 'keepCurrentCert', label: 'Keep trusting the current certificate', type: 'boolean', required: false, helpText: 'While the IdP switches over, accept assertions signed by either certificate. Edit again without this to drop the old one.' },
        { name: 'logoutUrl', label: 'IdP Logout URL', type: 'text', required: false, helpText: 'The IdP’s SAML single logout (redirect) endpoint, used when “Sign Out of the Company Sign-In Too” is on. Leave blank to keep the stored one.' },
      ],
      resultDialog: {
        title: 'SAML settings saved',
        acknowledge: 'Done',
        fields: [
          { path: 'message', label: 'Changed', format: 'text' },
        ],
      },
    },
    {
      name: 'edit_oidc_provider',
      label: 'Edit OIDC Settings',
      icon: 'pencil',
      variant: 'secondary',
      locations: ['record'],
      type: 'api',
      method: 'POST',
      target: '/api/v1/auth/admin/sso/update-provider',
      requiredPermissions: [...PLATFORM_ADMIN_SETTINGS_GATE],
      visible: 'current_user.isPlatformAdmin == true',
      refreshAfter: true,
      params: [
        { name: 'providerId', field: 'provider_id', defaultFromRow: true, required: true },
        { name: 'clientId', label: 'Client ID', type: 'text', required: false, helpText: 'OAuth client ID issued by the IdP. Leave blank to keep the stored one. Changes only while no user is linked to the provider.' },
        { name: 'clientSecret', label: 'New Client Secret', type: 'password', required: false, helpText: 'Leave blank to keep the stored secret. The stored secret is never shown.' },
        { name: 'scopes', label: 'Scopes', type: 'text', required: false, placeholder: 'openid email profile', helpText: 'Space- or comma-separated OAuth scopes, replacing the stored list. Leave blank to keep it.' },
      ],
      resultDialog: {
        title: 'OIDC settings saved',
        acknowledge: 'Done',
        fields: [
          { path: 'message', label: 'Changed', format: 'text' },
        ],
      },
    },
    // The provider's groups claim, shown and changed where the register forms
    // set it: `mapping.extraFields.groups` inside the stored protocol
    // configuration, the one place it lives. That configuration is `internal`
    // and the vendor answers no mapping, so no field of this record can carry
    // the claim; both actions go through plugin-auth bridges that read the
    // stored configuration and answer only the claim name. The edit dialog
    // shows the stored claim through its preflight read. It cannot open with
    // the claim typed into the field: a param is prefilled from the record
    // (`defaultFromRow`) or from a literal, and a preflight `seed` is
    // read-only. So an empty field keeps the stored claim, and removing it is
    // its own switch, off by default and always posted. Platform-admin
    // standing, as for the register actions (ADR-0068 D4). No `ai` block on the
    // edit: it changes what a sign-in grants, so it stays human-only (ADR-0011
    // bucket H's test, as for "Edit Sign-In Options").
    {
      name: 'show_sso_groups_claim',
      label: 'Show Groups Claim',
      icon: 'users',
      variant: 'secondary',
      locations: ['record'],
      type: 'api',
      method: 'POST',
      target: '/api/v1/auth/admin/sso/get-groups-claim',
      requiredPermissions: [...PLATFORM_ADMIN_SETTINGS_GATE],
      visible: 'current_user.isPlatformAdmin == true',
      params: [
        { name: 'providerId', field: 'provider_id', defaultFromRow: true, required: true },
      ],
      resultDialog: {
        title: 'Groups claim',
        description:
          'The OIDC claim or SAML attribute this provider reads the user’s groups from at each sign-in. Empty means the provider maps no groups. Change it with “Edit Groups Claim”.',
        acknowledge: 'Done',
        fields: [
          { path: 'groupsClaim', label: 'Groups claim', format: 'text' },
        ],
      },
    },
    {
      name: 'edit_sso_groups_claim',
      label: 'Edit Groups Claim',
      icon: 'users',
      variant: 'secondary',
      locations: ['record'],
      type: 'api',
      method: 'POST',
      target: '/api/v1/auth/admin/sso/set-groups-claim',
      requiredPermissions: [...PLATFORM_ADMIN_SETTINGS_GATE],
      visible: 'current_user.isPlatformAdmin == true',
      refreshAfter: true,
      params: [
        { name: 'providerId', field: 'provider_id', defaultFromRow: true, required: true },
        { name: 'groupsClaim', label: 'New groups claim', type: 'text', required: false, placeholder: 'groups', helpText: 'The OIDC claim or SAML attribute that carries the user’s groups. Each sign-in grants the permission sets mapped to those groups. Leave blank to keep the stored one.' },
        { name: 'removeGroupsClaim', label: 'Remove the groups claim', type: 'boolean', required: false, defaultValue: false, helpText: 'The provider then maps no groups, and each user’s next sign-in removes the permission sets it granted them from groups. Leave “New groups claim” blank with this on.' },
      ],
      preflight: {
        read: { url: '/api/v1/auth/admin/sso/groups-claim?providerId=${ctx.record.provider_id}' },
        path: 'data',
        fields: [
          { path: 'groupsClaim', label: 'Stored groups claim', format: 'text' },
        ],
      },
      resultDialog: {
        title: 'Groups claim saved',
        description: 'The groups claim this provider now reads at each sign-in. Empty means it maps no groups.',
        acknowledge: 'Done',
        fields: [
          { path: 'groupsClaim', label: 'Groups claim', format: 'text' },
        ],
      },
    },
    // The provider's attribute mapping: the IdP attributes (SAML) or claims
    // (OIDC) a sign-in reads the user's email and name from, stored as
    // `mapping.email` / `firstName` / `lastName` / `name` in the same internal
    // configuration as the groups claim, so shown and changed through
    // plugin-auth bridges on the same terms. Platform-admin standing (ADR-0068
    // D4). No `ai` block on the edit: the email member decides which account a
    // sign-in is linked to, so it stays human-only (ADR-0011 bucket H's test).
    {
      name: 'show_sso_attribute_mapping',
      label: 'Show Attribute Mapping',
      icon: 'id-card',
      variant: 'secondary',
      locations: ['record'],
      type: 'api',
      method: 'POST',
      target: '/api/v1/auth/admin/sso/get-attribute-mapping',
      requiredPermissions: [...PLATFORM_ADMIN_SETTINGS_GATE],
      visible: 'current_user.isPlatformAdmin == true',
      params: [
        { name: 'providerId', field: 'provider_id', defaultFromRow: true, required: true },
      ],
      resultDialog: {
        title: 'Attribute mapping',
        description:
          'The IdP attributes (SAML) or claims (OIDC) this provider reads the user’s email and name from at each sign-in. Empty means the default: email from "email" (SAML: then the NameID); name from "givenName" + "surname", then "displayName" (OIDC: "name"). First and last name apply to SAML only. Change it with “Edit Attribute Mapping”.',
        acknowledge: 'Done',
        fields: [
          { path: 'protocol', label: 'Protocol', format: 'text' },
          { path: 'email', label: 'Email', format: 'text' },
          { path: 'firstName', label: 'First name', format: 'text' },
          { path: 'lastName', label: 'Last name', format: 'text' },
          { path: 'name', label: 'Display name', format: 'text' },
        ],
      },
    },
    {
      name: 'edit_sso_attribute_mapping',
      label: 'Edit Attribute Mapping',
      icon: 'id-card',
      variant: 'secondary',
      locations: ['record'],
      type: 'api',
      method: 'POST',
      target: '/api/v1/auth/admin/sso/set-attribute-mapping',
      requiredPermissions: [...PLATFORM_ADMIN_SETTINGS_GATE],
      visible: 'current_user.isPlatformAdmin == true',
      refreshAfter: true,
      params: [
        { name: 'providerId', field: 'provider_id', defaultFromRow: true, required: true },
        { name: 'email', label: 'Email attribute', type: 'text', required: false, placeholder: 'email', helpText: 'The IdP attribute or claim mapped to the user’s email. Leave untouched to keep the current one; clear it to go back to the default ("email"). Entra ID SAML: http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress' },
        { name: 'firstName', label: 'First name attribute (SAML)', type: 'text', required: false, placeholder: 'givenName', helpText: 'SAML only. The assertion attribute mapped to the user’s first name. Leave untouched to keep the current one. Entra ID: http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname' },
        { name: 'lastName', label: 'Last name attribute (SAML)', type: 'text', required: false, placeholder: 'surname', helpText: 'SAML only. The assertion attribute mapped to the user’s last name. Leave untouched to keep the current one. Entra ID: http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname' },
        { name: 'name', label: 'Display name attribute', type: 'text', required: false, placeholder: 'displayName', helpText: 'The IdP attribute or claim mapped to the user’s full name (SAML: used when first and last name are absent). Leave untouched to keep the current one. Okta SAML: name. Entra ID: http://schemas.microsoft.com/identity/claims/displayname' },
      ],
      resultDialog: {
        title: 'Attribute mapping saved',
        description: 'The attributes or claims this provider now reads the user’s email and name from at each sign-in. Empty means the default applies.',
        acknowledge: 'Done',
        fields: [
          { path: 'email', label: 'Email', format: 'text' },
          { path: 'firstName', label: 'First name', format: 'text' },
          { path: 'lastName', label: 'Last name', format: 'text' },
          { path: 'name', label: 'Display name', format: 'text' },
        ],
      },
    },
  ],

  listViews: {
    all: {
      type: 'grid',
      name: 'all',
      label: 'All',
      data: { provider: 'object', object: 'sys_sso_provider' },
      columns: ['provider_id', 'issuer', 'domain', 'domain_verified', 'allow_idp_initiated', 'allow_jit', 'sign_out_of_idp', 'created_at'],
      sort: [{ field: 'provider_id', order: 'asc' }],
      pagination: { pageSize: 50 },
      // Per-object empty state — the shared identity-object copy ("created
      // automatically … cannot be added here") is wrong for this object, which
      // HAS a "Register SSO Provider" action. Point admins at it instead.
      emptyState: {
        title: 'No SSO providers yet',
        message: 'Register your organization’s external IdP — OIDC (Okta, Entra, Auth0, …) with “Register SSO Provider”, or SAML 2.0 with “Register SAML Provider”. Members whose email domain matches can then sign in through it.',
        icon: 'log-in',
      },
    },
  },

  fields: {
    id: Field.text({ label: 'ID', required: true, readonly: true, group: 'System' }),

    provider_id: Field.text({
      label: 'Provider ID',
      required: true,
      searchable: true,
      maxLength: 255,
      description: 'Stable provider identifier (unique within the environment)',
      group: 'Identity',
    }),

    issuer: Field.text({
      label: 'Issuer',
      required: true,
      maxLength: 2048,
      description: 'IdP issuer URL',
      group: 'Identity',
    }),

    domain: Field.text({
      label: 'Email Domain',
      required: true,
      maxLength: 255,
      description: 'Email domain routed to this IdP (e.g. acme.com)',
      group: 'Identity',
    }),

    domain_verified: Field.boolean({
      label: 'Domain Verified',
      defaultValue: false,
      readonly: true,
      // ADR-0135 D6 — domain verification (see the actions below).
      description:
        'Whether DNS ownership of the email domain has been proven. Set by “Verify Domain” after the DNS TXT record resolves. Managed by better-auth — not directly editable. Only enforced when domain verification is enabled for the environment.',
      group: 'Identity',
    }),

    // [#21197] `internal: true` on both protocol blobs. They are the IdP
    // trust configuration and can carry credential material: a SAML blob may
    // hold service-provider private keys, and an OIDC blob written before the
    // #8009 lift still holds its client secret in cleartext until the boot
    // migration moves it. The declaration keeps both off every generic exit —
    // the data path's get/list doors and the compliance ledger's CRUD mirror.
    // ⛔ Not `Field.secret`: better-auth's sso plugin reads both blobs back off
    // the rows its storage adapter returns (ADR-0100 §B.4). `internal` is
    // read-side only; both have readback rows in plugin-auth's
    // `internal-field-readback.ts`, and the #8009 client-secret injection and
    // legacy migration read `oidc_config` through the same recovery.
    oidc_config: Field.textarea({
      label: 'OIDC Config',
      required: false,
      internal: true,
      description: 'The OIDC connection settings, as JSON: client ID, endpoints, scopes and attribute mapping. The secret is kept in “OIDC Client Secret”. Maintained by the system.',
      group: 'Protocol',
    }),

    saml_config: Field.textarea({
      label: 'SAML Config',
      required: false,
      internal: true,
      description: 'The SAML connection settings, as JSON: sign-in address, certificate, name ID format and attribute mapping. Maintained by the system.',
      group: 'Protocol',
    }),

    // Per-provider sign-in options (ruling record 6718355623), written as
    // @better-auth/sso provider additional fields `allowIdpInitiated` /
    // `allowJit` (plugin-auth `sso-sign-in-options.ts`). Both widen who can
    // sign in, so both default OFF and both are `trackHistory`: a change
    // writes its own audit-log line.
    allow_idp_initiated: Field.boolean({
      label: 'Allow IdP-Initiated Sign-In',
      defaultValue: false,
      trackHistory: true,
      description:
        'Accept a sign-in that starts at the identity provider (an unsolicited SAML response, or an OIDC callback with no state) instead of at this system. Off by default: an IdP-initiated SAML response is not bound to any request this system made. Change it with “Edit Sign-In Options”.',
      group: 'Identity',
    }),

    allow_jit: Field.boolean({
      label: 'Allow Just-in-Time Provisioning',
      defaultValue: false,
      trackHistory: true,
      description:
        'Under the invite-only audience posture, create an account for a person who signs in through this provider without an account or an invitation. Off by default: such a person is refused. Other postures provision as before. Change it with “Edit Sign-In Options”.',
      group: 'Identity',
    }),

    // The OIDC userinfo opt-out, written as the @better-auth/sso provider
    // additional field `skipUserInfo` (plugin-auth `sso-sign-in-options.ts`).
    // On, the provider's claims (email, name, groups) come from the verified
    // ID token only and its userinfo endpoint is not called: the vendor reads
    // claims from userinfo ALONE whenever one is configured, and Microsoft
    // Entra ID's userinfo carries no `groups`, `preferred_username` or `upn`.
    // `trackHistory`, like the two toggles above: it changes what a sign-in
    // reads about the person.
    skip_user_info: Field.boolean({
      label: 'Read Claims From the ID Token Only',
      defaultValue: false,
      trackHistory: true,
      description:
        'OIDC only. Read the email, name and groups from the identity provider’s verified ID token and do ' +
        'not call its userinfo endpoint. Turn it on for Microsoft Entra ID, whose userinfo answer carries ' +
        'no groups and no user name. Off by default: a provider with a userinfo endpoint reads its claims ' +
        'from that answer. Change it with “Edit Sign-In Options”.',
      group: 'Identity',
    }),

    // "Sign out of the company sign-in too" (ruling record 6866334319),
    // written as the @better-auth/sso provider additional field
    // `signOutOfIdp` (plugin-auth `sso-sign-out-of-idp.ts`). Off by default;
    // `trackHistory` like the sign-in options: a change is audited. On, a
    // sign-out of a session that started at this provider also ends the
    // identity provider's session (SAML single logout, OIDC RP-initiated
    // logout), and the IdP's signed logout messages are accepted.
    sign_out_of_idp: Field.boolean({
      label: 'Sign Out of the Company Sign-In Too',
      defaultValue: false,
      trackHistory: true,
      description:
        'When someone signs out, also sign them out of the identity provider, so the next sign-in through it asks for their credentials again (for shared computers). SAML: single logout, which needs the IdP Logout URL; logout messages from the identity provider are accepted only when signed. OIDC: the identity provider’s end-session endpoint, read from its discovery document. Off by default: signing out ends only this system’s session. Change it with “Edit Sign-In Options”.',
      group: 'Identity',
    }),

    user_id: Field.lookup('sys_user', {
      label: 'Registered By',
      required: false,
      description: 'User who registered this provider',
      group: 'System',
    }),

    organization_id: Field.text({
      label: 'Organization',
      required: false,
      maxLength: 255,
      description: 'Organization scope (when org-scoped SSO is used)',
      group: 'System',
    }),

    created_at: Field.datetime({ label: 'Created At', defaultValue: 'NOW()', readonly: true, group: 'System' }),
    updated_at: Field.datetime({ label: 'Updated At', defaultValue: 'NOW()', readonly: true, group: 'System' }),
  },

  indexes: [
    { fields: ['provider_id'], unique: 'global' },
    { fields: ['domain'] },
    { fields: ['user_id'] },
  ],

  enable: {
    trackHistory: true,
    searchable: true,
    apiEnabled: true,
    // Mutations go through /api/v1/auth/sso/* (register / delete-provider);
    // the generic data layer is read-only so sysadmins cannot bypass
    // server-side validation / secret handling.
    apiMethods: ['get', 'list'],
  },
});
