# ADR-0092: Identity-table write guard — engine-enforced `managedBy: 'better-auth'`, with sys_user profile fields as the first whitelist

**Status**: Accepted
- **Date:** 2026-07-10 (proposed) · 2026-07-11 (revised: D2 generalized from a sys_user-only hook to a registry-driven guard over every better-auth-managed object, per review) · 2026-07-11 (accepted) · **2026-09-03 (amended: D5 — self-service edits of the whitelisted columns route through the generic data path; see the D5 Amendment)** · **2026-09-05 (amended: D1 — Tier 1 becomes `{name, image, locale}`, carrying the 2026-09-03 ruling on #14787; see the D1 Amendment)** · **2026-12-22 (amended: D2 — on `sys_user` and `sys_organization`, a field that a package shipped as code adds is a second opening of the guard, and standard permissions decide who writes it; ruling record [`7942120532`](https://github.com/objectstack-ai/objectstack/issues/42783#issuecomment-7942120532) on #42783; see the D2 Amendment)** · **2026-12-23 (noted: D2 Amendment — the start-up question of point 7 is ruled, ruling record [`7950725563`](https://github.com/objectstack-ai/objectstack/issues/42783#issuecomment-7950725563) on #42783, and the guard, the refusals and the start-up are built; D4 — the record pages are ruled, ruling record [`7954957871`](https://github.com/objectstack-ai/objectstack/issues/42792#issuecomment-7954957871) on #42792, and built; see the two notes of that date in the D2 Amendment and the one under D4)** · **2026-12-24 (noted: D2 Amendment — a field that an administrator adds in the interface follows standard permissions, as a developer's field does; ruling record [`8020921410`](https://github.com/objectstack-ai/objectstack/issues/42761#issuecomment-8020921410) on #42761; see the note of that date in the D2 Amendment)** · **2027-01-01 (amended: D2 — the guard lets through the engine's own clear of `sys_invitation.business_unit_id`; ruling record [`8276896495`](https://github.com/objectstack-ai/objectstack/issues/47608#issuecomment-8276896495) on #47608; see the Second D2 Amendment)**
- **Implementation:** #2816 (generic identity write guard — D2/D3/D6) → #2817 (sys_user edit affordance + form field gating — D4, gated on #2816)
- **Deciders:** ObjectStack Protocol Architects
- **Relates to:** [ADR-0010](./0010-metadata-protection-model.md) (identity tables managed by better-auth), [ADR-0049](./0049-no-unenforced-security-properties.md) (no unenforced security properties), [ADR-0068](./0068-unified-user-context-and-built-in-identity-roles.md) (platform-admin gate), [ADR-0069](./0069-enterprise-authentication-hardening.md) (system-managed auth stamps), #2766 / PR #2771 (admin user management + identity import), #2784 (originating RFC)

## TL;DR

`managedBy: 'better-auth'` promises that identity tables are only written through the
better-auth pipeline — but today that promise is enforced by nothing but UI
affordances and default permission sets. `admin_full_access` (wildcard, no RLS) can
raw-write **any column of any identity table** through the generic data API: a user's
`email`, a `sys_member.role`, a `sys_session` row. That is exactly the "declared but
unenforced security property" ADR-0049 prohibits.

At the same time, the one legitimate gap the RFC (#2784) surfaced — an admin cannot
edit a teammate's display name through the standard form — needs a *narrow opening*,
not a bigger lock.

Decision — one mechanism serves both:

- **D1** — classify `sys_user` columns into three tiers; only `name`, `image` and
  `locale` are profile-editable through the generic path.
  ⚠️ **Amended 2026-09-05** — this bullet read "only `name` and `image`" as
  originally accepted; `locale` was admitted to Tier 1 by the maintainer ruling of
  2026-09-03 on #14787. Read the D1 Amendment below.
- **D2** — plugin-auth installs a **generic identity write guard**: engine
  `before{Insert,Update,Delete}` hooks that fail-closed reject **user-context**
  writes to *every* object whose schema declares `managedBy: 'better-auth'`
  (registry-driven, no hardcoded table list). A per-object **update whitelist**
  is the only opening; `sys_user → {name, image, locale}` is its first entry
  (`{name, image}` as originally shipped — see the D1 Amendment). Internal
  writes (better-auth adapter, `isSystem` plugin/system contexts) bypass untouched.
  ⚠️ **Amended 2026-12-22** — on `sys_user` and `sys_organization` the whitelist
  is no longer the only opening: a field that a package shipped as code adds is a
  second one (ruling record
  [`7942120532`](https://github.com/objectstack-ai/objectstack/issues/42783#issuecomment-7942120532)).
  Read the D2 Amendment below.
  ⚠️ **Amended 2027-01-01** — the engine's own clear of
  `sys_invitation.business_unit_id` passes too. Read the Second D2 Amendment below.
- **D3** — one whitelist module; the import upsert's `UPDATE_ALLOWED_FIELDS`
  (PR #2771) becomes a superset-by-construction of the sys_user entry.
- **D4** — only after D2 lands, flip the UI affordance: `userActions: { edit: true }`
  on `sys_user` (create / import / delete stay off). Non-whitelisted fields must
  render non-editable in the standard edit form.
- **D5** — permission sets are unchanged: members / org-admins keep
  `allowEdit: false`; the standard edit path is therefore **platform-admin only**.
  Self-service profile editing stays on better-auth `/update-user`
  (the existing `update_my_profile` action).
  ⚠️ **Amended 2026-09-03** — a member may now edit their OWN row on the generic
  data path, bounded by `member_default`'s explicit `sys_user` entry and the
  `sys_user_self` RLS carve-out. Read the D5 Amendment below before this bullet.
- **D6** — an `afterUpdate` companion hook invalidates the affected user's cached
  session snapshots (secondary storage), keeping better-auth session reads coherent
  without delegating the write itself to `internalAdapter.updateUser`.

Scope note: the *decision* about which fields open up is sys_user-specific (D1);
the *mechanism* (D2) is family-wide by construction. A future "org admins may edit
`sys_organization.name`" is a one-line whitelist registration citing this ADR,
not a new ADR.
⚠️ **Amended 2026-12-22** — that holds for a field the object's owner declares. A
field that a package shipped as code adds to `sys_user` or `sys_organization`
opens with no registration (ruling record
[`7942120532`](https://github.com/objectstack-ai/objectstack/issues/42783#issuecomment-7942120532));
read the D2 Amendment below.

## Context

### Where writes stand after #2766

| Operation | Surface | Pipeline guarantees |
|:---|:---|:---|
| Create user | `/api/v1/auth/admin/create-user`, invite flow, `/admin/import-users` | scrypt hash, credential `sys_account`, `must_change_password` stamp |
| Password | `/admin/set-user-password`, `/change-password`, reset flow | hashing, `password_changed_at`, session revocation |
| Ban / unban / unlock / role | dedicated `/admin/*` endpoints | admin gate (ADR-0068), session invalidation |
| Self profile (`name`, `image`) | better-auth `/update-user` via `update_my_profile` action | session-cache refresh |
| **Admin edits another user's name** | **nothing** — no endpoint, no form | — |
| Import upsert (existing users) | `/admin/import-users` | profile fields only, `UPDATE_ALLOWED_FIELDS = {name, phone_number, role}` |

The one missing cell is small but structurally annoying: fixing a typo in a teammate's
display name requires either a CSV import round-trip or raw SQL. Meanwhile every other
object in the platform offers inline/form editing gated by permissions.

### What the engine actually enforces today

Four findings from the current code shape this decision:

1. **Field-level `readonly` is a UI hint, not a server boundary.**
   `validateRecord` *skips* system/readonly columns rather than rejecting writes to
   them, and only `readonlyWhen` (conditional, state-dependent locks) is stripped
   server-side on update (`engine.ts` B2). Opening `edit` with only `readonly` flags
   would ship exactly the "parsed but unenforced security property" ADR-0049 bans.
2. **The affordance matrix is advisory.** `resolveCrudAffordances` gates toolbar
   buttons; the REST data API for `sys_user` is fully on
   (`apiMethods: ['get','list','create','update','delete']`). The real gate is the
   permission-set layer — and `admin_full_access` passes it with a wildcard.
3. **The hole is family-wide, not sys_user-wide.** Every table in
   `BETTER_AUTH_MANAGED_OBJECTS` (`default-permission-sets.ts` — `sys_user`,
   `sys_account`, `sys_session`, `sys_organization`, `sys_member`, `sys_invitation`,
   `sys_team`, `sys_team_member`, `sys_api_key`, `sys_two_factor`,
   `sys_verification`, …) relies on the same deny-by-permission-set +
   hide-by-affordance combination. A platform admin can raw-insert a `sys_member`
   row (grant themselves org membership), raw-update a `sys_api_key`, or raw-delete
   a `sys_session` — none of which fires the better-auth side effects those tables
   assume. Guarding only `sys_user` would patch one table and leave ten.
4. **better-auth's own writes flow through the ObjectQL engine.** The better-auth
   adapter (`objectql-adapter.ts`) calls `engine.update(...)` with no caller context,
   which means (a) engine hooks *do* fire for better-auth writes — audit already
   captures them — and (b) the guard must distinguish user-context writes from
   internal/system writes, not just "writes to a table".

### Session-cache consistency

ADR-0069 D2 wires the kernel cache service as better-auth `secondaryStorage`, which
caches session (+ user snapshot) entries. better-auth's own update paths keep those
snapshots coherent; a raw engine write to `sys_user` does not. For the D1 whitelist
(`name`, `image`) staleness is cosmetic, but "cosmetic until someone widens the
whitelist" is how drift ships — coherence is handled explicitly (D6).

## Decisions

### D1 — sys_user field tiers

*(Tier 1 as amended 2026-09-05 — see the D1 Amendment below. This list is rewritten
in place rather than kept verbatim-plus-note, unlike D5: it is the set the D2 guard
is read against, and a reader who took the pre-amendment list as current would
delete an enforced member in good faith. The superseded wording is quoted inside
the Amendment so nothing is lost.)*

**Tier 1: profile-editable** (standard form / data API, guarded by D2):

- `name` — display name. No auth semantics (`displayNameField`, not a login key).
- `image` — avatar URL. No auth semantics.
- `locale` — preferred BCP-47 language tag. No auth semantics: not a login key, not
  authorization state, and better-auth is oblivious to it. Admitted 2026-09-03 by
  maintainer ruling on #14787; shape-checked at the write by the column's own
  `locale_bcp47_shape` rule. See the D1 Amendment.

**Tier 2: admin-surface-only** — legitimate admin writes exist, but each has a
dedicated surface with its own semantics; the generic form must not become a second
door:

- `role`, `banned`, `ban_reason`, `ban_expires` — authorization state; dedicated
  endpoints revoke sessions / apply gates as side effects.
- `phone_number` — a **login identifier** (unique index, sign-in key when the
  phoneNumber plugin is on). Import may upsert it (bulk identity onboarding is that
  surface's purpose); a form edit silently re-keying sign-in is not acceptable.
  If phone editing is later wanted, it needs a verification flow, not a text input.
- `manager_id` — org-chart data, but it drives the `own_and_reports` hierarchy RLS
  scope (ADR-0057): writing it changes *who can read whose records*. Excluded from
  the profile tier; org-structure maintenance is its own surface (future issue if
  demand materialises).
- `primary_business_unit_id` — denormalised projection maintained by plugin-sharing;
  never hand-edited (already documented on the field).
- `ai_access` — a licensed-seat grant, capped by the enterprise AiSeatPlugin; must
  keep flowing through its enforcement path.

**Tier 3: never-direct** — no generic write under any actor:

- `email`, `email_verified` — login identity; changes require the better-auth
  change-email verification flow.
- `two_factor_enabled` and all credential-adjacent state — owned by better-auth
  plugins.
- All system-managed stamps: `password_changed_at`, `must_change_password`,
  `locked_until`, `failed_login_count`, `mfa_required_at`, `last_login_at`,
  `last_login_ip`, `source`, `id`, `created_at`, `updated_at`.

> **D1 Amendment (2026-09-05, #14951)** — carrying the maintainer ruling of
> 2026-09-03 on #14787 (option B, adopted verbatim 「同意」). The *vehicle* was itself
> ruled on #14951: amend ADR-0092 in place, no superseding ADR.
>
> **1 — Tier 1 is `{name, image, locale}`.** The list above is the amended one; as
> accepted 2026-07-11 it read "`name` — display name … `image` — avatar URL" and
> nothing else. The enforced constant
> `packages/plugins/plugin-auth/src/sys-user-writable-fields.ts#SYS_USER_PROFILE_EDIT_FIELDS`
> has held three members since that ruling shipped. This ADR — not the constant — was the record
> out of date, and Prime Directive #13 is why that is not a cosmetic gap: an
> accepted ADR binds until it says otherwise, so a reader reaching the old table
> first would read the third field as drift to be corrected. That is backwards, and
> it is the condition under which a later PR "restores" the old behaviour in good
> faith.
>
> **2 — `locale` qualifies on D1's own test, unchanged.** It has no auth semantics:
> not a login key (unlike `phone_number`, Tier 2), not authorization state (unlike
> `role` and the ban columns, Tier 2), not credential-adjacent (Tier 3). better-auth
> is oblivious to it — neither one of its own user fields nor a declared
> `additionalFields` entry, the latter deliberately, because declaring it there
> would make `getSession` SELECT a column an environment that has not run
> schema-sync does not have. That is exactly the argument that put `name` and
> `image` in Tier 1, applied to a third column without weakening it.
>
> **3 — D6's mirror set deliberately did NOT widen, and the two sets are no longer
> the same set.** Tier 1 and the session-snapshot mirror coincided only while the
> whitelist happened to match better-auth's user model. They no longer do:
> `packages/plugins/plugin-auth/src/identity-write-guard.ts#SESSION_SNAPSHOT_MIRRORED_FIELDS`
> holds `{name, image}` and is a separately named constant for that reason. Mirroring `locale` would
> manufacture an incoherence rather than repair one — see the D6 amendment note.
>
> **4 — D5 is unchanged by this amendment, and is restated because it is where
> readers go next.** Two independent answers from two layers: the **whitelist
> decides which columns** any permitted actor may touch (D2's guard), and
> **permission sets decide who** may update at all (D5). Widening Tier 1 does not
> widen who; widening a permission set does not widen which columns.
> ⚠️ **Amended 2026-12-22** — "the whitelist decides which columns" holds for the
> fields the owner declares. A field that a package shipped as code adds to
> `sys_user` or `sys_organization` passes the guard with no whitelist entry
> (ruling record
> [`7942120532`](https://github.com/objectstack-ai/objectstack/issues/42783#issuecomment-7942120532));
> read the D2 Amendment.
>
> ⚠️ **On member self-service, read the D5 Amendment rather than this paragraph.**
> The #14787 ruling that admitted `locale` opened *columns*, not *principals*; it
> did not decide whether an ordinary member reaches their own row. That question
> was taken separately by the 2026-09-03 ruling on #14959 (decision batch #22,
> verbatim 「同意」) and is already recorded below as the D5 Amendment:
> `member_default` now names `sys_user` explicitly with `allowEdit: true`,
> row-scoped to the caller by the `sys_user_self` RLS carve-out. Anything past that
> one row — an org admin editing a colleague's profile — **remains open**:
> `sys_user_org_members` stays `select`-only precisely so it cannot compose into
> that write, and no ruling has taken it. This amendment does not take it either.

### D2 — A generic, registry-driven identity write guard

`plugin-auth` registers (at `kernel:ready`, same pattern as the existing SCIM
provenance hook) `beforeInsert` / `beforeUpdate` / `beforeDelete` hooks that apply to
**every object whose registered schema declares `managedBy: 'better-auth'`** — the
guard reads the flag from the schema registry at evaluation time; there is no
hardcoded table list to drift from the schemas (the `BETTER_AUTH_MANAGED_OBJECTS`
array in `default-permission-sets.ts` remains what it is today: the permission-set
seed, mirroring the same flag).

Behaviour:

- **Applies to user-context writes only**: when the operation context carries a real
  user and is not `isSystem`. Internal writes — the better-auth adapter (no
  context), plugin system writes (`SYSTEM_CTX`), import's engine calls — bypass the
  guard unchanged. This is what keeps sign-in stamps, ban endpoints, org lifecycle
  and the import path working.
- **Default-deny**: a user-context insert or delete on a managed table, or an update
  to a managed table with no registered whitelist, is rejected with a
  `FORBIDDEN`-class error naming the dedicated surface (the error message should
  point at "use the Invite / Create User / better-auth API", not just say no).
  ⚠️ **Amended 2027-01-01** — except the engine's own clear of
  `sys_invitation.business_unit_id`. Read the Second D2 Amendment below.
- **Per-object update whitelist is the only opening**: plugin-auth exposes a small
  registry — `registerManagedUpdateWhitelist(object, fields)` — consulted by the
  `beforeUpdate` guard. Non-whitelisted keys are stripped; if the payload becomes
  empty the hook throws (loud failure, not a silent no-op). First and only entry
  shipped by this ADR: `sys_user → SYS_USER_PROFILE_EDIT_FIELDS` (D1 Tier 1 —
  `{name, image, locale}` since the 2026-09-05 amendment, `{name, image}` as
  originally shipped). Still the only entry: what the amendment widened is that
  entry's field set, not the number of registered objects.
  Unknown/new columns are non-whitelisted by construction — adding a field to any
  identity table never silently opens it.
  ⚠️ **Amended 2026-12-22** (ruling record
  [`7942120532`](https://github.com/objectstack-ai/objectstack/issues/42783#issuecomment-7942120532))
  — on `sys_user` and `sys_organization`, two sentences of this bullet no longer
  hold for a field that a package shipped as code adds: "is the only opening", and
  "adding a field to any identity table never silently opens it". Read the D2
  Amendment below. "Still the only entry" has not held since ADR-0105 D7 either:
  the registry also holds `sys_organization` and `sys_api_key`
  (`packages/plugins/plugin-auth/src/managed-extension-fields.ts#MANAGED_EXTENSION_EDITABLE_FIELDS`).
  ⚠️ **Amended 2027-01-01** — "is the only opening" no longer holds for the
  engine's own clear of `sys_invitation.business_unit_id` either. Read the
  Second D2 Amendment below.
- **Covers both update shapes**: single-id updates and `options.multi` bulk updates
  run through the same `beforeUpdate` event; the filter applies to the payload in
  both cases.
- Self-vs-other is *not* distinguished here: permission sets already decide who may
  update at all (D5); the guard decides *which columns* any permitted actor may
  touch.

Why a guard hook and not the alternatives:

- **Not UI `readonly` / affordances only** — findings #1–#2; ADR-0049 prohibits it.
- **Not per-table bespoke hooks** — finding #3: the hole is the family, and eleven
  copies of one guard is how the twelfth table ships unguarded. The flag already
  exists on every schema; enforcement should key off the same single source
  (Prime Directive: one contract, not N dialects).
- **Not full delegation to `internalAdapter.updateUser`** — the adapter itself writes
  through `engine.update`, so a guard that re-enters better-auth would recurse
  through the very pipeline it guards; it also couples the data path to better-auth
  API stability for zero gain, since the whitelisted columns have no auth-side
  effects. Delegation remains the right answer for anything credential-shaped —
  which is why those stay on dedicated endpoints (Tier 2/3), not in the whitelist.
- **Not a new `/admin/update-profile` endpoint** — it would fix the one missing cell
  but keep `sys_user` off the standard UI path (the very inconsistency the RFC is
  about), add a bespoke audit surface, and leave the family-wide raw-write hole
  open.

Trade-off accepted: `admin_full_access`'s "rescue data directly" capability on
identity tables goes away at the HTTP data API. Rescue now requires system context
(server-side script / CLI), which is deliberate hardening — the rows in question are
exactly the ones raw rescue is most dangerous for, and every legitimate admin
operation has (or should get) a dedicated endpoint that runs the real pipeline.

> **D2 Amendment (2026-12-22, #42786)** — carrying ruling record
> [`7942120532`](https://github.com/objectstack-ai/objectstack/issues/42783#issuecomment-7942120532)
> on #42783. **It declares; nothing below is built yet.** The guard opens with
> #42790, and the refusals of point 7 are built in #42788. Until then
> `packages/plugins/plugin-auth/src/identity-write-guard.ts#guardUpdate` strips a
> developer's field from every user-context write, as it does today.
>
> **Note (2026-12-23, #43993) — built since.** The paragraph above describes
> 2026-12-22. The guard is open since #42790 (PR #43286), so `guardUpdate` no
> longer strips a developer's field on `sys_user` and `sys_organization`. The
> refusals of point 7 and the start-up are built in #42788 (PRs #43099 and
> #43626); read the note under point 7.
>
> **1 — A second opening, on two objects.** On `sys_user` and `sys_organization`
> the guard passes, on a user-context update, a field that a package shipped as
> code adds through `objectExtensions` (ADR-0029 D3 and D4) and that the object's
> owner does not declare. Any package shipped as code may add one; there is no
> list of admitted packages. Maintainer, verbatim: 「开发人员定制就不应该限制软件包」.
> On every other managed object, `sys_member` included, the whitelist stays the
> only opening. (⚠️ Amended 2027-01-01: on `sys_invitation`, the engine's own
> clear of `business_unit_id` passes too. Read the Second D2 Amendment below.)
>
> **2 — Standard permissions decide who writes it.** The question put:
> 「开发人员给「用户」「组织」加的字段，谁可以填？」, with 「平台管理员填，本人只读」
> recommended. The maintainer's answer, verbatim:
> 「为什么不按照标准的权限控制？这个是需要单独限制吗」. The answer is a question. It is
> read here as: standard permissions decide, and no separate rule is added. So
> object permission, row scope and field permission decide, as on any object, and
> no rule reserves these fields to administrators. That reading is the seat's; the
> maintainer's approval of the pull request that lands this amendment confirms it.
>
> **3 — What that means by default.** A field that no permission set names follows
> the object grant: whoever may edit the row may edit the field
> (`packages/plugins/plugin-security/src/permission-evaluator.ts#getFieldPermissions`
> merges only the entries that name it). With the sets the platform ships, read at
> `origin/main` `7f47c106`
> (`packages/plugins/plugin-security/src/objects/default-permission-sets.ts`):
>
> - **On a user.** `member_default` and `external_default` grant edit on
>   `sys_user`, narrowed to the caller's own row by `sys_user_self`;
>   `admin_full_access` grants it on every row. **So a person can change a
>   developer's field on their own user row** (an employee can change their own
>   employee number), and a platform administrator can change it on anyone's.
>   `organization_admin` grants no edit on the table, so an organization
>   administrator reaches their own row only, as a member does.
> - **On an organization.** Only `admin_full_access` grants edit on
>   `sys_organization`, so a platform administrator writes the field.
>
> This is the consequence of today's sets, not a rule of this amendment: a set
> that grants edit moves it.
>
> **4 — What a developer ships to lock a field.** One of two things.
>
> - **`readonly: true` on the field.** A user-context write does not change it, an
>   administrator's included; system-context code does
>   (`packages/objectql/src/engine-update.ts#staticReadonlyStripRuns`; Context
>   finding 1 describes the engine before that strip). It holds from the first
>   boot.
> - **Field permissions, in two halves**, the pattern the platform uses for its own
>   `Admin` field group
>   (`packages/plugins/plugin-security/src/objects/default-permission-sets.ts#identityAdminFieldSecurity`).
>   Field votes merge most-permissively across the sets a caller holds, so: a set
>   that the locked-out people hold names the field `editable: false`, and a set
>   that the administrators hold names it `editable: true`. `admin_full_access`
>   names none of a developer's fields, and an administrator holds the first set
>   too, so the first half alone locks administrators out as well.
>
> **5 — When that lock is in force.** A permission set does nothing until someone
> holds it:
>
> - the first `isDefault` set of the served app is held by every signed-in member
>   from boot
>   (`packages/plugins/plugin-security/src/app-default-permission-set.ts#appSecurityPluginOptions`);
> - an `isDefault` set that any other package ships is a suggestion, held by nobody
>   until a holder of `manage_metadata` accepts it
>   (`packages/plugins/plugin-security/src/suggested-audience-bindings.ts#confirmAudienceBindingSuggestion`),
>   or the host names it in the security plugin's `acceptedDefaultPermissionSets`
>   option;
> - any other set is held only through a position or a grant that an administrator
>   assigns.
>
> **So a package installed into a running deployment does not lock its field on
> the day it is installed.** Until an administrator accepts or assigns its sets,
> point 3 applies. External members hold none of the sets bound to everyone
> (`packages/core/src/security/resolve-authz-context.ts#holdsExternalIdentity`), so
> a field-permission lock reaches them only through a set granted to them.
>
> **6 — One row per person.** A person has one `sys_user` row, whatever
> organizations they belong to, so a value on it is the same in all of them.
> [ADR-0105](./0105-group-tenancy-posture-and-first-class-org-scope.md) D7 names
> `sys_member` as the home of a per-organization fact, and this amendment does not
> open `sys_member`.
>
> **7 — What is refused, whoever ships it.** An extension setting that would stop
> a person from being created is refused from the start, with no warning release.
> The question put: 「开发人员加的字段会让所有人都无法注册时，怎么处理？」; the
> maintainer's answer, verbatim: 「应该直接拒绝啊」. The question spoke of sign-up.
> Card #42788 reads the answer for every object the auth library manages, so a
> setting that would stop an organization from being created is refused as well;
> and it asks ADR-0146 D10's rule of a package shipped as code, so an owner's
> field redeclared beyond its display properties is refused too. Those two are
> the card's reading, not sentences of the ruling. The refused shapes and the
> doors are #42788's. What boot does for an app already running with a refused
> field is open with the maintainer, and is settled on #42788.
>
> **Note (2026-12-23, #43993) — the start-up question is ruled, and built.** The
> question put: 「已经在运行的应用带有这种字段，升级后启动时怎么处理？」; the
> maintainer's answer, verbatim: 「保留字段，只停用出问题的设置」 (a tap on a decision
> card, 2026-12-22T12:22Z; ruling record
> [`7950725563`](https://github.com/objectstack-ai/objectstack/issues/42783#issuecomment-7950725563)
> on #42783). As PR #43626 builds it
> (`packages/objectql/src/extension-sign-up-boot.ts#ExtensionSignUpBoot`):
>
> - The server always starts.
> - A refused field that has a column keeps its data and its pages. Only what
>   would stop every sign-up is ignored: the setting, or a unique index over
>   the object's own fields, or a rule that refuses every new row, with an
>   error line on every start until the package is fixed.
> - A refused field with no column yet is not loaded (the decision card's
>   recommendation: 「新安装的应用不受影响，仍然直接拒绝。」). In three cases it is
>   loaded, and only the setting is ignored, as for a field that has a column:
>   - a `beforeInsert` hook other than the platform's own runs for the object;
>   - the driver cannot list columns;
>   - its package registers after the engine's `start()`, as one that the
>     install ledger brings back at `kernel:ready` does: it passed the install
>     door or ran before.
> - A setting or a rule that may stop only some people is kept, with a warning.
>
> The build's reading, not sentences of the ruling: the three exceptions; keeping
> what may stop only some people; trying the row an email sign-up writes, to
> find a rule that refuses everyone; and whether `unique` or the default is
> ignored on a field that has both. The tables are in "Fields on the sign-in
> tables" of
> [`content/docs/data-modeling/object-extensions.mdx`](../../content/docs/data-modeling/object-extensions.mdx).
>
> **8 — What does not move.** Every field the owner declares stays exactly as it
> is: D1's tiers, the registered whitelists, the dedicated surfaces. A
> user-context insert or delete on these tables stays refused. A developer's
> field keeps a plain name. `__c` is the customer's layer
> ([ADR-0146](./0146-studio-designs-setup-administers-one-editor-per-item-paired-customize-package.md)
> D10), and its stage comes after this one: nothing here opens the guard for a
> field a stored `object_extension` row adds, and for a field a customer adds in
> the interface the earlier answer stands (question 5 of ruling record
> [`7932468829`](https://github.com/objectstack-ai/objectstack/issues/42783#issuecomment-7932468829):
> administrators write, the person reads their own).
>
> **Note (2026-12-24, #42763) — a field added in the interface.** Carrying
> ruling records
> [`8013899317`](https://github.com/objectstack-ai/objectstack/issues/42761#issuecomment-8013899317)
> and
> [`8020921410`](https://github.com/objectstack-ai/objectstack/issues/42761#issuecomment-8020921410)
> on #42761. It declares; nothing below is built yet. The stage that point 8
> says "comes after this one" starts, and the earlier answer that point 8
> quotes is changed. A field that an administrator adds in the interface to
> `sys_user` or `sys_organization`
> ([ADR-0146](./0146-studio-designs-setup-administers-one-editor-per-item-paired-customize-package.md)
> D3 and D10, amended 2026-12-24) is treated as a developer's field is:
> standard permissions decide who reads and who writes it, and points 3 to 7
> apply as written. The guard keeps its value as it keeps a developer's (card
> #44451), and the judge of point 7 is also asked when the item is saved,
> published or restored.

> **Second D2 Amendment (2027-01-01, #47608)** — carrying ruling record
> [`8276896495`](https://github.com/objectstack-ai/objectstack/issues/47608#issuecomment-8276896495)
> on #47608. The question put: 「确认:删除部门时,系统可以清掉已失效邀请里的部门吗?(#47608)」;
> the maintainer's answer, verbatim: 「可以,只开这一处」. When a person deletes a
> business unit, the guard lets through the engine's own clear of
> `sys_invitation.business_unit_id`, so an invitation that is no longer open does
> not keep the unit. Nothing else opens: `sys_user.primary_business_unit_id` stays
> refused, and so does every write of an invitation by a person or an app. A
> pending invitation that has not expired still refuses the delete of its unit.
>
> Built in PR #47630
> (`packages/plugins/plugin-auth/src/identity-write-guard.ts#ENGINE_CLEARED_LOOKUPS`).
> Two of the refusals named above are plugin-security's, not the guard's: an
> app's write as the system
> (`packages/plugins/plugin-security/src/flow-system-identity-write-refusal.ts`)
> and the delete of a unit that a pending invitation names
> (`packages/plugins/plugin-security/src/business-unit-pending-invitation-delete-refusal.ts`).

### D3 — One whitelist module, import re-uses it

New module in `plugin-auth` (e.g. `sys-user-writable-fields.ts`):

```ts
/** Tier 1 — standard form / data-API editable (D2 guard whitelist). */
export const SYS_USER_PROFILE_EDIT_FIELDS = new Set(['name', 'image']);

/** Import-upsert may additionally touch these (admin bulk-identity surface). */
export const SYS_USER_IMPORT_UPDATE_FIELDS = new Set([
  ...SYS_USER_PROFILE_EDIT_FIELDS, 'phone_number', 'role',
]);
```

⚠️ **As amended 2026-09-05:** the sketch above is the 2026-07-10 design text and is
left verbatim; the shipped `SYS_USER_PROFILE_EDIT_FIELDS` holds
`{name, image, locale}`. D1's tier list is the current statement of the set — do
not read the illustrative `new Set(['name', 'image'])` above as the live value.

`admin-import-users.ts` replaces its private `UPDATE_ALLOWED_FIELDS` with
`SYS_USER_IMPORT_UPDATE_FIELDS`. The relationship is subset-by-construction
(a spread, not two hand-maintained lists), which is the actual anti-drift property
the RFC asked for — the two surfaces intentionally differ (import may set `role` /
`phone_number`; the form may not), so "the same set" would be wrong; "one file, one
derivation" is right. (Import runs under `SYSTEM_CTX`, so it passes the D2 guard by
context, not by whitelist — its field discipline stays its own responsibility,
enforced by this shared constant.)

### D4 — Affordance flip, after enforcement exists

Once D2 is merged and tested, `sys_user` gains:

```ts
userActions: { edit: true },   // create / import / delete stay bucket-default (off)
```

`managedBy: 'better-auth'` stays — it remains true (drives the D2 guard, permission-
set defaults, system-field injection skip, docs) — the per-flag override is exactly
what `userActions` exists for.

Form rendering: every non-Tier-1 field must render non-editable in the standard edit
form. Most Tier 2/3 columns already carry `readonly: true`; the remainder (`email`,
`email_verified`, `two_factor_enabled`, `role`, `banned`, `ban_reason`, `ban_expires`,
`ai_access`) need field-level treatment at implementation time. Constraint for the
implementer: `email` / `role` are referenced as action `params` (`create_user`,
`invite_user`, `set_user_role`) — verify that flipping `readonly` on the field does
not disable those param inputs before choosing between `readonly: true` and a
form-level exclusion. Sequencing is a hard rule either way: **affordance ships in the
same or a later release as the guard, never earlier** (ADR-0049). No other identity
table changes its affordances in this ADR.

⚠️ **2026-12-22** — "every non-Tier-1 field must render non-editable" was written
when the guard stripped every such field. The D2 Amendment (ruling record
[`7942120532`](https://github.com/objectstack-ai/objectstack/issues/42783#issuecomment-7942120532))
lets standard permissions decide who writes a field that a package shipped as
code adds. How the form draws such a field is not ruled; card #42792 carries the
pages.

> **Note (2026-12-23, #43993) — the pages are ruled, and built.** The question
> put: 「用户页和组织页要不要换成平台默认页,让开发人员加的字段显示出来?(更正后的卡)」;
> the maintainer's answer, verbatim: 「保留两页，只补上新字段」 (a tap on a decision
> card, 2026-12-22T14:01Z; ruling record
> [`7954957871`](https://github.com/objectstack-ai/objectstack/issues/42792#issuecomment-7954957871)
> on #42792). So the two hand-written pages stay, the platform's default page
> does not replace them, and each gains only the fields a package adds
> (`packages/platform-objects/src/pages/own-fields.ts#detailsWithAddedFields`).
> The user page draws them in its Details tab, after its own sections (PR
> #43466). The organization page draws them in a block above its tabs, which
> takes no space when no package adds a field (PR #43397). Neither pull request
> changes the edit form. Card #42792 is closed.

### D5 — Who can edit whom: unchanged permission topology

*(As amended 2026-09-03 — see the Amendment below for what changed and why. The
original text is kept verbatim, because the Amendment is only readable against
it and because two of the three bullets still hold.)*

- `member_default` / `viewer_readonly` / `organization_admin`: `allowEdit: false` on
  identity tables stays. Nothing about this ADR widens *who* may write.
- Platform admins (`admin_full_access`) become the only principals whose standard-form
  edits reach the guard — and they were already past the permission layer today.
- Self-service stays on better-auth `/update-user` (`update_my_profile` action):
  it already handles `name` / `image`, refreshes the session cache natively, and
  works for non-admin users, whom the permission layer (correctly) keeps away from
  the CRUD path. We do not build an RLS "self-row edit" carve-out for CRUD — one
  self-service door is enough, and better-auth's is strictly better.

If org-admin-scoped profile editing is wanted later ("org admin fixes a member's
name"), that is a permission-set + RLS decision (`sys_user_org_members` is currently
`select`-only) layered on top of the same guard — a follow-up, not this ADR.

> **Amendment (2026-09-03, #14959 — maintainer ruling, decision batch #22,
> verbatim 「同意」).** A rank-and-file member **may** edit their own `sys_user`
> row on the generic data path. The third bullet above no longer holds: an RLS
> self-row EDIT carve-out for CRUD is exactly what this amendment builds, and
> better-auth's door is no longer strictly better — it cannot carry every
> whitelisted column.
>
> **What forced it.** The 2026-07-11 text rests on a premise that a later ruling
> retired: that better-auth `/update-user` can carry everything Tier 1 holds. It
> could, while Tier 1 was `{name, image}`. The 2026-09-03 ruling on #14787
> admitted `locale`, and `locale` is deliberately **not** a better-auth
> `additionalFields` entry — declaring it there would make `getSession` SELECT a
> column an environment that has not run schema-sync does not have (#13881
> measured this; it is the same hazard the `ai_access` note in `auth-manager.ts`
> records). So `/update-user` cannot post the column, and with `member_default`
> denying `allowEdit` the generic path could not either. The column shipped
> reachable by platform admins alone — a *user-stated* preference (#14788 ruled
> the stored value outranks `Accept-Language` precisely because it is the user's
> own statement) that the user could not state. That is ADR-0049's
> declared-but-not-enforceable shape one step removed, and it is why leaving it
> admin-only was rejected rather than deferred.
>
> **What the amendment decides.** Self-service edits of the D1 Tier-1 columns
> route through the **generic data path**, bounded on the two axes that already
> exist and in the shape `sys_api_key` has shipped since #8053:
>
> - **which rows** — `member_default` gains an explicit `sys_user` entry
>   (`allowRead` / `allowEdit` true, create / delete **false**), and its
>   `sys_user_self` policy (`id == current_user.id`) widens from `select` to
>   `all` so it reaches the by-id write pre-image check. `sys_user_org_members`
>   stays `select`-only: RLS policies OR-combine, so widening the org-peer
>   *visibility* scope would compose `id == me OR id IN <every user in my org>`
>   and hand every member their colleagues' profile rows. The org-admin
>   follow-up named at the end of the original D5 text is therefore still open,
>   and still a separate decision.
> - **which columns** — unchanged. D2's guard keeps bounding a user-context
>   update to the registered whitelist, so widening *who* does not widen *what*.
>   The shape rules on the columns refuse a malformed value identically on every
>   path, which is the property that made this the small decision rather than
>   the large one.
>   ⚠️ **Amended 2026-12-22** — "the registered whitelist" bounds the fields the
>   owner declares. A field that a package shipped as code adds passes the guard
>   too, so a member can write one on their own row unless it is locked (ruling
>   record
>   [`7942120532`](https://github.com/objectstack-ai/objectstack/issues/42783#issuecomment-7942120532));
>   read the D2 Amendment.
>
> `name` and `image` therefore become editable on the generic path too, not only
> through `/update-user`. That is the real cost of the amendment and it is
> accepted deliberately: **D6** already mirrors better-auth's
> `refreshUserSessions` for exactly those columns, so the session-cache
> coherence the original bullet bought by routing through `/update-user` is
> bought here by the companion hook instead. (`locale` is correctly *excluded*
> from that mirror — better-auth carries no such field on its user model, so
> there is no stale cached copy to repair and merging one would manufacture an
> incoherence rather than fix one.) Both doors stay open; neither is retired.
>
> **Rejected in the same ruling**, recorded so they are not re-proposed:
> a dedicated endpoint (`POST /api/v1/me/locale`, or extending
> `update_my_profile`) writing under system context — the "second stamping
> route" that #14787's own ruling rejected one level up, and the position where
> a shape check is most easily skipped; and `locale` as a better-auth
> `additionalFields` entry, refused on #13881's measurement above.
>
> **Not amended by this, and since reconciled:** when this amendment was written
> D1's tier *table* still listed two Tier-1 members while the enforced whitelist
> constant held three. #14951 closed that gap on 2026-09-05 — the table now holds
> `{name, image, locale}` too. See the D1 Amendment.

### D6 — Session-cache invalidation companion hook

An `afterUpdate` hook (same registration site, `object: 'sys_user'`) invalidates the
affected user's cached session entries in secondary storage when a user-context write
changed a Tier-1 field. Implementation detail delegated to the auth manager (it owns
the storage keys); the hook only reports "user X changed". No-op when secondary
storage isn't wired (single-node memory cache TTLs it out).

> **D6 note (2026-12-14).** On the platform the hook is now always the no-op arm:
> sessions live in the database only, and the host `secondaryStorage` option it
> refreshed is retired and refused at boot (maintainer decision-card answer 2026-12-13 (04:36–04:43Z) in the security seat's project thread, option C4;
> `packages/plugins/plugin-auth/src/host-session-cache-retired.ts`). `AuthPlugin` passes
> the guard no storage. The hook and its option stay for a caller that registers the
> guard itself; no decision here moves. The **Session-cache consistency** paragraph
> under Context, which describes the kernel cache wired as better-auth
> `secondaryStorage`, records the composition before this ruling and no longer holds.

> **D6 Amendment note (2026-09-05, #14951).** The mirror set and D1's Tier-1
> whitelist are **no longer the same set**, and the divergence is deliberate rather
> than a deferral. D6 mirrors the columns better-auth itself keeps in its cached
> `{session, user}` snapshots —
> `packages/plugins/plugin-auth/src/identity-write-guard.ts#SESSION_SNAPSHOT_MIRRORED_FIELDS`,
> which holds `{name, image}`. Tier 1 holds `{name, image, locale}`. `locale` is excluded on
> purpose: better-auth carries no such field on its user model, so there is no
> stale cached copy to repair, and merging one would MANUFACTURE an incoherence —
> a `user.locale` key present only on sessions that happen to be cached, appearing
> only after a profile edit and differing per session between two callers of the
> same endpoint. The Context note above — "for the D1 whitelist (`name`, `image`)
> staleness is cosmetic, but 'cosmetic until someone widens the whitelist' is how
> drift ships" — is **answered here rather than rewritten**: the whitelist was
> widened, and D6 correctly did not follow.
>
> ⚠️ Widening Tier 1 again does not widen this set. Add a column to the mirror only
> when better-auth actually carries it on its user model (its own field, or a
> declared `additionalFields` entry), and then only under the name better-auth
> uses — a snake_case ObjectStack column whose better-auth spelling is camelCase
> needs a translation, not an entry.

### Audit (RFC evaluation item 4 — no decision needed)

Nothing to build: plugin-audit already registers engine-wide `beforeUpdate` (previous
snapshot) + `afterUpdate` (audit_log write) hooks, so guarded profile edits are
captured with field-level before/after — *better* than the dedicated endpoints, whose
audit trail is bespoke. Guard rejections surface as errors on an audited path. This
asymmetry is an argument for the hook mechanism, not against it.

## Alternatives considered

| Alternative | Verdict |
|:---|:---|
| Status quo + dedicated `/admin/update-profile` endpoint | Fixes the gap, keeps the UI inconsistency, adds bespoke audit, leaves the family-wide raw-write hole. Rejected. |
| `userActions.edit: true` + field `readonly` flags only | UI-only boundary; server accepts any column from any permitted actor. Prohibited by ADR-0049. Rejected. |
| sys_user-only guard hook (first draft of this ADR) | Sound for the RFC's cell, but patches one of eleven tables and invites per-table copies. Superseded by the registry-driven guard. |
| Delegate profile writes to `internalAdapter.updateUser` inside the hook | Re-entrancy (adapter writes back through the engine), better-auth API coupling, no benefit for columns with no auth side effects. Rejected; D6 covers the one real coherence concern. |
| Widen whitelist to `phone_number` / `manager_id` now | Login-identifier re-keying without verification; silent RLS-scope changes. Deferred behind dedicated flows. |

## Risks

- **Default-deny breaks an unknown legitimate user-context write path.** The
  permission layer already denies non-admins, so the exposed surface is
  platform-admin flows only; implementation must grep call sites and run the full
  suite + dogfood pass before merge. Any legitimate path found is either switched to
  system context (if it's really an internal write) or given a dedicated endpoint —
  not whitelisted reflexively.
- **Whitelist too narrow** → admins fall back to import/SQL for excluded fields.
  Acceptable: widening is a one-line, reviewed change against a named tier list.
- **Guard bypass via system context** — any code path that stamps `isSystem` writes
  freely. That is today's status quo for *all* plugin writes and is required for
  better-auth itself; the guard's job is the *user-context* surface. Server-side
  code review remains the control for system-context writes.
- **objectui behaviour** — the edit affordance flip surfaces a form whose field
  gating lives in the sibling repo. Implementation must verify the rendered form
  against a running stack (dogfood check) before the affordance ships.

## Rollout

1. Implementation issue (on acceptance): generic guard (insert/update/delete,
   registry-driven off `managedBy`) + whitelist registry + shared field module +
   import refactor + tests (user-context strip/throw per table, system-context
   bypass, multi-update, better-auth adapter path untouched, whitelist registration).
2. Session-cache invalidation hook (D6) — same PR or immediate follow-up.
3. Affordance flip + field-level form gating + objectui verification — separate PR,
   gated on 1.
4. Docs: update the identity/user-management guide to say profile fields are
   form-editable for platform admins; everything else keeps its dedicated action.
