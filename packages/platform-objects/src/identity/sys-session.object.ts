// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { F } from '@objectstack/spec/shared';

/**
 * sys_session — System Session Object
 *
 * Active user session record for the ObjectStack platform.
 * Backed by better-auth's `session` model with ObjectStack field conventions.
 *
 * The `token` field is hidden by default — sessions are managed by the
 * auth plugin, not edited manually. Admins see session metadata
 * (user, expiry, IP, active context) without exposing the token value.
 *
 * @namespace sys
 */
export const SysSession = ObjectSchema.create({
  name: 'sys_session',
  label: 'Session',
  pluralLabel: 'Sessions',
  icon: 'key',
  color: 'purple',
  isSystem: true,
  managedBy: 'better-auth',

  // [#7826] ADR-0057 lifecycle — ordinary expired sessions are swept by the
  // Reaper; revoked TOMBSTONES are spared ENTIRELY.
  //
  // `onlyWhen` here is load-bearing, not defensive. The #7732 tombstone write
  // (`plugin-auth`'s `reconcileSessionDelete`) BACKDATES `expires_at` to
  // `now - 1000` and clears nothing, so a tombstone is a strict SUPERSET of an
  // ordinary row that looks MAXIMALLY expired. A `ttl` keyed on `expires_at`
  // without this filter would therefore reap the ADR-0069 D4 audit records
  // FIRST AND HARDEST — the very rows it exists to preserve — and no existing
  // test would go red. The canonical null predicate (`{$null: true}`, commit 801296050)
  // is what lets that exclusion be declared HERE, in the object file, instead
  // of hiding in a plugin registration one package away.
  //
  // ⚠️ Deliberate consequence, stated rather than left implicit: tombstones are
  // never swept, so `sys_session` still grows without bound on that arm. How
  // long a revoked-session tombstone is retained is compliance / audit-trail
  // policy and is the maintainer's to settle (#7826's hard fence) — this
  // declaration picks no window for it.
  //
  // `1d` (a grace day AFTER `expires_at` passes) matches `sys_device_code`,
  // the only other `managedBy: 'better-auth'` transient object.
  lifecycle: {
    class: 'transient',
    ttl: {
      field: 'expires_at',
      expireAfter: '1d',
      onlyWhen: { revoked_at: { $null: true } },
    },
  },

  // ADR-0010 §3.7 — managed by better-auth; tenants may not edit schema,
  // but may add overlay row-level config. Use `no-overlay` if you need to
  // forbid sys_metadata overlays entirely.
  protection: {
    lock: 'full',
    reason: 'Identity table managed by better-auth — see ADR-0010.',
    docsUrl: 'https://objectstack.ai/docs/permissions/locked-items',
  },
  // Neutral on purpose: the console draws the OBJECT description as
  // the subtitle of every list view, and the `revoked` view lists ended
  // sessions, so a description that says "active" is false there.
  description: 'User sessions',
  displayNameField: 'user_id',
  nameField: 'user_id', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['user_id', 'ip_address', 'expires_at'],

  // Custom actions — sessions are managed by better-auth (generic CRUD
  // suppressed). "Sign out other devices" is the high-value self-service
  // affordance every IdP exposes. Maps to better-auth's
  // `revoke-other-sessions` endpoint which terminates every session for
  // the current user except the one making the request.
  actions: [
    {
      name: 'revoke_my_other_sessions',
      label: 'Sign out other devices',
      icon: 'log-out',
      variant: 'danger',
      locations: ['list'],
      type: 'api',
      target: '/api/v1/auth/revoke-other-sessions',
      confirmText: 'Sign out of every other device where you\'re currently logged in? Your current session will remain active.',
      successMessage: 'All other sessions revoked',
      refreshAfter: true,
      // ADR-0011 identity-actions note, bucket C: exposed, and the
      // confirmation is never relaxed.
      ai: {
        exposed: true,
        description:
          'Sign the caller out on every other device; the current session stays signed in. Use when the user suspects their account is in use elsewhere. Ask the human to confirm before calling.',
        requiresConfirmation: true,
      },
    },
    {
      name: 'revoke_session',
      label: 'Revoke Session',
      icon: 'log-out',
      variant: 'danger',
      mode: 'delete',
      // `record`, not `record_row`: a list page draws no control on its rows,
      // so a row-only action is reached by right-click or a one-row selection
      // alone. `record` also puts it on the record page and the side preview,
      // where an administrator looking at one session expects to end it.
      locations: ['record'],
      type: 'api',
      // Keyed on the row's `id` — every list row carries it — and resolved to
      // the session SERVER-side by plugin-auth's `sys-session/revoke` door, so
      // the `internal` token below is never sent to or from the console. That
      // door admits the session's owner (better-auth's own `/revoke-session`)
      // and, for another user's session, a platform administrator (ADR-0068
      // D2). ⛔ Never key this action on `token`: no read path serves it, so a
      // row can never supply it.
      target: '/api/v1/auth/sys-session/revoke',
      recordIdParam: 'sessionId',
      confirmText: 'Revoke this session? The user will be signed out from that device.',
      successMessage: 'Session revoked',
      refreshAfter: true,
      // ADR-0011 identity-actions note, bucket C: exposed, and the
      // confirmation is never relaxed.
      ai: {
        exposed: true,
        description:
          'Revoke a sign-in session (the record), signing its user out on that device. Ask the human to confirm before calling.',
        requiresConfirmation: true,
      },
    },
  ],

  // [#7732] A `revoked_at` row is a TOMBSTONE — an ended session kept as the
  // ADR-0069 D4 audit record of its ending, not a session. Since the
  // interactive revoke stamps the row instead of deleting it, the two
  // session-listing views filter tombstones out (`revoke_session` still makes
  // the row leave the grid, exactly as it did when the row was deleted), and
  // the audit trail those columns exist for gets a view of its own — otherwise
  // the fields would be written and still readable nowhere, which is the same
  // declared-≠-enforced gap one layer up.
  //
  // Both session-listing views carry `device` and `last_activity_at`: two
  // sessions of one user otherwise read identically (same user, organization
  // and creation minute), and an administrator who cannot tell which device a
  // row is revokes both. The device and the last request are what tell them
  // apart. `device` names the browser and the system in words; the raw
  // `user_agent` it is read from stays on the record page, since a one-line
  // cell cuts the user agent before the part that tells browsers apart. The
  // revoked view is an audit trail ordered by `revoked_at` and is left as it
  // was.
  listViews: {
    // [#21972] Declared FIRST on purpose: a route that names no view opens the
    // first declared list view, so a caller-scoped view (`mine`) is never
    // first. Setup's `nav_sessions` names this view; the Account app's entry
    // names `mine`.
    all_sessions: {
      type: 'grid',
      name: 'all_sessions',
      label: 'All',
      data: { provider: 'object', object: 'sys_session' },
      columns: ['user_id', 'device', 'ip_address', 'last_activity_at', 'active_organization_id', 'created_at', 'expires_at'],
      filter: [{ field: 'revoked_at', operator: 'is_null' }],
      sort: [{ field: 'created_at', order: 'desc' }],
      pagination: { pageSize: 50 },
    },
    mine: {
      type: 'grid',
      name: 'mine',
      label: 'My Sessions',
      data: { provider: 'object', object: 'sys_session' },
      columns: ['device', 'ip_address', 'last_activity_at', 'active_organization_id', 'created_at', 'expires_at'],
      filter: [
        { field: 'user_id', operator: 'equals', value: '{current_user_id}' },
        { field: 'revoked_at', operator: 'is_null' },
      ],
      sort: [{ field: 'created_at', order: 'desc' }],
      pagination: { pageSize: 50 },
    },
    revoked: {
      type: 'grid',
      name: 'revoked',
      label: 'Revoked',
      data: { provider: 'object', object: 'sys_session' },
      columns: ['user_id', 'ip_address', 'revoked_at', 'revoke_reason', 'created_at'],
      filter: [{ field: 'revoked_at', operator: 'is_not_null' }],
      sort: [{ field: 'revoked_at', order: 'desc' }],
      pagination: { pageSize: 50 },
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
    name: 'sys_session_self',
    operation: 'all',
    using: 'user_id == current_user.id',
  },

  fields: {
    // ── Session owner & expiry ──────────────────────────────────
    user_id: Field.lookup('sys_user', {
      label: 'User',
      required: true,
      searchable: true,
      group: 'Session',
    }),

    expires_at: Field.datetime({
      label: 'Expires At',
      required: true,
      group: 'Session',
    }),

    // ── ADR-0069 D4 — session controls (idle / absolute / revoke) ──
    last_activity_at: Field.datetime({
      label: 'Last Activity At',
      required: false,
      readonly: true,
      group: 'Session',
      description: 'Timestamp of the last request on this session; drives idle-timeout. System-managed.',
    }),
    revoked_at: Field.datetime({
      label: 'Revoked At',
      required: false,
      readonly: true,
      group: 'Session',
      description: 'When set, this session was revoked (idle / absolute-max / concurrent-cap / admin / organization membership ended). System-managed.',
    }),
    revoke_reason: Field.select({
      label: 'Revoke Reason',
      required: false,
      readonly: true,
      group: 'Session',
      // [#15784] The options ARE the published vocabulary: every value the auth
      // plugin writes here, and nothing else, held equal to its producers by
      // `plugin-auth/forced-reset-revoke-reason-vocabulary.test.ts`. A readonly
      // select does not refuse a stored value outside the list, so a row an
      // older or newer version wrote stays readable and shows its raw value.
      // An existing text column is left as it is: the schema diff reads a select
      // over TEXT or varchar as no drift.
      // Every value before `organization_membership_ended` is either a TIMER
      // (idle_timeout, absolute_max, concurrent_cap) or an interactive revoke
      // (user_revoked, admin — `plugin-auth/session-tombstone.ts`); that one is
      // the first AUTHORIZATION-EVENT cause, written when the membership
      // backing a session's active organization ends and the user holds no
      // other. ⛔ It is a COURTESY, never the enforcement: the wall is the
      // per-request membership check in `resolve-authz-context.ts`.
      // `admin_password_reset` is the second authorization-event cause: an
      // administrator's forced password reset revoked the session
      // (`plugin-auth/forced-reset-revocation.ts`, `FORCED_RESET_REVOKE_REASON`).
      // `dev_seed_retired` is the same revocation run at boot outside
      // development mode on an account still on its development-seed password
      // (`plugin-auth/dev-seed-credential-retirement.ts`,
      // `DEV_SEED_RETIRED_REVOKE_REASON`): no administrator reset anything.
      // `password_reset` is its self-service counterpart: a completed password
      // reset ended the session (the reset doors in `INTERACTIVE_REVOKE_REASON`,
      // `plugin-auth/session-tombstone.ts`).
      // `ip_not_allowed` is a session control beside the timers: the
      // organization's own allowed IP ranges (`access_policy`, ADR-0069 TL;DR 6)
      // no longer admit the address the session was read from, judged on a
      // session read through a door (`enforceSessionControls`,
      // `plugin-auth/auth-manager-password-session-policy.ts`).
      // `sso_provider_deleted`: the SSO provider the session was signed in
      // through (`sso_provider_id`) was deleted, which ends the sessions a
      // sign-in through it opened, and every session of a user it left with
      // no other sign-in method (`plugin-auth/sso-provider-lifecycle.ts`).
      // `sso_sign_in_renewal`: on a deployment that uses single sign-on, a
      // session that does not record how it was signed in
      // (`sso_provider_recorded` not set, no `sso_provider_id`: opened before
      // sessions recorded it, or by an earlier version's node during an
      // upgrade) was ended at a boot or at a provider delete, so its owner
      // signs in once more (`plugin-auth/sso-sign-in-renewal.ts`).
      options: [
        { label: 'Idle too long', value: 'idle_timeout' },
        { label: 'Maximum length reached', value: 'absolute_max' },
        { label: 'Too many sessions', value: 'concurrent_cap' },
        { label: 'Address not allowed', value: 'ip_not_allowed' },
        { label: 'Ended by the user', value: 'user_revoked' },
        { label: 'Ended by an administrator', value: 'admin' },
        { label: 'Organization membership ended', value: 'organization_membership_ended' },
        { label: 'Password reset by the user', value: 'password_reset' },
        { label: 'Password reset by an administrator', value: 'admin_password_reset' },
        { label: 'Development password retired', value: 'dev_seed_retired' },
        { label: 'Single sign-on provider deleted', value: 'sso_provider_deleted' },
        { label: 'New sign-in needed', value: 'sso_sign_in_renewal' },
      ],
      description:
        'Why the session ended early. “New sign-in needed” means the session did not record how it was signed in, so its owner signs in once more.',
    }),

    // ── How the session was obtained ─────────────────────────────
    // Written once, by plugin-auth, on a session an SSO sign-in minted
    // (`plugin-auth/sso-session-provider.ts`). Deleting that provider revokes
    // the live sessions naming it.
    sso_provider_id: Field.text({
      label: 'SSO Provider',
      required: false,
      maxLength: 255,
      readonly: true,
      group: 'Session',
      description:
        'The SSO provider this session was signed in through, if any. Deleting that provider ends the session. System-managed.',
    }),

    // Written by plugin-auth when the session is opened, never afterwards by
    // anyone else: `true` says this session records how it was signed in, its
    // SSO provider in `sso_provider_id` or none there (a password or any other
    // sign-in). Unset on a session an earlier version opened, including one an
    // earlier version's node opens during a rolling upgrade, and on an SSO
    // sign-in until its provider is written. On a deployment that uses single
    // sign-on, such a session is ended at every boot and at a provider delete
    // (`plugin-auth/sso-sign-in-renewal.ts`).
    // ⛔ No `defaultValue`: the schema sync would render it as the column's
    // physical DEFAULT, and every row an earlier version's node writes would
    // then read as marked.
    // `internal`: no read path serves it; plugin-auth filters on it under the
    // system context only.
    sso_provider_recorded: Field.boolean({
      label: 'Sign-in Recorded',
      required: false,
      readonly: true,
      hidden: true,
      internal: true,
      group: 'Session',
      description:
        'Whether this session records how it was signed in (its SSO provider, or none). System-managed; never served.',
    }),

    // ── Active context (multi-org/team) ──────────────────────────
    active_organization_id: Field.lookup('sys_organization', {
      label: 'Active Organization',
      required: false,
      group: 'Context',
    }),

    active_team_id: Field.lookup('sys_team', {
      label: 'Active Team',
      required: false,
      group: 'Context',
      // A team record derives no Sessions list: its only header action signs out the caller's own devices.
      relatedList: false,
    }),

    // ── Client fingerprint ───────────────────────────────────────
    ip_address: Field.text({
      label: 'IP Address',
      required: false,
      maxLength: 45, // Support IPv6
      group: 'Client',
    }),

    user_agent: Field.textarea({
      label: 'User Agent',
      required: false,
      group: 'Client',
    }),

    // [ruling 7406030545] The device in words ("Chrome · macOS"), read from
    // `user_agent` on every read: no stored column, nothing to keep current.
    // `user_agent` itself stays plain text with no `format` (ruling 6455478505):
    // the reading is done here, in the data, never by a renderer face.
    //
    // Classified with `contains` alone, so the ORDER of each chain is the rule:
    //  - system: an iPhone or iPad says "like Mac OS X", so iOS is asked before
    //    macOS, which is asked by "Macintosh"; an Android phone says "Linux",
    //    so Android is asked before Linux.
    //  - browser: Edge says "Chrome" and "Safari", so it is asked first
    //    ("Edg" covers Edg/, EdgA/ and EdgiOS/); Chrome says "Safari", so it
    //    is asked before Safari; Firefox and Chrome on iOS say "FxiOS" and
    //    "CriOS" and also "Safari". Safari is named only on an Apple system.
    // A client either chain does not recognise (a script, an SDK, ChromeOS)
    // reads as its raw user agent, never as "Unknown"; a session with no user
    // agent reads empty. A Chromium browser that also says "Chrome" (Opera,
    // Samsung Internet) reads as Chrome.
    device: Field.formula({
      label: 'Device',
      returnType: 'text',
      group: 'Client',
      expression: F`cel.bind(ua, coalesce(record.user_agent, ''),
        isBlank(trim(ua)) ? '' : cel.bind(platform,
          contains(ua, 'like Mac OS X') ? 'iOS'
          : contains(ua, 'Android') ? 'Android'
          : contains(ua, 'Windows') ? 'Windows'
          : contains(ua, 'Macintosh') ? 'macOS'
          : contains(ua, 'Linux') ? 'Linux'
          : '', cel.bind(browser,
          contains(ua, 'Edg') ? 'Edge'
          : contains(ua, 'Firefox') || contains(ua, 'FxiOS') ? 'Firefox'
          : contains(ua, 'Chrome') || contains(ua, 'CriOS') ? 'Chrome'
          : contains(ua, 'Safari') && (platform == 'iOS' || platform == 'macOS') ? 'Safari'
          : '', platform == '' || browser == '' ? ua : browser + ' · ' + platform)))`,
      description:
        'The browser and system the session was signed in from, read from the user agent (computed on read); '
        + 'the raw user agent when either is not recognised.',
    }),

    // ── Admin (managed by better-auth `admin` plugin) ────────────
    impersonated_by: Field.lookup('sys_user', {
      label: 'Impersonated By',
      required: false,
      group: 'Admin',
      description: 'User id of the admin that started this impersonation session, if any.',
    }),

    // ── Secret (hidden by default) ──────────────────────────────
    //
    // [#7823] `internal: true` is what makes the description below TRUE. It was
    // false on every build before this flag existed: `hidden` is a UI contract
    // ("Hidden from default UI"), never a serialization one, and the engine's
    // credential read mask collects by field TYPE — so this `text` column was
    // collected by nothing and the token came back on the generic data path.
    //
    // Measured on a real engine: an ADMIN caller got this column on list, on
    // get-by-id for ANOTHER user's session, and on an explicit `?select=id,token`.
    // The disclosure is admin-cross-user — a member's own reads are self-scoped
    // and the `sys_session_self` RLS policy already answers 404 across users.
    //
    // This column is a LIVE BEARER CREDENTIAL, which is where it differs from
    // its `sys_api_key.key` sibling (#7728): that one is a SHA-256 hash, while
    // the value here was replay-proven — a member's token, read off the data API
    // by an admin, authenticates as that member when sent as `Authorization:
    // Bearer <token>`. Disclosure is impersonation, not merely exposure.
    //
    // Still `text`, deliberately. `Field.secret` would encrypt at rest and
    // replace the column with a `sys_secret` ref, destroying the by-token
    // session lookup better-auth performs on every authenticated request — i.e.
    // it would break authentication to fix a disclosure. `password` is inert
    // here: the read mask skips `password` on `managedBy: 'better-auth'`
    // objects, and collects by TYPE anyway, so a `text` column is never
    // collected regardless. `internal` is read-side only: storage, the unique
    // index on `token` and the verifier's filter are all untouched.
    token: Field.text({
      label: 'Session Token',
      required: true,
      // [commit 3954fb7df] Bound from better-auth 1.7.1's own MySQL schema: a unique
      // string column is emitted as varchar(255) (get-migration.mjs), and the
      // producer writes generateId(32) — 32 chars. 255 admits everything the
      // upstream schema admits, and lets the unique index exist on MySQL.
      maxLength: 255,
      hidden: true,
      readonly: true,
      internal: true,
      description: 'Opaque session token — never exposed in UI',
      group: 'Secret',
    }),

    // ── System ───────────────────────────────────────────────────
    id: Field.text({
      label: 'Session ID',
      required: true,
      readonly: true,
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
    { fields: ['token'], unique: 'global' },
    { fields: ['user_id'], unique: false },
    { fields: ['expires_at'], unique: false },
    { fields: ['sso_provider_id'], unique: false },
  ],

  enable: {
    trackHistory: false,
    fieldHistory: false, // [#36290] keeps this object's "no history": values off in the activity stream
    searchable: false,
    apiEnabled: true,
    // #1591 — reads only: writes are refused by the identity write guard
    // (ADR-0092 D2) and owned by better-auth. HTTP answers 405 before the 403.
    apiMethods: ['get', 'list'],
    clone: false,
  },
});
