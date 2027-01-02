// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { F } from '@objectstack/spec/shared';

/**
 * sys_account — System Account Object
 *
 * OAuth / credential provider account record.
 * Backed by better-auth's `account` model with ObjectStack field conventions.
 *
 * @namespace sys
 */
export const SysAccount = ObjectSchema.create({
  name: 'sys_account',
  label: 'Account',
  pluralLabel: 'Accounts',
  icon: 'link',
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
  description: 'OAuth and authentication provider accounts',
  // [ADR-0079] The record title is `display_title`, a text formula over the
  // columns `titleFormat` named. With no pointer declared, the registry's
  // designate-only pass stamped `nameField: 'id'` (the first title-eligible
  // field), so a renderer honouring ADR-0079's order (an explicit `nameField`
  // wins over `titleFormat`) drew the raw id as the record page's H1. The
  // retired `titleFormat` template beside it is gone (refused at save and by
  // `os validate`); `identity-display-title.test.ts` holds the formula to the
  // text that template drew.
  displayNameField: 'display_title',
  nameField: 'display_title', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['provider_id', 'user_id', 'account_id'],

  // Custom actions — sysadmins routinely need to revoke a user's OAuth
  // link (e.g. when an SSO provider is decommissioned or the user
  // requests it). Better-auth exposes `/unlink-account { accountId }` for
  // this, where `accountId` is the account ROW id (better-auth 1.7 narrowed
  // the body from the old `{ providerId, accountId }` pair, and `accountId`
  // no longer means the provider's id for the user — that field is now
  // `accountId`). The form is locked to the row's values so it acts
  // as a one-click confirmation rather than a free-form edit.
  //
  // There is deliberately no LINK action. `link_social` was retired under
  // ADR-0049 enforce-or-remove: it navigated to a GET of the POST-only
  // social sign-in route and offered a fixed provider list, so it was dead
  // on every boot. Linking is the signed-in `POST /api/v1/auth/link-social`
  // (SDK `auth.accounts.linkSocial`), which answers the provider URL; a
  // console surface for it reads the configured providers from
  // `/auth/config`, never a static option list.
  actions: [
    {
      name: 'unlink_account',
      label: 'Unlink Account',
      icon: 'unlink',
      variant: 'danger',
      mode: 'delete',
      locations: ['record'],
      type: 'api',
      target: '/api/v1/auth/unlink-account',
      // Confirm question on `description`, not `confirmText`: this action collects
      // params, and pairing the two keys opens two dialogs for one decision
      // (#7278 ruling 2026-08-10, swept by #7309).
      description: 'Unlink this identity link? The user will no longer be able to sign in with this provider until they re-link it.',
      successMessage: 'Identity link removed',
      refreshAfter: true,
      params: [
        { name: 'accountId', field: 'id', defaultFromRow: true, required: true },
      ],
      // ADR-0011 identity-actions note, bucket C: exposed, and the
      // confirmation is never relaxed.
      ai: {
        exposed: true,
        description:
          'Unlink an external sign-in provider from the user\'s account (the record; param: its accountId): they can no longer sign in with that provider until they link it again. Ask the human to confirm before calling.',
        requiresConfirmation: true,
      },
    },
  ],

  listViews: {
    // [#21972] Declared FIRST on purpose: a route that names no view opens the
    // first declared list view, so a caller-scoped view (`mine`) is never
    // first. The Account app's `nav_account_linked` named `mine` until it
    // became the Linked accounts page (ADR-0166 D5), which reads better-auth's
    // `/list-accounts` instead; Setup's
    // "Identity Links" entry, which named this view, left the menu (#23803)
    // for the User record page's Linked Accounts tab.
    all_links: {
      type: 'grid',
      name: 'all_links',
      label: 'All',
      data: { provider: 'object', object: 'sys_account' },
      columns: ['provider_id', 'user_id', 'account_id', 'created_at', 'updated_at'],
      sort: [{ field: 'created_at', order: 'desc' }],
      pagination: { pageSize: 100 },
    },
    mine: {
      type: 'grid',
      name: 'mine',
      label: 'My Links',
      data: { provider: 'object', object: 'sys_account' },
      columns: ['provider_id', 'account_id', 'created_at', 'updated_at'],
      filter: [{ field: 'user_id', operator: 'equals', value: '{current_user_id}' }],
      sort: [{ field: 'provider_id', order: 'asc' }],
      pagination: { pageSize: 50 },
    },
    by_provider: {
      type: 'grid',
      name: 'by_provider',
      label: 'By Provider',
      data: { provider: 'object', object: 'sys_account' },
      columns: ['provider_id', 'user_id', 'account_id', 'created_at'],
      sort: [{ field: 'provider_id', order: 'asc' }, { field: 'created_at', order: 'desc' }],
      grouping: { fields: [{ field: 'provider_id', order: 'asc', collapsed: false }] },
      pagination: { pageSize: 100 },
    },
  },
  
  // [ADR-0095 D1, 2026-10-18 note] This object's default row scope: the one policy
  // plugin-security's shipped permission sets used to spread for it, moved here
  // verbatim; the sets no longer carry a copy (#24164 ruling E′ item 3's follow-up).
  // Layer 0 is inert on this table (no organization column), so Layer 1 silence means
  // this scope, not no filter. The security plugin's row-policy collection applies it
  // when no set the caller holds carries a row policy for the object and operation —
  // so to every shipped set's holder, whose reads and explain name this scope. An
  // `extend` contribution cannot set or loosen it (refused at registration).
  defaultRowScope: {
    name: 'sys_account_self',
    operation: 'select',
    using: 'user_id == current_user.id',
  },

  fields: {
    id: Field.text({
      label: 'Account ID',
      required: true,
      readonly: true,
    }),

    // [ADR-0079] The record title (`nameField` above). A formula is computed on
    // read and has no stored column. Every source column is required, so the
    // expression needs no null guard.
    display_title: Field.formula({
      label: 'Title',
      returnType: 'text',
      expression: F`record.provider_id + ' - ' + record.account_id`,
      description: 'Record title: the provider and the account id it issued (computed on read)',
    }),
    
    created_at: Field.datetime({
      label: 'Created At',
      defaultValue: 'NOW()',
      readonly: true,
    }),
    
    updated_at: Field.datetime({
      label: 'Updated At',
      defaultValue: 'NOW()',
      readonly: true,
    }),
    
    provider_id: Field.text({
      label: 'Provider ID',
      required: true,
      // [commit 3954fb7df] Transitive bound: SSO-registered providers are the widest
      // producer, and sys_sso_provider.provider_id declares maxLength: 255;
      // better-auth's built-in social providers are short fixed slugs.
      maxLength: 255,
      description: 'OAuth provider identifier (google, github, etc.)',
    }),

    account_id: Field.text({
      label: 'Provider Account ID',
      required: true,
      // [commit 3954fb7df] Bound from the identity-provider norms for the two federated
      // shapes this column stores: an OIDC `sub` MUST NOT exceed 255 ASCII
      // chars (OIDC Core §2) and a SAML persistent/transient NameID MUST NOT
      // exceed 256 chars (SAML Core 2.0 §8.3.7/§8.3.8) — 256 is the wider of
      // the two, and comfortably above the 191 better-auth's own MySQL schema
      // enforces on this column.
      maxLength: 256,
      description: "User's ID in the provider's system",
    }),
    
    user_id: Field.lookup('sys_user', {
      label: 'User',
      required: true,
      description: 'Link to user table',
    }),
    
    // ── Live third-party credentials (never on the generic data path) ──────
    //
    // [#7987] These three columns hold the user's LIVE bearer credentials for
    // SOMEONE ELSE'S service — the tokens ObjectStack received from Google,
    // GitHub, an OIDC IdP — in cleartext. better-auth writes them plain here:
    // its `account.encryptOAuthTokens` option is not set (see
    // `AUTH_ACCOUNT_CONFIG` in plugin-auth's `auth-schema-config.ts`), so
    // `setTokenUtil` stores the value verbatim.
    //
    // Before `internal: true` they serialized on the generic data path, on an
    // object that declares `apiEnabled: true, apiMethods: ['get','list']`:
    //
    //  - an ADMIN read every user's tokens (list, get-by-id, `?select=`);
    //  - a MEMBER read their own, because the `sys_account_self` RLS policy
    //    (`plugin-security/objects/default-permission-sets.ts`) grants
    //    `select` on `user_id == current_user.id`. That arm is the one this
    //    object does NOT share with `sys_session`: it converts a short-lived,
    //    revocable ObjectStack session bearer into the user's long-lived
    //    third-party REFRESH token, which survives revocation here entirely.
    //
    // Neither collector reached them: `maskSecretFields` collects by field
    // TYPE (`textarea` is not `secret`/`password`) *and* exempts objects with
    // `managedBy: 'better-auth'` — which this object is — so the one mask that
    // could have applied was exempt by construction (#7902's survey result).
    //
    // `internal: true` is the same flag #7728 minted for `sys_api_key.key` and
    // #7823 applied to `sys_session.token`: the engine OMITS the key from
    // find/findOne results, on the default projection and when a client names
    // the column in `?select=`. Storage, filtering and indexing are untouched.
    //
    // ⛔ NOT retyped to `Field.secret()`, deliberately. better-auth owns every
    // write to this object through its own adapter; routing them through the
    // engine's encrypt-on-write path would sit between better-auth and its
    // adapter. `Field.password()` is inert for the two reasons above (type-keyed
    // collection + the `better-auth` exemption).
    //
    // ⚠️ better-auth READS these back off adapter result rows — measured, and
    // the load-bearing risk this card was parked on:
    // `internalAdapter.findAccounts(userId)` (no projection) feeds
    // `resolveUserAccount`, and `/get-access-token`, `/account-info` and
    // `/refresh-token` then read `account.refreshToken` / `.accessToken` /
    // `.idToken` off those rows. The read strip alone would make the refresh
    // exchange answer `REFRESH_TOKEN_NOT_FOUND` and hand back an empty access
    // token. They are re-attached at better-auth's own storage seam through
    // the privileged accessor — `internal-field-readback.ts` in plugin-auth,
    // over `Engine.resolveInternalField` (#8118) — exactly as #7823 did for
    // `sys_session.token`. ⛔ Do not add an engine-side carve-out.
    access_token: Field.textarea({
      label: 'Access Token',
      required: false,
      internal: true,
      description: "Live OAuth access token issued by the provider — never returned on the data API; better-auth reads it back through the engine's privileged internal-field accessor",
    }),

    refresh_token: Field.textarea({
      label: 'Refresh Token',
      required: false,
      internal: true,
      description: 'Live OAuth refresh token — long-lived and not revoked by revoking an ObjectStack session; never returned on the data API',
    }),

    id_token: Field.textarea({
      label: 'ID Token',
      required: false,
      internal: true,
      description: 'OIDC ID token issued by the provider — never returned on the data API',
    }),
    
    access_token_expires_at: Field.datetime({
      label: 'Access Token Expires At',
      required: false,
    }),
    
    refresh_token_expires_at: Field.datetime({
      label: 'Refresh Token Expires At',
      required: false,
    }),
    
    scope: Field.text({
      label: 'OAuth Scope',
      required: false,
    }),
    
    // [commit d6e80b28b] `internal: true` — never returned on the generic data path.
    // Both columns below are one-way password hashes (ADR-0100's third
    // channel), and BOTH serialized on `/api/v1/data/sys_account` before this
    // flag: to an admin for every user's row, and to a member for their own
    // (the `sys_account_self` RLS policy grants `select` on `user_id ==
    // current_user.id`). Neither credential collector catches them —
    // `collectMaskedReadFields` keys on the field TYPE (`secret` / `password`)
    // and additionally exempts `managedBy: 'better-auth'` objects, which this
    // one is, while these are `text` / `textarea` columns. The flag is the
    // third channel's answer, and it is the same disposition #7728 reached for
    // `sys_api_key.key` — also a stored hash, also ruled unfit to serialize
    // through the API face. Serving a password hash hands out an offline
    // cracking target; the history ring multiplies it.
    //
    // ⚠️ Flagging a column STARVES every reader that takes it off a result
    // row — with no `isSystem` carve-out, by #7728's design. Both columns have
    // such readers, and each is recovered through the engine's privileged
    // accessor (`Engine.resolveInternalField`, #8118) rather than by punching a
    // hole in the strip: better-auth's adapter reads via the readback seam in
    // `plugin-auth/src/internal-field-readback.ts`, and plugin-auth's own
    // raw-engine readers (the ADR-0069 D1 reuse ring, the dev seed-admin
    // probe) via `recoverInternalFieldsForSystemRead` in that same module.
    password: Field.text({
      label: 'Password Hash',
      required: false,
      internal: true,
      description: 'Hashed password for email/password provider',
    }),

    // ADR-0069 D1 — bounded ring of previous password hashes (JSON array of
    // strings), used to reject password reuse on change/reset. Maintained by
    // the auth manager; never exposed in UI.
    previous_password_hashes: Field.textarea({
      label: 'Previous Password Hashes',
      required: false,
      readonly: true,
      hidden: true,
      internal: true,
      description:
        'Hashes of earlier passwords, as JSON. They only serve to stop a password from being reused; the ' +
        'setting “Password history (no reuse)” limits how many are kept. Maintained by the system.',
    }),

    // ADR-0166 D8 rule 10 — the hold a directory sync, or a platform
    // administrator, puts on this binding while the vendor no longer finds the
    // person. Kept on the binding, so an unlink, a reset or a deletion takes
    // the hold with it. Written only by plugin-auth's directory door
    // (`directory-door.ts`); better-auth is oblivious to all four.
    held_at: Field.datetime({
      label: 'Sign-in Held Since',
      required: false,
      readonly: true,
      hidden: true,
      description: 'Since when this sign-in method signs nobody in, because the organization directory may no longer hold the person. Empty: not held.',
    }),

    // Text, not a lookup: a lookup would clear it when that administrator is
    // deleted, and an empty value says that the sync placed the hold.
    held_by: Field.text({
      label: 'Sign-in Held By',
      required: false,
      readonly: true,
      hidden: true,
      description: 'The id of the platform administrator who held this sign-in method. Empty for a hold the directory sync placed by itself.',
    }),

    hold_notice_at: Field.datetime({
      label: 'Hold Notice Sent',
      required: false,
      readonly: true,
      hidden: true,
      description: 'When the directory sync last told the platform administrators about this hold.',
    }),

    hold_return_from: Field.datetime({
      label: 'Return Counted From',
      required: false,
      readonly: true,
      hidden: true,
      description: 'The day the 30 days for an automatic return are counted from, once the directory sync has disabled the account during this hold.',
    }),
  },
  
  indexes: [
    { fields: ['user_id'], unique: false },
    // #17440 — the ONLY account identity key. better-auth 1.7.3 rolled the
    // issuer-scoped identity back (better-auth/better-auth#10909):
    // `AccountKey` is `(providerId, accountId)` again and `account.issuer` is
    // gone from its `get-tables`, so this pair is what `findAccountByKey`
    // resolves on and what the physical table must enforce.
    //
    // ⚠️ It is NARROWER than the pair it replaces. Two rows sharing
    // (provider_id, account_id) and differing only in the retired `issuer`
    // were legal under the old key and collide under this one — which is why
    // the column drop is gated behind the `os migrate` preflight
    // (`sys-account-issuer-retirement`), never behind this constraint failing
    // mid-apply.
    { fields: ['provider_id', 'account_id'], unique: 'global' },
  ],
  
  enable: {
    trackHistory: false,
    fieldHistory: false, // [#36290] keeps this object's "no history": values off in the activity stream
    searchable: false,
    apiEnabled: true,
    // #1591 — reads only: writes are refused by the identity write guard
    // (ADR-0092 D2) and owned by better-auth. HTTP answers 405 before the 403.
    apiMethods: ['get', 'list'],
  },
});
