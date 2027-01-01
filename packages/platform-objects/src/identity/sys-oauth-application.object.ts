// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PLATFORM_ADMIN_SETTINGS_GATE } from './platform-admin-action-gate.js';

/**
 * sys_oauth_application — Registered OAuth/OIDC client application
 *
 * Backed by `@better-auth/oauth-provider`'s `oauthClient` model. Each row
 * represents an external application that has been registered to authenticate
 * users against this ObjectStack server (acting as an OpenID Connect IdP).
 *
 * The table name is preserved from the deprecated `oidc-provider` plugin
 * (which used the `oauthApplication` model name) so existing data remains
 * accessible. The new model exposes a richer set of OAuth 2.1 / OIDC
 * registration fields — see RFC 7591 (Dynamic Client Registration) and
 * RFC 8414 (Authorization Server Metadata).
 *
 * @namespace sys
 */
export const SysOauthApplication = ObjectSchema.create({
  name: 'sys_oauth_application',
  label: 'OAuth Application',
  pluralLabel: 'OAuth Applications',
  icon: 'key-round',
  color: 'purple',
  isSystem: true,
  managedBy: 'better-auth',
  // ADR-0010 §3.7 — managed by better-auth; tenants may not edit schema,
  // but may add overlay row-level config. Use `no-overlay` if you need to
  // forbid sys_metadata overlays entirely.
  protection: {
    lock: 'full',
    reason: 'Identity table managed by better-auth — see ADR-0010.',
    docsUrl: 'https://objectstack.ai/docs/permissions/locked-items',
  },
  description: 'Registered OAuth/OIDC client applications',
  displayNameField: 'name',
  nameField: 'name', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['name', 'client_id', 'type', 'disabled'],

  // Custom actions — all OAuth-application mutations are routed through
  // better-auth's `@better-auth/oauth-provider` endpoints (and a thin
  // ObjectStack-added auth route for the enable/disable toggle) rather
  // than the generic data layer, so server-side validation, secret
  // hashing, and audit hooks all run. The generic `delete` API method
  // is intentionally dropped from `apiMethods` below so the only delete
  // path is the better-auth wrapper.
  //
  // Upstream gap (re-measured 2026-08-23 against the installed
  // @better-auth/oauth-provider@1.7.1): `adminUpdateOAuthClient`
  // (`dist/authorize-Crqw4_bR.mjs:2860`) declares the stock
  // `/admin/oauth2/update-client` endpoint's Zod body schema at
  // `:2862-2889`, and `disabled` occurs zero times in that block — while
  // matching 35 other lines of the same file (`grep -c`), so the search
  // reaches the text. The column exists and the runtime honours it, but
  // no client-facing API can flip it there. We bridge the gap with
  // `POST /api/v1/auth/admin/oauth2/toggle-disabled`, registered by
  // plugin-auth, which writes through better-auth's own adapter under
  // the auth namespace (no generic data-layer bypass). When upstream
  // adds `disabled` to `adminUpdateOAuthClient`'s schema, retarget the
  // enable/disable actions and delete the bridge route.
  //
  // The two toggle predicates are guarded for the SPARSE action face (#8990),
  // and this pair is where the guard actually changes what a user sees. Both
  // reach `record_row`, and `disabled` is nullable upstream (better-auth writes
  // the column only when it is set), so a list row can carry it PROJECTED AND
  // NULL. Measured against the `@objectstack/formula` CEL engine, the old
  // spellings both broke on exactly that row: `!record.disabled` FAULTED
  // (`no such overload: !null`) — fail-closed, so the Disable button silently
  // vanished from every never-toggled application — and `record.disabled`
  // answered `null` rather than a bool.
  //
  // The rewrite is `!x` → `x != true` and bare `x` → `x == true`, not the
  // conjunction: a bare EQUALITY against a literal never faults on null (CEL
  // compares heterogeneously), so `has()` is the whole guard here, while `!`
  // and a bare truthy read are operators that need a bool and fault on one.
  // The equality form also keeps the intended meaning of a null column —
  // never disabled, so Disable is offered and Enable is not. See
  // `materializeDeclaredFields` in `@objectstack/objectql` for the rule.
  //
  // Both toggle predicates also LEAD with the platform-admin standing
  // (ADR-0068 D4): `toggle-disabled` runs the platform-admin gate and answers
  // every other caller 403 `PERMISSION_DENIED`, so the pair is offered only to
  // `current_user.isPlatformAdmin == true`, the ADR-0095 D3 PLATFORM_ADMIN
  // rung that the session payload emits and the gate judges (⛔ never a
  // `current_user.positions` read). The other three actions carry no such
  // term, deliberately: `register` is a session-only self-service mount, and
  // `rotate-secret` / `delete-client` are better-auth's own routes, which
  // authorize the application's OWNER — gating them on the standing would
  // hide a working affordance from the developer who registered the app.
  actions: [
    {
      name: 'disable_oauth_application',
      label: 'Disable OAuth Application',
      icon: 'pause-circle',
      variant: 'secondary',
      mode: 'custom',
      locations: ['record'],
      type: 'api',
      method: 'POST',
      target: '/api/v1/auth/admin/oauth2/toggle-disabled',
      // The door's platform-admin gate, declared where both action doors read it (#30771).
      requiredPermissions: [...PLATFORM_ADMIN_SETTINGS_GATE],
      requiresFeature: 'oidcProvider',
      // The confirm question rides `description`, not `confirmText`: this action
      // collects params, and the console action runner chains confirmation THEN
      // param collection, so pairing the two keys opens two dialogs for one
      // decision (#7278 ruling 2026-08-10, swept by #7309). The param dialog
      // renders this under its title — one dialog, question intact.
      description: 'Disable this OAuth application? Active access/refresh tokens issued to it will continue to be rejected at the token, authorize, and introspect endpoints. Existing integrations will stop working immediately.',
      successMessage: 'OAuth application disabled',
      refreshAfter: true,
      visible: 'current_user.isPlatformAdmin == true && has(record.disabled) && record.disabled != true',
      bodyExtra: { disabled: true },
      params: [
        { name: 'client_id', field: 'client_id', defaultFromRow: true, required: true },
      ],
      // ADR-0011 identity-actions note, bucket C: exposed, and the
      // confirmation is never relaxed.
      ai: {
        exposed: true,
        description:
          'Disable an OAuth application (the record; param: its client_id): its tokens are rejected and integrations using it stop working until it is re-enabled. Platform administrators only. Ask the human to confirm before calling.',
        requiresConfirmation: true,
      },
    },
    {
      name: 'enable_oauth_application',
      label: 'Enable OAuth Application',
      icon: 'play-circle',
      variant: 'primary',
      mode: 'custom',
      locations: ['record'],
      type: 'api',
      method: 'POST',
      target: '/api/v1/auth/admin/oauth2/toggle-disabled',
      // The door's platform-admin gate, declared where both action doors read it (#30771).
      requiredPermissions: [...PLATFORM_ADMIN_SETTINGS_GATE],
      requiresFeature: 'oidcProvider',
      // Confirm question on `description` — one dialog, not two (#7278/#7309).
      description: 'Re-enable this OAuth application? Token issuance, authorization, and introspection will resume immediately.',
      successMessage: 'OAuth application enabled',
      refreshAfter: true,
      visible: 'current_user.isPlatformAdmin == true && has(record.disabled) && record.disabled == true',
      bodyExtra: { disabled: false },
      params: [
        { name: 'client_id', field: 'client_id', defaultFromRow: true, required: true },
      ],
      // ADR-0011 identity-actions note, bucket E: exposed by plain declaration.
      ai: {
        exposed: true,
        description:
          'Re-enable a disabled OAuth application (the record; param: its client_id), so token issuance, authorization and introspection resume for that client. Platform administrators only.',
      },
    },
    {
      name: 'create_oauth_application',
      label: 'Register OAuth Application',
      icon: 'plus-circle',
      variant: 'primary',
      mode: 'create',
      locations: ['list'],
      type: 'api',
      method: 'POST',
      target: '/api/v1/auth/sys-oauth-application/register',
      requiresFeature: 'oidcProvider',
      refreshAfter: true,
      // [#24773] The form offers exactly the two application types the OAuth
      // provider judges (`@better-auth/oauth-provider` 1.7.3 declares
      // `application_type` as `web` | `native`), and the redirect-URL help
      // states that provider's redirect-URI rule per type, which the register
      // route forwards the type to. The route accepts only those two: in 18.x it
      // refuses any other present type (`user-agent-based`, `public`, ...) with
      // 400 before the provider runs; no type (absent or null) registers `web`.
      // Nothing on the server reads these options: the generic action door
      // refuses a `type: 'api'` action before its param contract runs. The
      // stored `type` column below declares the same two values [#25053]:
      // 1.7.3 writes only `web` or `native` (null for a client-metadata-document
      // client), and a row an earlier provider line stored as `user-agent-based` still reads.
      params: [
        { name: 'name', label: 'Application Name', type: 'text', required: true },
        {
          name: 'redirectURLs',
          label: 'Redirect URLs',
          type: 'textarea',
          required: true,
          helpText: 'One URL per line. Web applications need https:// on a host other than localhost or another loopback address. Native applications may also use http:// on exactly localhost, 127.0.0.1 or [::1], on any port.',
        },
        {
          name: 'type',
          label: 'Application Type',
          type: 'select',
          required: true,
          defaultValue: 'web',
          helpText: 'Choose Native for a desktop or mobile app, or for an app in local development that redirects to http://localhost.',
          options: [
            { label: 'Web', value: 'web' },
            { label: 'Native', value: 'native' },
          ],
        },
      ],
      resultDialog: {
        title: 'OAuth application registered',
        description: 'Save the client_secret now — it is shown only once and cannot be recovered. You can rotate it later if it leaks.',
        acknowledge: 'I have saved the client secret',
        fields: [
          { path: 'client.client_id', label: 'Client ID', format: 'text' },
          { path: 'client.client_secret', label: 'Client Secret', format: 'secret' },
        ],
      },
    },
    {
      name: 'rotate_client_secret',
      label: 'Rotate Client Secret',
      icon: 'refresh-cw',
      variant: 'secondary',
      mode: 'custom',
      locations: ['record'],
      type: 'api',
      method: 'POST',
      target: '/api/v1/auth/oauth2/client/rotate-secret',
      requiresFeature: 'oidcProvider',
      // Three dialogs collapse to two here, and the two that remain are the two
      // the user actually needs: this ONE param dialog (question + `client_id`),
      // then the `resultDialog` that reveals the new secret AFTER the rotation.
      // The result dialog is not part of the #7278 defect — it is a post-run
      // reveal for output shown only once, not a second pre-run decision.
      //
      // Both texts state the same cut-off, because that is what the route does:
      // better-auth's `rotateClientSecretEndpoint` (@better-auth/oauth-provider
      // 1.7.3) overwrites the client's single stored `clientSecret`, and
      // `validateClientCredentials` checks a presented secret against that one
      // value only. No previous secret is kept, so there is no grace period —
      // the old secret is refused from the moment the rotation commits.
      description: 'Rotate this OAuth client\'s secret? The previous secret will stop working immediately and any integrations using it will break until they are updated with the new secret. The new secret is shown only once.',
      refreshAfter: true,
      params: [
        { name: 'client_id', field: 'client_id', defaultFromRow: true, required: true },
      ],
      resultDialog: {
        title: 'Client secret rotated',
        description: 'Save the new secret now — it is shown only once. The previous secret has already stopped working: update every integration with the new secret.',
        acknowledge: 'I have updated my integrations',
        fields: [
          { path: 'client_secret', label: 'New Client Secret', format: 'secret' },
        ],
      },
    },
    {
      name: 'delete_oauth_application',
      label: 'Delete OAuth Application',
      icon: 'trash',
      variant: 'danger',
      mode: 'delete',
      locations: ['record'],
      type: 'api',
      method: 'POST',
      target: '/api/v1/auth/oauth2/delete-client',
      requiresFeature: 'oidcProvider',
      // Confirm question on `description` — one dialog, not two (#7278/#7309).
      description: 'Permanently delete this OAuth application? All issued tokens and consents will be invalidated and integrations using this client_id will stop working immediately. This cannot be undone.',
      successMessage: 'OAuth application deleted',
      refreshAfter: true,
      params: [
        { name: 'client_id', field: 'client_id', defaultFromRow: true, required: true },
      ],
      // ADR-0011 identity-actions note, bucket C: exposed, and the
      // confirmation is never relaxed.
      ai: {
        exposed: true,
        description:
          'Permanently delete an OAuth application (the record; param: its client_id): all tokens and consents issued to it are invalidated and its integrations stop working. This cannot be undone. Ask the human to confirm before calling.',
        requiresConfirmation: true,
      },
    },
  ],

  listViews: {
    // [#21972] Declared FIRST on purpose: a route that names no view opens the
    // first declared list view, so a caller-scoped view (`mine`) is never
    // first. Setup's `nav_oauth_apps` names this view; the Account app's entry
    // names `mine`.
    all_apps: {
      type: 'grid',
      name: 'all_apps',
      label: 'All',
      data: { provider: 'object', object: 'sys_oauth_application' },
      columns: ['name', 'client_id', 'type', 'disabled', 'created_at'],
      sort: [{ field: 'name', order: 'asc' }],
      pagination: { pageSize: 50 },
      emptyState: {
        title: 'No OAuth applications yet',
        message: 'Register an application to let its clients sign users in with this system.',
      },
    },
    mine: {
      type: 'grid',
      name: 'mine',
      label: 'My Applications',
      data: { provider: 'object', object: 'sys_oauth_application' },
      columns: ['name', 'client_id', 'type', 'disabled', 'created_at'],
      // Self-service Account view — scope to the signed-in user's own
      // registrations so they don't see other developers' apps. Admins
      // get the unfiltered `all_apps` / `active` / `disabled_apps` views
      // via the Setup → OAuth Applications nav, which names `all_apps`.
      filter: [{ field: 'user_id', operator: 'equals', value: '{current_user_id}' }],
      sort: [{ field: 'created_at', order: 'desc' }],
      pagination: { pageSize: 50 },
      emptyState: {
        title: 'You have no OAuth applications yet',
        message: 'Applications you register are listed here.',
      },
    },
    active: {
      type: 'grid',
      name: 'active',
      label: 'Active',
      data: { provider: 'object', object: 'sys_oauth_application' },
      columns: ['name', 'client_id', 'type', 'updated_at'],
      filter: [{ field: 'disabled', operator: 'equals', value: false }],
      sort: [{ field: 'name', order: 'asc' }],
      pagination: { pageSize: 50 },
      emptyState: {
        title: 'No active OAuth applications',
        message: 'An application stays active until it is disabled; disabled applications are listed under Disabled.',
      },
    },
    disabled_apps: {
      type: 'grid',
      name: 'disabled_apps',
      label: 'Disabled',
      data: { provider: 'object', object: 'sys_oauth_application' },
      columns: ['name', 'client_id', 'type', 'updated_at'],
      filter: [{ field: 'disabled', operator: 'equals', value: true }],
      sort: [{ field: 'updated_at', order: 'desc' }],
      pagination: { pageSize: 50 },
      emptyState: {
        title: 'No disabled OAuth applications',
        message: 'An application moves here when it is disabled; its clients cannot sign in until it is enabled again.',
      },
    },
  },

  // [ADR-0095 D1, 2026-10-18 note] This object's default row scope: the one policy
  // plugin-security's shipped permission sets spread for it today (the `_self`
  // carve-outs in `default-permission-sets.ts`), moved here verbatim. Layer 0 is inert
  // on this table (no organization column), so Layer 1 silence means this scope, not no
  // filter. The security plugin's row-policy collection applies it when no set the
  // caller holds carries a row policy for the object and operation; the shipped sets
  // still carry it, so their holders read as before. An `extend` contribution cannot set
  // or loosen it (refused at registration).
  defaultRowScope: {
    name: 'sys_oauth_application_self',
    operation: 'all',
    using: 'user_id == current_user.id',
  },

  fields: {
    // ── Identity ─────────────────────────────────────────────────
    id: Field.text({
      label: 'ID',
      required: true,
      readonly: true,
      group: 'System',
    }),

    name: Field.text({
      label: 'Name',
      required: false,
      searchable: true,
      maxLength: 255,
      group: 'Identity',
    }),

    icon: Field.url({
      label: 'Icon',
      required: false,
      description: 'Logo URL shown on the consent screen',
      group: 'Identity',
    }),

    uri: Field.url({
      label: 'Home URI',
      required: false,
      description: 'Public homepage of the registered client',
      group: 'Identity',
    }),

    contacts: Field.textarea({
      label: 'Contacts',
      required: false,
      description: 'JSON-serialized list of contact email addresses',
      group: 'Identity',
    }),

    tos: Field.url({
      label: 'Terms of Service',
      required: false,
      group: 'Identity',
    }),

    policy: Field.url({
      label: 'Privacy Policy',
      required: false,
      group: 'Identity',
    }),

    metadata: Field.textarea({
      label: 'Metadata',
      required: false,
      description: 'JSON-serialized application metadata',
      group: 'Identity',
    }),

    // ── OAuth Credentials ────────────────────────────────────────
    client_id: Field.text({
      label: 'Client ID',
      required: true,
      readonly: true,
      maxLength: 255,
      description: 'Public OAuth client identifier',
      group: 'Credentials',
    }),

    // Added with the stable `@better-auth/oauth-provider` 1.7 line (#3002).
    client_discovery_id: Field.text({
      label: 'Client Discovery ID',
      required: false,
      maxLength: 255,
      description:
        'Identifier the provider uses to find this client during discovery. It is not the public “Client ' +
        'ID”.',
      group: 'Credentials',
    }),

    // [#21197] `internal: true` — the client secret's stored digest is
    // withheld from every generic exit: this object's get/list doors and the
    // compliance ledger's CRUD mirror. The one-time reveal at registration and
    // rotation is the auth route's own response, never a generic read, so it
    // is unaffected. ⛔ Not `Field.secret`: the provider reads this column back
    // off the client row its storage adapter returns, to verify a presented
    // secret (ADR-0100 §B.4) — it has a readback row in plugin-auth's
    // `internal-field-readback.ts`.
    client_secret: Field.text({
      label: 'Client Secret',
      required: false,
      maxLength: 1024,
      internal: true,
      // Citation, not a re-measurement: #8011 already verified by real
      // round-trip that this column stores a SHA-256 digest and never
      // receives cleartext (#8313), so a declaration-reading survey need not
      // measure it a third time. The digest is `@better-auth/oauth-provider`'s
      // `storeClientSecret`, hashed by default whenever the jwt plugin is
      // enabled; plugin-auth's `AuthManager.buildPluginList()` wires it in the
      // oidcProvider branch.
      description: 'The secret the application proves its identity with. Only a hash of it is kept, so it is shown once: when the application is registered or its secret is rotated.',
      group: 'Credentials',
    }),

    redirect_uris: Field.textarea({
      label: 'Redirect URIs',
      required: true,
      description: 'JSON-serialized list of allowed redirect URIs',
      group: 'Credentials',
    }),

    post_logout_redirect_uris: Field.textarea({
      label: 'Post-logout Redirect URIs',
      required: false,
      description: 'JSON-serialized list of allowed post-logout redirect URIs',
      group: 'Credentials',
    }),

    // Upstream's `applicationType` (OIDC `application_type`) maps onto this
    // column — `1.7.0-rc.2` called the field `type`, stable 1.7 renamed it
    // (#3002). The column keeps its name and its data; the rename is absorbed
    // by the `applicationType: 'type'` mapping in plugin-auth's
    // `auth-schema-config.ts`.
    //
    // [#25053, ADR-0049 enforce-or-remove] The options are exactly the values
    // the column's one writer produces. `@better-auth/oauth-provider` 1.7.3
    // writes `application_type` `web` or `native` on every creation and
    // update path, and the generic data API cannot write this table
    // (`apiMethods` is `get` / `list`). It can also write `null` (a
    // client-metadata-document client that names no type), so the column
    // stays optional. The former `useragentbased` and `public` options had no
    // writer. Rows are not rewritten: a row an earlier provider line stored as
    // `user-agent-based` (never a declared value, because the string shorthand
    // strips hyphens) still reads and lists, and takes every write that leaves
    // `type` out, because the record validator judges only the keys a write
    // sends. Neither value has a hyphen, so the shorthand stores each as written.
    type: Field.select(['web', 'native'], {
      label: 'Client Type',
      required: false,
      defaultValue: 'web',
      group: 'Credentials',
    }),

    public: Field.boolean({
      label: 'Public Client',
      required: false,
      description: 'Marks the client as a public (non-confidential) OAuth client',
      group: 'Credentials',
    }),

    require_pkce: Field.boolean({
      label: 'Require PKCE',
      required: false,
      group: 'Credentials',
    }),

    token_endpoint_auth_method: Field.text({
      label: 'Token Endpoint Auth Method',
      required: false,
      maxLength: 64,
      description:
        'How the client proves who it is when it asks for a token, for example with its secret in the ' +
        'request header (`client_secret_basic`), with its secret in the request body ' +
        '(`client_secret_post`), or not at all (`none`).',
      group: 'Credentials',
    }),

    grant_types: Field.textarea({
      label: 'Grant Types',
      required: false,
      description: 'JSON-serialized list of allowed grant types',
      group: 'Credentials',
    }),

    response_types: Field.textarea({
      label: 'Response Types',
      required: false,
      description: 'JSON-serialized list of allowed response types',
      group: 'Credentials',
    }),

    scopes: Field.textarea({
      label: 'Allowed Scopes',
      required: false,
      description: 'JSON-serialized list of scopes the client may request',
      group: 'Credentials',
    }),

    // Added with the stable `@better-auth/oauth-provider` 1.7 line (#3002).
    // The plugin writes these two through the adapter, so without the
    // declarations a client registration answers 500 at the driver — the
    // failure mode `oauth-provider-schema-parity.test.ts` exists to catch.
    client_credentials_scopes: Field.textarea({
      label: 'Client-Credentials Scopes',
      required: false,
      description:
        'Scopes the client may request when it signs in as itself, with no user to consent, as a JSON list. ' +
        'What it may request on behalf of a user is in “Allowed Scopes”.',
      group: 'Credentials',
    }),

    subject_type: Field.text({
      label: 'Subject Type',
      required: false,
      maxLength: 32,
      description: 'OIDC subject type (e.g. public, pairwise)',
      group: 'Credentials',
    }),

    jwks: Field.textarea({
      label: 'JWKS',
      required: false,
      description:
        "The client's public keys (JWKS), used to check what the client signs: its requests and its proof " +
        'of identity.',
      group: 'Credentials',
    }),

    jwks_uri: Field.url({
      label: 'JWKS URI',
      required: false,
      description: 'Web address where the client publishes its public keys (JWKS).',
      group: 'Credentials',
    }),

    dpop_bound_access_tokens: Field.boolean({
      label: 'DPoP-bound Access Tokens',
      required: false,
      defaultValue: false,
      description: 'Require access tokens issued to this client to be DPoP-bound (RFC 9449)',
      group: 'Credentials',
    }),

    // ── Behaviour flags ──────────────────────────────────────────
    disabled: Field.boolean({
      label: 'Disabled',
      required: false,
      defaultValue: false,
      group: 'Behaviour',
    }),

    skip_consent: Field.boolean({
      label: 'Skip Consent',
      required: false,
      description: 'Treat as a trusted client and bypass the consent screen',
      group: 'Behaviour',
    }),

    enable_end_session: Field.boolean({
      label: 'Enable End Session',
      required: false,
      description: 'Allow the client to call the OIDC end-session endpoint',
      group: 'Behaviour',
    }),

    backchannel_logout_uri: Field.url({
      label: 'Back-channel Logout URI',
      required: false,
      description: 'OIDC back-channel logout endpoint of the client',
      group: 'Behaviour',
    }),

    backchannel_logout_session_required: Field.boolean({
      label: 'Back-channel Logout Session Required',
      required: false,
      description: 'Whether the back-channel logout token must include a sid claim',
      group: 'Behaviour',
    }),

    // ── Software statement (RFC 7591 §2.3) ───────────────────────
    software_id: Field.text({
      label: 'Software ID',
      required: false,
      maxLength: 255,
      group: 'Software',
    }),

    software_version: Field.text({
      label: 'Software Version',
      required: false,
      maxLength: 64,
      group: 'Software',
    }),

    software_statement: Field.textarea({
      label: 'Software Statement',
      required: false,
      description: 'Signed JWT asserting the client metadata (RFC 7591 §2.3)',
      group: 'Software',
    }),

    // ── Ownership / system ───────────────────────────────────────
    user_id: Field.lookup('sys_user', {
      label: 'Owner User',
      required: false,
      description: 'User who registered this application',
      group: 'System',
    }),

    reference_id: Field.text({
      label: 'Reference ID',
      required: false,
      maxLength: 255,
      description: 'Caller-supplied correlation identifier',
      group: 'System',
    }),

    created_at: Field.datetime({
      label: 'Created At',
      defaultValue: 'NOW()',
      readonly: true,
      group: 'System',
    }),

    updated_at: Field.datetime({
      label: 'Updated At',
      defaultValue: 'NOW()',
      readonly: true,
      group: 'System',
    }),
  },

  indexes: [
    { fields: ['client_id'], unique: 'global' },
    { fields: ['user_id'] },
    { fields: ['reference_id'] },
  ],

  enable: {
    trackHistory: true,
    searchable: true,
    apiEnabled: true,
    // All mutations (create/update/delete) must go through better-auth's
    // oauth-provider endpoints under /api/v1/auth/{admin/,}oauth2/* — the
    // generic data layer is read-only for this object so sysadmins cannot
    // bypass server-side OAuth validation. The Delete row action above is
    // wired to /api/v1/auth/oauth2/delete-client.
    apiMethods: ['get', 'list'],
  },
});
