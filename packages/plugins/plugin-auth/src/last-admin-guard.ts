// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [cloud ADR-0024 D5.2] Break-glass — a write may never leave this environment
 * with ZERO administrators able to sign in.
 *
 * FIVE write shapes can take the last administrator away, and this guard
 * holds on all of them — they are one invariant, not five policies:
 *
 *  1. **`sys_user.banned = true`** (#5892) — how every *disable* lands: the
 *     better-auth admin plugin's ban endpoint writes it, and so does the SCIM
 *     lifecycle. `@better-auth/scim` 1.6.x mapped a SCIM `active: false` onto
 *     that same admin ban itself; 1.7.0 removed that write and replaced it
 *     with an OPTIONAL host callback, so since #14360 the ban is landed by
 *     `plugin-auth`'s own `identity.reconcileUser` (`auth-manager.ts` ->
 *     `user-ban-write.ts`) — the same column and the same hook, a different
 *     author. SCIM still forces the admin plugin on (ADR-0134), which is what
 *     supplies the column and the `BANNED_USER` sign-in refusal.
 *  2. **deleting the `sys_user` row** (#5941) — how every *remove* lands:
 *     better-auth's `/admin/remove-user` and `/delete-user`, an import, a
 *     script. ⚠️ SCIM `DELETE /Users/{id}` is NOT one of them on 1.7.2: the
 *     vendor tombstones the SCIM source and leaves the better-auth user in
 *     place, so the user is simply left with no active source, the aggregate
 *     turns inactive, and the deprovision arrives as shape (1)'s ban write.
 *     It is therefore refused by `guardBan` on `beforeUpdate` and never
 *     reaches `guardDelete` — measured by ablation on #14555: removing the
 *     `beforeDelete` registration leaves the SCIM DELETE face green, removing
 *     the `beforeUpdate` one reddens it. The row-delete half below still
 *     holds for every other remove path named here.
 *  3. **revoking the STANDING, leaving the user row untouched** (#5978) — the
 *     shape neither of the first two can see, because "who is an
 *     administrator" is not a fact stored on `sys_user` at all. It lives in the
 *     two tables `resolveAdminUserIds` enumerates, so it is taken away by
 *     writing THEM: downgrading (or deleting) the `sys_member` row that carries
 *     the `owner`/`admin` grade — better-auth's `updateMemberRole`, an
 *     import, a script — or deleting the `admin_full_access`
 *     `sys_user_permission_set` grant, or editing it until it no longer counts
 *     (re-pointed at another set, scoped to an organization, moved outside its
 *     ADR-0091 validity window). The end state is identical to (2): everyone is
 *     still there, nobody can administer anything, and there is no recovery
 *     path from inside the product. [#40107] A grant write is ALSO refused
 *     when it ends the last PLATFORM administrator's standing while an
 *     organization owner remains, as a ledger switch-off is (#33082): the
 *     owner can sign in, but cannot assign `admin_full_access` back or enter
 *     Studio.
 *  4. **switching the `admin_full_access` permission set OFF** (#6084, as
 *     ADR-0131 D3 moves it) — the one standing input that is not itself an
 *     identity table. "Who is a platform admin" is resolved by NAME: a grant's
 *     `permission_set` names `admin_full_access` ([ADR-0131] D4), the set is
 *     the security catalog's definition of that name, and whether it is in
 *     effect is the activation ledger's answer (`sys_metadata_activation`,
 *     ADR-0126 §4 regime C as ADR-0131 D6 amends it). One ledger write — the
 *     set's row switched off, or another row moved onto that pair — leaves
 *     every grant, every `sys_user` row and every `sys_member` row untouched
 *     while nobody is a grant-anchored platform admin any more. ([#11973] A
 *     CONFIG-anchored administrator — shape (5)'s subject — survives it, so
 *     where one stands the write is permitted; it is refused wherever the
 *     grant remains the load-bearing anchor. See the re-pricing note in
 *     `resolveAdminUserIds`.) Unlike (3) it is not driven by an IdP at all,
 *     which is why it has its own two hooks. The `sys_permission_set` row this
 *     shape used to name is no longer read by the resolver, so writing it —
 *     a delete, a rename, its `active` column — moves no administrator and is
 *     not judged here; a set DEFINITION that goes away (an uninstalled
 *     package) is not a write this guard can see, and is read instead as the
 *     emptied state below.
 *  5. **moving a `sys_user` row off the DECLARED administrator list** (#11663
 *     L2) — the first shape that revokes nothing stored. Since the
 *     platform-admin re-anchor, `resolveAuthzContext` also derives
 *     `PLATFORM_ADMIN` from a `sys_user` row whose own `email` is on the
 *     deployment's `OS_PLATFORM_OWNER_EMAIL` list AND whose `email_verified`
 *     reads verified. So an ordinary change-of-address write, or an
 *     `email_verified` reset from a re-verification flow, an import or an IdP
 *     re-assertion, takes that standing away — with no ban, no delete, and no
 *     grant table touched. `resolveAdminUserIds` counts those administrators
 *     too, through the resolver's OWN predicate, so the enumeration and the
 *     derivation cannot disagree about who they are.
 *
 * In the case that matters both are driven by an EXTERNAL system: nobody reads
 * the payload before it commits, so one mis-scoped IdP group or one over-broad
 * deprovision run is enough for an organization to remove its own last
 * administrator and lock itself out of its environment permanently. There is no
 * recovery path from inside the product once that happens.
 *
 * So the invariant is enforced at the WRITE, on the chokepoints every path goes
 * through — `beforeUpdate` and `beforeDelete` on `sys_user`, `sys_member`,
 * `sys_user_permission_set` and `sys_organization` (which names the Default
 * Organization, so its `beforeInsert` is judged too), and `beforeInsert` /
 * `beforeUpdate` on the activation ledger — rather than at any
 * individual endpoint.
 * HTTP-level guards protect only the endpoints they are attached to; these hold
 * for the admin ban / remove endpoints, `updateMemberRole`, the SCIM adapter
 * writes, an import, a script, and anything added later.
 *
 * ## How the standing halves decide (#5978)
 *
 * The row halves can answer by set arithmetic — "is every unbanned
 * administrator inside the doomed set of `sys_user` ids?". The standing halves
 * cannot: the write does not name users at all, it edits the evidence the
 * administrator set is DERIVED from. (The two activation-ledger halves are
 * standing halves in exactly this sense, and reuse the same three steps — the
 * ledger row is a step further from the user than a grant is, not a different
 * kind of evidence.) So they answer the way the issue framed it —
 * **enumerate, simulate, enumerate again**:
 *
 *  1. enumerate the administrators as the tables read now;
 *  2. replay the SAME enumeration over the rows as this write would leave them
 *     (`applyPending`: addressed rows are dropped for a delete, or `{...row,
 *     ...payload}` for an update);
 *  3. refuse when step 2 leaves nobody who can sign in and step 1 did not.
 *
 * One enumeration function serves both readings, so the before-answer and the
 * after-answer are the same code and cannot drift. The simulation is
 * deliberately one-directional — it can only take standing away, never grant
 * it (`applyPending`'s comment says why) — which keeps every rounding error
 * pointing at "refuse", not at "allow".
 *
 * A predicate write (`multi`, one `where` matching many memberships or grants)
 * is resolved to its matching row ids first and then simulated over that whole
 * set, so bulk writes get a real answer rather than a blanket refusal; when the
 * match set itself cannot be resolved — the read throws, or it overflows
 * `maxScan` — the write is refused loudly instead of guessed at.
 *
 * The standing halves judge EVERY membership downgrade, not only a caller
 * downgrading themselves. Narrowing to self-downgrade would miss the case that
 * actually happens: an administrator, an import or a script rewriting other
 * people's roles.
 *
 * ## What counts as an administrator
 *
 * The two grades below are what the ADR-0135 D6 `/sso/register` admin gate counted
 * until #10009 narrowed that gate to platform-admin-only and removed its
 * `AuthManager.isOrgOrPlatformAdmin` predicate. That predicate is gone; this
 * guard is unchanged and still counts both, so the definition stands on its own
 * here, enumerated in the opposite direction:
 *
 *  1. **platform admin, grant-anchored** — an in-window (ADR-0091)
 *     `sys_user_permission_set` grant of `admin_full_access` owned by the
 *     Default Organization (ADR-0131 D5, the row the `single` promotion
 *     writes), **under a non-walled posture only**. A grant owned by no
 *     organization anchors nothing (ADR-0131 D1), and a composition that
 *     registers no organization object has no Default Organization, so no
 *     grant anchors there: its administrators are the two grades below. This
 *     is the same evidence
 *     `resolveAuthzContext` derives `platform_admin` from
 *     (ADR-0068 D2 / ADR-0095 D3) — never a stored `sys_user.role` string —
 *     and since #11663 L5 that derivation is posture-keyed, so this grade is
 *     keyed identically. ⛔ The key is not a policy of this guard's own: the
 *     enumeration answers the SAME question the derivation does, and one
 *     anchor read two ways by two readers is the dual-track the migration
 *     window existed to close.
 *  2. **organization owner / admin** — a `sys_member` row whose role carries
 *     the `owner` or `admin` grade (ADR-0108's closed vocabulary). Grade, not
 *     capability: it is read here only as "who administers this org", which is
 *     the standing ADR-0057 D4 leaves on that column.
 *  3. **platform admin, config-anchored** (#11663 L2) — a `sys_user` row whose
 *     own verified `email` is on the deployment's declared
 *     `OS_PLATFORM_OWNER_EMAIL` list, counted through the resolver's own
 *     `matchesConfiguredPlatformAdmin` so the enumeration and the derivation
 *     cannot disagree. This is the class shape (5) protects — and the class
 *     whose survival re-prices the shape-(4) refusals ([#11973], above).
 *
 * `delegated_admin` deliberately does NOT count. ADR-0105 D8 defines it as a
 * grade that can REACH an endpoint, carrying no authority of its own — counting
 * it would let the guard believe an administrator remains when nobody can
 * actually restore access. `usr_system` does not count either: the legacy
 * service account is not loginable, so it can never be the escape hatch (the
 * same exclusion the first-admin bootstrap makes).
 *
 * The population both halves protect is the administrators who can sign in
 * TODAY — the ones whose row is not already banned. A ban that takes the last
 * of them is refused; so is a delete. Conversely a write aimed at an
 * administrator who is ALREADY banned takes nothing away (that account cannot
 * sign in either way), so it is not this guard's business.
 *
 * ## Fail-closed
 *
 * Every lookup this guard makes is part of a SAFETY proof: the write is
 * permitted only when at least one other unbanned administrator is provably
 * left. A lookup that fails, or a population too large to enumerate, proves
 * nothing — so the write is REFUSED, loudly, with the reason. That is the
 * opposite of the fail-OPEN posture the neighbouring last-local-credential
 * guard takes in `auth-manager.ts`; the two directions are chosen deliberately
 * and are not a drift.
 *
 * ## The bootstrap window, and the state that only LOOKS like one (#6084)
 *
 * Both verdicts open by asking "does this environment recognise any
 * administrator at all", and answer "no" by PERMITTING the write: before the
 * first admin is bootstrapped there is no break-glass account to protect, and
 * refusing every identity write in that window would be a guard inventing a
 * policy out of an empty measurement.
 *
 * Write shape (4) turns that exemption into an AMPLIFIER, which is the half of
 * #6084 that matters more than the fourth pair of hooks: an environment whose
 * `admin_full_access` set is switched off reads as ZERO administrators, so the exemption
 * fires and every OTHER path — ban, delete, downgrade, revoke — is waved through
 * as well. One write does not just lock the environment out, it disables the
 * whole guard on the way.
 *
 * So "zero administrators" is resolved into the two states it was conflating,
 * and only one of them is the bootstrap window:
 *
 *  - **a genuinely fresh environment** — no evidence anybody was ever a platform
 *    admin here. Permitted, exactly as before.
 *  - **an environment that was EMPTIED** — an in-window
 *    `sys_user_permission_set` grant the anchor reads (the Default
 *    Organization's) still names a permission set the security
 *    catalog no longer holds (ADR-0131 D4). Refused, loudly, naming the
 *    dangling grants.
 *  - **an environment whose break-glass set was switched OFF** (ADR-0049,
 *    ADR-0131 D3) — the `admin_full_access` definition is there, and the
 *    Default Organization's in-window grants still name it, but the activation ledger says it is off
 *    so it confers nothing. Refused too, with its own remedy: switch it back
 *    on. It produces the identical emptiness while leaving no dangling grant
 *    to read. A write that RESTORES standing — switching it back on — is
 *    exempt, measured through the same simulation, or the refusal would have
 *    no way out from inside the product.
 *
 * The evidence is chosen so the FRESH-INSTALL answer cannot change: a dangling
 * grant is unreachable on the happy path. `admin_full_access` is a platform
 * set shipped on `plugin-security`'s own manifest, so the catalog holds it
 * before any grant names it. It is produced by a set definition going away
 * while grants still name it.
 *
 * A RENAME leaves no dangling grant, so this predicate cannot see it: the row is
 * still there and every grant still resolves. That path is closed at the WRITE
 * instead (`guardPermissionSetUpdate`), which narrows the residual to one state
 * — an environment renamed away from `admin_full_access` by a write that landed
 * while this guard was not registered. Widening the predicate to cover it ("no
 * `admin_full_access` row exists AND some anchoring grant does") was considered
 * and rejected: it changes the answer for a fresh environment that writes an
 * anchoring grant before the admin set exists, and not changing the fresh-install
 * answer is the one thing this predicate may not do.
 *
 * ## Relationship to the `auth-manager.ts` break-glass HTTP guard
 *
 * `auth-manager.ts` already guards `/delete-user`, `/admin/remove-user` and
 * `/admin/ban-user` — but it answers a DIFFERENT question: "is the target the
 * last holder of a local `credential` account", i.e. the password escape hatch
 * that survives an IdP outage. When the target holds no local credential it
 * skips entirely, which is exactly the shape #5941 reported: under enforced SSO
 * the last administrator is IdP-managed (SCIM JIT-provisioned, no password), so
 * that guard never fires and the row is removed. It is also fail-OPEN by
 * design, because its failure mode is a blocked legitimate operation rather
 * than a lockout. Both properties are right FOR IT, so it is left untouched and
 * keeps enforcing its own invariant; this hook is the fail-closed one that
 * counts *administrators*, and it covers every write path rather than three
 * endpoints.
 *
 * ## What a `beforeDelete` can see (measured on this engine, #5929 included)
 *
 *  - **by-id** (`delete(obj, { where: { id } })` — what better-auth's adapter
 *    emits, and what every cascade recursion re-enters with): `input.id`
 *    carries the scalar id.
 *  - **predicate / `multi`**: the CALLER's own options bag is still on
 *    `input.options`, predicate and `multi` included — `delete()` only rebuilds
 *    that slot into `DriverOptions` *after* the `before*` hooks return. That is
 *    the same slot the ban half reads, and it does not contradict the
 *    `HookContextSchema.input` contract table (#5273 / #5899): what is
 *    unreachable from `input` is the composed `ast` — the *effective*
 *    predicate, onto which the filters middleware may add RLS / sharing
 *    scoping. Middleware can only NARROW it, so treating the caller's predicate
 *    as the doomed set over-approximates it, which is the fail-closed
 *    direction: this guard may refuse a delete that would have removed fewer
 *    rows, and can never miss one that removes more.
 *
 *    ⚠️ [#5574] `input.id` USED to be present-but-undefined here, and this
 *    guard used to key on that. It no longer is: ADR-0058 Addendum II
 *    dispatches `before*` once per MATCHED ROW, each context naming its own
 *    row, so a predicate write is now indistinguishable from a by-id write by
 *    the id alone — and reading it that way approved a sweep of every
 *    administrator one legitimate-looking row at a time. `options.multi` is the
 *    discriminator, and `resolveTargetIds` asks it FIRST. See that function.
 *  - `ctx.previous` (the engine's #5272 pre-image — its SOLE producer since
 *    #5929, which retired objectql's `sys_fetch_previous_delete` builtin
 *    (`object: '*'`, priority 5) once the engine's own earlier read made that
 *    hook's `!ctx.previous` guard unreachable) is now bound on BOTH shapes:
 *    by-id since #5272, and per matched row since #5574.
 *    The guard still never consumes it, and the reason is sharper than before:
 *    it needs the target IDS as a SET, and a `previous`-based implementation
 *    would see exactly one row per dispatch — correct for a single write and
 *    blind on exactly the bulk path that can sweep every administrator at
 *    once.
 *
 * ## Scope: the ENVIRONMENT, not each organization
 *
 * The invariant protects the deployment's ability to be administered at all —
 * "≥ 1 unbanned administrator remains anywhere in this environment". A stricter
 * per-organization rule ("every org keeps an owner") is a different, larger
 * policy with its own product decisions (what happens to an org whose only
 * owner leaves the company); it is deliberately not invented here.
 *
 * Scope in the other direction: this guard watches writes to the tables the
 * administrator population is derived from, and stops there. It has no
 * opinion on what a permission set CONTAINS, and that is not a gap being left
 * open — it was measured. `resolveAuthzContext` sets `hasPlatformAdminGrant`
 * from `ps.name === 'admin_full_access'` alone and `derivePosture` returns
 * `PLATFORM_ADMIN` off that boolean, so emptying the set's
 * `system_permissions` does NOT un-make a platform admin: the posture rung and
 * the superuser bypass ride on the NAME (ADR-0068 D2 / ADR-0095 D3). Such an
 * edit costs the holder `setup.access` / `studio.access` — Setup and Studio go
 * invisible — while the data plane still answers, so it is recoverable from
 * inside the product and is a capability question (ADR-0086), not a break-glass
 * one. The name is the whole of what makes an administrator here, so the name
 * is the whole of what this guard reads.
 *
 * ## Relationship to the ADR-0092 identity write guard
 *
 * `identity-write-guard.ts` answers "may this CALLER write identity tables
 * through the generic data path" and bypasses system-context writes by design —
 * better-auth's own adapter is exactly what it must let through. This guard
 * answers a different question, "may this WRITE happen at all", and therefore
 * applies to EVERY context, `isSystem` included: the deprovision path that
 * actually locks organizations out is the system one. The two are registered
 * together (`auth-plugin.ts`, `kernel:ready`) and ordered so the ADR-0092
 * checks run first (priority 10 → 20): a user-context caller keeps getting the
 * ADR-0092 answer (`banned` is not editable through the data API; an identity
 * row is not deletable through it at all), and only the writes that legitimately
 * reach the identity tables reach this guard.
 */

import { withoutFullyHeld } from './directory-hold.js';
import type { StandardErrorCode } from '@objectstack/spec/api';
import type { BaseEngineOptions, EngineQueryOptions } from '@objectstack/spec/data';
import {
  ADMIN_FULL_ACCESS,
  MEMBERSHIP_ROLE_ADMIN,
  MEMBERSHIP_ROLE_MEMBER,
  MEMBERSHIP_ROLE_OWNER,
} from '@objectstack/spec/identity';
import { postureEnforcesWall } from '@objectstack/spec/security';
import { SystemObjectName, SystemUserId } from '@objectstack/spec/system';
import { isMissingTableError, resolveTenancyPosture } from '@objectstack/types';
import {
  DEFAULT_ORGANIZATION_SLUG,
  findDefaultOrganization,
  isGrantActive,
  matchesConfiguredPlatformAdmin,
  organizationAnchorsPlatformStanding,
  resolvePlatformAdminEmails,
  securityCatalogReaderOf,
  catalogEntryAddress,
  grantNamesPlatformPermissionSet,
  ledgerRowSwitchesOff,
  platformPermissionSet,
} from '@objectstack/core';

import { isOrgAdminGrade } from './invitation-role-cap.js';
import { isAgentAccountRow } from './service-account-identity.js';
import { GRANT_SET_NAME_FIELD, grantSetNameOf } from './grant-set-name.js';

/** `sys_user_permission_set` has no `SystemObjectName` member; it is spelled once, here. */
const USER_PERMISSION_SET = 'sys_user_permission_set';

/** [ADR-0131 D3, ADR-0126 §4] The activation ledger the resolver honours deactivation from. */
export const METADATA_ACTIVATION = 'sys_metadata_activation';

/**
 * [#33082, #40107] The standing tables whose writes also answer to the
 * PLATFORM-admin population (`refuseIfPlatformStandingEnds`): the activation
 * ledger, which switches `admin_full_access` off, and the grant table, which
 * holds the grants that set anchors. An organization owner or admin can sign in
 * but can undo neither, so the `administrators` count alone lets them through.
 */
const PLATFORM_STANDING_TABLES: ReadonlySet<string> = new Set([METADATA_ACTIVATION, USER_PERMISSION_SET]);

type LoggerLike = {
  info(msg: string): void;
  warn(msg: string): void;
  debug?(msg: string): void;
};

/**
 * The engine surface this guard needs — hook registration plus system-context
 * reads. Structural rather than `IObjectQLEngine` so the guard can be driven
 * directly in tests without standing up an engine.
 */
export interface LastAdminGuardEngine {
  registerHook(
    event: string,
    handler: (ctx: unknown) => Promise<void>,
    options?: { object?: string | string[]; priority?: number; packageId?: string },
  ): void;
  find(
    objectName: string,
    query?: EngineQueryOptions,
    options?: BaseEngineOptions,
  ): Promise<Array<Record<string, unknown>>>;
  /** The object as registered; read for whether `sys_account` has the hold column. */
  getSchema?(objectName: string): { fields?: Record<string, unknown> } | undefined;
}

export interface LastAdminGuardOptions {
  packageId: string;
  logger?: LoggerLike;
  /**
   * Largest row count any one enumeration read may return before the guard
   * gives up and refuses (fail-closed). The administrator population of an
   * environment is tiny; this exists so a pathological predicate write — or a
   * `sys_member` table with tens of thousands of non-plain-member rows —
   * cannot be silently under-counted into a lockout. Default 1000.
   */
  maxScan?: number;
}

const DEFAULT_MAX_SCAN = 1000;

/**
 * [ADR-0131 D5] The id an inserted organization is simulated under when its
 * payload names none yet. No grant can name it, so it anchors nobody's
 * standing — the one property the simulation needs of it.
 */
const INSERTED_ORGANIZATION_ID = '(the organization being created)';

/** Reads run as system: this is a safety proof, never RLS-scoped to a caller. */
const SYSTEM_READ: BaseEngineOptions = { context: { isSystem: true } };

/**
 * The eight writes this guard judges. Carried into every message so a refusal
 * describes the operation the caller actually attempted — an operator reading
 * "refusing this ban" after a SCIM `DELETE /Users/{id}` would go looking in the
 * wrong place, and one reading it after an `updateMemberRole` would go looking
 * on the wrong TABLE.
 *
 * The first two take the administrator away with their `sys_user` row; the four
 * `standing` ops (#5978) leave the row untouched and take away what MAKES them
 * an administrator; the two activation ops (#6084, ADR-0131 D3) switch off the
 * `admin_full_access` set the platform-admin half of the enumeration resolves
 * BY NAME.
 */
type GuardedOp =
  | 'ban'
  | 'delete'
  | 'member-update'
  | 'member-delete'
  | 'grant-update'
  | 'grant-delete'
  | 'activation-insert'
  | 'activation-update'
  | 'user-standing-update'
  | 'organization-insert'
  | 'organization-update'
  | 'organization-delete';

interface OpWords {
  /** Reads after "Refusing this …". */
  noun: string;
  verb: string;
  gerund: string;
  /** Sentence-initial imperative, for the "…a narrower set of X" advice. */
  Verb: string;
  /** What a narrower set would be a set OF. */
  subject: string;
  /** The table this op writes — what a refusal reports as `err.object`. */
  table: string;
  /**
   * How this write takes the standing away, for a write whose row is not
   * itself the evidence — `accounts` reads "that account" or "those accounts".
   * Absent: the row is the evidence, and the refusal says so.
   */
  moves?: (accounts: string) => string;
}

const OP_WORDS: Record<GuardedOp, OpWords> = {
  ban: {
    noun: 'ban',
    verb: 'ban',
    gerund: 'banning',
    Verb: 'Ban',
    subject: 'users',
    table: SystemObjectName.USER,
  },
  delete: {
    noun: 'delete',
    verb: 'delete',
    gerund: 'deleting',
    Verb: 'Delete',
    subject: 'users',
    table: SystemObjectName.USER,
  },
  'member-update': {
    noun: 'membership change',
    verb: 'change',
    gerund: 'changing',
    Verb: 'Change',
    subject: 'memberships',
    table: SystemObjectName.MEMBER,
  },
  'member-delete': {
    noun: 'membership removal',
    verb: 'remove',
    gerund: 'removing',
    Verb: 'Remove',
    subject: 'memberships',
    table: SystemObjectName.MEMBER,
  },
  'grant-update': {
    noun: 'grant change',
    verb: 'change',
    gerund: 'changing',
    Verb: 'Change',
    subject: 'permission-set grants',
    table: USER_PERMISSION_SET,
  },
  'grant-delete': {
    noun: 'grant removal',
    verb: 'revoke',
    gerund: 'revoking',
    Verb: 'Revoke',
    subject: 'permission-set grants',
    table: USER_PERMISSION_SET,
  },
  'activation-insert': {
    noun: 'activation-ledger write',
    verb: 'switch off',
    gerund: 'switching off',
    Verb: 'Switch off',
    subject: 'catalog items',
    table: METADATA_ACTIVATION,
  },
  'activation-update': {
    noun: 'activation-ledger change',
    verb: 'switch off',
    gerund: 'switching off',
    Verb: 'Switch off',
    subject: 'catalog items',
    table: METADATA_ACTIVATION,
  },
  // [#11663 L2] Deliberately generic wording: ONE payload can carry an address
  // change and an `email_verified` reset together, and the refusal has to read
  // correctly for either alone as well as for both. `standingOrigin` carries
  // the sys_user-specific advice.
  'user-standing-update': {
    noun: 'account change',
    verb: 'change',
    gerund: 'changing',
    Verb: 'Change',
    subject: 'accounts',
    table: SystemObjectName.USER,
  },
  // [ADR-0131 D5] The organization whose `admin_full_access` grant anchors
  // platform standing under `single` is the Default Organization, named by its
  // `slug` (or by being the only one) — so re-slugging or deleting it is a
  // standing write, and so is adding one: a second organization beside a sole
  // one not slugged `default` leaves no Default Organization, and one slugged
  // `default` becomes it.
  'organization-insert': {
    noun: 'organization creation',
    verb: 'create',
    gerund: 'creating',
    Verb: 'Create',
    subject: 'organizations',
    table: SystemObjectName.ORGANIZATION,
    moves: (accounts) =>
      `A new '${SystemObjectName.ORGANIZATION}' row moves this deployment's Default Organization off ` +
      `the organization whose '${ADMIN_FULL_ACCESS}' grant is what MAKES ${accounts} an administrator, ` +
      'so creating it has the same end state as revoking that grant',
  },
  'organization-update': {
    noun: 'organization change',
    verb: 'change',
    gerund: 'changing',
    Verb: 'Change',
    subject: 'organizations',
    table: SystemObjectName.ORGANIZATION,
  },
  'organization-delete': {
    noun: 'organization removal',
    verb: 'remove',
    gerund: 'removing',
    Verb: 'Remove',
    subject: 'organizations',
    table: SystemObjectName.ORGANIZATION,
  },
};

/**
 * [#6084] The closing sentence of a standing refusal: where a write of THIS
 * shape actually comes from, so the operator goes and fixes the source instead
 * of this guard.
 *
 * The two identity tables are written by administrators, better-auth's own
 * membership doors, imports and scripts — never by an identity provider's group
 * mapping, which grants only ordinary permission sets inside the organization
 * boundary (`sys_idp_group_mapping`, refused at save otherwise), so it can
 * neither confer nor take away administrator standing. Their refusals send the
 * operator to grant standing elsewhere first. The activation ledger is written
 * by a disable action, an upgrade step or a script, and says so.
 */
function standingOrigin(table: string, noun: string, op?: GuardedOp): string {
  if (op === 'organization-insert') {
    return (
      'Under the single tenancy posture the Default Organization is the one slugged \'default\', else ' +
      'the only organization, so a second organization beside a sole one with another slug leaves ' +
      'none, and a new one slugged \'default\' takes its place. Grant another account administrator ' +
      'standing first, or give the current Default Organization the slug \'default\' first (while it ' +
      'is the only organization that changes nothing else), then create the organization.'
    );
  }
  if (table === METADATA_ACTIVATION) {
    return (
      `If the ${noun} came from a disable action, an upgrade step or a script, revoke the ` +
      `'${ADMIN_FULL_ACCESS}' grants first — the switch every platform admin is derived from is ` +
      'the last thing an environment gives up, not the first.'
    );
  }
  if (table === SystemObjectName.ORGANIZATION) {
    return (
      `The organization this ${noun} moves is this deployment's Default Organization (slug ` +
      `'default', or its only organization), whose '${ADMIN_FULL_ACCESS}' grant is what makes ` +
      'its platform administrator one under the single tenancy posture. Grant another account ' +
      'administrator standing first, then make the change.'
    );
  }
  if (table === SystemObjectName.USER) {
    return (
      `If the ${noun} was a change of address or an email re-verification, the account it moves ` +
      'is one this deployment names as a platform administrator in OS_PLATFORM_OWNER_EMAIL. ' +
      'Declare the new address there first (comma-separated for several) and roll the process, ' +
      'then make the change — the configuration is the anchor, and this row only matches it.'
    );
  }
  return (
    `If the ${noun} came from an import, a script or an administrator, grant another account ` +
    'administrator standing first, then make the change. An identity provider group mapping never ' +
    'moves administrator standing: it grants ordinary permission sets only.'
  );
}

/**
 * Boolean columns arrive spelled by whichever driver / transport wrote them:
 * better-auth's adapter is configured `supportsBooleans: false` (so it hands
 * ObjectQL 1/0), sqlite stores 1/0, the memory driver keeps real booleans, and
 * a REST body can carry the string. Anything that is not one of these is NOT a
 * ban — an `undefined` / absent `banned` must never be read as "true".
 */
function isTrueFlag(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true';
}

/**
 * The refusal. `PERMISSION_DENIED` + 403 is what `mapDataError` already maps.
 * `object` names the table the CALLER was writing — `sys_user` for the two
 * halves that take the row away, `sys_member` / `sys_user_permission_set` for
 * the standing halves (#5978) — so the error points at the write that was
 * refused rather than at the table the invariant is about.
 */
function refuse(message: string, object: string = SystemObjectName.USER): Error {
  const err = new Error(`PERMISSION_DENIED: ${message}`) as Error & {
    code?: string;
    status?: number;
    object?: string;
  };
  err.code = 'PERMISSION_DENIED';
  err.status = 403;
  err.object = object;
  return err;
}

/** Marker so the fail-closed wrapper re-throws a deliberate refusal unchanged. */
function isRefusal(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === 'PERMISSION_DENIED';
}

/**
 * [ADR-0112] The code every half of this guard answers a read it could not
 * complete with: the standard catalog's member for a store that cannot answer
 * right now, the code the organization slug guard's read fault
 * (`auth-manager.ts`, `slugGuardReadFaultApiError`) and the organization delete
 * admission's read fault answer with too. One code for the fault across every
 * guard on a door, so a caller tells "you may not" (403 `PERMISSION_DENIED`)
 * from "try again" by the code alone.
 */
const LAST_ADMIN_GUARD_READ_FAULT_CODE: StandardErrorCode = 'SERVICE_UNAVAILABLE';

/**
 * The fail-closed answer to a read the guard could not complete: 503
 * {@link LAST_ADMIN_GUARD_READ_FAULT_CODE}. Still a refusal of the write — the
 * hook throws, so nothing is written — but no verdict about it, so it does not
 * wear {@link refuse}'s 403. The read's own failure rides `cause`. `object`
 * names the table the caller was writing, as {@link refuse}'s does.
 */
function readFault(message: string, object: string, cause: unknown): Error {
  const err = new Error(`${LAST_ADMIN_GUARD_READ_FAULT_CODE}: ${message}`) as Error & {
    code?: string;
    status?: number;
    object?: string;
    cause?: unknown;
  };
  err.code = LAST_ADMIN_GUARD_READ_FAULT_CODE;
  err.status = 503;
  err.object = object;
  err.cause = cause;
  return err;
}

/** Marker so a nested fail-closed wrapper re-throws an inner read fault unchanged. */
function isReadFault(err: unknown): boolean {
  const e = err as { code?: unknown; status?: unknown } | null;
  return e?.code === LAST_ADMIN_GUARD_READ_FAULT_CODE && e.status === 503;
}

const BREAK_GLASS_CITATION =
  'break-glass invariant, ADR-0135 D5.2 — an environment must always keep at least one ' +
  'administrator who can sign in';

function toId(value: unknown): string | undefined {
  if (typeof value === 'string' && value.length > 0) return value;
  if (typeof value === 'number') return String(value);
  return undefined;
}

/**
 * [#5978] The write the standing halves have to judge, described the way the
 * enumeration can consume it: WHICH rows of the standing table this write
 * addresses, and what it does to them.
 *
 * `patch: undefined` means the rows are being deleted; otherwise the rows are
 * updated and `patch` is the caller's payload, applied over each row.
 */
interface PendingStandingWrite {
  /**
   * `sys_member`, `sys_user_permission_set`, the activation ledger
   * (ADR-0131 D3) or — since #11663 L2 — `sys_user`, whose `email` /
   * `email_verified` pair is the config anchor's half of the derivation.
   */
  table: string;
  /** Ids of the rows this one write addresses (by-id, or the predicate's matches). */
  ids: Set<string>;
  /** The update payload, or `undefined` for a delete. */
  patch?: Record<string, unknown>;
  /**
   * [ADR-0131 D3] A row this write INSERTS — a standing write that addresses
   * no existing row (`ids` is then empty): an activation-ledger row switched
   * off, or (ADR-0131 D5) an organization, which can move the Default
   * Organization.
   */
  inserted?: Record<string, unknown>;
  /**
   * [#24948] Writes to OTHER tables that land with this one, as one change:
   * better-auth's organization delete removes the organization's members in
   * the same request that removes the organization row, and the guard asked
   * before that request writes anything must judge both. At most one write per
   * table; {@link pendingFor} reads the one for a table.
   */
  with?: readonly PendingStandingWrite[];
}

/** [#24948] The part of `pending` that addresses `table`, if any. */
function pendingFor(
  pending: PendingStandingWrite | undefined,
  table: string,
): PendingStandingWrite | undefined {
  if (!pending) return undefined;
  if (pending.table === table) return pending;
  return pending.with?.find((w) => w.table === table);
}

/**
 * The row as it would read AFTER `pending` lands — `undefined` when the row
 * would no longer exist. Rows this write does not address come back unchanged.
 *
 * Deliberately one-directional: a pending write can only take standing AWAY in
 * this simulation, never add it. A payload that would *promote* someone (role
 * `member` → `admin`, a grant re-pointed AT `admin_full_access`, or — since
 * #6084 — another permission set RENAMED INTO `admin_full_access`) writes a row
 * the enumeration's narrowing `where` never selected, so the simulation does
 * not see the new administrator and under-counts the survivors. That is the
 * fail-closed direction: the guard may refuse a write that would in fact have
 * left an administrator behind, and can never wave through one that leaves
 * none.
 */
function applyPending(
  row: Record<string, unknown>,
  pending: PendingStandingWrite | undefined,
  table: string,
): Record<string, unknown> | undefined {
  const write = pendingFor(pending, table);
  if (!write) return row;
  const id = toId(row.id);
  if (!id || !write.ids.has(id)) return row;
  if (!write.patch) return undefined; // deleted
  return { ...row, ...write.patch };
}


/**
 * Which keys of a `sys_member` payload can move the administrator enumeration.
 * The `sys_member` half of `resolveAdminUserIds` reads exactly two columns —
 * the graded `role` and the `user_id` the standing belongs to — so a payload
 * touching neither provably produces the same enumeration and is skipped
 * without any reads. (`organization_id` is NOT one of them: the invariant is
 * scoped to the ENVIRONMENT, so which org a membership sits in never changes
 * who administers this deployment.)
 */
export const MEMBER_STANDING_KEYS = ['role', 'user_id', 'userId'] as const;

/**
 * Same, for `sys_user_permission_set`: which permission set the grant points
 * at, whose it is, whether it is org-scoped, and its ADR-0091 validity window
 * — every column the grant half of the enumeration consumes, in both the
 * snake_case and camelCase spellings the readers already tolerate.
 *
 * [ADR-0131 D4] The enumeration reads WHICH set by the grant's name,
 * `permission_set`, and only by it (the legacy `permission_set_id` is retired,
 * C7b, and a write naming it is refused as an undeclared field).
 *
 * [ADR-0150 D8 R1] `permission_set_package` names which holder's set that
 * name is, and the resolver confers the set (and `admin_full_access`'s
 * standing) only when that package holds it — so a payload re-pointing it
 * pays for the enumeration like one re-pointing the name.
 */
export const GRANT_STANDING_KEYS = [
  'permission_set',
  'permission_set_package',
  'user_id',
  'userId',
  'organization_id',
  'organizationId',
  'valid_from',
  'validFrom',
  'valid_until',
  'validUntil',
] as const;

/** The latest instant an ECMAScript `Date` can name, in epoch ms. */
const LATEST_INSTANT_MS = 8.64e15;

/**
 * [#41508] The first instant after `nowMs` at which `window` — ONE bound of a
 * grant's validity window — changes its `isGrantActive` verdict, or
 * `undefined` when it never does.
 *
 * Located BY the predicate, never by parsing the bound here: a single bound is
 * monotone in time (a `valid_from` flips inactive → active once, a
 * `valid_until` active → inactive once), so a bisection over epoch
 * milliseconds finds the exact flip with ADR-0091's one parser. The guard
 * still invents no expiry semantics of its own — a bound that predicate cannot
 * read never flips, exactly as it never resolves.
 */
function windowFlipInstant(window: Record<string, unknown>, nowMs: number): number | undefined {
  const verdictNow = isGrantActive(window, nowMs);
  if (isGrantActive(window, LATEST_INSTANT_MS) === verdictNow) return undefined;
  // Invariant: the verdict at `lo` is the verdict now, the verdict at `hi` is not.
  let lo = nowMs;
  let hi = LATEST_INSTANT_MS;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (isGrantActive(window, mid) === verdictNow) lo = mid;
    else hi = mid;
  }
  return hi;
}

/**
 * [#41508] Every future instant at which some row of `rows` enters or leaves
 * its validity window, ascending. The population those rows anchor is constant
 * between two of them, so reading it AT each one reads every state the clock
 * alone can move it to.
 */
function futureWindowBoundaries(rows: Iterable<Record<string, unknown>>, nowMs: number): number[] {
  const instants = new Set<number>();
  for (const row of rows) {
    const bounds = [
      { valid_from: row.valid_from ?? row.validFrom },
      { valid_until: row.valid_until ?? row.validUntil },
    ];
    for (const bound of bounds) {
      const flip = windowFlipInstant(bound, nowMs);
      if (flip !== undefined) instants.add(flip);
    }
  }
  return [...instants].sort((a, b) => a - b);
}


/**
 * [#11663 L2] Same, for `sys_user` — the FIFTH write shape, and the first one
 * that does not revoke anything stored.
 *
 * The platform-admin re-anchor gave `resolveAuthzContext` a second anchor
 * beside the Default Organization's `admin_full_access` grant: a `sys_user` row whose
 * `email` is on the deployment's declared administrator list AND whose
 * `email_verified` reads verified. Both columns are therefore derivation
 * columns now (`ADMIN_STANDING_SURFACE.sys_user`, reclassified from
 * `reads-only` in the same landing), and each is reachable through an
 * ORDINARY write:
 *
 *  - `email` — a change-of-address write moves the row off the configured
 *    list, and the standing goes with it. Nothing about the write looks
 *    administrative.
 *  - `email_verified` — resetting it to false (a re-verification flow, an
 *    import, an IdP that re-asserts the claim) takes the standing away while
 *    leaving the address in place. This is the sharp one: the column exists
 *    precisely so an UNVERIFIED account holding a configured address confers
 *    nothing, which means writing `false` to it is a revocation.
 *
 * Neither is a ban and neither is a delete, so the two `sys_user` halves that
 * predate this list (write shapes 1 and 2) never see them — `guardBan` filters
 * on `banned` and `guardDelete` only fires on a delete.
 *
 * `id` and `ai_access` are excluded below rather than listed; `banned` is
 * absent from BOTH because the resolver does not read it (the ban half of this
 * guard judges it for its own, different reason).
 */
export const USER_STANDING_KEYS = ['email', 'email_verified'] as const;

/**
 * [ADR-0131 D3, ADR-0126 §4] Same, for the activation ledger — the table the
 * resolver reads a permission set's deactivation from. A `permission` row of
 * `admin_full_access` whose `active` is false un-makes every grant-anchored
 * platform administrator at once, with no identity table touched: the end
 * state #6084 named for deleting the set, reached by a payload that deletes
 * nothing. `metadata_type` and `name` are listed because a write can move a row
 * ONTO that pair as well as switch the pair's own row; `active` because it is
 * the switch.
 *
 * Judged by the same enumerate–simulate–enumerate as every standing half, so a
 * switch-off is refused only when it would leave no administrator who can sign
 * in (a config-anchored or organization administrator still standing permits
 * it). A ledger DELETE is not judged: absence of a row means ACTIVE, so
 * removing one can only restore standing.
 *
 * [ADR-0150 D4, D8 R4] `package_id` names WHICH holder's set a row switches
 * off, and the resolver now reads it: a payload re-pointing it can move the
 * switch onto `admin_full_access`'s holder, so it pays for the enumeration like
 * one re-pointing the name.
 *
 * Two catalog tables get no list, because the resolver no longer reads them:
 * `sys_permission_set` (the set's existence and body are its catalog
 * definition, ADR-0131 D4) and `sys_position` (a position-bound
 * `admin_full_access` never made a platform administrator, and organization
 * standing is read from `sys_member.role`). Writing either row cannot move the
 * administrator population, so neither is guarded.
 */
export const ACTIVATION_LEDGER_STANDING_KEYS = ['metadata_type', 'name', 'active', 'package_id'] as const;

/**
 * [ADR-0131 D5] Same, for `sys_organization`: the `slug` that names the Default
 * Organization — the organization whose `admin_full_access` grant anchors
 * platform standing under `single` (`slug = 'default'`, else the only
 * organization). Re-slugging it while several organizations exist moves the
 * anchor off its grant; a delete is judged on every row, like the other tables'.
 * Module-private: the guard tests payloads against the map's entry
 * ({@link STANDING_KEYS_BY_TABLE}), so the list the gate reads is the list used.
 */
const ORGANIZATION_STANDING_KEYS = ['slug'] as const;

/**
 * [commit f8eb73601] The three lists above, keyed by the table each one judges — the shape
 * the correspondence gate consumes.
 *
 * The gate (`last-admin-standing-keys.test.ts`) reads
 * `ADMIN_STANDING_SURFACE` from `@objectstack/core`, which is the MEASURED set
 * of columns `resolveAuthzContext` reads per table, and requires every column
 * of every standing-bearing table to have an answer here: either the guard
 * treats it as standing-bearing (it is in the list) or it is excluded below
 * with the reason it cannot move the administrator population.
 *
 * Keying by table is not cosmetic. It is what makes a resolver that starts
 * deriving administrator standing from a NEW table fail: core reclassifies the
 * table as `derives`, and the gate then demands a list here that does not
 * exist. A column-set comparison alone cannot see that, because a new table is
 * absent from both sides.
 */
export const STANDING_KEYS_BY_TABLE: Readonly<Record<string, readonly string[]>> = {
  [SystemObjectName.MEMBER]: MEMBER_STANDING_KEYS,
  [USER_PERMISSION_SET]: GRANT_STANDING_KEYS,
  [METADATA_ACTIVATION]: ACTIVATION_LEDGER_STANDING_KEYS,
  [SystemObjectName.USER]: USER_STANDING_KEYS,
  [SystemObjectName.ORGANIZATION]: ORGANIZATION_STANDING_KEYS,
};

/**
 * [commit f8eb73601] Columns the resolver reads that this guard deliberately does NOT
 * treat as standing-bearing, each with the reason it cannot empty the
 * administrator population.
 *
 * Every exclusion here was already argued in the prose above; what changes is
 * that the argument is now attached to a column the gate has measured, and a
 * column that acquires a reader gets no disposition until someone writes one.
 * The reason strings can still go out of date in their CONTENT — that is true
 * of any prose — but they can no longer go out of date in their SUBJECT, which
 * is how #6084's comment about `active` survived #8613.
 *
 * ⚠️ An entry here is a decision that a write to that column is safe, on a path
 * whose failure mode is an installation-wide administrator lockout with no
 * in-product recovery. Adding one to make a red gate green is the wrong move in
 * exactly the way this card exists to prevent; the right move is almost always
 * to add the column to the list above.
 */
export const STANDING_KEY_EXCLUSIONS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  [SystemObjectName.MEMBER]: {
    organization_id:
      'The invariant is scoped to the ENVIRONMENT, not to each organization ("Scope" above), so '
      + 'which org a membership sits in never changes who administers this deployment. The '
      + 'resolver reads it to scope positions to the ACTIVE org and to build accessible_org_ids; '
      + 'neither is a count of administrators.',
    organizationId: 'Camel-case spelling of `organization_id` — same reason.',
    valid_from:
      'ADR-0091 windows are still not columns on `sys_member` (`sys-member.object.ts` declares '
      + 'neither bound, AUTH_MEMBER_SCHEMA maps neither), and the engine refuses an undeclared '
      + 'write key on both verbs (the declared-field door) — so no stored membership row carries '
      + 'a bound and no write can smuggle one in. The resolver now applies isGrantActive '
      + 'to the membership rows of the principal in BOTH derivations off one `sys_member` read — '
      + '`accessible_org_ids` AND the org-administration role projection it feeds `positions` '
      + 'from (maintainer ruling 2026-08-22: a lapsed membership is NO membership) — so the '
      + 'reconciliation an earlier revision of this note deferred to the resolver is DONE, and '
      + 'this exclusion now rests on the schema alone, not on any unfiltered read. This guard '
      + 'still counts org administrators by GRADE alone (isOrgAdminGrade) and judges no window '
      + 'on member rows, which stays safe exactly as long as the columns stay off the schema. '
      + 'The day they DO land, the resolver will stop conferring the role on a lapsed row, so a '
      + '`valid_until` write becomes a revocation shape this count cannot see: these four '
      + 'spellings must then move into MEMBER_STANDING_KEYS and the member count must judge rows '
      + 'with the same isGrantActive predicate the grant half already uses. The resolver led; '
      + 'this list is now the half that has to move.',
    validFrom: 'Camel-case spelling of `valid_from` — same reason.',
    valid_until: 'Upper bound of the same absent window as `valid_from` — same reason.',
    validUntil: 'Camel-case spelling of `valid_until` — same reason.',
  },

  [USER_PERMISSION_SET]: {},

  [METADATA_ACTIVATION]: {},

  [SystemObjectName.ORGANIZATION]: {
    id:
      'The column the resolver compares a grant\'s owner against, and — as on `sys_user` — on '
      + 'this engine `data.id` on an update ADDRESSES the row rather than proposing a new primary '
      + 'key, so a key rewrite is not expressible through this write path at all; a delete is '
      + 'judged whatever its payload.',
  },

  [SystemObjectName.USER]: {
    id:
      'The `where` key the resolver reads its own row by, and — as on the two lists above — on '
      + 'this engine `data.id` on an update ADDRESSES the row rather than proposing a new primary '
      + 'key, so a key rewrite is not expressible through this write path at all.',
    ai_access:
      'cloud ADR-0024 `ai_seat` synthesis (§7). It grants an AI seat, never administrator standing: the '
      + 'posture rung is derived from the Default Organization\'s `admin_full_access` grant and, now that deployment '
      + 'config names the platform-admin holder, '
      + 'from the configured-and-verified email pair — never from this flag. Emptying it costs the '
      + 'holder their AI seat, which is an ADR-0086 capability question with an in-product remedy, '
      + 'not a break-glass one.',
    principal_kind:
      '[ADR-0151 D1/D3] An AI service account (`agent`) confers no administrator standing, so the '
      + 'only write that could cost standing is one moving a person\'s row to `agent`. None is '
      + 'expressible: the kind is set at insert and any change is refused for every caller, '
      + '`isSystem` included (`service-account-identity.ts`), before this guard is asked.',
    principalKind:
      'The camel-cased spelling of `principal_kind` the resolver also reads (a driver may hand the '
      + 'row back camel-cased). Its reason is the same: the kind is immutable for every caller, so '
      + 'no write moves a person\'s row to `agent`.',
  },
};

function touchesAny(data: Record<string, unknown>, keys: readonly string[]): boolean {
  return keys.some((k) => k in data);
}

/**
 * [ADR-0131 D5] Under `single` the Default Organization is the organization
 * slugged `default`, else the only one, and its `admin_full_access` grant
 * confers platform administrator standing. So re-slugging ANOTHER organization
 * to `default` makes it the Default Organization: on a store holding several
 * organizations, none slugged `default`, an organization owner who re-slugs
 * their own takes the anchor, and every holder of a grant it owns becomes a
 * platform administrator. The break-glass halves never see that, because it
 * takes standing from nobody.
 *
 * This refuses it: a slug changed TO `default` is admitted only on the
 * organization that is already the Default Organization (the sole one,
 * re-slugged to the name the boot gives it). Under a wall no grant anchors and
 * a slug is just a slug, so nothing is read. A slug change to any other value
 * is not this rule's (the update half judges moving the anchor AWAY).
 *
 * Judged at the engine, on `beforeUpdate`, because every door that can change a
 * slug is an engine update: better-auth's `organization/update` (its adapter
 * writes through the engine, and the refusal reaches the caller as 403
 * `PERMISSION_DENIED`), a seed, a plugin, the data API. A read that throws
 * propagates to the hook, which fails closed with 503 `SERVICE_UNAVAILABLE`.
 */
async function refuseDefaultOrganizationSlugCapture(
  engine: Pick<LastAdminGuardEngine, 'find'>,
  organizationIds: ReadonlySet<string>,
  slug: unknown,
): Promise<void> {
  if (slug !== DEFAULT_ORGANIZATION_SLUG || organizationIds.size === 0) return;
  const posture = resolveTenancyPosture();
  if (postureEnforcesWall(posture)) return;
  const { id, several } = await findDefaultOrganization((where, limit) =>
    engine.find(SystemObjectName.ORGANIZATION, { where: { ...where }, limit, fields: ['id'] }, SYSTEM_READ),
  );
  if (id !== undefined && organizationIds.size === 1 && organizationIds.has(id)) return;
  const named = [...organizationIds].map((o) => `'${o}'`).join(', ');
  const standing =
    id !== undefined
      ? `This deployment's Default Organization is '${id}'.`
      : several
        ? 'This deployment holds several organizations and none of them is the Default Organization.'
        : 'This deployment names no Default Organization.';
  throw refuse(
    `Refusing this organization update: under the '${posture}' tenancy posture the slug ` +
      `'${DEFAULT_ORGANIZATION_SLUG}' names the Default Organization, whose '${ADMIN_FULL_ACCESS}' grant ` +
      'confers platform administrator standing (ADR-0131 D5), so only the Default Organization may take ' +
      `it, and re-slugging ${named} to it would make that organization the Default Organization. ` +
      `${standing} Keep another slug. To name a Default Organization, hold one organization (the sole ` +
      `organization is the Default Organization and may then take the slug '${DEFAULT_ORGANIZATION_SLUG}'), ` +
      'or declare a walled tenancy posture (OS_TENANCY_POSTURE=isolated), where a slug anchors nothing.',
    SystemObjectName.ORGANIZATION,
  );
}

/**
 * Register the last-administrator guard on an ObjectQL engine: the ban half
 * (`beforeUpdate`) and the delete half (`beforeDelete`) of ONE invariant, off
 * one administrator enumeration.
 *
 * Idempotent per package the same way the identity write guard is: a caller
 * re-binding after a hot reload runs `engine.unregisterHooksByPackage(packageId)`
 * first.
 */
/**
 * [#24948] The guard's question about a `sys_organization` delete, askable
 * BEFORE the delete starts. better-auth's organization delete removes the
 * members and invitations before it deletes the organization row, so the
 * `beforeDelete` hook's answer arrives after those writes; plugin-auth asks
 * this first, from the request's `hooks.before`, so a refused Default
 * Organization delete writes nothing on any driver. The same judgement as the
 * hook, `enforceStanding('organization-delete', …)`, never a second spelling.
 */
export interface LastAdminGuardHandle {
  judgeOrganizationDelete(organizationId: string): Promise<void>;
}

/**
 * [ADR-0095 D3] The read a caller that judges no write makes: the platform-admin
 * roster (`platform-admin-roster.ts`). It has no write to name in a refusal, so
 * an overflowing read is answered as a read fault rather than as a refused write.
 */
const ROSTER_READ = 'roster-read';

/** A guarded write, or the roster read. */
type StandingReadOp = GuardedOp | typeof ROSTER_READ;

/** Which administrators {@link resolveAdminUserIds} enumerates. */
export type AdminStanding = 'administrators' | 'platform-admins';

export interface ResolveAdminUserIdsOptions {
  /**
   * `'administrators'` (the default) is the population this guard protects:
   * platform administrators AND organization owners and admins.
   * `'platform-admins'` drops the organization half and keeps the two sources
   * of platform-admin standing, the Default Organization's `admin_full_access`
   * grants and the `OS_PLATFORM_OWNER_EMAIL` list
   * (`ADMIN_STANDING_PLATFORM_ENUMERATION` in `@objectstack/core`).
   */
  standing?: AdminStanding;
  /** The read ceiling. An overflowing read throws (fail-closed). Default 1000. */
  maxScan?: number;
}

/**
 * [ADR-0095 D3] The guard's ONE enumerator of who administers this environment,
 * exported for the reader that asks the population question, "who holds
 * platform-admin standing". It is the code the guard judges its writes by
 * ({@link createStandingReader}), never a second copy.
 *
 * The answer is a CANDIDATE set: a caller that serves it as standing confirms
 * each id through `hasPlatformAdminStanding` (`@objectstack/core`), the one
 * per-user predicate, so a rounding error in this enumeration can only leave a
 * name out, never put one in. Reads run under system context; a read error is
 * thrown, and an overflowing read throws a 503 `SERVICE_UNAVAILABLE`.
 */
export function resolveAdminUserIds(
  engine: Pick<LastAdminGuardEngine, 'find'>,
  opts: ResolveAdminUserIdsOptions = {},
): Promise<Set<string>> {
  const reader = createStandingReader(engine, opts.maxScan ?? DEFAULT_MAX_SCAN);
  return reader.resolveAdminUserIds(ROSTER_READ, undefined, opts.standing);
}

/**
 * The standing reads, closed over one engine and one read ceiling. The guard
 * registered by {@link registerLastAdminGuard} and the exported
 * {@link resolveAdminUserIds} both read through it, so the two cannot drift.
 */
function createStandingReader(engine: Pick<LastAdminGuardEngine, 'find'>, maxScan: number) {
  /** Enumerate `object` under a hard ceiling; overflow proves nothing → refuse. */
  const scan = async (
    op: StandingReadOp,
    object: string,
    query: EngineQueryOptions,
  ): Promise<Array<Record<string, unknown>>> => {
    const rows = await engine.find(object, { ...query, limit: maxScan + 1 }, SYSTEM_READ);
    const list = Array.isArray(rows) ? rows : [];
    if (list.length > maxScan) {
      if (op === ROSTER_READ) {
        throw readFault(
          `The administrator roster could not be read completely: '${object}' returned more than ` +
            `${maxScan} rows, so the answer would leave administrators out.`,
          object,
          undefined,
        );
      }
      const words = OP_WORDS[op];
      throw refuse(
        `Refusing this ${words.noun}: '${object}' returned more than ${maxScan} rows, so the ` +
          `remaining administrators could not be verified (${BREAK_GLASS_CITATION}). ` +
          `${words.Verb} a narrower set of ${words.subject}, or raise the guard's maxScan if ` +
          'this system really is that large.',
        words.table,
      );
    }
    return list;
  };

  /**
   * [ADR-0131 D3/D4] Whether the catalog bound to this engine holds an
   * `admin_full_access` permission definition — the set's existence, read
   * where the resolver reads it. [ADR-0150 D3] The PLATFORM's set
   * (`platformPermissionSet`): another package's set of that name makes no
   * administrator. Resolved at the write, never at
   * registration: the security plugin binds the reader at its `start()`.
   * A catalog read that fails throws (`AuthzStoreUnavailableError`) and the
   * write is refused by {@link failClosed}.
   */
  const adminSetDefined = async (): Promise<boolean> => (await platformPermissionSet(engine, ADMIN_FULL_ACCESS)) !== undefined;

  /** The permission names the catalog holds — what a grant can name and resolve to. */
  const catalogSetNames = async (): Promise<Set<string>> => {
    const catalog = securityCatalogReaderOf(engine);
    return new Set(catalog ? (await catalog.list('permission')).map((entry) => entry.name) : []);
  };

  /**
   * [ADR-0131 D3, ADR-0126 §4] The activation-ledger rows this guard reads,
   * read as the resolver reads them: a composition that registers no ledger
   * object holds no row (the read is not issued), and a ledger table never
   * provisioned holds none either. Any other failed read throws, and the write
   * is refused by {@link failClosed}.
   */
  const scanLedger = async (op: StandingReadOp, query: EngineQueryOptions): Promise<Array<Record<string, unknown>>> => {
    const registry = (engine as { registry?: { getObject?: (name: string) => unknown } }).registry;
    if (typeof registry?.getObject === 'function' && !registry.getObject(METADATA_ACTIVATION)) return [];
    try {
      return await scan(op, METADATA_ACTIVATION, query);
    } catch (err) {
      if (isMissingTableError(err, METADATA_ACTIVATION)) return [];
      throw err;
    }
  };

  /**
   * [ADR-0131 D3, ADR-0126 §4] Whether the activation ledger switches
   * `admin_full_access` off once `pending` lands: a `permission` row of that
   * name whose `active` reads false (a driver `0` included), the resolver's own
   * reading. With a pending ledger write, the rows it addresses are read as
   * well — an update can move a row ONTO that pair — and an inserted row is
   * judged with them.
   */
  const readAdminSetSwitchedOff = async (op: StandingReadOp, pending?: PendingStandingWrite): Promise<boolean> => {
    const fields = ['id', 'metadata_type', 'package_id', 'name', 'active'];
    const rows = await scanLedger(op, { where: { metadata_type: 'permission', name: ADMIN_FULL_ACCESS }, fields });
    const ledgerWrite = pendingFor(pending, METADATA_ACTIVATION);
    if (ledgerWrite && ledgerWrite.ids.size > 0) {
      const seen = new Set(rows.map((row) => toId(row.id)));
      const missing = [...ledgerWrite.ids].filter((id) => !seen.has(id));
      if (missing.length > 0) rows.push(...(await scanLedger(op, { where: { id: { $in: missing } }, fields })));
    }
    const after = rows.map((row) => applyPending(row, pending, METADATA_ACTIVATION));
    if (ledgerWrite?.inserted) after.push(ledgerWrite.inserted);
    // [ADR-0150 D4, D8 R4] A row switches off the holder its `package_id`
    // names — the PLATFORM's set is the one standing derives from, so a row
    // switching off another package's set of the name switches off no
    // administrator. A row that names no package, or a stale one, disables
    // the holder the name resolves to, the resolver's own reading.
    const platform = await platformPermissionSet(engine, ADMIN_FULL_ACCESS);
    const holder = platform ? catalogEntryAddress(platform).packageId : null;
    for (const row of after) {
      if (await ledgerRowSwitchesOff(engine, row, holder, ADMIN_FULL_ACCESS)) return true;
    }
    return false;
  };

  /**
   * [ADR-0131 D5] The Default Organization once `pending` lands: the one
   * definition (`findDefaultOrganization`, `@objectstack/core` — the
   * organization with `slug = 'default'`, else the only one; `undefined` when
   * neither exists), the definition the resolver reads the anchor by.
   *
   * The read is the guard's own on purpose, and is why this does not call the
   * resolver's `readDefaultOrganizationId`: it answers with the rows as
   * `pending` would leave them. The rows a pending organization write addresses
   * are read as well — an update can move a row onto or off `default`, a delete
   * removes it — and an inserted row is added to both reads. Its reads also go
   * through {@link scan}, so an unreadable or oversized store refuses the write
   * ({@link failClosed}) where the resolver would answer the request. A
   * composition that registers no organization object holds none (the read is
   * not issued).
   */
  const readDefaultOrganizationId = async (
    op: StandingReadOp,
    pending?: PendingStandingWrite,
  ): Promise<string | undefined> => {
    const registry = (engine as { registry?: { getObject?: (name: string) => unknown } }).registry;
    if (typeof registry?.getObject === 'function' && !registry.getObject(SystemObjectName.ORGANIZATION)) {
      return undefined;
    }
    const fields = ['id', 'slug'];
    const orgWrite = pendingFor(pending, SystemObjectName.ORGANIZATION);
    const addressed = async (rows: Array<Record<string, unknown>>) => {
      if (!orgWrite || orgWrite.ids.size === 0) return rows;
      const seen = new Set(rows.map((row) => toId(row.id)));
      const missing = [...orgWrite.ids].filter((id) => !seen.has(id));
      if (missing.length === 0) return rows;
      return [...rows, ...(await scan(op, SystemObjectName.ORGANIZATION, { where: { id: { $in: missing } }, fields }))];
    };
    const after = (rows: Array<Record<string, unknown>>) => {
      const kept = rows.map((row) => applyPending(row, pending, SystemObjectName.ORGANIZATION))
        .filter((row): row is Record<string, unknown> => row !== undefined);
      return orgWrite?.inserted ? [...kept, orgWrite.inserted] : kept;
    };
    const found = await findDefaultOrganization(async (where, limit) => {
      if ('slug' in where) {
        const rows = after(await addressed(await scan(op, SystemObjectName.ORGANIZATION, { where: { slug: where.slug }, fields })));
        return rows.filter((row) => row.slug === where.slug && toId(row.id));
      }
      // "The only organization" asks 0 / 1 / several, so it reads a page just
      // wide enough to still tell several apart after the rows a pending
      // delete removes.
      const page = await engine.find(
        SystemObjectName.ORGANIZATION,
        { where: {}, fields, limit: limit + (orgWrite?.ids.size ?? 0) },
        SYSTEM_READ,
      );
      return after(Array.isArray(page) ? page : []);
    });
    return found.id;
  };

  /**
   * [ADR-0131 D5] Which `admin_full_access` grants among `links` the anchor
   * reads — core security's one rule (`organizationAnchorsPlatformStanding`,
   * `@objectstack/core`), the rule the resolver's §6b asks, decided here over
   * the Default Organization as `pending` would leave it
   * ({@link readDefaultOrganizationId}, read only when no wall stands and some
   * grant names an organization). Under `single`, the grant owned by that
   * organization anchors; every other organization's grant is an organization
   * administrator's. An organization-less grant anchors nothing (ADR-0131 D1),
   * and neither does any grant under a wall or where no Default Organization
   * is nameable — a composition that registers no organization object among
   * them. The posture is the REQUESTED one, read as the resolver reads it.
   * ⛔ The owner normalizer (`toId`: a string or a number) is this guard's own
   * by design; the rule takes the organization already normalized.
   */
  const anchorOwnerTest = async (
    op: StandingReadOp,
    links: Array<Record<string, unknown>>,
    pending?: PendingStandingWrite,
  ): Promise<(link: Record<string, unknown>) => boolean> => {
    const ownerOf = (link: Record<string, unknown>) => toId(link.organization_id ?? link.organizationId);
    const walled = postureEnforcesWall(resolveTenancyPosture());
    const defaultOrganizationId = !walled && links.some((l) => ownerOf(l))
      ? await readDefaultOrganizationId(op, pending)
      : undefined;
    const anchor = { walled, defaultOrganizationId };
    return (link) => organizationAnchorsPlatformStanding(ownerOf(link), anchor);
  };

  /**
   * Every user this environment recognises as an administrator.
   *
   * With `pending` (#5978) the SAME enumeration is replayed over the rows as
   * they would read once that write lands — one code path answers both "who
   * administers this environment now" and "who would administer it after", so
   * the two answers can never drift apart the way two separate readers would.
   *
   * `standing: 'platform-admins'` skips half 2 (organization owners and
   * admins), which is no platform-admin standing; the guard always reads all
   * three halves.
   *
   * [ADR-0151 D2/D3] An AI service account is never one of them, whatever
   * its grade or its grants say: it holds no administrator standing (the
   * resolver withholds every administrator set from it) and it can never
   * sign in, so it is no escape hatch. The ids the three halves found are
   * read once more, by id, and every account among them is dropped. The kind
   * never changes (`service-account-identity.ts`), so no pending write can
   * move a row onto or off it, and the stored rows are what is read.
   */
  const resolveAdminUserIds = async (
    op: StandingReadOp,
    pending?: PendingStandingWrite,
    standing: AdminStanding = 'administrators',
    // [#41508] The instant the grant windows are read at — now, unless a
    // verdict asks what the population will be once a future date arrives.
    atMs?: number,
  ): Promise<Set<string>> => {
    const ids = new Set<string>();
    const now = atMs ?? Date.now();

    // 1) Platform admins — in-window `admin_full_access` grants owned by the
    //    Default Organization (ADR-0131 D5), on a NON-WALLED posture only.
    //
    // [#11663 L5] The posture key is read from the environment with the same
    // expression the derivation site uses — `postureEnforcesWall(
    // resolveTenancyPosture())` at `core/src/security/resolve-authz-context.ts`
    // §6b — because this enumeration's whole contract is to answer the SAME
    // question that derivation answers. Under `group`/`isolated` the row stopped
    // conferring `PLATFORM_ADMIN` when the walled half of the legacy anchor
    // retired, so counting its holder here would leave the two readers of ONE
    // anchor disagreeing about who administers the environment — and this guard
    // would then permit the write that ends the last CONFIG-anchored
    // administrator's standing, on the belief that an administrator remains.
    // The inverse is closed by the same line: a write that revokes the now-inert
    // row stops being refused as though it removed the last administrator.
    //
    // ⛔ Under `single` — the DEFAULT, what a rig that configured no tenancy at
    // all resolves to — NOTHING changes here: the row is still that rig's anchor
    // (Choice 4A, #11974), its zero-config first-user promotion still mints it,
    // and #11979 is the card that disposes of it. This is a NARROWING toward the
    // already-declared model on walled rigs, ⛔ never a relaxation of any
    // posture's boundary.
    //
    // It asks the ENVIRONMENT, never the engine, so it adds no read — the same
    // property §6b pins on its own side.
    //
    // [ADR-0131 D3/D4] The SAME two facts the resolver derives the grade from,
    // read from the same two places: the set EXISTS when the security catalog
    // bound to this engine holds a `permission` definition of that name
    // (`securityCatalogReaderOf` — the reader `resolveUserAuthzGrants` reads
    // set bodies through), and it is IN EFFECT unless the activation ledger
    // switches it off ({@link readAdminSetSwitchedOff}). No `sys_permission_set`
    // row is read: the resolver reads none, so a row cannot make or un-make an
    // administrator, and the guard judges no write to it. An engine with no
    // catalog bound resolves an empty catalog — no set grants — and is counted
    // so here too.
    //
    // A pending ledger write is simulated exactly like the grant rows below
    // it, and re-tested for the same reason: the read's own `where` only proved
    // what the ledger said BEFORE the write.
    const legacyGrantAnchorRetired = postureEnforcesWall(resolveTenancyPosture());
    const adminSetInEffect = !legacyGrantAnchorRetired
      && (await adminSetDefined())
      && !(await readAdminSetSwitchedOff(op, pending));
    if (adminSetInEffect) {
      const links = await scan(op, USER_PERMISSION_SET, {
        where: { [GRANT_SET_NAME_FIELD]: ADMIN_FULL_ACCESS },
      });
      // [ADR-0131 D5] Judged on the rows as this write would leave them, so a
      // pending write that re-points a grant's owner is read where it lands.
      const anchors = await anchorOwnerTest(
        op,
        links.map((raw) => applyPending(raw, pending, USER_PERMISSION_SET) ?? raw),
        pending,
      );
      for (const raw of links) {
        const link = applyPending(raw, pending, USER_PERMISSION_SET);
        // Revoked outright by the pending write.
        if (!link) continue;
        // Re-named away from `admin_full_access` — the row survives, the
        // standing does not. Re-tested rather than assumed, because the scan's
        // own `where` only proved what the grant named BEFORE the write.
        // [ADR-0131 D4] The name is the grant's one reference to its set, and
        // nothing derives it after this guard.
        if (grantSetNameOf(link) !== ADMIN_FULL_ACCESS) continue;
        // [ADR-0150 D3, D8 R1] …naming the PLATFORM's set, read by the grant's
        // package column as the resolver reads it (also as the write would
        // leave it): another package's set of that name makes no administrator,
        // and a name two holders share with no column names none.
        if (!(await grantNamesPlatformPermissionSet(engine, ADMIN_FULL_ACCESS, link.permission_set_package))) continue;
        // Any other organization's grant makes a tenant admin, not the
        // environment's break-glass admin — the same distinction
        // `resolveAuthzContext` draws (`grantAnchorsPlatformStanding`): the
        // anchor is the Default Organization's grant, and an
        // organization-less one is nobody's. This is also the "scope it to
        // another org" revocation shape: a pending write that re-points
        // `organization_id` lands here, and so
        // does a pending organization write that stops naming the owner the
        // Default Organization.
        if (!anchors(link)) continue;
        // ADR-0091's ONE validity predicate, consumed exactly as it already was
        // — the guard invents no expiry semantics of its own (#5893 owns that
        // question, and is blocked on #5702). A pending write that moves
        // `valid_until` into the past is judged by the same predicate that
        // judges a stored one.
        if (!isGrantActive(link, now)) continue;
        const uid = toId(link.user_id ?? link.userId);
        if (uid) ids.add(uid);
      }
    }

    // 2) Organization owners / admins, graded by the ONE ladder that answers
    //    "does this role administer the org" (`invitation-role-cap.ts`) — a
    //    re-spelled `role === 'owner'` here would drop the comma-joined and
    //    array spellings that ladder handles, and mistake an environment's
    //    only owner for an ordinary member. Narrowed to non-plain-member rows
    //    so a large membership table is not read wholesale; the grade test
    //    itself still runs in memory, over every row that narrowing kept.
    //    Not read at all for the platform-admin population.
    const members = standing === 'platform-admins' ? [] : await scan(op, SystemObjectName.MEMBER, {
      where: { role: { $ne: MEMBERSHIP_ROLE_MEMBER } },
    });
    for (const raw of members) {
      const m = applyPending(raw, pending, SystemObjectName.MEMBER);
      if (!m) continue;
      if (!isOrgAdminGrade(m.role)) continue;
      const uid = toId(m.user_id ?? m.userId);
      if (uid) ids.add(uid);
    }

    // 3) [#11663 L2] Config-anchored platform admins — a `sys_user` row whose
    //    own `email` is on the deployment's declared administrator list and
    //    whose `email_verified` reads verified. This half exists because the
    //    enumeration must answer the SAME question `resolveAuthzContext` does:
    //    an administrator this count cannot see is an administrator the guard
    //    would happily let a write take away, and the whole file is one
    //    invariant off one enumeration.
    //
    //    The predicate is imported, never re-spelled — `matchesConfiguredPlatformAdmin`
    //    is the resolver's own, so the normalization, the list parse and the
    //    fail-closed verified check cannot drift between the two readers. With
    //    no variable declared, `emails` is empty and this costs no read at all,
    //    which is why every deployment that has not adopted the config anchor
    //    sees this guard behave exactly as it did.
    //
    //    [#11973] RE-PRICED (design §5 step 5 — the reviewed step the note
    //    here used to defer to). The re-pricing needed NO per-refusal edits,
    //    and that is a property worth stating rather than assuming: every
    //    refusal in this file is the OUTPUT of this one enumeration, so
    //    pricing the population re-prices them all mechanically. Concretely:
    //    a shape-(4) permission-set write (delete / rename / deactivate) is
    //    PERMITTED while a config-anchored administrator stands — exactly the
    //    refusals the re-anchor made obsolete, self-relaxed by the set
    //    arithmetic — and the same write is still REFUSED where the row
    //    remains the load-bearing anchor (`single` posture under Choice 4A,
    //    and P5's honoured legacy window). The zero-population tri-state
    //    (`refuseIfEmptiedRatherThanFresh`) keeps its price unchanged: it is
    //    reachable only when no administrator of ANY anchor stands, which the
    //    config anchor makes strictly rarer, never wronger. Each direction is
    //    pinned in `last-admin-guard.re-pricing.test.ts`.
    //    The `where` pushes the NORMALIZED addresses down, and the predicate
    //    re-checks each returned row in JS — the same two-step
    //    `auth-manager.ts`'s invitation lookup argues for, for the same two
    //    reasons: better-auth's `internalAdapter.createUser` lowercases
    //    `user.email` before storing it (and every producer in this repo does
    //    the same), so the pushed-down filter is exact on a case-SENSITIVE
    //    store; while a case-FOLDING collation (MySQL's default) returns extra
    //    rows, which the predicate then drops.
    const platformAdminConfig = resolvePlatformAdminEmails();
    if (platformAdminConfig.emails.length > 0) {
      const declared = await scan(op, SystemObjectName.USER, {
        where: { email: { $in: [...platformAdminConfig.emails] } },
        fields: ['id', 'email', 'email_verified'],
      });
      for (const raw of declared) {
        // Simulated exactly like the grant rows above: a pending write can
        // delete the row, move its `email` off the list, or reset
        // `email_verified` — each is RE-TESTED through the resolver's own
        // predicate rather than assumed, because the scan's `where` only proved
        // what the address was BEFORE the write.
        const u = applyPending(raw, pending, SystemObjectName.USER);
        if (!u) continue;
        if (!matchesConfiguredPlatformAdmin(u, platformAdminConfig)) continue;
        const uid = toId(u.id);
        if (uid) ids.add(uid);
      }
    }

    // The legacy service account is not loginable — it can never be the escape
    // hatch, so it must not be counted as one.
    ids.delete(SystemUserId.SYSTEM);

    // [ADR-0151 D2/D3] Nor is an AI service account (see above). Whole rows,
    // by id: the kind is read off the row the way the resolver reads it.
    if (ids.size > 0) {
      const found = await scan(op, SystemObjectName.USER, { where: { id: { $in: [...ids] } } });
      for (const row of found) {
        const uid = toId(row.id);
        if (uid && isAgentAccountRow(row)) ids.delete(uid);
      }
    }
    return ids;
  };

  return {
    scan,
    catalogSetNames,
    readAdminSetSwitchedOff,
    anchorOwnerTest,
    resolveAdminUserIds,
  };
}

export function registerLastAdminGuard(
  engine: LastAdminGuardEngine,
  opts: LastAdminGuardOptions,
): LastAdminGuardHandle {
  const { packageId, logger } = opts;
  const maxScan = opts.maxScan ?? DEFAULT_MAX_SCAN;
  const {
    scan,
    catalogSetNames,
    readAdminSetSwitchedOff,
    anchorOwnerTest,
    resolveAdminUserIds,
  } = createStandingReader(engine, maxScan);

  /** Of `adminIds`, those whose `sys_user` row is present and not banned, and who have a way in no directory sync holds. */
  const resolveUnbannedAdmins = async (
    op: GuardedOp,
    adminIds: Set<string>,
  ): Promise<Set<string>> => {
    const rows = await scan(op, SystemObjectName.USER, {
      where: { id: { $in: [...adminIds] } },
      fields: ['id', 'banned'],
    });
    const out = new Set<string>();
    for (const row of rows) {
      const id = toId(row.id);
      // A row already carrying `banned` cannot sign in, so it is not one of the
      // administrators this write could be taking away.
      if (id && adminIds.has(id) && !isTrueFlag(row.banned)) out.add(id);
    }
    // [ADR-0166 D8 rule 10] Neither can one whose every sign-in method a
    // directory sync holds. Without the column there is no hold to ask about.
    if (out.size === 0 || !engine.getSchema?.(SystemObjectName.ACCOUNT)?.fields?.held_at) return out;
    const ways = await scan(op, SystemObjectName.ACCOUNT, {
      where: { user_id: { $in: [...out] } },
      fields: ['id', 'user_id', 'provider_id', 'held_at'],
    });
    return withoutFullyHeld(out, ways);
  };

  /**
   * [#6084] Called at the ONE place both verdicts read zero administrators:
   * decide whether that emptiness is the bootstrap window or an environment
   * that has just been emptied, and refuse in the second case.
   *
   * The evidence is a DANGLING platform-admin-shaped grant: an in-window
   * `sys_user_permission_set` row the anchor reads (the Default
   * Organization's, {@link anchorOwnerTest}) naming a permission set the
   * security catalog does not hold, or naming none (ADR-0131 D4: a grant holds
   * its set BY NAME, and the set is its catalog definition). On a fresh
   * install every grant names a set the platform ships, so the fresh answer is
   * unchanged; such a grant is left behind by a set definition that went away
   * (an uninstalled package, a removed environment definition), or is an
   * legacy grant the v18 ceremony's rewrite has not named (ADR-0131 D10).
   *
   * Deliberately an OVER-approximation of "the `admin_full_access` definition
   * went away": a dangling anchoring grant to some other set trips it too. The
   * guard cannot tell the two apart (the name it would compare went away with
   * the definition), and refusing in an environment that has zero
   * administrators AND a grant pointing into nowhere is the fail-closed
   * direction.
   *
   * [ADR-0049, ADR-0131 D3] SWITCHING THE SET OFF is the second way to reach
   * the same emptiness, and it leaves no dangling grant to read: the
   * definition is still there and grants nothing while the activation ledger
   * says it is off. Left unhandled, the bootstrap exemption would become the
   * amplifier the paragraph above exists to prevent — one switch-off empties
   * the administrator population and every later ban, delete and downgrade
   * sails through unguarded. So a switched-off `admin_full_access` with
   * anchoring, in-window grants still naming it is read as the SAME evidence,
   * with its own remedy: switch it back on.
   *
   * Under a WALLED posture no grant anchors, so neither shape is evidence
   * there: standing is configuration only (`OS_PLATFORM_OWNER_EMAIL`, ADR-0131
   * D5), and restoring a grant row could not end the emptiness anyway.
   */
  const refuseIfEmptiedRatherThanFresh = async (op: GuardedOp): Promise<void> => {
    const known = await catalogSetNames();
    const adminSetDeactivated = known.has(ADMIN_FULL_ACCESS) && (await readAdminSetSwitchedOff(op));

    // The deactivated-break-glass case, checked before the dangling one: it has
    // a precise diagnosis and a one-click remedy, so it must not be reported as
    // the vaguer "something was deleted" story.
    if (adminSetDeactivated) {
      const held = await scan(op, USER_PERMISSION_SET, {
        where: { [GRANT_SET_NAME_FIELD]: ADMIN_FULL_ACCESS },
      });
      const nowMs = Date.now();
      // [ADR-0131 D5] The grants the anchor reads — the Default Organization's
      // under `single`, and none under a wall.
      const anchors = await anchorOwnerTest(op, held);
      const stranded = held.filter((link) => anchors(link) && isGrantActive(link, nowMs));
      if (stranded.length > 0) {
        const words = OP_WORDS[op];
        logger?.warn(
          `[LastAdminGuard] refused a ${words.noun} in an environment whose '${ADMIN_FULL_ACCESS}' ` +
            `permission set is switched OFF — ${stranded.length} Default Organization grant(s) confer nothing`,
        );
        throw refuse(
          `Refusing this ${words.noun}: this system recognises NO administrator because its ` +
            `'${ADMIN_FULL_ACCESS}' permission set is switched OFF in '${METADATA_ACTIVATION}' — ` +
            `${stranded.length} in-window Default Organization '${USER_PERMISSION_SET}' grant(s) still point ` +
            'at it and confer nothing while it is off. That is not the bootstrap window, and ' +
            'reading the resulting emptiness as "no administrator to protect" would switch this ' +
            `guard off for every other write too (${BREAK_GLASS_CITATION}). Switch the ` +
            `'${ADMIN_FULL_ACCESS}' permission set back on (its '${METADATA_ACTIVATION}' row's ` +
            "'active' back to true) — the grants naming it are still there — before writing the " +
            'identity tables again.',
          words.table,
        );
      }
    }
    // With no permission set at all every grant is dangling, and `$nin: []` is
    // not a predicate every driver agrees on — so that case reads unfiltered
    // and lets the in-memory re-test below do the work. `$nin` keeps the rows
    // whose name is NULL (#5298), which are evidence here as well.
    const candidates = await scan(op, USER_PERMISSION_SET, {
      ...(known.size > 0 ? { where: { [GRANT_SET_NAME_FIELD]: { $nin: [...known] } } } : {}),
    });

    const now = Date.now();
    const dangling: string[] = [];
    const anchors = await anchorOwnerTest(op, candidates);
    for (const link of candidates) {
      const name = grantSetNameOf(link);
      // `$nin` is NULL-safe on this engine (#5298) and the drivers differ on
      // the edges, so danglingness is re-tested in memory rather than trusted
      // from the `where` — the same discipline the enumeration applies to
      // the grant's name and the set's `name`.
      if (name !== undefined && known.has(name)) continue;
      // Another organization's grant never conferred the environment's
      // break-glass standing (ADR-0131 D5: the anchor is the Default
      // Organization's grant; an organization-less one is nobody's), and an
      // out-of-window one never conferred it either, so neither is evidence
      // that this environment once had a platform admin.
      if (!anchors(link)) continue;
      if (!isGrantActive(link, now)) continue;
      const uid = toId(link.user_id ?? link.userId);
      const target = name !== undefined ? `'${name}'` : '(no permission-set name yet)';
      dangling.push(uid ? `'${uid}' → ${target}` : target);
    }
    if (dangling.length === 0) return; // a genuinely fresh environment

    const words = OP_WORDS[op];
    logger?.warn(
      `[LastAdminGuard] refused a ${words.noun} in an environment with no administrator that is ` +
        `NOT a fresh install — ${dangling.length} dangling Default Organization grant(s): ${dangling.join(', ')}`,
    );
    throw refuse(
      `Refusing this ${words.noun}: this system recognises NO administrator, and this is not ` +
        `the bootstrap window — ${dangling.length} in-window Default Organization '${USER_PERMISSION_SET}' ` +
        'grant(s) still name a permission set the security catalog does not hold, ' +
        `or name none yet (${dangling.join(', ')}). That is the state a REMOVED '${ADMIN_FULL_ACCESS}' ` +
        'permission-set definition leaves behind: it un-makes every platform admin at once, and ' +
        'reading the resulting emptiness as "no administrator to protect" would switch this guard ' +
        `off for every other write too (${BREAK_GLASS_CITATION}). Restore the ` +
        `'${ADMIN_FULL_ACCESS}' permission set — the grants naming it are still there — before ` +
        'writing the identity tables again.',
      words.table,
    );
  };

  /**
   * Which rows of `object` this one write addresses — the same answer for all
   * eight halves. A scalar id when the engine dispatched by id (an update payload
   * also carries it in `data.id`; a delete's `input` has no `data` at all),
   * and otherwise the caller's predicate, still on `input.options.where` while
   * `before*` runs (see the header: the composed `ast` is the part hooks
   * cannot read, and middleware may only narrow it — so this set is an
   * over-approximation, the safe direction).
   *
   * [#5978] A predicate write on a standing table is resolved to its matching
   * row ids the same way — this is what lets the simulation be exact for a
   * `where` that sweeps many memberships or grants at once, rather than the
   * guard having to refuse every bulk write on principle. When the resolution
   * itself cannot be completed (the read throws, or the match set overflows
   * `maxScan`) `scan` refuses loudly instead of guessing.
   *
   * ## [#5574] Why `multi` outranks a bound `input.id`, and why that is the
   * whole fix
   *
   * This function used to read "is there an id? then that is the target set",
   * and that was sound only because a predicate write's `before*` dispatch left
   * `input.id` present-but-UNDEFINED. ADR-0058 Addendum II made the `before*`
   * phase per row: a predicate write now dispatches once per MATCHED ROW, each
   * context carrying that row's id. Read naively, every one of those dispatches
   * looks like a by-id write of a single administrator — and a ban of ONE admin
   * out of three is legitimately allowed, so a `multi` ban of ALL THREE passed
   * as three separate approvals and locked the environment out. Measured, on
   * this file's own #5892 / #5941 / #5978 cases.
   *
   * The distinction the guard actually needs is UNCHANGED and is the one the
   * contract preserves on purpose: `input.options` is the CALLER's bag during
   * `before*`, `multi` and `where` included (D2, and `hook.zod.ts`'s PHASE
   * rule). So `multi` is asked FIRST — on a predicate write the target set is
   * the caller's predicate, whichever row this particular dispatch happens to
   * name — and the id is only the answer when the write really is by-id.
   *
   * This is the general shape of what per-row dispatch does to a guard that
   * reasons about a write as a SET rather than about one record: the per-row
   * view is strictly less information for that question, and the batch-scoped
   * slot is where the question is still answerable. A guard here must never be
   * rewritten to reason from `ctx.previous` alone for the same reason.
   *
   * Cost, named: on a legitimate predicate write this resolves the same set
   * once per matched row. It is bounded by `maxScan` and it is the correct
   * trade — the alternative is a break-glass guard that is exact and wrong.
   */
  const resolveTargetIds = async (
    op: GuardedOp,
    object: string,
    id: unknown,
    options: { where?: unknown; multi?: unknown } | undefined,
    data?: Record<string, unknown>,
  ): Promise<Set<string>> => {
    const isPredicateWrite = options?.multi === true;
    const single = isPredicateWrite ? undefined : (toId(id) ?? toId(data?.id));
    if (single) return new Set([single]);
    const where = options?.where as EngineQueryOptions['where'];
    const rows = await scan(op, object, {
      ...(where !== undefined ? { where } : {}),
      fields: ['id'],
    });
    const out = new Set<string>();
    for (const row of rows) {
      const rid = toId(row.id);
      if (rid) out.add(rid);
    }
    return out;
  };

  /**
   * The fail-CLOSED envelope every half runs inside. A lookup that throws is
   * not "probably fine": the guard could not prove another administrator
   * survives, and the cost of guessing wrong is a permanently locked-out
   * environment. A deliberate refusal from inside passes through unchanged,
   * and so does a read fault an inner envelope already answered.
   *
   * The write is refused either way; only the code tells the two apart: a
   * verdict is 403 `PERMISSION_DENIED` ({@link refuse}), a lookup that could
   * not complete is 503 `SERVICE_UNAVAILABLE` ({@link readFault}).
   */
  const failClosed = async (op: GuardedOp, judge: () => Promise<void>): Promise<void> => {
    const words = OP_WORDS[op];
    try {
      await judge();
    } catch (err) {
      if (isRefusal(err) || isReadFault(err)) throw err;
      const reason = (err as Error)?.message ?? String(err);
      logger?.warn(
        `[LastAdminGuard] administrator lookup failed — ${words.noun} refused: ${reason}`,
      );
      throw readFault(
        `Refusing this ${words.noun}: the remaining administrators could not be verified ` +
          `(${reason}). This guard fails closed — a ${words.noun} is only permitted when at ` +
          `least one other unbanned administrator is provably left (${BREAK_GLASS_CITATION}). ` +
          'Retry once the identity tables are readable again.',
        words.table,
        err,
      );
    }
  };

  /** The one sentence every refusal ends with: how to make the write legal. */
  const REMEDY =
    `Grant another user the '${ADMIN_FULL_ACCESS}' permission set or an organization ` +
    `'${MEMBERSHIP_ROLE_OWNER}'/'${MEMBERSHIP_ROLE_ADMIN}' membership first, then retry.`;

  /**
   * The verdict for the two `sys_user` halves: refuse when this write takes
   * away every administrator who can still sign in.
   */
  const enforce = async (
    op: GuardedOp,
    input:
      | { id?: unknown; data?: Record<string, unknown>; options?: { where?: unknown; multi?: unknown } }
      | undefined,
  ): Promise<void> => {
    const words = OP_WORDS[op];
    await failClosed(op, async () => {
      const admins = await resolveAdminUserIds(op);
      // Nothing recognised as an administrator: there is no break-glass account
      // to protect and refusing every write would be a guard inventing a policy
      // out of an empty measurement. [#6084] …provided the emptiness really IS
      // the bootstrap window, and not an environment whose `admin_full_access`
      // row was just deleted out from under it — reading THAT as "nothing to
      // protect" is what switches this guard off wholesale.
      if (admins.size === 0) {
        await refuseIfEmptiedRatherThanFresh(op);
        return;
      }

      const unbanned = await resolveUnbannedAdmins(op, admins);
      const targets = await resolveTargetIds(
        op,
        SystemObjectName.USER,
        input?.id,
        input?.options,
        input?.data,
      );

      const losing = [...unbanned].filter((id) => targets.has(id));
      // No administrator that could still sign in is affected → not our case.
      // This is also what makes re-banning — or removing — an already-banned
      // admin a no-op rather than a refusal: nothing is being taken away.
      // [#41522] …now. Whether it leaves anybody at a later instant is
      // {@link refuseIfStandingEndsLater}'s question, whoever it takes now.
      if (losing.length === 0) return refuseIfStandingEndsLater(op, 'administrators', { removed: targets });

      const remaining = [...unbanned].filter((id) => !targets.has(id));
      if (remaining.length > 0) return refuseIfStandingEndsLater(op, 'administrators', { removed: targets });

      logger?.warn(
        `[LastAdminGuard] refused a ${words.noun} that would have left this system with no ` +
          `unbanned administrator (target: ${losing.join(', ')})`,
      );
      const many = losing.length > 1;
      throw refuse(
        `Refusing to ${words.verb} ${losing.map((id) => `'${id}'`).join(', ')}: ` +
          `${many ? 'those are the last administrators' : 'that is the last administrator'} this ` +
          `system has that ${many ? 'are' : 'is'} not already banned, and ${words.gerund} ` +
          `${many ? 'them' : 'that account'} would leave nobody able to administer the ` +
          `system or restore anyone's access (${BREAK_GLASS_CITATION}). ${REMEDY} ` +
          `If the ${words.noun} came from an identity provider, the SCIM deprovision is too ` +
          'broad — fix the IdP group, not this guard.',
        words.table,
      );
    });
  };

  /**
   * [#33082] The ledger halves' second verdict: a write that switches
   * `admin_full_access` off is refused when it would leave this environment
   * with no unbanned PLATFORM administrator, even though an organization owner
   * or admin is still standing.
   *
   * The `administrators` population {@link enforceStanding} judges counts
   * organization owners and admins, and for every other standing write that is
   * the right population: each of them can sign in, and the ADR-0135 D5.2
   * invariant is about signing in. A ledger switch-off is different in one
   * respect, and it is the one that matters: the only door that switches the
   * set back on (`POST /security/_activation`, `catalog-activation.ts`) asks
   * for `manage_metadata`, which an organization's own sets do not carry under
   * `single` (`organization_admin_no_bypass`). Let through on an owner's
   * standing, the write leaves nobody who can undo it; the deployment's way
   * back is a re-seed or database surgery. So the population read here is the
   * one that CAN undo it: the `platform-admins` enumeration (the Default
   * Organization's `admin_full_access` grants and the `OS_PLATFORM_OWNER_EMAIL`
   * list), before and after the write, with the same ban re-read.
   *
   * It only ever ADDS a refusal to the ledger halves. Switching the set off
   * ends EVERY grant-anchored platform administrator at once, so a second
   * grant holder is no way back; what keeps the population standing is a
   * configured, verified, unbanned platform owner (`OS_PLATFORM_OWNER_EMAIL`),
   * and with one the switch-off lands. Under a walled posture the set anchors
   * nobody, so the write cannot change this population and is never refused
   * here. A write that leaves no platform administrator BEFORE it (none, or
   * every one banned) is not this verdict's case, and the restore exemption
   * {@link enforceStanding} makes when nobody administers the environment is
   * unchanged.
   *
   * [#40107] The two GRANT halves ask it too, for the same reason: deleting the
   * last anchoring `admin_full_access` grant, or editing it until it no longer
   * counts (re-pointed, re-scoped, moved out of its validity window, re-homed
   * onto a banned user), leaves an organization owner who can sign in but can
   * neither assign that set back (the assignment door refuses it by name) nor
   * enter Studio. Unlike a switch-off, a grant write ends only its own row's
   * standing, so a second unbanned holder IS a way back and the write lands;
   * so does it beside a configured platform owner. Only the refusal's words
   * differ per table.
   */
  const refuseIfPlatformStandingEnds = async (
    op: GuardedOp,
    pending: PendingStandingWrite,
  ): Promise<void> => {
    const before = await resolveAdminUserIds(op, undefined, 'platform-admins');
    if (before.size === 0) return;
    const unbannedBefore = await resolveUnbannedAdmins(op, before);
    if (unbannedBefore.size === 0) return;
    const after = await resolveAdminUserIds(op, pending, 'platform-admins');
    const unbannedAfter: Set<string> =
      after.size > 0 ? await resolveUnbannedAdmins(op, after) : new Set<string>();
    if (unbannedAfter.size > 0) return;

    const losing = [...unbannedBefore];
    const words = OP_WORDS[op];
    const many = losing.length > 1;
    logger?.warn(
      `[LastAdminGuard] refused a ${words.noun} that would have left this system with no ` +
        `unbanned platform administrator (losing: ${losing.join(', ')})`,
    );
    const who =
      `${losing.map((id) => `'${id}'`).join(', ')}, ` +
      `${many ? 'who are the last platform administrators' : 'who is the last platform administrator'} ` +
      `this system has that ${many ? 'are' : 'is'} not already banned.`;
    if (words.table === USER_PERMISSION_SET) {
      // [#40107] The grant halves. A second holder IS a way back here (the
      // simulation counts them), so the remedy names one.
      throw refuse(
        `Refusing this ${words.noun}: it would end the platform-administrator standing of ${who} ` +
          `Granting '${ADMIN_FULL_ACCESS}' back needs a platform administrator: an organization owner ` +
          'or admin can still sign in but cannot assign that set or enter Studio, so nobody could ' +
          `undo it (${BREAK_GLASS_CITATION}). Grant another user the '${ADMIN_FULL_ACCESS}' ` +
          `permission set, or declare a platform owner in 'OS_PLATFORM_OWNER_EMAIL' (a verified ` +
          'address), first, then retry.',
        words.table,
      );
    }
    throw refuse(
      `Refusing this ${words.noun}: switching the '${ADMIN_FULL_ACCESS}' permission set off would ` +
        `end the platform-administrator standing of ${who} Switching it back on needs ` +
        `'manage_metadata', which an organization owner or admin does not hold, so nobody could ` +
        `undo it (${BREAK_GLASS_CITATION}). Another '${ADMIN_FULL_ACCESS}' holder would lose it too. ` +
        `Declare a platform owner in 'OS_PLATFORM_OWNER_EMAIL' (a verified address) first, then retry.`,
      words.table,
    );
  };

  /**
   * [#41508, #41522] The instants after now at which the population can change
   * with no write at all: each one at which an `admin_full_access` grant, as
   * stored or as `pending` leaves it, enters or leaves its ADR-0091 validity
   * window. Every other input the enumeration reads (memberships, the
   * configured administrators, the ledger, the Default Organization, bans) only
   * moves on a write, so between two of these instants the population a write
   * leaves cannot change. Empty — and the read is the only cost — while no such
   * grant carries a future bound.
   */
  const futureStandingInstants = async (
    op: GuardedOp,
    pending?: PendingStandingWrite,
  ): Promise<number[]> => {
    const grants = await scan(op, USER_PERMISSION_SET, {
      where: { [GRANT_SET_NAME_FIELD]: ADMIN_FULL_ACCESS },
    });
    const windows = pending
      ? [
          ...grants,
          ...grants.map((row) => applyPending(row, pending, USER_PERMISSION_SET))
            .filter((row): row is Record<string, unknown> => row !== undefined),
        ]
      : grants;
    return futureWindowBoundaries(windows, Date.now());
  };

  /**
   * [#41522] Every standing verdict, read again at each later instant
   * ({@link futureStandingInstants}). A write that is legal now because a
   * survivor stands now can still be the write that leaves nobody once the
   * survivor's own window closes, and when that date arrives nothing is
   * written, so nothing is there to refuse. So each door's own population
   * (`standing`: the platform administrators for the grant and ledger halves,
   * every administrator for the rest, as at now) is read at each instant with
   * and without the write, and the write is refused only where it is what
   * empties it: a population that is empty at that instant anyway was not
   * emptied by this write. The write is a simulated `pending` write (the
   * standing halves), or the users it takes away outright (`removed`: the ban
   * and delete halves on `sys_user`).
   *
   * Read at the write, for every instant: bans (one that expires later is
   * still read as standing), the configured platform owners and every other
   * input that only a write moves. And like every verdict of this guard it is
   * a read before the write, with no lock: two writes judged concurrently are
   * each judged without the other.
   */
  const refuseIfStandingEndsLater = async (
    op: GuardedOp,
    standing: AdminStanding,
    write: { pending?: PendingStandingWrite; removed?: ReadonlySet<string> },
  ): Promise<void> => {
    if (!write.pending && (!write.removed || write.removed.size === 0)) return;
    for (const instant of await futureStandingInstants(op, write.pending)) {
      const before = await resolveAdminUserIds(op, undefined, standing, instant);
      if (before.size === 0) continue;
      const unbannedBefore = await resolveUnbannedAdmins(op, before);
      if (unbannedBefore.size === 0) continue;
      let unbannedAfter = unbannedBefore;
      if (write.pending) {
        const after = await resolveAdminUserIds(op, write.pending, standing, instant);
        unbannedAfter = after.size > 0 ? await resolveUnbannedAdmins(op, after) : new Set<string>();
      }
      const survivors = [...unbannedAfter].filter((id) => !write.removed?.has(id));
      if (survivors.length > 0) continue;
      refuseAsOf(op, standing, instant, [...unbannedBefore]);
    }
  };

  /**
   * [#41522] The refusal of {@link refuseIfStandingEndsLater}: it names the
   * date from which nobody is left, who would still stand then without this
   * write, and the remedies that hold at that date.
   */
  const refuseAsOf = (
    op: GuardedOp,
    standing: AdminStanding,
    instant: number,
    wouldStand: readonly string[],
  ): never => {
    const words = OP_WORDS[op];
    const when = new Date(instant).toISOString();
    const platform = standing === 'platform-admins';
    const who = platform ? 'platform administrator' : 'administrator';
    logger?.warn(
      `[LastAdminGuard] refused a ${words.noun} that would leave this system with no unbanned ${who} ` +
        `from ${when} (would otherwise stand: ${wouldStand.join(', ')})`,
    );
    // A set given to an existing user directly must state its end date
    // (plugin-security's `grant-exception-terms.ts`), so the user who stands
    // with none is one created with the set.
    const createHolder =
      `Create another user with the '${ADMIN_FULL_ACCESS}' permission set (a set given in Create User has no end date)`;
    const remedy =
      words.table === METADATA_ACTIVATION
        ? `Declare a platform owner in 'OS_PLATFORM_OWNER_EMAIL' (a verified address) first, then retry.`
        : platform
          ? `${createHolder}, or declare a platform owner in 'OS_PLATFORM_OWNER_EMAIL' ` +
            '(a verified address), first, then retry. A write that sets an end date can also set a later one.'
          : `${createHolder}, or give another user an organization ` +
            `'${MEMBERSHIP_ROLE_OWNER}'/'${MEMBERSHIP_ROLE_ADMIN}' membership, first, then retry.`;
    throw refuse(
      `Refusing this ${words.noun}: from ${when} this system would have no ${who} left who is not ` +
        `already banned. That is when the validity window of an '${ADMIN_FULL_ACCESS}' grant ends or ` +
        'begins, and nothing is written then, so nothing could be refused. Without this ' +
        `${words.noun}, ${wouldStand.map((id) => `'${id}'`).join(', ')} would still stand at that ` +
        'date; with it nobody would' +
        (platform
          ? `, and an organization owner or admin can sign in but cannot assign '${ADMIN_FULL_ACCESS}' ` +
            'or enter Studio'
          : '') +
        ` (${BREAK_GLASS_CITATION}). ${remedy}`,
      words.table,
    );
  };

  /**
   * [#5978] The verdict for the four STANDING halves — the third write shape,
   * where the `sys_user` row is never touched and what is taken away is the
   * thing that MADE the user an administrator.
   *
   * The criterion is the issue's, verbatim: enumerate the administrators, then
   * enumerate them AGAIN over the rows as this write would leave them, and
   * refuse if the second enumeration is empty while the first was not. Both
   * enumerations are the same function, so "who administers this environment"
   * has one implementation and cannot answer the before-question and the
   * after-question differently.
   */
  const enforceStanding = async (
    op: GuardedOp,
    table: string,
    input:
      | { id?: unknown; data?: Record<string, unknown>; options?: { where?: unknown; multi?: unknown } }
      | undefined,
    patch?: Record<string, unknown>,
    inserted?: Record<string, unknown>,
    companions?: readonly PendingStandingWrite[],
  ): Promise<void> => {
    const words = OP_WORDS[op];
    // [ADR-0131 D3] An insert addresses no existing row: its pending write is
    // the row it adds, and no target set is resolved (an id-less, `where`-less
    // resolution would read the whole table).
    const targetIds = (): Promise<Set<string>> =>
      inserted ? Promise.resolve(new Set<string>()) : resolveTargetIds(op, table, input?.id, input?.options, input?.data);
    const pendingOf = (ids: Set<string>): PendingStandingWrite => ({
      table,
      ids,
      ...(patch ? { patch } : {}),
      ...(inserted ? { inserted } : {}),
      ...(companions && companions.length > 0 ? { with: companions } : {}),
    });
    await failClosed(op, async () => {
      const before = await resolveAdminUserIds(op);
      // Same bootstrap exemption the row halves make, with the same #6084
      // qualification: with nobody recognised as an administrator there is no
      // break-glass account to protect — unless the environment got there by
      // being emptied rather than by being new.
      if (before.size === 0) {
        // [ADR-0049] …and unless THIS write is the way back. A write that
        // RESTORES standing can never be the write that takes the last one
        // away, and re-activating a deactivated `admin_full_access` row is
        // exactly the remedy the refusal below prescribes — judged by the same
        // simulation as everything else, so the exemption is a measurement and
        // not a special case for one column. Without it the refusal would be
        // unrecoverable from inside the product: the only fix is an update, and
        // every update would be refused.
        const restoringIds = await targetIds();
        if (restoringIds.size > 0 || inserted) {
          const restored = await resolveAdminUserIds(op, pendingOf(restoringIds));
          if (restored.size > 0) return;
        }
        await refuseIfEmptiedRatherThanFresh(op);
        return;
      }

      const unbannedBefore = await resolveUnbannedAdmins(op, before);
      // Every administrator is already banned — this write cannot take away an
      // ability to sign in that nobody currently has.
      if (unbannedBefore.size === 0) return;

      // Which rows of the standing table this write addresses. For a predicate
      // write this resolves the whole matched set, so the simulation below is
      // exact for bulk writes rather than being refused wholesale.
      const ids = await targetIds();
      if (ids.size === 0 && !inserted) return;

      const after = await resolveAdminUserIds(op, pendingOf(ids));
      // A patch that re-homes standing onto a DIFFERENT user (a `user_id`
      // rewrite) can put someone in `after` who was not in `before`, so the
      // survivors' ban state is re-read rather than intersected with the
      // before-set.
      const unbannedAfter: Set<string> =
        after.size > 0 ? await resolveUnbannedAdmins(op, after) : new Set<string>();

      const losing = [...unbannedBefore].filter((id) => !unbannedAfter.has(id));
      // The write leaves every administrator's standing intact, or somebody can
      // still administer the environment afterwards → not this verdict's case.
      // The first is the common path for the vast majority of membership and
      // grant writes, and it costs no refusal and no surprise.
      if (losing.length === 0 || unbannedAfter.size > 0) {
        // [#33082] …but a ledger write also answers to the PLATFORM-admin
        // population, asked only once this verdict would let it through, so a
        // write that empties every administrator keeps this verdict's refusal.
        // [#40107] So does a grant write: a delete of the last anchoring
        // `admin_full_access` grant, or an edit that stops it counting.
        if (PLATFORM_STANDING_TABLES.has(table)) await refuseIfPlatformStandingEnds(op, pendingOf(ids));
        // [#41522] …and at every later instant some grant's window moves the
        // population at, by the population the table answers to: the
        // platform-administrator one (which the other is a superset of) for
        // the grant and ledger halves.
        await refuseIfStandingEndsLater(
          op,
          PLATFORM_STANDING_TABLES.has(table) ? 'platform-admins' : 'administrators',
          { pending: pendingOf(ids) },
        );
        return;
      }

      logger?.warn(
        `[LastAdminGuard] refused a ${words.noun} on '${table}' that would have left this ` +
          `system with no unbanned administrator (losing: ${losing.join(', ')})`,
      );
      const many = losing.length > 1;
      throw refuse(
        `Refusing this ${words.noun}: it would revoke the administrator standing of ` +
          `${losing.map((id) => `'${id}'`).join(', ')}, ` +
          `${many ? 'who are the last administrators' : 'who is the last administrator'} this ` +
          `system has that ${many ? 'are' : 'is'} not already banned. ` +
          (words.moves
            ? words.moves(many ? 'those accounts' : 'that account')
            : `The '${table}' row is what MAKES ${many ? 'those accounts' : 'that account'} an ` +
              `administrator, so ${words.gerund} it has the same end state as ${words.gerund} ` +
              `${many ? 'the users themselves' : 'the user themselves'}`) +
          `: nobody would be able to ` +
          `administer the system or restore anyone's access (${BREAK_GLASS_CITATION}). ` +
          `${REMEDY} ${standingOrigin(table, words.noun, op)}`,
        words.table,
      );
    });
  };

  const guardBan = async (rawCtx: unknown): Promise<void> => {
    const ctx = (rawCtx ?? {}) as {
      object?: string;
      input?: { id?: unknown; data?: Record<string, unknown>; options?: { where?: unknown; multi?: unknown } };
    };
    if (ctx.object !== SystemObjectName.USER) return;

    const data = (ctx.input?.data ?? {}) as Record<string, unknown>;
    // Only a write that TURNS the ban on is interesting. An unban, an
    // unrelated profile write, or a payload the ADR-0092 strip already emptied
    // of `banned` can never reduce the administrator population.
    if (!('banned' in data) || !isTrueFlag(data.banned)) return;

    await enforce('ban', { ...ctx.input, data });
  };

  const guardDelete = async (rawCtx: unknown): Promise<void> => {
    const ctx = (rawCtx ?? {}) as {
      object?: string;
      input?: { id?: unknown; options?: { where?: unknown; multi?: unknown } };
    };
    if (ctx.object !== SystemObjectName.USER) return;

    // Unlike a ban there is no payload to pre-filter on: EVERY delete of a
    // `sys_user` row removes whatever standing that row had, so every one of
    // them is judged. The population reads are a handful of small indexed
    // queries, and deleting a user is a rare, deliberate operation.
    await enforce('delete', ctx.input);
  };

  /**
   * [#5978] Standing halves. `ctxOf` is the same unwrap the two row halves do;
   * `object` is re-checked here as well as in the registration filter, so a
   * handler can never judge a table it was not written for.
   */
  const ctxOf = (rawCtx: unknown) =>
    (rawCtx ?? {}) as {
      object?: string;
      input?: { id?: unknown; data?: Record<string, unknown>; options?: { where?: unknown; multi?: unknown } };
    };

  const guardMemberUpdate = async (rawCtx: unknown): Promise<void> => {
    const ctx = ctxOf(rawCtx);
    if (ctx.object !== SystemObjectName.MEMBER) return;
    const data = (ctx.input?.data ?? {}) as Record<string, unknown>;
    // The whole downgrade family lands here: better-auth's `updateMemberRole`,
    // an import, a script. It is NOT narrowed to "the caller downgrading
    // themselves" — those write on everyone's behalf, which is exactly the
    // case ADR-0135 D5.2 exists for.
    //
    // A payload touching neither `role` nor `user_id` provably cannot move the
    // enumeration (see MEMBER_STANDING_KEYS), so it costs no reads at all.
    if (!touchesAny(data, MEMBER_STANDING_KEYS)) return;
    await enforceStanding('member-update', SystemObjectName.MEMBER, ctx.input, data);
  };

  const guardMemberDelete = async (rawCtx: unknown): Promise<void> => {
    const ctx = ctxOf(rawCtx);
    if (ctx.object !== SystemObjectName.MEMBER) return;
    // No payload to pre-filter on: removing a membership removes whatever
    // administrative standing it carried, so every one of them is judged.
    await enforceStanding('member-delete', SystemObjectName.MEMBER, ctx.input);
  };

  const guardGrantUpdate = async (rawCtx: unknown): Promise<void> => {
    const ctx = ctxOf(rawCtx);
    if (ctx.object !== USER_PERMISSION_SET) return;
    const data = (ctx.input?.data ?? {}) as Record<string, unknown>;
    // The three ways a grant stops counting without being deleted: re-pointed
    // at another permission set, scoped to an organization, or moved outside
    // its ADR-0091 validity window. All three are just columns, so the
    // simulation reads them back through the same predicates the enumeration
    // already uses rather than special-casing any of them here.
    if (!touchesAny(data, GRANT_STANDING_KEYS)) return;
    await enforceStanding('grant-update', USER_PERMISSION_SET, ctx.input, data);
  };

  const guardGrantDelete = async (rawCtx: unknown): Promise<void> => {
    const ctx = ctxOf(rawCtx);
    if (ctx.object !== USER_PERMISSION_SET) return;
    await enforceStanding('grant-delete', USER_PERMISSION_SET, ctx.input);
  };

  /**
   * [#11663 L2] The FIFTH write shape: an ordinary `sys_user` profile write
   * that moves the row off the deployment's declared administrator list
   * (`email`) or un-verifies it (`email_verified`).
   *
   * Registered beside `guardBan` on the same event and object rather than
   * folded into it, because the two ask different questions of the same table:
   * `guardBan` fires on a payload that turns `banned` ON and nothing else, and
   * a change-of-address is not a ban. A payload touching neither standing key
   * (USER_STANDING_KEYS) provably cannot move the enumeration, so every
   * ordinary profile write — name, avatar, locale, `ai_access` — still costs
   * this guard no reads at all.
   */
  const guardUserStandingUpdate = async (rawCtx: unknown): Promise<void> => {
    const ctx = ctxOf(rawCtx);
    if (ctx.object !== SystemObjectName.USER) return;
    const data = (ctx.input?.data ?? {}) as Record<string, unknown>;
    if (!touchesAny(data, USER_STANDING_KEYS)) return;
    await enforceStanding('user-standing-update', SystemObjectName.USER, ctx.input, data);
  };

  /**
   * [ADR-0131 D3, ADR-0126 §4] The ledger half: a write that switches
   * `admin_full_access` off — an update of its row, an update moving another
   * row onto that pair, or an insert — un-makes every grant-anchored platform
   * administrator, so it is judged like every other standing write, refused
   * when it would leave nobody who can sign in, and also refused when it would
   * leave no platform administrator, the only population that can switch the
   * set back on ({@link refuseIfPlatformStandingEnds}, #33082). A payload
   * touching no standing key ({@link ACTIVATION_LEDGER_STANDING_KEYS}) costs no
   * reads.
   */
  const guardActivationLedgerUpdate = async (rawCtx: unknown): Promise<void> => {
    const ctx = ctxOf(rawCtx);
    if (ctx.object !== METADATA_ACTIVATION) return;
    const data = (ctx.input?.data ?? {}) as Record<string, unknown>;
    if (!touchesAny(data, ACTIVATION_LEDGER_STANDING_KEYS)) return;
    await enforceStanding('activation-update', METADATA_ACTIVATION, ctx.input, data);
  };

  const guardActivationLedgerInsert = async (rawCtx: unknown): Promise<void> => {
    const ctx = ctxOf(rawCtx);
    if (ctx.object !== METADATA_ACTIVATION) return;
    const data = (ctx.input?.data ?? {}) as Record<string, unknown>;
    // Only a row that is OFF can take standing away: absence means active, so
    // an inserted row switched on changes nothing.
    if (!(data.active === false || data.active === 0)) return;
    await enforceStanding('activation-insert', METADATA_ACTIVATION, ctx.input, undefined, data);
  };

  /**
   * [ADR-0131 D5] The organization half: re-slugging or removing the Default
   * Organization moves the anchor off the grant that makes its platform
   * administrator one, so it is judged like every other standing write. A
   * payload touching no standing key ({@link ORGANIZATION_STANDING_KEYS}) costs
   * no reads.
   */
  const guardOrganizationUpdate = async (rawCtx: unknown): Promise<void> => {
    const ctx = ctxOf(rawCtx);
    if (ctx.object !== SystemObjectName.ORGANIZATION) return;
    const data = (ctx.input?.data ?? {}) as Record<string, unknown>;
    if (!touchesAny(data, STANDING_KEYS_BY_TABLE[SystemObjectName.ORGANIZATION]!)) return;
    await enforceStanding('organization-update', SystemObjectName.ORGANIZATION, ctx.input, data);
  };

  /**
   * [ADR-0131 D5] The capture half: a slug changed TO `default` on an
   * organization that is not the Default Organization
   * ({@link refuseDefaultOrganizationSlugCapture}). A payload naming another
   * slug, or none, costs no reads. Fails closed like every half: the rows a
   * predicate write addresses, or the Default Organization itself, that cannot
   * be read refuse the write, with the same 503 read-fault code
   * ({@link readFault}) as {@link failClosed}.
   */
  const guardOrganizationDefaultSlug = async (rawCtx: unknown): Promise<void> => {
    const ctx = ctxOf(rawCtx);
    if (ctx.object !== SystemObjectName.ORGANIZATION) return;
    const data = (ctx.input?.data ?? {}) as Record<string, unknown>;
    if (data.slug !== DEFAULT_ORGANIZATION_SLUG) return;
    try {
      const ids = await resolveTargetIds('organization-update', SystemObjectName.ORGANIZATION, ctx.input?.id, ctx.input?.options, data);
      await refuseDefaultOrganizationSlugCapture(engine, ids, data.slug);
    } catch (err) {
      if (isRefusal(err) || isReadFault(err)) throw err;
      const reason = (err as Error)?.message ?? String(err);
      throw readFault(
        `Refusing this organization update: the organizations it addresses, or the Default Organization, ` +
          `could not be read (${reason}), so whether the slug '${DEFAULT_ORGANIZATION_SLUG}' would make ` +
          'another organization the Default Organization is unknown (ADR-0131 D5). Retry once ' +
          `'${SystemObjectName.ORGANIZATION}' is readable again.`,
        SystemObjectName.ORGANIZATION,
        err,
      );
    }
  };

  const guardOrganizationDelete = async (rawCtx: unknown): Promise<void> => {
    const ctx = ctxOf(rawCtx);
    if (ctx.object !== SystemObjectName.ORGANIZATION) return;
    await enforceStanding('organization-delete', SystemObjectName.ORGANIZATION, ctx.input);
  };

  /**
   * [ADR-0131 D5] The insert half. The Default Organization is the one slugged
   * `default`, else the only one, so ADDING an organization can move it with no
   * grant row touched: a second organization beside a sole one with another
   * slug leaves none, and a new `default`-slugged one takes its place — either
   * way the grant the promotion wrote no longer anchors. Judged like every
   * other standing write, and refused only when it would leave nobody who can
   * sign in and administer; an organization owner or admin, a configured
   * administrator, or a `default`-slugged Default Organization that stays put
   * admits it. ⛔ Not a standing-preservation rule: a platform administrator who
   * also owns an organization keeps that, which the invariant counts, so the
   * insert is admitted and the grant stops anchoring.
   *
   * Under a wall no grant anchors (`anchorOwnerTest`), so no organization row
   * feeds the enumeration and the insert costs no reads. A batch insert is
   * dispatched per row, so each row is judged against the stored rows without
   * its siblings — which reads the anchor as moved no later than the whole
   * batch would.
   */
  const guardOrganizationInsert = async (rawCtx: unknown): Promise<void> => {
    const ctx = ctxOf(rawCtx);
    if (ctx.object !== SystemObjectName.ORGANIZATION) return;
    if (postureEnforcesWall(resolveTenancyPosture())) return;
    const data = (ctx.input?.data ?? {}) as Record<string, unknown>;
    // A payload that names no id yet is still an organization, and owns no grant.
    const inserted = { ...data, id: toId(data.id) ?? INSERTED_ORGANIZATION_ID };
    await enforceStanding('organization-insert', SystemObjectName.ORGANIZATION, ctx.input, undefined, inserted);
  };

  // Priority 20: AFTER the ADR-0092 identity write guard's checks (10), before
  // default-priority hooks (100) spend work on a write this may refuse. The
  // four standing hooks (#5978) and the two activation-ledger hooks (#6084) are
  // registered in exactly the shape the two `sys_user` hooks established — same
  // event names, same priority, same `packageId`, only the `object` filter
  // differs — so the whole invariant binds and unbinds as one package.
  engine.registerHook('beforeUpdate', guardBan, {
    object: SystemObjectName.USER,
    priority: 20,
    packageId,
  });
  engine.registerHook('beforeDelete', guardDelete, {
    object: SystemObjectName.USER,
    priority: 20,
    packageId,
  });
  engine.registerHook('beforeUpdate', guardMemberUpdate, {
    object: SystemObjectName.MEMBER,
    priority: 20,
    packageId,
  });
  engine.registerHook('beforeDelete', guardMemberDelete, {
    object: SystemObjectName.MEMBER,
    priority: 20,
    packageId,
  });
  engine.registerHook('beforeUpdate', guardGrantUpdate, {
    object: USER_PERMISSION_SET,
    priority: 20,
    packageId,
  });
  engine.registerHook('beforeDelete', guardGrantDelete, {
    object: USER_PERMISSION_SET,
    priority: 20,
    packageId,
  });
  engine.registerHook('beforeUpdate', guardUserStandingUpdate, {
    object: SystemObjectName.USER,
    priority: 20,
    packageId,
  });
  engine.registerHook('beforeInsert', guardActivationLedgerInsert, {
    object: METADATA_ACTIVATION,
    priority: 20,
    packageId,
  });
  engine.registerHook('beforeUpdate', guardActivationLedgerUpdate, {
    object: METADATA_ACTIVATION,
    priority: 20,
    packageId,
  });
  engine.registerHook('beforeInsert', guardOrganizationInsert, {
    object: SystemObjectName.ORGANIZATION,
    priority: 20,
    packageId,
  });
  engine.registerHook('beforeUpdate', guardOrganizationUpdate, {
    object: SystemObjectName.ORGANIZATION,
    priority: 20,
    packageId,
  });
  engine.registerHook('beforeUpdate', guardOrganizationDefaultSlug, {
    object: SystemObjectName.ORGANIZATION,
    priority: 20,
    packageId,
  });
  engine.registerHook('beforeDelete', guardOrganizationDelete, {
    object: SystemObjectName.ORGANIZATION,
    priority: 20,
    packageId,
  });

  logger?.info(
    '[LastAdminGuard] last-administrator guard registered on sys_user (ban + delete, and the ' +
      'email/email_verified pair the deployment-config anchor derives from), sys_member and ' +
      'sys_user_permission_set (standing revocation), sys_organization (creating, re-slugging ' +
      'or removing the Default Organization the grant anchor reads, and re-slugging another ' +
      "organization to 'default') and sys_metadata_activation " +
      '(switching admin_full_access off) — ADR-0135 D5.2',
  );

  return {
    // Judged as the request performs it: the organization's members leave with
    // the row. Asked before either write, the membership half must be in the
    // simulation too, or an owner's membership of the very organization being
    // deleted would still read as standing. A read that fails refuses, like
    // every other lookup the guard makes.
    judgeOrganizationDelete: (organizationId: string) =>
      failClosed('organization-delete', async () => {
        const members = await scan('organization-delete', SystemObjectName.MEMBER, {
          where: { organization_id: organizationId },
          fields: ['id'],
        });
        const memberIds = new Set(members.map((row) => toId(row.id)).filter((id): id is string => !!id));
        await enforceStanding('organization-delete', SystemObjectName.ORGANIZATION, { id: organizationId }, undefined, undefined, [
          { table: SystemObjectName.MEMBER, ids: memberIds },
        ]);
      }),
  };
}
