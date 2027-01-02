// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0105 D7 / ADR-0092 D2] Extension fields ObjectStack adds to
 * better-auth-managed objects, and which of them a generic write surface may
 * edit.
 *
 * ## Two field populations on one table
 *
 * A `managedBy: 'better-auth'` object carries two kinds of column:
 *
 *  - **Protocol fields** — better-auth's own (`email`, `slug`, `sys_member.role`,
 *    …). Mutations must flow through better-auth's endpoints so hashing, token
 *    signing, invitation flows and membership invariants all fire. The identity
 *    write guard rejects direct writes to them, full stop.
 *  - **Extension fields** — columns ObjectStack (or an app) adds for platform
 *    concerns better-auth knows nothing about: `sys_user.manager_id`,
 *    `sys_organization.require_mfa`, and the ADR-0105 D6 group-structure
 *    fields. better-auth never reads or writes these, so they can be edited
 *    through the ordinary path under normal FLS / `requiredPermissions`.
 *
 * A field is an extension field because **better-auth does not write it**, not
 * because ObjectStack finds it useful. `auth-schema-config.ts` is where that is
 * decided: a column named in one of its `AUTH_*` mappings is a column
 * better-auth addresses, so it belongs to the protocol population no matter how
 * platform-flavoured its name looks (#7820 removed `sys_user.phone_number` on
 * exactly that evidence).
 *
 * ADR-0092 made the *guard* registry-driven with a per-object update whitelist;
 * `sys_user → {name, image}` was its first and only entry. This module is the
 * home for the rest, so "which fields on a managed table are ours, and which of
 * those are editable" is answered in ONE place instead of per call site.
 *
 * ## The collision rule (D7)
 *
 * An extension field name must NEVER collide with better-auth's own schema
 * surface for that table. A collision would silently transfer ownership of a
 * column on a library upgrade — our writes would start clobbering better-auth
 * state, or vice versa, with no error anywhere. `managed-extension-fields.test.ts`
 * derives better-auth's real field surface from `getAuthTables()` at the PINNED
 * version and fails the build on any overlap, so the upgrade that would cause
 * this is the moment someone finds out.
 *
 * That derivation loads the plugin set the auth manager actually assembles —
 * feature-flagged-off plugins included, because the column has to exist before
 * the flag can be turned on. A narrower set answers green about columns it is
 * not looking at (#7820).
 *
 * D7 catches only the OVERLAP — a field on both sides. A better-auth upgrade
 * that adds a field we have nothing named like sails straight through it and
 * fails at runtime instead (`team.memberCount`, #3624). That complementary
 * direction — every column better-auth writes must be provisioned — is gated
 * by `better-auth-schema-parity.test.ts`.
 */

/** Object name → the extension fields ObjectStack declares on it. */
export const MANAGED_EXTENSION_FIELDS: Readonly<Record<string, ReadonlySet<string>>> = {
  sys_user: new Set([
    'manager_id',
    'primary_business_unit_id',
    'ai_access',
    // `phone_number` was declared here until #7820 and is better-auth's, not
    // ours: `AUTH_PHONE_NUMBER_USER_FIELDS` in auth-schema-config.ts has
    // shipped the explicit `phoneNumber → phone_number` mapping since #2766,
    // so the `phoneNumber` plugin writes that exact column whenever it is
    // enabled. The entry was invisible to D7 only because the guard derived
    // its surface from one plugin (see the test's widened derivation).
    // Nothing generic could write it either way — it was never in
    // MANAGED_EXTENSION_EDITABLE_FIELDS — and the admin bulk-import path that
    // does upsert it runs under a system context off its own field list
    // (`SYS_USER_IMPORT_UPDATE_FIELDS`), not off this map.
    'source',
    // #13881 — the user's own notification language (maintainer ruling
    // 2026-09-01), read per recipient by service-messaging after fan-out.
    // better-auth neither reads nor writes it, and it is deliberately NOT a
    // better-auth `additionalFields` entry (the `ai_access` note in
    // auth-manager.ts: better-auth SELECTs explicit columns, so an env that
    // has not run schema-sync would break getSession). Declared here so the
    // D7 collision guard proves better-auth's user schema owns no `locale`
    // at the pinned version — and that proof is exactly what a widening
    // needed, since a generically-writable column colliding with better-auth's
    // own surface is how ownership transfers silently on a library bump.
    // Generically editable since the 2026-09-03 ruling: see the editable map
    // below.
    'locale',
    // ADR-0151 D1 — the AI service account's kind and its accountable owner.
    // better-auth neither reads nor writes either (not `additionalFields`, for
    // the `ai_access` reason above); declared so D7 proves better-auth's user
    // schema owns neither name at the pinned version. Never generically
    // editable: the kind is fixed at creation, the owner moves only through
    // the change-owner door (`service-account-identity.ts`).
    'principal_kind',
    'accountable_user_id',
    // The development seed's stamp (`dev-seed-credential.ts`). better-auth
    // neither reads nor writes it (not `additionalFields`, for the `ai_access`
    // reason above); declared so D7 proves better-auth's user schema owns no
    // such name at the pinned version. Never generically editable: the seed
    // writes it and `os user set-password` clears it, both as the system.
    'dev_seed_credential',
    // #42235 — why the platform placed a ban (a closed code beside the vendor's
    // free-text `ban_reason`, the `sys_api_key.revoked_reason` precedent).
    // better-auth neither reads nor writes it (not `additionalFields`, for the
    // `ai_access` reason above: better-auth would SELECT it on every
    // getSession); the ban write lands it through the data engine
    // (`user-ban-write.ts`). Declared so D7 proves better-auth's user schema
    // owns no such name at the pinned version. Never generically editable: it
    // decides who may lift an AI service account's stop
    // (`service-account-stop-guard.ts`) and which ban the directory lifts.
    'ban_cause',
    // ADR-0166 D8 rule 10 — what a ban and its end leave for the directory
    // sync, written in the ban write itself (`directory-ban-history.ts`).
    // Never generically editable: they decide whether the sync may disable.
    'ban_ended_at',
    'ban_lifted_at',
    'directory_disable_lifted_at',
  ]),
  // ADR-0166 D8 rule 10 — the directory hold, kept on the binding it holds and
  // written only by the directory door (`directory-door.ts`). Never
  // generically editable: a held binding signs nobody in.
  sys_account: new Set(['held_at', 'held_by', 'hold_notice_at', 'hold_return_from']),
  sys_organization: new Set([
    // ADR-0069 D3 — the toggle-era per-org MFA column. Retired: an
    // organization's multi-factor level is its `access_policy.mfa_required`
    // setting (`organization-access-policy.ts`), and the boot move
    // (`migrateLegacyOrganizationRequireMfa`) carries a stored `true` there
    // and clears the column. Still ours (the column is still provisioned, so
    // the move can read it); no longer editable — see below.
    'require_mfa',
    // ADR-0105 D6 — group structure. Reporting dimension ONLY: no permission
    // inheritance walks this reference (lint-enforced).
    'parent_organization_id',
    'sort_order',
    // #14238 (maintainer ruling 2026-09-02, option A) — the organization's
    // IANA zone, the root default of the `sys_business_unit.timezone`
    // inheritance chain. better-auth neither reads nor writes it, and it is
    // deliberately NOT a better-auth `additionalFields` entry (the `locale`
    // note above: better-auth SELECTs explicit columns). Declared here so the
    // D7 collision guard proves better-auth's organization schema owns no
    // `timezone` at the pinned version. Generically editable — see below.
    'timezone',
  ]),
  sys_api_key: new Set([
    // `sys_api_key` is `managedBy: 'better-auth'` (which is what puts it under
    // the D2 guard), but the table is hand-rolled ObjectStack: better-auth's
    // `apiKey` plugin is not loaded at all, `packages/core/src/security/
    // api-key.ts` verifies the rows and `packages/runtime/src/domains/keys.ts`
    // mints them. So EVERY column on this object is an extension field.
    //
    // [#8287] That sentence used to sit above a set containing `revoked`
    // alone — the declaration and its own doc comment disagreeing, in the one
    // file whose job is to answer "which columns here are ours". The set is
    // now what the comment always said it was. This is a widening of the
    // DECLARATION only, not of any permission: `MANAGED_EXTENSION_FIELDS`
    // answers "is this column ObjectStack's?", while what a generic write
    // surface may actually touch is `MANAGED_EXTENSION_EDITABLE_FIELDS` below
    // — still `revoked` and nothing else.
    'name',
    'prefix',
    'user_id',
    // [#8287] The organization this key authenticates into, stamped once on
    // the mint path from the minter's active organization. Deliberately NOT in
    // the editable map: re-pointing an existing credential at another
    // organization is privilege transfer, exactly like re-owning it via
    // `user_id`. A key's reach is decided at mint time, under the membership
    // check, or not at all.
    'active_organization_id',
    'scopes',
    'expires_at',
    'last_used_at',
    // #7727 — the revoke/restore lifecycle flag; the one generically-writable
    // column here (see the editable map).
    'revoked',
    // Why a key was revoked, where the reason decides who may restore it
    // (`admin_password_reset`, `dev_seed_retired` and `administrator_suspended`:
    // a platform administrator only). Deliberately NOT in the editable map: an
    // owner who could clear it could restore the key the reset, the retirement
    // or the administrator closed. Its stamps are the forced reset and the
    // development-seed retirement (`forced-reset-revocation.ts`) and the
    // restore guard's own write on a platform administrator's revoke
    // of a key they do not own; its one keeper is `api-key-restore-guard.ts`.
    'revoked_reason',
    'key',
  ]),
  sys_invitation: new Set([
    // ADR-0105 D8 — placement intent. NOT generically editable (absent from
    // the editable map below): these decide RBAC placement, so they are set
    // ONLY at issuance through better-auth's invite endpoint, where the
    // `invitation-placement` service authorizes them against the issuer's
    // adminScope (ADR-0090 D12). A generic edit surface would be an
    // escalation path around that gate.
    'business_unit_id',
    'positions',
    // What became of the invitation mail: the projection
    // `invitation-delivery-outcome.ts` writes from the mail's `sys_email` row,
    // or from a send refused before any row. better-auth neither reads nor
    // writes either; declared so D7 proves its invitation schema owns neither
    // name at the pinned version. NOT generically editable: the server writes
    // them under the system context, and a user-context write is refused.
    'delivery_status',
    'delivery_error',
  ]),
};

/**
 * Object name → the extension fields a generic write surface (edit form, data
 * API) may update, subject to the usual FLS / `requiredPermissions` checks.
 *
 * A subset of {@link MANAGED_EXTENSION_FIELDS} by construction: listing a field
 * as ours does NOT make it editable. `manager_id` / `primary_business_unit_id`
 * / `ai_access` stay admin-surface-only (ADR-0092 D1's tier table), and
 * `primary_business_unit_id` is a projection plugin-sharing maintains — a hand
 * edit would be overwritten on the next reconcile.
 *
 * ⚠️ `sys_user` is the ONE object here whose entry does not itself register a
 * whitelist. `auth-plugin.ts` skips it in the registration loop and registers
 * `SYS_USER_PROFILE_EDIT_FIELDS` (`sys-user-writable-fields.ts`) instead,
 * because that table is tiered
 * (form vs. import) and this map is not. So the entry below is a DECLARATION
 * that must agree with the tiered constant, not a second opening — and
 * `managed-extension-fields.test.ts` pins it as a subset of the registered
 * whitelist, which is the direction that matters: a name here that the guard
 * never admits is a declared-but-unenforced write, the exact ADR-0049 shape.
 */
export const MANAGED_EXTENSION_EDITABLE_FIELDS: Readonly<Record<string, ReadonlySet<string>>> = {
  // [2026-09-03 ruling, option B] The user's own notification language. The
  // whole of `sys_user`'s editable extension surface: `manager_id`,
  // `ai_access` and `primary_business_unit_id` stay admin-surface-only, and
  // this entry does not change that. Registered through
  // `SYS_USER_PROFILE_EDIT_FIELDS` — see the warning above.
  sys_user: new Set(['locale']),
  sys_organization: new Set([
    // `require_mfa` left this list with the multi-factor levels: a value
    // written here would be read by nothing (ADR-0049), so the guard strips it.
    'parent_organization_id',
    'sort_order',
    // #14238 — the hierarchy's root default is a value an administrator SETS;
    // a column the guard strips on every user-context write would be a root
    // default nobody can set. Same tier as the D6 pair.
    // What reaches the row is still judged by the column itself:
    // `valueDomain: 'iana_time_zone'` refuses a non-member on the write path
    // (`org-hierarchy-timezone-write-contract.test.ts` drives both layers).
    'timezone',
  ]),
  // #7727 — revoking a leaked API key is a product operation, and before this
  // entry no product route performed it: `sys_api_key`'s own row actions
  // declare a PATCH, the object's method gate answered 405, and behind that
  // the guard had no whitelist to consult, so the 403 was equally certain.
  // Scoping the opening to this ONE column is the point — `key` stays
  // unwritable (a rotated hash would silently mint a key nobody holds),
  // `user_id` stays unwritable (re-owning a key is privilege transfer), and
  // `expires_at` stays on the mint path. Enforcement of the flag already
  // works: the verifier filters `revoked: false` and re-checks the row, so a
  // flipped bit takes effect on the very next `x-api-key` call.
  sys_api_key: new Set(['revoked']),
};

/** The extension fields declared on `object`, or an empty set. */
export function managedExtensionFields(object: string): ReadonlySet<string> {
  return MANAGED_EXTENSION_FIELDS[object] ?? new Set<string>();
}

/** The generically-editable extension fields on `object`, or an empty set. */
export function managedExtensionEditableFields(object: string): ReadonlySet<string> {
  return MANAGED_EXTENSION_EDITABLE_FIELDS[object] ?? new Set<string>();
}
