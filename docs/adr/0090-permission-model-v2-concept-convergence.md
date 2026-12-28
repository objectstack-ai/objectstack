# ADR-0090: Permission Model v2 — Concept Convergence, Final Naming, and AI-Authoring Safety

**Status**: Accepted (2026-07-09)
· **Amended** (2026-10-13, ADR-0138 D3/D4) — D9's `guest` anchor bindings resolve for anonymous requests, in the organization ADR-0138 D4 resolves; an empty set denies all.
· **Amended** (2026-10-14, [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D3/D13) — two of the row objects D3 renames into, `sys_position` and `sys_position_permission_set`, and the `sys_capability` D5 names, are retired by #15204 stage 8 (`66949b7729`, 2026-10-13): a position is a metadata-registry definition that names its sets in `PositionSchema.permissionSets`; `sys_user_position` stays. See the notes under D3, D5 and D8.
· **Amended** (2026-10-14, ruling of record 6159300530 on #23268, letter A) — D11's external org-wide default is retired: external visibility is the [ADR-0095](./0095-authz-kernel-tenant-layer-and-posture-ladder.md) `EXTERNAL` rung, explicitly shared rows only. See the note under D11.
· **Re-amended** (2026-10-23, ruling of record 6355206139 on #25233, letter B) — D11: externals are a population inside the member pool, by role, and reach rows through explicit grants, sharing rules and held grants' RLS included. See the second note under D11.
· **Amended** (2026-12-24, ruling of 2026-12-23T23:57Z, #44503) — D11: an external member reads and writes a record without an owner only by a row rule. See the third note under D11.
· **Amended** (2026-10-15, ruling of record 6181988435 on #23488, letter A) — D12's position↔set binding right and its environment-set authoring right are retired (`AdminScope.manageBindings` and `AdminScope.authorEnvironmentSets`, ADR-0049 enforce-or-remove): a position's sets and a permission set's body are environment definitions, and the definition write is `manage_metadata`'s per [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D3, never a delegate scope's. D12's *what* is user↔position assignments (and direct set grants) inside the subtree; read its bindings and authoring clauses as superseded by this line.
· **Amended** (2026-10-14, [ADR-0138](./0138-guest-model-anonymous-principal-doors-grants-and-organization.md) D3 item 5, ruling C of record 6159279205 on #23267) — D9's last bullet holds for `everyone` alone: a package suggests `everyone` bindings and the admin confirms each, while no door binds a set to `guest` (no package suggestion, no confirmation, no operator bind) until ADR-0138 D3 item 5's bind door is built, an act of the environment's administrator, never of a package. Read that bullet's `guest` half as superseded by this line.
· **Amended** (2026-10-17, ruling of record 6228728551 on #23960, letter B) — D12 names three kinds of administrator, tenant-level, organization-level and delegated: an organization administrator (`organization_admin` / `organization_admin_no_bypass` for the organization, not a platform administrator) creates and removes `sys_user_position` / `sys_user_permission_set` rows for that organization's members when every set the row distributes has no `*` wildcard superuser bit, no `adminScope` and only `scope: 'org'` capabilities; `admin_full_access`, platform sets, `organization_admin` itself and every delegated set stay outside, and organization-administrator status is conferred by membership grade only. Strict containment and the `everyone` / `guest` anchors are unchanged. See the note under D12.
· **Amended** (2026-10-31, ruling of record 6545950368 on #28367, go as shaped) — D10 gains rule 5, the **agent forward credential**: an `api` action's in-process forward carries the agent principal in a credential the server mints itself, bound to that one forward, single-use, short-lived and unreachable out of process, never the caller's token or key and never a human session. Two cells of the credential-kind × target-door table flip from "refuse by name" to "accept with a forward credential" (an OAuth-connected agent at an identity route and at a platform route), and a scope-family rule bounds every target outside MCP. See the amendment under D10.
· **Amended** (2026-11-08, [ADR-0151](./0151-ai-service-account-a-headless-agent-is-a-registered-principal-of-its-own.md), proposed, adopted by its merge) — D10 gains a second provenance for an agent principal: a registered **AI service account**, a `sys_user` row of kind `agent` that is its own authorization subject. It holds its own grants under rule 2's ceiling, enforced at evaluation, and authenticates with its own API keys; rule 1's intersection does not apply because it acts for nobody; rule 4 records it as `user_id` and leaves `performedBy` to the OAuth client. The 2026-09-16 note stands: a person's key stays that person's credential. See the note under D10.
· **Amended** (2026-11-20, [#35731](https://github.com/objectstack-ai/objectstack/issues/35731)) — dated notes under D9 (the platform baseline contribution channel is for always-on platform services only) and under D10 (`performedBy` has a second producer, the in-product AI path). D9 and D10 are left as written.
· **Amended** (2026-11-24, [#36086](https://github.com/objectstack-ai/objectstack/issues/36086)) — dated notes under D5 (`viewAllFields` joins the high-privilege bits refused on an anchor binding) and under D12 (condition (a) of the organization boundary also refuses `viewAllFields` on `'*'`), both built by [#36085](https://github.com/objectstack-ai/objectstack/pull/36085). D5 and D12 are left as written.
· **Amended** (2026-12-24, [#40588](https://github.com/objectstack-ai/objectstack/issues/40588), maintainer, verbatim: 「认所有者，配套恢复」) — dated note under D5: a member's own-row delete may be granted by its own bit, `allowDeleteOwn`, which a set bound to `everyone` may carry, and the record's detail lines go with it (「连明细一起删」, 2026-12-24); `allowDelete` stays refused there. D5 is left as written.
· **Amended** (2026-12-26, [#40588](https://github.com/objectstack-ai/objectstack/issues/40588)) — the note of 2026-12-24 under D5 is corrected in place to match the code that builds the bit ([#45782](https://github.com/objectstack-ai/objectstack/pull/45782)). Two bullets are reworded: "The whole set is judged before the first row goes" and "A failure after that point". One is added: "Only where the store deletes by a condition". Each carries this date. D5 and what the maintainer ruled are left as written.
· **Superseded in part by [ADR-0168](./0168-a-customer-controls-the-access-an-installed-app-ships-the-customers-value-wins-cell-by-cell.md)** (2026-12-17, card [#41793](https://github.com/objectstack-ai/objectstack/issues/41793), maintainer, verbatim: 「不应该存在 合并规则取『较窄者』，客户自定义的，就应该以客户为准」) — the Consequences' "Admins" bullet: an administrator also restricts by adjusting an installed app's permission set or position in place; across the sets a principal holds, access is still added up. The bullet carries the amended sentence.
· **Amended** (2026-12-27, #46263) — a dated note under D5: `manageRecycleBin` joins the high-privilege bits refused on an anchor binding, beside `allowDelete` and `allowTransfer`, built by [#45008](https://github.com/objectstack-ai/objectstack/pull/45008) (maintainer, 2026-12-25 「不能,已采纳的也停用」); `allowRestoreOwnDeleted` is not one. D5 is left as written.
· **Amended** (2026-12-22, maintainer's ruling of 2026-12-21, built by [#42914](https://github.com/objectstack-ai/objectstack/pull/42914)) — dated note under D12: a position that carries no permission set is outside every delegated scope, so the main administrator or an organization administrator staffs it, never a delegate; and a delegate's edit that changes an assignment's position is judged on the stored position as well as the new one. D12 is left as written.
· **Amended** (2026-12-24, [#44124](https://github.com/objectstack-ai/objectstack/pull/44124), on the maintainer's choice of 2026-12-23, 「先收可见和可改范围」) — dated note under item 1 of the 2026-07-09 addendum: a record depth is read post by post, and a unit depth applies in the post's own unit.
· **Amended** (2026-12-27, group topic [#43915](https://github.com/objectstack-ai/objectstack/issues/43915), ruling record [`8122363706`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8122363706)) — dated note under D4: three more values of `sharingModel` are proposed, not ruled, for "own company" on who reads and on who changes. They land with [#46270](https://github.com/objectstack-ai/objectstack/issues/46270), and the rule is in [ADR-0168](./0168-a-customer-controls-the-access-an-installed-app-ships-the-customers-value-wins-cell-by-cell.md) D3.1, note of this date. D4 is left as written.
**Deciders**: ObjectStack Protocol Architects
**Builds on**: [ADR-0049](./0049-no-unenforced-security-properties.md) (enforce-or-remove),
[ADR-0056](./0056-permission-model-landing-verification.md) (permission-model landing verification),
[ADR-0057](./0057-erp-authorization-core-business-units-and-scope-depth.md) (ERP authorization core: BU tree, scope depth, `sys_user_role`),
[ADR-0066](./0066-unified-authorization-model.md) (secure-by-default `'*'` posture),
[ADR-0086](./0086-authz-metadata-config-boundary-and-cross-package-composition.md) (authz metadata↔config boundary)
**Amends / supersedes**: ADR-0056 **D7** (default-profile fallback — replaced by D5 here);
ADR-0057 **D5**'s `role_and_subordinates` deprecated-alias clause and **D7**'s "one-release aliases"
discipline (superseded by the pre-launch one-step renames in D3/D4 here).
**Consumers**: `@objectstack/spec`, `@objectstack/plugin-security`, `@objectstack/plugin-sharing`,
`@objectstack/plugin-auth`, `@objectstack/runtime`, ObjectUI (Studio Data + Access pillars, Setup).
**Companion document**: [docs/design/permission-model.md](../design/permission-model.md) — the complete,
maintained reference for the model this ADR decides. The ADR records *why*; the companion records *what/how*.

---

## TL;DR

ADR-0056/0057 landed the enforcement machinery (OWD, sharing, FLS, scope depth, BU tree). This ADR
fixes what the machinery is **wrapped in**: the concept count, the names, the defaults, and the
authoring-safety story. Three forcing facts:

1. **The platform has not launched.** This is the only zero-cost window for breaking renames and
   removals. Aliases and one-release deprecation ladders written now become permanent migration debt.
2. **The metadata is AI-authored.** The error space of AI-generated authorization metadata is
   proportional to the size and ambiguity of the authoring vocabulary. Every removed concept, alias,
   and synonym removes a class of plausible-but-wrong output that no reviewer reliably catches.
3. **A dogfood incident proved the default is wrong.** An object created without `sharingModel` +
   an ordinary C/R/U permission set silently produced **org-wide read AND write** of other users'
   records (surfaced via objectstack-ai/objectui#2348). The admin's mental model ("grant Read =
   read your own") and the runtime's actual default ("no OWD = fully public") disagree — the most
   dangerous kind of security bug, because nothing looks broken.

Twelve decisions:

- **D1** — Custom objects default to OWD `private`; an unset `sharingModel` no longer means "public".
- **D2** — The Profile concept is removed (`isProfile` deleted, not deprecated).
- **D3** — `sys_role` and friends are renamed to `position`; **"role" becomes a reserved-forbidden
  word** across identifiers, UI copy, and docs (lint-enforced), with the better-auth boundary as the
  single documented exception.
- **D4** — The OWD vocabulary shrinks to the four canonical values; legacy aliases are removed from
  the spec enum, not tolerated at parse time.
- **D5** — A built-in, undeletable **`everyone` position** carries default grants for authenticated
  users; packages *suggest*, admins *confirm*, resolution is per-request (no materialized copies, no
  fallback cliff).
- **D6** — An **explain engine** (`why can user X do OP on record Y`) is promoted to P0, and an
  **access-matrix snapshot** gates every publish of security-domain metadata.
- **D7** — Security-domain metadata gets a publish-time **linter** and a **tiered human gate**;
  non-security metadata may auto-publish.
- **D8** — **Teams receive sharing; they never carry capability.** No permission-set bindings, no
  record ownership on `sys_team`.
- **D9** — **Audience anchors**: the built-in `everyone` position (D5) is joined by a built-in
  **`guest`** position for anonymous access. Packages target audiences by *suggesting* bindings —
  never by shipping shared builtin sets. Platform admin needs no anchor (the ADR-0066 superuser
  wildcard already covers every new package's objects).
- **D10** — A **principal taxonomy** (`kind: human | agent | service | guest | system`,
  `audience: internal | external`, optional `onBehalfOf`) enters ExecutionContext. **AI agents run
  on the intersection** of their own grants and their delegator's, under a lint-enforced ceiling,
  with human co-sign required for destructive operations. An action's in-process forward carries
  the agent principal in a server-minted, single-use forward credential, never the user's
  (rule 5, amended 2026-10-31).
- **D11** — OWD gains an **external dimension**: optional `externalSharingModel`, default
  `private`, validated `external ≤ internal`. The spec shape lands in P1.
- **D12** — **Delegated administration**: admin capability itself becomes scoped (BU subtree +
  assignable-set allowlist + no self-escalation), so subsidiary admins run their own units without
  holding tenant-wide power.

The resulting admin-facing model is five words, each with exactly one industry-unambiguous reading:
**permission set** (capability), **position** (distribution), **business unit** (visibility geometry),
**sharing/OWD** (record baseline + widening), **team** (collaboration reception).

---

## Context

### The launch window

ADR-0057 D5/D7 prescribed deprecated aliases and one-release rename ladders — the correct discipline
for a live platform. The platform is not live. Compatibility layers authored before launch are pure
cost: they ship the old and the new vocabulary simultaneously into the first release, doubling the
surface AI and admins can pick wrongly from, and committing us to a deprecation cycle nobody is on
the other end of. This ADR explicitly supersedes those clauses: **renames and removals below are
one-step, with no aliases.**

### AI authors the metadata

Objects, permission sets, and sharing rules on this platform are drafted by AI (Studio copilot,
agents) at least as often as by humans. For authorization metadata specifically, an AI error is not a
bug but a silent security incident. Two consequences drive this ADR:

- **Vocabulary is attack surface.** A model with 9 overlapping layers, 3 things named "role", and a
  7-value OWD enum (3 of them aliases) offers countless "plausible" wrong combinations. A model with
  5 orthogonal concepts and 4 enum values is one an LLM can be *constrained* to author correctly.
- **Structure is the precondition for defense.** Linters (D7) and access-matrix snapshots (D6) can
  only exist because grants are structured data. Every escape into freeform predicates removes the
  metadata from the reach of every automated defense we have. This is also the standing answer to
  "why not raw RBAC + RLS" — see *Alternatives considered*.

### The `role` collision

"Role" is the single most overloaded word in access control — four incompatible industry readings,
each with a large constituency:

| Constituency | What "role" means there | Our equivalent |
|---|---|---|
| Kubernetes / ServiceNow / Dataverse | capability container | permission set |
| Salesforce | **visibility hierarchy** (no capability at all) | business unit |
| AWS IAM | assumable identity | (no equivalent) |
| better-auth / generic SaaS | org-administration tier (owner/admin/member) | `sys_member.role` |

Meanwhile the codebase itself has three: `sys_role` (job-role bundle per ADR-0057 D5),
`sys_member.role` (org administration), and `ctx.roles[]`. No spelling of "role" can be
chosen that does not mislead at least two constituencies. The resolution is not to pick a winner but
to **remove the word** (D3).

### What mature kernels converge on

Surveying Salesforce, Dataverse, ServiceNow, SAP, NetSuite, Odoo, Frappe, and modern IAM
(policy/ReBAC systems), three invariants hold everywhere the model aged well:

1. **Capability and visibility are separate axes** (what you can do vs whose records).
2. **Users never hold capability directly** — a flat grouping layer distributes it
   (SNOW groups, SAP composite roles, Salesforce PSGs). That layer is our *position*.
3. **Nobody keeps two hierarchies.** Systems with parallel org trees (early Salesforce role tree +
   territories) universally regret it. ADR-0057 already chose the BU tree; D3 finishes the job.

The negative example is Dataverse **owner teams** (may own records *and* carry security roles):
powerful, and the single most-complained-about auditability feature in that ecosystem. D8 codifies
the opposite stance while our teams are still flat.

---

## Decision

### D1 — Custom objects default to OWD `private`

`effectiveSharingModel()` (`packages/plugins/plugin-sharing/src/sharing-service.ts`) today collapses
"no `sharingModel` declared" to **public** — full-tenant read/write for anyone with an object-level
grant. That default inverts the admin's mental model and produced the objectui#2348 incident.

- A **custom object** (non-`sys_*`, not platform-managed) with no `sharingModel` now resolves to
  **`private`**.
- Authoring/publish of a *new* custom object **requires** an explicit `sharingModel` (the Studio UI
  already surfaces the control and an unset-warning as of objectui#2348; the spec gate makes it
  mandatory rather than advisory).
- **Existing metadata is grandfathered by stamping, not by behavior**: a migration pass stamps
  current OWD-less custom objects with an explicit `sharingModel: 'public_read_write'` + a publish
  warning, so nothing silently changes behavior on upgrade — the *unset* state simply ceases to exist
  going forward.
- `sys_*` / platform objects keep their ADR-0066 posture (explicitly declared, secure-by-default).

### D2 — The Profile concept is removed

`isProfile` is deleted from `PermissionSetSchema` (`packages/spec/src/security/permission.zod.ts`)
— removed, not deprecated (launch window). Rationale, in decreasing order of weight:

1. **Package/platform isolation.** A profile is "this user's identity baseline in this customer's
   environment" — inherently environment-owned. A package shipping profiles claims ownership of the
   customer's identity model, which is exactly the boundary ADR-0086 D3 made machine-checkable.
   Upgrade semantics ("does the package overwrite the customer's edited profile?") are unresolvable
   by construction.
2. **The runtime never consumed it.** `permission-evaluator.ts` merges all sets most-permissively
   regardless; `isProfile`'s only consumers are a fallback-selection helper and a UI badge.
3. **Learning cost.** The concept is free only for Salesforce-trained admins — and Salesforce itself
   is retiring profiles (permission-set-first). A pure-additive model teaches in one sentence.

`isDefault` **survives with narrowed semantics**: a package-authored *suggestion* consumed once at
install time (D5), never a runtime fallback. ADR-0056 D7's fallback mechanism
(`appDefaultProfileName`, `fallbackPermissionSet`) is superseded by D5.

UI consequence (ObjectUI): the profile badge/toggle in the permission matrix is removed; in its place
surface the two flags that actually matter — **provenance** (📦 package / ✏️ environment, from
ADR-0086 D3 `managedBy`/`packageId`) and **default** (bound to the `everyone` position).

### D3 — `role` → `position`; "role" becomes a reserved-forbidden word

One-step renames (no aliases — supersedes ADR-0057 D7's alias clause for these):

| Current | New |
|---|---|
| `sys_role` | `sys_position` |
| `sys_user_role` | `sys_user_position` |
| `sys_role_permission_set` | `sys_position_permission_set` |
| `ctx.roles[]` (ExecutionContext) | `ctx.positions[]` |
| `current_user.role` (RLS variable) | `current_user.position` |
| `RoleSchema` / `identity/role.zod.ts` | `PositionSchema` / `identity/position.zod.ts` |
| `role-graph.ts` (flat expansion only, per 0057 D5) | `position-graph.ts` |
| sharing recipient `'role'` | `'position'` |
| sharing recipient `'role_and_subordinates'` | **removed** — `unit_and_subordinates` is canonical (0057 D5); the deprecated alias is not shipped |

`PositionSchema` carries **no `parent`** field: ADR-0057 D5 already ruled the visibility hierarchy
does not live here (the old `parent` walk queried a column that never existed). Positions are flat.

Why `position` (and not `group`, `persona`, or keeping `role`): it is the exact translation of the
enterprise-HR term (岗位), matches SAP HCM structural authorizations and Dynamics hierarchy-security
vocabulary, collides with nothing in-system (`group` is a sharing recipient; teams exist), and leaves
the correct seam for a future HR module where the permission position and the HR position are the
same entity.

**Word ban.** "role" is a reserved-forbidden word in identifiers, UI copy, and documentation,
enforced by lint. Single documented exception: the better-auth boundary — `sys_member.role` is
third-party schema we do not own; it remains, already relabelled `org_membership_level` in the
platform projection (ADR-0057 D7), and its UI label is "organization membership", never "role".
The naming commandment, for humans and AI alike:
**capability = `permission_set` · distribution = `position` · hierarchy = `business_unit` ·
collaboration = `team`. The word "role" does not exist here.**

`permission_set` is deliberately **not** renamed — see *Alternatives considered*.

> **Note (2026-10-14) — two of the renamed tables are retired.** `sys_position` and
> `sys_position_permission_set` are no longer registered since #15204 stage 8 (`66949b7729`,
> 2026-10-13), by execution of [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D3/D13: a
> position is a metadata-registry definition that names its sets in `PositionSchema.permissionSets`,
> and `sys_user_position` stays as the assignment. The renames and the word ban stand.

### D4 — OWD vocabulary: canonical four, aliases removed

The `sharingModel` enum shrinks to `private | public_read | public_read_write |
controlled_by_parent`. The legacy aliases `read`, `read_write`, `full` are **removed from the zod
enum** — authoring rejects them with a fix-it message; no lenient parse, no normalization layer.
(Contract-first: producers are fixed, renderers/evaluators never learn dialects. The alias
normalization ObjectUI shipped defensively in objectui#2348 becomes dead code and is removed there.)
The grandfathering pass in D1 rewrites any stored alias to its canonical value.

> **Note (2026-12-27, group topic [#43915](https://github.com/objectstack-ai/objectstack/issues/43915)) — three more values are
> proposed.** The maintainer ruled that an object's default visibility gains "own company" on who reads and
> on who changes (ruling record
> [`8122363706`](https://github.com/objectstack-ai/objectstack/issues/43915#issuecomment-8122363706)).
> How the pair is stored is proposed, not ruled, and approving the pull request that carries this note
> approves it: three more values, `company_read`, `company_read_write` and `public_read_company_write`,
> beside the four above. An object's own `sharingModel` may declare them, and so may the key by which a
> customer adjusts an installed app's object. Nothing has landed: the values land with
> [#46270](https://github.com/objectstack-ai/objectstack/issues/46270), and until then the enum is the four. What
> each value means, and every rule about them, is in
> [ADR-0168](./0168-a-customer-controls-the-access-an-installed-app-ships-the-customers-value-wins-cell-by-cell.md)
> D3.1, note of this date. The removal of the aliases stands, and D4 is left as written.

### D5 — The built-in `everyone` position carries default grants

Replaces both the `member_default` builtin-set fallback and ADR-0056 D7's default-profile flag as
*mechanisms* (the flag survives as a suggestion, below).

- A built-in, undeletable position **`everyone`**; every authenticated org member is implicitly a
  member. "What do new users get" ≡ "what is bound to `everyone`" — same tables
  (`sys_position_permission_set`), same UI, same audit path, same explain path as every other grant.
  **No second distribution channel** (an env-level `defaultPermissionSets` setting was considered
  and rejected — see Alternatives).
- **Resolved per-request, never materialized** per user: binding a newly installed package's
  self-service set applies to existing users on their next request; uninstalling the package
  (removing its sets by `packageId`, ADR-0086 D3) revokes it everywhere at once. No ghost grants.
- **The fallback cliff is abolished.** Today's semantics ("fallback applies only while the user has
  *zero* explicit grants") mean the first real grant silently *removes* the user's baseline.
  `everyone` is additive like any other position: baseline ∪ explicit, always.
- **Packages suggest, admins confirm.** `isDefault: true` on a package permission set produces an
  install-time prompt ("CRM suggests adding `crm_readonly` to Everyone — accept?"). It is **never**
  auto-bound: installing a package must not silently widen every tenant user's access.
- **Lint (D7) hard-blocks high-privilege bits on `everyone` bindings**: `viewAllRecords`,
  `modifyAllRecords`, `allowDelete`, `allowPurge`, `allowTransfer`, and a `systemPermissions`
  entry naming a **platform** system permission are rejected (or force a break-glass
  confirmation) on any set bound to `everyone`. An **app-declared capability token** — one a
  package declared for itself under ADR-0066 D1, entering `sys_capability` with
  `managed_by: 'package'` + `package_id` provenance — is **not** an offending bit: it gates
  only what that same package's own resources require of it, so conferring it on the
  authenticated audience widens nothing the package did not itself define. See the revision
  note below.

> **Revision (2026-09-12, #17189) — the offending bit is a `systemPermissions` entry naming a
> PLATFORM permission, not `systemPermissions` at all.** [ruled]
>
> As first written, the bullet above made **any** non-empty `systemPermissions` an offending bit,
> and `describeHighPrivilegeBits` (`@objectstack/spec/security`) implemented it literally.
> `systemPermissions` carries two unlike kinds of token, though: the platform's own powers
> (`manage_users` and friends), and a capability a package **declared for itself** (ADR-0066 D1).
> An app whose navigation gates on its own token therefore could not ship the set every employee
> holds — the set's own gate made it unbindable to `everyone` — so the app was pushed toward
> declaring no gates at all, the opposite of what ADR-0066 D1 exists to encourage. Reported by a
> named downstream consumer that had to fall back to binding its baseline set to each position by
> hand, plus one manual grant per new hire, indefinitely.
>
> **What changed**: an offending `systemPermissions` bit is one naming a platform system
> permission. A token this stack declared as a package capability is not counted. Three boundaries
> hold the narrowing, and each fails closed:
>
> 1. **The platform floor is absolute.** A platform capability name stays high-privilege however it
>    is declared, so a package cannot launder `manage_users` past the anchor gate by declaring a
>    capability of that name.
> 2. **The discriminator is provenance, never spelling.** The predicate is *told* which names this
>    stack declared; it never infers "app token" from the shape of a name. ⛔ A naming-syntax rule
>    (dotted ⇒ app token) was considered and rejected: it misjudges in silence the first dotted
>    platform permission — `setup.access` is one today — and the first undotted app token.
> 3. **Omission refuses.** A caller that cannot enumerate the stack's declarations gets the
>    pre-revision verdict, so a missing input narrows nothing.
>
> **`guest` is untouched.** D9's strictest tier keeps refusing any non-empty `systemPermissions`:
> D5 speaks for authenticated members, and conferring an app's own gate on anonymous visitors is a
> different act, not decided here.
>
> Ruling: director seat, batch #110, 2026-09-10 — option (i), the predicate takes the declared
> capability list as an input. The landing order is the maintainer's, verbatim:
> 「我们的项目以objectstack 协议为准，文档应该以实际实现为准。协议不正确的应该先修改协议。」
> ⇒ this revision and the `packages/spec` predicate land first; the `plugin-security` boot refusal
> and the `@objectstack/lint` `security-anchor-high-privilege` rule follow. Until those callers
> supply the declared list they keep the pre-revision behaviour — the predicate's default — so the
> narrowing reaches a binding only where a caller can name what this stack declared.

> **Note (2026-10-14) — `everyone`'s bindings are no longer rows.** With
> `sys_position_permission_set` and `sys_capability` retired by #15204 stage 8 (`66949b7729`,
> 2026-10-13; [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D3/D13), a set reaches
> `everyone` through the position's definition — ADR-0131 D3 keeps the baseline derived from
> `isDefault`, and an accepted suggestion edits that definition instead of inserting a row — and a
> package-declared capability lives in the registry. D5's rules stand.

> **Note (2026-11-14, ruling of record 6879388034 on #33010) — removing a row one owns is not a
> delete bit.** A member withdrawing a row they own is served by an own-row delete door,
> authorized because the row's owner column names the caller — not by `allowDelete` on a set
> bound to `everyone`. The storage service's `DELETE /api/v1/attachments/:id`, over
> `sys_attachment.uploaded_by`, is one such door: a member removes an attachment they uploaded
> and no other. The attachment member grant still carries read and create only.

> **Note (2026-11-24, [#36050](https://github.com/objectstack-ai/objectstack/issues/36050), built by [#36085](https://github.com/objectstack-ai/objectstack/pull/36085)) —
> `viewAllFields` is a high-privilege bit.** The lint bullet's list gains one entry:
> `viewAllFields` on any object entry of a set, the read-only field half of View All
> ([ADR-0066](./0066-unified-authorization-model.md) D2 ⑧, note of 2026-11-24). A set that carries
> it is refused on an `everyone` or `guest` binding, exactly as a set that carries `viewAllRecords`
> is (`packages/spec/src/security/high-privilege.ts#describeHighPrivilegeBits`). The bullet is left
> as written; read its list with this note.

> **Note (2026-12-24, [#40588](https://github.com/objectstack-ai/objectstack/issues/40588)) — a member's own-row delete may be
> granted, by its own bit.** The maintainer, 2026-12-09, verbatim: 「认所有者，配套恢复」: "own" is the
> record's owner, and the grant is paired with restoring what one deleted. On 2026-12-24 he was asked
> 「员工删自己的单据时,可以连明细行一起删吗?」 and chose 「连明细一起删」 (ruling record
> [`8035501209`](https://github.com/objectstack-ai/objectstack/issues/40588#issuecomment-8035501209)):
> the detail lines go with the record. The rest of this note is the design that carries those words,
> accepted when this note lands.
>
> `allowDeleteOwn` admits a by-id delete of a row whose `owner_id` names the caller and nothing else: no
> write depth, share or queue; nothing on a `controlled_by_parent` detail or an object without an owner
> column; into the recycle bin. It is not a high-privilege bit on `everyone` (refused on `guest`), and
> `allowDelete` implies it. Like `allowDelete`, it is bounded by read on the same object.
>
> This note declares the key and implements nothing. The key ships with its reader (ADR-0049), under the
> same card.
>
> What it changes in this record:
>
> - **The lint bullet above.** Its list keeps every entry. `allowDelete` stays refused on `everyone`,
>   because its reach follows the widest write depth a member holds across all their sets, which a check
>   of one set cannot see. `allowDeleteOwn` does not join the list.
> - **The note of 2026-11-14.** An own-row delete door is no longer the only route. The doors it names
>   stay, and stay the route for an object whose owner column is not `owner_id`. Its "not by
>   `allowDelete` on a set bound to `everyone`" stands.
>
> What it changes in [ADR-0168](./0168-a-customer-controls-the-access-an-installed-app-ships-the-customers-value-wins-cell-by-cell.md):
> the closed list of operation bits in its D3 gains `allowDeleteOwn`, so a customer adjusts it on an
> installed app's set as they adjust `allowDelete`. That record gets its own dated note no later than the
> key ships. Turning `allowDelete` off on a line's object does not keep a line from going with its
> record; the cell that does is `allowDeleteOwn` on the record's object.
>
> D9's `guest` tier, D10's agent rules and the non-goal "Per-privilege depth" stand as written:
> `allowDeleteOwn` is one fixed reach, not a depth for delete. Under D10's ceiling an agent may hold a
> delete and never the restore. What it deletes for a person is that person's to restore, with the entry id
> the agent's delete answered, since no Undo is offered there; what an AI service account deletes, a bin
> admin restores.
>
> How to read the bit:
>
> - **The owner is judged on the stored row, on a private and on a public object alike.** A public
>   object, a row rule or View All widens nothing, and a row without an owner is nobody's own.
> - **By id only, and per object.** A delete by filter is refused through it. The key is written on a named
>   object's entry: `allowDeleteOwn: true` on a `'*'` entry is refused where the set is parsed, whether or
>   not the set is bound to an anchor, and a stored `'*'` entry that carries it grants nothing through it.
>   `allowDelete` on a `'*'` entry still implies the bit on each object that entry reaches. A customer's
>   adjustment cannot put the key there either; ADR-0168's note says how that save is refused.
> - **It opens the grant and nothing past it.** Whatever refuses the delete to a holder of `allowDelete`
>   refuses it here too: the organization wall, row rules, required permissions, a closed record or a
>   locked line, a `restrict` reference.
> - **The record's own detail lines go with it.** "Nothing on a `controlled_by_parent` detail" is said of a
>   delete that names the detail: this bit still deletes no line by itself. When the bit admits the delete
>   of a record, a `controlled_by_parent` line that the engine's own cascade deletes with it needs no
>   `allowDelete` on the line's object. Five limits hold:
>   - the line's one master, the one its access derives from (ADR-0055), is a row this same delete removes:
>     the record itself, or a line of it that goes by this same rule, level by level. A second
>     `master_detail` parent is not that master;
>   - only the cascade the engine issues counts, never a delete a caller, a hook or a flow issues;
>   - the caller's right to edit the master is asked of each line as today, and so is everything else that
>     refuses a line's delete, a lock on it included;
>   - a line that the record's own entry would not hold does not go by this rule;
>   - it needs the key itself, granted on the record's object. A person who holds only `allowDelete` there,
>     which implies the bit, deletes a record with lines exactly as today. A person who holds both is
>     judged by this rule on a record they own.
>
>   So a line a colleague added to the record is deleted with it, whoever owns the line. It is in the one
>   entry the delete leaves and comes back with the record.
> - **No other cascade is widened.** Any other row that a cascading relation deletes with the record is
>   judged, as today, by the caller's own right to delete it, and this bit is no such right.
> - **The whole set is judged before the first row goes.** The engine collects every row a delete would
>   remove before it writes. For a delete that the key itself admits, not `allowDelete` alone, two kinds of
>   refusal are made there, by reading alone, before the first row is removed. One is the permission
>   verdict on each of those rows, for the caller and for the person the caller acts for (D10). The other
>   is a `restrict` that a row outside the set holds on any of them; a required lookup that cannot be
>   emptied counts as one. They come after the refusals the engine already makes at that point, an
>   in-cascade `restrict` and a closed record
>   ([ADR-0162](./0162-an-object-declares-its-closed-states-the-record-and-its-lines-are-closed-to-change.md)
>   D6). One refused, a line or any other, refuses the delete with nothing removed, on a store that cannot
>   roll back too. The refusal is the one that row's own leg answers today and names nothing more, and each
>   leg is still judged as it goes (reworded 2026-12-26).
> - **A failure after that point ends as in every cascade today.** A hook may refuse, the clear of a reference
>   may, and so may a check on a row's delete that is neither of the two above, such as the run limit of a
>   flow that a roll-up starts. When only the key admits the delete, one more is possible: the record is
>   given to somebody else while the delete runs. That can happen only where the store does not hold the
>   record for the delete, and the record then stays. In each case, where the delete and its cascade are one
>   unit of work, nothing is removed. Elsewhere, on a store that cannot roll back or in a cascade that
>   crosses two datasources, the rows already removed stay removed and a reference already cleared stays
>   cleared, with no entry (reworded 2026-12-26).
> - **Never past the bin.** The bit never admits a permanent delete, and where the bin would not keep the
>   row ([ADR-0148](./0148-recycle-bin-separate-store-restore-under-original-ids-retention-in-days.md) D4, D5)
>   it admits nothing.
> - **Only where the store deletes by a condition.** Where the driver of the store that keeps the record
>   offers the engine no delete by a condition (`deleteMany`), the bit has no say in that record's delete,
>   which then needs `allowDelete`. That includes a record on any external datasource that a driver plugin
>   serves, OData for example. Only the record's own store is asked: a line kept on such a store still goes
>   with a record the bit admits (added 2026-12-26).
> - **No answer without the row.** The bit never makes a person's `allowDelete` true. A reader that holds
>   no row answers from `allowDelete` alone and may name the own bit beside it. A reader that holds a row
>   answers "may delete" for this bit only when that row's owner is the caller. A reader that would answer
>   it for another person's row is a fault to close before the key ships, never an accepted gap.
>
> The paired grant is `allowRestoreOwnDeleted`, which a set bound to `everyone` may carry. It reads who
> deleted the row, not who owns it, and a member reaches it through the Undo the delete offers (ADR-0148
> D2, note of this date).

> **Note (2026-12-25, [#45008](https://github.com/objectstack-ai/objectstack/pull/45008)), on the
> maintainer's answer of 2026-12-25T02:44Z 「不能,已采纳的也停用」 — `manageRecycleBin` is a high-privilege
> bit.** The lint bullet's list gains one entry: `manageRecycleBin`, the grant that empties the recycle
> bin ([ADR-0148](./0148-recycle-bin-separate-store-restore-under-original-ids-retention-in-days.md) D5),
> is refused on an `everyone` or `guest` binding, beside `allowDelete` and `allowTransfer`
> (`packages/spec/src/security/high-privilege.ts#describeHighPrivilegeBits`). A set already accepted for
> `everyone` that carries it is withheld whole from the next start or publish, as one that carries
> `allowDelete` is. `allowRestoreOwnDeleted`, the restore grant paired with `allowDeleteOwn` (note of
> 2026-12-24 above), is not a high-privilege bit and may sit in a set every member holds. The bullet is
> left as written; read its list with this note.

### D6 — Explain engine is P0; access-matrix snapshots gate publishes

A contract `explain(principal, operation, object, record?) → decision + granting path` (which
set/position/OWD/share/rule produced the answer) is added to `@objectstack/spec/contracts` and
implemented across `plugin-security` + `plugin-sharing`. It is the shared engine for:

1. **The admin simulator** ("view as 张三") in Studio/Setup;
2. **The access-matrix snapshot gate**: the publish pipeline evaluates a matrix of representative
   positions × objects (operation × depth) and diffs it against the committed snapshot. Unchanged
   matrix → auto-pass. Changed matrix → the publish requires a human gate (D7) and the diff is
   presented **semantically** ("this change grants `sales_rep` (~1,200 users) org-wide read on
   `crm_opportunity`"), not as JSON.

This is the piece that turns the 9-layer evaluation pipeline from "auditable in principle" into
"explained by construction", and it is the load-bearing dependency of the AI-safety story — hence P0.

### D7 — Security-domain publish linter + tiered human gates

Metadata publishes are gated by domain:

- **Security domain** (permission sets, `sharingModel`, sharing rules, RLS policies, position
  bindings): publish requires the linter to pass **and** a human approval whose review artifact is
  the D6 semantic diff. AI may draft freely; it may not silently publish capability.
- **Non-security domain** (pages, views, layouts): may auto-publish per existing rules.

Initial linter rules (each traceable to an observed failure class; the taxonomy grows by incident):

| Rule | Origin |
|---|---|
| Custom object with unset OWD → error | objectui#2348 incident (pre-D1 metadata) |
| High-privilege bits on an `everyone`-bound set → block | D5 |
| `'*'` wildcard carrying `viewAll/modifyAll` outside a platform-admin set → error | ADR-0066 |
| OWD alias values → error with fix-it | D4 |
| The word `role` in identifiers/labels → error | D3 |
| `private` object granted `allowRead` with no `readScope` → info ("owner-only — intended?") | admin-intent mismatch class |

Per ADR-0049 discipline, a lint the runtime cannot enforce is not shipped as advisory security — it
either gates or it does not exist.

### D8 — Teams receive sharing; they never carry capability

`sys_team` (better-auth, flat — `team-graph.ts` explicitly walks no hierarchy) is confirmed as a
**sharing recipient and member-expansion group only**. Teams never own records and are never bindable
to permission sets. Positions distribute capability **vertically** (stable, org-shaped); teams
receive shared records **horizontally** (fluid, deal/project-shaped). This is a standing constraint,
lint-checked at the spec level (no `team_id` on `sys_position_permission_set`-like tables), so the
Dataverse owner-team auditability failure mode is unrepresentable rather than discouraged.

> **Note (2026-10-14).** `sys_position_permission_set` is retired by #15204 stage 8 (`66949b7729`,
> 2026-10-13; [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D3/D13); a position's sets
> are its definition's `PositionSchema.permissionSets`, a list of permission-set names with no team
> key. The constraint stands.

### D9 — Audience anchors: `everyone` + `guest` positions; packages suggest, never own

App developers legitimately need the universal audiences — admin, authenticated user, anonymous —
to be configurable in every app. The wrong realization is builtin *permission sets* that packages
write into: a shared set has no single `packageId`, so ADR-0086 provenance and uninstall semantics
collapse, and a union-merged communal set becomes an unauditable grant sink that only ever grows.
The correct realization keeps audiences as **positions** (distribution) and capability in
package-owned sets:

- **`everyone`** (D5) — authenticated members.
- **`guest`** — NEW builtin, undeletable; unauthenticated principals hold it implicitly and
  nothing else. Bindings face the strictest lint tier: explicit objects only (no `'*'`), read-only
  by default (create allowed case-by-case — e.g. public form intake), no VAMA, no system
  permissions. Division of labor with `publicSharing`: the guest position answers "which object
  classes are anonymously reachable at all"; share links answer "which individual records".
- **admin — deliberately NO anchor.** Platform admins already cover every new package's objects
  via the ADR-0066 superuser wildcard; app-level admin (`crm_admin`) is an ordinary package set the
  customer binds to a position of their own choosing. In a large organization "who runs CRM" and
  "who runs the platform" are almost never the same people — the platform must not conflate them.
- The D5 install-time suggestion generalizes: a package may suggest bindings to `everyone` **or**
  `guest`; the admin confirms each individually.

> **Note (2026-11-20, #35731) — the platform baseline contribution channel is for always-on
> platform services only.** D9 refuses builtin permission sets that packages write into, and a
> package reaches `everyone` only by a suggestion the admin confirms (the bullet above). PR #32932
> (`fd637471`, #32754) added one narrower channel, on the maintainer's ruling 6837170004 on
> #32754 (letter B): `ISecurityService.contributePlatformBaselineSet(contributor, set)`
> (`packages/spec/src/contracts/security-service.ts`, implemented in
> `packages/plugins/plugin-security/src/platform-baseline-sets.ts`). Through it a platform service
> contributes one permission set of its own, which joins the member baseline every signed-in member
> holds through the `everyone` anchor (D5), when the deployment declares one, and which a host can
> narrow or decline per object (`SecurityPluginOptions.platformBaselineOverrides`);
> `member_default` is not written. Condition 2 of that ruling is this sentence: **it is a channel
> for always-on platform services; tenant-installed packages do not use it**. A tenant-installed package still suggests a default set for an
> administrator to accept. The seam admits a set only during boot (it closes at
> `kernel:bootstrapped`), only on objects the contributor itself registers, and only the read and
> create bits, one set per contributor; it refuses a wildcard, every other bit and a row policy,
> and logs each admission and refusal. Its one contributor on `main` is the storage service's
> attachment set (`packages/services/service-storage/src/attachment-member-grant.ts`). D9 is left
> as written; read it with this note.

### D10 — Principal taxonomy; agents act on intersected authority

> **Status (2026-07):** the P1 ctx *shape* shipped pre-launch as written below; the agent
> **evaluation semantics** have since landed — the intersection at every layer (#2838), the
> producer that resolves an MCP OAuth client to `principalKind:'agent'` + `onBehalfOf` with a
> scope-derived ceiling (#2843), and delegated action capabilities (#2845). Follow-ups tracked in
> #2849 (agent action-body boundary / grant-ceiling lint) and the agent audit-provenance gap.

ExecutionContext principals gain an explicit taxonomy:

```
principal.kind:      human | agent | service | guest | system
principal.audience:  internal | external          (orthogonal, for human/agent/service)
principal.onBehalfOf?: <principal>                (delegation chain for agent/service)
```

This formalizes what already exists implicitly (`SYSTEM_CTX`, share-link principals) and adds the
two kinds the platform's own thesis ("business applications that AI agents can operate safely")
depends on:

- **`service`** — static machine identity for integrations: least-privilege sets via positions,
  no interactive login, no seat, its own audit trail. Lint: no VAMA, no destructive bits without
  explicit justification. Exists so customers stop wiring integrations through a human admin
  account — the classic audit finding.
- **`agent`** — an AI actor. Five defining rules (the fifth added 2026-10-31):
  1. **Intersection, never union**: acting for a user, effective permission =
     *agent's own grants ∩ the delegator's grants* — the confused-deputy prevention that OAuth
     on-behalf-of and Kerberos S4U converged on. An over-privileged agent prompted by an
     under-privileged user must not leak what the user could never see.
  2. **Lint-enforced ceiling**: agent-held sets may not carry VAMA, purge/transfer, system
     permissions, or superuser wildcards; an agent principal never runs `isSystem`.
  3. **Human co-sign for `DESTRUCTIVE_OPERATIONS`** regardless of grants — grants decide what an
     agent may *initiate*, not what it may *complete alone*.
  4. **Dual attribution**: every write **by an agent principal** records `performed_by` (agent) +
     `on_behalf_of` (user) + run id; explain (D6) reports both sides of the intersection. An
     agent principal is a caller a door resolves to `principalKind: 'agent'`: the OAuth / MCP
     client door, and (since #28367) a door serving an `api` action's forward that carries the
     forward credential of rule 5, which is minted only for an agent that first door admitted.
     A caller of any other kind records the principal it authenticates as,
     and the missing `performed_by` is itself the record that the principal acted for itself; for
     the API-key case see the 2026-09-16 note at the end of this decision.
  5. **A forward carries the agent, never the user** (amended 2026-10-31): when an agent runs an
     `api` action, the in-process forward reaches its target with a forward credential the server
     mints for that one forward, which resolves there to this same agent principal. The caller's
     token or key never travels, and no human session is minted. See the amendment at the end of
     this decision.
  Task-scoped, time-boxed agent grants build on the grant-lifecycle follow-up ADR (see
  *Named follow-ups*).
- **`guest`** — resolves to the `guest` position (D9) and nothing else.

The ctx **shape** (kind / audience / onBehalfOf) is a P1 deliverable: it must exist before launch
even where evaluation semantics phase in later — retrofitting a principal model post-launch is an
alias tax on every API.

> **Note (2026-09-16, #18335) — an API key is its owner's CREDENTIAL, not an agent principal, so
> rule 4 does not reach it.** [ruled]
>
> Rule 4 as first written said 「every write」, which left one caller unclassified: an **API key**.
> Is it an agent acting for its owner, or a tool the owner acted through? It is the tool — decided
> here, not merely observed.
>
> **Why.** A credential is *how* a principal acted, never a second *who*. That is the mainstream
> audit reading, and it is already what the doors do. An agent principal is produced at exactly one
> seam — the `/mcp` OAuth door, where an access token naming an authorized client (`azp`) becomes
> `principalKind: 'agent'` + `onBehalfOf` + `performedBy`
> (`packages/core/src/security/assemble-execution-context.ts#entryFields`). An API key takes a
> different path — `packages/core/src/security/api-key.ts#resolveApiKeyAdmission` into
> `packages/core/src/security/resolve-authz-context.ts#resolveAuthzContext` — which resolves the
> key's OWNER and nothing else. The assembled principal is therefore `human`, carries neither
> `onBehalfOf` nor `performedBy`, and its `sys_audit_log` row is the owner's own. A key is honoured
> on **every** door that runs
> `packages/core/src/security/resolve-authz-context.ts#resolveAuthzContext` — REST, the runtime /
> MCP **HTTP** dispatcher, and the MCP **stdio** transport — and none of the three turns one into
> an agent, by two different mechanisms. stdio hands the assembler `oauth: undefined` **by
> construction** (`packages/mcp/src/plugin.ts#resolveStdioExecutionContext`), so agent provenance
> is not representable there; REST did the same until #28367, and since then represents it for
> one caller only, a request carrying a rule 5 forward credential
> (`packages/rest/src/rest-server.ts`), never for a key. On the HTTP dispatcher — the one door that does mint agent principals —
> it is a **guard** rather than a structural impossibility:
> `packages/runtime/src/security/resolve-execution-context.ts#extractJwtBearer` refuses an
> `osk_`-prefixed bearer and anything that is not a three-segment JWS, so no OAuth provenance is
> ever derived from a key.
>
> **What this changes.** Nothing in the runtime — the behaviour above IS the decided behaviour.
> What changes is the DECLARATION: rule 4's 「every write」 is narrowed to agent principals in the
> same edit, so the declared rule says what the doors enforce. ⛔ A note without that narrowing
> would have left a fresh declared ≠ enforced — the defect class ADR-0049 exists to refuse.
>
> **What is NOT decided here.** Making the key a principal category of its own — key-held grants,
> a key-scoped audit subject — was considered and refused: zero measured pull, and a principal
> category is hard to retire once granted. If a compliance requirement to tell credential-driven
> writes from hand-driven ones is ever stated, that is a new decision with the requirement named,
> ⛔ not a reading of this one.
>
> Ruling: director seat, batch #139 item 1, maintainer 「同意」 2026-09-16 — letter **A**.
>
> **Note (2026-11-08, [ADR-0151](./0151-ai-service-account-a-headless-agent-is-a-registered-principal-of-its-own.md)).** The requirement this note names as its reopening condition is now stated: cloud ADR-0116 D7 counts each agent that connects over MCP with an API key as one AI user. ADR-0151 meets it without reopening this note. A key still never becomes a principal; an administrator registers an AI service account, a principal of its own, and that account's keys are its credentials.

> **Status (2026-09-20, #18374) — rule 4's third part is NOT delivered.** `performed_by` and
> `on_behalf_of` ship (#18371); no **run id** is stamped and none is pending — no agent-run
> concept exists on the request path (the MCP door is explicitly stateless), so no
> server-constructed identifier grouping one agent task exists to carry, and the two correlation
> ids that do travel it (`traceId` from the client's `traceparent`, `requestId` preferring the
> client's `X-Request-Id`) are caller-controlled, which this envelope refuses in writing:
> 「Server-constructed only, never client-supplied」. **Reopens when** task-scoped, time-boxed
> agent grants land (the `agent` bullet above): the **grant id is the run id**, and the successor
> wires it as the `performedBy.runId` sibling key —
> `packages/spec/src/kernel/execution-context.zod.ts#performedBy` is a one-key object precisely so
> a sibling can be added without re-shaping a shipped field; it reserves the room, ⛔ not the name.
> Ruling: director seat, batch #195 item 2, maintainer 「同意」 2026-09-20 — letter **C**.

> **Note (2026-11-20, #35731) — `performedBy` has a second producer: the in-product AI path.**
> Rule 4 above says a caller of any kind other than an agent principal records the principal it
> authenticates as, with the missing `performed_by` as the record that it acted for itself, and
> the 2026-09-20 status note calls `performedBy` a one-key object. Both matched `main` until
> PR #34018 (`2539ad98`, #33786). Since then
> `packages/spec/src/kernel/execution-context.zod.ts#performedBy` names two server-side
> producers, each in its own key. The `/mcp` OAuth door sets `clientId`, as before
> (`packages/core/src/security/assemble-execution-context.ts#entryFields`). The
> server-constructed in-product AI path, which writes AS the signed-in person (`principalKind`
> stays `'human'`, no `onBehalfOf`, the person's own grants), sets `agentId`, with
> `conversationId` and, when the person confirmed the call, `confirmationId`. A present
> `performedBy` names `clientId` or `agentId`, or is refused at parse. That producer stamps an
> id only after the server resolved it in its own store for the person in `userId` (the agent
> it actually ran, a conversation that person owns, a pending item that person's approval
> decided), so the refusal of caller-controlled ids above (`traceId`, `requestId`) stays whole;
> the room for a run id stays reserved, and `conversationId` is not that id. The engine copies
> the three keys to hooks as `HookContext.provenance.performedByAgentId`,
> `performedByConversationId` and `performedByConfirmationId`
> (`packages/objectql/src/engine-execution-plumbing.ts`). No code in this repository stamps
> `agentId` today; the OAuth agent path is still the one producer here.
> Ruling: the account owner on objectstack-ai/cloud#3826 (「3826 照建议（征询版）」): AI acting on
> behalf of a person, the conversation id and the confirmation id ride the write context through
> the existing `performed_by` / `on_behalf_of` pair, with no new actor vocabulary; ADR-0011's
> 2026-11-15 amendment note records the same ruling chain for phase 1. Rule 4 and the 2026-09-20
> note are left as written; read them with this note.

> **Note (2026-12-15, card [#41067](https://github.com/objectstack-ai/objectstack/issues/41067); built by
> PR [#41056](https://github.com/objectstack-ai/objectstack/pull/41056) for
> [#40904](https://github.com/objectstack-ai/objectstack/issues/40904), merge `0302b6c0d`) — a run id is
> stamped for an agent run, as `performedBy.runId`.** The 2026-09-20 status above says "no **run id**
> is stamped and none is pending", and the 2026-11-20 note says "the room for a run id stays
> reserved". Neither describes `main` since PR #41056. No decision changes, and both passages are
> left as written.
>
> - **What a run is.** [ADR-0164](./0164-customer-agents.md) (PR #40941, merge `823adbde`) defines
>   the agent run: the in-product AI path runs an agent on one record, outside a conversation, and
>   the server opens a run record for it. Its D6 attributes the run's write to the agent and to the
>   run.
> - **The key.** `packages/spec/src/kernel/execution-context.zod.ts#performedBy` carries `runId`, in
>   the room the 2026-09-20 status reserved. It is the id of the run record the server opened and
>   never a value a request named, so the refusal of caller-controlled ids above (`traceId`,
>   `requestId`) stays whole. It is set beside `agentId`, for an agent run only and never for a chat
>   turn, so a run's write and a chat's write are told apart by the key being there.
>   `conversationId` is still not the run id.
> - **Hooks** read it as `HookContext.provenance.performedByRunId`
>   (`packages/objectql/src/engine-execution-plumbing.ts#buildProvenance`).
> - **Audit rows** carry it as `metadata.agent_run_id`, and only when the in-product agent is the
>   performer the row records
>   (`packages/plugins/plugin-audit/src/audit-writers.ts#auditPerformerMetadata`). The key is not
>   `run_id`: on an action-invocation row `run_id` stays the paused flow run a `resume_run`
>   continued, and one row can carry both.
>
> The 2026-09-20 status names what would reopen it: task-scoped, time-boxed agent grants, with the
> grant id as the run id. The run id did not arrive that way. It came with ADR-0164's run record, and
> its value is that record's id, not a grant's. The door that resolves an OAuth agent still names
> its client in `clientId` and nothing else
> (`packages/core/src/security/assemble-execution-context.ts#entryFields`), so a delegated OAuth
> agent's write carries no run id. Rule 4 is left as written; read it, the 2026-09-20 status and
> the 2026-11-20 note with this note.

> **Note (2026-12-21, card [#41425](https://github.com/objectstack-ai/objectstack/issues/41425); built by
> PR [#41080](https://github.com/objectstack-ai/objectstack/pull/41080) for
> [#40916](https://github.com/objectstack-ai/objectstack/issues/40916), merge `752363f9f`) — code in this
> repository stamps `agentId`, for a background agent run.** The 2026-11-20 note above ends "No code
> in this repository stamps `agentId` today; the OAuth agent path is still the one producer here."
> That sentence does not describe `main` since PR #41080. No decision changes, and the sentence is
> left as written.
>
> - **The producer.**
>   `packages/core/src/security/agent-account-run-context.ts#resolveAgentAccountRunContext` is the
>   in-process entrance of a background agent run
>   ([ADR-0165](./0165-an-agents-record-trigger-a-background-run-as-its-ai-service-account-and-the-agent-chain-that-bounds-hand-overs.md),
>   D4 and D5). It answers the execution context of the AI service account the run runs as, and it
>   sets `performedBy` to `{ agentId, runId }`: the agent definition's name and the id of the run.
>   The account is the subject (`userId`, with `principalKind: 'agent'` and no `onBehalfOf`), and
>   neither id is the account: a run whose `agentId` equals the account's id is refused.
> - **Where the two ids come from.** The host that runs the background run hands them in, in
>   process (`packages/core/src/security/agent-account-run-context.ts#AgentAccountRunInput`). The
>   entrance is not an HTTP route and not an MCP tool, and no transport in this repository imports
>   it, so no request names either id and the refusal of caller-controlled ids above (`traceId`,
>   `requestId`) stays whole.
> - **How it differs from the producer the 2026-11-20 note describes.** That producer writes AS the
>   signed-in person and sets `agentId` with `conversationId`. A background run writes as its AI
>   service account, outside a conversation, and sets `agentId` with `runId` and no
>   `conversationId`.
> - **What is still as the notes say.** The entrance is the one place in this repository that sets
>   `agentId`; the producer that writes as the signed-in person still has no code here. The `/mcp`
>   OAuth door still names its client in `clientId` and nothing else
>   (`packages/core/src/security/assemble-execution-context.ts#entryFields`).
>
> Rule 4 is left as written; read it, the 2026-11-20 note and the 2026-12-15 note with this note.

#### Amendment (2026-10-31, #28367) — the agent forward credential (rule 5) [ruled]

**What this decides.** How an agent principal crosses an `api` action's in-process forward. A
`type: 'api'` action with a same-origin `target` runs by forwarding a request to that target inside
the process (`packages/runtime/src/action-execution.ts#forwardApiAction`), and until now the
forward carried the caller's own credentials (`API_FORWARD_HEADER_ALLOWLIST`) so the target would
authorize the same principal the action door admitted. That works for a person and fails for an
agent. The OAuth access token that makes a caller an agent principal is honoured on the MCP
endpoint alone, and an identity route (the auth mount, `/api/v1/auth/…`) reads its own signed-in
session and nothing else. So the action door could admit an agent the user consented to
(`actions:execute`) for an action the author exposed (ADR-0011 `ai.exposed`, the identity action
buckets of its 2026-10-30 addendum), and the target would then read that agent as nobody.

The #28178 ruling (option B, record 6540286612) made that failure loud: one table, credential
kind × target door, shared by `run_action`, the REST action door and `list_actions`, refuses such
a forward by name before the target is called, and the API-key refusal of #28217
(`packages/runtime/src/action-execution.ts#apiActionIdentityRouteKeyRefusal`) rides the same table.
This amendment is the other branch of that decision: the credential that lets the forward reach
its target with the agent intact. It does not move the agent's ceiling, and it does not hand the
agent the user.

**Rule 5 — a forward carries the agent, never the user.** When the action door forwards an
agent's `api` action, the forward reaches its target with an **agent forward credential**. These
properties are the decision, each of them binding:

1. **The server mints it.** It is never the caller's bearer, cookie or API key. A forward that
   carries it carries none of the caller's identity headers, so the caller's token never reaches
   the target. It is minted only after the action door's own gates have passed for this run:
   exposure (`ai.exposed`), the action's permission against the agent principal, the confirmation
   (ADR-0011 `ai.requiresConfirmation`, rule 3's co-sign), and the operator's activation switch
   (ADR-0126). A refused run mints nothing.
2. **It is bound to one forward**: one method, one route (the resolved path the forward requests),
   one action run (the object, the action and the record it names), in the one organization the
   user's consent bound. Presented with any other method or route, it is refused.
3. **It is single-use, short-lived and non-replayable.** It is spent by its first presentation,
   whether the target accepts the call or refuses it. It expires when its forward answers, and in
   any case after a fixed bound no longer than the forward's own request timeout, which the code
   pins. A second presentation is refused.
4. **It is unreachable out of process.** It exists only inside the process that minted it and is
   presented only through the in-process injector. A request that arrives over the network
   carrying anything that looks like it resolves as if it carried nothing. It is never stored,
   never logged, never written to a response body or header, and never recorded in an audit row.

**What it resolves to at the target: the same agent principal.** The target's context is built
by the shared assembler (`packages/core/src/security/assemble-execution-context.ts#entryFields`)
from the provenance the minting door hands over, never re-derived from a token:
`principalKind: 'agent'`; `permissions` = the scope-derived ceiling
(`packages/spec/src/ai/mcp.zod.ts#scopesToAgentPermissionSets`); `systemPermissions` exactly as
this decision already gives an agent (the delegator's under `actions:execute`, none without it);
`onBehalfOf` = the delegating user; `performedBy` = the agent's client; `oauthScopes`; the
consent's organization. Rule 1's intersection, rule 2's ceiling and rule 4's dual attribution
therefore hold at the target as they hold at the action door. No principal kind is added.

**No human session.** Option C of #28178, minting a session for the forward, stays refused: a
session is valid at every identity route, for its whole lifetime, wherever it is presented, so it
would hand the agent the user's whole reach. The identity mount serves its routes through
better-auth, which reads a session and nothing else, so at that door the credential is resolved
before better-auth runs and better-auth is shown the delegating user as its caller for that one
request only: a request-scoped view built in memory, with no `sys_session` row, no token, no
cookie, and nothing that outlives the request or is handed back to anyone. Two gates then stand,
and the agent passes only if both do: the action door's (the agent's intersected authority, the
exposure and the confirmation, checked before the mint) and better-auth's own (the delegating
user's, at the target). That is rule 1's intersection, read across the two doors. The agent and
its user are carried into the identity mount's attribution scope
(`packages/plugins/plugin-auth/src/auth-actor-attribution.ts#runWithAuthActorScope`), so an
identity write records `performed_by` (the agent) and `on_behalf_of` (the user). And the
credential-rotation headers a target can answer (`API_FORWARD_RELAYED_RESPONSE_HEADERS`) are never
relayed to a caller whose forward carried a forward credential: a target that mints a credential
cannot pass one to an agent, whatever the action declares.

**The table, cell by cell.** The table the #28178 ruling set (credential kind × target door,
shared by `run_action`, the REST action door and `list_actions`), with the cells this amendment
flips marked **FLIPS**. Every other cell keeps its answer, and every refusal it keeps is still
given by name, before the forward, with the target never called.

| Caller's credential at the action door | `identity` — the auth mount (`/api/v1/auth/…`) | `mcp` — the MCP endpoint | `platform` — every other same-origin route (data door, declared endpoints, plugin routes) |
|:--|:--|:--|:--|
| `session` (a signed-in person) | accept, the caller's own session (unchanged) | accept (unchanged) | accept (unchanged) |
| `api_key` (its owner's credential) | **refuse by name (unchanged)** | accept (unchanged) | accept (unchanged) |
| `oauth` (an agent principal) | **FLIPS:** refuse by name → accept with a forward credential | accept, the caller's own token (unchanged; no forward credential) | **FLIPS:** refuse by name → accept with a forward credential, under the scope-family rule below |

Two cells flip and one refusal stays:

- **`oauth` × `identity` flips.** This is the cell that keeps the identity actions ADR-0011
  exposes out of an agent's reach today.
- **`oauth` × `platform` flips**, bounded by the scope-family rule. Without the rule this cell
  would let an action reach a route that checks system permissions only, past the families the
  user consented to.
- **`api_key` × `identity` keeps refusing by name.** An API key is its owner's credential, not an
  agent principal (the 2026-09-16 note above): the principal a key admits is the owner, a human.
  The forward credential is defined to carry an agent principal, so a key has none for it to
  carry. A credential the identity mount accepted on a key's behalf would carry the owner's whole
  reach, which is a human session under another name: option C. A key caller who needs an
  identity action uses a signed-in session, as the existing refusal already tells them.
  Reopening this cell is its own decision, ⛔ not a reading of this one.
- **`oauth` × `mcp` is unchanged.** The MCP endpoint honours the caller's own token, so no forward
  credential is minted for it.
- An anonymous caller is in no row: the action door's own floor answers it first, and nothing is
  minted.

**The scope-family rule, for every target outside MCP.** At the MCP endpoint the consented tool
families (`data:read`, `data:write`, `actions:execute`, `metadata:write`) decide which tools
exist, and the scope-derived ceiling bounds object access. Outside MCP there are no tool families.
A target that gates on system permissions only, with no object check for the ceiling to narrow
(identity routes, plugin administration routes, setup routes), would see an agent's
`systemPermissions`, which under `actions:execute` are the delegator's whole list. So a forward
credential is minted only when the agent holds the family the forward needs:

1. **Every forward credential needs `actions:execute`.** Only the action doors mint it, and they
   serve an agent only under that scope.
2. **The method names a data family.** A safe method (`GET`, `HEAD`) needs `data:read` or
   `data:write`. Any other method needs `data:write`. An agent the user consented to read with can
   read through an action, and can never change state through one, at any target, including a
   target that has no object check.
3. **A state-changing method on the metadata door (`/api/v1/meta/…`) is outside the flip** and
   keeps refusing by name. An agent authors metadata through the MCP authoring tools under
   `metadata:write`, which save drafts that a person publishes (cloud ADR-0112), never through an
   action forward.
4. A forward the rule refuses is refused by name before the mint, the same way the table's other
   refusals are, and `list_actions` marks the action from the same predicate, so the listing and
   the run door cannot disagree.

**Where the code half lives, and what it pins.** None of it is written by this amendment; the
code PR is a separate change on #28367, made after this amendment lands.

- `packages/runtime`, the action doors (`packages/runtime/src/action-execution.ts#forwardApiAction`
  and the table beside it): the mint after the gates, bound to the built request; the two flipped
  cells and the scope-family predicate on the one table, read by `run_action`, the REST action
  door and `list_actions` alike; the in-process registry that spends and expires each credential.
- `packages/runtime`, the HTTP dispatcher's context resolution
  (`packages/runtime/src/security/resolve-execution-context.ts`): a forward credential presented
  through the in-process injector resolves to the agent provenance it was minted with.
- `packages/rest`, the REST face's context resolution (`packages/rest/src/rest-server.ts`, which
  hands the assembler `oauth: undefined` by construction today): it accepts the forward
  credential, and nothing else, as agent provenance. An OAuth access token presented from outside
  stays unaccepted there.
- `packages/plugins/plugin-auth`, the identity mount
  (`packages/plugins/plugin-auth/src/auth-manager-request-routing.ts#handleRequest`): the
  resolution before better-auth runs, the request-scoped view, the agent's attribution, and no
  credential header relayed to an agent caller.
- `packages/core` is unchanged: the provenance passes through `entryFields`, so the agent envelope
  is still built in one place.

The code PR owes these pins, and each refusal pin is ablated (the forbidden behaviour put back,
seen red, restored):

- each flipped cell, positively, driven by a real OAuth-connected agent rather than a session:
  an exposed identity action and a platform action are served, and the audit row records both
  `performed_by` and `on_behalf_of`;
- every refusal the table keeps still refuses by name: `api_key` × `identity`, a state-changing
  method on the metadata door, and each scope-family refusal (a `data:read`-only agent with a
  state-changing method, at an identity target and at a platform target);
- the credential's properties: a second presentation refused; a different method or route
  refused; an expired one refused; one presented from outside the process resolving as nobody;
  none in any response header, log line or audit row;
- the intersection at the target: an agent whose user lacks the target's permission is refused
  by the target;
- no session: a forward creates no `sys_session` row, and a credential-rotating target answers
  no credential header to the agent;
- the boundary, unmoved: an outside OAuth access token is still refused at the data door and at
  the identity mount;
- the mint and each acceptance seam carry this decision's id in the code, with an anchor in
  `scripts/adr-anchors/`.

**What does not change.** Where an outside caller's OAuth access token is honoured (the MCP
endpoint alone); which credentials an identity route accepts from outside the process; the API-key
reading of the 2026-09-16 note; rules 1 to 4; ADR-0011's exposure, buckets and confirmation; the
principal kinds. The forward credential is bound to one action run, but it is not the run id the
2026-09-20 status awaits: it lives for one forward and is never recorded.

**Two sentences above stop being exhaustive when the code half lands**, and that PR corrects
them in the same change: rule 4's "today the OAuth / MCP client door alone", and the 2026-09-16
note's "agent provenance is not representable" on the REST face. A forward credential becomes the
second way a door resolves an agent principal, and it is only ever minted from the first: an agent
the MCP OAuth door already admitted. Until then both sentences stay true as written.

Ruling: director seat, batch #434 item 4, maintainer 「同意」 2026-10-31 — **go, as shaped**
(record 6545950368; the card's shape and triage 6540849042). The cells are named here, before any
code, as the ruling orders.

### D11 — OWD gains an external dimension (`externalSharingModel`)

> **Amended 2026-10-14 (ruling of record 6159300530 on #23268, letter A — the maintainer's 「23268
> 同意」).** External visibility is [ADR-0095](./0095-authz-kernel-tenant-layer-and-posture-ladder.md)
> / [ADR-0099](./0099-posture-adjudicated-tiering-and-external-rung.md)'s `EXTERNAL` rung —
> explicitly shared rows only, never OWD-derived — so `externalSharingModel` is retired (ADR-0049
> enforce-or-remove; the schema refuses it with "delete the key"), and when a portal or partner
> line is built, external principals reach rows through explicit shares, relationship-based grants
> (a sharing set: the records related to the principal's account or contact — Salesforce's
> sharing sets, Power Pages' table-permission scopes) and share links, drawn from an identity pool
> separate from members (the pool below is kept). The bullets that follow record the decision as
> taken; read their `externalSharingModel` and external-OWD clauses as superseded by this note.

> **Re-amended 2026-10-23 (ruling of record 6355206139 on #25233, letter B).** In the note above,
> "drawn from an identity pool separate from members (the pool below is kept)" is replaced:
> external principals are the population inside the member pool that holds the `external`
> organization role, and they reach rows through explicit shares, share links, sharing rules, and
> the position and permission-set grants they hold with their RLS evaluated (a sharing set's
> "records related to the principal's account" is such a predicate). The bullets' "from a separate
> portal / partner identity pool" reads the same way. The last bullet's "the D6 access matrix
> gains an external-audience column" is retired: it rode `externalSharingModel`, and audience is a
> property of the principal, so a metadata-only matrix has no column to fill. The EXTERNAL rung's
> cells live in the authorization matrix gate (#25541).

> **Amended 2026-12-24 (the maintainer's ruling of 2026-12-23T23:57Z, 「默认看不到，要写规则才开放」,
> #44503).** An external member reads and writes a record of a business object without an owner
> only by a row rule (`rowLevelSecurity`) in a permission set or position they hold, on every
> `sharingModel`. Record shares and sharing rules do not apply to such a record. An all-records
> grant that a set the person holds declares (View All, Modify All, the `org` depth) opens it as it
> opens any record, and the pending approver of a record reads it while the step waits on them.
> The rule covers reading, editing and deleting a record, not creating one. Three things stay
> outside it: a platform object (a `sys_` name, or `isSystem: true`), whose access is what the
> object and its grants say; a `controlled_by_parent` detail, which follows its master; and an
> object without an owner that the deployment lists in the sharing plugin's `bypassObjects`,
> which record sharing scopes for nobody, external members included.

Portal and partner scenarios need the Salesforce insight: internal and external record baselines
are **two different dials, and external must never be wider**. Decision:

- `sharingModel` stays scalar and internal; an optional **`externalSharingModel`** is added with
  the same canonical enum, **default `private`**.
- Authoring validates `external ≤ internal` (ordering `private < public_read <
  public_read_write`; `controlled_by_parent` inherits the master's pair).
- "External" is a property of the **principal** (`audience: 'external'`, from a separate portal /
  partner identity pool), never of the object.
- The BU depth axis does not apply to externals (they live outside the tree): external visibility
  = own records + explicit shares + external OWD, and the evaluator short-circuits accordingly.
- Sharing rules targeting external recipients draw a hard linter warning (data crossing the
  boundary); the D6 access matrix gains an external-audience column.

Alternatives rejected: enum products (`private_internal_public_external`, …) — combinatorial;
an audience-map OWD (`sharingModel: { internal, external, guest }`) — over-general, and guest is
deliberately **not** an OWD audience (guest access flows through the guest position + share links
only). The spec shape lands in P1; portal identity and licensing are a separate product track.

### D12 — Delegated administration: scoped admin, no self-escalation

A conglomerate cannot run fifty subsidiaries' grants centrally — and today whoever can manage
permissions can manage **all** permissions. Decision: administration itself becomes a scoped
capability. An **admin scope** attaches to a permission set (and is therefore distributed via
positions, audited in the same tables, and explained by the same engine as everything else),
declaring:

- **where** — a BU subtree (the tree is the natural delegation boundary);
- **what** — manage user↔position assignments and position↔set bindings within that subtree;
  optionally author environment-owned sets there;
- **which** — an **allowlist of permission sets the delegate may assign**. This is the
  anti-self-escalation core: a delegate can never hand out — to others *or themselves* — a set
  outside the allowlist; and granting an admin scope requires holding a scope that strictly
  contains it.

Security-domain publishes (D7) and the `everyone`/`guest` anchors stay tenant-level only — no
delegated scope can touch them. Explain (D6) learns to answer "who *could have* granted this",
not just "who did".

> **Amended 2026-10-17 (ruling of record 6228728551 on #23960, letter B — the maintainer's
> 「同意」) — the organization administrator's assignment boundary.**
> [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D3 has an organization's
> admins create and remove the assignments of its own members, while the shipped `organization_admin`
> keeps both assignment tables read-only: nothing said what a built-in organization administrator may
> hand out, and an unbounded one could bind `admin_full_access`, which the organization wall does not
> bound, to itself. This note is that boundary. D12 names three kinds of administrator:
>
> 1. **Tenant-level** — the environment's administrator: the platform administrator, an unscoped
>    `admin_full_access` holder ([ADR-0095](./0095-authz-kernel-tenant-layer-and-posture-ladder.md)'s
>    `PLATFORM_ADMIN` rung). It defines the catalog (`manage_metadata`, ADR-0131 D3), owns
>    security-domain publishes (D7) and the `everyone` / `guest` anchors, and assigns any set to
>    anyone. ADR-0095 names the next kind's rung `TENANT_ADMIN`; in D12, "tenant-level" means this
>    kind alone.
> 2. **Organization-level** — a holder of `organization_admin` (under a posture that enforces the
>    organization wall) or `organization_admin_no_bypass` (under a wall-less posture,
>    [ADR-0105](./0105-group-tenancy-posture-and-first-class-org-scope.md) D4) for one organization,
>    who is not a platform administrator. It creates and removes `sys_user_position` and
>    `sys_user_permission_set` rows of that organization, for that organization's members, when
>    every permission set the row distributes — the granted set, or each set the assigned position
>    carries — meets all three conditions:
>    - (a) no wildcard superuser bit: its `objects['*']` entry carries neither `viewAllRecords` nor
>      `modifyAllRecords`;
>    - (b) no `adminScope`;
>    - (c) organization capabilities only: every name in its `systemPermissions` is declared
>      `scope: 'org'` — `PlatformCapability.scope` in `packages/spec/src/security/capabilities.ts`
>      for a platform capability, the declaration's `scope` (default `'platform'`) for a package's
>      `defineCapability`; a name no declaration carries is not an organization capability.
>
>    The sets a position carries are every set an assignment of it grants: the names its
>    definition's `PositionSchema.permissionSets` lists and, while the resolver folds held position
>    names into the requested set names (`plugin-security` `security-plugin.ts`,
>    `[...positions, ...explicitPermissionSets]`), the permission set of the position's own name.
>    One set outside the boundary puts the whole position outside. The right is create and remove;
>    an assignment row is not edited in place.
>
>    Outside the boundary, by the conditions or by name: `admin_full_access`; every set carrying a
>    platform capability; `organization_admin` itself, in both variants (`organization_admin_no_bypass`
>    lacks the superuser bits and is outside by (c) today, and by name whatever a capability's scope
>    later becomes); and every delegated set. Organization-administrator status is conferred by
>    membership grade only — an owner or admin `sys_member` row, from which `auto-org-admin-grant.ts`
>    grants the set — and is never copied by an assignment.
> 3. **Delegated** — an `adminScope` holder, decided by the bullets above (subtree, allowlist,
>    strict containment) as amended on 2026-10-15.
>
> Unchanged: strict containment; the `everyone` / `guest` anchors, which no organization-level or
> delegated administrator binds and no caller assigns (D9); and the ADR-0068 D2 identity names,
> which `sys_user_position.position` refuses from every writer.
>
> **Measured on `origin/main` `eda6f14b7b`.** Of the eight permission sets `plugin-security` ships
> (`default-permission-sets.ts`), the three conditions settle five. Inside: `member_default` and
> `viewer_readonly`. Outside: `admin_full_access` (a, c), `organization_admin` (a, c) and
> `organization_admin_no_bypass` (c: `setup.access`). Outside (denylist): the three D10 agent
> ceilings — `mcp_agent_data_read`, `mcp_agent_data_write` and, by kind, `mcp_agent_restricted`, since
> an agent ceiling is not a person's set. The conditions place them inside and so mis-settle them: an
> agent ceiling's bound is the delegating principal's own grants (D10 rule 1), not the organization
> wall. Held by a person as a direct grant, the two reading ceilings carry no row scope on the
> Layer-0-inert SCIM projection tables (no organization column), and in a walled deployment with no
> platform baseline they read every organization's rows there — a read the granting organization
> administrator does not hold. The ruling's fallback — an explicit denylist for a shipped set the conditions cannot settle,
> in place of a wider rule — therefore names those three sets; a set shipped later that the conditions
> cannot settle joins that denylist by an amendment here. The general case — an authored set with a
> `'*'` read and no row scope on a Layer-0-inert readable object, in a deployment with no platform
> baseline — is not settled by this note: it is held for the maintainer's decision on #24164.
> The delegated-administration gate's `isTenantAdmin` (a wildcard `modifyAllRecords` holder) reads
> the walled `organization_admin` as tenant-level today; under this note it is organization-level.
> No spec key is added, and the v18 upgrade entry's `replacement` text
> (`18.walled-catalog-tenant-writes-retired`) stands as published: this note makes it true.
>
> The case held for #24164 is ruled (2026-10-18, ruling of record 6250748677, letter E′): an
> object is to carry its own default row scope, to apply when no held set carries a row policy for
> it ([ADR-0095](./0095-authz-kernel-tenant-layer-and-posture-ladder.md)'s 2026-10-18 note under
> D1), so #24136 keeps the three conditions above and gains no fourth.

> **Note (2026-11-24, [#36050](https://github.com/objectstack-ai/objectstack/issues/36050), built by [#36085](https://github.com/objectstack-ai/objectstack/pull/36085)) —
> condition (a) also refuses `viewAllFields` on `'*'`.** A set whose `objects['*']` entry carries
> `viewAllFields` is outside the organization boundary under condition (a), beside
> `viewAllRecords` and `modifyAllRecords`
> (`packages/plugins/plugin-security/src/delegated-admin-gate.ts#organizationBoundaryFailure`). On
> the wildcard the bit reads every field of every object, the fields other sets hide included. A
> set that carries the bit on a named object only stays inside. No fourth condition is added. The
> 2026-10-17 amendment is left as written; read its condition (a) with this note.

> **Note (2026-12-22, maintainer's ruling of 2026-12-21, verbatim: 「B 不能,由总管理员分配」; built by
> [#42914](https://github.com/objectstack-ai/objectstack/pull/42914)) — who staffs a position that carries
> no permission set, and which positions an edit is judged on.** Both rules are in
> `packages/plugins/plugin-security/src/delegated-admin-gate.ts#assertAssignmentWrite`.
>
> 1. **A position that carries no permission set is outside every delegated scope.** The allowlist
>    names permission sets, so it covers no such position, and an empty list is a refusal, never
>    "nothing outside the allowlist". Such a position still decides things: an approval step may route
>    to its holders, a sharing rule may name it.
>    - A **delegated** administrator neither assigns it, nor edits an assignment of it, nor removes its
>      holders, whoever placed them. The refusal is `403 DELEGATION_SCOPE_VIOLATION`. An invitation's
>      placement is the same insert, judged when the invitation is issued.
>    - The **tenant-level** administrator, the main administrator the ruling names, assigns it,
>      changes its assignments and removes its holders.
>    - An **organization administrator** creates and removes its assignments for the organization's own
>      members, as the 2026-10-17 amendment says: a position with no set has no set outside that
>      boundary. The right stays create and remove, never an edit in place.
>    - The sets counted are the ones an assignment grants: the names the position's definition lists,
>      as the customer's adjustment of the position leaves them
>      ([ADR-0168](./0168-a-customer-controls-the-access-an-installed-app-ships-the-customers-value-wins-cell-by-cell.md)
>      D3.2). A position whose every set an adjustment removes carries none. A listed name that
>      resolves to no set still counts, and has to be on the allowlist.
>    - `assignablePositions` in `GET /api/v1/security/my-delegable-scope` offers no such position
>      through a delegated scope. The write and the listing ask one predicate
>      (`packages/plugins/plugin-security/src/delegated-admin-gate.ts#delegablePosition`).
> 2. **An edit that changes an assignment's position is judged on both positions**, the stored one and
>    the new one. The edit takes the stored position from its holder, so that position has to pass
>    what a removal asks of it. One held scope has to cover both: each carries at least one set, every
>    set of each is on that scope's allowlist, and strict containment holds for each. This is
>    ADR-0168 M3's rule, which meets an assignment, an edit and a removal alike.
>
> To let a delegate staff such a position, give it a permission set and put that set on the scope's
> allowlist. Unchanged: the holder's own delegation of duty
> ([ADR-0091](./0091-grant-lifecycle-and-recertification.md) D3), the subtree and target-user rules,
> and strict containment.
>
> D12 and its amendments are left as written. Read with this note: D12's *what* bullet and the
> 2026-10-15 status line, whose user↔position assignments are those of positions that carry a set;
> D12's *which* bullet, whose allowlist also has to cover the position itself; and item 3 of the
> 2026-10-17 amendment, "decided by the bullets above".

---

## Consequences

- **Final vocabulary** (five words, one reading each):
  `permission_set` · `position` · `business_unit` · `sharing`/`sharingModel` (with `team` as
  recipient) · plus `rls` as the expert escape hatch. The complete admin mental model:
  *permissions are unions of permission sets; positions decide who gets which sets; the BU tree and
  manager chain decide how deep you see; each object's OWD sets the record baseline — sharing only
  widens, RLS only narrows.*
- **The "who" column is now typed** without adding admin-facing vocabulary: guests and externals
  are audiences, agents and services are principal kinds — none of them is a sixth concept. AI
  agents are safe by construction (intersection + ceiling + co-sign), which is the platform thesis
  made mechanical.
- **Package developers** ship objects (with mandatory OWD, optionally an external dial) +
  functional permission sets (+ suggested audience bindings). They never ship positions, BUs,
  teams, or assignments.
- **Admins** own the org tree, positions, bindings, and the `everyone` baseline. Restriction is done
  by *not granting* (additive model), never by authoring "subtraction sets". **Amended in place
  (2026-12-17, superseded in part by [ADR-0168](./0168-a-customer-controls-the-access-an-installed-app-ships-the-customers-value-wins-cell-by-cell.md)):**
  an administrator also restricts by adjusting an installed app's permission set or position in place — a
  difference on the set itself, which applies to everyone who holds it, or a set removed from an app's
  position. The union stands: across the sets a principal holds, access is still added up, and no set
  subtracts from another.
- **Breaking changes** are concentrated in one pre-launch wave (P1 below); after launch the
  vocabulary is frozen by lint.
- **ObjectUI**: Access pillar relabels (Position/岗位), profile badge → provenance + default badges,
  permission matrix gains OWD context per object row; Data pillar OWD control (objectui#2348) gains
  the mandatory-on-create behavior; alias normalization removed.
- The companion reference (`docs/design/permission-model.md`) is the maintained source of truth for
  the model; `content/docs/permissions/*` is updated to match in P1–P2 as the implementation lands.

## Non-goals and named follow-ups

Deliberate non-goals:

- **Per-privilege depth** (Dataverse `privilege × depth`). Object-level `readScope`/`writeScope`
  (ADR-0057 D1) is a deliberate simplification; Dataverse's granularity is its adoption tax.
- **Renaming `permission_set`** — see below.

Named follow-up ADRs — acknowledged, tracked on the ADR-0090 tracking issue, not blocking the
launch shape (none of them changes P1's breaking surface):

1. **Grant lifecycle & recertification** — time-boxed assignments (`valid_from`/`valid_until`),
   delegation-of-duty during absence, break-glass elevation with automatic expiry, and periodic
   access-review campaigns (SOX/等保). Also the substrate for task-scoped, time-boxed agent grants
   (D10).
2. **Segregation of Duties (SoD)** — declarative conflict rules between permission sets
   ("vendor-create must not combine with payment-approve"), checked at assignment time, with an
   audit report. Joins the D7 lint family.
3. **Scale & reorg hardening** — membership-set materialization/caching, asynchronous share
   recalculation, batched BU-subtree moves; a 100k-user × 10M-record benchmark gates P4.
4. **ERP dimension restrictions** — declarative "rows where field ∈ my values"
   (Frappe User-Permissions shape) as first-class metadata; today expressible via RLS.
5. **ALM / environment promotion** — export/import + semantic diff of positions/bindings across
   dev→test→prod, reusing the D6 matrix as the diff layer.
6. **Portal identity & licensing** — the product track that activates D11 at scale.

## Alternatives considered

1. **Rename `permission_set` → `role`** ("RBAC-orthodox"). Rejected: "role" has four incompatible
   industry readings; adopting any one of them misleads the constituencies of the other three
   (Salesforce admins read role=hierarchy, AWS engineers read role=assumable identity). The stable
   optimum is a vocabulary in which the contested word does not appear at all. `permission_set` is
   verbose but misread by no one.
2. **Keep Profile as a strong convention** (cardinality constraint "≤1 profile per user", UI
   partition). Rejected on the package/platform isolation argument (D2 #1) — the constraint polishes
   a concept whose ownership problem is unresolvable; and the industry trend (Salesforce
   permission-set-first) runs the other way.
3. **Environment-level `defaultPermissionSets` setting** instead of the `everyone` position.
   Rejected: it creates a second distribution channel outside the position system — one more place
   "why does this user have this?" must check, invisible to the explain path and the audit tables
   that positions already have.
4. **`group` / `persona` as the new name.** `group` collides with the sharing-recipient enum and IdP
   vocabulary; `persona` is meaningless to enterprise admins and has no HR-term mapping.
5. **Deprecated aliases for the renames** (ADR-0057 D7 discipline). Superseded by the launch-window
   argument: aliases now are debt with no debtor.
6. **Builtin shared permission sets for user/admin/anonymous that packages write into.** Rejected:
   a communal set has no single `packageId` (ADR-0086 provenance and uninstall semantics collapse),
   and under union-merge it becomes an ever-growing, unauditable grant sink. Audiences are
   *positions* (D9); capability stays in package-owned sets.
7. **Agent effective permission = the agent's own grants** (no intersection). Rejected: the
   confused-deputy hole — any over-privileged agent becomes an oracle for whatever an
   under-privileged prompter asks. Intersection with the delegator is the industry-converged
   answer (OAuth OBO, Kerberos S4U).

## Phasing (each independently shippable, proofs per ADR-0054)

- **P1 — The breaking wave** (one coordinated PR, mechanical): D3 renames, D4 enum cleanup, D2
  `isProfile` removal, D1 default flip + grandfather stamping, **plus the two pre-launch spec
  shapes**: the ctx principal taxonomy (D10 — `kind`/`audience`/`onBehalfOf` fields) and
  `externalSharingModel` (D11) — shapes land now; later-phase semantics may follow. Regenerated
  translations; conformance matrix rows updated. Proof: full test suite + a dogfood re-run of the
  objectui#2348 scenario showing owner isolation with *no* explicit OWD authored.
- **P2 — Audience anchors** (D5 + D9): `everyone` and `guest` builtin seeding, install-time
  suggestion prompt for both anchors, fallback-cliff removal. Proof: package install/uninstall
  grant-liveness e2e + an anonymous-principal e2e (a guest sees exactly the guest bindings and
  nothing else).
- **P3 — Linter + tiered gates + delegated admin** (D7 + D12 + the per-kind lint tiers of D9/D10):
  publish-pipeline integration; admin scopes with allowlist / no-self-escalation checks. Proof:
  each lint rule has a fixture that fails without it; a delegation e2e where a subsidiary admin
  cannot exceed their allowlist or subtree.
- **P4 — Explain + matrix gate** (D6, intersection- and audience-aware): contract, engine,
  simulator UI, snapshot gate with the external-audience column. Proof: matrix snapshot diff drill
  on a seeded CRM stack, including an agent on-behalf-of case and an external-portal case.

## Addendum (2026-07-09) — assignment-level BU anchor (D12 companion) and benchmark recalibration

Two clarifications from review discussion, recorded here rather than as a new ADR:

1. **Positions never bind to a business unit at the DEFINITION level** — that
   recreates the position-per-department explosion (the SAP failure mode this
   model deliberately factors away). The ASSIGNMENT row may: 
   `sys_user_position.business_unit_id` (reserved by ADR-0057 D4) is adopted
   with exactly three consumers — the depth anchor for that assignment's
   `readScope`/`writeScope` (a 华东 sales manager gets manager depth in 华东
   only, not in an unrelated project unit), the D12 delegated-administration
   boundary check ("assignments you create must target your subtree"), and the
   audit fact ("manager OF WHAT"). Capability bits are never BU-scoped.
   Prior art: Dataverse assigns security roles per-BU at the assignment level;
   NetSuite's subsidiary-restricted roles are the same shape. Semantics land
   with the delegated-admin phase (P3); the column may be written earlier.

   > **Note (2026-12-24, PR [#44124](https://github.com/objectstack-ai/objectstack/pull/44124)) —
   > the depth anchor, post by post.** The maintainer's choice of 2026-12-23:
   > 「先收可见和可改范围」. A post is one position held in one business unit, or
   > held without one. A person's direct permission set grants, the `everyone`
   > baseline and each membership role are posts without a unit.
   >
   > - Each post brings the widest `readScope` / `writeScope` its own
   >   permission sets declare on the object. What the posts bring adds up.
   > - A `unit` / `unit_and_below` depth applies in the post's unit, and for a
   >   post without a unit in every unit the person belongs to.
   >   `own_and_reports` follows the manager chain and stands beside it. `org`
   >   depth, View All and Modify All are organization-wide and ignore the unit.
   > - A post's write depth counts only where the post's sets, together with the
   >   direct grants and the `everyone` baseline, grant a write on the object.
   >   A read depth has no such condition.
   > - An assignment that has ended brings no depth, also for a flow run that
   >   waited and goes on. One stored form is not covered: a run stored with the
   >   names of its permission sets and no addresses for them.
   >
   > "Capability bits are never BU-scoped" stands: permission bits combine
   > across every post, and only the depth is read post by post. The platform
   > decides which depths count. The `hierarchy-scope-resolver` service applies
   > them unit by unit where it declares `appliesDepthLegs`; one that does not
   > applies the scope as a whole, and the server log says so. Enforced by
   > `packages/plugins/plugin-security/src/record-depth.ts#resolveRecordDepth`.

2. **Scale benchmark recalibrated to the real deployment topology.** Group
   deployments are multi-org (one org per legal entity; every record carries
   `organization_id`, which prunes first). The P4 gate benchmark therefore
   targets single-org populations (≈10k users × 1M rows per org), and the
   "100k-user mega-unit" scenario moves from gate to non-goal; the closure-join
   and per-object BU-stamping escape hatches remain documented alternatives in
   the scale-hardening follow-up, not planned work.

## References

- ADR-0049, ADR-0056, ADR-0057 (+ its 2026-06-25 addendum), ADR-0066, ADR-0086
- objectstack-ai/objectui#2348 — OWD control in Studio + the dogfood incident writeup
- Companion: [docs/design/permission-model.md](../design/permission-model.md)
- Industry survey (capability/visibility split, distribution layers, hierarchy convergence):
  Salesforce sharing architecture, Microsoft Dataverse security model, ServiceNow ACL/groups,
  SAP PFCG/structural authorizations, Odoo groups/record rules, Frappe user permissions,
  AWS IAM policy simulator (explainability prior art).
