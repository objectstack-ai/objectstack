// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { PermissionSetSchema, type PermissionSet } from '@objectstack/spec/security';
import {
  ADMIN_FULL_ACCESS,
  ADMIN_FULL_ACCESS_CAPABILITIES,
  ORGANIZATION_ADMIN,
  ORGANIZATION_ADMIN_NO_BYPASS,
  BUILTIN_IDENTITY_ORG_ADMIN,
  BUILTIN_IDENTITY_ORG_OWNER,
  BUILTIN_IDENTITY_ORG_EXTERNAL,
  MEMBERSHIP_ROLE_DELEGATED_ADMIN,
} from '@objectstack/spec';
import {
  MCP_AGENT_PERMISSION_SET_READ,
  MCP_AGENT_PERMISSION_SET_WRITE,
  MCP_AGENT_PERMISSION_SET_RESTRICTED,
} from '@objectstack/spec/ai';
import { SysUser } from '@objectstack/platform-objects/identity';

/**
 * Identity tables managed by the better-auth plugin (see
 * `packages/platform-objects/src/identity/`). Mutations to these tables
 * MUST flow through the better-auth API endpoints (sign-up, password
 * reset, organization invite/remove-member, api-key/create, …) rather
 * than the generic CRUD pipeline so that password hashing, token
 * signing, email verification, invitation flows and scope hashing all
 * fire correctly.
 *
 * The default member/viewer permission sets therefore explicitly DENY
 * `allowCreate / allowEdit / allowDelete` on these objects while still
 * permitting reads (subject to the rest of the RLS chain). Admin
 * permission sets keep their `*` wildcard so they can rescue data
 * directly when needed.
 *
 * ⚠️ "Subject to the rest of the RLS chain" is the load-bearing half, and it is
 * a BLANKET grant — read this list as objects whose object-level read bit is
 * open, each narrowed (or not) by whatever `rowLevelSecurity` its holder's sets
 * declare for it or, where they declare none, by the object's own declared
 * default row scope (`defaultRowScope`; see "Identity tables scoped by their
 * own declaration" below). An object named here with NEITHER is org-wide
 * readable by every authenticated member. That is intended for the
 * staff-directory shapes (`sys_member`, `sys_user` via
 * `sys_user_org_members`) and was NOT intended for `sys_invitation`
 * (maintainer ruling 2026-08-12) — see `sys_invitation_self` below. Do not
 * "fix" a future instance of this class by editing the blanket: dropping
 * `allowRead` here retires the read on every listed object at once, and it
 * would take the invitee's own row with it. The per-object row scope is the
 * narrow instrument.
 *
 * This is the COMPILE-TIME BASELINE. At `kernel:ready` it is unioned with the
 * live registry by `applyManagedWriteDenies` (see `managed-object-write-denies.ts`),
 * which injects a deny entry for every registered `managedBy: 'better-auth'`
 * object the baseline missed — so a newly-declared identity table is covered
 * automatically without editing this list. The baseline still matters: it covers
 * the pre-`kernel:ready` window and hook-less test-stub kernels where the
 * registry may be empty. `objects/default-permission-sets.test.ts` pins this
 * list bidirectionally against the `@objectstack/platform-objects` schemas so it
 * cannot silently rot again (the drift that motivated ADR-0092's registry-driven
 * rule).
 */
export const BETTER_AUTH_MANAGED_OBJECTS = [
  'sys_user',
  'sys_account',
  'sys_session',
  'sys_organization',
  'sys_member',
  'sys_invitation',
  'sys_team',
  'sys_team_member',
  'sys_api_key',
  'sys_two_factor',
  'sys_verification',
  'sys_jwks',
  'sys_device_code',
  // Stable @better-auth/scim 1.7.x model set (#3653). The ObjectStack-owned
  // `sys_scim_connection_credential` is deliberately NOT here — it declares
  // `managedBy: 'engine-owned'` (plugin-auth's SCIM connection service is its
  // only writer) and is capability-gated rather than blanket-readable.
  'sys_scim_connection_binding',
  'sys_scim_group',
  'sys_scim_group_member',
  'sys_scim_identity_tombstone',
  'sys_scim_projection_grant',
  'sys_scim_subject',
  'sys_scim_user',
  'sys_sso_provider',
  'sys_oauth_application',
  'sys_oauth_access_token',
  'sys_oauth_refresh_token',
  'sys_oauth_consent',
  'sys_oauth_resource',
  'sys_oauth_client_resource',
  'sys_oauth_client_assertion',
] as const;

const denyWritesOnManagedObjects = (): Record<string, {
  allowRead: boolean;
  allowCreate: boolean;
  allowEdit: boolean;
  allowDelete: boolean;
}> => Object.fromEntries(
  BETTER_AUTH_MANAGED_OBJECTS.map((name) => [
    name,
    { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
  ]),
);

/*
 * ── IDENTITY TABLES SCOPED BY THEIR OWN DECLARATION ─────────────────────────
 *
 * [#24164 ruling E′ item 3; #20001, #20027] The identity tables whose row scope
 * is the OBJECT'S OWN declaration (`defaultRowScope`) and no policy in any set
 * below. The security plugin's collection applies an object's default wherever
 * the caller's held sets carry no row policy for that object and operation
 * (`object-default-row-scope.ts`), so every holder of these sets — in every
 * composition, a deployment that composes no platform baseline
 * (`fallbackPermissionSet: null`) included — reads these tables under their
 * default, and explain names it as the object's (`via: 'object_default'`). The
 * sets used to repeat each literal for the no-baseline deployment; the
 * declarations made the repetition redundant and it was removed, rows unmoved
 * (`shipped-sets-identity-default-row-scope.test.ts` pins both).
 *
 * The tables, and the declared scope each one reads under:
 *   - the seven `@better-auth/scim` projection tables: `_self`
 *     (`user_id == current_user.id`) on the four that name the user a row is
 *     about (`sys_scim_user`, `sys_scim_subject`, `sys_scim_projection_grant`,
 *     `sys_scim_identity_tombstone`), `_none` (`id == null`, no row) on the
 *     three that name none (`sys_scim_group`, `sys_scim_group_member`,
 *     `sys_scim_connection_binding`). None carries a tenant column, so Layer 0
 *     is inert on them and an unscoped read is every organization's rows;
 *   - the two credential tables, `sys_verification` and `sys_jwks`: `_none`.
 *     Both are `private`, but the blanket above gives them an EXPLICIT read
 *     entry, which `private` does not keep off; their declared scope is what
 *     holds "DENY for non-admins by design";
 *   - `sys_account`, `sys_team_member`, `sys_oauth_access_token`,
 *     `sys_oauth_refresh_token`: `_self`, `select`.
 * Every declared scope here is `select`: each table's writes are denied at the
 * object layer by `denyWritesOnManagedObjects()`. The platform admin keeps
 * every row through its superuser read bypass, which skips Layer 1, and
 * better-auth reads through its adapter's system context, which no row policy
 * reaches. A delegated principal's own ceiling leg collects no default (ruling
 * of record 6278784335 on #24341, letter B): its row bound is the delegator's
 * leg, which collects the default as any principal's does.
 *
 * ⚠️ A policy for one of these tables in a set REPLACES the default for that
 * set's holders on that operation — the default is never added beside a held
 * policy. Two that must never be written here:
 *   - an organization-admin admission on the SCIM tables. Shaped like
 *     `sys_invitation_org_admin` (`id != null`, bounded by Layer 0) it is
 *     bounded by NOTHING here and hands an org admin every organization's
 *     rows; an `_org` predicate has no column to compare (the connection's
 *     organization lives on `sys_scim_connection_credential`, which a predicate
 *     cannot traverse to, ADR-0055); and `user_id in current_user.org_user_ids`
 *     is not an organization scope for data that belongs to the CONNECTION that
 *     wrote it. An organization-scoped SCIM directory is a capability to decide
 *     and build (a tenant column on the projection, or a resolved connection
 *     set), not a predicate to add;
 *   - any read of the credential tables below platform admin.
 * A policy byte-identical to a table's default changes no row and moves
 * explain back to the set.
 */

/**
 * [ADR-0131 D7] The organization read scope of the compliance ledger,
 * `sys_audit_log`.
 *
 * The ledger carries no organization column (`systemFields: { tenant: false }`):
 * some of its rows are about deployment-level actions no organization owns, so
 * the tenant wall (Layer 0) is inert on it, and D7 governs it by object
 * permission. The organization a row is ABOUT is the plain attribution field
 * `tenant_id`, which every writer stamps (NULL for a deployment-level action).
 * This policy scopes an organization reader to the rows about its active
 * organization; it is the ONE spelling of that scope, so no reader re-derives
 * the wall's posture ladder (D8).
 *
 * - **A platform tenant policy**, recognised by provenance
 *   (`isPlatformTenantPolicy`), so `collectRLSPolicies` strips it when no wall
 *   is enforced (ADR-0105 D3): under `single` the one organization's readers
 *   read the ledger as they did before.
 * - **The platform administrator reads every row**, deployment-level rows
 *   included: `admin_full_access`'s wildcard carries the superuser read bypass,
 *   which skips Layer 1 on an object with no tenant column.
 * - **`organization_admin` names the ledger explicitly, without the superuser
 *   bits** (its `objects` below). Its wildcard's bypass would otherwise skip
 *   this policy too and hand each organization's admin every organization's
 *   rows, as it did on the seven plumbing tables before their capability gate.
 * - **Where it is spread**: every shipped set that carries row-level security —
 *   `organization_admin` (and so its derived no-bypass variant),
 *   `viewer_readonly`, whose wildcard reads the ledger, and `member_default`,
 *   the baseline every authenticated human resolves.
 * - **Why the sets keep it although `sys_audit_log` declares this same literal
 *   as its default row scope** (measured by #24164 ruling E′ item 3's
 *   follow-up, which removed the identity tables' copies): the strip above
 *   recognises a platform tenant policy by PROVENANCE, and the provenance keys
 *   are read off THESE sets' policies (`platform-tenant-policies.ts`). Dropped
 *   from every set, the object's identical default would no longer be the
 *   platform's: it would survive the wall-less strip as an authored tenant
 *   policy and narrow the ledger read `single` serves unscoped. Keep at least
 *   this spelling here until provenance is read off the declaration
 *   (`shipped-sets-identity-default-row-scope.test.ts` pins the `single` read).
 *   ⚠️ Out of reach: an application set that grants the superuser read bypass
 *   on the ledger (`viewAllRecords` on it or on a wildcard) skips Layer 1, as
 *   every such grant does on an object Layer 0 does not wall.
 * - **Under `group`** `current_user.organization_id` is the active
 *   organization, so the scope is that organization's rows, not the union.
 *
 * `select` (not `all`): a user-context write on this engine-owned object is
 * refused at the engine (ADR-0103); its writers write under system context,
 * which no row policy reaches. A fresh array per set.
 */
const auditLedgerRowScope = () => [
  {
    name: 'sys_audit_log_org',
    object: 'sys_audit_log',
    operation: 'select',
    using: 'tenant_id == current_user.organization_id',
  },
];

/**
 * [ruling of record 6355206139, E4] The external population's baseline set —
 * see its declaration below. Named once, here: the `org_external` identity
 * position binds it and the permission-set resolution swaps it in for the
 * deployment's baseline.
 */
export const EXTERNAL_DEFAULT_PERMISSION_SET = 'external_default';

/** The identity object whose `Admin` field group the sets below withhold or keep. */
const IDENTITY_OBJECT = 'sys_user';
/** The field group the identity object's declaration marks as admin-review data. */
const IDENTITY_ADMIN_FIELD_GROUP = 'Admin';

/**
 * [#21237] The identity object's `Admin`-group field names, READ OFF ITS
 * DECLARATION (`@objectstack/platform-objects`' `SysUser`) — never a list kept
 * here. A field the declaration adds to the group is withheld from org peers
 * the moment it is declared; one it moves out of the group stops being
 * withheld the same way. Sorted, so the seeded set rows are stable.
 */
function identityAdminGroupFields(): string[] {
  return Object.entries((SysUser.fields ?? {}) as Record<string, { group?: string }>)
    .filter(([, field]) => field?.group === IDENTITY_ADMIN_FIELD_GROUP)
    .map(([name]) => name)
    .sort();
}

/**
 * [#21237] Field-level security for the identity object's `Admin` group — the
 * permission-set contract's existing `fields` mechanism, enforced by the
 * security plugin's field masker (results), its predicate guard (filters and
 * sorts) and the activity / ledger field redaction that reads the same served
 * projection. ⛔ No second masking rule, and no field attribute.
 *
 * Why BOTH spellings exist, and the admin one is not decoration: `member_default`
 * is the additive `everyone` baseline (ADR-0090 D5), so EVERY authenticated
 * human resolves it — org admins and platform admins included — and field
 * permissions merge most-permissively (`PermissionEvaluator.getFieldPermissions`).
 * A withholding entry in the baseline therefore withholds from everyone who
 * holds no set naming the field readable. The admin sets carry the keeping
 * entry (`readable: true`, `editable: true` — exactly the state of a field no
 * set names, so an admin's reads and writes are unchanged; the identity write
 * guard, ADR-0092 D2, stays the column authority for writes).
 *
 *   - `withhold` → `member_default`, `viewer_readonly`: the shipped non-admin
 *     sets that open identity-object read to an org peer
 *     (`sys_user_org_members`). Repeated on `viewer_readonly` rather than
 *     inherited: where no platform baseline is composed
 *     (`fallbackPermissionSet: null`) `member_default` is not resolved, and
 *     field security has no object-declared default to fall back to, so a set
 *     naming nothing leaves the field served.
 *   - `keep` → `admin_full_access`, `organization_admin` (and so its derived
 *     no-bypass variant).
 *
 * ⚠️ Field-level security applies to EVERY row, the reader's own included, and
 * to filters as well as results: a member's query that filters or sorts on a
 * withheld field is refused (the predicate guard's filter-oracle rule), and a
 * member's user-context write naming one is refused by the field-level write
 * gate. Every reader of these fields on a member's OWN row reads through system
 * or auth context (the auth manager's gates and stamps, the better-auth
 * adapter and its session user — which carries the holder's own sign-in phone
 * number — the authorization resolver's `ai_seat` synthesis), which no
 * permission set reaches. The deactivation flag is declared OUTSIDE the group
 * on purpose (#21237): it is directory status that every user picker filters
 * on, so withholding it would refuse each member's picker query. The sign-in
 * phone number and its verified flag are declared INSIDE it on purpose: a
 * sign-in identifier is not directory data, and a user picker's `$search`
 * stops scanning it for a member by the queryable-field narrowing, not by a
 * refusal. A fresh object per set, like `denyWritesOnManagedObjects()`.
 */
const identityAdminFieldSecurity = (
  posture: 'withhold' | 'keep',
): Record<string, { readable: boolean; editable: boolean }> =>
  Object.fromEntries(
    identityAdminGroupFields().map((field) => [
      `${IDENTITY_OBJECT}.${field}`,
      posture === 'keep' ? { readable: true, editable: true } : { readable: false, editable: false },
    ]),
  );

/**
 * Default permission sets seeded by the platform.
 *
 * These are referenced by name (`admin_full_access`, `member_default`,
 * `viewer_readonly`) from `sys_position_permission_set` rows or assigned
 * directly to users via `sys_user_permission_set`.
 *
 * The runtime SecurityPlugin reads these via the metadata service when a
 * permission set name appears in the request `ExecutionContext.permissions[]`.
 *
 * Each entry is run through `PermissionSetSchema.parse(...)` so Zod fills
 * in the boolean/`enabled` defaults — keeping the literal
 * source readable while still satisfying the strict output type.
 *
 * `objects: { '*': … }` uses the wildcard sentinel honoured by
 * `PermissionEvaluator` — admins do not need an explicit row per object.
 * Per-object entries fully override the wildcard for that object (see
 * `PermissionEvaluator.checkObjectPermission` — lookup, not merge).
 *
 * RLS policies use the canonical `current_user.*` placeholders compiled
 * by `RLSCompiler`. The active organization is exposed under
 * `current_user.organization_id` (sourced from
 * `ExecutionContext.tenantId` at request time) — there is no rewrite
 * step or `tenantField` indirection in SecurityPlugin. Schemas with a
 * different physical tenant column should fork these defaults.
 */
const baseDefaultPermissionSets: PermissionSet[] = [
  PermissionSetSchema.parse({
    name: ADMIN_FULL_ACCESS,
    label: 'Administrator — Full Access',
    // Admin-facing copy on Setup → Permission Sets: one business sentence, no
    // engineering terms (the detail lives in the comments beside each set).
    // `permission-set-descriptions.test.ts` pins the shape for every set here.
    description:
      'Platform operators: read and change every record in every organization, manage all users and settings, and author apps in Studio.',
    // [#11965 / #11663 Choice 6A] The capability CONTENT (object wildcard +
    // `systemPermissions`) is the kernel platform-admin declaration exported
    // by `@objectstack/spec` — one list, imported here and read by core's
    // platform-admin derivation, so exactly one copy exists. The export-axis
    // rulings travel with the declaration (see `ADMIN_FULL_ACCESS_CAPABILITIES`
    // in `spec/src/identity/eval-user.zod.ts`: #3544 export is opt-in; #8681
    // ⛔ no `allowExport` on the wildcard, and do not restore a narrower one).
    // Behaviour-neutrality is pinned by `default-permission-sets.test.ts`.
    ...ADMIN_FULL_ACCESS_CAPABILITIES,
    // [#21237] Keeps the identity object's `Admin` group, which `member_default`
    // (resolved by this holder too) withholds — see `identityAdminFieldSecurity`.
    fields: identityAdminFieldSecurity('keep'),
  }),
  // ── Organization Administrator ──────────────────────────────────────
  //
  // Third tier between platform admin (`admin_full_access`) and rank-and-file
  // member. Lives at the *organization* scope: full CRUD on business
  // objects within their org (governed by the Layer 0 tenant wall, ADR-0095 D1), plus
  // `setup.access` so the Setup app shell is reachable.
  //
  // **Deliberately withheld** vs `admin_full_access`:
  //   - `studio.access` — schema-design surfaces are platform-level (a
  //     tenant cannot mutate the shared metadata) and Studio is hidden.
  //   - `manage_metadata` — same reasoning.
  //   - `manage_platform_settings` — global settings manifests
  //     (mail / storage / AI / knowledge) and platform-only Setup pages
  //     (sharing rules, audit logs, OAuth apps, JWKS, …) require this
  //     and are hidden / 403'd for org admins. Tenant-scoped manifests
  //     (`branding`, `company`, `localization`) keep using `setup.access` so org
  //     admins CAN configure their own org's branding.
  //
  // **Anti-escalation — the organization boundary** (ADR-0090 D12, amended
  // 2026-10-17, ruling of record 6228728551): the two assignment tables
  // (`sys_user_position`, `sys_user_permission_set`) are create-and-remove,
  // never edit, and what an org admin may create or remove there is bounded
  // by the delegated-administration gate (`delegated-admin-gate.ts`), not by
  // these overrides: a row of its own organization, for its own members, whose
  // every distributed set has no `'*'` superuser bit, no `adminScope` and only
  // `scope: 'org'` capabilities. `admin_full_access` (which has no RLS), the
  // platform sets, both org-admin variants and the agent ceilings stay outside,
  // so an org admin can never bind itself or anyone out of tenant isolation.
  // The catalog itself (positions, sets) is environment metadata, written
  // through the metadata door by `manage_metadata` alone (ADR-0131 D3).
  //
  // Auto-granted to every `sys_member` whose role contains `owner` or
  // `admin` by `plugin-security/src/auto-org-admin-grant.ts` — but ONLY under a
  // posture that enforces an organization wall. A wall-less deployment gets the
  // derived `organization_admin_no_bypass` variant instead, because nothing
  // would bound the `viewAllRecords`/`modifyAllRecords` bits below
  // (ADR-0105 D4 / finding F2). See `deriveWallLessOrgAdmin` at the end of this
  // file — the variant is derived from THIS declaration, never copied.
  PermissionSetSchema.parse({
    name: ORGANIZATION_ADMIN,
    label: 'Organization Administrator',
    // Inherited by `organization_admin_no_bypass` through the derivation's
    // spread, which then writes its own.
    description:
      'Owners and admins of an organization: full control of its records and members in Setup, but no app authoring or platform-wide settings.',
    objects: {
      '*': {
        allowRead: true,
        allowCreate: true,
        allowEdit: true,
        allowDelete: true,
        viewAllRecords: true,
        modifyAllRecords: true,
        // [Field-axis split, ruling of record 6912661484, letter A] The
        // read-only "every field" vote (`viewAllFieldsReadVote`,
        // `@objectstack/core`). `viewAllRecords`/`modifyAllRecords` cast no
        // field vote, so this bit is what keeps an organization administrator
        // reading every field another set hides. It votes no edit: a field
        // another set locks stays locked for a holder of both sets. The
        // explicit entries below carry no `viewAllFields` and so no field vote:
        // an explicit entry is the set's whole answer for its object.
        // `deriveWallLessOrgAdmin` drops it with the two bypass bits.
        viewAllFields: true,
        // [#3544] The super-user bits do not imply export.
        //
        // [#8681] …and this set no longer GRANTS it either — read the twin
        // comment in `admin_full_access` above for the measurement and the
        // 2026-08-15 ruling. Two things specific to this declaration:
        //
        //   - The org wall bounds the SCOPE of an export, not the right to take
        //     one. "Org-scoped rather than cross-tenant" was the old comment's
        //     defence of the grant, and it answers a question nobody asked: the
        //     leak measured on GA was inside a single tenant, an org admin
        //     taking a bulk copy of objects their own app declared unexportable.
        //   - This declaration is the SOURCE of `organization_admin_no_bypass`
        //     (`deriveWallLessOrgAdmin` below copies everything but the
        //     superuser bits), so the grant's removal reaches both variants from
        //     this one line. That is the intended shape: fixing only the derived
        //     variant would leave a wall-ENFORCING deployment leaking while the
        //     card's two named sets both looked closed, and partial enforcement
        //     was rejected outright — a half-closed export boundary reads as
        //     closed and is not.
      },
      // Identity tables — go through better-auth endpoints (invite,
      // accept, remove-member, transfer, …) rather than raw CRUD.
      ...denyWritesOnManagedObjects(),
      // Assignment tables — created and removed inside the organization
      // boundary the delegated-administration gate enforces (see above);
      // never edited in place.
      sys_user_permission_set: { allowRead: true, allowCreate: true, allowEdit: false, allowDelete: true },
      sys_user_position: { allowRead: true, allowCreate: true, allowEdit: false, allowDelete: true },
      // [ADR-0131 D7] The compliance ledger, WITHOUT the superuser bits: the
      // ledger has no tenant column, so the wildcard's `viewAllRecords` would
      // skip its organization row scope (`sys_audit_log_org`, see
      // `auditLedgerRowScope`) and read every organization's rows. Read only:
      // the ledger is append-only and written under system context.
      sys_audit_log: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
      // A reader's own named list views, WITHOUT the superuser bits (ruling
      // 6570568131 on #28971, letter C): the first version has no admin
      // management, so an organization administrator reads and writes only
      // their OWN views, exactly as a member does. The wildcard's
      // `viewAllRecords`/`modifyAllRecords` would skip the object's owner-only
      // default row scope and hand the admin every member's saved lists. The
      // same grant as `member_default`'s, so the admin loses nothing of their
      // own; the derived no-bypass variant inherits this line. ⛔ No
      // `allowDelete`: an owner removes their own view through plugin-auth's
      // own-row door (`DELETE /api/v1/personal-views/:id`), which grants
      // nothing, and an admin-only delete would be the admin management the
      // ruling leaves out.
      sys_personal_view: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
      // [#39920] A member's own calendar subscription links, READ-ONLY. The
      // object's owner-only default row scope (`sys_calendar_feed_self`)
      // decides which rows, so the grant reaches the holder's own links only;
      // the object is `private` posture, so this line is the only way a member
      // reaches it. Making, resetting and deleting a link go through
      // plugin-auth's doors (`/api/v1/calendar-feeds`), whose authorization is
      // structural (owner == caller), never a bit this set carries; ⛔ no
      // create or edit bit, or the secret's hash could be written by hand.
      sys_calendar_feed: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
      // [ADR-0158 Open items 2 and 11] The organization's units of measure:
      // created, relabelled, re-rated and retired here, never deleted.
      // Retiring is the delete, and a removed row would free its code to be
      // created again with another meaning, so the effective map offers no
      // delete, and the engine refuses a direct one in every context
      // (`ERR_UNIT_DELETE_REFUSED`, `@objectstack/objectql`); only the
      // organization's own delete removes its units (#35812). WITHOUT the
      // superuser bits: `modifyAllRecords` grants delete on its own, and the
      // derived no-bypass variant inherits this line. Units carry no owner
      // scope for an administrator (the owner-only floor binds `org_member`),
      // so an administrator edits every unit of their organization without
      // them.
      sys_unit: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
      // [ADR-0158 U6, Open item 10 option A] The organization's display decimal
      // places for a standard unit code: set, changed and cleared here.
      // Clearing is deleting the row, so this line keeps the delete the
      // wildcard gives (unlike `sys_unit`, whose rows hold codes records use).
      // WITHOUT the superuser bits, like the line above: settings carry no
      // owner scope for an administrator, so an administrator edits every
      // setting of their organization without them.
      sys_standard_unit_setting: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true },
    },
    // `manage_mailboxes` (ruling 6116489638, Q4 → A): an organization
    // administrator reads its organization's mailboxes and their unassociated
    // pool; the organization wall bounds it to its own organization's rows.
    //
    // `manage_connector_connections` ([ADR-0143] D5, ruling B on the
    // capability's card, record 6545223261): the organization administrator is
    // who connects their organization's OAuth2 vendors, so the shipped set holds
    // it from day one instead of waiting on a hand-bound permission set. The
    // capability is `org`-scoped and this set is granted per organization, so
    // the holder connects their own organization's instances only. The no-bypass
    // variant inherits it through `deriveWallLessOrgAdmin`: never copy it there.
    systemPermissions: ['manage_org_users', 'setup.access', 'setup.write', 'manage_mailboxes', 'manage_connector_connections'],
    // [#21237] Keeps the identity object's `Admin` group for an org admin, who
    // resolves `member_default` too; the derived no-bypass variant carries it
    // over. See `identityAdminFieldSecurity`.
    fields: identityAdminFieldSecurity('keep'),
    rowLevelSecurity: [
      // [ADR-0095 D1] The wildcard `tenant_isolation` policy RETIRED here — the
      // tenant wall is now Layer 0 (`tenant-layer.ts`), AND-composed ahead of and
      // independently of business RLS. Keeping it as an OR-merged RLS policy is
      // what let a permissive business policy widen tenant scope (W1). The
      // per-object `_org` / `_self` carve-outs below are NOT tenant walls — they
      // are identity-table scoping and stay.
      // ── better-auth system tables that lack `organization_id` and would
      //    otherwise be denied by the wildcard policy. Same self-only
      //    carve-outs as `member_default` — an org admin does not get to
      //    inspect cross-tenant identity rows.
      {
        name: 'sys_organization_self',
        object: 'sys_organization',
        operation: 'all',
        using: 'id == current_user.organization_id',
      },
      {
        name: 'sys_user_self',
        object: 'sys_user',
        operation: 'select',
        using: 'id == current_user.id',
      },
      {
        name: 'sys_user_org_members',
        object: 'sys_user',
        operation: 'select',
        using: 'id in current_user.org_user_ids',
      },
      {
        name: 'sys_session_self',
        object: 'sys_session',
        operation: 'all',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_two_factor_self',
        object: 'sys_two_factor',
        operation: 'all',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_user_preference_self',
        object: 'sys_user_preference',
        operation: 'all',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_api_key_self',
        object: 'sys_api_key',
        operation: 'all',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_device_code_self',
        object: 'sys_device_code',
        operation: 'all',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_oauth_consent_self',
        object: 'sys_oauth_consent',
        operation: 'all',
        using: 'user_id == current_user.id',
      },
      // OAuth applications a user has registered themselves (self-service
      // developer flow exposed in the Account app's Developer section).
      // `sys_oauth_application` has no `organization_id`; this `_self` carve-out
      // is its Layer 1 scoping (Layer 0 is inert on a non-tenant object).
      {
        name: 'sys_oauth_application_self',
        object: 'sys_oauth_application',
        operation: 'all',
        using: 'user_id == current_user.id',
      },
      // Org-scoped visibility for organization-owned identity-adjacent
      // tables. Org admins may inspect their own org's invitations and
      // memberships (read; writes still flow through better-auth).
      {
        name: 'sys_member_org',
        object: 'sys_member',
        operation: 'select',
        using: 'organization_id == current_user.organization_id',
      },
      {
        name: 'sys_invitation_org',
        object: 'sys_invitation',
        operation: 'select',
        using: 'organization_id == current_user.organization_id',
      },
      // [#8095] The org-admin half of the invitation narrowing, and the reason
      // it needs a SECOND policy rather than leaning on the one above.
      //
      // `member_default` now row-scopes `sys_invitation` to the addressee, and
      // that set resolves for EVERY authenticated principal (the `everyone`
      // anchor) — org owners and admins included. Policies OR-combine, so an
      // admin is only unnarrowed while some policy of theirs still admits the
      // rest of the ledger. Two mechanisms were supposed to do that, and in the
      // DEFAULT posture neither does:
      //   - the wildcard `viewAllRecords` short-circuit skips Layer 1 whole —
      //     but ADR-0105 D4 withholds those bits from a wall-less deployment,
      //     which is where `organization_admin_no_bypass` comes from;
      //   - `sys_invitation_org` above is a PLATFORM TENANT POLICY, and
      //     `collectRLSPolicies` strips those when org isolation is inactive
      //     (ADR-0105 D3) — correctly, since `current_user.organization_id`
      //     means nothing without a wall.
      // Measured on a stock `single`-posture boot: with only the member-side
      // scope in place, the org OWNER read ZERO invitations. The Invitations
      // page would have gone blank for the one persona entitled to it, on the
      // default posture, as a side effect of a member-side fix.
      //
      // So the admission is stated in its own right, on the axis that survives
      // both mechanisms: `positions` (ADR-0090 P2's applicability domain — the
      // same lever `owner_only_writes` uses to keep a members-only restriction
      // off admins), with a predicate carrying no tenant token for the strip to
      // key on. `id != null` is every row of this object, said plainly: the
      // organization boundary is NOT this policy's job — Layer 0 is the tenant
      // wall (ADR-0095 D1) and AND-composes ahead of it, so the widest this can
      // ever reach is the admin's own organization, which is exactly what
      // `sys_invitation_org` already declares. It is the same grant, spelled so
      // a wall-less deployment keeps it.
      //
      // Why a `positions` DOMAIN rather than dropping the member-side scope's
      // reach: the domain here only ever WIDENS, so a principal it does not
      // match keeps the addressee scope and fails closed. Putting the domain on
      // the narrowing instead would invert that — anyone outside the listed
      // positions (an org-less session, a role that normalizes to neither name)
      // would match no policy at all, and no policy means NO row filter, which
      // is precisely the wide read #8095 is about.
      //
      // `delegated_admin` is deliberately absent: the ruling narrows the ledger
      // to owner/admin, and that role normalizes to neither name.
      {
        name: 'sys_invitation_org_admin',
        object: 'sys_invitation',
        operation: 'select',
        using: 'id != null',
        positions: [BUILTIN_IDENTITY_ORG_OWNER, BUILTIN_IDENTITY_ORG_ADMIN],
      },
      {
        name: 'sys_team_org',
        object: 'sys_team',
        operation: 'select',
        using: 'organization_id == current_user.organization_id',
      },
      // [#24164 E′ item 3] The SCIM projection tables, the credential tables,
      // `sys_account`, `sys_team_member` and the two OAuth token tables read
      // under their objects' own declared scope: see "Identity tables scoped by
      // their own declaration" above. ⛔ No org-admin admission for any of
      // them here: a policy in this set REPLACES the declared scope for its
      // holders, the org admin's `viewAllRecords` does not reach them (the
      // blanket's explicit entry, not the wildcard, resolves for them), and
      // Layer 0 is inert on them.
      // [ADR-0131 D7] The compliance ledger: the rows about the active
      // organization. See `auditLedgerRowScope` above.
      ...auditLedgerRowScope(),
    ],
  }),
  PermissionSetSchema.parse({
    name: 'member_default',
    label: 'Member — Standard Access',
    // No business object is named here (see the NO-WILDCARD note below), so the
    // copy says where business access comes from instead.
    description:
      "Every signed-in member's baseline: their own profile, keys and inbox and the member directory; business records come from their other sets.",
    objects: {
      // [#5491] NO `'*'` WILDCARD GRANT. This set is the additive `everyone`
      // baseline — it resolves for EVERY authenticated member — and object
      // permissions merge most-permissively, so a wildcard here was not a
      // default, it was a FLOOR no app could get under. An application that
      // declared an explicit all-false deny on one of its objects still had
      // create, read and edit on it (only `allowDelete` stayed profile-driven,
      // because this set never granted it), and `security/explain` said so
      // outright: "create on 'crm_opportunity' is granted by [member_default]".
      // HotCRM's 17.0 GA sweep measured the consequence across 5 profiles ×
      // 17 objects: 21 of 21 create-denial probes returned 201, and on
      // `public_read` objects a non-holder read ALL rows.
      //
      // Maintainer ruling (2026-08-07): the platform baseline narrows to
      // explicit-allow. Object access comes from OWDs plus profile /
      // permission-set declarations only — declared IS enforced. Deny-precedence
      // merge semantics were considered and REJECTED; do not reintroduce a
      // wildcard here "with a priority", and do not reintroduce one at all.
      //
      // What a member still gets from this set is what the set can actually
      // NAME: read on the better-auth identity tables (below), self-service on
      // their own preferences, and the `_self` RLS carve-outs that scope both.
      // Everything else is the application's to declare.
      //
      // [ADR-0090 D5, #2753] There is still NO `allowDelete` anywhere in this
      // set: delete/purge/transfer are anchor-forbidden bits and the bootstrap
      // binds this set to the `everyone` anchor, so it must stay anchor-safe.
      // Deleting records is not a baseline right; grant it per object via an
      // ordinary (position-distributed) set where the domain calls for it.
      // The owner-scoped delete RLS below is KEPT as a narrowing defense for
      // members who receive a delete bit from such a set.
      //
      // [#3544] NO `allowExport` either, for the same reason and deliberately:
      // granting export here would hand bulk egress to every authenticated user
      // and make the opt-in axis a no-op. Do not "fix" its absence.
      //
      // Identity tables are managed by better-auth — readable, never written
      // directly. With the wildcard gone this is no longer a narrowing overlay
      // but the grant itself: it is what keeps `/auth/me`, the org switcher and
      // the Account app working for a member with no application profile.
      ...denyWritesOnManagedObjects(),
      // [#8053] The ONE override of the block just above: a member may revoke
      // their OWN API key. #7727 opened the method gate and registered the
      // ADR-0092 D2 column whitelist, but left this object-CRUD layer
      // untouched, so `update` on `sys_api_key` resolved for
      // `admin_full_access` alone — the `revoke_api_key` row action rendered in
      // the member's own My Keys grid and answered 403 for them. A personal key
      // "acts as you — treat it like a password", and the owner is the person
      // who discovers it leaked; their only remedy was to find an admin.
      //
      // This is a restoration of declared-≠-enforced intent, not a new grant:
      // the row action, the checklist persona and the `sys_api_key_self` policy
      // below (which already makes the row owner-VISIBLE) all say the owner
      // path was intended — there was simply no `allowEdit` to go with it.
      //
      // The opening is bounded by TWO pre-existing mechanisms, and it is
      // deliberately not bounded by this line alone:
      //   - WHICH ROWS: the `sys_api_key_self` RLS carve-out below
      //     (`user_id == current_user.id`, `operation: 'all'`), enforced on
      //     by-id writes through the security middleware's pre-image check. A
      //     member PATCHing another user's key is still refused.
      //   - WHICH FIELDS: ADR-0092 D2's identity write guard, whose per-object
      //     update whitelist for this table lists `revoked` alone
      //     (plugin-auth `MANAGED_EXTENSION_EDITABLE_FIELDS`). `key` stays
      //     unwritable (a rotated hash mints a credential nobody holds) and
      //     `user_id` stays unwritable (re-owning a key is privilege transfer).
      //
      // `allowCreate` / `allowDelete` stay false and are NOT an oversight:
      // minting is `POST /api/v1/keys` (the only path that returns the raw
      // secret once) and rows are retired by revoking, not deleting, so history
      // survives. `allowDelete` also stays false because this set is bound to
      // the `everyone` anchor and must remain anchor-safe (ADR-0090 D5).
      //
      // ⚠️ Not a pattern to copy across the managed list. Every OTHER
      // better-auth table here stays write-denied because its mutations must
      // flow through an auth endpoint; this one is a hand-rolled ObjectStack
      // table (`packages/core/src/security/api-key.ts` mints and verifies it,
      // better-auth's `apiKey` plugin is not loaded) whose one platform-owned
      // column already has a registered whitelist. Widening `update` on
      // `sys_api_key` beyond owner-scoped-plus-one-column would close #8053 and
      // open a worse defect on a table whose rows act as the user.
      //
      // Being an EXPLICIT entry is what makes it survive `kernel:ready`:
      // `applyManagedWriteDenies` injects its deny only for managed objects a
      // target set does not already name (`name in objects` → skip), so this
      // line is preserved rather than overwritten.
      sys_api_key: { allowRead: true, allowCreate: false, allowEdit: true, allowDelete: false },
      // [#14959 — maintainer ruling 2026-09-03, decision batch #22, verbatim
      // 「同意」] The SECOND override of the managed-object write deny, and it is
      // deliberately shaped as a copy of the `sys_api_key` one above rather than
      // as a new idea: a rank-and-file member may edit their OWN `sys_user` row.
      //
      // Why it had to be here and nowhere else. The 2026-09-03 ruling that
      // admitted `locale` to the ADR-0092 D2 column whitelist opened WHICH
      // COLUMNS a permitted actor may touch; it did not open WHO. With this
      // entry absent, a member's `PATCH` to their own row was refused by THIS
      // layer — the object gate — before the column guard was ever consulted,
      // so `sys_user.locale` shipped as a user-facing preference only a platform
      // admin could set. That is the "declared, not reachable" shape ADR-0049
      // exists to forbid, one step removed.
      //
      // The opening is bounded by the same TWO pre-existing mechanisms that
      // bound `sys_api_key`, and by neither this line alone:
      //   - WHICH ROWS: the `sys_user_self` RLS carve-out below
      //     (`id == current_user.id`), widened from `select` to `all` by the
      //     same ruling and enforced on by-id writes through the security
      //     middleware's pre-image check. A member PATCHing ANOTHER member's
      //     row is still refused there — `sys_user_org_members` (the org-peer
      //     visibility policy) stays `select`-ONLY precisely so it cannot
      //     widen this write to the whole organization.
      //   - WHICH FIELDS: ADR-0092 D2's identity write guard, whose update
      //     whitelist for this table is `SYS_USER_PROFILE_EDIT_FIELDS`
      //     (plugin-auth — `name`, `image`, `locale`). `email`, `role`, the ban
      //     columns and every system stamp stay unwritable on this path; the
      //     guard strips them and throws when nothing editable survives.
      //
      // `allowCreate` / `allowDelete` stay false and are NOT an oversight:
      // accounts are minted and retired through better-auth's own endpoints
      // (sign-up, invite, admin remove-member), and this set is bound to the
      // `everyone` anchor, which must remain anchor-safe (ADR-0090 D5).
      //
      // ⚠️ Still not a pattern to copy across the managed list. What makes this
      // pair legitimate is that BOTH bounding mechanisms already existed for
      // this exact table before the bit flipped. A managed object without an
      // owner-scoped RLS carve-out and a registered column whitelist has
      // nothing holding the opening, and `allowEdit: true` on it is table-wide.
      //
      // Being an EXPLICIT entry is what makes it survive `kernel:ready`:
      // `applyManagedWriteDenies` injects its deny only for managed objects a
      // target set does not already name (`name in objects` → skip).
      //
      // ADR-0092 D5 is AMENDED by the same ruling to say so: self-service edits
      // of the whitelisted columns route through the generic data path, with the
      // D6 `afterUpdate` hook as the session-cache refresh. `name` / `image`
      // therefore become editable here too, not only through better-auth
      // `/update-user`.
      sys_user: { allowRead: true, allowCreate: false, allowEdit: true, allowDelete: false },
      // Self-service preferences. NOT a better-auth table, so it is not covered
      // by the block above, and its `sys_user_preference_self` RLS policy below
      // (`operation: 'all'`) declares exactly this intent: a member reads and
      // writes their OWN preference rows. Under the wildcard that grant was
      // implicit; making it explicit is the migration, not a widening — the
      // effective access for a member is byte-identical.
      sys_user_preference: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
      // [rulings 6968686390, 6969143776 and 6973785798] A member's own
      // notification preferences: which topics reach them on which channel,
      // their digest and their quiet hours (Account → Notification Settings).
      // The object is `system-data` ("RLS is the authz"), so WHICH ROWS is the
      // `sys_notification_preference_self` policy below, which carries a write
      // check and binds every principal holding this grant, and its owner/admin
      // widener; read both before touching this line. ⛔ No `allowDelete`, for the anchor reason above
      // (ADR-0090 D5): "reset to the administrator's default" is not a
      // baseline right.
      sys_notification_preference: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
      // A reader's own named list views (ruling 6570568131 on #28971, letter
      // C): save and rename their own views, on the preference template.
      // The object's own owner-only default row scope (`sys_personal_view_self`,
      // declared on the object, `operation: 'all'`) decides WHICH rows, so the
      // grant reaches the holder's own views only. The object is `private`
      // posture, so this explicit line is the only way a member reaches it.
      // ⛔ No `allowDelete`, for the anchor reason above: the owner removes
      // their own view through plugin-auth's own-row door
      // (`DELETE /api/v1/personal-views/:id`, seat ruling 6583289013 on
      // #29443), whose authorization is structural (owner == caller), not a
      // bit this set carries.
      sys_personal_view: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
      // [#39920] A member's own calendar subscription links, READ-ONLY. The
      // object's owner-only default row scope (`sys_calendar_feed_self`)
      // decides which rows, so the grant reaches the holder's own links only;
      // the object is `private` posture, so this line is the only way a member
      // reaches it. Making, resetting and deleting a link go through
      // plugin-auth's doors (`/api/v1/calendar-feeds`), whose authorization is
      // structural (owner == caller), never a bit this set carries; ⛔ no
      // create or edit bit, or the secret's hash could be written by hand.
      sys_calendar_feed: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
      // [#7344] The personal inbox, READ-ONLY. Same reasoning as the line above,
      // applied to the other pair of platform objects a platform app points every
      // authenticated member at: the Account app's `Inbox` group declares a
      // Notifications entry with `requiresObject: 'sys_inbox_message'`
      // (`packages/platform-objects/src/apps/account.app.ts`) and declares no
      // `requiredPermissions`, so the app is reachable by design while the object
      // behind the entry was named by no shipped set — every non-admin got
      // `403 PERMISSION_DENIED` and the bell's notification half was structurally
      // zero. `sys_notification_receipt` rides along because read-state lives
      // there (ADR-0030), not on the inbox row, so the entry needs both.
      //
      // Maintainer ruling (2026-08-11): READ grants only. Rows are produced by
      // the always-on `inbox` messaging channel keyed on the recipient
      // (`service-messaging/src/inbox-channel.ts`) under the service's own engine
      // access, and mark-read is served by `/api/v1/notifications` rather than the
      // generic data API — so no create/edit bit is needed by the flow, and
      // `allowDelete` stays false like everything else in this anchor-bound set.
      // `sys_activity` was left out of THIS pair because it has no `user_id` for
      // a `_self` policy to scope by; it is granted further down, on its own
      // ruling and under its own row scope (the parent-record gate, not a `_self`
      // policy). Two NAMED additions in #5491's explicit-allow shape — the
      // `_self` policies below scope both to the caller — not a widening pattern
      // and not a step back toward a wildcard.
      sys_inbox_message: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
      sys_notification_receipt: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
      // [#30108 — maintainer ruling 6633054352, verbatim 「同意 A」] A record's
      // comments and its activity timeline, for every member who can read the
      // record. `enable.feeds` and `enable.activities` are opt-OUT (on unless an
      // object says `false`), so the record page offers both on every object of
      // every app; with neither object named by any shipped set, a member of an
      // app whose sets name only the app's own objects was refused both (`403`
      // on `sys_comment` and on `sys_activity`), on records they can read — the
      // "declared, not reachable" shape ADR-0049 forbids. The rule the comment
      // gate already states is "a user who may READ a record may discuss it".
      //
      // These two lines open the OBJECTS. WHICH ROWS is not decided here, and ⛔
      // no row policy is added for either: neither object has an owner or user
      // column to scope by, and each row's parent is a different object. The
      // rows are decided by plugin-audit's parent-record gates, which ask the
      // engine and this plugin "can this caller read that record":
      //   - `comment-access-hooks.ts`: a comment is listed, read and posted only
      //     on a thread whose parent record the caller can read; an edit needs
      //     the comment's author or an editor of the parent record, and the
      //     `owner_only_writes` floor below keeps a member's edit to the
      //     comments they wrote;
      //   - `activity-read-visibility.ts`: an activity row is served only when
      //     the record it is about is readable. A parent object the caller
      //     holds no read on is skipped through `canReadObject`, never read as
      //     the caller, so a feed read logs no access denial per skipped object.
      // So a member reads and writes the comments, and reads the history, of
      // exactly the records they can read, and nothing on any other record.
      //
      // The capability switches stay orthogonal and in force: on an object
      // with `enable.feeds: false`, plugin-audit's `enforceFeedsCapability`
      // refuses a comment's create and its re-thread into that object
      // (`403 FEEDS_DISABLED`), and `enable.activities: false` writes no
      // activity row for that object to read.
      //
      // ⛔ No `allowDelete` on either, for the anchor reason above. Removing a
      // comment stays the moderation path (`sys_comment_moderation` below, with
      // a delete bit an ordinary set grants). `sys_activity` is READ only: its
      // writer is the audit mirror, and the object serves `get` / `list` alone.
      //
      // An external member (`org_external`) holds no `everyone` anchor and
      // resolves `external_default` in place of this set, so neither line
      // reaches a portal user: theirs come only through an explicit grant, under
      // the same two gates.
      sys_comment: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
      sys_activity: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
      // [#33584 — maintainer decision 2026-11-15, option A: members may react
      // by default] A member reacts to the comments they can read. Before this
      // line no shipped set named `sys_comment_reaction`, so a stock member was
      // refused (`403`) the reaction control the record page offers them.
      //
      // Same shape as `sys_comment` above: this opens the OBJECT, and ⛔ no row
      // policy is added (the reaction tripwire in default-permission-sets.test.ts
      // forbids one). WHICH ROWS is plugin-audit's comment gate
      // (`comment-access-hooks.ts`): a reaction is listed and read only on a
      // comment the caller can read, and an insert on any other comment is
      // refused, with `user_id` stamped from the session.
      //
      // ⛔ No `allowEdit` (the object serves no update) and no `allowDelete`
      // (the anchor reason above). Unreact is plugin-audit's own-row door
      // (`DELETE /api/v1/comments/reactions/:id`), which removes only a row
      // whose `created_by` is the caller. `external_default` gets no such line.
      sys_comment_reaction: { allowRead: true, allowCreate: true, allowEdit: false, allowDelete: false },
      // [#32442 — maintainer ruling 6849636735, 1B] The approval requests a
      // member takes part in, on the data door and the MCP read tools, as the
      // approvals inbox already serves them. Before this line a member held no
      // data-door read on the object, so an approver's agent was refused (`403`)
      // the requests waiting on them.
      //
      // Same shape as the two lines above: this opens the OBJECT, and ⛔ no row
      // policy is added. WHICH ROWS is plugin-approvals' request read gate
      // (`request-read-gate.ts`), the approvals door's own answer: the submitter,
      // a current approver, a past actor (plus the default-OFF record-reader
      // tier); a member on no request reads none, by list, by id, by count. The
      // payload snapshot stays narrowed to the subject fields the reader may
      // read (`payload-redaction-middleware.ts`). READ only: the object serves
      // `get` / `list` alone, and decisions go through its decide actions.
      // `sys_approval_action` and `sys_approval_approver` are not named. An
      // external member resolves `external_default` and gets no such line.
      sys_approval_request: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
      // [ruling 7406107455, letter A; rulings 5173240116 and 6973785798] A
      // member's own out-of-office approval delegation: while they are away,
      // the approvals routed to them personally go to the backup they name.
      // The object is self-service by declaration (its docblock, its form's
      // help), and before this line only an administrator could reach it.
      //
      // This opens the OBJECT. WHICH ROWS is the `sys_approval_delegation_self`
      // policy below (the delegator is the caller, on read and on write, with
      // a write check, binding every holder of this grant) and its owner/admin
      // widener; read both before touching this line. Who may be NAMED as
      // delegator is plugin-approvals' write guard (`bindDelegationWriteGuard`):
      // only the acting user, an omitted delegator stamped to them. The same
      // guard lets anyone the widener admits to another person's row only end
      // it early, changing nothing else.
      // The backup does not read the row; routing reads it as the system.
      //
      // ⛔ No `allowDelete`, for the anchor reason above (ADR-0090 D5): ending a
      // delegation early is an edit of its end time.
      sys_approval_delegation: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
      // [ADR-0158 U3, the owning seat's settlement under U3] The organization's
      // own units of measure, READ only, so the label of a quantity's unit
      // displays to every member who reads the quantity. A new read grant on
      // this baseline, ruled for this object alone: `sys_exchange_rate`'s
      // posture (no member line at all) is deliberately not copied.
      //
      // ⛔ No row policy: every row of this object is reference data of the
      // member's own organization, and Layer 0, the tenant wall (ADR-0095 D1),
      // already confines a read to it. ⛔ No write bit (ADR-0158 Open item 2):
      // organization administrators create, edit and retire units through
      // `organization_admin`'s wildcard grant; a unit's ratio is an admin act
      // (L1). No `allowDelete` either way: the object serves no delete, since
      // retiring is its delete (Open item 11), and this set is anchor-safe
      // (ADR-0090 D5). An external member resolves `external_default` and gets
      // no such line.
      sys_unit: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
      // [ADR-0158 U6, Open item 10 option A] The organization's display decimal
      // places for a standard unit code, READ only, on the `sys_unit` line's
      // reasoning: a quantity displays with the same default for every member
      // who reads it. ⛔ No row policy (every row is the member's own
      // organization's reference data, behind Layer 0, ADR-0095 D1) and ⛔ no
      // write bit: organization administrators set and clear these through
      // `organization_admin`'s line. An external member resolves
      // `external_default` and gets no such line, as with `sys_unit`.
      sys_standard_unit_setting: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
      // [#38515 — maintainer ruling 7252551540, letter D, verbatim 「D 全员可读，应用不用授权」]
      // The organization's business units (its org chart), READ only, for
      // every internal member, whichever application is installed. Who reads
      // this table is the platform's default, not an application's decision:
      // an app needs no grant on it and should not carry one, because a set
      // binds its holder across the whole organization, so an app's grant
      // here would open the chart for every app (the ruling's reason).
      //
      // The `sys_unit` shape above: ⛔ no row policy and no declared default
      // scope, so Layer 0, the tenant wall (ADR-0095 D1), is the only bound:
      // the active organization under `isolated`, every organization the
      // caller holds a membership in under `group` (an external one included),
      // and none under `single` (ADR-0105 D1). Every field
      // is served, retired units included: ⛔ do not withhold one here. This
      // set resolves for everyone and field permissions merge
      // most-permissively, so a withholding entry on this baseline would also
      // take the field from every holder of an app set that grants the table
      // today (see `identityAdminFieldSecurity`): a narrowing, which this
      // widening is not. ⛔ No write bit: organization administrators keep
      // managing units through `organization_admin`'s wildcard. No
      // `allowDelete` either way (the anchor reason above). An external
      // member resolves `external_default` and gets no such line.
      // `sys_business_unit_member` is not opened (not ruled).
      sys_business_unit: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
      // [#36942 — maintainer ruling 7131539862, verbatim 「1. #36942 任务/备忘默认权限： A。」]
      // The platform's built-in tasks and notes (`@objectstack/platform-objects`
      // `work/`), for every member, whichever application is installed: read,
      // create and edit, in the `sys_comment` shape above (ruling 6633054352).
      // Left to applications, the capability would depend on which package is
      // installed and vanish on uninstall; read only would leave a task nobody
      // can tick done.
      //
      // These two lines open the OBJECTS. WHICH ROWS is each object's own
      // private sharing, and ⛔ no row policy is added for either: a task is
      // read by its creator (`owner_id`, stamped on insert) and its assignee
      // (the declared `sys_task_assignee` rule, a `field` recipient on
      // `assignee_id` with `edit` access); a note by its creator. [ADR-0139
      // D7] Each is also READ, never written, by a member who can read the
      // record it points at (`object_name` + `record_id`): the sharing
      // service's primary-record arm, pinned by
      // `task-note-primary-record-read.test.ts`. Any other member reads
      // neither, by id or by list — the premise the ruling rests on, pinned
      // with this grant in place by `task-note-objects-36942.test.ts`. The
      // assignee's edit lands through
      // that share: the `owner_only_writes` floor below defers to an `edit`
      // share, measured there too, so no per-object alternative is added.
      //
      // ⛔ No `allowDelete`, for the anchor reason above. [#40893, the
      // maintainer's 2026-12-11 「能」, narrowing ruling 7131539862 for delete
      // by owner] The owner deletes their task or note through plugin-auth's
      // own-row delete doors (`DELETE /api/v1/work/tasks/:id`,
      // `DELETE /api/v1/work/notes/:id`, `task-note-routes.ts`), authorized by
      // `owner_id`, not by a bit here (the D5 note, ruling 6879388034). An
      // external member resolves `external_default` and gets no such line.
      sys_task: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
      sys_note: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
    },
    // [#21237] The identity object's `Admin` group is admin-review data, not a
    // staff directory: `sys_user_org_members` below opens every org peer's row,
    // and this withholds the group on it. Read `identityAdminFieldSecurity`
    // before touching it — the admin sets carry the keeping half.
    fields: identityAdminFieldSecurity('withhold'),
    rowLevelSecurity: [
      // [ADR-0095 D1] The wildcard `tenant_isolation` policy RETIRED here — the
      // tenant wall is now Layer 0 (`tenant-layer.ts`). Its old OR-merge with the
      // owner-scoped policies below is exactly what widened a member's by-id write
      // back to org-wide (W1's write-side twin); Layer 0 now AND-composes the
      // tenant scope, so `owner_only_writes/deletes` finally narrow as intended.
      // Owner-scoped writes/deletes for rank-and-file members: you may modify
      // and delete the records you created, not other users'. Keyed on
      // `created_by` — the column the engine stamps on EVERY record — rather
      // than `owner_id`, which author-defined objects almost never declare. The
      // old `owner_id` key referenced a missing column on real objects, so
      // `computeRlsFilter` dropped the policy and the scoping silently no-op'd
      // (any member could edit/delete any record — #1985). These policies are
      // ENFORCED on writes via the security middleware's pre-image check (a
      // by-id update/delete never builds an RLS `where`, so the predicate is
      // verified against the target row before the mutation). On an object
      // with an owner field record sharing answers the write by ownership and
      // its `allow` replaces these floors (#5492), on every owned OWD — a
      // `public_read_write` object's delete included (ruling of record
      // 7288570890); they still decide alone on an object with no owner field
      // or an undeclared model on a platform table, and for a write made on
      // another user's behalf.
      // [ADR-0090 P2] Applicability domain made EXPLICIT: with the baseline
      // resolving additively for every authenticated principal (the
      // `everyone` anchor — no more fallback cliff), these members-only
      // write restrictions must say who they bind. `org_member` is the
      // rank-and-file membership identity; org admins/owners and platform
      // admins are outside the domain, matching the pre-anchor behavior
      // where they simply never resolved this set.
      {
        name: 'owner_only_writes',
        object: '*',
        operation: 'update',
        using: 'created_by == current_user.id',
        positions: ['org_member'],
      },
      {
        name: 'owner_only_deletes',
        object: '*',
        operation: 'delete',
        using: 'created_by == current_user.id',
        positions: ['org_member'],
      },
      // ── better-auth system tables that lack `organization_id` and would
      //    otherwise be left unprotected by the wildcard rule above. ────
      //
      // The security plugin's RLS injector treats wildcard policies that
      // target a missing field as `RLS_DENY_FILTER` (zero rows) unless a
      // per-object policy contributes an alternate match. Each `*_self`
      // policy below restores per-user visibility on a better-auth table
      // that has `user_id` but no `organization_id`. Tables without
      // `user_id` (`sys_verification`, `sys_jwks`, empty `sys_passkey`)
      // stay DENY for non-admins by design — only platform admins (via
      // `admin_full_access`, which has no RLS) should inspect them.
      // [#20027] ⚠️ Since the wildcard policy retired, nothing above denies
      // them: the blanket's explicit read entry opens the object, so the
      // deny is held by each table's own declared default row scope (`_none`;
      // see "Identity tables scoped by their own declaration" above), which no
      // policy here may replace. `sys_account`, `sys_team_member` and the two
      // OAuth token tables read under their declared `_self` scope the same
      // way. Of the tables that declare one, the carve-outs that stay below
      // are `sys_user`'s (spelled apart from its merged declaration) and the
      // `all` scopes, whose write arm the `'*'` ownership floor above would
      // otherwise pre-empt: with the floor in the collection, the declared
      // default is never collected on `update` / `delete` for an `org_member`.
      {
        name: 'sys_organization_self',
        object: 'sys_organization',
        operation: 'all',
        using: 'id == current_user.organization_id',
      },
      // [#14959 — maintainer ruling 2026-09-03, decision batch #22, verbatim
      // 「同意」] `all`, not `select`. This is the WHICH-ROWS half of the
      // member self-service opening declared by the explicit `sys_user`
      // object entry above; neither half means anything without the other.
      //
      // `all` (rather than adding a second `update`-only policy) is the shape
      // `sys_api_key_self` already ships for exactly this situation, and it is
      // safe here for the same reason: the object entry keeps `allowCreate` /
      // `allowDelete` false, so the insert and delete faces of `all` gate
      // shut one layer up and this policy can only ever NARROW them.
      //
      // ⚠️ The sibling below (`sys_user_org_members`) must STAY `select`.
      // Applicable policies OR-combine, so widening it to `all` would compose
      // an update filter of `id == me OR id IN <every user in my org>` — a
      // member editing any colleague's profile. The self scope and the
      // org-peer VISIBILITY scope are two different questions, and only the
      // first one was ruled.
      {
        name: 'sys_user_self',
        object: 'sys_user',
        operation: 'all',
        using: 'id == current_user.id',
      },
      // Org collaborators: members can see other users in the same
      // organization. Without this, owner/assignee lookups, @-mention
      // suggestions, reviewer pickers and team-roster surfaces all
      // collapse to just the current user. `org_user_ids` is
      // pre-resolved by runtime/resolve-execution-context from
      // `sys_member` for the active organization. Sensitive credential
      // tables (`sys_account`, `sys_session`, `sys_api_key`, …) keep
      // their stricter self-only scopes (the carve-outs here, or the
      // table's own declared default).
      {
        name: 'sys_user_org_members',
        object: 'sys_user',
        operation: 'select',
        using: 'id in current_user.org_user_ids',
      },
      {
        name: 'sys_session_self',
        object: 'sys_session',
        operation: 'all',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_two_factor_self',
        object: 'sys_two_factor',
        operation: 'all',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_user_preference_self',
        object: 'sys_user_preference',
        operation: 'all',
        using: 'user_id == current_user.id',
      },
      // [rulings 6968686390, 6969143776 and 6973785798] The WHICH-ROWS half of
      // the `sys_notification_preference` grant above. A row whose `user_id` is
      // EMPTY is the organization's default for everyone (ADR-0118 D1), so a
      // member must stay off it on every face. Two policies, the
      // `sys_invitation_org_admin` shape (a `positions` domain belongs on the
      // WIDENING policy, never on the narrowing one):
      //   - `sys_notification_preference_self` carries NO `positions`: it binds
      //     every principal that resolves the grant, so a role that normalizes
      //     to neither owner nor admin (`delegated_admin`) is narrowed to its
      //     own rows like an ordinary member. Its `check` is load-bearing:
      //     without one, the write check is the OR of every applicable `using`
      //     (`writeCheckPolicies`, case 2), with the `owner_only_writes` floor
      //     above taking part. A row the member created keeps
      //     `created_by == current_user.id`, so they could move it to another
      //     person or to the empty user, muting a topic for the whole
      //     organization. A declared `check` alone judges the row as written.
      //   - `sys_notification_preference_org_admin` widens organization owners
      //     and administrators back to every row (Layer 0, the tenant wall,
      //     AND-composes ahead of it), so their Setup grid lists, creates,
      //     edits and deletes as before. `delegated_admin` is deliberately
      //     absent.
      // ⚠ The widener's `check` is `topic != null` ON PURPOSE, coupled to
      // `topic` being a REQUIRED field with a `defaultValue`: the insert check
      // judges the post-hook write image, where `id` is not yet assigned (so
      // `id != null` would refuse every administrator create) but a defaulted
      // `topic` always is. If `topic` ever becomes optional, an administrator's
      // create is refused, never widened.
      // `default-permission-sets.notification-preference.integration.test.ts`
      // pins both policies per persona.
      {
        name: 'sys_notification_preference_self',
        object: 'sys_notification_preference',
        operation: 'all',
        using: 'user_id == current_user.id',
        check: 'user_id == current_user.id',
      },
      {
        name: 'sys_notification_preference_org_admin',
        object: 'sys_notification_preference',
        operation: 'all',
        using: 'id != null',
        check: 'topic != null',
        positions: [BUILTIN_IDENTITY_ORG_OWNER, BUILTIN_IDENTITY_ORG_ADMIN],
      },
      // [ruling 7406107455, letter A] The WHICH-ROWS half of the
      // `sys_approval_delegation` grant above, in the notification-preference
      // shape just above (ruling 6973785798): the object has no owner anchor
      // and a public sharing default, so without a row policy the grant would
      // let every member read every colleague's absence, dates and reason.
      //   - `sys_approval_delegation_self` carries NO `positions`: it binds
      //     every principal that resolves the grant, so a delegated
      //     administrator is narrowed to their own rows like a member. Its
      //     `check` is load-bearing: without one the write check is the OR of
      //     every applicable `using`, the `owner_only_writes` floor included,
      //     so a row the member created could be judged by `created_by` alone.
      //   - `sys_approval_delegation_org_admin` widens organization owners and
      //     administrators back to every row (Layer 0, the tenant wall,
      //     AND-composes ahead of it), so their Setup grid is unchanged; the
      //     platform administrator of a single-organization deployment holds
      //     the owner identity, so their grid rests on it too.
      //     `delegated_admin` is deliberately absent.
      // The widener's `check`, `delegator_id != null`, holds on every row
      // that can be stored (the field is required, and the write guard stamps
      // an omitted one before the check runs). An administrator's own create
      // passes the self policy's check whatever this one says, and a write
      // naming another delegator is the guard's refusal, so this check admits
      // exactly one thing: an administrator's edit of another person's row.
      // WHICH edit is that guard's too: an earlier end, and nothing else. The
      // policy says which rows, not which change, so it is not narrowed here.
      // `approval-delegation-own-rows.dogfood.test.ts` (packages/qa/dogfood)
      // pins both policies per persona at the HTTP door.
      {
        name: 'sys_approval_delegation_self',
        object: 'sys_approval_delegation',
        operation: 'all',
        using: 'delegator_id == current_user.id',
        check: 'delegator_id == current_user.id',
      },
      {
        name: 'sys_approval_delegation_org_admin',
        object: 'sys_approval_delegation',
        operation: 'all',
        using: 'id != null',
        check: 'delegator_id != null',
        positions: [BUILTIN_IDENTITY_ORG_OWNER, BUILTIN_IDENTITY_ORG_ADMIN],
      },
      {
        name: 'sys_api_key_self',
        object: 'sys_api_key',
        operation: 'all',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_device_code_self',
        object: 'sys_device_code',
        operation: 'all',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_oauth_consent_self',
        object: 'sys_oauth_consent',
        operation: 'all',
        using: 'user_id == current_user.id',
      },
      // OAuth applications a user has registered themselves (Account →
      // Developer → OAuth Applications). `sys_oauth_application` has no
      // `organization_id`; this `_self` carve-out is its Layer 1 scoping
      // (Layer 0 is inert on a non-tenant object).
      {
        name: 'sys_oauth_application_self',
        object: 'sys_oauth_application',
        operation: 'all',
        using: 'user_id == current_user.id',
      },
      // [#7344] The personal inbox (Account → Inbox → Notifications, and the
      // console bell). Neither object declares `organization_id`, so Layer 0 is
      // inert on them exactly as it is on `sys_oauth_application` above and these
      // `_self` policies ARE their row scoping — without them the read bit added
      // to `objects` would be org-wide, which is the one outcome the ruling's
      // "RLS-scoped to the caller" forbids. `select` (not `all`) because the
      // grants are read-only; the writer is the inbox channel, not the member.
      {
        name: 'sys_inbox_message_self',
        object: 'sys_inbox_message',
        operation: 'select',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_notification_receipt_self',
        object: 'sys_notification_receipt',
        operation: 'select',
        using: 'user_id == current_user.id',
      },
      // [#8095] The invitation ledger is ADMINISTRATIVE INTENT, not a staff
      // directory — row-scoped to the addressee.
      //
      // `sys_invitation` is in BETTER_AUTH_MANAGED_OBJECTS, so the blanket above
      // grants read on it; this set declared NO policy for the object, and an
      // object with no applicable policy compiles to a null Layer 1 — i.e. no
      // row filter at all (`RLSCompiler.compileFilter` returns null on an empty
      // applicable set). Measured live: a plain `member` of an org got
      // `200, total: 2` on `GET /api/v1/data/sys_invitation` — byte-identical to
      // what the org OWNER sees, including other people's email addresses, the
      // role each is about to be granted, the inviter and the expiry. Pending
      // invitees are not members and never consented to a directory listing, and
      // "who is about to become an admin" is the wrong thing to broadcast.
      //
      // Maintainer ruling (2026-08-12): narrow the read to owner/admin, PLUS a
      // row-scope carve-out so an invitee still sees THEIR OWN invitation. Both
      // halves are load-bearing and this policy is both of them at once:
      //   - NARROWING — for a rank-and-file member this is now the only
      //     applicable policy, so the readable set is exactly `{their own row}`;
      //   - CARVE-OUT — the accept flow's surfaces are record-scoped
      //     (`sys_invitation`'s `accept_invitation` / `reject_invitation` row
      //     actions declare `visible: record.email == ctx.user.email`), so an
      //     invitee who cannot READ their row cannot act on it. Narrowing
      //     without this predicate would break acceptance while looking like a
      //     permissions fix.
      // ⚠️ This set resolves for EVERY authenticated principal (the `everyone`
      // anchor), so the predicate binds org owners and admins too — and the
      // arrival of a first policy on an object that had none is a NARROWING for
      // whoever it reaches, not a no-op. Keeping the admin whole therefore takes
      // an explicit admission on their side: `sys_invitation_org_admin` in
      // `organization_admin` (which the `_no_bypass` variant inherits). Read its
      // comment before touching either one — the two mechanisms that look like
      // they already cover the admin (the `viewAllRecords` short-circuit and
      // `sys_invitation_org`) are BOTH absent on the default `single` posture,
      // and with only this policy in place the org owner measurably read zero
      // invitations.
      //
      // `email` (not `user_id`): an invitation predates the account it invites,
      // so the addressee is identified by address. `current_user.email` is the
      // auth-enforced, unique-by-construction identity `RLSUserContext` exposes
      // for exactly this (the display `name` is deliberately not exposed). When
      // it cannot be resolved the policy compiles to nothing and the single
      // applicable policy yields `RLS_DENY_FILTER` — zero rows, fail-closed.
      //
      // `select` (not `all`), matching `sys_inbox_message_self` above: every
      // write on this table is denied at the object layer by the managed-object
      // block, refused again by the ADR-0092 D2 identity write guard, and
      // answered 405 by `apiMethods: ['get', 'list']` before either. The #7665
      // derive-from-select rule additionally lends this predicate to the write
      // classes should a write bit ever be granted, so `all` would buy nothing
      // and would overstate what the policy is for.
      {
        name: 'sys_invitation_self',
        object: 'sys_invitation',
        operation: 'select',
        using: 'email == current_user.email',
      },
      // [#8240] The ISSUER half of the same object: a `delegated_admin` reads
      // the invitations THEY THEMSELVES issued. Sibling of the addressee policy
      // directly above — same set, same mechanism, same `select` — differing
      // only in which end of the invitation it keys on.
      //
      // What #8095 left behind, measured: `delegated_admin` exists precisely as
      // the invitation-issuing principal that is NOT an org admin (ADR-0105 D8 /
      // #3697 — better-auth grants `invitation: ["create"]` to owner/admin only,
      // and under a wall-enforcing posture those two are auto-elevated to tenant
      // admins, so the delegated grade is the only caller the scope-bounded
      // issuance path has). The narrowing's admin admission is domained to
      // `org_owner`/`org_admin`, and this role normalizes to NEITHER
      // (`mapMembershipRole` maps only owner/admin/member and passes unknown
      // values through verbatim); it does not receive `organization_admin` from
      // the auto-grant either, whose test is `roles.includes('owner') ||
      // roles.includes('admin')` over the comma-split list. So the only policy
      // that reached it was the addressee scope above, and it read its own
      // incoming invitations only — never the ones it had just issued. It could
      // create invitations it then could not list, with no second path back
      // (better-auth's own `list-invitations` route is owner/admin-gated too).
      //
      // Maintainer ruling (2026-08-13): option C. The issuing principal may
      // confirm and review ITS OWN work; the ledger's audience is NOT widened
      // beyond what #8095 ruled. Letting `delegated_admin` read the whole ledger
      // (adding it to `sys_invitation_org_admin`'s domain) was considered and
      // REJECTED for exactly that widening — do not "simplify" this policy into
      // that one. Leaving it unable to see its own issuance was also rejected:
      // an issuer that cannot confirm its own issuance is a broken shape.
      //
      // WARNING: the predicate IS the ruling. `inviter_id == current_user.id` is
      // what makes this scope-bounded rather than an admin admission in
      // disguise, and the two are indistinguishable to any pin that only asks
      // whether the delegate can see A row — under `using: 'id != null'` it sees
      // one too. The coverage therefore requires a ledger with MORE THAN ONE
      // inviter and asserts the negative case (someone else's invitation stays
      // invisible); a single-inviter fixture cannot tell the ruled option from
      // the rejected one. See `invitation-ledger-row-scope.dogfood.test.ts`.
      //
      // Why a `positions` DOMAIN, when the predicate looks self-domaining: only
      // owner/admin/delegated_admin can ever BE an `inviter_id`, and the first
      // two already read the whole ledger — so today the domain changes no
      // persona's result. It is here for the case that outlives today: a
      // principal DEMOTED out of an administrative grade would otherwise keep a
      // permanent window onto the invitations it issued while it held one, which
      // is a wider grant than "a `delegated_admin` sees the invitations they
      // themselves issued". The domain only ever WIDENS (same argument as
      // `sys_invitation_org_admin`): a principal it does not match keeps the
      // addressee scope above and fails closed, so it can never be the reason
      // someone reads MORE.
      //
      // No twin in `viewer_readonly`, deliberately: this set carries the
      // `everyone` anchor and resolves for every authenticated principal, so a
      // delegate holding `viewer_readonly` gets this policy from here anyway —
      // and a read-only viewer that issued an invitation is not a shape the
      // system can produce.
      {
        name: 'sys_invitation_issuer',
        object: 'sys_invitation',
        operation: 'select',
        using: 'inviter_id == current_user.id',
        positions: [MEMBERSHIP_ROLE_DELEGATED_ADMIN],
      },
      // [commit c25b2d52a] COMMENT MODERATION — the one object whose delete authority is
      // NOT the `created_by` floor above, because a tighter authority already
      // owns it and the floor was pre-empting it.
      //
      // Maintainer ruling (2026-08-15, accepting the escalation's reading 1):
      // comment moderation is a declared, implemented capability and the
      // platform delete floor must not pre-empt it. The widening is scoped to
      // `sys_comment`; ⛔ the wildcard floor itself is NOT weakened.
      //
      // What was broken. `plugin-audit`'s comment gate
      // (`plugin-audit/src/comment-access-hooks.ts`) implements an explicit
      // author-or-parent-editor rule on `beforeDelete` — "Rewriting or removing
      // someone else's words is moderation, hence the tighter
      // author-or-parent-editor rule" — deriving a comment's access from the
      // record its `thread_id` names, exactly as an attachment's derives from
      // its parent. `owner_only_deletes` above is a SECOND, PARENT-BLIND
      // implementation of the same question, and it runs FIRST: a parent-record
      // editor moderating someone else's comment holds `org_member` and is not
      // the comment's `created_by`, so the floor answered `PERMISSION_DENIED`
      // before the moderation rule was ever consulted. Net effect measured in
      // commit c25b2d52a: moderation was dead in EVERY org-bound deployment, and the only
      // fixture that proved the capability
      // (`qa/dogfood/test/comments-permission-matrix.dogfood.test.ts` case (d))
      // was green solely because it booted org-less — #8023's disarm shape, so
      // nothing saw it. That fixture is now armed and is this policy's pin.
      //
      // Why the predicate is `id != null` rather than a row-binding one. The
      // parent-editor limb is not expressible as a row predicate: the authority
      // lives on ANOTHER record (the one `thread_id` names, resolved through
      // sharing's `canEdit`), and RLS has no join. So this policy does not
      // re-implement the rule — it contributes the ALTERNATE MATCH that stops
      // the floor pre-empting it, and the tighter rule stays where it is
      // implemented. `id != null` is every row of this object, said plainly —
      // the same spelling and the same reasoning as `sys_invitation_org_admin`
      // above. What actually narrows `sys_comment` deletes is, in order: the
      // object-level delete bit (this set grants NO `allowDelete` — it comes
      // from an ordinary position-distributed set), Layer 0's tenant wall, and
      // then plugin-audit's gate, which requires EVERY matched row to pass and
      // fails closed on a thread naming no authorizable parent. That gate is
      // not optional: `AuditPlugin` registers `sys_comment` and installs the
      // gate in the same `start()` (`audit-plugin.ts`), so the object cannot
      // exist in a deployment where this policy is the last word.
      //
      // Why the `positions` DOMAIN is load-bearing, not decoration. It confines
      // the widening to exactly the principals `owner_only_deletes` binds. An
      // UNDOMAINED twin would reach principals whose delete-class collection is
      // empty today (an org-less session, `everyone`-only anchors) — and an
      // empty write class is precisely the trigger for #7665's
      // derive-from-select rule (`security-plugin.ts`: derive only when no
      // write-scope predicate applies). Adding a `using` for those principals
      // would switch that derivation OFF and hand them a WIDER delete scope
      // than they have today, on every `sys_comment` row. The domain keeps
      // their collection empty and their behaviour byte-identical.
      //
      // `delete` only — not `all`. `update` is the other half of plugin-audit's
      // rule, and it is deliberately left under the floor: commit c25b2d52a's ruling is on the
      // delete limb, which is the one it measured. Widening the edit limb is a
      // separate decision on the same manual floor; do not fold it in here
      // because the gate happens to share a code path.
      {
        name: 'sys_comment_moderation',
        object: 'sys_comment',
        operation: 'delete',
        using: 'id != null',
        positions: ['org_member'],
      },
      // [#20001, #20027] The SCIM projection and credential tables read under
      // their objects' own declared scope — see "Identity tables scoped by
      // their own declaration" above.
      // [ADR-0131 D7] The compliance ledger: the rows about the active
      // organization, for a ledger read any set grants — see `auditLedgerRowScope`.
      ...auditLedgerRowScope(),
    ],
  }),
  PermissionSetSchema.parse({
    name: 'viewer_readonly',
    label: 'Viewer — Read-Only',
    // A read wildcard without the superuser bits: row visibility is still
    // sharing's, so the copy says "as far as sharing allows", not "every record".
    description:
      'Read-only users: read records across every object, as far as sharing allows, but create, edit or delete nothing.',
    objects: {
      '*': {
        allowRead: true,
        allowCreate: false,
        allowEdit: false,
        allowDelete: false,
      },
      // Belt-and-suspenders: explicit deny on managed objects even though
      // the wildcard already denies — keeps the policy readable when
      // future relaxations might widen the wildcard.
      ...denyWritesOnManagedObjects(),
    },
    // [#21237] Repeated here rather than inherited from `member_default`: this
    // set opens the org-peer identity read on its own (`sys_user_org_members`
    // below). See `identityAdminFieldSecurity`.
    fields: identityAdminFieldSecurity('withhold'),
    rowLevelSecurity: [
      // [ADR-0095 D1] The wildcard `tenant_isolation` policy RETIRED here — the
      // tenant wall is now Layer 0 (`tenant-layer.ts`). The `_self` carve-outs
      // below are identity-table scoping, not tenant walls, and stay.
      {
        name: 'sys_organization_self',
        object: 'sys_organization',
        operation: 'select',
        using: 'id == current_user.organization_id',
      },
      {
        name: 'sys_user_self',
        object: 'sys_user',
        operation: 'select',
        using: 'id == current_user.id',
      },
      // Org collaborators (read-only): see `sys_user_org_members` in
      // `member_default` for rationale.
      {
        name: 'sys_user_org_members',
        object: 'sys_user',
        operation: 'select',
        using: 'id in current_user.org_user_ids',
      },
      {
        name: 'sys_session_self',
        object: 'sys_session',
        operation: 'select',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_two_factor_self',
        object: 'sys_two_factor',
        operation: 'select',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_user_preference_self',
        object: 'sys_user_preference',
        operation: 'select',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_api_key_self',
        object: 'sys_api_key',
        operation: 'select',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_device_code_self',
        object: 'sys_device_code',
        operation: 'select',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_oauth_consent_self',
        object: 'sys_oauth_consent',
        operation: 'select',
        using: 'user_id == current_user.id',
      },
      // [#8095] Same row scope as `member_default`'s `sys_invitation_self`, and
      // it must be repeated here rather than inherited: this set is resolved
      // INSTEAD of the member baseline for a read-only principal, and its `'*'`
      // wildcard read is if anything wider — carrying no `viewAllRecords`, it
      // does NOT take the Layer 1 short-circuit, so without a policy of its own
      // a viewer would read the whole org's invitation ledger that a member can
      // no longer see. `select` here matches this set's own convention (every
      // carve-out above is `select`; `viewer_readonly` grants no write bit at
      // all) and happens to agree with `member_default`'s — which is NOT a rule
      // to generalise from: the `sys_api_key_self` carve-out is spelled three
      // times across these sets at two different `operation` values. Read the
      // `operation` on each policy; never infer it from a same-named sibling.
      {
        name: 'sys_invitation_self',
        object: 'sys_invitation',
        operation: 'select',
        using: 'email == current_user.email',
      },
      // [#20001, #20027] The SCIM projection and credential tables, which this
      // set names through the blanket, read under their objects' own declared
      // scope — see "Identity tables scoped by their own declaration" above.
      // [ADR-0131 D7] Repeated here rather than inherited from `member_default`,
      // which is not resolved where no platform baseline is composed: the
      // compliance ledger's organization scope, which this set's wildcard read
      // reaches. See `auditLedgerRowScope` above for why the copy stays.
      ...auditLedgerRowScope(),
    ],
  }),

  // ── External members: the self-service floor, never the directory ─────────
  //
  // [ruling of record 6355206139, letter B, E4] The baseline of a holder of the
  // `external` organization role — a portal user (a supplier's, a customer's)
  // admitted through the organization invite. Its holder is NOT given the
  // `everyone` anchor (the resolver withholds it from `org_external`), so
  // neither `member_default`, nor an app's `isDefault` set, nor an accepted
  // package default reaches it; this set is what its identity position names
  // (`builtin-positions.ts`) and what the plugin's additive baseline resolves
  // for it in their place (`security-plugin-permission-sets.ts`).
  //
  // What it carries is `member_default`'s OWN-ROW reach and nothing else:
  //   - every object it names reads under an own-row scope — a `_self`
  //     carve-out below, or the object's own declared `_self` default
  //     (`sys_account`, `sys_team_member`, the two OAuth token tables);
  //   - `sys_user_org_members` is the one carve-out it leaves out: that scope
  //     opens every fellow member's identity row, and policies OR-combine, so
  //     no application set could narrow it again;
  //   - `sys_member` gains the own-row scope `member_default` never needed
  //     (`sys_member_self`): an external reads its own membership, not the
  //     member list;
  //   - the objects `member_default` reads with NO row scope are not named
  //     (`sys_team`, the SSO provider and the OAuth resource tables), and
  //     nothing is granted on the structure tables.
  //
  // ⛔ No `'*'` wildcard and no `allowDelete` anywhere: anchor-safe, like the
  // baseline it stands in for (ADR-0090 D5). ⛔ Not a member of
  // `MANAGED_DENY_TARGET_SETS`: the registry-driven injection there is a READ
  // grant on every managed table this set does not name, which would hand an
  // external every newly declared identity table. Data beyond its own rows
  // comes only through explicit grants — positions, permission sets, sharing.
  //
  // [Stage 2 — the owner_only floor] The platform's write ownership floor,
  // `owner_only_writes` / `owner_only_deletes`, in the same spelling as
  // `member_default`'s and bound to `org_external`: an external may modify and
  // delete the records it created, not other users', whatever object grant it
  // holds. Same object, name and predicate, so the floor's provenance
  // (`platform-ownership-policies.ts`) recognises it, and every composition
  // that relieves a member's floor relieves this one identically — an
  // edit-level share, a `public_read_write` update, a covering master gate.
  // Without it an external's by-id write reached every row its grant opened
  // while a member's stopped at its own: the EXTERNAL ⊆ MEMBER nesting
  // (ADR-0095 D2) broken on the write side. The OWD half of the same floor is
  // plugin-sharing's (`owdForAudience`, `@objectstack/core`).
  PermissionSetSchema.parse({
    name: EXTERNAL_DEFAULT_PERMISSION_SET,
    label: 'External Member — Own Records',
    description:
      'People from outside the organization, such as customers or suppliers: their own profile and records, plus only what is shared with them.',
    objects: {
      // Self-service profile edits, bounded exactly as `member_default`'s
      // (`sys_user_self` below + the ADR-0092 D2 column whitelist).
      sys_user: { allowRead: true, allowCreate: false, allowEdit: true, allowDelete: false },
      sys_member: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
      sys_organization: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
      sys_invitation: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
      sys_account: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
      sys_session: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
      sys_two_factor: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
      sys_team_member: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
      // Revoke-own-key, bounded as `member_default`'s (`sys_api_key_self` +
      // the `revoked`-only column whitelist).
      sys_api_key: { allowRead: true, allowCreate: false, allowEdit: true, allowDelete: false },
      sys_device_code: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
      sys_oauth_application: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
      sys_oauth_consent: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
      sys_oauth_access_token: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
      sys_oauth_refresh_token: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
      sys_user_preference: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
      sys_inbox_message: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
      sys_notification_receipt: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
    },
    // The `Admin` group stays withheld on the holder's own row, as on a
    // member's (field security is row-blind). See `identityAdminFieldSecurity`.
    fields: identityAdminFieldSecurity('withhold'),
    rowLevelSecurity: [
      {
        name: 'sys_organization_self',
        object: 'sys_organization',
        operation: 'all',
        using: 'id == current_user.organization_id',
      },
      {
        name: 'sys_user_self',
        object: 'sys_user',
        operation: 'all',
        using: 'id == current_user.id',
      },
      {
        name: 'sys_member_self',
        object: 'sys_member',
        operation: 'select',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_session_self',
        object: 'sys_session',
        operation: 'all',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_two_factor_self',
        object: 'sys_two_factor',
        operation: 'all',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_user_preference_self',
        object: 'sys_user_preference',
        operation: 'all',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_api_key_self',
        object: 'sys_api_key',
        operation: 'all',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_device_code_self',
        object: 'sys_device_code',
        operation: 'all',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_oauth_consent_self',
        object: 'sys_oauth_consent',
        operation: 'all',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_oauth_application_self',
        object: 'sys_oauth_application',
        operation: 'all',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_inbox_message_self',
        object: 'sys_inbox_message',
        operation: 'select',
        using: 'user_id == current_user.id',
      },
      {
        name: 'sys_notification_receipt_self',
        object: 'sys_notification_receipt',
        operation: 'select',
        using: 'user_id == current_user.id',
      },
      // The addressee's own invitation, so an external invited to a second
      // organization can read and accept it (`member_default`'s policy).
      {
        name: 'sys_invitation_self',
        object: 'sys_invitation',
        operation: 'select',
        using: 'email == current_user.email',
      },
      // [ADR-0131 D7] For a ledger read an explicit grant may give.
      ...auditLedgerRowScope(),
      // The owner_only write floor (see the note above the set).
      {
        name: 'owner_only_writes',
        object: '*',
        operation: 'update',
        using: 'created_by == current_user.id',
        positions: [BUILTIN_IDENTITY_ORG_EXTERNAL],
      },
      {
        name: 'owner_only_deletes',
        object: '*',
        operation: 'delete',
        using: 'created_by == current_user.id',
        positions: [BUILTIN_IDENTITY_ORG_EXTERNAL],
      },
    ],
  }),

  // ── [ADR-0090 D10] MCP agent ceiling sets ────────────────────────────────
  // The capability ceiling an OAuth-authenticated MCP agent runs under,
  // derived from the token's consented scopes (see
  // `scopesToAgentPermissionSets`). These are ONE SIDE of the D10 intersection:
  // the delegating user's own leg provides all row/owner/tenant narrowing (its
  // sets' policies, and each object's declared default row scope where those
  // carry none — the ceiling's own leg collects no default, ruling of record
  // 6278784335 on #24341, letter B), so these carry pure CRUD bits and NO
  // row-level security. They are never bound
  // to a position or an audience anchor — the producer
  // (`resolve-execution-context`) injects them onto the agent principal's
  // context directly — so the anchor high-privilege gate does not apply.
  //
  // ── WHAT EACH SCOPE STILL SUBTRACTS ─────────────────────────────────────
  // [maintainer ruling 2026-09-08, issue #16549, option 1] The ruling widened
  // exactly ONE axis — record-visibility DEPTH — and required the remaining
  // subtractions to be written down, because "a subtraction nobody wrote down
  // is the next card". These sets declare no `readScope` / `writeScope` and no
  // `viewAllRecords` / `modifyAllRecords`, which the D10 fold now reads as
  // NO OPINION on depth (`PermissionEvaluator.getDeclaredScope` →
  // `intersectDelegatedScope`): the delegator's own depth stands, so
  // `agent ∩ user = user` for visibility and the Setup page's promise —
  // "every call runs under the caller's own permissions and row-level
  // security" — is true rather than rewritten.
  //
  // [#46791, the same ruling] A WRITE follows the person as a read does. The
  // person's half of an update or a delete is the answer their own direct
  // request gets: their write scope, an edit share, the record's queue, a row
  // rule, the master of a detail, and the ownership floor only where their own
  // request meets it (`by-id-write-composition.ts`). A ceiling carries no floor
  // and no row rule, so its own half takes nothing away here. ⛔ Everything
  // below is what the ceiling still removes:
  //
  //   `data:read` → `mcp_agent_data_read`
  //     · NO write of any kind. `allowCreate` / `allowEdit` / `allowDelete` are
  //       absent, so the CRUD gate refuses insert/update/delete for ANY
  //       delegator, including a platform admin. (The tool surface is narrowed
  //       too — `registerObjectTools` does not register the write tools without
  //       `data:write` — but the DATA-LAYER refusal here is the enforced one.)
  //     · NO `allowTransfer`: an ownership transfer is refused even where the
  //       delegator holds it (`security-plugin.ts` transfer gate — BOTH sides
  //       must grant it).
  //     · NO `allowExport`.
  //     · NO `systemPermissions`, so every capability-gated object stays denied
  //       regardless of the delegator's capabilities.
  //     · `private`-posture SYSTEM objects (`sys_*`, or `isSystem: true`) are NOT
  //       covered by the `'*'` wildcard, so the agent is denied outright — a
  //       loud refusal, never a narrowed count. A private BUSINESS object is
  //       covered: the ceiling takes nothing away there and the delegator's own
  //       grant decides (ruling on #48407, `agent-ceiling-private-object.ts`).
  //
  //   `data:write` → `mcp_agent_data_write`
  //     · Everything above except the write bits, PLUS:
  //     · `sys_*` / better-auth-managed identity tables stay READ-ONLY via
  //       `denyWritesOnManagedObjects()` — the one arm that survives even an
  //       admin delegator.
  //     · NO `allowTransfer` (unchanged: the write ceiling never carried it): no
  //       record gets another owner, queue or company. A record in a queue may
  //       still be claimed and released where the person may do it (ADR-0142 D4).
  //     · NO `allowExport`.
  //     · Two records the person may change and the assistant may not, both
  //       answered by `@objectstack/plugin-sharing`'s own gate, which asks for
  //       no one who acts for another: one that only an authored row rule opens
  //       to the person, outside their scope and shares
  //       (`probeAuthoredRowWrite`); and one without an owner that only
  //       `modifyAllRecords` opens to them.
  //     · A `controlled_by_parent` detail under no parent (an optional one left
  //       empty) that is not the person's own: `modifyAllRecords` on the detail
  //       opens it to them, and the parent gate asks each half's own sets for
  //       that bit (`nullMasterRowWritable`), which a ceiling does not carry.
  //     · `ownerMayEdit` on a `controlled_by_parent` detail: the owner of a line
  //       who may only read its master edits it themselves, not through an
  //       assistant (ADR-0055, the 2026-10-26 amendment, keeps that for a ruling
  //       of its own).
  //
  //   neither scope → `mcp_agent_restricted`
  //     · `objects: {}` — no object reaches the agent at all; the resolved list
  //       is non-empty only so enforcement fails CLOSED.
  //
  //   ALL scopes, on every path
  //     · The delegator's own grants still bound everything: CRUD, FLS masks,
  //       Layer 0 tenant wall, Layer 1 RLS and record sharing are each AND-ed
  //       across both principals (`security-plugin.ts`, ADR-0090 D10).
  //     · A dangling delegator (`sys_user` gone) fails CLOSED.
  //     · Share-MANAGEMENT authority is not delegated: `ISecurityService`'s
  //       `hasWriteBypass` → `false` and `resolveWriteScope` → `'own'` for any
  //       on-behalf-of context, so `ISharingService.canManageShares` refuses.
  //       ⛔ Deliberately left in place by the ruling, which names visibility.
  PermissionSetSchema.parse({
    name: MCP_AGENT_PERMISSION_SET_READ,
    label: 'MCP Agent — Read Only',
    // The read-only ceiling for an agent acting on behalf of a user, from the
    // OAuth `data:read` scope; bounded by the delegating user's own
    // permissions (the D10 intersection above).
    description:
      'AI assistants a user connects with read access: they read what that user can read and change nothing.',
    objects: {
      '*': { allowRead: true },
    },
  }),
  PermissionSetSchema.parse({
    name: MCP_AGENT_PERMISSION_SET_WRITE,
    label: 'MCP Agent — Read & Write',
    // The read+write ceiling for an agent acting on behalf of a user, from the
    // OAuth `data:write` scope: full CRUD, still bounded by the delegating
    // user's own permissions. The copy names what the scope still takes away
    // from that user: the better-auth managed identity tables stay read-only
    // ("user and sign-in data"), and no share is managed and no record handed
    // over ("sharing and ownership").
    description:
      'AI assistants a user connects for reading and writing: they read, change and delete what that user can, except user and sign-in data, sharing and ownership.',
    objects: {
      '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true },
      // Even a write-scoped agent must not mutate better-auth identity tables
      // directly — a belt to the intersection's braces (the user's baseline
      // already denies these, but an admin delegator would not).
      ...denyWritesOnManagedObjects(),
    },
  }),
  PermissionSetSchema.parse({
    name: MCP_AGENT_PERMISSION_SET_RESTRICTED,
    label: 'MCP Agent — No Data Access',
    // The no-object-access floor for an agent with no data scope (for example
    // `actions:execute` only). It keeps the resolved set list non-empty so
    // enforcement fails CLOSED, never open.
    description:
      'AI assistants a user connects without data access: they can run the actions they were allowed, but read or change no record.',
    objects: {},
  }),
];

/**
 * [ADR-0105 D4] Derive the wall-less org-admin variant
 * ({@link ORGANIZATION_ADMIN_NO_BYPASS}) from `organization_admin` by dropping
 * the wildcard `viewAllRecords`/`modifyAllRecords` bits, and with them the
 * wildcard `viewAllFields` — everything else
 * (object grants, managed-write denies, the assignment-table overrides,
 * system permissions, the identity RLS carve-outs) is carried over verbatim.
 *
 * DERIVED, never a second literal: two hand-maintained copies of a
 * high-privilege set are a drift waiting to happen, and the drift would be a
 * silent privilege difference. The only intended delta is the superuser bits
 * (and the `viewAllFields` bit that rides with them on the wildcard), so the
 * only thing this function may do is remove them.
 *
 * ⚠️ The copy is SHALLOW and taken at MODULE LOAD, so what it carries over is
 * the compile-time baseline only — the registry-driven managed-write denies
 * that `applyManagedWriteDenies` injects into the parent's `objects` at
 * `kernel:ready` can never propagate here. "Carried over verbatim" holds for
 * the registry union because the variant is its own member of
 * `MANAGED_DENY_TARGET_SETS` and receives the same injection directly
 * (#14029), not because the derivation sees it.
 *
 * `auto-org-admin-grant` picks between the two by posture: a wall-enforcing
 * posture bounds the bits (grant `organization_admin`); a wall-less one does
 * not (grant this).
 */
function deriveWallLessOrgAdmin(base: PermissionSet): PermissionSet {
  // [ADR-0105 D4 / finding F2] The description is admin copy on Setup's
  // Permission Sets page, so the decision ids stay here, not in the string.
  // The engineering reading: organization administration WITHOUT blanket
  // record visibility, granted instead of `organization_admin` when the tenancy
  // posture enforces no organization wall, where nothing would bound the
  // superuser bits. Ownership, sharing and business RLS still apply; grant
  // `admin_full_access` (or an explicit set carrying the bits) when a
  // deployment-wide data superuser is genuinely intended.
  //
  // [Field-axis split, ruling of record 6912661484] `viewAllFields` leaves
  // with the two bypass bits. The variant never read the fields another set
  // hides, so keeping the parent's `viewAllFields` would hand its holders
  // every such field, a widening nobody ruled. It is a field vote, not a
  // record bypass: dropping it is about keeping the variant's answer, not
  // about the tenant wall.
  const objects: Record<string, any> = { ...(base.objects ?? {}) };
  const { viewAllRecords: _v, modifyAllRecords: _m, viewAllFields: _f, ...wildcardWithoutBypass } =
    (objects['*'] ?? {}) as Record<string, unknown>;
  objects['*'] = wildcardWithoutBypass;
  return PermissionSetSchema.parse({
    ...base,
    name: ORGANIZATION_ADMIN_NO_BYPASS,
    label: 'Organization Administrator (no record bypass)',
    description:
      'Organization admins on a deployment with no wall between organizations: the same administration, but only the records their ownership and sharing open.',
    objects,
  });
}

export const defaultPermissionSets: PermissionSet[] = (() => {
  const orgAdmin = baseDefaultPermissionSets.find((ps) => ps.name === ORGANIZATION_ADMIN);
  if (!orgAdmin) return baseDefaultPermissionSets;
  // Placed directly after its parent so the seeded row order stays stable and
  // the two variants read as a pair.
  const idx = baseDefaultPermissionSets.indexOf(orgAdmin);
  return [
    ...baseDefaultPermissionSets.slice(0, idx + 1),
    deriveWallLessOrgAdmin(orgAdmin),
    ...baseDefaultPermissionSets.slice(idx + 1),
  ];
})();
